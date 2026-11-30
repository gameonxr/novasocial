# NovaSocial — Phase 2 Implementation Plan
## Controlled Service-Worker Repair

**Phase:** 2 — Planning only. No implementation, no commit, no push.
**Date:** 2026-11-28
**Branch:** `Branch2`
**Baseline HEAD:** `2fd98b5624085e422b822d3c113cc06f509794f2`
**Protected main:** `df54898365bc6994b4e321cebc68313a8916fdf4`
**Phase 1 verdict:** RISK CONFIRMED — DESIGN DECISION REQUIRED

> Restored 2026-11-30 after a sandbox recycle removed the untracked file; content matches the reviewed original.
> This document is a plan. No runtime file was modified. The diffs below are **PROPOSED — NOT APPLIED**.

---

## 1. Exact root cause

### A. Install-failure defect (priority 1)

Current `sw.js:20-25`:

```js
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(CACHE_URLS)).catch(() => {})
  );
  self.skipWaiting();
});
```

Four independent defects combine:

1. **`cache.addAll()` is atomic.** One failing URL rejects the whole operation, so a single missing icon or shell file prevents the entire shell from being cached.
2. **The rejection is swallowed** by `.catch(() => {})`. The `waitUntil` promise resolves successfully, so the browser treats installation as complete.
3. **`skipWaiting()` is unconditional** and outside the `waitUntil` chain. It runs even when the cache is empty.
4. **No mandatory/optional distinction exists.** Icons and the core document are treated as equally required, so a cosmetic asset can abort the offline shell.

Result: the new worker activates with an empty or partial cache, deletes the old cache, and the offline fallback (`caches.match('/')`) returns `undefined`. Reproduced in Phase 1: a missing `icon-180.png` produced `{"novasocial-v5":[]}` and offline reload failed.

### B. HA-M5 — manual cache versioning (priority 2)

Current `sw.js:7`:

```js
const CACHE_NAME = 'novasocial-v2';
```

- The cache name is a manually maintained constant with no link to an app version, commit, or release timestamp.
- Non-navigation same-origin GETs are served **cache-first** (`sw.js:62-73`), so a same-URL asset remains stale until the cache name changes.
- The Sep 30 commit message says “bump this name on every deploy,” but nothing enforces it. A forgotten bump silently serves old modules after a release.
- Reproduced in Phase 1: the server content changed, the SW still returned the old content; a cache-name bump cleared it.

### C. Old-client cache loss (priority 3, owner decision)

Current `sw.js:27-35`:

```js
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))
      );
    }).then(() => self.clients.claim())
  );
});
```

- Activation deletes **every** cache except the new one and claims all clients immediately.
- An old open page that later requests a chunk removed from the new release gets a network 404, because the old cache that could have served it is gone.
- Reproduced in Phase 1: a chunk cached under v3 returned 200 while v3 was active; after v4 activated, the same request returned 404.

---

## 2. Proposed minimal diff — A (install-failure fix)

**PROPOSED — NOT APPLIED.** Only `sw.js` changes. Fetch, push, and notificationclick handlers are untouched.

