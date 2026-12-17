// R19n: the home page counts a part's run phase with runstatus.js runPhase (rowPhase), so Starting, Queued and Running never share a chip. Run: node test_r19n.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { rowPhase, runPhase } from '../static/runstatus.js';

assert.equal(rowPhase({ state: 'running', phase: 'starting', solving: 'full' }), 'starting');
assert.equal(rowPhase({ state: 'queued', phase: 'queued' }), 'queued');
assert.equal(rowPhase({ state: 'queued' }), 'queued');
assert.equal(rowPhase({ state: 'running', phase: 'running' }), 'running');
assert.equal(rowPhase({ state: 'running' }), 'running');
assert.equal(rowPhase({ state: 'done' }), null);
assert.equal(rowPhase({ state: 'running', phase: 'starting' }), runPhase({ state: 'running' }, { queue_state: 'starting' }));
// every run kind answers through the same status field: an AI job (single, topology, frame) reads queue_state from the server
for (const q of ['starting', 'queued', 'started']) assert.equal(runPhase({ state: 'running' }, { queue_state: q }), q === 'started' ? 'running' : q);

const app = fs.readFileSync(new URL('../static/app.js', import.meta.url), 'utf8');
// the chips, the filter, the row words and the ticking badge all read rowPhase; no count tests p.state === 'queued' alone
assert.match(app, /const isEngineWait = \(p\) => \['starting', 'queued'\]\.includes\(rowPhase\(p\)\)/);
assert.match(app, /isW\(p\) \? 'waiting' : isEngineWait\(p\) \? 'queued' : isStalled\(p\)/);
assert.match(app, /for \(const k of \['waiting', 'queued', 'running'/);
assert.match(app, /rowPhase\(p\) === 'starting' \? 'Starting'/);
assert.match(app, /b\.textContent = start \? 'Starting'/);
const html = fs.readFileSync(new URL('../static/index.html', import.meta.url), 'utf8');
assert.match(html, /data-f="queued" id="f-queued"/);
// the chip order puts Queued ahead of Running: a queued part is in no Running count
const chipOf = app.match(/const chipOf = [\s\S]*?'idle';/)[0];
assert.ok(chipOf.indexOf("'queued'") < chipOf.indexOf("'running'"));
console.log('test_r19n ok');
// the home pipeline's running highlight (stage bar and stage node) reads rowPhase, so a Starting or Queued part never lights it
{
  const app2 = fs.readFileSync(new URL('../static/app.js', import.meta.url), 'utf8');
  assert.match(app2, /rowPhase\(p\) === 'running' \? ' is-run' : ''/);
  assert.match(app2, /isMine\(p\) && rowPhase\(p\) === 'running'\)/);
  assert.doesNotMatch(app2, /p\.state === 'running' \? ' is-run'/);
  assert.doesNotMatch(app2, /isMine\(p\) && p\.state === 'running'\);/);
}
console.log('test_r19n pipeline ok');
