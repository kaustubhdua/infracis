import type { MetricKey, SimulationResult, SiteOutcome } from "./types";

export type Weights = Record<MetricKey, number>;
export type Judge = "typical" | "bad";

export const DEFAULT_WEIGHTS: Weights = { hospital: 3, school: 2, transit: 2, flood: 3, power: 1, industry: 2 };

/** Where loss starts and where it reaches its maximum of 1. Shown in the interface. */
export const LOSS_SCALE: Record<MetricKey, { none: number; full: number; text: string }> = {
  hospital: { none: 5, full: 25, text: "None up to 5 min, full at 25 min or cut off" },
  school: { none: 3, full: 18, text: "None up to 3 min, full at 18 min or cut off" },
  transit: { none: 5, full: 25, text: "None up to 5 min on foot, full at 25 min or no service" },
  flood: { none: 0, full: 30, text: "Full at 30 cm" },
  power: { none: 0, full: 1, text: "Share of runs" },
  industry: { none: 1000, full: 0, text: "None beyond 1,000 m, full at the boundary" }
};

export function metricLoss(key: MetricKey, outcome: SiteOutcome, judge: Judge): number | null {
  const s = outcome.metrics[key];
  if (!s) return null;
  const v = key === "power" ? s.share : judge === "typical" ? s.p50 : key === "industry" ? s.p10 : s.p90;
  if (!Number.isFinite(v)) return 1;
  const { none, full } = LOSS_SCALE[key];
  return Math.max(0, Math.min(1, (v - none) / (full - none)));
}

export interface RegretCell { siteId: string; loss: number; regret: number; parts: Array<{ key: MetricKey; loss: number; weight: number }> }
export interface RegretRow { scenarioId: string; cells: RegretCell[]; bestSiteId: string | null }
export interface RegretTable {
  rows: RegretRow[];
  worst: Record<string, { regret: number; scenarioId: string }>;
  average: Record<string, number>;
  /** Site with the smallest worst-case regret, or null when the gap is too small to call. */
  robustSiteId: string | null;
  gap: number;
  flips: string[];
}

export function siteLoss(o: SiteOutcome, others: SiteOutcome[], w: Weights, judge: Judge): Omit<RegretCell, "regret"> {
  const parts: RegretCell["parts"] = [];
  for (const key of Object.keys(w) as MetricKey[]) {
    // A measure counts only when every location has it, so missing data never favours one side.
    if (w[key] <= 0 || others.some((x) => !x.metrics[key])) continue;
    parts.push({ key, loss: metricLoss(key, o, judge)!, weight: w[key] });
  }
  const total = parts.reduce((s, p) => s + p.weight, 0);
  return { siteId: o.siteId, parts, loss: total ? parts.reduce((s, p) => s + p.loss * p.weight, 0) / total : 0 };
}

const CLOSE = 0.03;

function table(results: SimulationResult[], w: Weights, judge: Judge): Omit<RegretTable, "flips"> {
  const rows: RegretRow[] = results.map((r) => {
    const cells = r.outcome.map((o) => siteLoss(o, r.outcome, w, judge));
    const best = Math.min(...cells.map((c) => c.loss));
    const withRegret = cells.map((c) => ({ ...c, regret: c.loss - best }));
    const ordered = [...cells].sort((a, b) => a.loss - b.loss);
    return { scenarioId: r.scenarioId, cells: withRegret, bestSiteId: ordered.length > 1 && ordered[1].loss - ordered[0].loss < CLOSE ? null : ordered[0]?.siteId ?? null };
  });
  const worst: RegretTable["worst"] = {};
  const average: RegretTable["average"] = {};
  for (const row of rows) for (const c of row.cells) {
    if (!worst[c.siteId] || c.regret > worst[c.siteId].regret) worst[c.siteId] = { regret: c.regret, scenarioId: row.scenarioId };
    average[c.siteId] = (average[c.siteId] ?? 0) + c.regret / rows.length;
  }
  const ranked = Object.entries(worst).sort((a, b) => a[1].regret - b[1].regret);
  const gap = ranked.length > 1 ? ranked[1][1].regret - ranked[0][1].regret : 0;
  return { rows, worst, average, robustSiteId: gap >= CLOSE ? ranked[0][0] : null, gap };
}

/** Minimax-regret comparison. No scenario is given a probability. */
export function regretTable(results: SimulationResult[], w: Weights, judge: Judge, label: (key: MetricKey) => string, siteName: (id: string) => string): RegretTable {
  const now = table(results, w, judge);
  const flips: string[] = [];
  if (now.robustSiteId) {
    for (const key of Object.keys(w) as MetricKey[]) {
      for (const level of [0, 1, 2, 3, 4, 5].sort((a, b) => Math.abs(a - w[key]) - Math.abs(b - w[key]))) {
        if (level === w[key]) continue;
        const alt = table(results, { ...w, [key]: level }, judge);
        if (alt.robustSiteId !== now.robustSiteId) {
          flips.push(`${label(key)} at ${level} instead of ${w[key]}: ${alt.robustSiteId ? `${siteName(alt.robustSiteId)} leads` : "too close to call"}`);
          break;
        }
      }
    }
  }
  return { ...now, flips };
}
