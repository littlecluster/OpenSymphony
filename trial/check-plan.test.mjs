import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const checker = fileURLToPath(new URL('check-plan.mjs', import.meta.url));

function check(t, expected, actual, { swapTickets = false, args = [], tests, shown = tests, owners } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'plan-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const rows = ['T-1', 'T-10', 'T-20'].map((id, i) => ({
    id: 'step-' + i, title: id + ' · Demo', lead: 'Open the list.', proof: 'Read one row.',
    work: { id, requires: i === 2 ? expected : [], stage: 'Trial', inputs: 'Use test data.',
      merge: 'Different risks.', keep: 'One screen.', risk: 'An empty list.' }
  }));
  let plan = 'Draft 1 · Demo\n' + rows.map(({ id, title, lead, work, proof }) => {
    const needs = work.requires.length ? 'Requires ' + work.requires.join(', ') : 'Starting point';
    return `## ${title}\n\n<!-- section: ${id} -->\n\n${lead}
**Trial · ${needs}.** ${work.inputs}
**Why keep it separate?** ${work.merge}
**Why keep these parts together?** ${work.keep}
**What could go wrong?** ${work.risk}
**How to prove it.** ${proof}
Starting point for the test is a blank list.\n`;
  }).join('\n');
  if (actual === null) delete rows[2].work;
  else rows[2].work.requires = actual;
  if (swapTickets) {
    const [first, second] = rows;
    [first.title, second.title] = [second.title, first.title];
    [first.work.id, second.work.id] = [second.work.id, first.work.id];
  }
  if (owners) {
    plan += '\n## Journey\n\n<!-- section: journey -->\n\n**Related work** · ' + owners.join(' and ') + '\n';
    rows.push({ id: 'journey', title: 'Journey', owners });
  }
  if (tests) {
    plan += '\n## Test the journey\n\n<!-- section: test-plan -->\n\n' + tests.map(line => '- ' + line + '\n').join('');
    rows.push({ id: 'test-plan', title: 'Test the journey', points: shown });
  }
  const hash = createHash('sha256').update(plan).digest('hex');
  writeFileSync(join(dir, 'plan.md'), plan);
  writeFileSync(join(dir, 'review.html'), `<span id="revision">1</span>
const sourceSHA256 = '${hash}'
const sections = ${JSON.stringify(rows)}
const plan = 'plan.md'`);
  return spawnSync(process.execPath, [checker, ...args, 'plan.md', 'review.html'],
    { cwd: dir, encoding: 'utf8' });
}

const checks = [
  'Promise · P1 · T-1 · Ask for available rooms → Only free rooms are listed.',
  'Unit · P1 · U1 · Give the filter a reserved room → The room is absent.',
  'Integration · P1 · I1 · Ask the server for rooms → Saved bookings are excluded.',
  'Promise · P2 · T-10 · Select a room → The chosen room appears in the form.',
  'Unit · P2 · N/A · The form displays the selected name without applying a rule.',
  'Integration · P2 · I2 · Choose Oak → The form receives Oak.',
  'Promise · P3 · T-20 · Confirm → One booking is saved.',
  'Unit · P3 · U3 · Confirm without a room → Validation fails.',
  'Integration · P3 · I3 · Send a valid booking → The database holds one row.',
  'Combined journey · P1, P2, P3 · E1 · Independent reviewer · Find and book Oak → The receipt survives refresh.',
  'Failure and recovery · P3 · E2 · Independent reviewer · Lose the reply and retry → One booking remains.',
];

test('new walkthrough connects each promise to a ticket and the combined review', t => {
  const result = check(t, [], [], { tests: checks });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /3 promises.*7 checks/);
});

test('exports every ticket with its complete prerequisite list, including roots', t => {
  const deps = ['T-1', 'T-10'];
  const result = check(t, deps, deps, { args: ['--json'], tests: checks });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout).requires, { 'T-1': [], 'T-10': [], 'T-20': deps });
});

test('rejects duplicate owners even when both documents agree', t => {
  const result = check(t, [], [], { args: ['--json'], tests: checks, owners: ['T-1', 'T-1'] });
  assert.equal(result.status, 1, result.stdout);
  assert.match(result.stderr, /ticket coverage/);
  assert.equal(result.stdout, '');
});

const displayOnly = checks.map(line => line.startsWith('Integration · P2')
  ? 'Integration · P2 · N/A · The label is static and crosses no component boundary.' : line);

