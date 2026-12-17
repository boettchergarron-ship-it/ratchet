// S7: home, New part form, Your AI, Get it made. One source of truth for each fact, checked where the places could drift apart.
// Run: node test_s7.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { makeCardHTML, makeDetails, makeWarning, sendName, primaryFile, NO_RESULT } from '../static/make.js';

const here = (f) => readFileSync(new URL('../static/' + f, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const index = here('index.html'), app = here('app.js'), part = here('part.js'), partHtml = here('part.html'), home = here('home.css'), report = here('report.js');

// ---- Get it made (898, 378, 271, 899, 947)
const make = { process: 'cnc_3axis', formats: ['step'], files: ['cad/part.step', 'export/drawing.pdf'], vendors: [{ id: 'x', name: 'Shop', does: 'CNC', url: 'https://shop.example/q' }], disclosure: 'Referral.' };
// 898: the copied text holds material, process, size, quantity and the file name
assert.equal(makeDetails('brake-pedal', make, '6061-T6, CNC milled', '18 × 90 × 40 mm', 3),
  'Material and process: 6061-T6, CNC milled\nSize: 18 × 90 × 40 mm\nQuantity: 3\nFile: brake-pedal.step');
const h = makeCardHTML('brake-pedal', make, '6061-T6, CNC milled', '', '18 × 90 × 40 mm');
assert.match(h, /id="make-info-text">Material and process: 6061-T6, CNC milled\nSize: 18 × 90 × 40 mm\nQuantity: 1\nFile: brake-pedal\.step</);
assert.match(h, /id="make-qty"[^>]*value="1"/);
// 378: every row of Files to send names its file; a generic part.step downloads under the part's name
const rows = [...h.matchAll(/<ul class="make-files">(.*?)<\/ul>/gs)][0][1].match(/<li>.*?<\/li>/g);
assert.equal(rows.length, 3);
for (const r of rows) assert.ok(r.replace(/<[^>]*>/g, '').trim().length > 3, r);
assert.match(h, /download="brake-pedal\.step" data-primary="1">brake-pedal\.step</);
assert.match(h, />drawing\.pdf</);
assert.equal(sendName('p', 'export/bracket.step'), 'bracket.step');
assert.equal(primaryFile(['a.pdf', 'b.step']), 'b.step');
// 271: one click on a shop is enough: the text says what it does, and make.js copies and saves on that click
assert.match(h, /A shop button copies the same details too, saves brake-pedal\.step and opens its site/);
assert.doesNotMatch(h, /then upload the file from Files to send/);
const mk = here('make.js');
assert.match(mk, /a\.make-vendor[\s\S]{0,400}writeText[\s\S]{0,300}a\[data-primary\][\s\S]{0,200}\.click\(\)/);
// 899: with no check result the warning carries the action; other warnings do not
assert.equal(makeWarning(null), NO_RESULT);
assert.match(makeCardHTML('p', make, '', NO_RESULT), /<button type="button" class="sm" data-run-check>Run the check first<\/button>/);
assert.doesNotMatch(makeCardHTML('p', make, '', 'The last check failed.'), /data-run-check/);
assert.match(mk, /\[data-run-check\][\s\S]{0,300}fea-solve-btn/);
// 947: the pane is named for what it leads with, and the verdict banner has no second Get it made button
assert.match(part, /'Get it made' : 'Files'/);
assert.doesNotMatch(partHtml, />Files and Get it made</);
assert.doesNotMatch(part, /data-get-made="1"/);

// ---- New part form (551, 128, 666, 942, 915, 210, 875)
// 551/128: the main choices are visible radios; no dropdown for the part model
assert.doesNotMatch(index, /<select id="model_src"/);
assert.deepEqual([...index.matchAll(/name="model_src" id="[^"]+" value="(\w+)"/g)].map((m) => m[1]), ['file', 'block', 'none']);
// 666: one control for the process (a list; a text box only for Other), no second row of preset buttons
assert.match(index, /<select id="process_sel"/);
assert.doesNotMatch(index, /proc-presets|preset-row|<datalist/);
assert.match(app, /Other \(type it\)/);
// 942: each load error is written into its own row
assert.match(index, /id="e-load_cases"/);
assert.match(app, /lc\.el\.closest\('\.lc-row'\)\.querySelector\('\.lc-err'\)\.textContent = lc\.msg/);
assert.match(app, /<p class="err lc-err" role="alert"><\/p>/);
// 915: group headings and collapsible rows share one style, stronger than the 12px field labels
const rule = (sel) => { const i = home.indexOf(sel + ' {'); assert.ok(i >= 0, sel); return home.slice(i, home.indexOf('}', i)); };
for (const sel of ['details.newpart fieldset.an-group:not(.src-field) > legend', 'details.newpart details.an-group > summary']) {
  const r = rule(sel);
  assert.match(r, /font-size: 14px/, sel); assert.match(r, /font-weight: 600/, sel);
}
assert.match(rule('details.newpart fieldset.an-group:not(.src-field) > legend'), /border-top/);
// 210: the Forces helper is one short instruction, with no bold lead-in
const lc = /<p class="hint" id="lc-hint">(.*?)<\/p>/s.exec(index)[1];
assert.ok(lc.replace(/<[^>]*>/g, '').length < 140, lc);
assert.doesNotMatch(lc, /<b>A force typed here/);
// 875: the Part id helper follows the id's real state
assert.match(app, /partEdited \? 'You set this id\. It no longer follows Title/);
assert.match(index, /id="h-part">Follows Title until you edit it/);

// ---- Your AI and the part page wording (552 is settled, 395, 501, 326)
// 395: the first thing the panel says is that no AI is needed
assert.match(/<h2 id="h-ai">.*?<p class="hint">(.*?)<\/p>/s.exec(index)[1], /^You do not need an AI/);
// 501: the part page note reads correctly with no AI connected, and is not replaced by a second text
assert.match(partHtml, /id="intro"[^>]*><p><b>How this page works:<\/b>[^<]*An AI is optional/);
assert.doesNotMatch(partHtml, /an AI agent runs the design loop/);
assert.doesNotMatch(part, /\$\('intro'\)\.querySelector\('p'\)\.innerHTML/);
// 326: the first step is called Requirements in every place that names the steps (they were three copies)
for (const [n, src] of [['app.js', app], ['part.js', part], ['report.js', report]]) assert.match(src, /brief: 'Requirements'/, n);
assert.doesNotMatch(part, /Brief — written|nothing is waiting on you here/);

// ---- parts table (950, 951)
// 950: Status always shows the part's state; Example is a plain tag beside the name; Archive is quiet
assert.doesNotMatch(app, /class="badge b-new"/);
assert.match(app, /class="ex-tag"/);
assert.match(home, /\.parts li > \.arch, \.parts li > \.unarch \{[^}]*background: transparent/);
// 951: the header's right padding is the sum of the same three widths the row actions use, so the columns line up
assert.match(home, /padding-right: calc\(var\(--space-sm\) \+ var\(--act-make\) \+ var\(--act-copy\) \+ var\(--act-arch\)\)/);
assert.match(home, /\.parts li > \.copy-link \{ flex: none; width: var\(--act-copy\)/);
assert.match(home, /\.bar-tools \{ align-items: flex-start; \}/);

console.log('ok test_s7');
