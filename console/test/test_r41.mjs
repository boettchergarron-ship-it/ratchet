// Round-41 e2e findings, console side. Run: node test_r41.mjs
// F4/F6/F7: a queued run's text names how long the run holding the queue has run and the run time limit (server queue_info)
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as M from '../static/fea-model.js';

const q = { head_min: 30, limit_min: 60 };
const t = M.queuedText(65, q);
assert.match(t, /^Queued behind another part's run for 1 min 5 s: this solve starts when that run ends\. The run ahead has held the queue for 30 min; a run is stopped at its 60 min time limit\. Results appear/);
assert.match(M.queueAhead({ limit_min: 60 }), /^ A run is stopped at its 60 min time limit\.$/, 'limit only when no run start is known');
assert.equal(M.queueAhead(undefined), '', 'no queue data: no extra words');
assert.equal(M.queuedText(101), "Queued behind another part's run for 1 min 41 s: this solve starts when that run ends. Results appear here when it finishes.");


// every console script parses (a syntax error in one killed every part page: part.js, fea.js)
for (const f of readdirSync(new URL('.', new URL('../static/', import.meta.url))).filter((n) => n.endsWith('.js'))) execFileSync(process.execPath, ['--check', fileURLToPath(new URL(f, new URL('../static/', import.meta.url)))]);
console.log('test_r41.mjs: all passed');
