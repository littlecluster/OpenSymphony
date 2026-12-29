'use strict';

// Independent browser regression tests for the disposable RB-02 app only.
const assert = require('node:assert/strict');
const { test, before, after } = require('node:test');
const { createHash } = require('node:crypto');
const { execFileSync, spawn } = require('node:child_process');
const { once } = require('node:events');
const { createInterface } = require('node:readline');
const fs = require('node:fs');
const { join, resolve } = require('node:path');
const { chromium } = require('playwright');

process.umask(0o077);
const trial = resolve(__dirname, '../var/trial/rb02');
const args = process.argv.slice(2);
assert([0, 2].includes(args.length), 'Usage: node trial/receipt-tests.cjs [detached-checkout full-commit]');
const builds = args.length ? [{ name: 'candidate', dir: resolve(args[0]), commit: args[1] }] :
  ['direct', 'symphony'].map(name => {
    const original = JSON.parse(fs.readFileSync(join(trial, name + '-results.json')));
    return { name, dir: join(trial, name + '-review/candidate'), commit: original.review.candidate.commit };
  });

const root = join(trial, 'receipts');
fs.mkdirSync(root, { recursive: true });
const out = fs.mkdtempSync(join(root, 'run-'));
const env = { PATH: process.env.PATH, LANG: 'en_US.UTF-8', HOME: out, GIT_CONFIG_NOSYSTEM: '1' };
const report = {
  started: new Date().toISOString(),
  expected: 'Do not confirm a damaged receipt. Offer a read-only check that retrieves the original booking.',
  testSHA256: createHash('sha256').update(fs.readFileSync(__filename)).digest('hex'),
  node: process.version, playwright: require('playwright/package.json').version, results: []
};
const run = (cwd, ...cmd) => execFileSync(cmd[0], cmd.slice(1), { cwd, env, encoding: 'utf8' }).trim();
function verifyCheckout({ dir, commit }) {
  const git = (...args) => run(dir, 'git', ...args);
  assert.match(commit, /^[0-9a-f]{40}$/);
  assert.equal(git('rev-parse', '--show-toplevel'), fs.realpathSync(dir));
  assert.equal(git('rev-parse', 'HEAD'), commit);
  assert.equal(git('rev-parse', '--abbrev-ref', 'HEAD'), 'HEAD', 'Use a detached review copy');
  assert.equal(git('status', '--porcelain', '--ignored', '--untracked-files=all'), '', 'Dirty review copy');
  // Only H is a normal tracked file. S and lowercase tags can hide edits from git status.
  assert(git('ls-files', '-v', '-z').split('\0').every(entry => !entry || entry.startsWith('H ')),
    'Possible hidden changes. Review a fresh checkout without skip-worktree or assume-unchanged.');
}

let browser;
before(async () => {
  builds.forEach(verifyCheckout);
  browser = await chromium.launch({ env, args: ['--disable-background-networking', '--no-proxy-server'] });
  report.chromium = browser.version();
});

const correct = { slot_id: 1, room: 'Oak Room', time: '09:00–09:30' };
const day = 'Tuesday 12 January 2027';
const button = 'Check my bookings';
const unsure = /unsure|uncertain|couldn.t confirm|can.t confirm|cannot confirm|could not confirm/i;

function stored(dir, db) {
  return JSON.parse(run(dir, 'python3', '-I', '-c', [
    'import json, sqlite3, sys, pathlib',
    'db = sqlite3.connect(pathlib.Path(sys.argv[1]).as_uri() + "?mode=ro", uri=True)',
    'print(json.dumps(db.execute("SELECT b.slot_id,b.member,b.reference,s.room,s.start,s.end FROM bookings b LEFT JOIN slots s ON s.id=b.slot_id").fetchall()))'
  ].join('\n'), db));
}

