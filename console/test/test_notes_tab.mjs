// Notes tab on the part page: tab button, outline entry, panel, form, list with status and AI reply, withdraw.
// Run: node test_notes_tab.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../static/part.html', import.meta.url), 'utf8');
const js = readFileSync(new URL('../static/part.js', import.meta.url), 'utf8');

// every id part.js reads for notes exists exactly once in the page
for (const id of ['t-l-notes', 'p-l-notes', 'ncount', 'nlist', 'noteform', 'ntext', 'nanchor', 'nerr', 'nsubmit', 'ncancel', 'nnew', 'nnok', 'i-notes']) {
  assert.equal((html.match(new RegExp(`id="${id}"`, 'g')) || []).length, 1, `id ${id} must appear once`);
}
assert.match(html, /role="tab"[^>]*id="t-l-notes"[^>]*>Notes</);
assert.match(html, /data-tab="t-l-notes"/);
assert.match(html, /<div class="tpanel"[^>]*id="p-l-notes"[^>]*hidden>/);

// one local user: no founder, admin, account or sign-in wording in the notes panel
const panel = html.slice(html.indexOf('id="p-l-notes"'), html.indexOf('id="p-l-setup"'));
assert.doesNotMatch(panel, /founder|admin|account|sign.?in|log.?in/i);

// list shows status, the AI's reply, and Withdraw for pending notes only
assert.match(js, /class="badge st-\$\{esc\(n\.status \|\| 'pending'\)\}"/);
assert.match(js, /noteReply\(n, 'note-reply muted'\)/);
assert.match(js, /\$\{AI_NAME_CAP\} \(\$\{esc\(n\.status \|\| 'replied'\)\}\): \$\{esc\(n\.reply\)\}/);
assert.match(js, /\(n\.status \|\| 'pending'\) === 'pending' \? `<button[^`]*data-withdraw/);
assert.match(js, /\$\('nlist'\)\.addEventListener\('click'[\s\S]{0,200}window\.fea\.withdrawNote\(/);

// posting goes to the notes route; the form is wired
assert.match(js, /\/notes`, \{ method: 'POST'/);
assert.match(js, /\$\('noteform'\)\.addEventListener\('submit'/);
assert.match(js, /\$\('ncancel'\)\.addEventListener\('click', cancelNote\)/);
assert.match(js, /\$\('nnew'\)\.addEventListener\('click'/);
assert.match(js, /\$\('ncount'\)\.textContent = npend \? `\$\{npend\} pending`/);
assert.match(js, /\['t-l-notes', 'Notes'\]/);

// the withdraw call in fea.js hits the withdraw route
const fea = readFileSync(new URL('../static/fea.js', import.meta.url), 'utf8');
assert.match(fea, /notes\/\$\{encodeURIComponent\(id\)\}\/withdraw/);

console.log('notes tab: ok');
