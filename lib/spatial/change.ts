import type { ChangeEvent, ChangeKind, Pt } from "./types";

/** One acquisition. Bands are spectral indices in −1..1; NaN marks cloud or missing pixels. */
export interface Epoch {
  date: string;
  ndvi: Float32Array;
  ndbi: Float32Array;
  ndwi: Float32Array;
}

export interface Grid {
  width: number;
  height: number;
  /** Cell size in metres. */
  cell: number;
  /** Local coordinates of the top-left corner (row 0 is north). */
  left: number;
  top: number;
}

export interface DetectorOptions {
  /** Smallest absolute index change that counts. */
  minDelta: number;
  /** Robust z-score a pixel must exceed. */
  minZ: number;
  /** Smallest connected patch kept. */
  minCells: number;
}

export const DEFAULT_DETECTOR: DetectorOptions = { minDelta: 0.15, minZ: 3, minCells: 5 };

const median = (values: number[]): number => {
  if (values.length === 0) return 0;
  values.sort((a, b) => a - b);
  return values[values.length >> 1];
};

const BANDS = 5;

/** Splits valid pixels into equal-sized bands of starting greenness. */
function coverBands(ndvi: Float32Array, other: Float32Array): Uint8Array {
  const valid: number[] = [];
  for (let i = 0; i < ndvi.length; i++) if (!Number.isNaN(ndvi[i]) && !Number.isNaN(other[i])) valid.push(ndvi[i]);
  valid.sort((x, y) => x - y);
  const cuts = Array.from({ length: BANDS - 1 }, (_, k) => valid[Math.floor((valid.length * (k + 1)) / BANDS)]);
  const out = new Uint8Array(ndvi.length);
  for (let i = 0; i < ndvi.length; i++) { let k = 0; while (k < cuts.length && ndvi[i] >= cuts[k]) k++; out[i] = k; }
  return out;
}

/**
 * Change relative to what similar ground did. Crops, trees and concrete respond differently to season
 * and rain, so each band of starting greenness has its own expected shift and spread.
 */
function normalisedDifference(a: Float32Array, b: Float32Array, bands: Uint8Array): { delta: Float32Array; sigma: number[] } {
  const delta = new Float32Array(a.length);
  const valid: number[][] = Array.from({ length: BANDS }, () => []);
  for (let i = 0; i < a.length; i++) {
    delta[i] = b[i] - a[i];
    if (!Number.isNaN(delta[i])) valid[bands[i]].push(delta[i]);
  }
  const shift = valid.map((v) => median(v.slice()));
  const sigma = valid.map((v, k) => Math.max(1.4826 * median(v.map((x) => Math.abs(x - shift[k]))), 0.01));
  for (let i = 0; i < delta.length; i++) delta[i] -= shift[bands[i]];
  return { delta, sigma };
}

const KIND_LABEL: Record<ChangeKind, string> = {
  construction: "Vegetation replaced by bare or built ground",
  vegetation_loss: "Vegetation lost",
  vegetation_gain: "Vegetation gained",
  water_change: "Water extent changed",
  new_road: "Road newly recorded",
  new_buildings: "Buildings newly recorded"
};

/** Per-pixel class: 0 none, 1 construction, 2 vegetation loss, 3 vegetation gain, 4 water. */
export function classify(before: Epoch, after: Epoch, opt: DetectorOptions = DEFAULT_DETECTOR): { mask: Uint8Array; score: Float32Array; valid: number } {
  const bands = coverBands(before.ndvi, after.ndvi);
  const v = normalisedDifference(before.ndvi, after.ndvi, bands);
  const b = normalisedDifference(before.ndbi, after.ndbi, bands);
  const w = normalisedDifference(before.ndwi, after.ndwi, bands);
  const mask = new Uint8Array(v.delta.length);
  const score = new Float32Array(v.delta.length);
  let valid = 0;
  for (let i = 0; i < mask.length; i++) {
    if (Number.isNaN(v.delta[i]) || Number.isNaN(b.delta[i])) continue;
    valid++;
    const zv = v.delta[i] / v.sigma[bands[i]];
    const hit = (d: number, z: number) => Math.abs(d) >= opt.minDelta && Math.abs(z) >= opt.minZ;
    if (hit(w.delta[i], w.delta[i] / w.sigma[bands[i]]) && Math.max(before.ndwi[i], after.ndwi[i]) > 0.1) mask[i] = 4;
    else if (v.delta[i] < 0 && hit(v.delta[i], zv)) mask[i] = b.delta[i] >= opt.minDelta * 1.1 ? 1 : 2;
    else if (v.delta[i] > 0 && hit(v.delta[i], zv)) mask[i] = 3;
    if (mask[i]) score[i] = Math.abs(zv);
  }
  return { mask, score, valid };
}

