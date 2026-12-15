// Ship pass: Help search. The "No help matches" line must not count itself as a shown section, or a query that
// matches its own text (e.g. "help") hides the empty message and leaves a blank dialog. Run: node test_kb_help.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const kb = readFileSync(new URL('../static/kb.js', import.meta.url), 'utf8');
assert.match(kb, /for \(const s of d\.querySelectorAll\('\.lh-start, \.lh-sec'\)\)/);
assert.match(kb, /d\.querySelector\('#lh-empty'\)\.hidden = !q \|\| shown;/);

console.log('PASS test_kb_help.mjs');
