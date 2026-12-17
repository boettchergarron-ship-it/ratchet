import { AI_NAME, AI_NAME_CAP } from './names.js';
// kb.js: toast, shortcut help sheet, command palette. No dependencies.
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const isMac = /Mac|iPhone|iPad/.test(navigator.platform || "");

let region;
// the one undo window: toasts with an Undo, the held sends and the Help text all read this constant
export const UNDO_MS = 8000;
const UNDO_S = UNDO_MS / 1000;
// static markup that quotes the window (<span data-undo-s>) reads the same constant
document.querySelectorAll("[data-undo-s]").forEach((n) => { n.textContent = String(UNDO_S); });
// the one Copy feedback: the button reads "Copied" for 2 s, then its own label comes back (every Copy button uses this)
export function copied(btn) {
  if (!btn) return;
  if (!btn._copiedT) btn.dataset.label = btn.textContent; // the label is kept from the first click of a 2 s run
  clearTimeout(btn._copiedT);
  btn.textContent = "Copied";
  btn._copiedT = setTimeout(() => { btn.textContent = btn.dataset.label; btn._copiedT = 0; }, 2000);
}
// a toast with an Undo (or any action) holds UNDO_MS, the same window as the held sends; plain notices 3 s
export function toast(msg, { kind = "info", action = null, ms = action ? UNDO_MS : 3000 } = {}) {
  if (!region) {
    region = el("div", "kb-toasts");
    region.setAttribute("role", "status");
    region.setAttribute("aria-live", "polite");
    document.body.append(region);
  }
  // a page can mark its main work area (the 3D viewport) with data-toast-anchor: wider than a phone, toasts sit inside it, under its toolbar,
  // so they never cover the header status or the side panes
  const a = document.querySelector("[data-toast-anchor]"), r = a && innerWidth > 600 ? a.getBoundingClientRect() : null;
  if (r && r.width > 0 && r.height > 0) Object.assign(region.style, { top: `${r.top + 48}px`, left: `${r.left + r.width / 2}px`, bottom: "auto", right: "auto", transform: "translateX(-50%)", maxWidth: `${r.width - 32}px` });
  else region.removeAttribute("style");
  const t = el("div", `kb-toast kb-toast-${kind}`, msg);
  if (action) {
    const b = el("button", "kb-toast-act", action.label);
    b.type = "button";
    b.addEventListener("click", () => { t.remove(); action.fn(); });
    t.append(" ", b);
  }
  region.append(t);
  for (const c of [...region.children]) { if (region.children.length <= 3) break; if (!c.querySelector('.kb-toast-act')) c.remove(); }
  setTimeout(() => t.remove(), ms);
  return t;
}
// a notice about one item goes when the user moves to another; toasts with an Undo button stay until they run out
export function clearNotices() {
  region?.querySelectorAll(".kb-toast:not(.kb-toast-error)").forEach((t) => { if (!t.querySelector(".kb-toast-act")) t.remove(); });
}

let entries = [], sheet, bound = false;
const fmtKeys = (k) => k.split("+").map((p) => (p === "Mod" ? (isMac ? "⌘" : "Ctrl") : p));

function openSheet() {
  if (!sheet) {
    sheet = el("dialog", "kb-sheet");
    sheet.setAttribute("aria-labelledby", "kb-sheet-h");
    sheet.addEventListener("click", (e) => { if (e.target === sheet) sheet.close(); });
    // closing the sheet puts focus back on the control that opened it
    sheet.addEventListener("close", () => { if (sheet.returnTo && sheet.returnTo.isConnected) sheet.returnTo.focus(); });
  }
  sheet.replaceChildren();
  const head = el("div", "kb-head");
  const h = el("h2", null, "Keyboard shortcuts"); h.id = "kb-sheet-h";
  const x = el("button", "kb-close", "Close"); x.type = "button"; x.onclick = () => sheet.close();
  head.append(h, x);
  sheet.append(head);
  const groups = new Map();
  for (const s of entries) {
    const g = s.group || "General";
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(s);
  }
  for (const [g, list] of groups) {
    sheet.append(el("div", "kb-group", g));
    for (const s of list) {
      const row = el("div", "kb-row");
      const keys = el("span", "kb-keys");
      for (const k of fmtKeys(s.keys)) keys.append(el("kbd", null, k));
      row.append(el("span", null, s.label), keys);
      sheet.append(row);
    }
  }
  if (!sheet.isConnected) document.body.append(sheet);
  if (!sheet.open) { sheet.returnTo = document.activeElement; sheet.showModal(); }
}