```diff
--- a/sw.js
+++ b/sw.js
@@
-const CACHE_NAME = 'novasocial-v2'; // POST-MIGRATION REPAIR: bumped from v1 —
-// deploy-time invalidation drops every v1 entry, including any 404/error
-// responses the old non-OK-caching bug stored. Bump this name on every
-// release so stale/poisoned entries can never outlive a deploy.
-const CACHE_URLS = [
-  '/',
-  '/index.html',
-  '/icon-192.png',
-  '/icon-180.png',
-  '/manifest.json'
-];
+// Cache versioning: see section 5. CACHE_VERSION changes only when the cache
+// schema/policy changes; RELEASE_ID is stamped by scripts/stamp-sw-release.js.
+const CACHE_VERSION = 3;
+const RELEASE_ID = '20261128-000000'; // stamped at release time
+const CACHE_NAME = 'novasocial-v' + CACHE_VERSION + '-' + RELEASE_ID;
+
+// Mandatory shell assets: the offline document and PWA metadata. If any of
+// these fail to cache, installation fails and the previous worker stays active.
+const MANDATORY_SHELL = new Set(['/', '/index.html', '/manifest.json']);
+// Optional shell assets: icons enhance the PWA but are not required to render.
+const OPTIONAL_SHELL = new Set(['/icon-192.png', '/icon-180.png']);
+const CACHE_URLS = Array.from(MANDATORY_SHELL).concat(Array.from(OPTIONAL_SHELL));
@@
 self.addEventListener('install', (event) => {
-  event.waitUntil(
-    caches.open(CACHE_NAME).then((cache) => cache.addAll(CACHE_URLS)).catch(() => {})
-  );
-  self.skipWaiting();
+  event.waitUntil((async () => {
+    const cache = await caches.open(CACHE_NAME);
+    // Per-asset results: a missing optional asset must not abort the shell.
+    const results = await Promise.allSettled(CACHE_URLS.map((url) => cache.add(url)));
+    const failedMandatory = [];
+    results.forEach((result, index) => {
+      const url = CACHE_URLS[index];
+      if (result.status === 'rejected') {
+        if (MANDATORY_SHELL.has(url)) failedMandatory.push(url);
+        else console.warn('SW optional shell asset failed:', url, result.reason);
+      }
+    });
+    if (failedMandatory.length) {
+      // Rejecting waitUntil fails the install; the browser discards this
+      // worker and keeps the previously active worker.
+      throw new Error('SW install aborted — mandatory shell assets failed: ' + failedMandatory.join(', '));
+    }
+    // Only a fully verified mandatory shell may activate immediately.
+    await self.skipWaiting();
+  })());
 });
```

### Why this is safe

- `Promise.allSettled()` is used only to **collect** per-asset results; mandatory success is checked explicitly. It is not treated as “all settled = success.”
- A failed mandatory asset rejects `waitUntil`, so the new worker never reaches `activate`; the previous active worker and its cache remain.
- `skipWaiting()` is inside the success path only. No empty-cache activation.
- A failed optional asset logs a warning and leaves the rest of the shell intact; the missing icon is fetched and cached later by the normal fetch path.
- The existing `response.ok` guards, push handler, and notificationclick handler are untouched.
- If the new cache name equals the currently active name (re-install of the same release), a mandatory failure leaves the active cache’s existing entries intact; `cache.add` does not write on rejection.

### Deliberate non-goal

The fix does **not** delete the partially written cache on failure. Deleting it could remove the active cache when the name is unchanged. The partial cache is harmless: the failed worker is discarded, and the next successful activation deletes non-current caches.

---

## 3. Proposed minimal diff — B (automatic cache versioning)

**PROPOSED — NOT APPLIED.**

### B1. Constants in `sw.js`

```diff
-const CACHE_NAME = 'novasocial-v2';
+const CACHE_VERSION = 3;
+const RELEASE_ID = '20261128-000000'; // stamped by scripts/stamp-sw-release.js
+const CACHE_NAME = 'novasocial-v' + CACHE_VERSION + '-' + RELEASE_ID;
```

### B2. Release-time stamping script (new)

`scripts/stamp-sw-release.js`:

```js
#!/usr/bin/env node
// Stamps RELEASE_ID in sw.js with a UTC timestamp. Run once per release.
const fs = require('fs');
const path = require('path');
const file = path.join(__dirname, '..', 'sw.js');
const src = fs.readFileSync(file, 'utf8');
const id = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14); // YYYYMMDDHHMMSS
const next = src.replace(/const RELEASE_ID = '[^']*';/, `const RELEASE_ID = '${id}';`);
if (next === src) throw new Error('RELEASE_ID line not found in sw.js');
fs.writeFileSync(file, next);
console.log('Stamped RELEASE_ID=' + id + ' -> ' + file);
```

### B3. Contract guard in `docs/service-worker-contract-harness.js`

