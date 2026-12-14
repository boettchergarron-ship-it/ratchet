// Ship pass: part page toasts. toast(msg, opts) destructures its third argument, so a bare string such as 'error'
// yields kind 'info' and the error toast shows as a plain notice. Error toasts in part.js must pass { kind: 'error' }.
// Run: node test_part_page.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const part = readFileSync(new URL('../static/part.js', import.meta.url), 'utf8');

// the signature in kb.js: a bare string as the options argument gives the default kind
function toastKind(_msg, { kind = 'info' } = {}) { return kind; }
assert.equal(toastKind('x', 'error'), 'info', 'bare string options silently fall back to info');
assert.equal(toastKind('x', { kind: 'error' }), 'error', 'object options keep the error kind');

// no error toast in part.js may pass the kind as a bare string
assert.doesNotMatch(part, /toast\([^;]*?,\s*'error'\s*\)/, 'bare-string error toast remains in part.js');

// the four STEP/block/sample error sites carry the error kind
assert.match(part, /toast\(err\.message, \{ kind: 'error' \}\)/);
assert.match(part, /toast\('The block was not made\. Try again\.', \{ kind: 'error' \}\)/);
assert.match(part, /toast\('The sample bar did not load\. Try again\.', \{ kind: 'error' \}\)/);
assert.match(part, /toast\('That file is over 50 MB\. Export a smaller STEP file\.', \{ kind: 'error' \}\)/);

console.log('PASS test_part_page.mjs');
