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

// Outline dropdowns (Loop steps, Questions, Notes): the caret shows or hides its own kids.
document.getElementById('otree')?.addEventListener('click', (e) => {
  const c = e.target.closest('[data-ot-caret]'); if (!c) return;
  c.dataset.touched = '1';   // the user chose: the Questions caret no longer follows the open-question count
  const open = c.getAttribute('aria-expanded') !== 'true';
  c.setAttribute('aria-expanded', String(open));
  document.getElementById(c.getAttribute('aria-controls')).hidden = !open;
});

// Questions and Notes dropdowns: one row per item (state after the title); a row opens that item in its tab.
(() => {
  const otree = document.getElementById('otree'), qlist = document.getElementById('qlist'), nlist = document.getElementById('nlist');
  const kids = { q: document.getElementById('ok-q'), n: document.getElementById('ok-notes') };
  if (!otree || !qlist || !nlist || !kids.q || !kids.n) return;
  const short = (s) => { s = (s || '').replace(/\s+/g, ' ').trim(); return s.length > 60 ? s.slice(0, 59) + '…' : s; };
  const rows = {
    q: () => [...qlist.querySelectorAll('[data-qid]')].map((el) => ({
      key: 'q:' + el.dataset.qid, label: short(el.querySelector('.qsum-main, .qtitle')?.textContent) || 'Question',
      state: el.querySelector('.qsum-ans') ? 'answered' : 'open',
    })),
    n: () => [...nlist.querySelectorAll('.note')].map((el, i) => {
      const body = el.cloneNode(true);
      body.querySelectorAll('.notehead, .note-reply, button, details, .pane-empty').forEach((x) => x.remove());
      return { key: 'n:' + i, label: short(body.textContent) || 'Note', state: el.querySelector('.badge')?.textContent.trim() || '' };
    }),
  };
  const build = (k) => {
    const box = kids[k], items = rows[k]();
    const sig = JSON.stringify(items);
    if (box.dataset.sig === sig) return;
    box.dataset.sig = sig;
    box.querySelectorAll(':scope > .ot-row').forEach((r) => r.remove());
    for (const it of items) {
      const row = document.createElement('div'); row.className = 'tn-row ot-row';
      const gap = document.createElement('span'); gap.className = 'tn-gap';
      const b = document.createElement('button'); b.type = 'button'; b.className = 'tn ot-item'; b.dataset.otItem = it.key;
      const name = document.createElement('span'); name.textContent = it.label; b.append(name); b.title = it.label;   // the name truncates, never the state
      if (it.state) { const st = document.createElement('span'); st.className = 'ot-state'; st.textContent = ' ' + it.state; b.append(st); }
      row.append(gap, b); box.append(row);
    }
    const hint = box.querySelector(':scope > p.hint'); if (hint) hint.style.display = items.length ? 'none' : '';   // the hint shows only while there are no rows
  };
  // Loop steps, Questions and Notes start closed so the model tree (Loads, Supports) sits at the top of the Outline; Questions opens by itself
  // while one waits on you, until the user opens or closes it
  const qCaret = otree.querySelector('[data-ot-caret][aria-controls="ok-q"]');
  const syncQ = () => {
    if (!qCaret || qCaret.dataset.touched) return;
    const open = rows.q().some((r) => r.state === 'open');
    if (qCaret.getAttribute('aria-expanded') === String(open)) return;
    qCaret.setAttribute('aria-expanded', String(open)); kids.q.hidden = !open;
  };
  const refresh = () => { build('q'); build('n'); syncQ(); };
  otree.addEventListener('click', (e) => {
    const b = e.target.closest('[data-ot-item]'); if (!b) return;
    const kind = b.dataset.otItem[0], id = b.dataset.otItem.slice(2);
    const tab = document.getElementById(kind === 'q' ? 't-l-q' : 't-l-notes');
    if (tab && tab.getAttribute('aria-selected') !== 'true') tab.click();
    let el;
    if (kind === 'q') { el = qlist.querySelector('[data-qid="' + CSS.escape(id) + '"]'); if (el?.tagName === 'DETAILS') el.open = true; }
    else el = nlist.querySelectorAll('.note')[+id];
    if (!el) return;
    el.scrollIntoView({ block: 'nearest' });
    const target = el.tagName === 'DETAILS' ? el.querySelector('summary') : el;
    if (!target.hasAttribute('tabindex') && target === el) el.tabIndex = -1;
    target.focus({ preventScroll: true });
  });
  new MutationObserver(refresh).observe(qlist, { childList: true, subtree: true, attributes: true, attributeFilter: ['open'] });
  new MutationObserver(refresh).observe(nlist, { childList: true, subtree: true });
  refresh();
})();
