// One field controller for every text and number box on every page (UX-993, UX-385).
// Focusing a box, by a click, Tab or code (el.focus()), selects what it holds, so the first key replaces it instead of landing beside it.
// The part page's Details form keeps a typed value and its caret across a redraw (fea.js renderDetails), through typedFocus below.
const TEXTY = 'input:not([type=checkbox]):not([type=radio]):not([type=file]):not([type=button]):not([type=submit]):not([type=range]):not([type=color]), textarea';
let justFocused = null;
document.addEventListener('focusin', (e) => {
  const t = e.target;
  if (!t.matches?.(TEXTY) || t.readOnly || t.disabled || t.dataset.noselect != null) return;
  if (t.dataset.typing === '1') return;   // a redraw gave focus back to a box being typed in: its caret stays where it was
  justFocused = t;
  try { t.select(); } catch { /* a type with no selection (number, email) */ }
}, true);
// a mouse click puts the caret down on mouseup and would undo the selection; the click that gave the focus keeps it, the next one places the caret
document.addEventListener('mouseup', (e) => { if (justFocused && e.target === justFocused) e.preventDefault(); justFocused = null; }, true);
// a box someone types in is marked until it loses focus, so a redraw knows to put its text and caret back, and focus does not reselect
document.addEventListener('input', (e) => { if (e.target.matches?.(TEXTY)) e.target.dataset.typing = '1'; }, true);
document.addEventListener('focusout', (e) => { if (e.target.dataset) delete e.target.dataset.typing; }, true);
