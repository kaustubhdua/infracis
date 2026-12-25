import type { Intervention, Pt, Scenario, Site } from "./types";

const num = (v: unknown, lo: number, hi: number): v is number => typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi;
const pt = (v: unknown): v is Pt => Array.isArray(v) && v.length === 2 && v.every((x) => num(x, -20000, 20000));
const ids = (v: unknown): v is string[] => Array.isArray(v) && v.length > 0 && v.length <= 50 && v.every((x) => typeof x === "string" && x.length <= 80);

export function isIntervention(v: unknown): v is Intervention {
  if (!v || typeof v !== "object") return false;
  const i = v as Record<string, unknown>;
  switch (i.type) {
    case "road_closure": return ids(i.roadIds);
    case "new_road": return pt(i.from) && pt(i.to) && num(i.speedKmh, 5, 120);
    case "access_change": return ids(i.roadIds) && (i.mode === "slow" || i.mode === "one_way") && num(i.speedKmh, 3, 120);
    case "industrial_expansion": return typeof i.facilityId === "string" && num(i.metres, 0, 3000);
    case "drainage_failure": return ids(i.drainIds) && num(i.remaining, 0, 1);
    case "rainfall": return num(i.mmPerHour, 0, 300) && num(i.hours, 0.25, 24);
    case "construction": return pt(i.at) && num(i.radiusM, 20, 1000);
    case "transit_disruption": return ids(i.ids);
    default: return false;
  }
}

export function isScenario(v: unknown): v is Scenario {
  if (!v || typeof v !== "object") return false;
  const s = v as Record<string, unknown>;
  return typeof s.id === "string" && typeof s.name === "string" && s.name.length <= 120 && Array.isArray(s.interventions) && s.interventions.length <= 10 && s.interventions.every(isIntervention);
}

export function isSite(v: unknown): v is Site {
  if (!v || typeof v !== "object") return false;
  const s = v as Record<string, unknown>;
  return typeof s.id === "string" && typeof s.name === "string" && s.name.length <= 80 && pt(s.at);
}
