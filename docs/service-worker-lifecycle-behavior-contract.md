# Service Worker Lifecycle Behavior Contract

**Contract ID:** SW-LIFECYCLE-1
**Owner file:** `sw.js`
**Harness:** `docs/service-worker-lifecycle-behavior-contract-harness.js`
**Established:** 2026-11-30 (Phase 2 controlled repair, owner-approved A)
**Status:** ACTIVE

## Purpose

This contract pins the runtime behavior of the NovaSocial service worker that static source assertions cannot prove: installation succeeds only when every mandatory shell asset is cached, optional shell assets never block installation, `skipWaiting()` is gated on that verification, activation cleans up obsolete caches without deleting the current one, rollback activation keeps the rolled-back cache, offline navigation falls back to the cached shell, non-OK responses are never cached, and the push/notificationclick handlers keep their delivery behavior.

## Scope

- Install: `sw.js` install listener.
- Activate: `sw.js` activate listener.
- Fetch: navigation network-first and asset cache-first paths, including the non-OK guards.
- Push and notificationclick handlers.
- Rollback: activation of a previous cache name.

Out of scope: old-client cache retention (deferred by owner), release-time stamping mechanics (covered by the service-worker contract harness and the release script), and browser-managed update detection timing.

## Mandatory shell asset policy

| Asset | Class | Failure behavior |
|---|---|---|
| `/` | Mandatory | Install rejects; previous worker remains; `skipWaiting()` not called |
| `/index.html` | Mandatory | Install rejects; previous worker remains; `skipWaiting()` not called |
| `/manifest.json` | Mandatory | Install rejects; previous worker remains; `skipWaiting()` not called |
| `/icon-192.png` | Optional | Warning logged; install continues |
| `/icon-180.png` | Optional | Warning logged; install continues |

`Promise.allSettled()` may be used only to collect per-asset results. It must not be treated as proof of success; the install path must explicitly check that every mandatory asset resolved.

## Contract assertions

1. **Successful installation** caches all five shell URLs and calls `skipWaiting()` exactly once.
2. **Mandatory asset failure** rejects the install promise, names the failed asset, leaves the failed asset out of the cache, and never calls `skipWaiting()`.
3. **Optional asset failure** does not reject the install; mandatory assets remain cached; the failure is logged.
4. **Failed installation** never reaches activation or `clients.claim()`; the previously active worker stays in control.
5. **Activation** deletes every cache except the current `CACHE_NAME` and claims clients.
6. **Rollback activation** (previous `CACHE_NAME`) deletes the newer cache and keeps the rolled-back cache.
7. **Offline navigation** falls back to the cached shell when the network fails.
8. **Non-OK responses** are returned to the page but never written to the cache, on both navigation and asset paths.
9. **Push** parses JSON payloads, falls back to text, and calls `showNotification` with the expected title, body, URL, and tag.
10. **Notificationclick** closes the notification, focuses and navigates an existing client, or opens a new window when no client exists.

## Evidence

The harness executes the real `sw.js` in a detached Node VM with a synthetic CacheStorage, clients, registration, and fetch implementation. It performs no network calls, no database mutations, and no live account actions. The ten cases above are asserted directly.

## Change control

Any change to the install/activate/fetch/push/notificationclick behavior must keep this harness passing. The mandatory/optional classification may only change with an owner-approved contract revision and a corresponding harness update. This contract does not authorize old-client cache retention, a user-confirmation update UI, or any change to the fetch-time non-OK guards.
