# NovaSocial — Branch2 Final Push Audit
## 11 unpushed commits, `2e1fc2e8` → `866ee3f8`

**Audit type:** final read-only audit
**Date:** 2026-12-01
**Auditor:** GLM-4 continuation agent
**Branch:** `Branch2`
**Local HEAD:** `866ee3f85f32603ad897c9348478af9cf7976dc6`
**Remote `origin/Branch2`:** `2e1fc2e8759898c8d5267ff45bfdc87526f29b2a`
**Protected `origin/main`:** `df54898365bc6994b4e321cebc68313a8916fdf4`
**Ahead / behind:** 11 / 0 — normal fast-forward

> No file was modified, no commit/push/merge/rebase/reset was performed, and no token was requested, printed, or used. The only new artifact is this report.

---

## 1. Executive summary

The 11 commits are **content-safe**: a normal fast-forward, no secrets, no unrelated runtime changes, and only `sw.js` touches runtime code. However, the published suite is **not ready to go green after the push**. The `branch2-final-readiness` harness carries stale pre-migration inventory and script-position pins that were masked by its `local HEAD must match origin/Branch2` assertion. A post-push simulation (temp clone with `origin/Branch2` set to local HEAD) shows:

- `branch2-only-safety` → **PASS**
- `branch2-final-readiness` → **FAIL** on stale pins (`469` actual vs `463` pinned, `454` vs `452`, `130` vs `465` script tags, `129` vs `464` external tags, plus position assertions for demand-loaded files no longer in `index.html`).

Therefore the post-push suite would be **325/326**, not 326/326.

**Final recommendation: DO NOT PUSH** until the `branch2-final-readiness` harness is reconciled to the demand-loading architecture. The 11 commits themselves are safe to push; the blocker is a pre-existing stale test gate, not the commits.

---

## 2. Repository identity and refs

| Item | Value |
|---|---|
| Local path | `/home/z/my-project/novasocial` |
| Remote | `https://github.com/gameonxr/novasocial.git` |
| GitHub connector identity | `gameonxr` (verified read-only) |
| Current branch | `Branch2` |
| Local HEAD | `866ee3f85f32603ad897c9348478af9cf7976dc6` |
| `origin/Branch2` | `2e1fc2e8759898c8d5267ff45bfdc87526f29b2a` |
| `origin/main` | `df54898365bc6994b4e321cebc68313a8916fdf4` |
| Ahead / behind | 11 / 0 |
| Worktree (before this report) | clean (0 lines) |

`origin/main` is unchanged. No checkout or modification of `main` occurred.

---

## 3. Commit-by-commit findings

| # | SHA | Subject | Files | Runtime | Finding |
|---|---|---|---|---|---|
| 1 | `40c66fa2` | fix(contracts): re-baseline protected origin/main after rename-only main commits | 5 | none | Test/docs only. Re-baselines `ef418007` → `df54898` in four harnesses and HANDOFF; tree and `index.html` blob were proven byte-identical. Also syncs the deletion-fallback script-tag pins (465 → 130) that the SHA failure had masked. Low risk. |
| 2 | `31615a71` | test(harness): stub window listener/clearTimeout for loader failure hardening | 3 | none | Test-only. Adds `addEventListener`/`clearTimeout` to synthetic loader windows; also carries the `feature-loader` `SHARED_OK` allowlist expansion (narrative attributed it to commit 4). No assertion removed. Low risk. |
| 3 | `0053be24` | fix(contracts): pin service worker cache v2 and both non-OK cache guards | 1 | none | Test-only. Pins `novasocial-v2` and asserts exactly two `response.ok` guards. Superseded by commit 9's release-time expression; the guard assertion remains. Low risk. |
| 4 | `6c2c1cdb` | fix(contracts): recognize the documented dual-membership manifest paths | 1 | none | Test-only. Extends the `module-script-reference` shared-subsystem predicate to the nine documented dual-membership files. Low risk. |
| 5 | `5c4c1ac8` | fix(contracts): sync listener and window-assignment surfaces to the fix series | 2 | none | Test-only. Listener count 102 → 103; window assignments 455 → 458 with three named owners. Low risk. |
| 6 | `f3853361` | fix(contracts): assert DMs renderer parity modulo the approved XSS escaping | 1 | none | Test-only. Canonical parity, pinned escaping markers, real `esc()` in the VM, hostile-name proof. Medium review value; no runtime change. |
| 7 | `2fd98b56` | docs: record the contract reconciliation series | 2 | none | HANDOFF/MIGRATION_MAP only. No risk. |
| 8 | `6f60b094` | fix(sw): fail install safely when a mandatory shell asset cannot be cached | 6 | `sw.js` | **A.** Mandatory/optional shell split; per-asset `Promise.allSettled`; explicit mandatory check; `skipWaiting()` gated; optional failures logged. New lifecycle harness + contract. Explicit-error-boundary contract 12 → 13 (deliberate). Low-medium risk, well tested. |
| 9 | `59369460` | feat(sw): release-time cache version stamping with a non-deployable placeholder | 4 | `sw.js` | **B.** `CACHE_VERSION`/`RELEASE_ID`/`CACHE_NAME`; 14-digit UTC stamp; placeholder rejected by `--check`; contract harness verifies both states. Low risk. |
| 10 | `087f2330` | docs: record Phase 2 service-worker repair, ledgers, and evidence reports | 8 | none | HANDOFF, MIGRATION_MAP, PLATFORM_ISSUES, ISSUE_INDEX, four reports. No runtime. No risk. |
| 11 | `866ee3f8` | docs: record the Phase 2 docs commit SHA in the implementation report | 1 | none | Report-only correction. No risk. |

