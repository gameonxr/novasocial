# NovaSocial — Phase 2 Implementation Report
## Controlled Service-Worker Repair

**Phase:** 2 — Implementation complete (A + B); C deferred
**Date:** 2026-11-30
**Branch:** `Branch2`
**Baseline HEAD:** `2fd98b5624085e422b822d3c113cc06f509794f2`
**Protected main:** `df54898365bc6994b4e321cebc68313a8916fdf4`
**Push status:** NOT pushed — awaiting owner approval and GitHub authentication

---

## 1. Executive summary

Owner-approved A and B were implemented on `Branch2` in two bounded commits. C (old-client cache retention) was explicitly deferred and was not implemented.

- **A — install-failure fix:** a missing mandatory shell asset now fails the installation and leaves the previously active worker in control; `skipWaiting()` runs only after the mandatory shell is verified. Optional icon failures are logged and do not block installation.
- **B — release-time cache stamping:** `CACHE_NAME` is now composed from `CACHE_VERSION` and a 14-digit UTC `RELEASE_ID`. The placeholder is never deployable: `scripts/stamp-sw-release.js --check` rejects it, and the contract harness verifies the guard in both the placeholder and stamped states.
- **Tests:** the published suite is now **326 harnesses** (was 325). Local result: **324 PASS / 2 FAIL**; both failures are the push-gated `branch2-final-readiness` and `branch2-only-safety` assertions (local HEAD ahead of `origin/Branch2`). No content assertion fails.

---

## 2. Commits

| Commit | SHA | Subject |
|---|---|---|
| A | `6f60b094ade0ebca7c38569d2b950e5d85612fe7` | fix(sw): fail install safely when a mandatory shell asset cannot be cached |
| B | `59369460adae553b4390325e33d04bc33fce3f14` | feat(sw): release-time cache version stamping with a non-deployable placeholder |
| Docs | `087f233000c52f56a5b64203caa01ab225bdd59d` | docs: record Phase 2 service-worker repair, ledgers, and evidence reports |

The seven GLM-3 commits remain intact at `40c66fa2..2fd98b56`.

---

## 3. Changed files (A + B)

| File | Change |
|---|---|
| `sw.js` | Install verification, mandatory/optional shell sets, `CACHE_VERSION`/`RELEASE_ID`/`CACHE_NAME` composition |
| `scripts/stamp-sw-release.js` | New release-time stamping tool with `--check` guard |
| `docs/service-worker-contract-harness.js` | Cache-name expression, release-id format, placeholder guard, `--check` behavioral assertion |
| `docs/service-worker-lifecycle-behavior-contract-harness.js` | New 10-case behavioral harness |
| `docs/service-worker-lifecycle-behavior-contract.md` | New contract document |
| `docs/explicit-error-boundary-contract-harness.js` | Records the new deliberate `sw.js` install-rejection boundary (12 → 13) |
| `docs/branch2-final-readiness-contract-harness.js` | Inventory sync: 326 harnesses, 322 contracts, 321 standard harnesses, 345 docs |
| `docs/branch2-only-safety-contract-harness.js` | Allowlist sync: `sw.js`, `scripts/stamp-sw-release.js`, four report paths |

Runtime files changed: **`sw.js` only.** No `index.html`, `manifest.json`, `src/`, Vercel configuration, or production data.

---

## 4. A — install-failure fix

### Before

```js
event.waitUntil(
  caches.open(CACHE_NAME).then((cache) => cache.addAll(CACHE_URLS)).catch(() => {})
);
self.skipWaiting();
```

- `addAll` atomic; one failure rejected the whole shell.
- The rejection was swallowed.
- `skipWaiting()` ran unconditionally, so an empty-cache worker could activate.

### After

- Mandatory: `/`, `/index.html`, `/manifest.json`.
- Optional: `/icon-192.png`, `/icon-180.png`.
- Each asset is cached individually; `Promise.allSettled` collects results.
- Every mandatory result is checked explicitly. A missing mandatory asset rejects `waitUntil`, so the browser discards the new worker and keeps the previously active one.
- `skipWaiting()` runs only after the mandatory shell is verified.
- Optional failures are logged and do not block installation.
- The fetch-time `response.ok` guards and push/notificationclick handlers are unchanged.

