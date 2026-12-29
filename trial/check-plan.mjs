// Read the draft as data. Never execute scripts from a supplied review page.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const paths = process.argv.slice(2);
assert([0, 2].includes(paths.length), 'Usage: node trial/check-plan.mjs [PLAN.md REVIEW.html]');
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
const seen = new Set();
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
  seen.add(id);
}
assert(seen.size, 'Missing ticket breakdown.');
for (const section of sections) {
  if (section.group === 'Member journey' || section.owners) {
    assert(section.owners?.length && section.owners.every(id => seen.has(id)) &&
      source.get(section.id).includes('**Related work** · ' + section.owners.join(' and ') + '\n'),
      `Check ticket coverage for ${section.id}.`);
  }
}
console.log(`Draft ${revision} · ${ids.length} sections · ${seen.size} tickets checked offline.`);
