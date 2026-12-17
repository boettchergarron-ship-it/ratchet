// Home page: the status chips and the loop pipeline count the same parts (yours, not the examples). Run: node test_home_examples.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const rd = (f) => readFileSync(new URL(f, new URL('../static/', import.meta.url)), 'utf8');
const app = rd('./app.js'), html = rd('./index.html');

// chips count only isMine parts (every chip but All), so the pipeline must be built from the same list
assert.match(app, /const chipOf = \(p\) => p\.archived \? 'archived' : !isMine\(p\) \? 'example' : isW\(p\) \? 'waiting'/);
assert.match(app, /const mine = parts\.filter\(isMine\);\s*\n\s*const ph = pipeHtml\(mine\);/);
assert.ok(!/pipeHtml\(parts\)/.test(app), 'the pipeline is never built from the list that holds examples');
assert.match(app, /\$\('band'\)\.hidden = mine\.length === 0;/);
// and says so
assert.match(html, /id="h-pipe"[^>]*>Loop pipeline <span class="muted">· your parts, not the examples<\/span>/);
console.log('home examples ok');
