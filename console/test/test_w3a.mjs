// Home chips: one function (chipOf) says which chip a row is under; each chip's count equals the rows its filter keeps,
// the chips add up to All, and the pipeline holds the same rows. Run: node test_w3a.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { rowPhase } from '../static/runstatus.js';

const app = readFileSync(new URL('../static/app.js', import.meta.url), 'utf8');
const a = app.indexOf('const isMine'), b = app.indexOf('const sortVal');
const g = app.indexOf('const atDone'), g2 = app.indexOf('const pipeHtml');
const load = (ai) => new Function('stall', 'rowPhase', `${app.slice(a, b)}; aiOn = ${ai}; ${app.slice(g, g2)}; return { chipOf, matchF, inGate, isW };`)((st, upd) => (st === 'running' && upd === 'old' ? { age: '9h' } : null), rowPhase);

const P = (part, o) => ({ part, title: part, gate: 'brief', state: 'running', open_questions: 0, updated: 'new', ...o });
const parts = [
  P('wait', { state: 'waiting', open_questions: 2, gate: 'setup' }),
  P('ans', { state: 'waiting', gate: 'setup' }),
  P('run', { state: 'running', solving: true }), P('queued', { state: 'queued', sf_pass: false }), P('starting', { state: 'running', solving: 'full', phase: 'starting' }),
  P('stall', { state: 'running', updated: 'old' }),
  P('new', { state: 'new' }),
  P('err', { state: 'failed', gate: 'solve' }), P('below', { state: 'done', gate: 'solve', sf_pass: false }),
  P('rerun', { state: 'done', gate: 'solve', needs_rerun: true }),
  P('unv', { state: 'done', gate: 'done', noSf: true }), P('done', { state: 'done', gate: 'done' }), P('early', { state: 'done', gate: 'mesh', agent: false }),
  P('idle', { state: 'idle', gate: 'mesh' }),
  P('arch', { state: 'done', gate: 'done', archived: true }),
  P('ex1', { sample: true, state: 'waiting', open_questions: 3, gate: 'setup' }), P('ex2', { sample: true, state: 'done', gate: 'done' }),
  P('exfail', { sample: true, state: 'failed' }),
];
for (const ai of [true, false]) {
  const { chipOf, matchF, inGate, isW } = load(ai);
  const keys = Object.keys(matchF).filter((k) => k !== 'all');
  for (const p of parts) assert.equal(keys.filter((k) => matchF[k](p)).length, 1, `${p.part} is under exactly one chip (ai ${ai})`);
  for (const k of keys) assert.equal(parts.filter(matchF[k]).length, parts.filter((p) => chipOf(p) === k).length, k);
  const shown = parts.filter(matchF.all);
  assert.equal(keys.filter((k) => k !== 'archived').reduce((n, k) => n + parts.filter(matchF[k]).length, 0), shown.length, 'chips add up to All');
  // an example is never Waiting, however many questions it holds: the row's Waiting pill and the Waiting chip use the same test
  assert.ok(!isW(parts.find((p) => p.part === 'ex1')));
  assert.equal(chipOf(parts.find((p) => p.part === 'ex1')), 'example');
  assert.equal(matchF.waiting(parts[0]), true);
  // the pipeline holds every one of the user's rows exactly once
  const mine = shown.filter((p) => !p.sample);
  const GATES = ['brief', 'setup', 'mesh', 'solve', 'done'];
  for (const p of mine) assert.equal(GATES.filter((gt) => inGate(p, gt)).length, 1, `${p.part} sits in one pipeline node`);
}
assert.equal(load(true).chipOf(parts.find((p) => p.part === 'queued')), 'queued', 'a queued job is Queued (R19n: told apart from Running), not Below SF');
assert.equal(load(true).chipOf(parts.find((p) => p.part === 'starting')), 'queued', 'a starting run is not Running either');
assert.match(app, /const badge = isW\(p\)\r?\n/, 'the Waiting pill uses the Waiting chip test');
console.log('w3a ok');
// an example row never reads "Waiting on you" (its state or its open questions), and the chip strip is one line from 1280 px
assert.match(app, /return !isMine\(p\) \? exampleWords\(p\)/);   // W4: an example's row is Example · finished or Example · brief only, in every state
const css = readFileSync(new URL('../static/home.css', import.meta.url), 'utf8');
assert.match(css, /@media \(min-width: 1280px\) \{\s*\.stats \{ flex-wrap: nowrap; \}/);
console.log('w3a css ok');
