import { normal, seeded } from "./random";
import { dist } from "./geometry";
import type { Claim, Dependency, Entity, Pt, Site, Source } from "./types";

/**
 * Vellmoor: a wholly fictional district used for the demonstration.
 * Nothing here describes a real place. It has no latitude or longitude on purpose.
 */
const K = 1.6;
const NODES: Record<string, Pt> = {
  N1: [400, 1500], N2: [900, 1450], N3: [1300, 1500], N4: [1700, 1550], N5: [2100, 1500], N6: [2700, 1550],
  N7: [400, 2000], N8: [900, 1950], N9: [1300, 1950], N10: [1700, 1950], N11: [2100, 2000], N12: [2700, 2050],
  S1: [400, 950], S2: [800, 950], S3: [1300, 900], S4: [1700, 950], S5: [2100, 950], S6: [2700, 900],
  T1: [400, 400], T2: [800, 350], T3: [1300, 400], T4: [1700, 400], T5: [2200, 450], T6: [2700, 450]
};
const at = (id: string): Pt => [NODES[id][0] * K, NODES[id][1] * K];

const STREETS: Array<[string, number, string, string[][]]> = [
  ["Weir Road", 45, "primary", [["N1", "N2"], ["N2", "N3"], ["N3", "N4"], ["N4", "N5"], ["N5", "N6"]]],
  ["Mill Lane", 38, "secondary", [["S1", "S2"], ["S2", "S3"], ["S3", "S4"], ["S4", "S5"], ["S5", "S6"]]],
  ["Quarry Road", 32, "secondary", [["T1", "T2"], ["T2", "T3"], ["T3", "T4"], ["T4", "T5"], ["T5", "T6"]]],
  ["Hospital Road", 38, "secondary", [["N9", "N10"], ["N10", "N11"], ["N11", "N12"]]],
  ["West Bridge", 40, "primary", [["S2", "N2"]]],
  ["East Bridge", 40, "primary", [["S5", "N5"]]],
  ["Alder Street", 26, "local", [["N1", "N7"], ["N7", "N8"], ["N2", "N8"]]],
  ["Station Street", 28, "local", [["N3", "N9"], ["N4", "N10"]]],
  ["Garth Street", 28, "local", [["N5", "N11"], ["N6", "N12"]]],
  ["Chapel Street", 28, "local", [["S1", "T1"], ["S2", "T2"], ["S3", "T3"]]],
  ["Foundry Street", 30, "local", [["S4", "T4"], ["S5", "T5"], ["S6", "T6"]]]
];

const RIVER: Pt[] = [[0, 1240], [450, 1270], [850, 1200], [1300, 1190], [1750, 1240], [2150, 1225], [2700, 1180], [3200, 1210]]
  .map(([x, y]) => [x * K, y * K]);

const src = (id: string, name: string, reliability: number, note: string): Source =>
  ({ id, name, url: null, license: "Fictional demonstration data", reliability, fictional: true, note });

export const DISTRICT_SOURCES: Source[] = [
  src("V-ROADS", "Vellmoor road register", 0.92, "Annual surveyed register of public roads."),
  src("V-SPEED", "Vellmoor floating-vehicle speeds", 0.8, "Median off-peak speeds from a vehicle sample."),
  src("V-DRAIN", "Vellmoor drainage asset survey", 0.88, "Full pipe survey. Not repeated since 2021."),
  src("V-RESID", "Riverside residents' drainage log", 0.45, "Volunteer observations of standing water and silt. Not instrumented."),
  src("V-GRID", "Vellmoor power distribution diagram", 0.75, "Schematic supply areas. Switching arrangements are not shown."),
  src("V-BUS", "Vellmoor transit timetable", 0.95, "Published stops and routes."),
  src("V-FAC", "Vellmoor facility directory", 0.9, "Hospitals and schools confirmed by phone."),
  src("V-PLAN", "Eastmill planning notice", 0.7, "Proposal under consultation. Not approved."),
  src("V-LAND", "Vellmoor land and building map", 0.85, "Building outlines, parks and water."),
  src("V-SAT", "Synthetic multispectral imagery", 0.85, "Generated 20 m rasters with known changes, used to exercise the detector.")
];