### Verification

`docs/service-worker-lifecycle-behavior-contract-harness.js`:

```
P1 PASS — successful installation caches 5 shell assets and calls skipWaiting once
P2 PASS — mandatory asset failure rejects install and blocks skipWaiting
P3 PASS — optional asset failure is logged without failing installation
P4 PASS — failed installation leaves the previous worker in control (no skipWaiting, no claim)
P5 PASS — activation deletes old caches and keeps the current cache
P6 PASS — rollback activation keeps the previous cache and removes the newer one
P7 PASS — offline navigation falls back to the cached shell
P8 PASS — non-OK responses are returned but never cached
P9 PASS — push handles JSON and text fallback
P10 PASS — notificationclick focuses/navigates existing clients and opens a window when none exists
SERVICE_WORKER_LIFECYCLE_BEHAVIOR_CONTRACT_HARNESS=PASS
```

---

## 5. B — release-time cache stamping

### Design

```js
const CACHE_VERSION = 3;
const RELEASE_ID = '00000000000000'; // stamped by scripts/stamp-sw-release.js
const CACHE_NAME = 'novasocial-v' + CACHE_VERSION + '-' + RELEASE_ID;
```

- `CACHE_VERSION` changes only when the cache schema/policy changes.
- `RELEASE_ID` is a 14-digit UTC timestamp (`YYYYMMDDHHMMSS`) stamped by `scripts/stamp-sw-release.js`.
- The placeholder is allowed in the repository but is never deployable.
- This is **release-time stamping**, not fully automatic deployment versioning. It is one small Node script, not a build system, and does not change Vercel configuration.

### Exact release command

```bash
node scripts/stamp-sw-release.js
node scripts/stamp-sw-release.js --check
```

Then commit the stamped `sw.js` with the release, deploy, and verify the served `sw.js` reports the same `RELEASE_ID`.

### Verification performed

| Check | Result |
|---|---|
| Placeholder in repo | `--check` exits 1: “RELEASE_ID is still the placeholder…” |
| Contract harness (placeholder) | PASS, `RELEASE_CHECK=REJECTED_PLACEHOLDER` |
| Stamp `20261130042622` | `--check` exits 0 |
| Contract harness (stamped) | PASS, `CACHE_NAME=novasocial-v3-20261130042622`, `RELEASE_CHECK=ACCEPTED` |
| Lifecycle harness (stamped) | PASS 10/10 |
| Rollback id `20261129000000` | `--check` exits 0; contract harness PASS; lifecycle harness PASS |
| Placeholder restored | `RELEASE_ID = '00000000000000'` |

The inconsistent `YYYYMMDD-HHMMSS` format is explicitly rejected by the contract harness.

---

## 6. C — old-client cache retention (deferred)

Not implemented. The activation policy still deletes every non-current cache and claims clients immediately. PL-3 records the deferred investigation:

- Removed lazy chunk URLs.
- Same-URL assets replaced with incompatible content.
- Old-client/new-worker combinations.
- Rollback compatibility.
- Storage and cleanup implications.

No activation policy change was made. A user-confirmation update UI was not added.

---

## 7. Test results

### Full suite after A + B

```
TOTAL=326 PASSED=324 FAILED=2
FAIL docs/branch2-final-readiness-contract-harness.js
FAIL docs/branch2-only-safety-contract-harness.js
```

Both failures are push-gated/worktree-gated:

- `branch2-final-readiness`: `local HEAD must match origin/Branch2` (`59369460` vs `2e1fc2e8`).
- `branch2-only-safety`: worktree dirty from the untracked reports plus the same HEAD mismatch.

No content, parity, manifest, loader, surface, or service-worker assertion fails.

### Targeted results

