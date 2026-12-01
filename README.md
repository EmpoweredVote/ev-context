# ev-context

Cross-subdomain shared client state for Empowered Vote apps — compass answers, address, read-rank verdicts, anything the user owns that should follow them across subdomains.

## What it is

A single static HTML page that owns the canonical guest state in `localStorage` on its own origin (`https://context.empowered.vote/`). Every EV app (`compass.`, `essentials.`, `readrank.`, `treasurytracker.`, …) embeds it as a hidden iframe and reads/writes via `postMessage`. Browsers isolate `localStorage` per full origin, so without this broker each subdomain has its own siloed copy. With it, all subdomains see the same data — guests get a unified context that follows them across apps without ever signing in.

Live updates fan out across tabs via a `BroadcastChannel` inside the broker, so saving in one tab updates the radar / address / verdicts in every other open tab instantly.

## Wire format

The broker is intentionally schemaless — store anything serializable. By convention EV apps namespace their data under top-level keys:

```json
{
  "compass": {
    "a": { "abortion": 5, "guns": 3 },
    "s": ["uuid", "uuid"],
    "i": { "abortion": true },
    "w": { "abortion": "free-form write-in" }
  },
  "address": {
    "formatted": "100 W Kirkwood Ave, Bloomington, IN 47404",
    "lat": 39.1653,
    "lng": -86.5264
  },
  "verdicts": { "quote-id": "agreed" }
}
```

Each app reads/writes only its own slice and merges back the whole object. The broker doesn't enforce or interpret any schema.

## postMessage protocol

| Inbound message                                    | Outbound reply                                       |
|----------------------------------------------------|------------------------------------------------------|
| `{ type: 'ev-context:get', requestId }`            | `{ type: 'ev-context:value', value, requestId }`     |
| `{ type: 'ev-context:set', value, requestId }`     | `{ type: 'ev-context:ack', ok, requestId }`          |
| `{ type: 'ev-context:subscribe', requestId }`      | `{ type: 'ev-context:value', value, requestId }` then `update`s |
| `{ type: 'ev-context:clear', requestId }`          | `{ type: 'ev-context:ack', ok, requestId }`          |

Live push (no requestId): `{ type: 'ev-context:update', value }` — fires whenever any tab on any allowed origin writes a new value.

On iframe load the broker also posts `{ type: 'ev-context:ready' }` to its parent so embedders know they can start sending requests.

## Origin allowlist

The broker answers only EV's own apps, **named one by one** in `EV_APP_ORIGINS` in
`broker.js` (security audit F6-02, founder decision 2026-11-29). There is no wildcard:
`framer.empowered.vote` (hosted by Framer) and any subdomain added later are refused until
someone adds them to the list. A message from any other origin gets no reply.

`broker.js` holds the canonical copy of the list. Three other places must match it, and a
new app is added to all four in the same change:

- `ev-accounts`: `app/src/lib/evAppOrigins.ts` and `admin/src/lib/evAppOrigins.ts` (where a
  freshly signed-in visitor may be sent)
- `CompassV2`: `src/lib/evAppOrigins.js` (the "Return to profile" link)
- `ev-infra` `render.yaml`: the broker's `frame-ancestors` header

### Local development — no setup needed

A local page (`http://localhost` or `http://127.0.0.1`, any port) is answered by the live
broker, but **only from a separate practice store** (`evContext:practice`). Local apps share
that store with each other, so cross-app sharing works in development exactly as before, and
the compass smoke test keeps working. A local page can never read, change or clear a
visitor's real data, and live updates never cross between the two stores. A message from any
other origin gets no reply.

### No inline script

`index.html` only loads `broker.js`; it carries no inline script and no inline event
handler, so the page can be served with a `script-src 'self'` Content-Security-Policy
(security audit F6-03). The broker makes no network request: it talks only through
`postMessage`, `BroadcastChannel` and `localStorage`. `test/index-csp.test.mjs` checks both.

Tests: `node --test test/`.

## Deployment

Deploy as a Render Static Site:

1. Create a new static site at `context.empowered.vote` (or whichever subdomain you choose — the client lib defaults to `https://context.empowered.vote/`).
2. Build command: empty
3. Publish directory: `.`
4. Response headers: set in `EmpoweredVote/ev-infra`. The `frame-ancestors` list there must match `EV_APP_ORIGINS`.

That's it — there's no build step. Once deployed, every EV app importing `evContext` from `@empoweredvote/ev-ui` automatically picks it up.

## Render settings live in ev-infra

This repo's Render services (`ev-context`) are managed by the Render Blueprint in
[`EmpoweredVote/ev-infra`](https://github.com/EmpoweredVote/ev-infra) (`render.yaml`).

- Build and start commands, rewrites, headers, custom domains, plans, cron
  schedules and build filters change **only through a PR to ev-infra**. Render
  syncs its `main` branch automatically.
- A setting changed in the Render dashboard is **undone on the next sync**.
- Env var **values** are the exception: set them in the Render dashboard. Add a
  new variable's name to ev-infra (with `sync: false`) so the record stays complete.
- Do not add a `render.yaml` to this repo. Render does not read it.