test('exports a focused check for a ticket without rules or integration', t => {
  const result = check(t, [], [], { args: ['--json'], tests: [
    ...displayOnly, 'Acceptance · P2 · A2 · Open the form → The selected name is readable.',
  ] });
  assert.equal(result.status, 0, result.stderr);
  const plan = JSON.parse(result.stdout);
  assert.equal(plan.schema, 'journey-tests.v1');
  assert.equal(plan.revision, '1');
  assert.match(plan.sourceSHA256, /^[a-f0-9]{64}$/);
  assert.deepEqual(plan.promises[1], { id: 'P2', ticket: 'T-10', action: 'Select a room',
    expected: 'The chosen room appears in the form.' });
  assert.deepEqual(plan.checks.at(-1), { id: 'A2', level: 'acceptance', promises: ['P2'], owner: 'T-10',
    action: 'Open the form', expected: 'The selected name is readable.' });
  assert.deepEqual(plan.checks.filter(row => row.owner === 'Independent reviewer').map(row => row.level),
    ['journey', 'recovery']);
  assert.deepEqual(plan.omissions.map(row => row.level), ['unit', 'integration']);
  assert.equal(plan.omissions[0].promise, 'P2');
});

for (const [why, tests, reason] of [
  ['missing test plan', undefined, /test-plan/],
  ['unowned ticket', checks.map(line => line.replace('T-10', 'T-1')), /T-10/],
  ['unknown ticket', checks.map(line => line.replace('T-10', 'T-12')), /T-12/],
  ['promise claimed twice', [...checks, 'Promise · p1 · T-20 · Select Elm → Elm appears.'], /duplicate promise ID/],
  ['repeated promise reference', checks.map(line => line.replace('P1, P2', 'P1, P1, P2')), /Duplicate promise in/],
  ['duplicate check ID', checks.map(line => line.replace('I2', 'U1')), /U1/],
  ['check ID reused from ticket', checks.map(line => line.replace('I2', 't-10')), /t-10/],
  ['promise ID reused by a check', checks.map(line => line.replace('I2', 'p2')), /p2/],
  ['missing rule decision', checks.filter(line => !line.startsWith('Unit · P2')), /P2.*Unit/],
  ['missing integration', checks.filter(line => !line.startsWith('Integration · P1')), /P1.*Integration/],
  ['no reason', checks.map(line => line.replace(/N\/A · .*/, 'N/A · TBD')), /reason/],
  ['two reasons but no check', displayOnly.map(line => line.replace('P1, P2, P3', 'P1, P3')), /P2.*at least one/],
  ['no ticket-level check', displayOnly, /T-10.*ticket-level/],
  ['conflicting exemption', [...checks, 'Unit · P1 · N/A · No rule.'], /Conflicting Unit/],
  ['unknown promise', checks.map(line => line.replace('P1, P2', 'P10, P2')), /P10/],
  ['missing expected result', checks.map(line => line.replace(/Confirm → .*/, 'Confirm')), /expected result/],
  ['builder self-review', checks.map(line => line.replace('Independent reviewer', 'Builder')), /Independent reviewer/],
  ['no end-to-end check', checks.filter(line => !line.startsWith('Combined journey')), /Combined journey/],
  ['no failure and recovery', checks.slice(0, -1), /Failure and recovery/],
]) {
  test('holds a new plan with ' + why, t => {
    const result = check(t, [], [], { tests });
    assert.equal(result.status, 1, result.stdout);
    assert.match(result.stderr, reason);
  });
}

test('the legacy command still checks a supplied test plan against its HTML', t => {
  const result = check(t, [], [], { args: ['--legacy'], tests: checks, shown: checks.slice(1) });
  assert.equal(result.status, 1, result.stdout);
  assert.match(result.stderr, /test plan differs/i);
});

test('read-only legacy check accepts both prerequisites in full', t => {
  const result = check(t, ['T-1', 'T-10'], ['T-1', 'T-10'], { args: ['--legacy'] });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /3 tickets checked/);
  assert.match(result.stdout, /Historical check only/);
});

test('cannot export an incomplete plan or combine JSON with the legacy exception', t => {
  for (const args of [['--json'], ['--legacy', '--json'], ['--json', '--legacy']]) {
    const result = check(t, [], [], { args });
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
  }
});

test('rejects ticket titles and IDs swapped between independent sections', t => {
  const result = check(t, ['T-1', 'T-10'], ['T-1', 'T-10'], { swapTickets: true });
  assert.equal(result.status, 1, result.stdout);
  assert.match(result.stderr, /mismatched or duplicate ticket ID/);
});

for (const [reason, expected, actual] of [
  ['dropped prerequisite', ['T-1', 'T-10'], ['T-1']],
  ['prefix in place of a ticket', ['T-10'], ['T-1']],
  ['starting point mentioned outside the field', ['T-1'], []],
  ['missing work for the last ticket', ['T-1'], null],
]) {
  test('rejects ' + reason, t => {
    const result = check(t, expected, actual);
    assert.equal(result.status, 1, result.stdout);
    assert.match(result.stderr, actual ? /prerequisites/ : /missing work/i);
  });
}