| Harness | Result |
|---|---|
| `service-worker-contract-harness` | PASS (placeholder and stamped states) |
| `service-worker-lifecycle-behavior-contract-harness` | PASS 10/10 |
| `explicit-error-boundary-contract-harness` | PASS (13 boundaries; `sw.js` deliberate) |
| `contract-artifact-pairing-contract-harness` | PASS (322 contracts / 320 standard harnesses by its definition) |
| `pwa-manifest-contract-harness` | PASS |
| `root-deployment-integrity-contract-harness` | PASS |
| `local-html-asset-reference-contract-harness` | PASS |
| `event-listener-boundary-contract-harness` | PASS |
| `external-resource-url-integrity-contract-harness` | PASS |

### Static app-load check

```
STARTUP_TAGS=129
LOCAL_STARTUP_TAGS=128
MANIFEST_ENTRIES=352
UNIQUE_REFERENCED_FILES=469
MISSING_FILES=0
SYNTAX_BAD=0
SCRIPT_TAG_BALANCE=130/130
CLASSIC_ONLY=PASS
APP_LOAD_STATIC=PASS
```

---

## 8. Contract syncs

| Contract | Change | Strength |
|---|---|---|
| `service-worker-contract-harness` | Cache-name expression + release-id format + `--check` behavioral guard | Stronger: new guard, no assertion removed |
| `service-worker-lifecycle-behavior-contract` | New 10-case behavioral contract | New coverage |
| `explicit-error-boundary-contract` | Records the new deliberate `sw.js` boundary (12 → 13) | Inventory sync; the boundary is intentional and tested |
| `branch2-final-readiness` | 326/322/321/345 inventory | Deliberate sync; no weakening |
| `branch2-only-safety` | Allowlist for `sw.js`, the release script, and reports | Deliberate sync |

No test was removed. No expectation was weakened. The only count changes are additions of new artifacts.

---

## 9. Remaining risks

| Risk | Status | Notes |
|---|---|---|
| PL-3 old-client cache retention | OPEN (HUMAN-DECISION) | Deferred by owner; activation policy unchanged |
| Browser-level old-client transition | NOT TESTED in the Node suite | Phase 1 browser evidence exists; the committed harness is VM-only |
| Production deployment verification | EXTERNAL | Requires a deploy and a real browser/device check |
| Release stamp forgotten | Guarded | `--check` exits non-zero; contract harness verifies both states |
| Release process not automated end-to-end | Process | Release-time stamping, not fully automatic deployment versioning |
| Push pending | EXTERNAL | No GitHub credentials; owner approval required |

---

## 10. External verification requirements

1. **Push `Branch2`** with owner approval and GitHub authentication.
2. **Re-run the full suite** after the push; expected `TOTAL=326 PASSED=326 FAILED=0` once the worktree is clean and HEAD matches `origin/Branch2`.
3. **Before a runtime release**, run `node scripts/stamp-sw-release.js` and then `node scripts/stamp-sw-release.js --check`.
4. **Deploy** and verify the served `sw.js` reports the stamped `RELEASE_ID`.
5. **Browser/device verification**: install the PWA, confirm the shell caches, go offline and reload, then deploy a new release and confirm the new cache name activates and the old cache is removed.
6. **No Vercel configuration change** was made; verify the deployment still serves the static assets correctly.

---

## 11. Git safety confirmation

- Work performed only on `Branch2`.
- `main` / `origin/main` unchanged at `df54898365bc6994b4e321cebc68313a8916fdf4`.
- No merge, no force-push, no history rewrite, no reset.
- No push was performed.
- The seven GLM-3 commits are intact.
- The four reports are preserved (restored after the sandbox recycle) and will be committed with the docs commit.
- No production data or Vercel configuration was touched.

---

## 12. Final status

**IMPLEMENTATION COMPLETE — PUSH AND DEPLOY VERIFICATION PENDING**

A and B are implemented and locally verified. C is deferred as instructed. The only remaining local failures are the push-gated remote-alignment assertions. The next actions are owner review, push approval, and deployment verification.
