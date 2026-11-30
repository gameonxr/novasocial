# NovaSocial — Phase 1 Evidence Pack
## Fix 8 — Service Worker Release Gating

**Phase:** 1 — Investigation only
**Date:** 2026-11-28
**Branch:** `Branch2`
**HEAD:** `2fd98b5624085e422b822d3c113cc06f509794f2`
**Protected main:** `df54898365bc6994b4e321cebc68313a8916fdf4`
**Runtime code modified:** NONE

> Restored 2026-11-30 after a sandbox recycle removed the untracked file; content matches the reviewed original.

---

## 1. Executive summary

The service worker is **not release-gated**: it calls `skipWaiting()` on install and `clients.claim()` on activate, so a new worker takes control immediately and deletes every cache except the new one. The Sep 30 repair (`822d0b8c`) added non-OK cache guards and bumped `CACHE_NAME` to `novasocial-v2`; both are present in source and in the public deployment.

Three behaviours were reproduced with real-browser and detached-VM evidence:

1. **Same-URL assets are served stale until the cache name is bumped** (HA-M5). Cache-first returned the old content after the server content changed; a cache-name bump cleared it.
2. **Immediate activation deletes caches that old open pages still depend on.** A chunk cached under v3 kept serving from cache after it was removed from the server; after v4 activated, the same request returned 404.
3. **An install-time `cache.addAll` failure is swallowed and the worker activates with an empty shell cache**, breaking the offline fallback.

The non-OK guards and the push/notificationclick handlers are intact and pass behavioural tests. The release-gating strategy itself is a design decision; the install-failure path is a verified defect with a minimal fix.

**Verdict: RISK CONFIRMED — DESIGN DECISION REQUIRED.**

---

## 2. Exact SW source files

| File | Role |
|---|---|
| `/home/z/my-project/novasocial/sw.js` | The only service-worker source (143 lines) |
| `/home/z/my-project/novasocial/index.html:412-413` | Registration: `navigator.serviceWorker.register('/sw.js')` on window load |
| `/home/z/my-project/novasocial/manifest.json` | PWA metadata; `start_url: "/"`, `scope: "/"` |
| `/home/z/my-project/novasocial/src/loaders/feature-loader.js` | Demand-loading consumer of cached scripts; timeout/onerror/retry path |
| `/home/z/my-project/novasocial/docs/service-worker-contract-harness.js` | Static contract pins |
| `/home/z/my-project/novasocial/project-management/issues/platform/PLATFORM_ISSUES.md` | HA-M5 and PL-1 ledger rows |

No other file registers a service worker, listens for `controllerchange`/`updatefound`, or calls `registration.update()`.

---

## 3. Current lifecycle

### 3.1 Install (`sw.js:20-25`)

```js
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(CACHE_URLS)).catch(() => {})
  );
  self.skipWaiting();
});
```

- Opens `novasocial-v2` and calls `addAll` with 5 shell URLs: `/`, `/index.html`, `/icon-192.png`, `/icon-180.png`, `/manifest.json`.
- `addAll` is **atomic**: one failing URL rejects the whole operation.
- The rejection is **swallowed** by `.catch(() => {})`.
- `skipWaiting()` is called **unconditionally**, outside the `waitUntil` chain, so the worker activates even if the shell cache is empty.

### 3.2 Activate (`sw.js:27-35`)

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

- Deletes **every cache whose name is not the current `CACHE_NAME`**.
- Claims all open clients immediately.
- No version parsing, no previous-cache retention, no client-count check.

### 3.3 Fetch (`sw.js:37-74`)

- Non-GET → no interception.
- Cross-origin (`url.origin !== self.location.origin`) → no interception.
- Navigation requests → **network-first**; on success, `cache.put` only if `response.ok`; on network failure → cached response or `caches.match('/')`.
- Other same-origin GETs → **cache-first**; cache miss → network, `cache.put` only if `response.ok`; on failure → cached response.

### 3.4 Push (`sw.js:91-127`) and notificationclick (`sw.js:129-143`)