export interface District {
  entities: Entity[];
  recorded: Dependency[];
  claims: Claim[];
  sites: Site[];
  extent: [number, number, number, number];
}

const box = (cx: number, cy: number, w: number, h: number): Entity["geom"] => ({
  type: "Polygon",
  coordinates: [[[cx - w / 2, cy - h / 2], [cx + w / 2, cy - h / 2], [cx + w / 2, cy + h / 2], [cx - w / 2, cy + h / 2], [cx - w / 2, cy - h / 2]]]
});

export function buildDistrict(): District {
  const entities: Entity[] = [];
  const claims: Claim[] = [];
  const recorded: Dependency[] = [];
  const add = (e: Entity) => { entities.push(e); return e; };
  const claim = (entityId: string, attribute: Claim["attribute"], value: Claim["value"], unit: string, sourceId: string, observedAt: string, coverage = 1, note?: string) =>
    claims.push({ id: `${entityId}:${attribute}:${sourceId}`, entityId, attribute, value, unit, sourceId, observedAt, coverage, note });
  const link = (from: string, to: string, relation: Dependency["relation"], sourceId: string, confidence: number, rule: string) =>
    recorded.push({ id: `${from}>${relation}>${to}`, from, to, relation, method: "recorded", confidence, distanceM: null, sourceId, rule });

  for (const [name, speed, cls, legs] of STREETS) {
    for (const [a, b] of legs) {
      const id = `road-${a}-${b}`;
      const p = at(a);
      const q = at(b);
      // A slight bend keeps segment lengths honest without changing the topology.
      const bend = ((a.charCodeAt(a.length - 1) * 7 + b.charCodeAt(b.length - 1) * 13) % 5 - 2) * 9;
      const len = dist(p, q);
      const mid: Pt = [(p[0] + q[0]) / 2 - ((q[1] - p[1]) / len) * bend, (p[1] + q[1]) / 2 + ((q[0] - p[0]) / len) * bend];
      add({ id, kind: "road", name, geom: { type: "LineString", coordinates: [p, mid, q] }, attrs: { class: cls }, sourceId: "V-ROADS", observedAt: "2026-02-10" });
      claim(id, "speed_kmh", speed, "km/h", "V-SPEED", cls === "local" ? "2024-05-01" : "2026-05-01");
    }
  }

  add({ id: "river-vell", kind: "water", name: "River Vell", geom: { type: "LineString", coordinates: RIVER }, attrs: { widthM: 70 }, sourceId: "V-LAND", observedAt: "2025-04-01" });

  const drain = (id: string, name: string, line: Pt[], cap: number, runoff: number, ha: number, pond: number, center: Pt, radius: number, to: string | null, low: Pt = line[line.length - 1]) => {
    add({
      id, kind: "drain", name, geom: { type: "LineString", coordinates: line },
      attrs: { lowPoint: low, pondRadius: Math.round(Math.sqrt(pond / Math.PI)), catchmentCenter: center, catchmentRadius: radius },
      sourceId: "V-DRAIN", observedAt: "2021-06-15"
    });
    claim(id, "capacity_m3s", cap, "m³/s", "V-DRAIN", "2021-06-15", 1, "Full-bore capacity from surveyed pipe size and fall.");
    claim(id, "runoff_coefficient", runoff, "", "V-DRAIN", "2021-06-15", 1, "Derived from 2021 surface types.");
    claim(id, "catchment_ha", ha, "ha", "V-DRAIN", "2021-06-15");
    claim(id, "pond_area_m2", pond, "m²", "V-DRAIN", "2021-06-15", 0.8, "Read from 1 m contours.");
    if (to) link(id, to, "discharges_to", "V-DRAIN", 0.95, "Surveyed pipe connection");
  };
  const off = (p: Pt, dx: number, dy: number): Pt => [p[0] + dx, p[1] + dy];
  const n2 = at("N2");
  const n3 = at("N3");
  drain("drain-meadow", "Meadow drain", [off(at("N8"), 25, -40), off(n2, 25, 45), off(n2, 160, 20)], 1.5, 0.38, 24, 7000, [1280, 2760], 420, "drain-underpass", off(n2, 14, 12));
  drain("drain-station", "Station drain", [off(at("N10"), -60, 20), off(at("N9"), 20, 20), off(n3, 20, 120)], 1.7, 0.6, 15, 6500, [2300, 2850], 380, "drain-underpass");
  drain("drain-underpass", "Weir Road underpass drain", [off(n3, 20, 110), off(n3, 0, 12), off(n3, -20, -60)], 3.6, 0.72, 8, 5200, [n3[0], n3[1]], 200, "outfall-weir", off(n3, 0, 8));
  drain("outfall-weir", "Weir outfall", [off(n3, -20, -60), off(n3, -30, -330)], 5.2, 0.4, 3, 4000, [n3[0], n3[1] - 250], 120, "river-vell");
  drain("drain-foundry", "Foundry drain", [off(at("T4"), 40, 60), off(at("S4"), 40, -40), off(at("S5"), -120, -30)], 2.9, 0.62, 16, 6000, [2950, 1100], 420, "outfall-east");
  drain("outfall-east", "East outfall", [off(at("S5"), -120, -30), off(at("S5"), -60, 330)], 3.4, 0.5, 5, 4500, [3330, 1700], 180, "river-vell");
  drain("drain-quarry", "Quarry Road drain", [off(at("T2"), 60, 30), off(at("T3"), 0, 30), off(at("S3"), 30, -60)], 1.6, 0.45, 14, 6500, [1750, 900], 380, "drain-foundry");
  claim("drain-underpass", "capacity_m3s", 2.0, "m³/s", "V-RESID", "2025-09-20", 0.7, "Residents estimate the pipe is about half blocked with silt.");

  const util = (id: string, name: string, p: Pt, feeds: string[]) => {
    add({ id, kind: "utility", name, geom: { type: "Point", coordinates: p }, attrs: { type: "substation" }, sourceId: "V-GRID", observedAt: "2023-03-01" });
    for (const f of feeds) {
      link(id, f, "supplies", "V-GRID", 0.85, "Shown on the supply diagram");
      claim(f, "supply_link", id, "", "V-GRID", "2023-03-01");
    }
  };
  util("sub-weir", "Weir substation", off(n3, 20, -12), ["hospital-vell", "station-central", "school-north"]);
  util("sub-foundry", "Foundry substation", off(at("S4"), 90, 70), ["school-south", "works-eastmill"]);

  add({ id: "hospital-vell", kind: "hospital", name: "Vell General Hospital", geom: box(at("N10")[0] + 95, at("N10")[1] + 85, 130, 100), attrs: { emergency: true }, sourceId: "V-FAC", observedAt: "2026-06-01" });
  add({ id: "school-north", kind: "school", name: "Northgate School", geom: box(at("N9")[0] + 80, at("N9")[1] + 80, 90, 80), attrs: {}, sourceId: "V-FAC", observedAt: "2026-06-01" });
  add({ id: "school-south", kind: "school", name: "Mill Lane School", geom: box(at("S3")[0] - 80, at("S3")[1] - 75, 90, 80), attrs: {}, sourceId: "V-FAC", observedAt: "2026-06-01" });

  const stop = (id: string, name: string, p: Pt, routes: string[]) => {
    add({ id, kind: "transit_stop", name, geom: { type: "Point", coordinates: p }, attrs: {}, sourceId: "V-BUS", observedAt: "2026-09-01" });
    for (const r of routes) link(r, id, "serves", "V-BUS", 0.95, "Listed in the timetable");
  };
  const route = (id: string, name: string, roads: string[]) => {
    add({ id, kind: "transit_route", name, geom: { type: "LineString", coordinates: roads.flatMap((r) => entities.find((e) => e.id === r)!.geom.coordinates as Pt[]) }, attrs: {}, sourceId: "V-BUS", observedAt: "2026-09-01" });
    claim(id, "service_running", true, "", "V-BUS", "2026-09-01");
    for (const r of roads) link(r, id, "carries", "V-BUS", 0.95, "Route runs along this road");
  };
  route("bus-4", "Bus 4 Weir Road", ["road-N1-N2", "road-N2-N3", "road-N3-N4", "road-N4-N5"]);
  route("bus-7", "Bus 7 Quarry", ["road-T2-T3", "road-S3-T3", "road-S3-S4", "road-S4-S5", "road-S5-N5", "road-N4-N5"]);
  stop("stop-weir", "Weir Road stop", off(n2, 190, 30), ["bus-4"]);
  stop("stop-quarry", "Quarry Road stop", off(at("T3"), 190, 16), ["bus-7"]);
  stop("stop-mill", "Mill Lane stop", off(at("S4"), -120, 16), ["bus-7"]);
  stop("station-central", "Vellmoor Central", off(at("N4"), -40, 60), ["bus-4", "bus-7"]);

  add({ id: "works-eastmill", kind: "industrial", name: "Eastmill Works", geom: box(3560, 1060, 420, 300), attrs: { bufferM: 500 }, sourceId: "V-LAND", observedAt: "2025-04-01" });
  claim("works-eastmill", "expansion_plan_m", 600, "m", "V-PLAN", "2026-07-15", 1, "Proposed westward extension of the site boundary.");
  add({ id: "park-alder", kind: "green", name: "Alder Meadow", geom: box(1290, 2760, 330, 260), attrs: { catchmentRadius: 200 }, sourceId: "V-LAND", observedAt: "2022-05-01" });
  add({ id: "park-quarry", kind: "green", name: "Quarry Common", geom: box(1700, 1000, 300, 260), attrs: { catchmentRadius: 200 }, sourceId: "V-LAND", observedAt: "2025-04-01" });

  // Buildings line both sides of each street, clear of water, parks and other facilities.
  const rand = seeded(20261);
  const blocked = entities.filter((e) => e.geom.type === "Polygon");
  let n = 0;
  for (const road of entities.filter((e) => e.kind === "road" && !e.name.includes("Bridge"))) {
    const [a, , b] = road.geom.coordinates as Pt[];
    const len = dist(a, b);
    const ux = (b[0] - a[0]) / len;
    const uy = (b[1] - a[1]) / len;
    for (let s = 60; s < len - 50; s += 58) {
      for (const side of [-1, 1]) {
        if (rand() < 0.28) continue;
        const setback = 34 + rand() * 8;
        const cx = a[0] + ux * s - uy * side * setback;
        const cy = a[1] + uy * s + ux * side * setback;
        const clash = blocked.some((e) => {
          const ring = e.geom.coordinates[0] as Pt[];
          return cx > ring[0][0] - 25 && cx < ring[1][0] + 25 && cy > ring[0][1] - 25 && cy < ring[2][1] + 25;
        });
        if (clash) continue;
        const w = 20 + rand() * 14;
        const h = 14 + rand() * 8;
        const corner = (dx: number, dy: number): Pt => [Math.round((cx + ux * dx - uy * dy) * 10) / 10, Math.round((cy + uy * dx + ux * dy) * 10) / 10];
        add({
          id: `b${++n}`, kind: "building", name: `Building ${n}`,
          geom: { type: "Polygon", coordinates: [[corner(-w / 2, -h / 2), corner(w / 2, -h / 2), corner(w / 2, h / 2), corner(-w / 2, h / 2), corner(-w / 2, -h / 2)]] },
          attrs: { frontsRoad: road.id }, sourceId: "V-LAND", observedAt: "2025-04-01"
        });
      }
    }
  }

  return {
    entities, recorded, claims,
    sites: [
      { id: "A", name: "Alder Court", at: off(n2, -110, 48), description: "Riverside flats close to the station and hospital." },
      { id: "B", name: "Quarry Rise", at: off(at("T3"), -150, -48), description: "Hillside terraces south of the river, further out." }
    ],
    extent: [380, 380, 4580, 3480]
  };
}

/** Shifts every vertex, as a poor survey would. Shared vertices move independently, breaking exact joins. */
export function jitter(entities: Entity[], sigmaM: number, seed: number): Entity[] {
  const rand = seeded(seed);
  const move = (p: Pt): Pt => [p[0] + normal(rand) * sigmaM, p[1] + normal(rand) * sigmaM];
  return entities.map((e) => {
    if (e.geom.type === "Point") return { ...e, geom: { type: "Point", coordinates: move(e.geom.coordinates) } };
    if (e.geom.type === "LineString") return { ...e, geom: { type: "LineString", coordinates: e.geom.coordinates.map(move) } };
    const ring = e.geom.coordinates[0].slice(0, -1).map(move);
    return { ...e, geom: { type: "Polygon", coordinates: [[...ring, ring[0]]] } };
  });
}
