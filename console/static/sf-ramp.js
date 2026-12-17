// The one safety-factor colour ramp: pics.py (the stored pictures) reads the JSON on the SF_RAMP line, part.js (the 3D viewer and its legend) imports it.
// Low SF is the hot, dangerous end; at or above the cap the surface shows the calm "passed" colour (moss), light enough that edges and shading stay readable.
export const SF_RAMP = {"cap": 10, "stops": ["#DA3D1E", "#FF9A2E", "#FFC95A", "#B7B35C", "#8DA66A"]};
export const sfRampRgb = SF_RAMP.stops.map((h) => [1, 3, 5].map((k) => parseInt(h.slice(k, k + 2), 16) / 255));