- Push parses JSON, falls back to text, calls `showNotification` with title/body/icon/badge/image/url/tag.
- Notificationclick closes the notification, focuses and navigates an existing client, or opens a new window.
- Neither handler reads `CACHE_NAME` or the Cache API, so cache-version changes do not affect them.

### 3.5 Registration and update detection (`index.html:412-413`)

```js
if('serviceWorker' in navigator){
  window.addEventListener('load',()=>{navigator.serviceWorker.register('/sw.js').catch(e=>console.log('SW register failed',e));});
}
```

- Registration on window load.
- No `updateViaCache` option, no periodic `update()` call, no update UI.
- Update detection is therefore browser-managed (navigation-time checks, at most every 24 hours per the service-worker spec). This was **not** exercised end-to-end; the browser test called `registration.update()` manually.

---

## 4. Cache version and cleanup rules

| Item | Value |
|---|---|
| Current name | `novasocial-v2` (`sw.js:7`) |
| Previous name | `novasocial-v1` |
| Shell entries | 5 (`/`, `/index.html`, `/icon-192.png`, `/icon-180.png`, `/manifest.json`) |
| Lazy chunks | Cached on demand, cache-first, same-origin only |
| Cleanup | On activate: delete every cache except the current name |
| Version coordination | None — `CACHE_NAME` is a manual constant; no app version constant exists |
| Non-OK guard | Present on both cache-put paths (`response && response.ok`) |

The v1 → v2 bump is intentional and documented in the commit message (`822d0b8c`): deploy-time activation purges every v1 entry, including poisoned 404s. The commit also says “Release process: bump this name on every deploy,” but no automation or enforcement exists.

---

## 5. Activation sequence

Real-browser observation (Playwright Chromium, local static server, disposable copy):

```
SW_READY={"scope":"http://127.0.0.1:8123/","activeState":"activating","controller":null}
CACHES_PHASE1={"novasocial-v2":["/","/icon-180.png","/icon-192.png","/index.html","/manifest.json"]}
...
SW_UPDATE_RESULT={"before":"activated","activeState":"activated","installing":null,"waiting":null,"controller":"http://127.0.0.1:8123/sw.js"}
CACHES_PHASE2_AFTER_V3={"novasocial-v3":["/","/icon-180.png","/icon-192.png","/index.html","/manifest.json"]}
```

Sequence:

1. Page load → `register('/sw.js')`.
2. New worker installs → `addAll` caches the shell → `skipWaiting()`.
3. Activate → delete all caches except the new name → `clients.claim()`.
4. Page becomes controlled by the new worker immediately.
5. Old cache is gone; old open pages now share the new worker and the new cache.

No waiting state, no user confirmation, no “close all tabs” gate.

---

## 6. Old-client / new-client scenarios

### A. Existing user with the old worker, app open and interacting

- New worker installs and activates immediately (`skipWaiting` + `claim`).
- The existing page is claimed; it does **not** reload.
- Already-loaded JS stays in memory; subsequent lazy-chunk requests go through the new worker.
- If the new deployment still serves the same URLs, the old page receives the **new** file contents (possible mixed old/new code).
- If the new deployment removed or renamed a chunk URL, the old page’s request becomes a network 404 (the old cache was deleted). This was **reproduced** in §13.

### B. Multiple tabs

- Tab A loaded under the old worker; Tab B reloads and receives the new worker.
- Activation claims **both** tabs because `clients.claim()` is unconditional.
- Tab A’s subsequent same-URL requests use the new cache; removed assets 404.
- Reproduced in the local test: after v4 activation, the old page’s request for the removed chunk returned 404 while the shell still returned 200.

### C. Offline user returning online

- Old worker remains active while offline; update checks fail.
- On reconnect and navigation, the browser fetches `/sw.js`; a new worker installs if the bytes changed.
- If the shell download is interrupted (offline during install), `addAll` rejects, the catch swallows it, and the worker activates with an **empty cache** — offline fallback then fails. Reproduced in §13.
- If install completes, the new worker activates, deletes the old cache, and claims clients.

