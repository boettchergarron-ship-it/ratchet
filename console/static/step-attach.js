// Attaching a STEP file to the New part form: ONE function for every way a file arrives (the form's own picker,
// a file dropped on the Parts page, the "New part from a STEP file" buttons).
export const STEP_RE = /\.(step|stp)$/i;
export const STEP_MSG = 'Choose a STEP file (.step or .stp), or pick Make a block by size or No model yet.';
// the file name in words: "brake-pedal.step" is "Brake pedal" (the part id keeps the lowercase form: it follows the Title)
export const stepTitle = (name) => { const t = String(name || '').replace(STEP_RE, '').replace(/[-_.\s]+/g, ' ').trim(); return t.charAt(0).toUpperCase() + t.slice(1); };
// '' when the file is a STEP file, else the form's own error line
export const stepProblem = (file) => (file && STEP_RE.test(file.name) ? '' : STEP_MSG);
// Put `file` in the STEP input of the form. `ui` = { input, setError(msg), fire(el, type), makeList(file) }.
// A STEP file: error cleared, the input holds it and fires "change" (the form then names the part and shows the file row).
// Any other file: the form's error line says so and the input is left alone. Returns true when attached.
export function attachStep(file, ui) {
  const msg = stepProblem(file);
  ui.setError(msg);
  if (msg) return false;
  ui.input.files = ui.makeList(file);
  ui.fire(ui.input, 'change');
  return true;
}
// a drag that carries files (not text or a link)
export const dragHasFiles = (dt) => !!dt && [...(dt.types || [])].includes('Files');
// the first file of a drop on the Parts page; a drop on a file control of the form is that control's own business
export function dropTarget(ev) {
  if (!dragHasFiles(ev.dataTransfer)) return null;
  if (ev.target?.closest?.('input[type=file]')) return null;
  return ev.dataTransfer.files?.[0] || null;
}
