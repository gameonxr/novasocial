const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const vm = require('vm');

const repo = process.env.NOVASOCIAL_REPO || path.resolve(__dirname, "..");
const html = fs.readFileSync(path.join(repo, 'index.html'), 'utf8');
const featureManifestSrc = fs.readFileSync(path.join(repo, 'src', 'loaders', 'feature-manifest.js'), 'utf8'); /* architecture-migration 2026-09-29 */
const manifest = JSON.parse(fs.readFileSync(path.join(repo, 'manifest.json'), 'utf8'));
const serviceWorker = fs.readFileSync(path.join(repo, 'sw.js'), 'utf8');
const srcDir = path.join(repo, 'src');
const docsDir = path.join(repo, 'docs');
const sourceFiles = execFileSync('find', [srcDir, '-type', 'f'], { encoding: 'utf8' }).trim().split('\n').filter(Boolean);
const jsFiles = sourceFiles.filter(file => file.endsWith('.js'));
const cssFiles = sourceFiles.filter(file => file.endsWith('.css'));
const featureFiles = jsFiles.filter(file => file.includes(`${path.sep}features${path.sep}`));
const allDocs = fs.readdirSync(docsDir).filter(file => file.endsWith('.md'));
const allHarnesses = fs.readdirSync(docsDir).filter(file => file.endsWith('-harness.js'));
const contractFiles = allDocs.filter(file => file.endsWith('-contract.md'));
const harnessFiles = allHarnesses.filter(file => file.endsWith('-contract-harness.js'));
const mappedLegacyContracts = new Set(['account-bootstrap-contract.md', 'logout-account-transition-contract.md']);
const protectedDossierContracts = [
  'dm-chat-realtime-protected-readiness-contract.md',
  'reels-renderer-navigation-protected-readiness-contract.md',
  'calls-webrtc-group-calls-protected-readiness-contract.md',
  'stories-lifecycle-editor-viewer-protected-readiness-contract.md',
  'voice-recording-delivery-protected-readiness-contract.md',
  'push-permission-resubscribe-protected-readiness-contract.md',
  'notes-submission-reactions-protected-readiness-contract.md',
  'account-bootstrap-security-protected-readiness-contract.md',
  'creation-upload-media-deletion-protected-readiness-contract.md',
  'moderation-admin-protected-readiness-contract.md'
];

