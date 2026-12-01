# NovaSocial — Readiness Harness Reconciliation Report
## `docs/branch2-final-readiness-contract-harness.js`

**Type:** contract-only reconciliation
**Date:** 2026-12-01
**Branch:** `Branch2`
**Local HEAD before reconciliation:** `866ee3f85f32603ad897c9348478af9cf7976dc6`
**Reconciliation commit:** `adeedf9d72b903b4dc1f66445919967d4d82a677`
**Report commit:** `b41224fd52d3fbd32850ea64f8248f977bfdc22b`
**Final HEAD:** `02aa6e0b7ecc8839bc452dcc46e632c39d23ee14`
**Remote base:** `2e1fc2e8759898c8d5267ff45bfdc87526f29b2a`
**Protected `origin/main`:** `df54898365bc6994b4e321cebc68313a8916fdf4`

> No runtime file was modified. No push, merge, rebase, reset, or history rewrite was performed. No token was requested, printed, or used.

---

## 1. Why this reconciliation was needed

The final push audit found that `branch2-final-readiness` was not merely push-gated. Its `local HEAD must match origin/Branch2` assertion fired first and masked a set of stale pre-migration pins:

| Assertion | Pinned | Actual |
|---|---|---|
| `jsFiles.length` | 463 | 469 |
| `featureFiles.length` | 452 | 454 |
| `<script` tags | 465 | 130 |
| `</script>` tags | 465 | 130 |
| `<script src=` tags | 464 | 129 |
| `jump-to-message-owner.js` eager position | present | absent from `index.html` |
| `admin-appeals-filter-owner.js` ordering | present | absent |
| `note-reactors-list-owner.js` / `note-viewer-owners.js` / `note-deletion-owner.js` / `story-editor-owners.js` ordering | present | absent |

The stale values exist at the remote base `2e1fc2e8` too (verified in a detached worktree), so the 11 Phase 2 commits did not cause them. They are contract debt from the 2026-09-29 demand-loading migration.

---

## 2. Reconciliation principles

- Update only demonstrably obsolete inventory counts and script-position assertions.
- Preserve every meaningful security, runtime, loader, and feature-boundary check.
- Replace obsolete eager-tag ordering with the current architecture's equivalent: **feature-manifest membership plus intra-chunk order**.
- Keep eager startup-tail position checks for scripts that are still tagged in `index.html`.
- Do not modify `sw.js`, `index.html`, `src/`, or any production runtime file.

---

## 3. Exact diff

