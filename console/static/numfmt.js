// The one number format for a displayed quantity, in every unit system (Details, Part summary, outline notes, results, probes, Get it made):
// at most DISPLAY_SIG (4) significant figures, no float noise (0.0975437 lb/in³ reads 0.09754), never padded, 4+ digit numbers separated (10,730).
// A value is rounded by this rule when it is shown; the stored value keeps its full precision.
export const DISPLAY_SIG = 4;
export const sig4 = (x, sig = DISPLAY_SIG) => { const n = Number(x); return Number.isFinite(n) ? Number(n.toPrecision(sig)) || 0 : n; };   // || 0: never -0
export const qty = (x, sig = DISPLAY_SIG) => {
  const n = sig4(x, sig);
  if (!Number.isFinite(n)) return String(x);
  if (n !== 0 && (Math.abs(n) < 1e-3 || Math.abs(n) >= 1e21)) return n.toExponential(sig - 1).replace(/(\.\d*?)0+e/, '$1e').replace('.e', 'e');   // 6.6e-5, not 0.000066
  return n.toLocaleString('en-US', { maximumFractionDigits: 20 });
};
// A coordinate or length on screen: the same 4 significant figures, and float noise (-3e-15, 8.000000000000004) reads 0 or 8.
export const coord = (x) => { const n = Number(x); return Number.isFinite(n) && Math.abs(n) < 1e-6 ? 0 : sig4(x); };
// A point (x, y, z) on screen: one scale for the three numbers, so 3 significant figures of the largest, and a value under a thousandth of it reads 0
// (-0.5451, -0.0001186, -2.268 reads -0.545, 0, -2.27): coordinates are for finding a place, not for measuring.
export const coords = (v) => { const a = (v || []).map(Number), m = Math.max(0, ...a.map((x) => Math.abs(x))); return a.map((x) => (Math.abs(x) < m * 1e-3 || Math.abs(x) < 1e-6 ? 0 : sig4(x, 3))); };
// A count of things (elements, nodes, mesh points): a whole number, never rounded to significant figures, 4+ digits separated (12,345).
export const count = (n) => Math.round(Number(n) || 0).toLocaleString('en-US');
