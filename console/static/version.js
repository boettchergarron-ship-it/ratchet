import { AI_NAME, AI_NAME_CAP } from './names.js';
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
    + '<button type="button" class="sm ub-u" id="ub-u">Update now</button> '
    + '<span class="ub-h">Restart ' + AI_NAME + ' client if it starts Ratchet over stdio.</span> '
    + '<button type="button" class="sm ub-x" id="ub-x" aria-label="Dismiss the update banner">Dismiss</button>'
    + '<span class="ub-msg" id="ub-msg"></span>';
}

// The update run: POST /api/update; with an auto restart, wait until /api/version reports the new version, then reload.
// deps: post() -> {ok, body}, version() -> string (throws while Ratchet restarts), reload(), wait(ms).
// Returns {error} | {manual: true, version} | {reloaded: true, version}.
export async function applyUpdate(deps, tries = 60) {
  const r = await deps.post();
  if (!r.ok) return { error: (r.body && r.body.error) || 'The update failed.' };
  if (r.body.restart !== 'auto') return { manual: true, version: r.body.version };
  for (let i = 0; i < tries; i++) {
    await deps.wait(1000);
    let now = null;
    try { now = await deps.version(); } catch { /* the console is restarting */ }
    if (now === r.body.version) { deps.reload(); return { reloaded: true, version: now }; }
  }
  return { error: 'Ratchet did not come back on the new version. Close it and run `pixi run start` again.' };
}

const realDeps = {
  async post() {
    const r = await fetch('/api/update', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}', signal: AbortSignal.timeout(300000) });
    let body = null;
    try { body = await r.json(); } catch { /* not JSON: the error text is the default */ }
    return { ok: r.ok, body: body || {} };
  },
  async version() {
    const r = await fetch('/api/version', { signal: AbortSignal.timeout(3000) });
    return (await r.json()).version;
  },
  reload() { location.reload(); },
  wait: (ms) => new Promise((done) => setTimeout(done, ms)),
};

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
    const btn = el.querySelector('#ub-u'), msg = el.querySelector('#ub-msg');
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      msg.textContent = 'Updating Ratchet...';
      let out;
      try { out = await applyUpdate(realDeps); } catch { out = { error: 'Could not reach Ratchet to update it. Check that it is still running.' }; }
      if (out.error) { msg.textContent = out.error; btn.disabled = false; return; }
      msg.textContent = out.manual
        ? `Updated to ${out.version}. Close Ratchet and run \`pixi run start\` again.`
        : `Updated to ${out.version}. Reloading...`;
    });
  } catch { /* offline or no endpoint: no banner */ }
}
if (typeof document !== 'undefined') show();
