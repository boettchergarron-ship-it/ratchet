import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// the work bar, the solve progress bar and the pins are DOM-bound, so their wording and rules are checked in the sources
const read = (f) => readFileSync(new URL(`../static/${f}`, import.meta.url), 'utf8');
const part = read('part.js'), fea = read('fea.js'), css = read('style.css'), pcss = read('part.css'), html = read('part.html');

// (1) work bar: shown after a brief is submitted and while P4 agent.working is true
assert.match(html, /<div class="workbar" id="workbar" data-mode="" hidden>/, 'work bar markup');
assert.match(part, /Waiting for your AI: paste the prompt into your AI chat/, 'no AI activity yet');
assert.match(part, /Your AI asked you a question in the chat: answer it there/, 'open question wording');
assert.match(part, /const working = !!ag\?\.working && !open/, 'working comes from P4 agent.working');
assert.match(part, /ag\.msg \|\| 'Your AI is working'/, 'agent msg shown');
assert.match(part, /\$\('wbtime'\)/, 'elapsed time element');
assert.match(html, /<div class="wb-track" aria-hidden="true"><span><\/span><\/div>/, 'indeterminate track element');
assert.match(pcss, /\.workbar \.wb-track > span \{[^}]*animation: wb-slide/, 'indeterminate animation');
assert.match(pcss, /@media \(prefers-reduced-motion: reduce\) \{ \.workbar \.wb-track > span \{ animation: none;/, 'work bar stops under reduced motion');

// (2) solve progress: determinate bar from P4 progress (pct, label, elapsed, queued)
assert.match(part, /const pgr = solving && b\.progress \? b\.progress : null;/, 'solve bar reads P4 progress');
assert.match(part, /pgr\.phase !== 'queued'/, 'queued state has no fill value');
assert.match(fea, /if \(p4\?\.label && Number\.isFinite\(p4\.pct\)\)/, 'Details line reads P4 progress');
assert.match(pcss, /@media \(prefers-reduced-motion: reduce\) \{ \.solvebar > span \{ animation: none;/, 'solve bar reduced motion');

// (4) pins: solid opaque fill, white bold text, a border and shadow, a pointer; a distinct glyph per kind
assert.match(css, /\.vpin \{[^}]*background: var\(--pin-c\)[^}]*color: #FFFFFF[^}]*font-weight: 700[^}]*box-shadow:/s, 'solid pin body');
assert.match(css, /\.vpin-max::before \{ content: "\\25B2"/, 'max glyph');
assert.match(css, /\.vpin-peak::before \{ content: "\\25C6"/, 'peak glyph');
assert.match(css, /\.vpin-min::before \{ content: "\\25BC"/, 'min glyph');
assert.match(part, /background:\$\{cls === 'min' \? '#1A4FA8' : '#B4300F'\}/, 'min cool, max and peak hot leader colour');

// P5: questions read-only (covered in test_part.mjs); the old pin wording is gone
assert.doesNotMatch(part, /Answer it<\/button>/, 'pin no longer offers Answer it');

console.log('test_workbar OK');
