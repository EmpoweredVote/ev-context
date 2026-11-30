// Security audit 2026-12, F6-02: the broker must answer EV's own apps, named one by
// one, and nobody else. Runs the real <script> from index.html in a sandbox with a fake
// window and records what it posts back. Run: node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];

function boot(hostname = 'ev-context.empowered.vote') {
  const listeners = {};
  const store = new Map([['evContext', JSON.stringify({ address: { formatted: '1 Main St' } })]]);
  const window = {
    location: { hostname },
    parent: null,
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
    BroadcastChannel: undefined,
    JSON,
  });
  vm.runInContext(script, ctx);
  return (origin) => {
    const replies = [];
    const source = { postMessage: (msg, to) => replies.push({ msg, to }) };
    listeners.message({ origin, source, data: { type: 'ev-context:get', requestId: 'r1' } });
    return replies;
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
  'http://localhost:5173',                  // localhost, against the production broker
  'http://127.0.0.1:3000',
  'null',
  '',
];

test('a listed EV app gets the shared state back, to its own origin', () => {
  const ask = boot();
  for (const origin of LISTED) {
    const r = ask(origin);
    assert.equal(r.length, 1, origin);
    assert.equal(r[0].to, origin);
    assert.equal(r[0].msg.value.address.formatted, '1 Main St');
  }
});

test('an origin not on the list gets no reply at all', () => {
  const ask = boot();
  for (const origin of REFUSED) assert.deepEqual(ask(origin), [], origin);
});

test('localhost is answered only by a broker that is itself served from localhost', () => {
  const ask = boot('localhost');
  assert.equal(ask('http://localhost:5173').length, 1);
  assert.equal(ask('http://127.0.0.1:3000').length, 1);
  assert.deepEqual(ask('https://framer.empowered.vote'), []);
});