### D. Pending activity

| Activity | SW interaction | Evidence |
|---|---|---|
| In-flight requests | Already-dispatched fetch events continue; new requests go to the new worker | Theoretical; no abort observed |
| Media uploads | Supabase/Cloudinary are cross-origin → bypassed by `sw.js:42-43` | Code-verified; not browser-tested |
| DMs / realtime | Cross-origin WebSocket/realtime → bypassed | Code-verified; not browser-tested |
| Calls / WebRTC | Cross-origin signaling/media → bypassed | Code-verified; not browser-tested |
| Push interactions | Handler independent of cache; notificationclick navigates to a URL | VM-verified; not browser-tested |

No claim is made that any of these are broken without evidence.

---

## 7. Multiple-tab behavior

Reproduced: after v3 activation, a second tab loaded under the same worker and shared the v3 cache:

```
PAGE2_SW={"activeState":"activated","controller":"http://127.0.0.1:8123/sw.js"}
```

The old tab remained open and controlled. The cache-name transition is global per origin, so both tabs see the same cache set. There is no per-tab isolation.

---

## 8. Offline transition

Reproduced: with a populated shell cache, offline reload succeeded:

```
OFFLINE_RELOAD={"ok":true,"status":200,"title":"NovaSocial"}
```

The navigation fallback `cached || caches.match('/')` served the cached shell.

With an empty shell cache (install failure), offline reload failed:

```
CACHES_WITH_MISSING_ICON={"novasocial-v5":[]}
OFFLINE_RELOAD_MISSING_ICON={"error":"Error: page.reload: net::ERR_FAILED ..."}
```

---

## 9. Pending activity risks

- **In-flight requests:** not aborted by activation; already-dispatched events continue. Theoretical only.
- **Media uploads:** cross-origin, bypassed by the SW. A page reload during an upload loses the upload regardless of the SW; not SW-specific.
- **DMs/realtime:** cross-origin, bypassed. A page reload would re-establish subscriptions; the SW does not reload pages.
- **Calls/WebRTC:** cross-origin, bypassed. No SW interaction.
- **Push/notificationclick:** handlers are independent of the cache version and passed VM behavioral tests. Browser-level push delivery was not tested.
- **Lazy-loading:** cache-first serves same-URL chunks; a removed chunk 404s after activation (reproduced). The loader’s timeout/onerror/retry path then clears the pending feature and restores stubs, so a later retry can succeed if the URL returns.

---

## 10. Rollback behavior

- Rollback = deploy the previous `sw.js` with the previous `CACHE_NAME`.
- The rollback worker installs, activates, deletes the newer cache, and claims clients.
- Clients that loaded under the newer version may request chunk URLs that the rollback release does not serve → 404 or mixed versions.
- No rollback test exists in the repository; this is **theoretical**, not reproduced.

---

## 11. Existing tests and exact results

### 11.1 Service-worker contract harness

```
node docs/service-worker-contract-harness.js
SERVICE_WORKER_CONTRACT_HARNESS=PASS
CACHE_NAME=novasocial-v2
SHELL_URLS=5
LIFECYCLE_HANDLERS=2
PUSH_HANDLERS=2
APPLICATION_IMPORTS=0
```

Pins: cache name v2, 5 shell URLs, install/activate/skipWaiting/claim, non-GET bypass, cross-origin bypass, navigation branch, network-first, cache-first, offline fallback, push handler strings, notificationclick strings, module isolation.

### 11.2 All SW-related harnesses

21 harnesses reference `sw.js` / service workers:

```
20 PASS
 1 FAIL — docs/branch2-final-readiness-contract-harness.js (push-gated local/remote mismatch, not an SW assertion)
```

Passing SW-relevant harnesses include: `pwa-manifest-contract`, `root-deployment-integrity-contract`, `local-html-asset-reference-contract`, `external-resource-url-integrity-contract`, `client-push-subscription-contract`, all `push-*` production/independent proof harnesses, `event-listener-boundary-contract`.

### 11.3 Detached VM behavioral test (Phase 1, not added to the repo)

