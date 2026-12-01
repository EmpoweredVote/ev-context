// Security audit 2026-12, F6-03. The broker page is about to be served with a
// Content-Security-Policy whose script-src allows script FILES from this site only. A
// browser under that policy refuses an inline <script> body, an inline event-handler
// attribute (onload=, onclick=, ...) and a javascript: URL. So index.html must load the
// broker from broker.js. These tests fail on the old index.html, which carried the broker
// inline. No DOM library here, so the page is read as text with regular expressions
// (HTML comments stripped first). Run: node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';

const ROOT = new URL('../', import.meta.url);
const html = readFileSync(new URL('index.html', ROOT), 'utf8').replace(/<!--[\s\S]*?-->/g, '');
const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)]
  .map((m) => ({ attrs: m[1], body: m[2], src: (m[1].match(/\bsrc\s*=\s*"([^"]*)"/) || [])[1] }));
const tags = html.replace(/(<script\b[^>]*>)[\s\S]*?(<\/script>)/gi, '$1$2').match(/<[a-zA-Z][^>]*>/g) || [];

test('every <script> in index.html has a src and no body', () => {
  assert.ok(scripts.length > 0, 'no <script> found; the scan is blind');
  for (const s of scripts) {
    assert.ok(s.src, `<script${s.attrs}> has no src`);
    assert.equal(s.body.trim(), '', `<script src="${s.src}"> has a body`);
  }
});

test('the broker loads from /broker.js, once, as a plain script in <body>', () => {
  assert.deepEqual(scripts.map((s) => s.src), ['/broker.js']);
  assert.doesNotMatch(scripts[0].attrs, /\basync\b|\bdefer\b|type="module"/);
  const body = html.split(/<body\b[^>]*>/i)[1] || '';
  assert.match(body, /<script src="\/broker\.js"><\/script>/);
  assert.ok(existsSync(new URL('broker.js', ROOT)), 'broker.js is missing');
});

test('no inline event-handler attribute and no javascript: URL', () => {
  for (const t of tags) {
    assert.doesNotMatch(t, /\son[a-z]+\s*=/i, t);
    assert.doesNotMatch(t, /=\s*["']?\s*javascript:/i, t);
  }
});

test('control: the scans see a planted inline script, handler and javascript: URL', () => {
  const planted = '<a href="javascript:void(0)" onclick="x()">x</a><script>go()</script>';
  assert.equal([...planted.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)].filter((m) => m[2].trim()).length, 1);
  assert.match(planted, /\son[a-z]+\s*=/i);
  assert.match(planted, /=\s*["']?\s*javascript:/i);
});

// The CSP's connect-src depends on this: the broker talks only through postMessage,
// BroadcastChannel and localStorage. If it ever starts making requests, the policy
// must change with it.
test('broker.js makes no network request and evaluates no strings', () => {
  const src = readFileSync(new URL('broker.js', ROOT), 'utf8');
  for (const re of [/\bfetch\s*\(/, /XMLHttpRequest/, /sendBeacon/, /WebSocket/, /EventSource/, /\bimport\s*\(/, /\beval\s*\(/, /new Function/]) {
    assert.doesNotMatch(src, re);
  }
});