const KINDS: ChangeKind[] = ["construction", "vegetation_loss", "vegetation_gain", "water_change"];

export function detectChanges(before: Epoch, after: Epoch, grid: Grid, sourceId: string, opt: DetectorOptions = DEFAULT_DETECTOR): { events: ChangeEvent[]; mask: Uint8Array; validShare: number } {
  const { mask, score, valid } = classify(before, after, opt);
  const { width, height, cell, left, top } = grid;
  // Construction and vegetation loss are often adjacent within one site, so group them together.
  const family = (c: number) => (c === 2 ? 1 : c);
  const seen = new Uint8Array(mask.length);
  const kept = new Uint8Array(mask.length);
  const events: ChangeEvent[] = [];
  for (let start = 0; start < mask.length; start++) {
    if (!mask[start] || seen[start]) continue;
    const fam = family(mask[start]);
    const stack = [start];
    const cells: number[] = [];
    seen[start] = 1;
    while (stack.length) {
      const i = stack.pop()!;
      cells.push(i);
      const x = i % width;
      const y = (i - x) / width;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
        const j = ny * width + nx;
        if (!seen[j] && family(mask[j]) === fam && mask[j]) { seen[j] = 1; stack.push(j); }
      }
    }
    if (cells.length < opt.minCells) continue;
    cells.sort((a, b) => a - b);
    let sx = 0, sy = 0, sz = 0, built = 0;
    const runs: ChangeEvent["cells"] = [];
    let runStart = cells[0];
    let prev = cells[0] - 1;
    const flush = (end: number) => {
      const x = runStart % width;
      const y = (runStart - x) / width;
      runs.push([left + x * cell, top - (y + 1) * cell, (end - runStart + 1) * cell, cell]);
    };
    for (const i of cells) {
      kept[i] = mask[i];
      if (i !== prev + 1 || (i % width === 0 && i !== runStart)) {
        if (prev >= runStart) flush(prev);
        runStart = i;
      }
      prev = i;
      const x = i % width;
      sx += x + 0.5;
      sy += (i - x) / width + 0.5;
      sz += Math.min(score[i], 12);
      if (mask[i] === 1) built++;
    }
    flush(prev);
    const code = fam === 1 ? (built / cells.length >= 0.5 ? 1 : 2) : fam;
    const kind = KINDS[code - 1];
    const areaHa = (cells.length * cell * cell) / 10000;
    // Confidence rises with contrast and patch size and never reaches certainty.
    const contrast = 1 - Math.exp(-(sz / cells.length) / 5);
    const size = 1 - Math.exp(-cells.length / 12);
    const center: Pt = [left + (sx / cells.length) * cell, top - (sy / cells.length) * cell];
    events.push({
      id: `chg-${before.date}-${after.date}-${start}`, kind, from: before.date, to: after.date,
      areaHa: Math.round(areaHa * 100) / 100, confidence: Math.round(Math.min(0.95, contrast * (0.55 + 0.45 * size)) * 100) / 100,
      center: [Math.round(center[0]), Math.round(center[1])], cells: runs, sourceId, detail: KIND_LABEL[kind]
    });
  }
  events.sort((a, b) => (b.areaHa ?? 0) - (a.areaHa ?? 0));
  return { events, mask: kept, validShare: valid / mask.length };
}