```
INSTALL=PASS (5 shell URLs, skipWaiting)
ACTIVATE=PASS (old cache deleted, current kept, clients.claim)
FETCH_NON_GET_BYPASS=PASS
FETCH_CROSS_ORIGIN_BYPASS=PASS
FETCH_NAV_OK_CACHED=PASS
FETCH_NAV_404_NOT_CACHED=PASS
FETCH_ASSET_404_NOT_CACHED=PASS
FETCH_NAV_OFFLINE_FALLBACK=PASS
PUSH_JSON=PASS
NOTIFICATIONCLICK_NO_CLIENT=PASS
NOTIFICATIONCLICK_EXISTING_CLIENT=PASS
SW_VM_BEHAVIOR=PASS
```

### 11.4 Real-browser lifecycle (Phase 1, not added to the repo)

Playwright Chromium against a disposable copy served at `127.0.0.1:8123`:

| Check | Result |
|---|---|
| Install caches 5 shell URLs | PASS |
| Cache-first returns old content after server change | PASS (stale reproduced) |
| 404 not cached | PASS |
| Cache-name bump → new worker activates, old cache deleted | PASS |
| Offline reload with populated shell | PASS (200) |
| Old client keeps cached chunk while old worker active | PASS (200) |
| New worker activation + removed chunk → 404 | PASS (risk reproduced) |
| Missing shell asset → empty cache → offline reload fails | PASS (defect reproduced) |

### 11.5 Production static asset check (read-only)

Public HTTP GET returned 200; the served `index.html` and `sw.js` are **byte-identical** to Branch2 HEAD:

```
index.html  93bdbb08ebf36991fea09f9b352504c19de7a53f53c661154c289cfc6fcccfed
sw.js       4acd24bb2e2b09ca08de5ff8c6f7d47dca6ea400f3d557a4f3e5e46faf26cac1
```

The deployed `sw.js` is v2 with both `response.ok` guards. No authenticated production action was performed; this is a static asset check, not a full production behavioral test.

---

## 12. Missing test coverage

The repository has **no** test that executes the SW lifecycle. Gaps:

1. No install/activate behavioral test (cache deletion, `skipWaiting`, `claim`).
2. No old-client/new-client transition test.
3. No multiple-tab transition test.
4. No offline-return / update-detection test.
5. No install-failure (`addAll` rejection) test.
6. No push/notificationclick behavioral test (only string pins).
7. No rollback test.
8. No test tying `CACHE_NAME` to an app version or deploy artifact.

The Phase 1 VM and browser tests above cover items 1–6 but are **not** added to the repository; they are evidence only.

---

## 13. Reproduced bugs

### 13.1 Same-URL stale content until a manual cache bump (HA-M5) — REPRODUCED

```
ASSET_FETCH_1="v1 content\n"
ASSET_FETCH_2_AFTER_SERVER_CHANGE="v1 content\n"
```

The server content changed, but cache-first returned the old response. After bumping `CACHE_NAME` to v3 and activating, the cache was replaced and the new content was served. The risk is the **manual, unenforced bump**, not the cache-first policy alone.

### 13.2 Immediate activation removes caches old clients depend on — REPRODUCED

```
CHUNK_FETCH_FIRST=200
CHUNK_FETCH_SECOND=200
CACHE_CONTAINS_CHUNK={"novasocial-v3":["/","/icon-180.png","/icon-192.png","/index.html","/lazy-chunk-test.js","/manifest.json"]}
CHUNK_FETCH_AFTER_DELETE_SAME_SW=200
SW_V4_UPDATE={"activeState":"activated","controller":"http://127.0.0.1:8123/sw.js"}
CACHES_AFTER_V4=["novasocial-v4"]
CHUNK_FETCH_AFTER_V4_ACTIVATION=404
SHELL_FETCH_AFTER_V4=200
```

A chunk removed from the server kept serving from cache while v3 was active; after v4 activated and deleted v3, the same request returned 404. This is the release-gating risk.

