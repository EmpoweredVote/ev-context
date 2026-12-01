
(function () {
  'use strict';

  var CHANNEL_NAME = 'ev-context-broker';

  // Two stores, kept apart in every path below: read, write, clear, live push to
  // this tab's subscribers, and the cross-tab channel.
  //   'live'     — the visitor's real address, compass answers and verdicts.
  //   'practice' — test data for local development pages only.
  var STORES = { live: 'evContext', practice: 'evContext:practice' };

  // EV's own apps, named one by one (security audit F6-02, founder decision
  // 2026-11-29). Only these origins reach the visitor's real data. There is no
  // wildcard: a subdomain EV does not host (framer.empowered.vote) or one added
  // later is refused until it is named here.
  // THIS IS THE CANONICAL COPY. Others must match it exactly:
  //   - ev-accounts: app/src/lib/evAppOrigins.ts and admin/src/lib/evAppOrigins.ts
  //   - CompassV2:   src/lib/evAppOrigins.js
  //   - ev-infra render.yaml: the broker's frame-ancestors header
  var EV_APP_ORIGINS = [
    'https://empowered.vote',
    'https://www.empowered.vote',
    'https://alpha.empowered.vote',
    'https://compass.empowered.vote',
    'https://essentials.empowered.vote',
    'https://profile.empowered.vote',
    'https://app.empowered.vote',
    'https://login.empowered.vote',
    'https://accounts.empowered.vote',
    'https://civicspaces.empowered.vote',
    'https://ctc.empowered.vote',
    'https://badges.empowered.vote',
    'https://listening.empowered.vote',
    'https://quests.empowered.vote',
    'https://fallacyfinders.empowered.vote',
    'https://focusedcommunities.empowered.vote',
    'https://fc.empowered.vote',
    'https://otr.empowered.vote',
    'https://ontherecord.empowered.vote',
    'https://readrank.empowered.vote',
    'https://financials.empowered.vote',
    'https://tt.empowered.vote',
    'https://treasurytracker.empowered.vote'
  ];

  // A local development page (any port). It is answered so local apps and the
  // compass smoke test work with no setup, but ONLY from the practice store: a
  // program on the visitor's computer can never read or change their real data.
  var LOCAL_ORIGIN = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;

  /** Which store an origin may use: 'live', 'practice', or null (no reply). */
  function storeFor(origin) {
    if (!origin || typeof origin !== 'string') return null;
    if (EV_APP_ORIGINS.indexOf(origin) !== -1) return 'live';
    if (LOCAL_ORIGIN.test(origin)) return 'practice';
    return null;
  }

  function readState(store) {
    try {
      var raw = localStorage.getItem(STORES[store]);
      if (!raw) return null;
      return JSON.parse(raw);
    } catch (e) { return null; }
  }

  function writeState(store, value) {
    try {
      if (value == null) {
        localStorage.removeItem(STORES[store]);
      } else {
        localStorage.setItem(STORES[store], JSON.stringify(value));
      }
      return true;
    } catch (e) { return false; }
  }

  var channel = null;
  try { channel = new BroadcastChannel(CHANNEL_NAME); } catch (e) {}

  var subscribers = [];

  // Every subscriber of the store gets the update, INCLUDING the window that wrote it.
  // That echo is load-bearing: the compass's merge logic and its smoke tests
  // (remote-update-persists, lens-overlay-not-published-as-compass, remote-clear-propagates)
  // expect a writer to hear its own write back. The broker before 2026-11-29 meant to skip
  // the writer but compared a subscriber record to a window, so it always echoed; keep that.
  function pushUpdate(store, value) {
    var msg = { type: 'ev-context:update', value: value };
    subscribers = subscribers.filter(function (s) {
      try {
        if (s.store !== store) return true;
        s.source.postMessage(msg, s.origin);
        return true;
      } catch (e) { return false; }
    });
  }

  function broadcast(store, value) {
    if (!channel) return;
    try { channel.postMessage({ type: 'broadcast:update', store: store, value: value }); } catch (e) {}
  }

  if (channel) {
    channel.onmessage = function (ev) {
      var d = ev && ev.data;
      if (!d || d.type !== 'broadcast:update' || !STORES.hasOwnProperty(d.store)) return;
      pushUpdate(d.store, d.value);
    };
  }

  window.addEventListener('storage', function (ev) {
    var store = null;
    for (var name in STORES) if (STORES[name] === ev.key) store = name;
    if (!store) return;
    var next = null;
    try { next = ev.newValue ? JSON.parse(ev.newValue) : null; } catch (e) {}
    pushUpdate(store, next);
  });

  function subscriberFor(source) {
    for (var i = 0; i < subscribers.length; i++) if (subscribers[i].source === source) return subscribers[i];
    return null;
  }

  window.addEventListener('message', function (event) {
    var store = storeFor(event.origin);
    if (!store) return;
    var data = event.data;
    if (!data || typeof data !== 'object') return;
    var type = data.type;
    var requestId = data.requestId;
    var source = event.source;
    var origin = event.origin;

    function reply(payload) {
      if (!source) return;
      try { source.postMessage(payload, origin); } catch (e) {}
    }

    function track() {
      if (!subscriberFor(source)) subscribers.push({ source: source, origin: origin, store: store });
    }

    if (type === 'ev-context:get') {
      reply({ type: 'ev-context:value', requestId: requestId, value: readState(store) });
      return;
    }

    if (type === 'ev-context:set') {
      var ok = writeState(store, data.value);
      reply({ type: 'ev-context:ack', requestId: requestId, ok: ok });
      if (ok) {
        track();
        pushUpdate(store, data.value);
        broadcast(store, data.value);
      }
      return;
    }

    if (type === 'ev-context:subscribe') {
      track();
      reply({ type: 'ev-context:value', requestId: requestId, value: readState(store) });
      return;
    }

    if (type === 'ev-context:clear') {
      writeState(store, null);
      reply({ type: 'ev-context:ack', requestId: requestId, ok: true });
      pushUpdate(store, null);
      broadcast(store, null);
      return;
    }
  });

  if (window.parent && window.parent !== window) {
    try { window.parent.postMessage({ type: 'ev-context:ready' }, '*'); } catch (e) {}
  }
}());