**Preservation:** all 11 commits are intact; the seven GLM-3 commits are `40c66fa2..2fd98b56`; no commit was rewritten.

---

## 4. Aggregate diff review

- **25 files changed, 2170 insertions, 62 deletions.**
- Runtime files: **`sw.js` only** (commits 8 and 9).
- New files: lifecycle harness + contract, release script, four reports.
- No changes to `index.html`, `manifest.json`, `src/`, Vercel configuration, or production data.
- No binary files in the diff; no file-mode changes; new files are `100644`.
- Secret scan on the full diff: **no** `ghp_`/`github_pat_`/AWS keys/private keys/JWTs; no `.env`, credentials, passwords, or test data.
- Sensitive filename scan: **none**.
- Commit metadata: all authored `Z User <z@container>`, dates 2026-11-28/30; no unusual signatures.

---

## 5. `sw.js` review

### 5.1 A — mandatory-shell install failure fix

Verified in source:

- `MANDATORY_SHELL = {'/', '/index.html', '/manifest.json'}`.
- `OPTIONAL_SHELL = {'/icon-192.png', '/icon-180.png'}`.
- Install opens the cache, calls `cache.add` per URL, collects `Promise.allSettled`.
- Every rejected result is classified: mandatory → collected; optional → `console.warn`.
- If any mandatory failed → `throw new Error(...)` inside `waitUntil`, so the install rejects and the browser keeps the previous worker.
- `await self.skipWaiting()` only after the mandatory check passes.
- The fetch handler, both `response.ok` guards, push, and notificationclick are unchanged.

**Finding:** correct and minimal. One deliberate `throw new Error` boundary was added and recorded in the explicit-error-boundary contract (12 → 13). The lifecycle harness proves P1–P4.

### 5.2 B — release-time cache stamping

Verified in source:

```js
const CACHE_VERSION = 3;
const RELEASE_ID = '00000000000000';
const CACHE_NAME = 'novasocial-v' + CACHE_VERSION + '-' + RELEASE_ID;
```

- `scripts/stamp-sw-release.js` writes a 14-digit UTC timestamp (`YYYYMMDDHHMMSS`).
- `--check` rejects the placeholder and any non-14-digit value.
- The contract harness accepts the placeholder or a 14-digit stamp, rejects the hyphenated `YYYYMMDD-HHMMSS` format, and runs `--check` in the current state.
- Temp-copy verification: placeholder → exit 1; stamped `20261201075449` → exit 0 + harness PASS; rollback `20261129000000` → exit 0 + harness PASS. The repository placeholder was not modified.

**Finding:** correct. This is release-time stamping, not fully automatic deployment versioning, and the documentation says so.

---

## 6. Release ID format consistency