function onKey(e) {
  if (document.querySelector("dialog[open]")) return;
  const a = document.activeElement;
  if (a && (/^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) || a.isContentEditable)) return;
  for (const s of entries) {
    if (!s.run) continue;
    const mod = /(^|\+)(Ctrl|Mod)\+/.test(s.keys);
    const key = s.keys.split("+").pop();
    if (mod ? !(e.ctrlKey || e.metaKey) : (e.ctrlKey || e.metaKey || e.altKey)) continue;
    if (e.key.toLowerCase() === key.toLowerCase()) { e.preventDefault(); s.run(e); return; }
  }
}

export function shortcuts(list) {
  entries = [...list];
  const q = entries.find((s) => s.keys === "?");
  if (q) q.run ||= openSheet;
  else entries.push({ keys: "?", label: "Show keyboard shortcuts", group: "General", run: openSheet });
  if (!bound) { bound = true; document.addEventListener("keydown", onKey); }
}

let pal, palFn, palBound = false;
function openPalette() {
  if (document.querySelector("dialog[open]")) return;
  const items = palFn();
  pal = el("dialog", "kb-pal");
  pal.setAttribute("aria-label", "Command palette");
  const input = el("input", "kb-pal-input"); input.type = "text"; input.placeholder = "Search parts and commands";
  input.setAttribute("aria-label", "Search parts and commands");
  input.setAttribute("role", "combobox"); input.setAttribute("aria-controls", "kb-pal-list"); input.setAttribute("aria-expanded", "true");
  const list = el("div", "kb-pal-list"); list.id = "kb-pal-list"; list.setAttribute("role", "listbox");
  pal.append(input, list);
  let shown = [], sel = 0;
  const run = (it) => { pal.close(); it.run(); };
  const draw = () => {
    const q = input.value.trim().toLowerCase();
    shown = items.filter((i) => !q || `${i.label} ${i.hint || ""} ${i.group || ""}`.toLowerCase().includes(q));
    sel = Math.min(sel, Math.max(shown.length - 1, 0));
    list.replaceChildren();
    if (!shown.length) list.append(el("div", "kb-pal-empty", "No matches"));
    shown.forEach((it, i) => {
      const o = el("div", "kb-pal-opt"); o.id = `kb-opt-${i}`;
      o.setAttribute("role", "option"); o.setAttribute("aria-selected", String(i === sel));
      o.append(el("span", "kb-pal-label", it.label));
      if (it.hint) o.append(el("span", "kb-pal-hint", it.hint));
      o.onclick = () => run(it);
      // hover only moves the highlight: a full redraw here would replace the option under the pointer before the click lands
      o.onmousemove = () => { if (sel !== i) { sel = i; [...list.children].forEach((c, j) => c.setAttribute("aria-selected", String(j === i))); input.setAttribute("aria-activedescendant", `kb-opt-${i}`); } };
      list.append(o);
    });
    input.setAttribute("aria-activedescendant", shown.length ? `kb-opt-${sel}` : "");
    if (list.children[sel] && list.children[sel].scrollIntoView) list.children[sel].scrollIntoView({ block: "nearest" });
  };
  input.oninput = () => { sel = 0; draw(); };
  input.onkeydown = (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (shown.length) { sel = (sel + (e.key === "ArrowDown" ? 1 : -1) + shown.length) % shown.length; draw(); }
    } else if (e.key === "Enter" && shown[sel]) { e.preventDefault(); run(shown[sel]); }
  };
  pal.addEventListener("click", (e) => { if (e.target === pal) pal.close(); });
  pal.addEventListener("close", () => pal.remove());
  document.body.append(pal);
  pal.showModal();
  draw();
  input.focus();
}

