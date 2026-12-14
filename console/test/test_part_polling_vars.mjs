// Regression: the pivot UI rewrite dropped `let timer, running, pending` from part.js, so tick() threw
// "ReferenceError: running is not defined" and the part page stayed on "Loading…" forever.
// Every polling variable tick() reads must have a declaration. Run: node test_part_polling_vars.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const part = readFileSync(new URL('../static/part.js', import.meta.url), 'utf8');
for (const name of ['timer', 'running', 'pending', 'gone', 'lastSt', 'isArchived', 'aiLinked']) {
  const decl = new RegExp(`^(?:let|var|const)\\s+[^;\\n]*\\b${name}\\b`, 'm');
  assert.match(part, decl, `part.js uses ${name} but never declares it at top level`);
}
console.log('PASS test_part_polling_vars.mjs');
