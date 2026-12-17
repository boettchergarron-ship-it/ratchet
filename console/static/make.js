// "Get it made" card. Input: the part JSON's `make` = {process, formats, files, vendors [{id, name, does, url}], disclosure}.
// files are paths relative to the part folder, served at /parts/<id>/files/<path>.
import { esc, notProven, stopOf, NOT_PROVEN_PLAIN } from './status.js';

// only http(s) vendor links become buttons
export const safeUrl = (u) => /^https?:\/\//i.test(String(u || '')) ? String(u) : '';

export const fileHref = (part, path) => `/parts/${encodeURIComponent(part)}/files/${String(path).split('/').map(encodeURIComponent).join('/')}`;

// the file a shop gets first: the STEP model, else the first listed file
export const primaryFile = (files) => files.find((f) => /\.(step|stp)$/i.test(String(f))) || files[0] || '';
// a generic "part.step" downloads under the part's own name, so the shop sees brake-pedal.step
export const sendName = (part, f) => { const base = String(f).split('/').pop(); return /^part\.[a-z0-9]+$/i.test(base) ? `${part}${base.slice(4)}` : base; };
// everything a quote form asks for, as one block of text: the copy button, the vendor click and the on-screen text all use this one
export function makeDetails(part, make, info = '', size = '', qty = 1) {
  const files = Array.isArray(make?.files) ? make.files : [];
  const pf = primaryFile(files);
  return [info && `Material and process: ${info}`, size && `Size: ${size}`, (info || size || pf) && `Quantity: ${qty}`, pf && `File: ${sendName(part, pf)}`].filter(Boolean).join('\n');
}
export const NO_RESULT = 'This part has no check result yet.';
let qty = 1;   // the quantity the user typed; kept across the card's re-renders
let last = null;   // the arguments of the last render, so a quantity edit can update the text without redrawing (which would drop the cursor)

// a part with no 3D model has nothing to send or to quote: the card says so once and points at the one next step (fea-model.js canDo)
export const NO_MODEL_ORDER = 'There is no 3D model to order yet. Add one first: upload a STEP file or make a block by size in the 3D view. Shops and quote details appear once the part has a model.';
export function makeCardHTML(part, make, info = '', warn = '', size = '', model = true) {
  if (!make || typeof make !== 'object') return '';
  if (!model) return `<h2 id="h-make" class="sr-only" tabindex="-1">Get it made</h2><p class="make-nomodel" role="note">${esc(NO_MODEL_ORDER)}</p>`;
  const files = Array.isArray(make.files) ? make.files : [];
  const vendors = (Array.isArray(make.vendors) ? make.vendors : []).filter((v) => v && safeUrl(v.url));
  if (!make.process && !files.length && !vendors.length) return '';
  const fmts = Array.isArray(make.formats) && make.formats.length ? ` <span class="muted">· send as ${make.formats.map((f) => esc(String(f).toUpperCase())).join(', ')}</span>` : '';
  const pf = primaryFile(files), details = makeDetails(part, make, info, size, qty);
  return `<h2 id="h-make" class="sr-only" tabindex="-1">Get it made</h2>`   // the pane's top bar names the panel; the heading stays for screen readers and focus
    + (warn ? `<div class="make-warn" role="alert"><p><b>Check before ordering.</b> ${esc(warn)}</p>${warn === NO_RESULT ? '<p class="make-warn-act"><button type="button" class="sm" data-run-check>Run the check first</button></p>' : ''}</div>` : '')
    + (make.process ? `<p class="make-process">${esc(processName(make.process))}${fmts}</p>` : '')
    + (files.length ? `<h3 class="make-sub">Files to send</h3><ul class="make-files"><li><a class="make-zip" href="/api/parts/${encodeURIComponent(part)}/deliverable.zip" download title="Everything in one zip: the report, results, pictures, the part model and START_HERE.txt">Download all files (.zip)</a></li>${files.map((f) => `<li><a href="${esc(fileHref(part, f))}" download="${esc(sendName(part, f))}"${f === pf ? ' data-primary="1"' : ''}>${esc(sendName(part, f))}</a></li>`).join('')}</ul>` : '')
    + (details ? `<h3 class="make-sub">Details for the quote form</h3><p class="make-info"><span id="make-info-text">${esc(details)}</span></p><p class="make-copy"><label class="make-qty">Quantity <input type="number" id="make-qty" min="1" step="1" value="${qty}" inputmode="numeric"></label> <button type="button" class="sm" data-copy-make="1">Copy details</button></p>` : '')
    + (vendors.length ? `<p class="hint make-steps">Copy details copies the text only. A shop button copies the same details too${pf ? `, saves ${esc(sendName(part, pf))}` : ''} and opens its site. Uploading the file there is done on their page.</p>` : '')
    + (vendors.length ? `<div class="make-vendors">${vendors.map((v) => `<a class="btn make-vendor" href="${esc(safeUrl(v.url))}" target="_blank" rel="sponsored noopener" data-vendor="${esc(v.id)}" title="Copies the details${pf ? `, saves ${esc(sendName(part, pf))}` : ''} and opens ${esc(v.name)} in a new tab; this app stays open.">${esc(v.name)}${v.does ? `<span class="mv-does">${esc(v.does)}</span>` : ''}</a>`).join('')}</div>` : '')
    + (make.disclosure ? `<p class="make-disclosure hint" role="note">${esc(make.disclosure)}</p>` : '');
}

