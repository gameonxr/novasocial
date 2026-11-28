const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const srcRoot = path.join(root, 'src');

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? walk(full) : [full];
  });
}

function count(text, needle) {
  return text.split(needle).length - 1;
}

const sourceFiles = walk(srcRoot).filter((file) => file.endsWith('.js')).sort();
const sourceText = sourceFiles.map((file) => fs.readFileSync(file, 'utf8')).join('\n');
const indexText = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const serviceWorkerText = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
const listenerFiles = sourceFiles.filter((file) => fs.readFileSync(file, 'utf8').includes('addEventListener'));

assert.strictEqual(sourceFiles.length, 469, '234 extracted JavaScript modules must remain present after the DMs renderer split'); /* architecture-migration 2026-09-29: demand-loading loader files added */
/* 2026-11-28 surface sync: the 2026-09-30 loader failure-hardening (commit e35ef9e6)
   registers one window 'error' listener at feature-loader evaluation for the
   uncaught script-error ring buffer — the only listener added since the audited
   forward-message split. The count moves 102 → 103; the removal count stays 0. */
assert.strictEqual(count(sourceText, 'addEventListener'), 103, 'extracted modules must retain the audited listener registrations plus the loader error listener'); /* architecture-migration 2026-09-29: demand-loading loader files added */
assert.strictEqual(count(sourceText, 'removeEventListener'), 0, 'the audit must not silently introduce cleanup registrations in extracted modules');
assert.strictEqual(count(indexText, 'addEventListener'), 5, 'index.html must retain the audited listener registrations after the forward-message split');
assert.strictEqual(count(indexText, 'removeEventListener'), 0, 'index.html must retain zero cleanup registrations');
assert.strictEqual(count(serviceWorkerText, 'addEventListener'), 5, 'service worker must retain its five lifecycle/event registrations');
assert(listenerFiles.length > 0, 'extracted listener inventory must not be empty');

console.log('EVENT_LISTENER_BOUNDARY_HARNESS=PASS');
console.log(`SRC_MODULES=${sourceFiles.length}`);
console.log(`SRC_LISTENER_FILES=${listenerFiles.length}`);
console.log('SRC_ADD_EVENT_LISTENERS=103');
console.log('SRC_REMOVE_EVENT_LISTENERS=0');
console.log('INDEX_ADD_EVENT_LISTENERS=5');
console.log('INDEX_REMOVE_EVENT_LISTENERS=0');
console.log('SERVICE_WORKER_ADD_EVENT_LISTENERS=5');
console.log('CLEANUP_REFACTOR=NOT_SPECIFIED');
