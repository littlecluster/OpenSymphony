import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const checker = fileURLToPath(new URL('check-plan.mjs', import.meta.url));

function check(t, expected, actual, { swapTickets = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'plan-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const rows = ['T-1', 'T-10', 'T-20'].map((id, i) => ({
    id: 'step-' + i, title: id + ' · Demo', lead: 'Open the list.', proof: 'Read one row.',
    work: { id, requires: i === 2 ? expected : [], stage: 'Trial', inputs: 'Use test data.',
      merge: 'Different risks.', keep: 'One screen.', risk: 'An empty list.' }
  }));
  const plan = 'Draft 1 · Demo\n' + rows.map(({ id, title, lead, work, proof }) => {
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
  const hash = createHash('sha256').update(plan).digest('hex');
  writeFileSync(join(dir, 'plan.md'), plan);
  writeFileSync(join(dir, 'review.html'), `<span id="revision">1</span>
const sourceSHA256 = '${hash}'
const sections = ${JSON.stringify(rows)}
const plan = 'plan.md'`);
  return spawnSync(process.execPath, [checker, 'plan.md', 'review.html'], { cwd: dir, encoding: 'utf8' });
}

test('accepts both prerequisites in full', t => {
  const result = check(t, ['T-1', 'T-10'], ['T-1', 'T-10']);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /3 tickets checked/);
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