```diff
-assert(serviceWorker.includes("const CACHE_NAME = 'novasocial-v2';"), 'service worker cache name must remain at the post-repair v2');
+assert(serviceWorker.includes("const CACHE_NAME = 'novasocial-v' + CACHE_VERSION + '-' + RELEASE_ID;"), 'cache name must be release-stamped');
+assert(/const RELEASE_ID = '\d{14}';/.test(serviceWorker), 'RELEASE_ID must be a stamped UTC timestamp, not a placeholder');
+assert(!serviceWorker.includes("RELEASE_ID = '20261128-000000'"), 'RELEASE_ID must not remain the placeholder');
```

### Comparison of options

| Option | Freshness | Traceability | Churn | Build system | Vercel config | Verdict |
|---|---|---|---|---|---|---|
| Simple constant (`novasocial-v3`) | Depends on manual bump | Commit message only | One cache per bump | No | No | Smallest, but forgettable |
| **Release-time stamp (recommended)** | Guaranteed per release | Timestamp in the cache name | One cache per runtime release | No (one Node script) | No | **Smallest reliable** |
| Deploy-generated SHA | Guaranteed | Git SHA | One per deploy | Needs a build/deploy step | Likely yes | Overkill |
| Content hash | Guaranteed for hashed assets | Hash | Only when content changes | Yes (hash/rewrite) | Likely yes | Not minimal |

**Recommendation:** release-time stamp. It is one small script, requires no build system and no Vercel configuration change, and the cache name is traceable to the release timestamp recorded in the release commit. Run the stamp only for runtime releases (not docs-only commits) to avoid unnecessary churn.

### Release procedure (to document)

1. Confirm the release changes runtime assets (`index.html`, `sw.js`, `src/`, icons, manifest). Docs-only releases skip the stamp.
2. Run `node scripts/stamp-sw-release.js`.
3. Verify `sw.js` contains the new `RELEASE_ID` and the cache-name expression.
4. Commit the stamped `sw.js` with the release.
5. Deploy.
6. Verify the deployed `sw.js` reports the same `RELEASE_ID`.
7. The contract harness fails if the placeholder remains or the format is wrong.

### Rollback compatibility

A rollback redeploys the previous release, whose `sw.js` carries the previous `RELEASE_ID`. The rollback worker installs, activates, deletes the newer cache, and claims clients. The old-client caveat from Phase 1 still applies (a client on the newer release may request a chunk removed by the rollback). Versioning does not worsen rollback; it makes the cache name traceable.

---

## 4. Proposed diff — C (optional old-cache retention)

**PROPOSED — NOT APPLIED. Owner decision required.**

```diff
 self.addEventListener('activate', (event) => {
-  event.waitUntil(
-    caches.keys().then((keys) => {
-      return Promise.all(
-        keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))
-      );
-    }).then(() => self.clients.claim())
-  );
+  event.waitUntil((async () => {
+    const keys = await caches.keys();
+    const keep = new Set([CACHE_NAME]);
+    // Retain the immediately previous release cache only.
+    const previous = keys
+      .filter((k) => k !== CACHE_NAME && k.indexOf('novasocial-v') === 0)
+      .sort()
+      .reverse()[0];
+    if (previous) keep.add(previous);
+    await Promise.all(keys.filter((k) => !keep.has(k)).map((k) => caches.delete(k)));
+    await self.clients.claim();
+  })());
 });
```

**Caveat:** lexicographic sorting is only correct while the major version has the same digit count. A production implementation should parse the numeric version and timestamp. This is a sketch, not final code.

### Options compared

| Option | Storage cost | Cleanup | Rollback | Clients older than one release | Complexity |
|---|---|---|---|---|---|
| Immediate activation (current) | One cache | Delete all non-current | Old-client 404 caveat | 404 | Lowest |
| Retain previous one release | +~0.4 MB shell, up to ~2.8 MB lazy chunks in the worst case; typically +1–2 MB | Keep current + previous; delete older | Newer clients may 404 on rollback | Still 404 after two releases | Medium |
| Version-compatible assets (content hashes) | One cache per content version | Delete old versions | Clean | Clean | High (build step) |
| Waiting-worker model | Old cache until all tabs close | Delayed | Clean but stale | No 404, but stale | Medium; bad for PWA |

