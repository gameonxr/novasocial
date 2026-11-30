const assert = require('assert');
const fs = require('fs');
const path = require('path');

const repo = process.env.NOVASOCIAL_REPO || path.resolve(__dirname, "..");
const files = ['index.html', 'sw.js', 'src/features/media/-upload-to-cloudinary.js', 'src/features/ai/call-nova-ai.js', 'src/features/calls/switch-call-camera.js', 'src/features/profile/profile.js', 'src/features/home/home.js', 'src/features/reels/reels-renderer-owner.js', 'src/features/posts/submit-create.js', 'src/features/media/upload.js', 'src/features/dms/forward-message.js'];
const counts = {};
for (const relative of files) {
  const text = fs.readFileSync(path.join(repo, relative), 'utf8');
  counts[relative] = (text.match(/throw\s+new\s+Error\s*\(/g) || []).length;
}
assert.deepStrictEqual(counts, {
  // Phase 2 (2026-11-30, owner-approved A): the install handler rejects the
  // install promise when a mandatory shell asset fails. This is a deliberate,
  // tested error boundary — see docs/service-worker-lifecycle-behavior-contract.md
  // and docs/service-worker-lifecycle-behavior-contract-harness.js (P2/P4).
  'sw.js': 1,
  'src/features/media/-upload-to-cloudinary.js': 1,
  'src/features/ai/call-nova-ai.js': 1,
  'src/features/calls/switch-call-camera.js': 1,
  'index.html': 0,
  'src/features/media/upload.js': 1,
  'src/features/dms/forward-message.js': 2,
  'src/features/posts/submit-create.js': 1,
  'src/features/profile/profile.js': 2,
  'src/features/home/home.js': 2,
  'src/features/reels/reels-renderer-owner.js': 1,
}, 'explicit error boundaries must retain their exact per-file counts');

const candidates = ['sw.js', 'manifest.json', ...fs.readdirSync(path.join(repo, 'src'), { recursive: true }).filter(file => String(file).endsWith('.js')).map(file => path.join('src', file))];
const unexpected = [];
for (const relative of candidates) {
  if (files.includes(relative)) continue;
  const text = fs.readFileSync(path.join(repo, relative), 'utf8');
  if (/throw\s+new\s+Error\s*\(/.test(text)) unexpected.push(relative);
}
assert.deepStrictEqual(unexpected, [], `unexpected explicit error boundaries: ${unexpected.join(', ')}`);
const total = Object.values(counts).reduce((sum, value) => sum + value, 0);
assert.strictEqual(total, 13, 'exactly thirteen explicit error boundaries must remain (twelve prior + the Phase 2 sw.js install-failure boundary)');
console.log('EXPLICIT_ERROR_BOUNDARY_HARNESS=PASS');
console.log(`TOTAL_BOUNDARIES=${total}`);
console.log('PER_FILE=index.html:0,sw.js:1,src/features/profile/profile.js:2,src/features/home/home.js:2,src/features/reels/reels-renderer-owner.js:1');
console.log('UNEXPECTED_BOUNDARIES=0');
