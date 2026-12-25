import { normal, seeded } from "./random";
import type { Epoch, Grid } from "./change";

/** Synthetic imagery with known changes, so detector accuracy can be measured exactly. */
export const DEMO_GRID: Grid = { width: 210, height: 155, cell: 20, left: 380, top: 3480 };

interface Patch { x: number; y: number; w: number; h: number; from: number; kind: "built" | "cleared" | "green" }

/** `from` is the index of the first epoch in which the patch looks different. */
const TRUE_CHANGES: Patch[] = [
  { x: 1300, y: 2790, w: 260, h: 200, from: 2, kind: "built" },
  { x: 3270, y: 1040, w: 160, h: 220, from: 3, kind: "built" },
  { x: 760, y: 420, w: 240, h: 140, from: 1, kind: "built" },
  { x: 2900, y: 2080, w: 320, h: 80, from: 2, kind: "green" },
  { x: 4240, y: 3260, w: 180, h: 160, from: 3, kind: "cleared" }
];

const DATES = ["2021-03-14", "2023-03-19", "2025-03-13", "2026-03-18"];
const inside = (p: Patch, x: number, y: number) => Math.abs(x - p.x) <= p.w / 2 && Math.abs(y - p.y) <= p.h / 2;

export function syntheticEpochs(seed = 7, noise = 0.035): { epochs: Epoch[]; truth: (from: number, to: number) => Uint8Array } {
  const { width, height, cell, left, top } = DEMO_GRID;
  const base = seeded(seed);
  const n = width * height;
  const texture = new Float32Array(n);
  for (let i = 0; i < n; i++) texture[i] = normal(base) * 0.05;
  const seasonal = [0, 0.05, -0.04, 0.03];
  const epochs = DATES.map((date, e): Epoch => {
    const rand = seeded(seed * 100 + e);
    const ndvi = new Float32Array(n);
    const ndbi = new Float32Array(n);
    const ndwi = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const x = left + ((i % width) + 0.5) * cell;
      const y = top - (Math.floor(i / width) + 0.5) * cell;
      let v = 0.42 + 0.12 * Math.sin(x / 310) * Math.cos(y / 270) + texture[i];
      let b = -0.08;
      let w = -0.35;
      if (Math.abs(y - (1970 + 60 * Math.sin(x / 700))) < 35) { v = -0.05; b = -0.3; w = 0.45; }
      for (const c of TRUE_CHANGES) {
        if (!inside(c, x, y)) continue;
        if (c.kind === "green") { v = e >= c.from ? 0.6 : 0.18; b = e >= c.from ? -0.15 : 0.05; }
        else { v = e >= c.from ? (c.kind === "built" ? 0.12 : 0.24) : 0.6; b = e >= c.from ? (c.kind === "built" ? 0.2 : -0.02) : -0.15; }
        w = -0.35;
      }
      const cloudy = e === 3 && Math.hypot(x - 700, y - 3100) < 260;
      ndvi[i] = cloudy ? NaN : v + seasonal[e] + normal(rand) * noise;
      ndbi[i] = cloudy ? NaN : b - seasonal[e] * 0.4 + normal(rand) * noise;
      ndwi[i] = cloudy ? NaN : w + normal(rand) * noise;
    }
    return { date, ndvi, ndbi, ndwi };
  });
  const truth = (from: number, to: number) => {
    const mask = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      if (Number.isNaN(epochs[from].ndvi[i]) || Number.isNaN(epochs[to].ndvi[i])) continue;
      const x = left + ((i % width) + 0.5) * cell;
      const y = top - (Math.floor(i / width) + 0.5) * cell;
      if (TRUE_CHANGES.some((c) => c.from > from && c.from <= to && inside(c, x, y))) mask[i] = 1;
    }
    return mask;
  };
  return { epochs, truth };
}