**Recommendation:** keep immediate activation as the default. The reproduced 404 requires a release that removes a chunk URL; the current plain-name files are replaced, not removed, in normal releases. If the owner wants extra safety, one-release retention is the smallest improvement. Do not add a user-confirmation UI without explicit approval.

---

## 5. Required shell asset policy

| Asset | Class | Reason |
|---|---|---|
| `/` | Mandatory | Offline document entry |
| `/index.html` | Mandatory | Alternate document entry; servers may redirect `/` here |
| `/manifest.json` | Mandatory | PWA metadata; the shell contract includes it |
| `/icon-192.png` | Optional | Cosmetic; the app renders without it |
| `/icon-180.png` | Optional | Cosmetic; the app renders without it |

- Mandatory failure → install fails, previous worker remains, `skipWaiting()` not called.
- Optional failure → install succeeds, warning logged, asset fetched later by the normal cache-first path.
- No change to the fetch-time `response.ok` guards.

---

## 6. Files expected to change

| File | Change | Phase |
|---|---|---|
| `sw.js` | Install verification + cache-name constants (+ optional retention) | A, B, C |
| `docs/service-worker-contract-harness.js` | Update cache-name assertion; add version-format assertions; preserve all 25 existing assertions | A, B |
| `docs/service-worker-lifecycle-behavior-harness.js` | **New** VM behavioral harness (install success/failure, optional failure, skipWaiting gating, cleanup, push, notificationclick) | A, B, D |
| `scripts/stamp-sw-release.js` | **New** release-time stamping tool | B |
| `docs/branch2-final-readiness-contract-harness.js` | Inventory/allowlist sync for the new harness and script | D |
| `docs/branch2-only-safety-contract-harness.js` | Allowlist sync for new paths | D |
| `HANDOFF.md` | Continuation entry | after approval |
| `MIGRATION_MAP.md` | Ledger entry | after approval |
| `project-management/issues/platform/PLATFORM_ISSUES.md` | HA-M5 / PL-1 / new issue updates | after approval |

Not changed: `index.html`, `manifest.json`, `src/`, production data, Vercel configuration.

---

## 7. Test matrix

| # | Test | Method | Expected | Status |
|---|---|---|---|---|
| 1 | Successful installation | VM | 5 shell URLs cached; `skipWaiting()` called once | New |
| 2 | Missing mandatory shell asset (`/index.html`) | VM | Install rejects; `skipWaiting()` not called | New |
| 3 | Missing mandatory shell asset | Browser | New worker fails; previous worker remains active; cache keys unchanged | New |
| 4 | Optional asset failure (`/icon-180.png`) | VM | Install succeeds; mandatory cached; warning logged | New |
| 5 | Previous worker remains on failed install | Browser | `reg.active` still old; offline reload 200 via old cache | New |
| 6 | Successful update activation | Browser | New cache populated; old cache deleted; client claimed | New |
| 7 | Old-client lazy chunk after activation | Browser | Current: 404 for removed chunk; with retention: 200 from previous cache | New |
| 8 | Multiple open tabs | Browser | Both claimed; shared cache | New |
| 9 | Offline reload after successful install | Browser | 200, cached shell | New |
| 10 | Offline reload after failed install | Browser | 200 via previous worker’s cache | New |
| 11 | Rollback | Browser/VM | Previous cache name restored; newer cache deleted; caveat documented | New |
| 12 | 404 not cached (navigation + asset) | VM + browser | Non-OK URL absent from cache | Existing behavior, re-assert |
| 13 | Push (JSON + text fallback) | VM | `showNotification` with expected fields | Existing behavior, re-assert |
| 14 | Notificationclick (existing + no client) | VM | close/focus/navigate/openWindow | Existing behavior, re-assert |
| 15 | Cache cleanup | VM | Old caches deleted; previous retained only if configured | New |
| 16 | Existing service-worker contract | Static | All 25 assertions across 7 categories pass; none removed or weakened | Preserve |