export function palette(itemsFn) {
  palFn = itemsFn;
  if (!palBound) {
    palBound = true;
    document.getElementById('palbtn')?.addEventListener('click', openPalette);
    document.addEventListener("keydown", (e) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "k") { e.preventDefault(); openPalette(); }
    });
  }
  return openPalette;
}

// "How the loop works": one dialog shared by the parts list and the part page (built on first use)
const LOOPHELP = `<form method="dialog">
    <div class="lh-head"><h2 id="h-loophelp">Help: how the loop works</h2><button type="submit" class="sm">Close</button></div>
    <input type="search" id="lh-find" placeholder="Search help" aria-label="Search help" autocomplete="off" spellcheck="false">
    <p class="muted" id="lh-empty" role="status" hidden>No help matches. Clear the search to read all of Help.</p>
    <details class="lh-sec" id="lh-parts"><summary><h3>Parts list (home page)</h3></summary>
    <p class="muted">Ratchet takes each part through a loop of nine stages, from your requirements to Done. The list has one row per part: click a row to open it, or use <b>New part</b> to start one.</p>
    <p class="muted"><b>Stage</b> draws one bar per stage, coloured as in the key above the list, with the stage number and name under it.</p>
    <p class="muted"><b>Status</b> says what the part needs now. The chips above the list filter by it, and <b>Filter parts</b> searches by name.</p>
    <p class="muted"><b>Example</b> marks a part that came with Ratchet. It is not your work and is not counted under any status.</p>
    </details>
    <section class="lh-start" aria-labelledby="lh-start-h"><h3 id="lh-start-h">Start here without an AI</h3>
      <ol>
        <li><b>Add supports and loads</b> Set how the part is held and what pushes or pulls on it, in the Setup tab.</li>
        <li><b>Run a check</b> Quick look gives a first answer; Full check gives the final numbers. Both start from the Full check and Quick look buttons.</li>
        <li><b>Read the results</b> Results shows the safety factor and the pictures. No 3D model yet? Upload STEP file first.</li>
      </ol>
    </section>
    <details class="lh-sec"><summary><h3>With ${AI_NAME} (optional)</h3></summary>
    <p class="muted">${AI_NAME_CAP} runs each step on its own and stops at the four gates (marked) for your sign-off. Approve sends it on; Request changes sends it back with your reason. Every answer has an ${UNDO_S} s undo window.</p>
    <ol class="lh-steps" id="lh-gates">
      <li><b>Requirements</b> what you entered: material, process, loads, required safety factor (SF).</li>
      <li><b>Concepts</b> <span class="gate-tag">gate</span> Pick one of the sketched options. Each comes with a hand calc: a quick textbook estimate of stress and SF made before any CAD exists.</li>
      <li><b>CAD</b> ${AI_NAME_CAP} models the chosen concept in SOLIDWORKS.</li>
      <li><b>CAD review</b> <span class="gate-tag">gate</span> Check the geometry is right to analyse. When the web view shows only the previous revision, check it in your CAD (SOLIDWORKS, or the STEP file under Files once ${AI_NAME} has exported one).</li>
      <li><b>FEA inputs</b> <span class="gate-tag">gate</span> Approve the loads, fixtures, mesh and material the analysis will use. Edit them in the Setup tab.</li>
      <li><b>Analysis</b> A rough FEA screens the part, then a fine FEA confirms it (fine solves usually take 10 to 20 min). Fatigue uses the Goodman criterion: alternating plus mean stress against the fatigue strength Sf (Marin-corrected, at the design life).</li>
      <li><b>Optimize</b> ${AI_NAME_CAP} removes mass while the SF stays above the required value.</li>
      <li><b>Report</b> <span class="gate-tag">gate</span> Sign off the final numbers and the report.</li>
      <li><b>Done</b> Files and report stay under Download all files (.zip) and the Files tab.</li>
    </ol>
    </details>
    <details class="lh-sec"><summary><h3>Solving, verdicts and units</h3></summary>
    <p class="muted" id="lh-cost">A Solve runs on this PC and costs nothing. <b>Stop job</b> stops the running solve; the previous result is kept. While ${AI_NAME} is working, the same button reads <b>Ask AI to stop</b> and sends it a stop request it reads before its next step.</p>
    <p class="muted" id="lh-stalled"><b>Stalled</b> means the job is still marked running but ${AI_NAME} has sent no update for 45 minutes or more, usually because a tool call (CAD or solver) hung. Check the Activity log first. If it stays silent, ask ${AI_NAME} to continue the job.</p>
    <p class="muted" id="lh-verdicts"><b>Below SF</b> means the run is trusted and its safety factor is under the required value: change the design. <b>Re-run needed</b> (results marked <b>untrusted</b>) means the run contradicts itself, for example its two stress values disagree, so it gives no verdict and is not counted under Below SF: ask ${AI_NAME} to re-run before changing the design.</p>
    <p class="muted" id="lh-stale"><b>Out of date</b> (<b>previous setup</b>) means the results on screen were solved with an earlier setup: you saved new loads, supports or a new material since. The numbers stay visible, greyed, until a solve of the saved setup finishes; the mass already uses the saved material. <b>Previous revision</b> means the geometry changed since the results were made.</p>
    <p class="muted" id="lh-units"><b>Units</b> (header select): mm · MPa · N or inch units for every number on the part page (legend, probes, mass, sizes, material). The report page always stays in mm · MPa · N, because it is the deliverable, and says so under its title.</p>
    <p class="muted" id="lh-archive"><b>Archive</b> (the Archive button on each parts list row) hides a part from the parts list and the counts; its files stay. The <b>Archived</b> chip on the parts list shows archived parts, each with an Unarchive button.</p>
    </details>
    <details class="lh-sec" id="lh-viewer"><summary><h3>Viewer tools (ribbon)</h3></summary>
    <dl class="lh-dl">
      <dt>Viewer</dt><dd><b>View</b> picks the model shown: CAD geometry, coarse or fine mesh, topology result. <b>Color by</b> picks the result field (stress, displacement, SF).</dd>
      <dt>Section</dt><dd>Cuts the part with an x, y or z plane. The slider moves the plane; the arrow button flips which side is kept.</dd>
      <dt>Display</dt><dd><b>Mesh</b> shows element edges. <b>Deform</b> draws the scaled displaced shape (Auto scale or True 1&times;). <b>Min/Max</b> pins the extreme values. <b>BCs</b> shows loads and fixtures. <b>Connections</b> cycles bonded, contact, bolt and pin links through solid, ghost and hidden.</dd>
      <dt>Contours</dt><dd><b>Banded (10)</b> splits the colour scale into 10 flat bands, so each colour is one value range, like an Ansys contour plot; off gives a smooth gradient. <b>Highlight SF &lt; req</b> paints every region whose safety factor is below the brief's required SF, so weak spots stand out. <b>Legend range</b> clamps the colour scale; Auto resets it.</dd>
      <dt>Inspect</dt><dd><b>Probe</b> reads the result value where you click. <b>Measure</b> gives the distance between two clicks. <b>Face</b> picks a face for a note, load or fixture. <b>FEA inputs</b> opens the load and fixture editor.</dd>
    </dl>
    </details>
    <details class="lh-sec"><summary><h3>Legend, 3D view and keyboard</h3></summary>
    <p class="muted" id="lh-legend"><b>Legend strip on the 3D view:</b> the verdict stress is the one the safety factor uses; the legend and the contour can show other values. The strip is titled by its cause; open it for the numbers. <b>Legend vs verdict</b>: the legend top is the 98th percentile, so a few peak nodes do not wash out the colours; the contour max uses surface corner nodes, the verdict all nodes, so they differ slightly. <b>Why the verdict differs</b> appears only when the numbers disagree (a contour peak off the verdict, or an untrusted run). <b>Safety factor legends</b> (Static SF, Fatigue SF): the bottom is the critical end and is never clipped. When the legend bottom reads higher than the verdict SF, the strip says so: the colours show surface corner nodes, while the verdict also counts midside and interior nodes. <b>Excluded region</b>: the contour peak sits in a region the setup excludes from the verdict (often a support or point load), and the verdict is taken outside it. <b>Contour vs verdict</b>: the contour peak outside excluded regions differs from the verdict by more than 5%, so the two may come from different solves; ask ${AI_NAME} to re-run.</p>
    <p class="muted" id="lh-mouse"><b>3D view:</b> middle-drag (or left-drag on a trackpad) rotates, Ctrl+middle-drag or right-drag pans, scroll zooms toward the cursor, <kbd>F</kbd> fits, left-click selects a face.</p>
    <p class="muted"><b>Keyboard:</b> press <kbd>?</kbd> for all shortcuts, <kbd>Ctrl</kbd>+<kbd>K</kbd> for the command palette.</p>
    </details>
    <div class="opts"><button type="button" id="lh-keys">Keyboard shortcuts</button></div>
  </form>`;
