'use strict';
const assert = require('node:assert/strict');
const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const test = require('node:test');

test('A host-selected run has one fixed report regardless of log output', t => {
  const cwd = fs.realpathSync(fs.mkdtempSync(join(tmpdir(), 'report-')));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const root = join(cwd, 'var/trial');
  const dir = join(root, 'run-' + 'e'.repeat(32));
  fs.mkdirSync(root, { recursive: true });
  fs.mkdirSync(join(cwd, 'trial/booking-review'), { recursive: true });
  fs.copyFileSync(join(__dirname, 'report.cjs'), join(cwd, 'trial/booking-review/report.cjs'));
  const launch = path => spawnSync(process.execPath, ['-e',
    "require('./trial/booking-review/report.cjs')('booking').write();console.log('unrelated log line')"
  ], { cwd, env: { BOOKING_REPORT_DIR: path } });
  assert.equal(launch(dir).status, 0);
  const file = join(dir, 'report.json');
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(data.schemaVersion, 1);
  assert.equal(data.runId, 'run-' + 'e'.repeat(32));
  assert.equal(launch(dir).status, 1);
  assert.equal(launch(join(cwd, data.runId)).status, 1);
  const link = join(root, 'alias');
  fs.symlinkSync(cwd, link);
  assert.equal(launch(join(link, data.runId)).status, 1);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), data);
});

for (const script of ['booking-review/acceptance.cjs', 'receipt-tests.cjs']) {
  for (const flag of ['clean', 'skip-worktree', 'assume-unchanged']) {
    test(script + ' · ' + flag, t => {
      const cwd = fs.realpathSync(fs.mkdtempSync(join(tmpdir(), 'checkout-')));
      t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
      const env = { PATH: process.env.PATH, HOME: cwd, GIT_CONFIG_NOSYSTEM: '1' };
      const git = (...args) => execFileSync('git', args, { cwd, env, encoding: 'utf8', stdio: 'pipe' }).trim();
      git('init', '-q', 'seed');
      fs.writeFileSync(join(cwd, 'seed/app.js'), 'original');
      git('-C', 'seed', 'add', 'app.js');
      git('-C', 'seed', '-c', 'user.name=Test', '-c', 'user.email=test@localhost', 'commit', '-qm', 'sample');
      git('clone', '-q', '--no-local', 'seed', 'copy');
      git('-C', 'copy', 'checkout', '-q', '--detach');
      const sha = git('-C', 'copy', 'rev-parse', 'HEAD');
      if (flag !== 'clean') {
        git('-C', 'copy', 'update-index', '--' + flag, 'app.js');
        fs.writeFileSync(join(cwd, 'copy/app.js'), 'changed');
        assert.equal(git('-C', 'copy', 'status', '--porcelain'), '');
      }

      // Stop after the real checkout check, before any browser or app can run.
      fs.mkdirSync(join(cwd, 'node_modules/playwright'), { recursive: true });
      fs.writeFileSync(join(cwd, 'node_modules/playwright/package.json'), '{"version":"0.0.0"}');
      fs.writeFileSync(join(cwd, 'node_modules/playwright/index.js'), 'exports.chromium={launch(){process.exit(77)}}');
      fs.mkdirSync(join(cwd, 'trial/booking-review'), { recursive: true });
      fs.copyFileSync(join(__dirname, '..', script), join(cwd, 'trial', script));
      fs.copyFileSync(join(__dirname, 'fixture-check.py'), join(cwd, 'trial/booking-review/fixture-check.py'));
      fs.copyFileSync(join(__dirname, 'report.cjs'), join(cwd, 'trial/booking-review/report.cjs'));
      fs.writeFileSync(join(cwd, 'plan.md'), 'Sample');
      const args = ['trial/' + script, 'copy', sha];
      if (script.endsWith('acceptance.cjs')) args.push('plan.md');
      const result = spawnSync(process.execPath, args, { cwd, env, encoding: 'utf8' });
      assert.equal(result.status, flag === 'clean' ? 77 : 1, result.stdout + result.stderr);
      if (flag !== 'clean') assert.match(result.stdout + result.stderr, /hidden changes/i);
    });
  }
}