**Existing 7/7 expectations preserved:** cache name + shell URLs; lifecycle handlers; fetch policy; non-OK guards; push; notificationclick; module isolation. The current harness reports `SERVICE_WORKER_CONTRACT_HARNESS=PASS` with `CACHE_NAME`, `SHELL_URLS=5`, `LIFECYCLE_HANDLERS=2`, `PUSH_HANDLERS=2`, `APPLICATION_IMPORTS=0`.

**Suite impact:** adding `docs/service-worker-lifecycle-behavior-harness.js` moves the published suite from 325 to 326. The inventory contracts and allowlists must be updated deliberately; no assertion is weakened.

---

## 8. Regression risks

| Area | Risk | Mitigation |
|---|---|---|
| Install | Over-strict mandatory policy blocks installs on a missing manifest | Manifest is in the shell contract; keep it mandatory, but test a server that serves it |
| Install | Partial cache left after failure | Harmless; failed worker discarded; next activation cleans non-current caches |
| Update | `skipWaiting()` inside `waitUntil` delays activation until shell verification | Intentional; the shell is small (5 URLs) |
| Fetch | Existing cache-first/ non-OK guards accidentally changed | Diff touches only install/activate/version constants; contract harness pins all fetch behavior |
| Push | Handler changes | No push code touched; VM test re-asserts |
| Notificationclick | Handler changes | No notificationclick code touched; VM test re-asserts |
| Offline | Failed install leaves no shell | Previous worker remains; offline reload uses its cache |
| Cache churn | New cache per release | Expected; one cache per runtime release, old deleted on activation |
| Rollback | Newer clients request removed chunks | Document; optional one-release retention |
| Loader | A 404 after activation breaks a lazy chunk | Existing non-OK guard + loader retry; retention optional |

---

## 9. Rollback plan

1. Revert the `sw.js` change commit (or redeploy the previous release).
2. The previous `sw.js` carries the previous `CACHE_NAME`; its worker installs, activates, deletes the newer cache, and claims clients.
3. Verify the deployed `sw.js` reports the previous `RELEASE_ID`.
4. Document the old-client caveat: clients loaded under the newer release may request chunk URLs removed by the rollback.
5. If the install-failure fix itself misbehaves, revert only that commit; the versioning change is independent.

---

## 10. Explicit owner decisions required

| # | Decision | Recommendation | Blocking |
|---|---|---|---|
| 1 | Approve the install-failure fix (A) | Yes — verified bug, low risk, no fetch/push changes | Yes |
| 2 | Choose the versioning scheme (B) | Release-time timestamp stamp + contract guard + release checklist | Yes |
| 3 | Choose old-client policy (C) | Keep immediate activation; optional one-release retention only if the owner wants extra safety | Yes |
| 4 | Approve a new behavioral harness (325 → 326) and the inventory/allowlist sync | Yes — the gap is real; VM harness needs no browser | Yes |
| 5 | Approve ledger updates: HA-M5 reclassification, PL-1 → FIXED, new install-failure issue | Yes — after the plan is accepted | Yes |
| 6 | Approve `scripts/stamp-sw-release.js` as release tooling | Yes — no build system, no Vercel config change | Yes |

---

## 11. Explicit statement: no implementation

- No runtime file was modified.
- No commit, push, merge, reset, rebase, or force-push was performed.
- The seven GLM-3 commits remain intact at `40c66fa2..2fd98b56`.
- The two uncommitted reports remain untracked and untouched.
- `sw.js` is byte-identical to `HEAD` (SHA-256 `4acd24bb…`).
- Production data and Vercel configuration were not touched.

**This plan is ready for owner review. Implementation starts only after the decisions in section 10 are approved.**