| Surface | Format | Consistent? |
|---|---|---|
| `sw.js` | 14-digit `YYYYMMDDHHMMSS`, placeholder `00000000000000` | Yes |
| `scripts/stamp-sw-release.js` | generates `^\d{14}$`; `--check` rejects placeholder/non-14 | Yes |
| `docs/service-worker-contract-harness.js` | accepts placeholder or `^\d{14}$`; rejects `\d{8}-\d{6}` | Yes |
| Lifecycle harness | derives `RELEASE_ID` from source; computes names | Yes |
| HANDOFF / MIGRATION_MAP / PLATFORM_ISSUES / implementation report | 14-digit UTC | Yes |
| **Phase 2 implementation plan (historical)** | still shows `'20261128-000000'` in the proposed diff | **No — historical inconsistency** |

**Finding:** the active code, tests, and ledgers are consistent on 14 digits. The reviewed Phase 2 plan document still contains the pre-clarification hyphenated placeholder in its "proposed diff" sections. It is a historical artifact, but it should be annotated or corrected in a follow-up so a future reader does not copy the wrong format. This is a documentation issue, not a runtime risk.

**Residual process risk:** the repository suite intentionally accepts the placeholder so it can run pre-release. A deployment that bypasses `node scripts/stamp-sw-release.js --check` could still ship the placeholder. The guard lives in the release process, not the test suite. Recommendation: wire `--check` into the release checklist/pipeline (no Vercel config change required for the checklist).

---

## 7. Security and regression risks

| Risk | Severity | Status |
|---|---|---|
| Mandatory asset too strict (blocks install) | Low | Manifest is part of the shell contract; tested |
| Partial cache left after failed install | Low | Failed worker discarded; next activation cleans non-current caches |
| `skipWaiting` delayed until shell verification | Low | Intentional; shell is 5 URLs |
| `Promise.allSettled` browser support | Low | Modern browsers; app already uses modern JS |
| Placeholder shipped without `--check` | Medium (process) | Release checklist must run `--check`; not enforced by the suite |
| Two releases in the same second collide | Low | Manual release process; timestamp granularity is 1 second |
| Old-client cache retention | Open (PL-3) | Deferred by owner; activation policy unchanged |
| Stale readiness harness | **High (release gate)** | Blocks a green post-push suite; see §8 |
| Runtime regressions from A/B | Low | Lifecycle harness 10/10; contract harness PASS in both states; targeted suites PASS |

No security regression was found. No secret, credential, or unrelated runtime change is present.

---

## 8. Test results

### 8.1 Clean-worktree suite (before this report was created)

```
TOTAL=326 PASSED=324 FAILED=2
FAIL docs/branch2-final-readiness-contract-harness.js
FAIL docs/branch2-only-safety-contract-harness.js
```

Both failures assert `local HEAD must match origin/Branch2` (`866ee3f8` vs `2e1fc2e8`). The worktree was clean.

### 8.2 Targeted suites

| Harness | Result |
|---|---|
| `service-worker-contract` | PASS (`RELEASE_CHECK=REJECTED_PLACEHOLDER`) |
| `service-worker-lifecycle-behavior-contract` | PASS 10/10 |
| `explicit-error-boundary-contract` | PASS (13 boundaries; `sw.js` deliberate) |
| `contract-artifact-pairing-contract` | PASS |
| `pwa-manifest-contract` | PASS |
| `root-deployment-integrity-contract` | PASS |
| `local-html-asset-reference-contract` | PASS (149 refs, 0 missing) |
| `event-listener-boundary-contract` | PASS (103 listeners) |
| `external-resource-url-integrity-contract` | PASS (0 findings) |
| Static app-load | PASS (129 tags, 469 files, 0 missing, 0 syntax errors) |

### 8.3 Post-push simulation — the critical finding

A disposable clone was created at HEAD with `origin/Branch2` set to local HEAD, simulating the state immediately after a normal push:

- `branch2-only-safety` → **PASS**
- `branch2-final-readiness` → **FAIL**

The readiness harness fails on stale pre-migration pins that were masked by the HEAD assertion:

