// Round-22 e2e findings, console side. Run: node test_r22.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { RUN_END } from '../static/status.js';

const rd = (f) => readFileSync(new URL(f, new URL('../static/', import.meta.url)), 'utf8');
const part = rd('./part.js'), css = rd('./part.css'), html = rd('./part.html'), app = rd('./app.js');

// F3: the feed line "Run failed ..." ends its run
assert.ok(RUN_END.test('Run failed (exit 2, stage export): re-imported files do not match; 3 runs refunded'));

// F5: the header fits by its CSS (title shrinks, KPI row clips); no script step classes measure and shed labels
assert.doesNotMatch(part, /fitHeader|'squeeze', 'tight'/);
assert.doesNotMatch(css, /header\.top\.(squeeze|tight|tighter|tightest|brief|packed|crammed)\b/);
assert.match(css, /body\.cad header\.top h1 \{ flex: 1 1 0; min-width: 96px; \}/);

// F7: the parts list waits up to 30 s on the first load and never stacks requests
assert.match(app, /AbortSignal\.timeout\(lastOk \? 10000 : 30000\)/);
assert.match(app, /if \(partsBusy\) \{ partsAgain = true; return; \}/);

// F9: every select on the part page has an accessible name of its own
const sel = [...html.matchAll(/<select\b[^>]*>/g)].map((m) => m[0]);
assert.ok(sel.length > 5);
for (const s of sel) assert.match(s, /aria-label="[^"]+"/, s);

// F10: a later step with its own open Question reads "Waiting on you"
assert.match(part, /openQs\.some\(\(q\) => q\.step === g && q\.blocking !== false\)\) \{ cls = 'current waiting'; txt = 'Waiting on you'; \}/);
console.log('test_r22 OK');
