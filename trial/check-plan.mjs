// Read the draft as data. Never execute scripts from a supplied review page.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const paths = process.argv.slice(2);
const legacy = paths[0] === '--legacy';
const json = paths[0] === '--json';
if (legacy || json) paths.shift();
assert((paths.length === 2 || (legacy && !paths.length)) && paths.every(p => !p.startsWith('--')),
  'Usage: node trial/check-plan.mjs [--json] PLAN.md REVIEW.html or --legacy [PLAN.md REVIEW.html]');
const [plan, page] = (paths.length ? paths : [
  new URL('room-booking-plan.md', import.meta.url),
  new URL('room-booking-review.html', import.meta.url),
]).map(file => readFileSync(file, 'utf8'));

const hash = createHash('sha256').update(plan).digest('hex');
assert(page.includes(`const sourceSHA256 = '${hash}'`), 'Source changed. Rebuild the review.');
const revision = plan.match(/^Draft (\d+) ·/m)?.[1];
assert(revision && page.includes(`id="revision">${revision}</span>`), 'Draft numbers differ.');
const data = page.match(/^const sections = (\[[\s\S]*?\])\nconst plan =/m);
assert(data, 'Missing review sections.');
const sections = JSON.parse(data[1]);
const parts = [...plan.matchAll(/<!-- section: ([\w-]+) -->\n([\s\S]*?)(?=<!-- section: |$)/g)];
const ids = sections.map(s => s.id);
assert.equal(new Set(ids).size, ids.length, 'Duplicate section ID.');
assert.deepEqual(ids, parts.map(m => m[1]), 'Section IDs differ.');
const source = new Map(parts.map(([, id, text]) => [id, text]));
const headings = new Map([...plan.matchAll(/^## ([^\n]+)\n+<!-- section: ([\w-]+) -->$/gm)]
  .map(([, title, section]) => [section, title]));

// Show prerequisites before their dependants so a cycle or a missing ID fails here.
const seen = new Map();
for (const { id: section, title, work, lead, proof } of sections) {
  // Read the complete prerequisite field, never an ID prefix or a mention in the prose.
  const fields = [...source.get(section).matchAll(/^\*\*[^*\n]+ · (Starting point|Requires [^*\n]+)\.\*\*/gm)];
  if (!work) {
    assert(!fields.length && !/^\S+-\d+ · /.test(title), `Missing work for ${section}.`);
    continue;
  }
  const { id, requires, inputs, merge, keep, risk } = work;
  assert(id && !seen.has(id) && title.startsWith(id + ' · ') && headings.get(section) === title,
    `Missing, mismatched or duplicate ticket ID: ${id}`);
  assert(Array.isArray(requires) && new Set(requires).size === requires.length && requires.every(ref => seen.has(ref)),
    `${id} needs an earlier ticket for each prerequisite.`);
  const prerequisites = requires.length ? 'Requires ' + requires.join(', ') : 'Starting point';
  assert(fields.length === 1 && fields[0][1] === prerequisites,
    `${id} needs matching prerequisites in the plan and walkthrough.`);
  for (const [field, answer] of Object.entries({ lead, inputs, proof, merge, keep, risk })) {
    assert(typeof answer === 'string' && answer.trim() && source.get(section).includes(answer),
      `${id} needs a matching ${field} answer in the plan and walkthrough.`);
  }
  seen.set(id, requires);
}
assert(seen.size, 'Missing ticket breakdown.');
for (const section of sections) {
  if (section.group === 'Member journey' || section.owners) {
    assert(Array.isArray(section.owners) && section.owners.length && new Set(section.owners).size === section.owners.length &&
      section.owners.every(id => seen.has(id)) &&
      source.get(section.id).includes('**Related work** · ' + section.owners.join(' and ') + '\n'),
      `Check ticket coverage for ${section.id}.`);
  }
}
// New reviews show the same ordinary bullets in Markdown and in the walkthrough.
// Check the planned coverage only. No product command is read or executed here.
const tests = sections.find(s => s.id === 'test-plan');
const manifest = { schema: 'journey-tests.v1', sourceSHA256: hash, revision, requires: Object.fromEntries(seen),
  promises: [], checks: [], omissions: [] };
if (!legacy || tests) {
  assert(tests, 'A new journey needs a test-plan section. See trial/portable/README.md.');
  const bullets = [...source.get(tests.id).matchAll(/^- (.+)$/gm)].map(m => m[1]);
  assert.deepEqual(tests.points, bullets, 'The test plan differs between Markdown and the walkthrough.');
  const rows = bullets.map(line => line.split(' · ').map(field => field.trim()));
  const promises = new Map(), combined = new Set(), covered = new Set(), idsUsed = new Set();
  const levels = ['Unit', 'Integration'];
  const journeys = ['Combined journey', 'Failure and recovery'];
  const meaningful = text => text && !/^(?:n\/?a|tbd|todo|none|[-?]+)\.?$/i.test(text);
  function reserve(id, kind) {
    assert(typeof id === 'string' && /^[A-Za-z][\w-]*$/.test(id) && meaningful(id) && !idsUsed.has(id.toLowerCase()),
      `Invalid or duplicate ${kind} ID ${id}.`);
    idsUsed.add(id.toLowerCase());
  }
  for (const id of seen.keys()) reserve(id, 'ticket');
  function outcome(id, text) {
    const parts = text?.split('→').map(part => part.trim());
    assert(parts?.length === 2 && parts.every(meaningful), `${id} needs an action → expected result.`);
    return { action: parts[0], expected: parts[1] };
  }
  for (const [kind, id, owner, text, ...extra] of rows) {
    if (kind !== 'Promise') continue;
    reserve(id, 'promise');
    assert(!extra.length, `Unexpected fields for ${id}.`);
    assert(seen.has(owner), `${id} needs an existing ticket owner. Check ${owner}.`);
    manifest.promises.push({ id, ticket: owner, ...outcome(id, text) });
    promises.set(id, { owner, decisions: new Map() });
  }
  for (const id of seen.keys()) assert(manifest.promises.some(p => p.ticket === id), `${id} needs a promise.`);
  for (const [kind, refs, id, field, result, ...extra] of rows) {
    if (kind === 'Promise') continue;
    const whole = journeys.includes(kind);
    assert((whole || levels.includes(kind) || kind === 'Acceptance') && refs && !extra.length,
      `Unknown or incomplete test row for ${kind}.`);
    const targets = refs.split(',').map(ref => ref.trim());
    assert(new Set(targets).size === targets.length, `Duplicate promise in ${refs}.`);
    for (const ref of targets) assert(promises.has(ref), `Unknown promise ${ref}.`);
    let level = kind.toLowerCase();
    if (whole) {
      assert(field === 'Independent reviewer', `${kind} needs an Independent reviewer.`);
      level = kind === 'Combined journey' ? 'journey' : 'recovery';
      combined.add(kind);
    } else {
      assert(targets.length === 1 && result === undefined, `${kind} needs one promise and one result.`);
      const { decisions } = promises.get(refs);
      const omit = id === 'N/A';
      assert(!decisions.has(kind) || (!omit && decisions.get(kind)), `Conflicting ${kind} decisions for ${refs}.`);
      decisions.set(kind, !omit);
      if (omit) {
        assert(levels.includes(kind) && meaningful(field), `${refs} needs a reason to omit ${kind}.`);
        manifest.omissions.push({ level, promise: refs, reason: field });
        continue;
      }
    }
    reserve(id, 'check');
    manifest.checks.push({ id, level, promises: targets, owner: whole ? field : promises.get(refs).owner,
      ...outcome(id, whole ? result : field) });
    for (const ref of targets) covered.add(ref);
  }
  for (const kind of journeys) assert(combined.has(kind), `Add a ${kind} check on the combined product.`);
  for (const [ref, { decisions }] of promises) {
    for (const kind of levels) assert(decisions.has(kind), `${ref} needs a ${kind} check or reason.`);
    assert(covered.has(ref), `${ref} needs at least one check, even if only on the combined product.`);
  }
  for (const id of seen.keys()) assert(manifest.checks.some(c => c.owner === id), `${id} needs a ticket-level check.`);
}
const coverage = legacy ? 'Historical check only. No test plan exported.'
  : `${manifest.promises.length} promises · ${manifest.checks.length} checks planned. No tests were run.`;
console.log(json ? JSON.stringify(manifest)
  : `Draft ${revision} · ${ids.length} sections · ${seen.size} tickets checked offline. ${coverage}`);