| Assertion | Pinned | Actual |
|---|---|---|
| `jsFiles.length` | 463 | **469** |
| `featureFiles.length` | 452 | **454** |
| `cssFiles.length` | 18 | 18 (OK) |
| `<script` tags | 465 | **130** |
| `</script>` tags | 465 | **130** |
| `<script src=` tags | 464 | **129** |
| `jump-to-message-owner.js` after inline | present | **absent from index.html** |
| `admin-appeals-filter-owner.js` ordering | present | **absent** |
| `note-reactors-list-owner.js` / `note-viewer-owners.js` / `note-deletion-owner.js` / `story-editor-owners.js` ordering | present | **absent** |

The same stale values exist at the remote base `2e1fc2e8` (verified in a detached worktree): the 11 commits did not cause this drift. It is a pre-existing contract debt from the 2026-09-29 demand-loading migration.

**Consequence:** after a push, the suite would be **325/326**, not 326/326. The previous reports' "two failures are push-gated" statement was true for the HEAD assertion but understated the readiness harness's stale pins.

---

## 9. The two known HEAD-mismatch failures — corrected explanation

1. **`branch2-only-safety`** — fails only on `local Branch2 must match origin/Branch2`; it passes fully in the post-push simulation. Truly push-gated.
2. **`branch2-final-readiness`** — fails on the HEAD assertion first, but after the push it would still fail on the stale inventory and position pins listed in §8.3. Not purely push-gated.

This is the main blocker for a clean post-push suite.

---

## 10. Bundle verification

`/home/z/my-project/download/novasocial-branch2-11commits.bundle`

```
bundle is okay
contains: 866ee3f85f32603ad897c9348478af9cf7976dc6 refs/heads/Branch2
requires: 2e1fc2e8759898c8d5267ff45bfdc87526f29b2a
sha256: 5e1b70785b3eae2437874c9896470bbaa4b1697e3bf71a68a061d9924c834b7d
```

- `git merge-base --is-ancestor 2e1fc2e8 866ee3f8` → exit 0.
- `git rev-list --count 2e1fc2e8..866ee3f8` → 11.
- `git rev-list --count 866ee3f8..2e1fc2e8` → 0.
- Normal fast-forward; no history rewrite.

---

## 11. Remaining blockers

1. **`branch2-final-readiness` stale pins** — the only blocker to a green post-push suite. Requires a deliberate contract-only reconciliation to the demand-loading inventory and ordering (no runtime change).
2. **Git CLI authentication** — the GitHub connector is authenticated as `gameonxr`, but the sandbox git CLI has no credential helper; `git push --dry-run` fails with `could not read Username`. A normal push needs git credentials in the sandbox or an owner-side push using the bundle.
3. **PL-3 old-client cache retention** — deferred; activation policy unchanged.
4. **Production deployment verification** — not performed; requires a deploy and a real browser/device check.
5. **Historical plan format inconsistency** — the Phase 2 plan still shows `'20261128-000000'`; annotate or correct in a follow-up.

---

## 12. Final recommendation

**DO NOT PUSH** — until the `branch2-final-readiness` harness is reconciled.

The 11 commits themselves are content-safe and a normal fast-forward. The blocker is not the commits; it is a pre-existing stale test gate that would make the post-push suite 325/326 and invalidate the "push-gated only" explanation. Reconcile the readiness harness first (contract-only, no runtime change), re-run the post-push simulation to 326/326, then push.

If the owner chooses to push before the reconciliation, the content is safe, but the suite will remain red on `branch2-final-readiness` and the release-readiness claim must be corrected.

---

## Appendix A — Audit method

- `git log`, `git diff --stat`, `git diff --name-status`, `git diff --summary`, `git diff --numstat` over `origin/Branch2..HEAD`.
- Full `sw.js` review; release script review; contract and lifecycle harness review.
- Secret-pattern scan on the full diff.
- Clean-worktree full suite (326 harnesses).
- Targeted suites and static app-load.
- Post-push simulation in a disposable clone with `origin/Branch2` set to HEAD.
- Base-state verification in a detached worktree at `2e1fc2e8`.
- Temp-copy stamped/rollback release-ID verification (repository untouched).
- Bundle `verify`, `list-heads`, ancestor check, ahead/behind count, SHA-256.

No file in the repository was modified. The only new file is this report.