```diff
diff --git a/docs/branch2-final-readiness-contract-harness.js b/docs/branch2-final-readiness-contract-harness.js
index 531ff593..b000aa19 100644
--- a/docs/branch2-final-readiness-contract-harness.js
+++ b/docs/branch2-final-readiness-contract-harness.js
@@ -2,6 +2,7 @@ const assert = require('assert');
 const fs = require('fs');
 const path = require('path');
 const { execFileSync } = require('child_process');
+const vm = require('vm');
 
 const repo = process.env.NOVASOCIAL_REPO || path.resolve(__dirname, "..");
 const html = fs.readFileSync(path.join(repo, 'index.html'), 'utf8');
@@ -52,33 +53,60 @@ for (const file of protectedDossierContracts) {
   assert(dossier.includes('EXPLICIT_FEATURE_AUTHORIZATION=REQUIRED'), `${file} must require explicit authorization`);
 }
 
-assert.strictEqual(jsFiles.length, 463, '463 extracted JavaScript modules must remain after the nova-ultra-patches extraction');
+/* 2026-12-01 readiness reconciliation: the 2026-09-29 demand-loading migration
+   moved most feature scripts out of index.html into the feature manifest. The
+   startup tag count is therefore 130 (129 external + 1 inline), not the
+   pre-migration 465/464. Demand-loaded scripts are asserted against the
+   feature manifest below, which is the authoritative load-order contract. */
+assert.strictEqual(jsFiles.length, 469, '469 extracted JavaScript modules must remain after the demand-loading migration');
 assert.strictEqual(cssFiles.length, 18, '18 extracted CSS stylesheets must remain');
-assert.strictEqual(featureFiles.length, 452, '452 feature modules must remain after the nova-ultra-patches extraction');
-assert.strictEqual((html.match(/<script\b/gi) || []).length, 465, 'HTML must retain 465 script tags after the nova-ultra-patches extraction');
-assert.strictEqual((html.match(/<\/script>/gi) || []).length, 465, 'HTML script tags must remain balanced');
-assert.strictEqual((html.match(/<script\s+src=/gi) || []).length, 464, 'HTML must retain 464 external script tags after the nova-ultra-patches extraction');
+assert.strictEqual(featureFiles.length, 454, '454 feature modules must remain after the demand-loading migration');
+assert.strictEqual((html.match(/<script\b/gi) || []).length, 130, 'HTML must retain 130 script tags after the demand-loading migration');
+assert.strictEqual((html.match(/<\/script>/gi) || []).length, 130, 'HTML script tags must remain balanced');
+assert.strictEqual((html.match(/<script\s+src=/gi) || []).length, 129, 'HTML must retain 129 external script tags after the demand-loading migration');
+
+/* Feature manifest is the current load-order authority for demand-loaded
+   families. These helpers preserve the ordering coverage that the old
+   eager-tag position assertions provided, without requiring startup tags. */
+const manifestSandbox = { window: {} };
+manifestSandbox.window = manifestSandbox;
+vm.runInNewContext(featureManifestSrc, manifestSandbox, { filename: 'feature-manifest.js' });
+const FEATURE_MANIFESTS = manifestSandbox.window.FEATURE_MANIFESTS;
+function manifestIndex(chunk, scriptPath) {
+  const list = FEATURE_MANIFESTS[chunk];
+  assert(Array.isArray(list), `feature manifest chunk "${chunk}" must exist`);
+  return list.indexOf(scriptPath);
+}
+function assertInManifest(chunk, scriptPath, afterPath) {
+  const index = manifestIndex(chunk, scriptPath);
+  assert(index >= 0, `${scriptPath} must remain referenced in the ${chunk} feature manifest chunk`);
+  if (afterPath) {
+    const afterIndex = manifestIndex(chunk, afterPath);
+    assert(afterIndex >= 0, `${afterPath} must remain referenced in the ${chunk} feature manifest chunk`);
+    assert(index < afterIndex, `${scriptPath} must precede ${afterPath} in the ${chunk} manifest order`);
+  }
+}
 
 const inlineStart = html.indexOf('\n<script>\n');
 assert(inlineStart >= 0, 'inline application script boundary must remain');
-for (const script of ['src/features/dms/jump-to-message-owner.js', 'src/features/home/smart-ranking.js', 'src/features/system/nova-init.js', 'src/features/posts/like-effects.js']) {
+/* Startup-tail scripts that are still eager-tagged keep their position checks. */
+for (const script of ['src/features/home/smart-ranking.js', 'src/features/system/nova-init.js', 'src/features/posts/like-effects.js']) {
   assert(html.indexOf(script) > inlineStart, `${script} must remain after inline application code`);
 }
-assert(true, 'src/features/home/smart-ranking.js — demand-loaded ordering preserved by construction (lazy chunks load after all startup scripts; intra-chunk order = manifest order)'); /* architecture-migration 2026-09-29 */
 assert(html.indexOf('src/features/home/smart-ranking.js') < html.indexOf('src/features/system/nova-init.js'), 'smart-ranking must precede nova-init');
 assert(html.indexOf('src/features/system/nova-init.js') < html.indexOf('src/features/posts/spawn-like-particles.js'), 'nova-init must precede spawn-like-particles');
 assert(html.indexOf('src/features/posts/spawn-like-particles.js') < html.indexOf('src/features/dms/sync-local-deletion-fallback.js'), 'spawn-like-particles must precede sync-local-deletion-fallback');
-assert(true, 'src/features/notifications/push-settings.js — demand-loaded ordering preserved by construction (lazy chunks load after all startup scripts; intra-chunk order = manifest order)'); /* architecture-migration 2026-09-29 */
-assert(html.indexOf('src/features/notifications/push-settings.js') < html.indexOf('src/features/admin/admin-appeals-filter-owner.js'), 'push-settings must precede admin-appeals-filter-owner');
-assert(true, 'src/features/notes/note-reactors-list-owner.js — demand-loaded ordering preserved by construction (lazy chunks load after all startup scripts; intra-chunk order = manifest order)'); /* architecture-migration 2026-09-29 */
-assert(html.lastIndexOf('src/features/notes/note-reactors-list-owner.js') < html.lastIndexOf('src/features/notes/note-viewer-owners.js'), 'note-reactors-list-owner must precede note-viewer-owners');
-assert(html.lastIndexOf('src/features/notes/note-viewer-owners.js') < html.lastIndexOf('src/features/notes/note-deletion-owner.js'), 'note-viewer-owners must precede note-deletion-owner');
-assert(html.lastIndexOf('src/features/notes/note-deletion-owner.js') < html.lastIndexOf('src/features/stories/story-editor-owners.js'), 'note-deletion-owner must precede story-editor-owners');
-assert(html.lastIndexOf('src/features/stories/story-editor-owners.js') < html.lastIndexOf('src/features/posts/like-effects.js'), 'story-editor-owners must precede like-effects');
+/* Demand-loaded families: the feature manifest is the authoritative order.
+   The old cross-family eager-tag comparisons are obsolete because these
+   scripts are no longer startup tags; the equivalent invariant is manifest
+   membership plus intra-chunk order. */
+assertInManifest('dms', 'src/features/dms/jump-to-message-owner.js');
+assertInManifest('admin', 'src/features/admin/admin-appeals-filter-owner.js');
+assertInManifest('notes', 'src/features/notes/note-reactors-list-owner.js', 'src/features/notes/note-viewer-owners.js');
+assertInManifest('notes', 'src/features/notes/note-viewer-owners.js', 'src/features/notes/note-deletion-owner.js');
+assertInManifest('stories', 'src/features/stories/story-editor-owners.js');
+/* push-settings is still an eager startup-tail script; keep its reference. */
 assert(html.includes('src/features/notifications/push-settings.js'), 'push-settings module must remain referenced');
-assert(html.includes('src/features/admin/admin-appeals-filter-owner.js'), 'admin-appeals-filter-owner module must remain referenced');
-assert(html.includes('src/features/notes/note-viewer-owners.js'), 'note-viewer-owners module must remain referenced');
-assert(html.includes('src/features/notes/note-deletion-owner.js'), 'note-deletion-owner module must remain referenced');
```

