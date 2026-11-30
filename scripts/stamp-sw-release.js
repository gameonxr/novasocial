#!/usr/bin/env node
'use strict';

/**
 * NovaSocial release-time cache-version stamping.
 *
 * This is NOT a build system and does NOT change Vercel configuration.
 * It performs one deterministic edit: RELEASE_ID in sw.js becomes a 14-digit
 * UTC timestamp (YYYYMMDDHHMMSS).
 *
 * Usage:
 *   node scripts/stamp-sw-release.js          # stamp sw.js and print the new id
 *   node scripts/stamp-sw-release.js --check  # verify the current sw.js is deployable
 *
 * The release process is:
 *   1. Run this script once for a runtime release.
 *   2. Run the service-worker contract harness (it accepts either the known
 *      placeholder or a stamped 14-digit id, and verifies --check in both states).
 *   3. Commit the stamped sw.js with the release.
 *   4. Deploy.
 *   5. Verify the deployed sw.js reports the same RELEASE_ID.
 *
 * --check exits non-zero if the placeholder is still present or the id format
 * is wrong, so a forgotten stamp cannot reach deployment through this path.
 */

const fs = require('fs');
const path = require('path');

const repo = path.resolve(__dirname, '..');
const file = path.join(repo, 'sw.js');
const PLACEHOLDER = '00000000000000';
const RELEASE_LINE = /const RELEASE_ID = '([^']*)';/;

let src;
try {
  src = fs.readFileSync(file, 'utf8');
} catch (error) {
  console.error('stamp-sw-release: cannot read ' + file + ' — ' + error.message);
  process.exit(1);
}

const match = src.match(RELEASE_LINE);
if (!match) {
  console.error("stamp-sw-release: RELEASE_ID line not found in sw.js (expected: const RELEASE_ID = '...';)");
  process.exit(1);
}

function fail(message) {
  console.error('stamp-sw-release: ' + message);
  process.exit(1);
}

if (process.argv.indexOf('--check') !== -1) {
  const id = match[1];
  if (id === PLACEHOLDER) {
    fail('RELEASE_ID is still the placeholder. Run "node scripts/stamp-sw-release.js" before deployment.');
  }
  if (!/^\d{14}$/.test(id)) {
    fail('RELEASE_ID must be a 14-digit UTC timestamp (YYYYMMDDHHMMSS); found ' + JSON.stringify(id) + '.');
  }
  console.log('stamp-sw-release: OK RELEASE_ID=' + id);
  process.exit(0);
}

const id = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
if (!/^\d{14}$/.test(id)) {
  fail('generated an invalid UTC timestamp: ' + JSON.stringify(id));
}

const next = src.replace(RELEASE_LINE, "const RELEASE_ID = '" + id + "';");
if (next === src) {
  fail('replacement did not change sw.js; refusing to continue.');
}

fs.writeFileSync(file, next);
console.log('stamp-sw-release: stamped RELEASE_ID=' + id + ' in sw.js');
console.log('stamp-sw-release: run "node scripts/stamp-sw-release.js --check" to verify.');
