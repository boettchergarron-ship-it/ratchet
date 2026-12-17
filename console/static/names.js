// The one name of the AI helper in every user-visible string (test_r19j.mjs checks nothing else spells it).
export const AI_NAME = 'your AI';
export const AI_NAME_CAP = 'Your AI';
// the one human title for a saved result picture, from its file name (fine-sf.png -> Safety factor): the picture grid, the full-size view and the
// 3D view's saved picture all call this, so a file name never reaches the screen. An unknown name is written out as words.
const PIC_FIELD = { sf: 'Safety factor', mises: 'von Mises stress', umag: 'Deflection', ux: 'X displacement', uy: 'Y displacement', uz: 'Z displacement', s1: 'Max principal stress', s3: 'Min principal stress', fatigue_n: 'Fatigue life', frame: 'Frame safety factor', box: 'Model outline' };
export function picTitle(name) {
  const stem = String(name || '').replace(/\.png$/i, '').replace(/^(fine|coarse)-+/, '');
  const mode = stem.match(/^-*mode-(\d+)-(.+)$/);
  const key = mode ? mode[2] : stem;
  const word = PIC_FIELD[key] || (key.replace(/[-_]+/g, ' ').trim().replace(/^./, (c) => c.toUpperCase()) || 'Picture');
  return mode ? `Mode ${mode[1]} ${word.charAt(0).toLowerCase()}${word.slice(1)}` : word;
}
