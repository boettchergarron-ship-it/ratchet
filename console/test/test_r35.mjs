// Round-35 e2e findings, console side. Run: node test_r35.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as M from '../static/fea-model.js';

const part = readFileSync(new URL('./part.js', new URL('../static/', import.meta.url)), 'utf8');

// F2: "Accept, no optimisation" never runs Optimize; once an optimisation ran, accepting its result runs nothing more; a further pass still does
// by action id (mcp_server.py action_id): 'accept_optimise' = "Accept and optimise", 'decline_optimise' = "Accept, no optimisation", 'optimise' = "Optimise again, vf 0.3"
assert.equal(M.isOpt('accept_optimise'), true);
assert.equal(M.isOpt('decline_optimise'), false);
assert.equal(M.isOpt('other'), false);
assert.equal(M.isOpt('accept_optimise', true), false);
assert.equal(M.isOpt('optimise', true), true);
assert.equal(M.isOpt('accept_optimise', false), true, 'before any optimisation the old reading stays');
assert.equal(M.isOpt(undefined), false, 'a question with no action ids runs nothing');
assert.match(part, /const optDone = !!\(lastB\.size \|\| lastB\.topo\), opt = \(o\) => isOpt\(q\.action_ids\?\.\[q\.options\.indexOf\(o\)\], optDone\)/);
assert.match(part, /const toOpt = q\.step === 'report' && q\.options\.some\(opt\)/);
assert.match(part, /const asIs = q\.options\.some\(\(o\) => o !== 'change' && !opt\(o\)/);

// F3: from the end of the Undo hold until the POST answers, the card stays pending and does not count as open
// P5: the console no longer sends answers, so the undo-hold send path for questions is gone
assert.doesNotMatch(part, /if \(undone\) delete holds\[q\.id\]; else holds\[q\.id\] = \{ sending: true, stop: \(\) => \{\} \};/);
assert.match(part, /openQs = sorted\.filter\(\(q\) => !q\.answer && !holds\[q\.id\]\?\.sending\)/);
assert.match(part, /const held = q\.answer && holds\[q\.id\] && !holds\[q\.id\]\.sending && holds\[q\.id\]/);
assert.match(part, /!x\.answer && !holds\[x\.id\] && x\.blocking !== false/);
assert.doesNotMatch(part, /\} catch \(e\) \{\n\s+delete holds\[q\.id\];/, 'no question send in the console (P5)');

// F6: a finished step whose result failed has a cross, not the Passed check
assert.match(part, /if \(txt === 'Finished, result failed'\) \{ cls \+= ' resfail'; icon = '✕'; \}/);
const css = readFileSync(new URL('./style.css', new URL('../static/', import.meta.url)), 'utf8') + readFileSync(new URL('./mechanical.css', new URL('../static/', import.meta.url)), 'utf8');
assert.match(css, /\.gate\.passed\.resfail \.gi/);
console.log('test_r35.mjs: all pass');
