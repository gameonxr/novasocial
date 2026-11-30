'use strict';

/**
 * Service-worker lifecycle behavioral contract harness.
 *
 * Executes the REAL sw.js in a detached VM with a synthetic CacheStorage,
 * clients, registration, and fetch implementation. It proves the install
 * verification contract (mandatory vs optional shell assets), skipWaiting
 * gating, activation cleanup, rollback, offline fallback, non-OK cache
 * protection, push, and notificationclick behavior.
 *
 * No network, no browser, no live account action. Complements the static
 * docs/service-worker-contract-harness.js (which pins the source shape).
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const repo = path.resolve(__dirname, '..');
const swPath = path.join(repo, 'sw.js');
const swSource = fs.readFileSync(swPath, 'utf8');
const ORIGIN = 'http://127.0.0.1:8123';
const normalizeUrl = (value) => /^https?:/.test(value) ? value : ORIGIN + (value.startsWith('/') ? value : '/' + value);

const versionMatch = swSource.match(/const CACHE_VERSION = (\d+);/);
const releaseMatch = swSource.match(/const RELEASE_ID = '([^']*)';/);
assert(versionMatch && releaseMatch, 'sw.js must declare CACHE_VERSION and RELEASE_ID');
const CACHE_VERSION = versionMatch[1];
const RELEASE_ID = releaseMatch[1];
const CACHE_NAME = 'novasocial-v' + CACHE_VERSION + '-' + RELEASE_ID;
const ROLLBACK_CACHE_NAME = 'novasocial-v' + (Number(CACHE_VERSION) - 1) + '-' + RELEASE_ID;

function createEnvironment({ failUrls = [], initialCaches = new Map(), fetchImpl = null, sourceOverride = null } = {}) {
  const calls = {
    skipWaiting: 0,
    claim: 0,
    showNotification: [],
    openWindow: [],
    focus: [],
    navigate: [],
    warnings: [],
    deletedCaches: [],
    activated: false,
  };
  const listeners = {};
  const cacheStore = initialCaches;

  const defaultFetch = async (url) => {
    if (failUrls.indexOf(url) !== -1) return { ok: false, status: 404, body: 'not-found:' + url };
    return { ok: true, status: 200, body: 'ok:' + url };
  };
  const fetch = (url) => (fetchImpl ? fetchImpl(url) : defaultFetch(url));

  function makeCache(name) {
    if (!cacheStore.has(name)) cacheStore.set(name, new Map());
    const store = cacheStore.get(name);
    return {
      async add(url) {
        const response = await fetch(url);
        if (!response || !response.ok) throw new Error('cache.add failed for ' + url);
        store.set(normalizeUrl(url), response);
      },
      async addAll(urls) { for (const url of urls) await this.add(url); },
      async put(request, response) { store.set(normalizeUrl(request.url || request), response); },
      async match(request) { return store.get(normalizeUrl(request.url || request)); },
      async keys() { return Array.from(store.keys()).map((url) => ({ url })); },
    };
  }

  const caches = {
    async open(name) { return makeCache(name); },
    async match(request) {
      const url = normalizeUrl(request.url || request);
      for (const [, store] of cacheStore) if (store.has(url)) return store.get(url);
      return undefined;
    },
    async keys() { return Array.from(cacheStore.keys()); },
    async delete(name) { calls.deletedCaches.push(name); return cacheStore.delete(name); },
  };

  const clients = {
    async claim() { calls.claim++; },
    async matchAll() { return []; },
    async openWindow(url) { calls.openWindow.push(url); return {}; },
  };

  const self = {
    location: { origin: ORIGIN },
    registration: {
      async showNotification(title, options) { calls.showNotification.push({ title, options }); },
    },
    addEventListener(type, handler) { (listeners[type] = listeners[type] || []).push(handler); },
    async skipWaiting() { calls.skipWaiting++; },
    clients,
    caches,
    fetch,
    URL,
    console: {
      warn: (...args) => calls.warnings.push(args.join(' ')),
      log: () => {},
      error: () => {},
    },
  };
  self.self = self;

  vm.createContext(self);
  vm.runInContext(sourceOverride || swSource, self, { filename: 'sw.js' });

  return { self, listeners, calls, cacheStore };
}

function installEvent() {
  return { waitUntil(promise) { this.promise = promise; } };
}

function activateEvent() {
  return { waitUntil(promise) { this.promise = promise; } };
}

function fetchEvent(url, mode) {
  return {
    request: { method: 'GET', url, mode: mode || 'cors' },
    respondWith(promise) { this.response = promise; },
  };
}

async function fire(env, type, event) {
  if (type === 'activate') env.calls.activated = true;
  const handlers = env.listeners[type] || [];
  for (const handler of handlers) handler(event);
  if (event.promise) await event.promise;
  if (event.response) return await event.response;
  if (event.wait) await event.wait;
  return undefined;
}

async function runInstall(env) {
  const event = installEvent();
  await fire(env, 'install', event);
  return event.promise;
}

function cacheNames(env) {
  return Array.from(env.cacheStore.keys());
}

// ── 1. Successful installation ────────────────────────────────────────────
(async () => {
  {
    const env = createEnvironment();
    await runInstall(env);
    assert.strictEqual(env.calls.skipWaiting, 1, 'successful install must call skipWaiting exactly once');
    const names = cacheNames(env);
    assert(names.indexOf(CACHE_NAME) !== -1, 'successful install must create the cache');
    const entries = Array.from(env.cacheStore.get(CACHE_NAME).keys()).map((url) => new URL(url).pathname).sort();
    assert.strictEqual(JSON.stringify(entries), JSON.stringify(['/', '/icon-180.png', '/icon-192.png', '/index.html', '/manifest.json']), 'successful install must cache all five shell assets');
    console.log('P1 PASS — successful installation caches 5 shell assets and calls skipWaiting once');
  }

  // ── 2. Mandatory asset failure rejects installation ─────────────────────
  {
    const env = createEnvironment({ failUrls: ['/index.html'] });
    let rejected = false;
    let message = '';
    try { await runInstall(env); } catch (error) { rejected = true; message = String(error && error.message || error); }
    assert(rejected, 'mandatory asset failure must reject installation');
    assert(message.indexOf('/index.html') !== -1, 'rejection must name the failed mandatory asset');
    assert.strictEqual(env.calls.skipWaiting, 0, 'skipWaiting must not run when a mandatory asset fails');
    const entries = env.cacheStore.has(CACHE_NAME) ? Array.from(env.cacheStore.get(CACHE_NAME).keys()) : [];
    assert(entries.indexOf('/index.html') === -1, 'failed mandatory asset must not be present in the cache');
    console.log('P2 PASS — mandatory asset failure rejects install and blocks skipWaiting');
  }

  // ── 3. Optional asset failure does not block installation ───────────────
  {
    const env = createEnvironment({ failUrls: ['/icon-180.png'] });
    let rejected = false;
    try { await runInstall(env); } catch (error) { rejected = true; }
    assert(!rejected, 'optional asset failure must not reject installation');
    assert.strictEqual(env.calls.skipWaiting, 1, 'optional asset failure must still allow skipWaiting');
    const entries = Array.from(env.cacheStore.get(CACHE_NAME).keys()).map((url) => new URL(url).pathname).sort();
    assert(entries.indexOf('/index.html') !== -1 && entries.indexOf('/') !== -1 && entries.indexOf('/manifest.json') !== -1, 'mandatory assets must remain cached when an optional asset fails');
    assert(env.calls.warnings.some((line) => line.indexOf('/icon-180.png') !== -1), 'optional failure must be logged');
    console.log('P3 PASS — optional asset failure is logged without failing installation');
  }

  // ── 4. Previous worker preservation / no activation on failed install ───
  {
    const env = createEnvironment({ failUrls: ['/manifest.json'] });
    let rejected = false;
    try { await runInstall(env); } catch (error) { rejected = true; }
    assert(rejected, 'failed install must reject');
    assert.strictEqual(env.calls.skipWaiting, 0, 'failed install must not skip waiting');
    assert.strictEqual(env.calls.claim, 0, 'failed install must never reach activate/claim');
    assert.strictEqual(env.calls.activated, false, 'failed install must not mark an activation');
    console.log('P4 PASS — failed installation leaves the previous worker in control (no skipWaiting, no claim)');
  }

  // ── 5. Activation cache cleanup ─────────────────────────────────────────
  {
    const initial = new Map([
      [ROLLBACK_CACHE_NAME, new Map([['/old', { ok: true, status: 200 }]])],
      [CACHE_NAME, new Map([['/new', { ok: true, status: 200 }]])],
    ]);
    const env = createEnvironment({ initialCaches: initial });
    await fire(env, 'activate', activateEvent());
    assert.deepStrictEqual(env.calls.deletedCaches, [ROLLBACK_CACHE_NAME], 'activation must delete only non-current caches');
    assert(env.cacheStore.has(CACHE_NAME), 'activation must keep the current cache');
    assert.strictEqual(env.calls.claim, 1, 'activation must claim clients');
    console.log('P5 PASS — activation deletes old caches and keeps the current cache');
  }

  // ── 6. Rollback activation keeps the rolled-back cache ──────────────────
  {
    const rollbackSource = swSource.replace('const CACHE_VERSION = ' + CACHE_VERSION + ';', 'const CACHE_VERSION = ' + (Number(CACHE_VERSION) - 1) + ';');
    assert(rollbackSource !== swSource, 'rollback fixture must change the cache name');
    const initial = new Map([
      [ROLLBACK_CACHE_NAME, new Map([['/old', { ok: true, status: 200 }]])],
      [CACHE_NAME, new Map([['/new', { ok: true, status: 200 }]])],
    ]);
    const env = createEnvironment({ initialCaches: initial, sourceOverride: rollbackSource });
    await fire(env, 'activate', activateEvent());
    assert.deepStrictEqual(env.calls.deletedCaches, [CACHE_NAME], 'rollback activation must delete the newer cache');
    assert(env.cacheStore.has(ROLLBACK_CACHE_NAME), 'rollback activation must keep the rolled-back cache');
    console.log('P6 PASS — rollback activation keeps the previous cache and removes the newer one');
  }

  // ── 7. Offline navigation fallback ──────────────────────────────────────
  {
    const initial = new Map([
      [CACHE_NAME, new Map([[ORIGIN + '/', { ok: true, status: 200, body: 'cached-shell' }]])],
    ]);
    const env = createEnvironment({ initialCaches: initial, fetchImpl: async () => { throw new Error('offline'); } });
    const response = await fire(env, 'fetch', fetchEvent(ORIGIN + '/', 'navigate'));
    assert(response && response.body === 'cached-shell', 'offline navigation must fall back to the cached shell');
    console.log('P7 PASS — offline navigation falls back to the cached shell');
  }

  // ── 8. Non-OK responses are not cached (navigation + asset) ─────────────
  {
    const env = createEnvironment({ fetchImpl: async (url) => ({ ok: false, status: 404, body: 'missing' }) });
    const nav = await fire(env, 'fetch', fetchEvent(ORIGIN + '/missing-page', 'navigate'));
    assert(nav && nav.status === 404, 'navigation non-OK must return the response');
    assert(!env.cacheStore.has(CACHE_NAME) || !env.cacheStore.get(CACHE_NAME).has(ORIGIN + '/missing-page'), 'navigation non-OK must not be cached');

    const env2 = createEnvironment({ fetchImpl: async (url) => ({ ok: false, status: 404, body: 'missing' }) });
    const asset = await fire(env2, 'fetch', fetchEvent(ORIGIN + '/missing.js'));
    assert(asset && asset.status === 404, 'asset non-OK must return the response');
    assert(!env2.cacheStore.has(CACHE_NAME) || !env2.cacheStore.get(CACHE_NAME).has(ORIGIN + '/missing.js'), 'asset non-OK must not be cached');
    console.log('P8 PASS — non-OK responses are returned but never cached');
  }

  // ── 9. Push handler ─────────────────────────────────────────────────────
  {
    const env = createEnvironment();
    const pushEvent = {
      data: { json: () => ({ title: 'Hi', body: 'Body', icon: '/i.png', url: '/?p=1', tag: 't1' }), text: () => 'text-fallback' },
      waitUntil(promise) { this.wait = promise; },
    };
    await fire(env, 'push', pushEvent);
    assert.strictEqual(env.calls.showNotification.length, 1, 'push must show one notification');
    assert.strictEqual(env.calls.showNotification[0].title, 'Hi', 'push must use the payload title');
    assert.strictEqual(env.calls.showNotification[0].options.data.url, '/?p=1', 'push must carry the deep-link URL');
    assert.strictEqual(env.calls.showNotification[0].options.tag, 't1', 'push must carry the tag');

    const env2 = createEnvironment();
    const fallbackEvent = {
      data: { json: () => { throw new Error('bad json'); }, text: () => 'text-fallback' },
      waitUntil(promise) { this.wait = promise; },
    };
    await fire(env2, 'push', fallbackEvent);
    assert.strictEqual(env2.calls.showNotification[0].title, 'NovaSocial', 'invalid JSON must fall back to the app title');
    assert.strictEqual(env2.calls.showNotification[0].options.body, 'text-fallback', 'invalid JSON must use the text fallback');
    console.log('P9 PASS — push handles JSON and text fallback');
  }

  // ── 10. Notificationclick handler ───────────────────────────────────────
  {
    const env = createEnvironment();
    const click = {
      notification: { close() { env.calls.closed = true; }, data: { url: '/?p=abc' } },
      waitUntil(promise) { this.wait = promise; },
    };
    await fire(env, 'notificationclick', click);
    assert(env.calls.closed, 'notificationclick must close the notification');
    assert.deepStrictEqual(env.calls.openWindow, ['/?p=abc'], 'notificationclick must open a window when no client exists');

    const env2 = createEnvironment();
    env2.self.clients.matchAll = async () => [{ url: ORIGIN + '/', focus() { env2.calls.focus.push('focus'); }, navigate(url) { env2.calls.navigate.push(url); } }];
    const click2 = {
      notification: { close() { env2.calls.closed = true; }, data: { url: '/?p=xyz' } },
      waitUntil(promise) { this.wait = promise; },
    };
    await fire(env2, 'notificationclick', click2);
    assert.deepStrictEqual(env2.calls.focus, ['focus'], 'notificationclick must focus an existing client');
    assert.deepStrictEqual(env2.calls.navigate, ['/?p=xyz'], 'notificationclick must navigate an existing client');
    assert.deepStrictEqual(env2.calls.openWindow, [], 'notificationclick must not open a window when a client exists');
    console.log('P10 PASS — notificationclick focuses/navigates existing clients and opens a window when none exists');
  }

  console.log('SERVICE_WORKER_LIFECYCLE_BEHAVIOR_CONTRACT_HARNESS=PASS');
  console.log('CASES=10');
  console.log('LIVE_NETWORK_CALLS=0');
  console.log('LIVE_DATABASE_MUTATIONS=0');
  console.log('LIVE_ACCOUNT_ACTIONS=0');
})().catch((error) => {
  console.error('SERVICE_WORKER_LIFECYCLE_BEHAVIOR_CONTRACT_HARNESS=FAIL');
  console.error(error && error.stack || error);
  process.exitCode = 1;
});
