// Security audit 2026-12, F6-02. The broker must:
//   - share the visitor's real data with EV's own apps, named one by one, and nobody else;
//   - answer a local development page (localhost / 127.0.0.1) from a SEPARATE practice
//     store, so local apps and the compass smoke test keep working with no setup, while a
//     local page can never read or change a real visitor's data.
// Runs the real <script> from index.html in a sandbox with a fake window and records what
// it posts back. Run: node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];

const REAL = { address: { formatted: '1 Main St' } };

function boot() {
  const listeners = {};
  const store = new Map([['evContext', JSON.stringify(REAL)]]);
  const channelPosts = [];
  let channel = null;
  class FakeChannel {
    constructor() { channel = this; }
    postMessage(m) { channelPosts.push(m); }
  }
  const window = {
    location: { hostname: 'ev-context.empowered.vote' },
    addEventListener: (t, fn) => { listeners[t] = fn; },
  };
  window.parent = window;
  const ctx = vm.createContext({
    window,
    location: window.location,
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
    },
    BroadcastChannel: FakeChannel,
    JSON,
  });
  vm.runInContext(script, ctx);

  // One fake app window per origin, so subscriptions and pushes can be told apart.
  const apps = new Map();
  function app(origin) {
    if (!apps.has(origin)) {
      const inbox = [];
      apps.set(origin, { inbox, source: { postMessage: (msg, to) => inbox.push({ msg, to }) } });
    }
    return apps.get(origin);
  }
  function send(origin, data) {
    const a = app(origin);
    const before = a.inbox.length;
    listeners.message({ origin, source: a.source, data: { requestId: 'r', ...data } });
    return a.inbox.slice(before);
  }
  return {
    store, send, app, channelPosts,
    get: (origin) => send(origin, { type: 'ev-context:get' }),
    fromOtherTab: (m) => channel.onmessage({ data: m }),
    storageEvent: (key, newValue) => listeners.storage({ key, newValue }),
  };
}

const LISTED = [
  'https://empowered.vote', 'https://www.empowered.vote', 'https://compass.empowered.vote',
  'https://essentials.empowered.vote', 'https://readrank.empowered.vote',
  'https://financials.empowered.vote', 'https://login.empowered.vote',
];
const REFUSED = [
  'https://framer.empowered.vote',          // hosted by Framer, not EV
  'https://new-thing.empowered.vote',       // any future subdomain
  'https://a.b.empowered.vote',
  'http://compass.empowered.vote',          // not https
  'https://compass.empowered.vote:8443',
  'https://evil.example',
  'https://empowered.vote.evil.example',
  'http://localhost.evil.example',
  'https://localhost',                      // local pages are http only
  'null',
  '',
];
const LOCAL = ['http://localhost:5173', 'http://127.0.0.1:3000', 'http://localhost'];

test('a listed EV app gets the real shared state, sent to its own origin', () => {
  const b = boot();
  for (const origin of LISTED) {
    const r = b.get(origin);
    assert.equal(r.length, 1, origin);
    assert.equal(r[0].to, origin);
    assert.deepEqual(r[0].msg.value, REAL);
  }
});

test('an origin not on the list gets no reply at all', () => {
  const b = boot();
  for (const origin of REFUSED) assert.deepEqual(b.get(origin), [], origin);
});

test('a local page is answered, but never with the real data', () => {
  const b = boot();
  for (const origin of LOCAL) {
    const r = b.get(origin);
    assert.equal(r.length, 1, origin);
    assert.equal(r[0].to, origin);
    assert.equal(r[0].msg.value, null, `${origin} must not see the real store`);
  }
});

test('local pages share a practice store with each other', () => {
  const b = boot();
  b.send('http://localhost:5173', { type: 'ev-context:set', value: { address: { formatted: 'test' } } });
  assert.deepEqual(b.get('http://localhost:4000')[0].msg.value, { address: { formatted: 'test' } });
});

test('a local page cannot change or clear the real data', () => {
  const b = boot();
  b.send('http://localhost:5173', { type: 'ev-context:set', value: { address: { formatted: 'evil' } } });
  b.send('http://localhost:5173', { type: 'ev-context:clear' });
  assert.deepEqual(JSON.parse(b.store.get('evContext')), REAL);
  assert.deepEqual(b.get('https://compass.empowered.vote')[0].msg.value, REAL);
});

test('live updates never cross between the real store and the practice store', () => {
  const b = boot();
  b.send('https://compass.empowered.vote', { type: 'ev-context:subscribe' });
  b.send('http://localhost:5173', { type: 'ev-context:subscribe' });
  const real = b.app('https://compass.empowered.vote').inbox;
  const local = b.app('http://localhost:5173').inbox;
  const pushes = (inbox) => inbox.filter((m) => m.msg.type === 'ev-context:update');

  // A write from a real app in this tab, from another tab, and from another window.
  b.send('https://essentials.empowered.vote', { type: 'ev-context:set', value: { address: { formatted: '2 Oak' } } });
  b.fromOtherTab(b.channelPosts.at(-1));
  b.storageEvent('evContext', JSON.stringify({ address: { formatted: '3 Elm' } }));
  assert.equal(pushes(local).length, 0, 'the local page must receive no real update');
  assert.ok(pushes(real).length >= 1);

  // And the other way: a practice write reaches local pages only.
  const realBefore = pushes(real).length;
  b.send('http://localhost:4000', { type: 'ev-context:set', value: { x: 1 } });
  b.fromOtherTab(b.channelPosts.at(-1));
  assert.equal(pushes(real).length, realBefore, 'a real app must receive no practice update');
  assert.ok(pushes(local).length >= 1);
});

test('a writer hears its own set and clear back (the echo the compass relies on)', () => {
  // The pre-2026-11-29 broker always echoed a write to the window that sent it, and the
  // compass's smoke tests depend on that. Fails if the writer is excluded from the push.
  const b = boot();
  const origin = 'https://compass.empowered.vote';
  b.send(origin, { type: 'ev-context:subscribe' });
  const inbox = b.app(origin).inbox;
  const pushes = () => inbox.filter((m) => m.msg.type === 'ev-context:update');
  b.send(origin, { type: 'ev-context:set', value: { compass: { a: { x: 1 } } } });
  assert.equal(pushes().length, 1);
  assert.deepEqual(pushes()[0].msg.value, { compass: { a: { x: 1 } } });
  b.send(origin, { type: 'ev-context:clear' });
  assert.equal(pushes().length, 2);
  assert.equal(pushes()[1].msg.value, null);
  // And the echo stays inside the store: a local page still hears nothing real.
  b.send('http://localhost:5173', { type: 'ev-context:subscribe' });
  b.send(origin, { type: 'ev-context:set', value: { y: 2 } });
  assert.equal(b.app('http://localhost:5173').inbox.filter((m) => m.msg.type === 'ev-context:update').length, 0);
});