// plain process names (no internal ids such as cnc_3axis)
const PROCESS_NAMES = { cnc_3axis: '3-axis CNC milling', cnc_5axis: '5-axis CNC milling', fdm: 'FDM 3D printing', sla: 'Resin 3D printing', sheet: 'Sheet metal' };
export const processName = (p) => PROCESS_NAMES[String(p || '').trim().toLowerCase()] || String(p || '').replace(/_/g, ' ').replace(/^[a-z]/, (c) => c.toUpperCase());

// the top-bar button and the button under a passing verdict open the vendor list
if (typeof document !== 'undefined') document.addEventListener('click', (e) => {
  if (!e.target.closest?.('#getmade, [data-get-made]')) return;
  const c = document.getElementById('makecard');
  if (!c || c.classList.contains('hide')) return;
  // the card sits in the Files dock (#bpane), which starts closed: open it so the card is visible
  const dock = document.getElementById('bpane');
  if (dock && !dock.classList.contains('bopen')) { dock.classList.add('bopen'); document.getElementById('bptog')?.setAttribute('aria-expanded', 'true'); }
  c.scrollIntoView({ block: 'start' });
  document.getElementById('h-make')?.focus({ preventScroll: true });
});

// why ordering this part now is premature, '' for a current passing result
export function makeWarning(r, { stale = false, untrusted = false, dfmFail = false, run = '' } = {}) {
  // a check that is queued or running is the answer to "no result yet": say so, with no button to start a second one
  if (run) return `A Full check is ${run === 'queued' ? 'queued' : 'running'}: wait for its result before ordering.`;
  if (!r) return NO_RESULT;
  if (stale) return 'Run a Full check on this revision first.';   // the part header already says the results are from a previous revision
  if (untrusted) return 'The last run is not trusted: re-run the check first.';
  if (r.converged === false) return `${notProven(stopOf(r))}. ${NOT_PROVEN_PLAIN}`;
  return r.pass === false || dfmFail ? 'The last check failed.' : '';
}

// part.js calls this with each polled part JSON; size is the overall size in mm, e.g. "18 × 90 × 40 mm", or ''
export function renderMake(part, make, info = '', warn = '', size = '', model = true) {
  const el = typeof document !== 'undefined' && document.getElementById('makecard');
  if (!el) return;
  last = [part, make, info, warn, size, model];
  const html = makeCardHTML(...last);
  el.classList.toggle('hide', !html);
  if (el.dataset.sig !== html) { el.dataset.sig = html; el.innerHTML = html; }
}

if (typeof document !== 'undefined') {
  // the quantity edits the details text in place (a redraw would drop the cursor); the card's signature follows so the next poll does not redraw either
  document.addEventListener('input', (e) => {
    if (e.target?.id !== 'make-qty' || !last) return;
    qty = Math.max(1, Math.floor(+e.target.value) || 1);
    const t = document.getElementById('make-info-text'), el = document.getElementById('makecard');
    if (t) t.textContent = makeDetails(last[0], last[1], last[2], last[4], qty);
    if (el) el.dataset.sig = makeCardHTML(...last);
  });
  // the check can be started from the warning: Full check is the Setup tab's button; when it is not ready the Setup tab opens instead
  document.addEventListener('click', (e) => {
    const b = e.target.closest?.('[data-run-check]'); if (!b) return;
    const solve = document.getElementById('fea-solve-btn');
    if (solve && !solve.disabled) { solve.click(); return; }
    document.getElementById('t-rb-setup')?.click();
    b.textContent = 'Finish the setup first: see the Setup tab';
  });
  // copies the details so they can be pasted into a vendor's quote form (nothing is sent anywhere)
  document.addEventListener('click', (e) => {
    const b = e.target.closest?.('[data-copy-make]'); if (!b) return;
    const t = document.getElementById('make-info-text')?.textContent || '';
    navigator.clipboard?.writeText(t).then(() => { b.textContent = 'Copied'; }, () => { b.textContent = 'Copy failed: select the text instead'; });
  });
  // clicking a shop does the steps that are ours: copy the details and save the file, then the shop opens (nothing is sent anywhere)
  document.addEventListener('click', (e) => {
    if (!e.target.closest?.('a.make-vendor')) return;
    const t = document.getElementById('make-info-text')?.textContent || '';
    if (t) navigator.clipboard?.writeText(t).catch(() => {});
    const f = document.querySelector('#makecard a[data-primary]');
    if (f) { const a = document.createElement('a'); a.href = f.href; a.download = f.getAttribute('download') || ''; document.body.append(a); a.click(); a.remove(); }
  });
}

// the part's overall size, e.g. "18 × 90 × 40 mm": from the saved CAD data (props.bbox) the server already sends, so it is there before the 3D view loads; the viewer's size is only the fallback
export function sizeText(props, viewDims) {
  const b = props?.bbox, d = Array.isArray(b) && b.length === 2 && b.every((p) => Array.isArray(p) && p.length === 3 && p.every(Number.isFinite)) ? [0, 1, 2].map((k) => Math.abs(b[1][k] - b[0][k])) : viewDims?.length === 3 ? viewDims : null;
  return d && d.every(Number.isFinite) ? `${d.map((n) => +Number(n).toFixed(1)).join(' × ')} mm` : '';
}
