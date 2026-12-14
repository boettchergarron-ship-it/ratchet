// "Update available" banner. GET /api/version -> {version, latest}; latest is null when the server is offline.
// Pure helpers are exported for the tests; the DOM part runs only in a browser.
const parts = (v) => String(v ?? '').trim().replace(/^v/i, '').split(/[-+]/)[0].split('.').map((x) => parseInt(x, 10));

// true only when both are real dotted versions and latest is strictly newer
export function isNewer(version, latest) {
  if (!latest || !version) return false;
  const a = parts(version), b = parts(latest);
  if (a.some(Number.isNaN) || b.some(Number.isNaN)) return false;
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i] || 0, y = b[i] || 0;
    if (y !== x) return y > x;
  }
  return false;
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function bannerHTML(info) {
  if (!info || !isNewer(info.version, info.latest)) return '';
  return `<span class="ub-t">Update available: Ratchet ${esc(info.latest)} is out (you have ${esc(info.version)}).</span> `
    + '<span class="ub-h">Pull the latest release and restart Ratchet to update.</span> '
    + '<button type="button" class="sm ub-x" id="ub-x" aria-label="Dismiss the update banner">Dismiss</button>';
}

async function show() {
  try {
    const r = await fetch('/api/version', { signal: AbortSignal.timeout(8000) });
    if (!r.ok) return;
    const info = await r.json();
    const html = bannerHTML(info);
    if (!html) return;
    const key = 'ratchet-update-dismissed';
    try { if (localStorage.getItem(key) === String(info.latest)) return; } catch { /* storage blocked */ }
    const el = document.createElement('div');
    el.id = 'update-banner'; el.className = 'update-banner'; el.setAttribute('role', 'status');
    el.innerHTML = html;
    document.body.insertBefore(el, document.body.firstChild);
    el.querySelector('#ub-x').addEventListener('click', () => {
      try { localStorage.setItem(key, String(info.latest)); } catch { /* storage blocked */ }
      el.remove();
    });
  } catch { /* offline or no endpoint: no banner */ }
}
if (typeof document !== 'undefined') show();
