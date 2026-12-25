import { detectChanges } from "./change";
import { DEMO_GRID, syntheticEpochs } from "./change-demo";
import { EvidenceBook } from "./evidence";
import { DEMO_SCENARIOS } from "./presets";
import { quantile } from "./random";
import { simulate } from "./simulate";
import type { AreaBundle, Dependency, MetricKey, Scenario } from "./types";
import type { HistoricalResult } from "./historical";

export interface PrecisionRecall { precision: number; recall: number; found: number; expected: number }

export function compareSets(found: Set<string>, truth: Set<string>): PrecisionRecall {
  let hit = 0;
  found.forEach((x) => { if (truth.has(x)) hit++; });
  return { precision: found.size ? hit / found.size : 1, recall: truth.size ? hit / truth.size : 1, found: found.size, expected: truth.size };
}

export interface ChangeAccuracy { noise: number; precision: number; recall: number }

/** Pixel-level accuracy on synthetic imagery, where the true changes are known exactly. */
export function changeAccuracy(noises = [0.02, 0.035, 0.06, 0.09]): ChangeAccuracy[] {
  return noises.map((noise) => {
    let tp = 0, fp = 0, fn = 0;
    for (const seed of [3, 17, 91]) {
      const { epochs, truth } = syntheticEpochs(seed, noise);
      for (const [a, b] of [[0, 1], [1, 2], [2, 3]]) {
        const { mask } = detectChanges(epochs[a], epochs[b], DEMO_GRID, "V-SAT");
        const t = truth(a, b);
        for (let i = 0; i < t.length; i++) { if (mask[i] && t[i]) tp++; else if (mask[i]) fp++; else if (t[i]) fn++; }
      }
    }
    return { noise, precision: tp / (tp + fp || 1), recall: tp / (tp + fn || 1) };
  });
}

export interface Calibration {
  /** How much larger the simulated world's errors are than the engine assumes. */
  errorScale: number;
  /** Share of true travel times inside the stated 10–90% range. Target 0.8. */
  coverage: number;
  /** Mean squared error of stated run shares against what happened. */
  brier: number;
  bins: Array<{ stated: number; happened: number; n: number }>;
}

/**
 * Tests the engine against simulated worlds whose errors may be larger than it assumes.
 * This measures internal calibration. It is not evidence of accuracy in a real city.
 */
export function calibration(bundle: AreaBundle, asOf: string, scales = [1, 1.5, 2]): Calibration[] {
  const rains = [30, 40, 50, 60, 70, 80];
  const runs = (s: Scenario, seed: number, errorScale: number) => {
    const values = new Map<string, number[]>();
    simulate(bundle, s, bundle.sites, { asOf, draws: 120, seed, errorScale, onRun: (site, metric, v) => { const k = `${site}|${metric}`; const l = values.get(k); if (l) l.push(v); else values.set(k, [v]); } });
    return values;
  };
  const events: Array<{ metric: MetricKey; hit: (v: number) => boolean }> = [
    { metric: "hospital", hit: (v) => !Number.isFinite(v) }, { metric: "flood", hit: (v) => v >= 10 },
    { metric: "power", hit: (v) => v > 0 }, { metric: "transit", hit: (v) => v > 15 }
  ];
  return scales.map((errorScale) => {
    let inside = 0, total = 0, sq = 0, n = 0;
    const bins = Array.from({ length: 5 }, () => ({ stated: 0, happened: 0, n: 0 }));
    for (const mm of rains) {
      const s: Scenario = { id: `r${mm}`, name: "", interventions: [{ type: "rainfall", mmPerHour: mm, hours: 1 }] };
      const stated = runs(s, 11, 1);
      const actual = runs(s, 977, errorScale);
      for (const site of bundle.sites) {
        const said = [...(stated.get(`${site.id}|hospital`) ?? [])].sort((a, b) => a - b);
        const [lo, hi] = [quantile(said, 0.1), quantile(said, 0.9)];
        for (const v of actual.get(`${site.id}|hospital`) ?? []) { total++; if (v >= lo && v <= hi) inside++; }
        for (const e of events) {
          const p = (stated.get(`${site.id}|${e.metric}`) ?? []).filter(e.hit).length / 120;
          const truth = actual.get(`${site.id}|${e.metric}`) ?? [];
          const rate = truth.filter(e.hit).length / truth.length;
          sq += rate * (1 - p) ** 2 + (1 - rate) * p ** 2;
          n++;
          const b = bins[Math.min(4, Math.floor(p * 5))];
          b.stated += p; b.happened += rate; b.n++;
        }
      }
    }
    return { errorScale, coverage: inside / total, brier: sq / n, bins: bins.filter((b) => b.n).map((b) => ({ stated: b.stated / b.n, happened: b.happened / b.n, n: b.n })) };
  });
}

export function timing(bundle: AreaBundle, asOf: string, scenarios = DEMO_SCENARIOS): { median: number; slowest: number; runs: number } {
  const ms: number[] = [];
  for (let i = 0; i < 3; i++) for (const s of scenarios) { const t = performance.now(); simulate(bundle, s, bundle.sites, { asOf }); ms.push(performance.now() - t); }
  ms.sort((a, b) => a - b);
  return { median: quantile(ms, 0.5), slowest: ms[ms.length - 1], runs: ms.length };
}

export function freshness(book: EvidenceBook) {
  const all = book.all();
  const ages = all.map((s) => s.ageDays).sort((a, b) => a - b);
  const share = (g: string) => all.filter((s) => s.grade === g).length / (all.length || 1);
  return { records: all.length, medianAgeDays: quantile(ages, 0.5), oldestDays: ages[ages.length - 1] ?? 0, strong: share("strong"), usable: share("usable"), weak: share("weak") };
}

export interface SavedEvaluation {
  ranAt: string;
  graph: Array<{ noiseM: number; relation: Dependency["relation"]; result: PrecisionRecall }>;
  database: { features: number; links: number; inferMs: number; usesIndex: boolean };
  change: ChangeAccuracy[];
  calibration: Calibration[];
  historical: HistoricalResult[];
  routing: Array<{ place: string; pairs: number; medianTimeError: number; medianDistanceError: number; unreachable: number }>;
}