// help topics, also listed in the Ctrl+K palette (group Help) so a question like "what does Banded do" finds an answer
export const HELP_TOPICS = [
  ['lh-parts', 'Help: parts list', 'Rows, stages, status chips, examples', 'home'],
  ['lh-gates', 'Help: loop steps and gates', 'Requirements, Concepts, CAD review, FEA inputs, Report'],
  ['lh-viewer', 'Help: viewer tools', 'Section, Display, Banded (10), Highlight SF < req, Probe, Measure', 'part'],
  ['lh-stalled', 'Help: Stalled', 'What Stalled means and how to recover'],
  ['lh-cost', 'Help: Solve and Stop', 'What a Solve does'],
  ['lh-verdicts', 'Help: Below SF and Re-run needed', 'Low safety factor vs untrusted results'],
  ['lh-stale', 'Help: Out of date results', 'Previous setup, previous revision, solve again'],
  ['lh-units', 'Help: Units', 'Inch or SI units; the report stays SI'],
  ['lh-archive', 'Help: Archive', 'Hide a part from the list; Unarchive'],
  ['lh-legend', 'Help: legend strip', 'Legend vs verdict, Excluded region, Contour vs verdict', 'part'],
  ['lh-mouse', 'Help: mouse and keyboard in 3D', 'Rotate, pan, zoom, fit, pick a face', 'part'],
];
// one order for the topic links and the dialog body: this page first (0), shared next (1), the other page last (2)
const pageRank = (page, tag) => (tag === page ? 0 : tag ? 2 : 1);
// a section belongs to a page when every topic in it carries that page's tag; otherwise it is shared
function sectionRank(page, s) {
  const tags = new Set(HELP_TOPICS.filter(([id]) => s.id === id || s.querySelector('#' + id)).map((t) => t[3]));
  return pageRank(page, tags.size === 1 ? [...tags][0] : undefined);
}
const tocHtml = (page) => {
  const link = ([id, label]) => `<a href="#${id}" data-lh="${id}">${label.replace(/^Help: (.)/, (m, c) => c.toUpperCase())}</a>`;
  const rank = (t) => pageRank(page, t[3]);
  const list = [...HELP_TOPICS].sort((a, b) => rank(a) - rank(b));
  const other = list.filter((t) => rank(t) === 2);
  return list.filter((t) => rank(t) < 2).map(link).join('') + (other.length ? `<span class="muted">${page === 'home' ? 'On a part page' : 'On the home page'}</span>${other.map(link).join('')}` : '');
};
// Help search: the steps, paragraphs and terms that match stay; a folded section opens while it holds a match
function filterHelp(d, text) {
  const q = text.trim().toLowerCase(), hit = (n) => !q || n.textContent.toLowerCase().includes(q);
  let shown = false;
  for (const s of d.querySelectorAll('.lh-start, .lh-sec')) {
    const all = hit(s.querySelector('h3'));
    let any = all;
    for (const u of s.querySelectorAll('li, p.muted')) { u.hidden = !all && !hit(u); any ||= !u.hidden; }
    for (const dt of s.querySelectorAll('dt')) {
      const dd = dt.nextElementSibling, show = all || hit(dt) || hit(dd);
      dt.hidden = dd.hidden = !show; any ||= show;
    }
    s.hidden = !any; shown ||= any;
    if (s.tagName === 'DETAILS') s.open = !!q && any;
  }
  d.querySelector('#lh-empty').hidden = !q || shown;   // outside the sections, so it never counts itself
}
// a topic link unfolds its section before scrolling to it
function jumpTo(d, id) {
  const t = d.querySelector('#' + id);
  if (!t) return;
  const s = t.closest('details');
  if (s) s.open = true;
  t.scrollIntoView({ block: 'start' });
}
export function loopHelp(topic) {
  let d = document.getElementById('loophelp');
  const page = document.getElementById('home') ? 'home' : 'part';
  if (!d) {
    d = document.createElement('dialog'); d.id = 'loophelp'; d.setAttribute('aria-labelledby', 'h-loophelp');
    d.setAttribute('closedby', 'any'); // a click outside closes it, like Escape
    d.innerHTML = LOOPHELP; document.body.append(d);
    const end = d.querySelector('#lh-keys').parentElement;
    [...d.querySelectorAll('.lh-start, .lh-sec')].sort((a, b) => sectionRank(page, a) - sectionRank(page, b)).forEach((s) => end.before(s));
    // one Help entry point per page: the shortcut sheet opens from here
    d.querySelector('#lh-keys').addEventListener('click', () => { d.close(); document.dispatchEvent(new KeyboardEvent('keydown', { key: '?', bubbles: true })); });
    const find = d.querySelector('#lh-find');
    find.addEventListener('input', () => filterHelp(d, find.value));
    // a topic list under the search: one click jumps to a section of the long dialog
    find.insertAdjacentHTML('afterend', `<nav class="lh-toc" aria-label="Help topics">${tocHtml(page)}</nav>`);
    find.after(d.querySelector('.lh-start'));   // what a new user needs first sits right under the search, above the topic list, so it is on screen when Help opens (UX-429)
    d.querySelector('.lh-toc').addEventListener('click', (e) => { const a = e.target.closest('[data-lh]'); if (!a) return; e.preventDefault(); if (find.value) { find.value = ''; filterHelp(d, ''); } jumpTo(d, a.dataset.lh); });
    // Enter in this field would submit the dialog form and close Help
    find.addEventListener('keydown', (e) => { if (e.key === 'Enter') e.preventDefault(); });
  }
  // each opening starts with every section shown, so a topic link can scroll to its anchor
  const find = d.querySelector('#lh-find');
  if (find.value) { find.value = ''; filterHelp(d, ''); }
  // with no topic asked for, this page's first section is unfolded
  const own = typeof topic === 'string' ? null : [...d.querySelectorAll('details.lh-sec')].find((s) => sectionRank(page, s) === 0);
  if (own) own.open = true;
  d.showModal();
  if (typeof topic === 'string') jumpTo(d, topic);
}