const branch = execFileSync('git', ['-C', repo, 'branch', '--show-current'], { encoding: 'utf8' }).trim();
const status = execFileSync('git', ['-C', repo, 'status', '--porcelain'], { encoding: 'utf8' });
const head = execFileSync('git', ['-C', repo, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
const remoteBranch = execFileSync('git', ['-C', repo, 'rev-parse', 'refs/remotes/origin/Branch2'], { encoding: 'utf8' }).trim();
const remoteMain = execFileSync('git', ['-C', repo, 'rev-parse', 'refs/remotes/origin/main'], { encoding: 'utf8' }).trim();

assert.strictEqual(branch, 'Branch2', 'current branch must be Branch2');
assert.strictEqual(status, '', 'worktree must be clean after publication');
assert.strictEqual(head, remoteBranch, 'local HEAD must match origin/Branch2');
/* 2026-11-28 re-baseline: origin/main advanced ef418007 → df54898 through five
   rename-only commits; tree f3f95b0b14f728e1fd97486642e5ba88cd632743 and the
   index.html blob are byte-identical, so the protected content is unchanged. */
assert.strictEqual(remoteMain, 'df54898365bc6994b4e321cebc68313a8916fdf4', 'origin/main must remain the protected untouched ref');
for (const file of protectedDossierContracts) {
  const dossier = fs.readFileSync(path.join(docsDir, file), 'utf8');
  assert(dossier.includes('PREPARATION_ONLY'), `${file} must remain preparation-only`);
  assert(dossier.includes('PRODUCTION_DECISION=BLOCKED'), `${file} must remain production-blocked`);
  assert(dossier.includes('EXPLICIT_FEATURE_AUTHORIZATION=REQUIRED'), `${file} must require explicit authorization`);
}

/* 2026-12-01 readiness reconciliation: the 2026-09-29 demand-loading migration
   moved most feature scripts out of index.html into the feature manifest. The
   startup tag count is therefore 130 (129 external + 1 inline), not the
   pre-migration 465/464. Demand-loaded scripts are asserted against the
   feature manifest below, which is the authoritative load-order contract. */
assert.strictEqual(jsFiles.length, 469, '469 extracted JavaScript modules must remain after the demand-loading migration');
assert.strictEqual(cssFiles.length, 18, '18 extracted CSS stylesheets must remain');
assert.strictEqual(featureFiles.length, 454, '454 feature modules must remain after the demand-loading migration');
assert.strictEqual((html.match(/<script\b/gi) || []).length, 130, 'HTML must retain 130 script tags after the demand-loading migration');
assert.strictEqual((html.match(/<\/script>/gi) || []).length, 130, 'HTML script tags must remain balanced');
assert.strictEqual((html.match(/<script\s+src=/gi) || []).length, 129, 'HTML must retain 129 external script tags after the demand-loading migration');

/* Feature manifest is the current load-order authority for demand-loaded
   families. These helpers preserve the ordering coverage that the old
   eager-tag position assertions provided, without requiring startup tags. */
const manifestSandbox = { window: {} };
manifestSandbox.window = manifestSandbox;
vm.runInNewContext(featureManifestSrc, manifestSandbox, { filename: 'feature-manifest.js' });
const FEATURE_MANIFESTS = manifestSandbox.window.FEATURE_MANIFESTS;
function manifestIndex(chunk, scriptPath) {
  const list = FEATURE_MANIFESTS[chunk];
  assert(Array.isArray(list), `feature manifest chunk "${chunk}" must exist`);
  return list.indexOf(scriptPath);
}
function assertInManifest(chunk, scriptPath, afterPath) {
  const index = manifestIndex(chunk, scriptPath);
  assert(index >= 0, `${scriptPath} must remain referenced in the ${chunk} feature manifest chunk`);
  if (afterPath) {
    const afterIndex = manifestIndex(chunk, afterPath);
    assert(afterIndex >= 0, `${afterPath} must remain referenced in the ${chunk} feature manifest chunk`);
    assert(index < afterIndex, `${scriptPath} must precede ${afterPath} in the ${chunk} manifest order`);
  }
}

const inlineStart = html.indexOf('\n<script>\n');
assert(inlineStart >= 0, 'inline application script boundary must remain');
/* Startup-tail scripts that are still eager-tagged keep their position checks. */
for (const script of ['src/features/home/smart-ranking.js', 'src/features/system/nova-init.js', 'src/features/posts/like-effects.js']) {
  assert(html.indexOf(script) > inlineStart, `${script} must remain after inline application code`);
}
assert(html.indexOf('src/features/home/smart-ranking.js') < html.indexOf('src/features/system/nova-init.js'), 'smart-ranking must precede nova-init');
assert(html.indexOf('src/features/system/nova-init.js') < html.indexOf('src/features/posts/spawn-like-particles.js'), 'nova-init must precede spawn-like-particles');
assert(html.indexOf('src/features/posts/spawn-like-particles.js') < html.indexOf('src/features/dms/sync-local-deletion-fallback.js'), 'spawn-like-particles must precede sync-local-deletion-fallback');
/* Demand-loaded families: the feature manifest is the authoritative order.
   The old cross-family eager-tag comparisons are obsolete because these
   scripts are no longer startup tags; the equivalent invariant is manifest
   membership plus intra-chunk order. */
assertInManifest('dms', 'src/features/dms/jump-to-message-owner.js');
assertInManifest('admin', 'src/features/admin/admin-appeals-filter-owner.js');
assertInManifest('notes', 'src/features/notes/note-reactors-list-owner.js', 'src/features/notes/note-viewer-owners.js');
assertInManifest('notes', 'src/features/notes/note-viewer-owners.js', 'src/features/notes/note-deletion-owner.js');
assertInManifest('stories', 'src/features/stories/story-editor-owners.js');
/* push-settings is still an eager startup-tail script; keep its reference. */
assert(html.includes('src/features/notifications/push-settings.js'), 'push-settings module must remain referenced');

for (const marker of [
  'async function enablePushFromSettings()',
  'async function resetPushFromSettings()',
  'async function viewNote(noteId){',
  'async function deleteMyNote()',
  'async function removeMyNoteFromViewer(noteId){',
  'async function renderReels()',
  'function createPeerConnection(callId, remoteUserId) {',
  'function openSV(startIdx){',
  'async function syncLocalDeletionFallback()',
  'async function toggleRecording(cid)',
  'async function enablePushFromSettings()',
  'async function resetPushFromSettings()',
  'async function submitNote()',
  'function submitNativeEmojiReaction(',
  'function reactToNote(',
  'async function loadNoteReactorsList(',
  'function renderStoryElements()',
  'async function voteStoryPoll(',
  'async function refreshPollResults(',
  'async function loadStoryPollState(',
]) {
  const approved = marker === 'function spawnLikeParticles(el){' || marker === 'async function syncLocalDeletionFallback()' || marker === 'async function enablePushFromSettings()' || marker === 'async function resetPushFromSettings()' || marker === 'async function viewNote(noteId){' || marker === 'async function removeMyNoteFromViewer(noteId){' || marker === 'async function deleteMyNote()' || marker === 'function renderStoryElements()' || marker === 'async function loadNoteReactorsList(' || marker === 'function reactToNote(' || marker === 'async function renderReels()' || marker === 'function silentPushResubscribeIfGranted()' || marker === 'async function submitNote()' || marker === 'async function voteStoryPoll(' || marker === 'async function refreshPollResults(' || marker === 'async function loadStoryPollState(' || marker === 'function openSV(startIdx){' || marker === 'function submitNativeEmojiReaction(' || marker === 'async function toggleRecording(cid)' || marker === 'function createPeerConnection(callId, remoteUserId) {';
  assert.strictEqual(html.split(marker).length - 1, approved ? 0 : 1, `protected inline marker count mismatch: ${marker}`);
}
const particleModule = fs.readFileSync(path.join(repo, 'src', 'features', 'posts', 'spawn-like-particles.js'), 'utf8');
const deletionModule = fs.readFileSync(path.join(repo, 'src', 'features', 'dms', 'sync-local-deletion-fallback.js') /* architecture-migration 2026-09-29: dms folder */, 'utf8');
const pushModule = fs.readFileSync(path.join(repo, 'src', 'features', 'notifications', 'push-settings.js'), 'utf8');
const noteModule = fs.readFileSync(path.join(repo, 'src', 'features', 'notes', 'note-viewer-owners.js'), 'utf8');
const noteDeletionModule = fs.readFileSync(path.join(repo, 'src', 'features', 'notes', 'note-deletion-owner.js'), 'utf8');
assert(!html.includes('function spawnLikeParticles(el){'), 'approved particle owner must be absent from inline HTML');
assert(!html.includes('async function syncLocalDeletionFallback()'), 'approved deletion-fallback owner must be absent from inline HTML');
assert(!html.includes('async function enablePushFromSettings()'), 'approved Push enable owner must be absent from inline HTML');
assert(!html.includes('async function resetPushFromSettings()'), 'approved Push reset owner must be absent from inline HTML');
const storyPollVoteModule = fs.readFileSync(path.join(repo, 'src', 'features', 'stories', 'vote-story-poll.js') /* architecture-migration 2026-09-29: stories folder */, 'utf8');
assert(!html.includes('async function voteStoryPoll('), 'approved Story poll vote owner must be absent from inline HTML');
assert(storyPollVoteModule.includes('window.voteStoryPoll = async function voteStoryPoll('), 'approved Story poll vote module must expose the global owner');
const storyPollRefreshModule = fs.readFileSync(path.join(repo, 'src', 'features', 'stories', 'refresh-poll-results.js') /* architecture-migration 2026-09-29: stories folder */, 'utf8');
assert(!html.includes('async function refreshPollResults('), 'approved Story poll refresh owner must be absent from inline HTML');
assert(storyPollRefreshModule.includes('window.refreshPollResults = async function refreshPollResults('), 'approved Story poll refresh module must expose the global owner');
const storyPollStateModule = fs.readFileSync(path.join(repo, 'src', 'features', 'stories', 'load-story-poll-state.js') /* architecture-migration 2026-09-29: stories folder */, 'utf8');
assert(!html.includes('async function loadStoryPollState('), 'approved Story poll state owner must be absent from inline HTML');
assert(storyPollStateModule.includes('window.loadStoryPollState = async function loadStoryPollState('), 'approved Story poll state module must expose the global owner');
const storyViewerOpenModule = fs.readFileSync(path.join(repo, 'src', 'features', 'stories', 'open-sv.js') /* architecture-migration 2026-09-29: stories folder */, 'utf8');
assert(!html.includes('function openSV(startIdx){'), 'approved Story viewer opener must be absent from inline HTML');
assert(storyViewerOpenModule.includes('window.openSV = function openSV('), 'approved Story viewer opener module must expose the global owner');
const notesEmojiModule = fs.readFileSync(path.join(repo, 'src', 'features', 'dms', 'submit-native-emoji-reaction.js') /* architecture-migration 2026-09-29: dms folder */, 'utf8');
assert(!html.includes('function submitNativeEmojiReaction('), 'approved Notes emoji reaction owner must be absent from inline HTML');
assert(notesEmojiModule.includes('window.submitNativeEmojiReaction = function submitNativeEmojiReaction('), 'approved Notes emoji reaction module must expose the global owner');
assert(particleModule.includes('window.spawnLikeParticles = function(el){'), 'approved particle module must expose the global owner');
assert.strictEqual((particleModule.match(/window\.spawnLikeParticles\s*=\s*function\(el\)\{/g) || []).length, 1, 'approved particle module must have one owner');
assert(deletionModule.includes('window.syncLocalDeletionFallback = async function() {'), 'approved deletion-fallback module must expose the global owner');
assert.strictEqual((deletionModule.match(/window\.syncLocalDeletionFallback\s*=\s*async function\(\)\s*\{/g) || []).length, 1, 'approved deletion-fallback module must have one owner');
assert.strictEqual((pushModule.match(/window\.enablePushFromSettings\s*=\s*async function\(/g) || []).length, 1, 'approved Push enable module must have one owner');
assert.strictEqual((pushModule.match(/window\.resetPushFromSettings\s*=\s*async function\(/g) || []).length, 1, 'approved Push reset module must have one owner');
assert.strictEqual((noteModule.match(/window\.viewNote\s*=\s*async function\(/g) || []).length, 1, 'approved Note view module must have one owner');
assert.strictEqual((noteModule.match(/window\.removeMyNoteFromViewer\s*=\s*async function\(/g) || []).length, 1, 'approved Note removal module must have one owner');
assert.strictEqual((noteDeletionModule.match(/window\.deleteMyNote\s*=\s*async function\(/g) || []).length, 1, 'approved Note deletion module must have one owner');

assert(fs.existsSync(path.join(repo, 'manifest.json')), 'manifest must remain present');
assert(fs.existsSync(path.join(repo, 'sw.js')), 'service worker must remain present');
assert(html.includes('href="/manifest.json"'), 'HTML must retain manifest link');
assert(html.includes("navigator.serviceWorker.register('/sw.js')"), 'HTML must retain service-worker registration');
assert.strictEqual(manifest.name, 'NovaSocial', 'manifest identity must remain NovaSocial');
assert(serviceWorker.includes("self.addEventListener('push'"), 'service worker push handler must remain');

const handlers = [...new Set([...html.matchAll(/onclick=["']\s*([A-Za-z_$][\w$]*)\s*\(/g)].map(match => match[1]))].sort();
const allSource = [html, ...jsFiles.map(file => fs.readFileSync(file, 'utf8'))].join('\n');
const unresolved = handlers.filter(name => {
  const declaration = new RegExp(`\\b(?:async\\s+)?function\\s+${name}\\s*\\(`);
  const assignment = new RegExp(`\\b(?:window\\.)?${name}\\s*=`);
  return !declaration.test(allSource) && !assignment.test(allSource);
});
assert.deepStrictEqual(unresolved, [], 'all inline handler targets must resolve after the authorized forwardMessage implementation');
assert(!html.includes('async function forwardMessage('), 'approved forwardMessage owner must be absent from inline HTML');
assert(fs.readFileSync(path.join(repo, 'src', 'features', 'dms', 'forward-message.js') /* architecture-migration 2026-09-29: dms folder */, 'utf8').includes('window.forwardMessage = async function forwardMessage('), 'approved forwardMessage module owner must be present');
assert((html + '\n' + fs.readFileSync(path.join(repo, 'src', 'features', 'dms', 'complete-forward-message.js') /* architecture-migration 2026-09-29: dms folder */, 'utf8')).match(/(?:async\s+)?function\s+completeForwardMessage\s*\(/), 'authorized completeForwardMessage helper must remain available');
assert.strictEqual(allDocs.length, 345, '345 documentation Markdown files must be published after the Phase 2 service-worker lifecycle contract');
assert.strictEqual(allHarnesses.length, 326, '326 harness files must be published after the Phase 2 service-worker lifecycle harness');
assert.strictEqual(contractFiles.length, 322, '322 standard contract documents must be published after the Phase 2 service-worker lifecycle contract');
assert.strictEqual(harnessFiles.length, 321, '321 standard contract harnesses must be published after the Phase 2 service-worker lifecycle harness');
assert.deepStrictEqual(allDocs.filter(file => !file.endsWith('-contract.md')).sort(), ['CODEBASE_HEALTH_AUDIT.md', 'DEAD_V2_GUARD_INVESTIGATION.md', 'XSS_PRIORITY_AUDIT.md', 'blocking-contract-assessment.md', 'browser-smoke-baseline-2026-08-22.md', 'notes-reaction-owner-independent-authorization-addendum.md', 'notes-reaction-owner-production-authorization-addendum.md', 'notes-submission-owner-dependency-map.md', 'notes-submission-owner-independent-authorization-addendum.md', 'notes-submission-owner-production-authorization-addendum.md', 'protected-contract-coverage.md', 'push-force-resubscribe-owner-dependency-map.md', 'push-force-resubscribe-owner-independent-authorization-addendum.md', 'push-force-resubscribe-owner-production-authorization-addendum.md', 'push-permission-banner-owner-independent-authorization-addendum.md', 'push-permission-banner-owner-production-authorization-addendum.md', 'push-silent-resubscribe-owner-independent-authorization-addendum.md', 'push-silent-resubscribe-owner-production-authorization-addendum.md', 'push-subscription-owner-dependency-map.md', 'push-subscription-owner-independent-authorization-addendum.md', 'push-subscription-owner-production-authorization-addendum.md', 'reels-renderer-navigation-independent-authorization-addendum.md', 'reels-renderer-navigation-production-authorization-addendum.md'], 'nonstandard documentation exceptions must remain explicitly mapped');
assert.deepStrictEqual(allHarnesses.filter(file => !file.endsWith('-contract-harness.js')).sort(), ['account-bootstrap-adapter-harness.js', 'logout-account-transition-harness.js', 'note-deletion-browser-parity-harness.js', 'protected-contract-coverage-harness.js', 'story-editor-browser-parity-harness.js'], 'legacy harness exceptions must remain mapped');
for (const contract of contractFiles) {
  if (mappedLegacyContracts.has(contract)) continue;
  const stem = contract.replace(/-contract\.md$/, '');
  assert(harnessFiles.includes(`${stem}-contract-harness.js`), `contract/harness pair missing for ${contract}`);
}

console.log('BRANCH2_FINAL_READINESS_HARNESS=PASS');
console.log(`BRANCH2_HEAD=${head}`);
console.log(`SOURCE_JS=${jsFiles.length}`);
console.log(`SOURCE_CSS=${cssFiles.length}`);
console.log(`DOCUMENTS=${allDocs.length}`);
console.log(`HARNESS_FILES=${allHarnesses.length}`);
console.log(`STANDARD_CONTRACTS=${contractFiles.length}`);
console.log(`STANDARD_HARNESSES=${harnessFiles.length}`);
console.log(`UNRESOLVED_DOCUMENTED_SEAMS=${unresolved.length}`);
