import { HISTORICAL_EVENTS, PASS, type HistoricalEvent } from "./historical-events";
import { satelliteChange } from "./sentinel";

export interface HistoricalResult {
  event: HistoricalEvent; status: "found" | "missed" | "quiet" | "false_alarm" | "no_image";
  from: string | null; to: string | null; matchedHa: number; flaggedShare: number; note: string;
}

const RADIUS = 2000;

/** Runs the detector on real imagery for each documented event. Needs network access. */
export async function checkHistoricalEvents(): Promise<HistoricalResult[]> {
  const out: HistoricalResult[] = [];
  for (const event of HISTORICAL_EVENTS) {
    try {
      const r = await satelliteChange(event, RADIUS, event.from, event.to);
      const matched = r.events.filter((e) => event.expected.includes(e.kind) && Math.hypot(...e.center) <= PASS.withinM).reduce((s, e) => s + (e.areaHa ?? 0), 0);
      const flagged = r.events.reduce((s, e) => s + (e.areaHa ?? 0), 0) / ((4 * RADIUS * RADIUS) / 10000) / r.validShare;
      const status = event.role === "control" ? (flagged < PASS.controlShare ? "quiet" : "false_alarm") : matched >= PASS.minHa ? "found" : "missed";
      out.push({ event, status, from: r.from, to: r.to, matchedHa: Math.round(matched * 10) / 10, flaggedShare: Math.round(flagged * 10000) / 10000, note: `Scenes ${r.scenes.join(" and ")}` });
    } catch (e) {
      out.push({ event, status: "no_image", from: null, to: null, matchedHa: 0, flaggedShare: 0, note: e instanceof Error ? e.message : "failed" });
    }
  }
  return out;
}