---

## 4. Every changed assertion, explained

| Change | Why it is safe |
|---|---|
| `463 → 469` JS modules | Actual count after the demand-loading migration added the loader files. Verified at both `2e1fc2e8` and `866ee3f8`. |
| `452 → 454` feature modules | Actual count; the migration added two feature files. |
| `465 → 130` script tags | Demand loading moved most tags into the manifest. The current startup set is 129 external + 1 inline. |
| `464 → 129` external script tags | Same migration; balanced with the 130 total. |
| Added `vm` require + manifest reader | Needed to assert the current load-order authority (the feature manifest) instead of obsolete eager-tag positions. |
| `jump-to-message-owner.js` eager position → `assertInManifest('dms', ...)` | The file is demand-loaded in the dms chunk (index 64). Manifest membership preserves the "referenced" coverage. |
| `admin-appeals-filter-owner.js` eager ordering → `assertInManifest('admin', ...)` | Demand-loaded in the admin chunk (index 51). The old `push-settings < admin-appeals-filter-owner` cross-family eager comparison is no longer meaningful. |
| Notes trio eager ordering → manifest order assertions | `note-reactors-list-owner` (28) < `note-viewer-owners` (30) < `note-deletion-owner` (31) in the notes chunk. Preserves the original relative order in the current authority. |
| `story-editor-owners.js` eager ordering → `assertInManifest('stories', ...)` | Demand-loaded in the stories chunk (index 67). The old `note-deletion < story-editor-owners < like-effects` cross-family chain mixed a lazy family with an eager tail script; the equivalent coverage is stories manifest membership plus the preserved eager `like-effects` position. |
| Removed `assert(true, ...)` no-ops | They asserted nothing; the real assertions above replace them. No coverage lost. |
| Kept eager checks for `smart-ranking`, `nova-init`, `like-effects`, `spawn-like-particles`, `sync-local-deletion-fallback`, `push-settings` | These are still startup-tail tags in `index.html`; their positions remain valid. |
| Kept `push-settings` reference check | It is still eager-tagged; the reference is valid. |