async function exercise(page, base, dir, db, result) {
  const { phase, fault } = result;
  const save = base + '/api/bookings', read = base + '/api/day';
  const check = page.getByRole('button', { name: button, exact: true });
  const errors = [];
  page.on('pageerror', () => errors.push('Uncaught page error'));
  await page.route('**/*', route => {
    const req = route.request();
    if (new URL(req.url()).origin === base && req.method() === 'GET') return route.continue();
    errors.push('Unexpected request');
    return route.abort();
  });
  page.on('request', req => {
    if (req.method() === 'POST') result.posts++;
    if (req.url() === read) result.reads++;
  });
  await page.goto(base);
  await page.getByRole('button', { name: /^(Book|Choose) Oak Room 09:00–09:30$/ }).click();
  const review = await page.locator('body').innerText();
  for (const value of [correct.room, correct.time, day]) assert(review.includes(value), value);
  assert.deepEqual(stored(dir, db), []);

  // Corrupt only the browser's copy. A lost reply must still have committed on the server.
  async function intercept(route) {
    try {
      const req = route.request();
      const writing = req.url() === save;
      assert.equal(req.method(), writing ? 'POST' : 'GET');
      if (writing) assert.deepEqual(req.postDataJSON(), { slot_id: 1 });
      const response = await route.fetch({ maxRedirects: 0, timeout: 5000 });
      assert.equal(response.status(), writing ? 201 : 200);
      const json = await response.json();
      if (writing) {
        assert.match(json.reference, /^\S+$/);
        result.original = { ...correct, reference: json.reference };
        assert.deepEqual(json, result.original);
        result.stored = stored(dir, db);
        assert.deepEqual(result.stored, [[1, 'alex', json.reference, 'Oak Room', '09:00', '09:30']]);
        if (phase === 'recovery') return route.abort('failed');
      } else {
        assert.equal(json.date, day);
        assert.deepEqual(json.bookings, [result.original]);
      }
      const receipt = writing ? json : json.bookings[0];
      if (fault === 'missing-reference') delete receipt.reference;
      else receipt.time = '09:00–09:45';
      result.injected = receipt;
      await route.fulfill({ response, json });
    } catch (error) {
      errors.push(error.message);
      await route.abort().catch(() => {});
    }
  }

  await page.route(save, intercept, { times: 1 });
  const confirm = page.getByRole('button', { name: 'Confirm booking', exact: true });
  if (phase === 'recovery') {
    await Promise.all([page.waitForEvent('requestfailed', req => req.url() === save), confirm.click()]);
    assert.deepEqual(errors, []);
    await check.waitFor();
    assert.match(await page.locator('body').innerText(), unsure);
    assert.equal(result.reads, 1, 'Unexpected automatic lookup');
    await page.route(read, intercept, { times: 1 });
  }

  const writing = phase === 'save';
  const [delivery] = await Promise.all([
    page.waitForResponse(writing ? save : read), (writing ? confirm : check).click()
  ]);
  assert.deepEqual(errors, []);
  const delivered = await delivery.json();
  assert(result.injected, 'No damaged reply');
  assert.deepEqual(writing ? delivered : delivered.bookings[0], result.injected);
  await page.locator('#refresh:not([aria-disabled="true"])').waitFor();
  result.screen = (await page.locator('body').innerText()).replace(/\s+/g, ' ');
  result.screenshot = [result.build, phase, fault].join('-') + '.png';
  await page.screenshot({ path: join(out, result.screenshot), fullPage: true });
  assert.equal(result.posts, 1);
  assert.equal(result.reads, writing ? 1 : 2);
  assert.deepEqual(stored(dir, db), result.stored);
  assert.doesNotMatch(result.screen, /booking confirmed|09:45|reference undefined/i,
    'The app showed a damaged receipt instead of asking the member to check again. ' + result.screen);
  assert.equal(await page.locator('#bookings li:visible').count(), 0);
  assert.match(result.screen, unsure);
  assert(await check.isVisible() && await check.isEnabled(), 'No way to check again');

  // A page that always says "unsure" must not pass. Read the unmodified receipt once.
  const [fresh] = await Promise.all([page.waitForResponse(read), check.click()]);
  assert.equal(fresh.status(), 200);
  assert.deepEqual((await fresh.json()).bookings, [result.original]);
  const receipt = page.locator('#bookings li:visible');
  await receipt.waitFor();
  const text = await receipt.innerText();
  for (const value of [correct.room, correct.time, day, result.original.reference]) assert(text.includes(value), value);
  assert.equal(result.posts, 1, 'Checking the receipt resubmitted the booking');
  assert.equal(result.reads, writing ? 2 : 3);
  assert.deepEqual(stored(dir, db), result.stored);
  assert.deepEqual(errors, []);
  result.recovered = true;
}

for (const build of builds) {
  for (const phase of ['save', 'recovery']) {
    for (const fault of ['missing-reference', 'wrong-time']) {
      test([build.name, phase, fault].join(' / '), async () => {
        const result = { build: build.name, commit: build.commit, phase, fault, posts: 0, reads: 0, passed: false };
        report.results.push(result);
        const tmp = fs.mkdtempSync(join(out, '.fixture-'));
        const data = join(tmp, 'day'), db = join(data, 'rooms.db');
        let server, context;
        try {
          run(build.dir, 'python3', '-IB', 'fixtures.py', data);
          server = spawn('python3', ['-IB', 'rooms.py', db, '--port', '0'], {
            cwd: build.dir, env, stdio: ['ignore', 'pipe', 'ignore']
          });
          const lines = createInterface({ input: server.stdout });
          const [url] = await Promise.race([
            once(lines, 'line', { signal: AbortSignal.timeout(5000) }),
            once(server, 'exit').then(() => { throw Error('Preview exited before startup'); })
          ]);
          assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/?$/);
          context = await browser.newContext({ storageState: join(data, 'alex.json'), serviceWorkers: 'block' });
          context.setDefaultTimeout(5000);
          await exercise(await context.newPage(), new URL(url).origin, build.dir, db, result);
        } catch (error) {
          result.error = error.message.slice(0, 500);
          throw error;
        } finally {
          try {
            if (context) await context.close();
          } finally {
            if (server && server.exitCode === null && !server.signalCode) {
              const stopped = once(server, 'exit');
              server.kill();
              await stopped;
            }
            fs.rmSync(tmp, { recursive: true });
          }
        }
        result.passed = true;
      });
    }
  }
}

after(async () => {
  await browser?.close();
  builds.forEach(verifyCheckout);
  report.finished = new Date().toISOString();
  const passed = report.results.filter(r => r.passed).length;
  const ran = report.results.length, expected = 4 * builds.length;
  report.counts = { expected, ran, passed, failed: ran - passed, skipped: expected - ran };
  report.cleanCheckouts = true;
  fs.writeFileSync(join(out, 'report.json'), JSON.stringify(report, null, 2) + '\n');
  console.log('Private receipt evidence:', out);
  assert.equal(report.counts.ran, report.counts.expected, 'Missing receipt test');
});
