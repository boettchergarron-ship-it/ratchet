// "Get it made" card. Input: the part JSON's `make` = {process, formats, files, vendors [{id, name, does, url}], disclosure}.
// files are paths relative to the part folder, served at /parts/<id>/files/<path>.
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// only http(s) vendor links become buttons
export const safeUrl = (u) => /^https?:\/\//i.test(String(u || '')) ? String(u) : '';

export const fileHref = (part, path) => `/parts/${encodeURIComponent(part)}/files/${String(path).split('/').map(encodeURIComponent).join('/')}`;

export function makeCardHTML(part, make) {
  if (!make || typeof make !== 'object') return '';
  const files = Array.isArray(make.files) ? make.files : [];
  const vendors = (Array.isArray(make.vendors) ? make.vendors : []).filter((v) => v && safeUrl(v.url));
  if (!make.process && !files.length && !vendors.length) return '';
  const fmts = Array.isArray(make.formats) && make.formats.length ? ` <span class="muted">(${make.formats.map(esc).join(', ')})</span>` : '';
  return `<h2 id="h-make">Get it made</h2>`
    + (make.process ? `<p class="make-process">${esc(make.process)}${fmts}</p>` : '')
    + (files.length ? `<h3 class="make-sub">Files to send</h3><ul class="make-files">${files.map((f) => `<li><a href="${esc(fileHref(part, f))}" download>${esc(String(f).split('/').pop())}</a></li>`).join('')}</ul>` : '')
    + (vendors.length ? `<div class="make-vendors">${vendors.map((v) => `<a class="btn make-vendor" href="${esc(safeUrl(v.url))}" target="_blank" rel="sponsored noopener" data-vendor="${esc(v.id)}">${esc(v.name)}${v.does ? `<span class="mv-does">${esc(v.does)}</span>` : ''}</a>`).join('')}</div>` : '')
    + (make.disclosure ? `<p class="make-disclosure hint" role="note">${esc(make.disclosure)}</p>` : '');
}

// part.js calls this with each polled part JSON
export function renderMake(part, make) {
  const el = typeof document !== 'undefined' && document.getElementById('makecard');
  if (!el) return;
  const html = makeCardHTML(part, make);
  el.classList.toggle('hide', !html);
  if (el.dataset.sig !== html) { el.dataset.sig = html; el.innerHTML = html; }
}