### 13.3 Install-time `addAll` failure empties the shell cache — REPRODUCED

```
CACHES_WITH_MISSING_ICON={"novasocial-v5":[]}
OFFLINE_RELOAD_MISSING_ICON={"error":"Error: page.reload: net::ERR_FAILED ..."}
```

One missing shell asset caused `addAll` to reject; the catch swallowed it; `skipWaiting()` still activated the worker; the cache was empty; offline fallback failed. This is a genuine defect independent of release gating.

### 13.4 Non-OK caching — FIXED and verified

```
FETCH_404_STATUS=404
CACHES_AFTER_404={"novasocial-v2":["/","/icon-180.png","/icon-192.png","/index.html","/manifest.json","/test-asset.txt"]}
```

The 404 URL is absent from the cache. VM tests confirm both navigation and asset paths skip non-OK responses.

### 13.5 Push and notificationclick — behaviorally verified in VM

Push JSON, text fallback, close/focus/navigate, and openWindow all passed. No regression from the cache changes.

---

## 14. Theoretical risks

| Risk | Status | Why unproven |
|---|---|---|
| Mixed old/new HTML/JS after activation | THEORETICAL | Requires a real deployment with incompatible chunk versions; not reproduced |
| Rollback leaves clients on incompatible caches | THEORETICAL | No rollback test exists |
| HTTP-cache interaction in production | THEORETICAL | Local test used Python `http.server`; Vercel headers unverified. SW cache-first dominated even with `cache: no-store`, so the SW layer is the primary risk regardless |
| Realtime/DM/call disruption | THEORETICAL | Cross-origin traffic bypasses the SW; no browser test |
| Push delivery after activation | THEORETICAL | Handler independent of cache; no browser push test |
| Automatic update detection timing | NOT TESTED | Browser-managed; manual `registration.update()` was used |

---

## 15. Release-gating strategies compared

| Strategy | Solves stale same-URL assets? | Solves old-client 404? | Cost / downside | Evidence fit |
|---|---|---|---|---|
| 1. Immediate activation (current) | Only if cache name bumped manually | No | Fast updates; manual bump is unenforced | Reproduced risks |
| 2. Wait for old clients to close | Partially; old clients keep old cache | Yes | PWA users may keep tabs open for days; updates and security fixes delayed indefinitely | Not justified |
| 3. User-confirmed update | Yes, after confirmation | Yes | Friction; users ignore prompts; no UI exists; delays fixes | Not justified |
| 4. Controlled release gating (keep previous cache one release) | Yes, with version bump | For one release | Doubles cache storage; needs version parsing; clients older than one release still 404 | Best fit for the proven risk |
| 5. Version-compatible assets (content hashes) | Yes | Yes | Requires a build step; the app is static with no bundler; large change | Strongest but not minimal |

Answering the mission’s questions directly:

- **Is skipWaiting used?** Yes (`sw.js:24`), unconditionally.
- **Is activation immediate?** Yes.
- **Can a new worker take control of old pages?** Yes (`clients.claim()`).
- **Can incompatible HTML/JS/SW combinations coexist?** Theoretically yes; not reproduced.
- **Is the cache version coordinated with the app version?** No.
- **Can rollback leave clients using incompatible caches?** Theoretically yes; untested.
- **Can an old client request assets removed from the new release?** Yes — reproduced (404).
- **Is release gating actually needed?** For the stale-cache problem, **automated cache versioning** is needed; release gating is not. For the old-client 404, **controlled release gating** is a reasonable design option, not a proven necessity.
- **Would a waiting-worker/user-confirmation model solve a proven problem?** It would avoid the old-client 404 but introduces delay/friction that the evidence does not justify.
- **Would delaying activation introduce other problems?** Yes: stale code persists, security fixes are delayed, and PWA users may never close the tab.

---

## 16. Recommended minimal solution (if the owner approves implementation)

**A. Fix the install-failure defect (verified bug, low risk):**
- Cache shell URLs individually with `Promise.allSettled` instead of atomic `addAll`.
- Only call `skipWaiting()` if the shell cached successfully; otherwise let install fail so the old worker remains.
- Add a contract assertion and a VM/browser test.

