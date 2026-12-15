// Get it made card: pure render of the part JSON `make` field
import assert from 'node:assert/strict';
import { makeCardHTML, fileHref, safeUrl } from '../static/make.js';

const make = {
  process: 'CNC machining from a STEP file', formats: ['STEP', 'PDF'],
  files: ['export/bracket.step', 'drawing v2.pdf'],
  vendors: [{ id: 'v1', name: 'Shop One', does: 'Quotes in one day', url: 'https://shop.example/quote?a=1&b=2' },
            { id: 'v2', name: 'Bad', does: 'x', url: 'javascript:alert(1)' }],
  disclosure: 'Ratchet may earn a referral fee.',
};
const h = makeCardHTML('p1', make);
assert.match(h, /Get it made/);
assert.match(h, /CNC machining from a STEP file/);
assert.match(h, /STEP, PDF/);
// files: served at /parts/<id>/files/<path>, segments encoded
assert.equal(fileHref('p 1', 'a b/c.step'), '/parts/p%201/files/a%20b/c.step');
assert.match(h, /href="\/parts\/p1\/files\/export\/bracket\.step"/);
assert.match(h, /href="\/parts\/p1\/files\/drawing%20v2\.pdf"/);
// one button per valid vendor: new tab, sponsored
assert.equal((h.match(/class="btn make-vendor"/g) || []).length, 1);
assert.match(h, /target="_blank" rel="sponsored noopener"/);
assert.match(h, /href="https:\/\/shop\.example\/quote\?a=1&amp;b=2"/);
assert.ok(!h.includes('javascript:'));
// disclosure sits right after the buttons
assert.ok(h.indexOf('make-disclosure') > h.lastIndexOf('make-vendor'));
assert.match(h, /<\/div><p class="make-disclosure hint" role="note">Ratchet may earn a referral fee\.<\/p>$/);
// empty or missing make renders nothing
for (const m of [null, undefined, {}, { files: [], vendors: [] }, { vendors: [{ url: 'ftp://x' }] }]) assert.equal(makeCardHTML('p1', m), '');
// text is escaped
assert.ok(!makeCardHTML('p1', { process: '<b>x</b>' }).includes('<b>x'));
assert.equal(safeUrl('http://a'), 'http://a'); assert.equal(safeUrl('//a'), '');
// wired into the page
import { readFileSync } from 'node:fs';
const here = (f) => readFileSync(new URL('../static/' + f, import.meta.url), 'utf8');
assert.match(here('part.html'), /id="makecard"/);
assert.match(here('part.js'), /renderMake\(P, b\.make[,)]/);
console.log('ok test_make_card');
