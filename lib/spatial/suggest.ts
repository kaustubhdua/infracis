import { centerOf, dist } from "./geometry";
import type { AreaBundle, Intervention, Scenario, SimulationResult, Site } from "./types";

const RANK = ["motorway", "trunk", "primary", "secondary", "tertiary", "unclassified", "residential", "living_street"];

/** Starting scenarios for a real place, built only from features that are actually mapped there. */
export function suggestScenarios(bundle: AreaBundle, sites: Site[], today: SimulationResult): Scenario[] {
  const entity = new Map(bundle.entities.map((e) => [e.id, e]));
  const out: Scenario[] = [];
  const add = (name: string, interventions: Intervention[]) => {
    if (!out.some((s) => s.name === name)) out.push({ id: `auto-${out.length}`, name, interventions });
  };
  for (const o of today.baseline) {
    const roads = [...new Set(o.routeRoads)].map((id) => entity.get(id)).filter((e) => e !== undefined);
    const main = [...roads].sort((a, b) => RANK.indexOf(String(a.attrs.class)) - RANK.indexOf(String(b.attrs.class)))[0];
    const site = sites.find((s) => s.id === o.siteId);
    if (!main || !site) continue;
    const ids = roads.filter((r) => r.name === main.name && r.attrs.class === main.attrs.class).map((r) => r.id).slice(0, 50);
    add(`${main.name === "Unnamed road" ? `Main road to hospital from ${site.name}` : main.name} closes`, [{ type: "road_closure", roadIds: ids }]);
  }
  for (const s of sites) {
    const stop = bundle.entities.filter((e) => e.kind === "transit_stop").sort((a, b) => dist(centerOf(a.geom), s.at) - dist(centerOf(b.geom), s.at))[0];
    if (stop) add(`${stop.name === "Stop" ? `Stop nearest ${s.name}` : stop.name} withdrawn`, [{ type: "transit_disruption", ids: [stop.id] }]);
  }
  const works = bundle.entities.find((e) => e.kind === "industrial");
  if (works) add(`${works.name} grows 300 m`, [{ type: "industrial_expansion", facilityId: works.id, metres: 300 }]);
  if (sites[0]) add(`Building site beside ${sites[0].name}`, [{ type: "construction", at: sites[0].at, radiusM: 200 }]);
  return out;
}


/** Plain description of one change, used in cards, reports and the comparison table. */
export function describe(i: Intervention, bundle: AreaBundle): string {
  const names = (ids: string[]) => {
    const n = [...new Set(ids.map((id) => bundle.entities.find((e) => e.id === id)?.name ?? id))];
    return n.length === 0 ? "nothing chosen yet" : n.length <= 2 ? n.join(" and ") : `${n.slice(0, 2).join(", ")} and ${n.length - 2} more`;
  };
  switch (i.type) {
    case "road_closure": return `Closed: ${names(i.roadIds)}`;
    case "new_road": return `New road, ${Math.round(dist(i.from, i.to))} m at ${i.speedKmh} km/h`;
    case "access_change": return i.mode === "one_way" ? `One-way: ${names(i.roadIds)}` : `Slowed to ${i.speedKmh} km/h: ${names(i.roadIds)}`;
    case "industrial_expansion": return `${names([i.facilityId])} grows ${i.metres} m`;
    case "drainage_failure": return `${names(i.drainIds)} at ${Math.round(i.remaining * 100)}% capacity`;
    case "rainfall": return `${i.mmPerHour} mm/h of rain for ${i.hours} h`;
    case "construction": return `Building site, ${i.radiusM} m radius`;
    case "transit_disruption": return `Out of service: ${names(i.ids)}`;
  }
}

export const formatDate = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