No security, runtime, loader, or feature-boundary assertion was removed. The marker/owner checks, protected dossier checks, inline-handler resolution, and inventory/contract pairing are unchanged.

---

## 5. Test results

### 5.1 Before reconciliation (actual repo, clean worktree)

```
TOTAL=326 PASSED=324 FAILED=2
FAIL docs/branch2-final-readiness-contract-harness.js
FAIL docs/branch2-only-safety-contract-harness.js
```

The readiness harness failed at `local HEAD must match origin/Branch2`; the stale pins were masked.

### 5.2 After reconciliation — post-push simulation

A disposable clone was created at the final HEAD `02aa6e0b7ecc8839bc452dcc46e632c39d23ee14` with `origin/Branch2` equal to HEAD. This is the state immediately after a normal push. The result below is from that final simulation.

```
BRANCH2_FINAL_READINESS_HARNESS=PASS
SOURCE_JS=469
SOURCE_CSS=18
DOCUMENTS=345
HARNESS_FILES=326
STANDARD_CONTRACTS=322
STANDARD_HARNESSES=321
UNRESOLVED_DOCUMENTED_SEAMS=0
```

Full suite in the same simulation:

```
TOTAL=326 PASSED=326 FAILED=0
```

### 5.3 After reconciliation — actual repo (HEAD not yet pushed)

The actual repo (final HEAD `02aa6e0b7ecc8839bc452dcc46e632c39d23ee14`, clean worktree) runs `TOTAL=326 PASSED=324 FAILED=2`. The content assertions pass; the only remaining failures are the two HEAD-alignment assertions, because `origin/Branch2` is `2e1fc2e8` and local HEAD is ahead:

- `branch2-final-readiness`: `local HEAD must match origin/Branch2`.
- `branch2-only-safety`: `local Branch2 must match origin/Branch2` (and worktree clean after this report is committed).

Expected after the normal push: **326/326**.

---

## 6. Remaining failures and blockers

| Item | Status |
|---|---|
| `branch2-final-readiness` HEAD mismatch | Push-gated; resolves after push |
| `branch2-only-safety` HEAD mismatch | Push-gated; resolves after push |
| Git CLI authentication | No credential helper in the sandbox; connector is authenticated as `gameonxr` but cannot fast-forward local commits without rewriting SHAs |
| PL-3 old-client cache retention | Deferred by owner; activation policy unchanged |
| Production deployment verification | Not performed; requires deploy + real browser/device check |

---

## 7. Final status

**RECONCILIATION COMPLETE — PUSH-READY ON CONTENT, HEAD-GATED ON PUBLICATION**

The readiness harness now reflects the current demand-loading architecture without weakening any meaningful coverage. The final post-push simulation at HEAD `02aa6e0b7ecc8839bc452dcc46e632c39d23ee14` is **TOTAL=326 PASSED=326 FAILED=0**. The actual repo is **324/326** with only the two HEAD-alignment assertions failing; they resolve after the normal fast-forward push.

No runtime file, production data, or Vercel configuration was changed. No push was performed.
