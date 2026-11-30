const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const repo = path.resolve(__dirname, '..');
const serviceWorker = fs.readFileSync(path.join(repo, 'sw.js'), 'utf8');

/* 2026-11-28 contract sync: the 2026-09-30 cache-poison repair (commit 822d0b8c)
   deliberately bumped the cache name v1 → v2 so deploy-time invalidation drops
   any v1 entry that the old non-OK-caching bug stored. The contract now pins v2
   AND the two non-OK guards that motivated the bump. */
/* 2026-11-30 Phase 2 (owner-approved B): the cache name is composed from
   CACHE_VERSION and a release-time RELEASE_ID. RELEASE_ID is a 14-digit UTC
   timestamp stamped by scripts/stamp-sw-release.js. The placeholder is allowed
   in the repository but must never be deployable; the release script's --check
   mode and this harness enforce that in both states. */
assert(serviceWorker.includes("const CACHE_NAME = 'novasocial-v' + CACHE_VERSION + '-' + RELEASE_ID;"), 'cache name must be composed from CACHE_VERSION and RELEASE_ID');
const cacheVersionMatch = serviceWorker.match(/const CACHE_VERSION = (\d+);/);
assert(cacheVersionMatch, 'CACHE_VERSION must be an integer');
const releaseIdMatch = serviceWorker.match(/const RELEASE_ID = '([^']*)';/);
assert(releaseIdMatch, 'RELEASE_ID must be declared');
const RELEASE_PLACEHOLDER = '00000000000000';
assert(releaseIdMatch[1] === RELEASE_PLACEHOLDER || /^\d{14}$/.test(releaseIdMatch[1]), 'RELEASE_ID must be the known placeholder or a 14-digit UTC timestamp');
assert(!/const RELEASE_ID = '\d{8}-\d{6}'/.test(serviceWorker), 'RELEASE_ID must not use the inconsistent YYYYMMDD-HHMMSS format');

/* Release-process guard: the stamping script must exist, and its --check mode
   must reject the placeholder while accepting a stamped release id. The harness
   asserts the correct outcome for whichever state the repository is in. */
const stampScript = path.join(repo, 'scripts', 'stamp-sw-release.js');
assert(fs.existsSync(stampScript), 'release stamping script must exist at scripts/stamp-sw-release.js');
const releaseCheck = spawnSync(process.execPath, [stampScript, '--check'], { encoding: 'utf8' });
if (releaseIdMatch[1] === RELEASE_PLACEHOLDER) {
  assert.notStrictEqual(releaseCheck.status, 0, 'release --check must reject the placeholder');
  assert(String(releaseCheck.stderr).indexOf('placeholder') !== -1, 'release --check must name the placeholder problem clearly');
} else {
  assert.strictEqual(releaseCheck.status, 0, 'release --check must accept a stamped release id');
}
for (const url of ['/', '/index.html', '/icon-192.png', '/icon-180.png', '/manifest.json']) {
  assert(serviceWorker.includes(`'${url}'`), `service worker shell cache must include ${url}`);
}
assert((serviceWorker.match(/if \(response && response\.ok\) \{/g) || []).length === 2, 'both navigation and asset cache-put paths must retain the non-OK guard');

assert(serviceWorker.includes("self.addEventListener('install'"), 'install handler must remain');
assert(serviceWorker.includes("self.addEventListener('activate'"), 'activate handler must remain');
assert(serviceWorker.includes('self.skipWaiting()'), 'install handler must retain skipWaiting');
assert(serviceWorker.includes('self.clients.claim()'), 'activate handler must retain clients.claim');

assert(serviceWorker.includes("if (event.request.method !== 'GET') return;"), 'non-GET requests must bypass the service worker');
assert(serviceWorker.includes('if (url.origin !== self.location.origin) return;'), 'cross-origin requests must bypass the service worker');
assert(serviceWorker.includes("if (event.request.mode === 'navigate')"), 'navigation requests must retain a dedicated branch');
assert(serviceWorker.includes("return fetch(event.request)"), 'navigation requests must remain network-first');
assert(serviceWorker.includes("return cached || fetch(event.request)"), 'non-navigation assets must remain cache-first');
assert(serviceWorker.includes(".catch(() => cached || caches.match('/'))"), 'navigation must fall back to cached shell content');

assert(serviceWorker.includes("self.addEventListener('push'"), 'push handler must remain');
assert(serviceWorker.includes('event.data.json()'), 'push handler must parse JSON payloads');
assert(serviceWorker.includes("event.data.text()"), 'push handler must retain text fallback');
assert(serviceWorker.includes('self.registration.showNotification(title, options)'), 'push handler must display a notification');
assert(serviceWorker.includes("data.url || '/'"), 'push notification must retain a root fallback URL');

assert(serviceWorker.includes("self.addEventListener('notificationclick'"), 'notificationclick handler must remain');
assert(serviceWorker.includes('event.notification.close()'), 'notificationclick must close the notification');
assert(serviceWorker.includes("clients.matchAll({ type: 'window', includeUncontrolled: true })"), 'notificationclick must inspect open app clients');
assert(serviceWorker.includes('client.focus()'), 'notificationclick must focus an existing client');
assert(serviceWorker.includes('client.navigate(targetUrl)'), 'notificationclick must navigate an existing client');
assert(serviceWorker.includes('clients.openWindow(targetUrl)'), 'notificationclick must open a new client when none exists');

assert(!/importScripts\s*\(|<script\b|src\/core|src\/features/.test(serviceWorker), 'service worker must remain isolated from application modules');

console.log('SERVICE_WORKER_CONTRACT_HARNESS=PASS');
console.log('CACHE_NAME=novasocial-v' + cacheVersionMatch[1] + '-' + releaseIdMatch[1]);
console.log('RELEASE_ID=' + releaseIdMatch[1]);
console.log('RELEASE_CHECK=' + (releaseIdMatch[1] === RELEASE_PLACEHOLDER ? 'REJECTED_PLACEHOLDER' : 'ACCEPTED'));
console.log('SHELL_URLS=5');
console.log('LIFECYCLE_HANDLERS=2');
console.log('PUSH_HANDLERS=2');
console.log('APPLICATION_IMPORTS=0');
