'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { basename, dirname, join, resolve, sep } = require('node:path');
const { createHash, randomBytes } = require('node:crypto');

// The host picks a fresh path before starting the process. Standalone runs
// get the same contract with a locally generated ID. Never reuse a directory.
module.exports = function createReport(suite, defaultRoot) {
  const supplied = process.env.BOOKING_REPORT_DIR;
  const out = supplied ?? join(defaultRoot, 'run-' + randomBytes(16).toString('hex'));
  const root = dirname(out);
  const runId = basename(out);
  assert(out === resolve(out) && out.startsWith(resolve(__dirname, '../../var/trial') + sep));
  assert(/^run-[0-9a-f]{32}$/.test(runId), 'Invalid report run ID');
  if (supplied === undefined) fs.mkdirSync(root, { recursive: true });
  assert.equal(fs.realpathSync(root), root, 'Unsafe evidence directory');
  fs.mkdirSync(out, { mode: 0o700 });
  const writerSHA256 = createHash('sha256').update(fs.readFileSync(__filename)).digest('hex');
  const report = { schemaVersion: 1, suite, runId, writerSHA256, started: new Date().toISOString() };
  function write() {
    fs.writeFileSync(join(out, 'report.json'), JSON.stringify(report, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  }
  return { out, report, write };
};
