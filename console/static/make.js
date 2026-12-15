// "Get it made" card. Input: the part JSON's `make` = {process, formats, files, vendors [{id, name, does, url}], disclosure}.
// files are paths relative to the part folder, served at /parts/<id>/files/<path>.
import { esc } from './status.js';

// only http(s) vendor links become buttons
export const safeUrl = (u) => /^https?:\/\//i.test(String(u || '')) ? String(u) : '';

export const fileHref = (part, path) => `/parts/${encodeURIComponent(part)}/files/${String(path).split('/').map(encodeURIComponent).join('/')}`;

export function makeCardHTML(part, make, info = '') {
  if (!make || typeof make !== 'object') return '';
  const files = Array.isArray(make.files) ? make.files : [];
  const vendors = (Array.isArray(make.vendors) ? make.vendors : []).filter((v) => v && safeUrl(v.url));
  if (!make.process && !files.length && !vendors.length) return '';
  const fmts = Array.isArray(make.formats) && make.formats.length ? ` <span class="muted">· send as ${make.formats.map((f) => esc(String(f).toUpperCase())).join(', ')}</span>` : '';
  return `<h2 id="h-make" tabindex="-1">Get it made</h2>`
    + (make.process ? `<p class="make-process">${esc(processName(make.process))}${fmts}</p>` : '')
    + (info ? `<p class="make-info">For the vendor's quote form: <span id="make-info-text">${esc(info)}</span> <button type="button" class="sm" data-copy-make="1">Copy details</button></p>` : '')
    + (files.length && vendors.length ? `<p class="hint make-steps">Vendors cannot be pre-filled from here, so a quote takes four steps: 1) download the file below, 2) click a vendor, 3) upload the file there, 4) type the material and size from the details above and set the quantity on their form. Use Copy details to paste the material and size.</p>` : '')
    + (files.length ? `<h3 class="make-sub">Files to send</h3><ul class="make-files"><li><a class="make-zip" href="/api/parts/${encodeURIComponent(part)}/deliverable.zip" download title="Everything in one zip: the report, results, pictures, the part model and START_HERE.txt">Download all files (.zip)</a></li>${files.map((f) => `<li><a href="${esc(fileHref(part, f))}" download>${esc(String(f).split('/').pop())}</a></li>`).join('')}</ul>` : '')
    + (vendors.length ? `<div class="make-vendors">${vendors.map((v) => `<a class="btn make-vendor" href="${esc(safeUrl(v.url))}" target="_blank" rel="sponsored noopener" data-vendor="${esc(v.id)}" title="Opens ${esc(v.name)} in a new tab; this app stays open. Upload the file from Files to send there.">${esc(v.name)}${v.does ? `<span class="mv-does">${esc(v.does)}</span>` : ''}</a>`).join('')}</div>` : '')
    + (make.disclosure ? `<p class="make-disclosure hint" role="note">${esc(make.disclosure)}</p>` : '');
}

// plain process names (no internal ids such as cnc_3axis)
const PROCESS_NAMES = { cnc_3axis: '3-axis CNC milling', cnc_5axis: '5-axis CNC milling', fdm: 'FDM 3D printing', sla: 'Resin 3D printing', sheet: 'Sheet metal' };
export const processName = (p) => PROCESS_NAMES[String(p || '').trim().toLowerCase()] || String(p || '').replace(/_/g, ' ');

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

// part.js calls this with each polled part JSON
export function renderMake(part, make, info = '') {
  const el = typeof document !== 'undefined' && document.getElementById('makecard');
  if (!el) return;
  const html = makeCardHTML(part, make, info);
  el.classList.toggle('hide', !html);
  if (el.dataset.sig !== html) { el.dataset.sig = html; el.innerHTML = html; }
}

// copies the part's material and process, so they can be pasted into a vendor's quote form (nothing is sent anywhere)
if (typeof document !== 'undefined') document.addEventListener('click', (e) => {
  const b = e.target.closest?.('[data-copy-make]'); if (!b) return;
  const t = document.getElementById('make-info-text')?.textContent || '';
  navigator.clipboard?.writeText(t).then(() => { b.textContent = 'Copied'; }, () => { b.textContent = 'Copy failed: select the text instead'; });
});