**B. Close the HA-M5 process gap (no code change required):**
- Automate the `CACHE_NAME` bump in the deploy process (or derive it from a build version).
- Record the convention in the release checklist and update HA-M5.
- This is the direct fix for the reproduced stale-content behaviour.

**C. Optional design decision — old-client protection:**
- If the owner wants to close the reproduced old-client 404, keep the previous cache for one activation cycle (delete only caches older than `CACHE_VERSION - 1`).
- This is a code change with storage and cleanup trade-offs; it is not required to fix the install defect or the stale-cache process gap.

**Not recommended:** waiting-worker or user-confirmed update. The evidence does not show a benefit that outweighs the delay and friction.

No implementation was performed in this phase.

---

## 17. Regression risks

| Area | Risk from release gating changes | Mitigation |
|---|---|---|
| DMs | Page reload during activation could drop in-memory state | Do not reload pages on activation; keep current no-reload behaviour |
| Reels/Stories | Lazy chunk 404 after activation if removed | Keep previous cache for one release, or avoid removing URLs |
| Calls/WebRTC | Cross-origin bypass; no direct SW interaction | Verify signaling/media URLs remain cross-origin |
| Push notifications | Handler independent of cache | Keep push/notificationclick untouched |
| Notification clicks | Navigates to a URL; empty shell could break the landing page | Fix install-failure defect |
| Offline mode | Empty shell cache breaks fallback | Fix install-failure defect |
| Cache poisoning | Non-OK guards must remain | Preserve both `response.ok` guards |
| Auth/session restoration | Page reload behavior, not SW-specific | No change to auth code |
| Lazy-loading | Cache-first staleness and 404 on removed chunks | Automated cache versioning; optional previous-cache retention |
| Feature-loader recovery | Retry works only if 404 is not cached | Preserve non-OK guards |

All previous SW fixes (v2 bump, both non-OK guards, push/notificationclick handlers) must be preserved.

---

## 18. Issue-ledger recommendation (not updated)

| Issue | Current status | Evidence | Recommended classification |
|---|---|---|---|
| **HA-M5** — cache name never versioned; stale modules after deploy | DEFERRED (deploy-gated, owner decision) | Stale content reproduced; v2 bump is live but manual and unenforced; no app-version coordination | **OPEN — VERIFIED BUG (process)** or **OPEN — INVESTIGATION**; do not mark FIXED until the bump is automated |
| **PL-1** — non-OK responses cached | OPEN (deferred) | Both `response.ok` guards present in `822d0b8c`; VM + browser confirm 404 not cached; deployed | **FIXED** with commit `822d0b8c` and the Phase 1 evidence |
| **New** — install-time `addAll` failure empties shell cache | Not recorded | Reproduced: empty cache + offline reload failure | **NEW — OPEN — VERIFIED BUG** (platform) |
| **New** — immediate activation deletes old-client cache | Not recorded (partially HA-M5) | Reproduced: 404 after v4 activation for a removed chunk | **HUMAN DECISION** (design: keep previous cache one release, or accept) |

No ledger file was modified in this phase.

---

## 19. Explicit statement: no runtime code modified

- `sw.js` — untouched (SHA-256 `4acd24bb…` matches `HEAD:sw.js`).
- `index.html` — untouched.
- `manifest.json` — untouched.
- `src/` — untouched.
- No commit, push, merge, reset, rebase, or force-push was performed.
- The only new file is this report.
- All browser and VM tests ran against a disposable copy at `/tmp/sw-test-site` or a detached VM; the repository was not modified.

---

## FINAL VERDICT

**RISK CONFIRMED — DESIGN DECISION REQUIRED**

The stale-cache and old-client behaviours are reproduced, not theoretical. The non-OK guards and push/notificationclick handlers are intact. The install-time `addAll` failure is a separate verified defect with a minimal fix. The choice between immediate activation, controlled release gating, waiting, or user confirmation is a design decision for the owner; no implementation was started.
