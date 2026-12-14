// Shell-only behaviour for the CAD layout: tabs, pane collapse, question count. part.js owns everything else.
const $ = (id) => document.getElementById(id);
let userPicked = false;

// Tabs: every [role=tablist] switches its own [role=tab] buttons <-> panels (aria-controls).
function select(tab, focus) {
  tab.closest('[role=tablist]').querySelectorAll('[role=tab]').forEach((t) => {
    const on = t === tab;
    t.setAttribute('aria-selected', String(on));
    t.tabIndex = on ? 0 : -1;
    const p = $(t.getAttribute('aria-controls'));
    if (p) p.hidden = !on;
  });
  if (focus) tab.focus();
}
document.querySelectorAll('[role=tablist]').forEach((list) => {
  list.addEventListener('click', (e) => {
    const t = e.target.closest('[role=tab]');
    if (!t || t.getAttribute('aria-disabled') === 'true') return; // e.g. Section/Display/Inspect with no 3D model
    // leaving FEA inputs with unsent edits asks first (openSetup returns false when the user keeps them)
    if (t.id !== 't-l-setup' && list.closest('#lpane') && typeof openSetup === 'function' && !$('vsetup-bar').classList.contains('hide') && openSetup(false, () => t.click()) === false) return;
    select(t);
    if (e.isTrusted && list.closest('#lpane')) userPicked = true; // the page's own tab switches are not the user's choice
    // Setup tab opens the form itself (part.js toggles the drawer; only click when it is still closed)
    if (t.id === 't-l-setup' && $('vsetup-bar').classList.contains('hide')) $('vsetup-btn').click();
  });
  list.addEventListener('keydown', (e) => {
    const t = e.target.closest('[role=tab]');
    if (!t || !['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
    const a = [...list.querySelectorAll('[role=tab]')].filter((x) => x === t || x.getAttribute('aria-disabled') !== 'true');
    const n = a[(a.indexOf(t) + (e.key === 'ArrowRight' ? 1 : -1) + a.length) % a.length];
    e.preventDefault();
    if (n.id !== 't-l-setup' && list.closest('#lpane') && typeof openSetup === 'function' && !$('vsetup-bar').classList.contains('hide') && openSetup(false, () => { n.click(); n.focus(); }) === false) return;
    select(n, true);
    if (n.id === 't-l-setup' && $('vsetup-bar').classList.contains('hide')) $('vsetup-btn').click();
  });
});
const goLeft = (id) => { $('lpane').classList.remove('collapsed'); select($('t-' + id)); };

// Collapse panes
for (const [btn, pane] of [['lcollapse', 'lpane'], ['rcollapse', 'rpane']]) {
  $(btn).addEventListener('click', () => {
    const c = $(pane).classList.toggle('collapsed');
    $(btn).setAttribute('aria-expanded', String(!c));
    $(btn).title = c ? 'Expand panel' : 'Collapse panel';
  });
}

// FEA setup button opens the Setup tab; "Answer now" opens Questions (capture: runs before part.js scrolls/focuses).
document.addEventListener('click', (e) => {
  if (e.target.closest('#banner a')) { goLeft('l-q'); userPicked = true; }
}, true);

// Questions count badge; the first question switches the tab unless the user already chose one.
let had = 0;
const qc = $('qcount');
const count = () => {
  const n = document.querySelectorAll('#qlist .q.open').length;
  qc.textContent = n;
  qc.hidden = !n;
  if (n && !had && !userPicked) goLeft('l-q');
  had = n;
};
new MutationObserver(count).observe($('qlist'), { childList: true, subtree: true });
count();

// Focus rescue: a re-render or an undo hold can remove, hide or disable the focused control, which drops focus to <body>
// (keyboard users then restart at the page top). Hand focus to the control's home instead: [data-focus-home] names it,
// else the nearest still-live ancestor's current item or first enabled control. A click on empty page space is left alone.
let lastF = null, chain = [], home = null;
addEventListener('focusin', (e) => {
  lastF = e.target; chain = [];
  for (let p = lastF.parentElement; p; p = p.parentElement) chain.push(p);   // kept: a removed control loses its parents
  home = lastF.closest('[data-focus-home]')?.dataset.focusHome || null;
});
const usable = (el) => el?.isConnected && !el.disabled && el.getClientRects().length > 0;
// in priority order: the list's current item, the roving Tab stop, then any control that takes Tab
const FOCUSABLE = ['[aria-current="true"]', '[role=treeitem][tabindex="0"]', 'summary:not([tabindex="-1"]), a[href], button:not(:disabled):not([tabindex="-1"]), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex="0"]'];
function focusHome() {
  const want = home && [...document.querySelectorAll(home)].find(usable);
  if (want) return want;
  for (const p of chain) {
    if (!p.isConnected || !p.getClientRects().length) continue;
    for (const s of FOCUSABLE) { const t = [...p.querySelectorAll(s)].find(usable); if (t) return t; }
    if (p.matches('[role=tabpanel], #lpane, #rpane, header')) return null;
  }
  return null;
}
setInterval(() => {
  const a = document.activeElement;
  if (a && a !== document.body && usable(a)) return;
  if (!lastF || usable(lastF)) return;   // the focused control is still there: the user clicked empty space
  const t = focusHome(); lastF = null;
  t?.focus({ preventScroll: true });
}, 100);
