// Local single-user app: no sign-in, account, quota or invite UI; Notes tab kept as the user's own notes; per-client MCP setup
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
const here = (f) => readFileSync(new URL('../static/' + f, import.meta.url), 'utf8');
assert.ok(!existsSync(new URL('../static/login.html', import.meta.url)));
assert.ok(!existsSync(new URL('../static/invite.html', import.meta.url)));
const idx = here('index.html'), part = here('part.html');
for (const s of ['claude mcp add --transport http ratchet http://127.0.0.1:8081/mcp', 'http://127.0.0.1:8081/mcp']) assert.ok(idx.includes(s), s);
assert.ok(!idx.includes('&lt;path to app&gt;') && !idx.includes('ai-url'), 'no placeholder path and no Server URL row');
for (const [n, t] of [['index.html', idx], ['part.html', part], ['part.js', here('part.js')], ['app.js', here('app.js')], ['fea.js', here('fea.js')], ['kb.js', here('kb.js')]]) {
  assert.ok(!/access code|login link|Sign in|id="who"|runs left|runs? refunded|1 run\b/i.test(t), n);
}
for (const id of ['t-l-notes', 'p-l-notes', 'nlist', 'noteform', 'nnew']) assert.ok(part.includes(`id="${id}"`), id);
assert.ok(!part.includes('id="qnotes"'));
assert.ok(part.includes('id="toponote"'));   // topology constraint form kept
console.log('ok test_local_app');
