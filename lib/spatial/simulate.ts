import { speedAtDepth } from "./assumptions";
import { EvidenceBook, existenceClaim, type EvidenceStatus } from "./evidence";
import { centerOf, dist, distanceTo } from "./geometry";
import { anchor, costTo, nearestNode, networkFor, shortest, trace, withEdge, type Anchor, type Network } from "./network";
import { normal, quantile, seeded } from "./random";
import type {
  AreaBundle, ChainStep, Consequence, Dependency, Entity, Intervention, MetricKey, Pt, RoadState,
  Scenario, SimulationResult, Site, SiteOutcome, Spread
} from "./types";

export interface SimulateOptions {
  asOf: string;
  draws?: number;
  seed?: number;
  /** Evaluation only: multiplies every sampled error, to test the engine against a noisier world. */
  errorScale?: number;
  /** Evaluation only: receives the raw scenario value of every run. */
  onRun?: (siteId: string, metric: MetricKey, value: number) => void;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

const IMPASSABLE = 0.3;
const WET = 0.05;
const WALK_KMH = 4.8;
const MAX_POND = 1.2;

export const spread = (values: number[], holds: (v: number) => boolean): Spread => {
  const s = [...values].sort((a, b) => a - b);
  return { p10: quantile(s, 0.1), p50: quantile(s, 0.5), p90: quantile(s, 0.9), share: values.filter(holds).length / (values.length || 1) };
};

/** Everything about the area that does not depend on the scenario or on chance. */
class Model {
  readonly entity = new Map<string, Entity>();
  readonly deps = new Map<string, Dependency[]>();
  readonly incoming = new Map<string, Dependency[]>();
  readonly drains: Entity[];
  readonly net: Network;
  readonly book: EvidenceBook;

  constructor(readonly bundle: AreaBundle, asOf: string) {
    for (const e of bundle.entities) this.entity.set(e.id, e);
    for (const d of bundle.dependencies) {
      this.deps.set(d.from, [...(this.deps.get(d.from) ?? []), d]);
      this.incoming.set(d.to, [...(this.incoming.get(d.to) ?? []), d]);
    }
    this.book = new EvidenceBook(bundle, asOf);
    this.net = networkFor(bundle);
    this.drains = this.orderDrains(bundle.entities.filter((e) => e.kind === "drain"));
  }

  from(id: string, relation: Dependency["relation"]) { return (this.deps.get(id) ?? []).filter((d) => d.relation === relation); }
  to(id: string, relation: Dependency["relation"]) { return (this.incoming.get(id) ?? []).filter((d) => d.relation === relation); }
  of(kind: Entity["kind"]) { return this.bundle.entities.filter((e) => e.kind === kind); }
  name(id: string) { return this.entity.get(id)?.name ?? id; }

  /** Upstream before downstream; any cycle in bad data is cut rather than looped. */
  private orderDrains(drains: Entity[]): Entity[] {
    const done = new Set<string>();
    const order: Entity[] = [];
    const visit = (d: Entity, path: Set<string>) => {
      if (done.has(d.id) || path.has(d.id)) return;
      path.add(d.id);
      for (const up of this.to(d.id, "discharges_to")) {
        const e = this.entity.get(up.from);
        if (e?.kind === "drain") visit(e, path);
      }
      done.add(d.id);
      order.push(d);
    };
    drains.forEach((d) => visit(d, new Set()));
    return order;
  }

  /** Drains that carry enough recorded information to be simulated. */
  readonly modelled = (d: Entity) => (["capacity_m3s", "runoff_coefficient", "catchment_ha", "pond_area_m2"] as const).every((a) => this.book.claims(d.id, a).length > 0);
}

interface DrainDraw { capacity: number; runoff: number; claim: string }
interface World {
  speed: Float64Array;
  drains: Map<string, DrainDraw>;
  link: (d: Dependency) => boolean;
  trip: number;
  works: number;
}

function pick(claims: EvidenceStatus[], u: number): EvidenceStatus {
  const total = claims.reduce((s, c) => s + c.confidence, 0);
  let run = 0;
  for (const c of claims) { run += c.confidence; if (u * total <= run) return c; }
  return claims[claims.length - 1];
}

/** Runoff coefficient after adding ground that change detection says was built on since the survey. */
function runoffNow(m: Model, drainId: string): { value: number; status: EvidenceStatus; raised: boolean } {
  const status = m.book.claims(drainId, "runoff_coefficient")[0];
  const base = Number(status.claim.value);
  const ha = m.book.value(drainId, "catchment_ha") ?? 0;
  const e = status.supersededBy;
  if (!e || !e.areaHa || ha <= 0) return { value: base, status, raised: false };
  const share = Math.min(1, e.areaHa / ha);
  return { value: Math.min(0.95, base + share * Math.max(0, 0.9 - base)), status, raised: true };
}

function drawWorld(m: Model, net: Network, seed: number, central: boolean, errorScale = 1): World {
  const rand = seeded(seed);
  const n = () => (central ? 0 : normal(rand) * errorScale);
  const speed = new Float64Array(net.edges.length);
  net.edges.forEach((e, i) => {
    const s = m.book.claims(e.roadId, "speed_kmh")[0];
    const base = s ? Number(s.claim.value) : Number(m.entity.get(e.roadId)?.attrs.speedKmh ?? 30);
    speed[i] = base * Math.exp(n() * (0.05 + 0.15 * (1 - (s?.confidence ?? 0.3))));
  });
  const drains = new Map<string, DrainDraw>();
  for (const d of m.drains) {
    if (!m.modelled(d)) continue;
    const options = m.book.claims(d.id, "capacity_m3s");
    const chosen = central ? options[0] : pick(options, rand());
    const runoff = runoffNow(m, d.id);
    drains.set(d.id, {
      capacity: Number(chosen.claim.value) * Math.exp(n() * (0.05 + 0.22 * (1 - chosen.confidence))),
      runoff: Math.min(0.98, runoff.value * Math.exp(n() * (0.04 + 0.12 * (1 - runoff.status.confidence)))),
      claim: chosen.claim.id
    });
  }
  const links = new Map<string, boolean>();
  return {
    speed, drains,
    link: (d) => {
      if (central) return d.confidence >= 0.5;
      // Hash the link id so the same link has the same luck however many others are queried first.
      if (!links.has(d.id)) {
        let h = seed ^ 0x9e3779b9;
        for (let i = 0; i < d.id.length; i++) h = Math.imul(h ^ d.id.charCodeAt(i), 16777619);
        links.set(d.id, seeded(h)() < d.confidence);
      }
      return links.get(d.id)!;
    },
    trip: central ? 0.45 : 0.3 + 0.3 * rand(),
    works: central ? 0.55 : 0.4 + 0.3 * rand()
  };
}

interface Action {
  closed: Set<string>;
  slow: Map<string, number>;
  oneWay: Set<string>;
  capacity: Map<string, number>;
  rain: { mmPerHour: number; hours: number } | null;
  expansion: Map<string, number>;
  works: Array<{ at: Pt; radiusM: number; roads: Set<string> }>;
  stopped: Set<string>;
}

function compile(m: Model, items: Intervention[]): Action {
  const a: Action = { closed: new Set(), slow: new Map(), oneWay: new Set(), capacity: new Map(), rain: null, expansion: new Map(), works: [], stopped: new Set() };
  for (const i of items) {
    if (i.type === "road_closure") i.roadIds.forEach((r) => a.closed.add(r));
    if (i.type === "access_change") i.roadIds.forEach((r) => (i.mode === "slow" ? a.slow.set(r, i.speedKmh) : a.oneWay.add(r)));
    if (i.type === "drainage_failure") i.drainIds.forEach((d) => a.capacity.set(d, Math.min(a.capacity.get(d) ?? 1, i.remaining)));
    if (i.type === "rainfall" && (!a.rain || i.mmPerHour > a.rain.mmPerHour)) a.rain = { mmPerHour: i.mmPerHour, hours: i.hours };
    if (i.type === "industrial_expansion") a.expansion.set(i.facilityId, Math.max(a.expansion.get(i.facilityId) ?? 0, i.metres));
    if (i.type === "construction") a.works.push({ at: i.at, radiusM: i.radiusM, roads: new Set(m.of("road").filter((r) => distanceTo(i.at, r.geom) <= i.radiusM).map((r) => r.id)) });
    if (i.type === "transit_disruption") i.ids.forEach((t) => a.stopped.add(t));
  }
  return a;
}

interface State {
  pond: Map<string, number>;
  roadDepth: Map<string, number>;
  down: Set<string>;
  noPower: Set<string>;
  stoppedRoutes: Set<string>;
}

/** Pushes the scenario through drains, roads, substations and transit for one sampled world. */
function propagate(m: Model, world: World, act: Action | null): State {
  const s: State = { pond: new Map(), roadDepth: new Map(), down: new Set(), noPower: new Set(), stoppedRoutes: new Set() };
  if (act?.rain) {
    const passed = new Map<string, number>();
    for (const d of m.drains) {
      const w = world.drains.get(d.id);
      if (!w) continue;
      const own = (w.runoff * act.rain.mmPerHour * (m.book.value(d.id, "catchment_ha") ?? 0)) / 360;
      const upstream = m.to(d.id, "discharges_to").reduce((sum, l) => sum + (passed.get(l.from) ?? 0), 0);
      const inflow = own + upstream;
      const capacity = w.capacity * (act.capacity.get(d.id) ?? 1);
      passed.set(d.id, Math.min(inflow, capacity));
      const depth = Math.min(MAX_POND, (Math.max(0, inflow - capacity) * act.rain.hours * 3600) / (m.book.value(d.id, "pond_area_m2") ?? 1));
      if (depth <= 0) continue;
      s.pond.set(d.id, depth);
      for (const l of m.from(d.id, "floods_onto")) {
        if (!world.link(l)) continue;
        const target = m.entity.get(l.to);
        if (target?.kind === "road") s.roadDepth.set(l.to, Math.max(s.roadDepth.get(l.to) ?? 0, depth));
        if (target?.kind === "utility" && depth >= world.trip) s.down.add(l.to);
      }
    }
    for (const u of s.down) for (const l of m.from(u, "supplies")) if (world.link(l)) s.noPower.add(l.to);
  }
  for (const r of m.of("transit_route")) {
    const blocked = m.to(r.id, "carries").some((l) => act?.closed.has(l.from) || (s.roadDepth.get(l.from) ?? 0) >= IMPASSABLE);
    if (blocked || act?.stopped.has(r.id)) s.stoppedRoutes.add(r.id);
  }
  return s;
}

interface Costs { drive: Float64Array; driveAccess: Float64Array; walk: Float64Array; walkAccess: Float64Array; net: Network }

/** Minutes per metre for each edge, for through traffic and for frontage access. */
function costs(net: Network, world: World, act: Action | null, s: State): Costs {
  const size = net.edges.length;
  const drive = new Float64Array(size);
  const driveAccess = new Float64Array(size);
  const walk = new Float64Array(size);
  const walkAccess = new Float64Array(size).fill(60 / (WALK_KMH * 1000));
  net.edges.forEach((e, i) => {
    let kmh = world.speed[i];
    if (act?.slow.has(e.roadId)) kmh = Math.min(kmh, act.slow.get(e.roadId)!);
    if (act?.works.some((w) => w.roads.has(e.roadId))) kmh *= world.works;
    const dry = 60 / (Math.max(kmh, 1) * 1000);
    const depth = s.roadDepth.get(e.roadId) ?? 0;
    const wet = Math.min(kmh, speedAtDepth(depth));
    drive[i] = act?.closed.has(e.roadId) || depth >= IMPASSABLE ? Infinity : 60 / (Math.max(wet, 1) * 1000);
    driveAccess[i] = dry;
    walk[i] = depth >= IMPASSABLE ? Infinity : walkAccess[i];
  });
  const one = act && act.oneWay.size > 0
    ? { ...net, edges: net.edges.map((e) => (act.oneWay.has(e.roadId) ? { ...e, oneWay: true } : e)) } : net;
  return { drive, driveAccess, walk, walkAccess, net: one };
}

interface Measured { value: Partial<Record<MetricKey, number>>; target: Partial<Record<MetricKey, string>>; route: number[] }
interface Placed { site: Site; at: Anchor }

function measure(m: Model, p: Placed, c: Costs, s: State, act: Action | null, anchors: Map<string, Anchor>, wantRoute: boolean): Measured {
  const out: Measured = { value: {}, target: {}, route: [] };
  const drive = shortest(c.net, p.at, c.drive, c.driveAccess);
  const nearest = (kind: Entity["kind"], key: MetricKey, paths = drive, access = c.driveAccess, ok: (e: Entity) => boolean = () => true) => {
    const all = m.of(kind);
    if (all.length === 0) return;
    let best = { cost: Infinity, node: -1, id: "" };
    for (const e of all) {
      const to = anchors.get(e.id);
      if (!to || !ok(e)) continue;
      const r = costTo(c.net, paths, p.at, to, access);
      if (r.cost < best.cost) best = { ...r, id: e.id };
    }
    out.value[key] = best.cost;
    if (best.id) out.target[key] = best.id;
    if (key === "hospital" && wantRoute && best.id) {
      out.route = best.node < 0 ? [p.at.edge] : trace(c.net, drive, p.at, best.node);
      const last = anchors.get(best.id)!.edge;
      if (out.route[out.route.length - 1] !== last) out.route.push(last);
    }
  };
  nearest("hospital", "hospital");
  nearest("school", "school");
  const walk = shortest(c.net, p.at, c.walk, c.walkAccess);
  nearest("transit_stop", "transit", walk, c.walkAccess, (stop) => {
    if (act?.stopped.has(stop.id)) return false;
    const routes = m.to(stop.id, "serves");
    return routes.length === 0 || routes.some((l) => !s.stoppedRoutes.has(l.from));
  });
  if (m.drains.some(m.modelled)) out.value.flood = (s.roadDepth.get(c.net.edges[p.at.edge].roadId) ?? 0) * 100;
  // Cut-off runs still count: fall back to the closest hospital as the crow flies.
  const hospital = out.target.hospital ?? [...m.of("hospital")].sort((a, b) => dist(centerOf(a.geom), p.site.at) - dist(centerOf(b.geom), p.site.at))[0]?.id;
  if (hospital && m.to(hospital, "supplies").length) out.value.power = s.noPower.has(hospital) ? 1 : 0;
  const works = m.of("industrial");
  if (works.length) {
    let best = Infinity;
    for (const w of works) {
      const d = Math.max(0, distanceTo(p.site.at, w.geom) - (act?.expansion.get(w.id) ?? 0));
      if (d < best) { best = d; out.target.industry = w.id; }
    }
    out.value.industry = best;
  }
  return out;
}

export const METRICS: Record<MetricKey, { label: string; unit: string; lowerIsBetter: boolean; hint: string }> = {
  hospital: { label: "Drive to hospital", unit: "min", lowerIsBetter: true, hint: "Free-flow drive to the nearest mapped hospital" },
  school: { label: "Drive to school", unit: "min", lowerIsBetter: true, hint: "Free-flow drive to the nearest mapped school" },
  transit: { label: "Walk to transit", unit: "min", lowerIsBetter: true, hint: "Walk along roads to the nearest stop still in service" },
  flood: { label: "Water on own road", unit: "cm", lowerIsBetter: true, hint: "Standing water on the road this location fronts" },
  power: { label: "Hospital loses mains power", unit: "% of runs", lowerIsBetter: true, hint: "Share of runs where the nearest hospital's substation floods" },
  industry: { label: "Distance to industry", unit: "m", lowerIsBetter: false, hint: "Straight line to the nearest industrial boundary" }
};

const holds: Record<MetricKey, (v: number) => boolean> = {
  hospital: (v) => !Number.isFinite(v), school: (v) => !Number.isFinite(v), transit: (v) => !Number.isFinite(v),
  flood: (v) => v >= 10, power: (v) => v > 0, industry: (v) => v < 500
};

export function formatMetric(key: MetricKey, v: number): string {
  if (!Number.isFinite(v)) return key === "transit" ? "no service" : "cut off";
  if (key === "power") return `${Math.round(v * 100)}%`;
  if (key === "industry") return `${Math.round(v / 10) * 10} m`;
  if (key === "flood") return `${Math.round(v)} cm`;
  return v < 1 ? "under 1 min" : `${v < 10 ? v.toFixed(1) : Math.round(v)} min`;
}

export function formatRange(key: MetricKey, s: Spread): string {
  if (key === "power") return `${Math.round(s.share * 100)}% of runs`;
  if (key === "industry") return formatMetric(key, s.p50);
  const [lo, hi] = [formatMetric(key, s.p10), formatMetric(key, s.p90)];
  return lo === hi ? lo : `${lo} to ${hi}`;
}

function outcomes(placed: Placed[], runs: Measured[][], routes: Array<{ ids: string[]; line: Pt[] }>): SiteOutcome[] {
  return placed.map((p, i) => {
    const metrics: SiteOutcome["metrics"] = {};
    for (const key of Object.keys(METRICS) as MetricKey[]) {
      const values = runs[i].map((r) => r.value[key]).filter((v): v is number => v !== undefined);
      if (values.length) metrics[key] = spread(values, holds[key]);
    }
    return { siteId: p.site.id, metrics, routeRoads: routes[i].ids, routeLine: routes[i].line, targets: runs[i][0]?.target ?? {} };
  });
}

function routeLine(net: Network, route: number[]): Pt[] {
  const line: Pt[] = [];
  route.forEach((i, k) => {
    const e = net.edges[i];
    let forward = true;
    if (k + 1 < route.length) { const nx = net.edges[route[k + 1]]; forward = e.b === nx.a || e.b === nx.b; }
    else if (k > 0) { const pv = net.edges[route[k - 1]]; forward = e.a === pv.a || e.a === pv.b; }
    line.push(...(forward ? e.line : [...e.line].reverse()));
  });
  return line;
}

export function simulate(bundle: AreaBundle, scenario: Scenario, sites: Site[], options: SimulateOptions): SimulationResult {
  const started = performance.now();
  const m = new Model(bundle, options.asOf);
  const notes: string[] = [];
  if (m.net.edges.length === 0) throw new Error("This area has no roads in the data, so nothing can be routed.");

  const act = compile(m, scenario.interventions);
  let net = m.net;
  const addedRoads: Pt[][] = [];
  scenario.interventions.forEach((i, k) => {
    if (i.type !== "new_road") return;
    if (dist(i.from, i.to) < 1) { notes.push("Pick both ends of the new road on the map to see its effect."); return; }
    const [a, b] = [nearestNode(net, i.from), nearestNode(net, i.to)];
    if (a.node === b.node || a.d > 300 || b.d > 300) {
      notes.push("The new road was ignored: each end must be within 300 m of a different existing junction.");
      return;
    }
    const line = [net.nodes[a.node], net.nodes[b.node]];
    net = withEdge(net, { roadId: `new-road-${k}`, a: a.node, b: b.node, length: dist(line[0], line[1]) * 1.1, line, oneWay: false });
    addedRoads.push(line);
  });
  const newSpeed = scenario.interventions.filter((i) => i.type === "new_road");

  const placed: Placed[] = [];
  for (const site of sites) {
    const a = anchor(m.net, site.at);
    if (!a || a.offRoadM > 400) notes.push(`${site.name} is more than 400 m from any mapped road and was left out. Move it closer to a road.`);
    else placed.push({ site, at: a });
  }
  const anchors = new Map<string, Anchor>();
  for (const e of [...m.of("hospital"), ...m.of("school"), ...m.of("transit_stop")]) {
    const a = anchor(m.net, centerOf(e.geom));
    if (a && a.offRoadM <= 300) anchors.set(e.id, a);
  }

  const modelled = m.drains.filter(m.modelled);
  if (act.rain && modelled.length === 0) notes.push("Rainfall was not simulated: this area has no drain capacity or catchment records. Adding a drainage survey would unlock it.");
  if (act.capacity.size && !act.rain) notes.push("A blocked drain floods nothing in dry weather. Add rainfall to see its effect.");
  if (act.capacity.size && act.rain && ![...act.capacity.keys()].some((id) => world0(id))) notes.push("The selected drain has no capacity record, so its failure cannot be simulated.");
  function world0(id: string) { return modelled.some((d) => d.id === id); }

  const stochastic = options.draws ?? (m.net.edges.length > 800 ? 80 : 200);
  const seed = options.seed ?? 11;
  const world = (k: number, central: boolean) => {
    const w = drawWorld(m, net, seed * 7919 + k, central, options.errorScale);
    // Proposed roads have no observed speed; use the user's design speed.
    net.edges.forEach((e, i) => { if (e.roadId.startsWith("new-road-")) { const r = scenario.interventions[Number(e.roadId.slice(9))]; if (r.type === "new_road") w.speed[i] = r.speedKmh; } });
    return w;
  };
  const baseEdges = m.net.edges.length;
  const before: Measured[][] = placed.map(() => []);
  const after: Measured[][] = placed.map(() => []);
  const states: State[] = [];
  const picks: Array<Map<string, DrainDraw>> = [];
  for (let k = 0; k < stochastic; k++) {
    const w = world(k, false);
    picks.push(w.drains);
    const calm = propagate(m, w, null);
    const hit = propagate(m, w, act);
    states.push(hit);
    const c0 = costs(m.net, { ...w, speed: w.speed.subarray(0, baseEdges) }, null, calm);
    const c1 = costs(net, w, act, hit);
    placed.forEach((p, i) => {
      before[i].push(measure(m, p, c0, calm, null, anchors, false));
      const now = measure(m, p, c1, hit, act, anchors, false);
      after[i].push(now);
      if (options.onRun) for (const [key, v] of Object.entries(now.value)) options.onRun(p.site.id, key as MetricKey, v);
    });
  }

  // A representative run per place: the one closest to the median hospital time.
  const representative = placed.map((p, i) => {
    const values = after[i].map((r) => r.value.hospital ?? 0);
    const mid = quantile([...values].sort((a, b) => a - b), 0.5);
    let best = 0;
    values.forEach((v, k) => {
      const gap = (x: number) => (x === mid ? 0 : Math.abs(x - mid));
      if (gap(v) < gap(values[best])) best = k;
    });
    const w = world(best, false);
    const hit = propagate(m, w, act);
    const c1 = costs(net, w, act, hit);
    const now = measure(m, p, c1, hit, act, anchors, true);
    // The same run before the change, so a route moves on the map only when the scenario moves it.
    const calm = propagate(m, w, null);
    const c0 = costs(m.net, { ...w, speed: w.speed.subarray(0, baseEdges) }, null, calm);
    const base = measure(m, p, c0, calm, null, anchors, true);
    return { hit, now, base, routeNow: now.route, routeBase: base.route };
  });

  const ids = (n: Network, r: number[]) => [...new Set(r.map((i) => n.edges[i].roadId))];
  const baseline = outcomes(placed, before, representative.map((r) => ({ ids: ids(m.net, r.routeBase), line: routeLine(m.net, r.routeBase) })));
  const outcome = outcomes(placed, after, representative.map((r) => ({ ids: ids(net, r.routeNow), line: routeLine(net, r.routeNow) })));

  const share = (test: (s: State) => boolean) => states.filter(test).length / states.length;
  const roads: Record<string, RoadState> = {};
  for (const r of m.of("road")) {
    const depths = states.map((s) => s.roadDepth.get(r.id) ?? 0).sort((a, b) => a - b);
    const depthM = quantile(depths, 0.5);
    const closed = act.closed.has(r.id);
    const inWorks = act.works.some((w) => w.roads.has(r.id));
    if (closed || depthM > 0.01 || inWorks || act.slow.has(r.id) || act.oneWay.has(r.id)) roads[r.id] = { closed, depthM, speedFactor: inWorks ? 0.55 : act.slow.has(r.id) ? 0.5 : 1 };
  }
  const floodedDrains: Record<string, Spread> = {};
  for (const d of modelled) {
    const s = spread(states.map((x) => x.pond.get(d.id) ?? 0), (v) => v >= WET);
    if (s.share > 0.02) floodedDrains[d.id] = s;
  }
  const downUtilities: Record<string, number> = {};
  for (const u of m.of("utility")) { const x = share((s) => s.down.has(u.id)); if (x > 0.02) downUtilities[u.id] = x; }
  const stoppedRoutes: Record<string, number> = {};
  for (const r of m.of("transit_route")) { const x = share((s) => s.stoppedRoutes.has(r.id)); if (x > 0.02) stoppedRoutes[r.id] = x; }

  const consequences = explain({ m, scenario, act, placed, before, after, states, picks, representative, net, floodedDrains, downUtilities, stoppedRoutes, baseline, outcome, hasNewRoad: newSpeed.length > 0 && addedRoads.length > 0 });
  return { scenarioId: scenario.id, baseline, outcome, consequences, roads, floodedDrains, downUtilities, stoppedRoutes, addedRoads, notes, draws: stochastic, elapsedMs: Math.round(performance.now() - started) };
}

interface Context {
  m: Model; scenario: Scenario; act: Action; placed: Placed[]; before: Measured[][]; after: Measured[][]; states: State[];
  picks: Array<Map<string, DrainDraw>>;
  representative: Array<{ hit: State; now: Measured; base: Measured; routeNow: number[]; routeBase: number[] }>;
  net: Network; floodedDrains: Record<string, Spread>; downUtilities: Record<string, number>; stoppedRoutes: Record<string, number>;
  baseline: SiteOutcome[]; outcome: SiteOutcome[]; hasNewRoad: boolean;
}

/** Collects the entities, links, evidence and assumptions behind one conclusion. */
class Trail {
  steps: ChainStep[] = [];
  entityIds = new Set<string>();
  dependencyIds = new Set<string>();
  evidenceIds = new Set<string>();
  assumptionIds = new Set<string>();
  private links: Dependency[] = [];
  constructor(private readonly m: Model) {}
  step(entityId: string | null, label: string, relation: string, detail: string) {
    this.steps.push({ entityId, label, relation, detail });
    if (entityId && this.m.entity.has(entityId)) this.uses(entityId);
    return this;
  }
  uses(entityId: string) {
    this.entityIds.add(entityId);
    const e = this.m.entity.get(entityId);
    if (e && e.kind !== "building") this.evidenceIds.add(existenceClaim(e).id);
    return this;
  }
  link(d: Dependency | undefined) { if (d) { this.dependencyIds.add(d.id); this.links.push(d); } return this; }
  claim(s: EvidenceStatus | undefined) { if (s) this.evidenceIds.add(s.claim.id); return this; }
  assume(...idsIn: string[]) { idsIn.forEach((i) => this.assumptionIds.add(i)); return this; }
  /** Weakest link, not a product: one bad record is what a reader should go and check. */
  strength(): { strength: number; weakest: string | null } {
    let strength = 1;
    let weakest: string | null = null;
    for (const id of this.evidenceIds) {
      const s = this.m.book.byId.get(id);
      if (s && s.confidence < strength) { strength = s.confidence; weakest = id; }
    }
    for (const l of this.links) if (l.confidence < strength) { strength = l.confidence; weakest = null; }
    return { strength, weakest };
  }
}

/** Lowest hourly rainfall, in mm, at which a drain overflows using best-evidence values. */
function criticalRain(m: Model, act: Action, drainId: string): number | null {
  const w = drawWorld(m, m.net, 0, true);
  for (let mm = 5; mm <= 200; mm += 5) {
    const s = propagate(m, w, { ...act, rain: { mmPerHour: mm, hours: act.rain?.hours ?? 1 } });
    if ((s.pond.get(drainId) ?? 0) > WET) return mm;
  }
  return null;
}

function explain(c: Context): Consequence[] {
  const { m, act } = c;
  const list: Consequence[] = [];
  const push = (t: Trail, x: Omit<Consequence, "id" | "chain" | "entityIds" | "dependencyIds" | "evidenceIds" | "assumptionIds" | "strength" | "weakestEvidenceId">) => {
    const { strength, weakest } = t.strength();
    list.push({
      ...x, id: `c${list.length + 1}`, chain: t.steps, entityIds: [...t.entityIds], dependencyIds: [...t.dependencyIds],
      evidenceIds: [...t.evidenceIds], assumptionIds: [...t.assumptionIds], strength, weakestEvidenceId: weakest
    });
  };

  const drainSteps = (t: Trail, drainId: string) => {
    const rain = act.rain!;
    const run = runoffNow(m, drainId);
    if (act.capacity.has(drainId)) t.step(drainId, m.name(drainId), "loses capacity", `Left with ${Math.round(act.capacity.get(drainId)! * 100)}% of its capacity`);
    t.step(null, `${rain.mmPerHour} mm/h of rain for ${rain.hours} h`, "runs off into", `${Math.round(run.value * 100)}% of it runs off the ground here`);
    if (run.raised) {
      const e = run.status.supersededBy!;
      t.step(null, `${e.areaHa} ha built or cleared since the survey`, "adds runoff to", `Seen between ${e.from} and ${e.to}. The survey put runoff at ${Math.round(Number(run.status.claim.value) * 100)}%`);
      t.assume("new-ground");
    }
    for (const up of m.to(drainId, "discharges_to")) {
      if (m.entity.get(up.from)?.kind !== "drain") continue;
      t.link(up).uses(up.from);
    }
    const caps = m.book.claims(drainId, "capacity_m3s");
    caps.forEach((s) => t.claim(s));
    (["runoff_coefficient", "catchment_ha", "pond_area_m2"] as const).forEach((a) => t.claim(m.book.claims(drainId, a)[0]));
    const pond = c.floodedDrains[drainId];
    t.step(drainId, m.name(drainId), "overflows onto", pond ? `Pond ${Math.round(pond.p10 * 100)} to ${Math.round(pond.p90 * 100)} cm deep, over 5 cm in ${Math.round(pond.share * 100)}% of runs` : "Close to capacity");
    t.assume("rational", "pond", "spread");
  };

  /** Two or more observations disagree: report what each would mean for a measured value. */
  const conflictAlternatives = (drainIds: string[], values: (k: number) => number | undefined, key: MetricKey): string[] =>
    drainIds.flatMap((id) => {
      const claims = m.book.claims(id, "capacity_m3s");
      if (claims.length < 2) return [];
      const parts = claims.map((s) => {
        const v = c.picks.map((p, k) => (p.get(id)?.claim === s.claim.id ? values(k) : undefined)).filter((x): x is number => x !== undefined).sort((a, b) => a - b);
        return v.length ? `${formatMetric(key, quantile(v, 0.5))} if ${s.source.name} is right (${s.claim.value} ${s.claim.unit})` : null;
      }).filter((x): x is string => x !== null);
      return new Set(parts.map((x) => x.split(" if ")[0])).size > 1 ? [`Sources disagree about ${m.name(id)}: ${parts.join(", ")}.`] : [];
    });

  const causesOf = (roadIds: string[], state: State) => roadIds.filter((r) =>
    act.closed.has(r) || act.slow.has(r) || act.oneWay.has(r) || (state.roadDepth.get(r) ?? 0) > WET || act.works.some((w) => w.roads.has(r)));

  const explainRoad = (t: Trail, roadId: string, state: State): string | null => {
    const depth = state.roadDepth.get(roadId) ?? 0;
    if (act.closed.has(roadId)) t.step(roadId, m.name(roadId), "closes", "Closed in this scenario").assume("frontage");
    else if (depth > WET) {
      const l = m.to(roadId, "floods_onto").filter((d) => state.pond.has(d.from)).sort((a, b) => state.pond.get(b.from)! - state.pond.get(a.from)!)[0];
      if (l) { drainSteps(t, l.from); t.link(l); }
      t.step(roadId, m.name(roadId), depth >= IMPASSABLE ? "becomes impassable" : "slows down", `About ${Math.round(depth * 100)} cm of water`).assume("speed-depth", "frontage");
      return l?.from ?? null;
    } else if (act.oneWay.has(roadId)) t.step(roadId, m.name(roadId), "becomes one-way", "Travel only in the mapped direction");
    else if (act.slow.has(roadId)) t.step(roadId, m.name(roadId), "slows to", `${act.slow.get(roadId)} km/h`);
    else t.step(roadId, m.name(roadId), "slows beside works", "40 to 70% of its usual speed").assume("works");
    return null;
  };

  // 1. Effects felt at each compared location.
  c.placed.forEach((p, i) => {
    const rep = c.representative[i];
    for (const key of ["hospital", "school", "transit"] as const) {
      const b = c.baseline[i].metrics[key];
      const a = c.outcome[i].metrics[key];
      if (!a || !b) continue;
      const deltas = c.after[i].map((r, k) => {
        const [x, y] = [r.value[key] ?? 0, c.before[i][k].value[key] ?? 0];
        return x === y ? 0 : x - y;
      }).sort((x, y) => x - y);
      const mid = quantile(deltas, 0.5);
      const worse = deltas.filter((d) => d > 1).length / deltas.length;
      const better = deltas.filter((d) => d < -0.5).length / deltas.length;
      if (worse < 0.15 && better < 0.5) continue;
      const t = new Trail(m);
      const target = rep.base.target[key];
      const label = target ? m.name(target) : METRICS[key].label;
      const drains: string[] = [];
      if (key === "transit") {
        const routes = target ? m.to(target, "serves").filter((l) => (c.stoppedRoutes[l.from] ?? 0) > 0.15) : [];
        for (const l of routes) {
          const carried = m.to(l.from, "carries").find((d) => causesOf([d.from], rep.hit).length > 0)
            ?? m.to(l.from, "carries").find((d) => c.states.some((s) => (s.roadDepth.get(d.from) ?? 0) >= IMPASSABLE));
          if (carried) { const d = explainRoad(t, carried.from, rep.hit.roadDepth.has(carried.from) || act.closed.has(carried.from) ? rep.hit : c.states.find((s) => (s.roadDepth.get(carried.from) ?? 0) >= IMPASSABLE)!); if (d) drains.push(d); t.link(carried); }
          t.step(l.from, m.name(l.from), "stops serving", act.stopped.has(l.from) ? "Suspended in this scenario" : "A road on its route is blocked").link(l).assume("bus");
        }
        if (target && act.stopped.has(target)) t.step(target, label, "is out of service", "Suspended in this scenario");
      } else {
        const baseRoads = [...new Set(rep.routeBase.map((e) => m.net.edges[e].roadId))];
        // The representative run may be dry even when many runs are not; explain a run that shows the effect.
        const badState = causesOf(baseRoads, rep.hit).length ? rep.hit : c.states.find((s) => causesOf(baseRoads, s).length > 0) ?? rep.hit;
        const causes = causesOf(baseRoads, badState).sort((x, y) => Number(act.closed.has(y)) - Number(act.closed.has(x)) || (badState.roadDepth.get(y) ?? 0) - (badState.roadDepth.get(x) ?? 0));
        if (causes[0]) { const d = explainRoad(t, causes[0], badState); if (d) drains.push(d); }
        causes.slice(1).forEach((r) => t.uses(r));
        if (better >= 0.5 && c.hasNewRoad) t.step(null, "New road", "shortens the route to", "Runs between the two junctions you chose");
        const after = [...new Set(rep.routeNow.map((e) => c.net.edges[e].roadId))];
        after.forEach((r) => { if (m.entity.has(r)) { t.uses(r); t.claim(m.book.claims(r, "speed_kmh")[0]); } });
      }
      if (target) t.step(target, label, mid < 0 ? "is quicker to reach from" : a.share > 0.5 ? "is out of reach from" : key === "transit" ? "no longer serves" : "takes longer to reach from", `${formatMetric(key, b.p50)} before, ${formatMetric(key, a.p50)} after`);
      t.step(null, p.site.name, "", p.site.description ?? "Compared location").assume("free-flow", "spread");
      const alternatives = conflictAlternatives([...new Set([...drains, ...(act.rain ? Object.keys(c.floodedDrains) : [])])].filter((d) => t.entityIds.has(d)), (k) => c.after[i][k].value[key], key);
      if (drains[0]) {
        const mm = criticalRain(m, act, drains[0]);
        if (mm) alternatives.push(`${m.name(drains[0])} starts to overflow at about ${mm} mm/h on best evidence.`);
      }
      const detour = [...new Set(rep.routeNow.map((e) => c.net.edges[e].roadId))].filter((r) => m.entity.has(r) && !rep.routeBase.some((e) => m.net.edges[e].roadId === r)).map((r) => m.name(r));
      if (key === "hospital" && mid > 0 && detour.length) alternatives.push(`The remaining route runs by ${[...new Set(detour)].slice(0, 4).join(", ")}. If that also closes, check whether any route is left.`);
      if (a.share > 0 && a.share <= 0.5) alternatives.push(`In ${Math.round(a.share * 100)}% of runs there is no way through at all.`);
      if (key === "transit" && mid >= 0) alternatives.push("A diverted bus, or a stop missing from the map, would shorten this walk.");
      if (alternatives.length === 0) alternatives.push("Speeds are free-flowing, so queues on either route would change this.");
      const verb = mid < -0.5 ? "gets closer to" : a.share > 0.5 ? "is cut off from" : "takes longer to reach";
      push(t, {
        title: key === "transit" ? (a.share > 0.5 ? `${p.site.name} loses walkable transit` : mid < -0.5 ? `${p.site.name} gets closer to transit` : `${p.site.name} has a longer walk to transit`) : `${p.site.name} ${verb} ${label}`,
        siteId: p.site.id, metric: key,
        severity: mid < -0.5 ? "benefit" : a.share > 0.3 || mid > 5 ? "high" : mid > 2 || a.share > 0.1 ? "medium" : "low",
        range: `${formatMetric(key, b.p50)} → ${formatRange(key, a)}`,
        share: mid < -0.5 ? better : worse, alternatives
      });
    }

    const flood = c.outcome[i].metrics.flood;
    if (flood && flood.share >= 0.15) {
      const t = new Trail(m);
      const road = m.net.edges[p.at.edge].roadId;
      const state = (rep.hit.roadDepth.get(road) ?? 0) > WET ? rep.hit : c.states.find((s) => (s.roadDepth.get(road) ?? 0) > WET)!;
      const d = explainRoad(t, road, state);
      t.step(null, p.site.name, "", "This location fronts that road");
      const alternatives = d ? conflictAlternatives([d], (k) => c.after[i][k].value.flood, "flood") : [];
      if (d) {
        const mm = criticalRain(m, act, d);
        if (mm) alternatives.push(`${m.name(d)} starts to overflow at about ${mm} mm/h on best evidence.`);
        const run = runoffNow(m, d);
        if (run.raised) alternatives.push(`If the ground had not changed since the survey, runoff here would be ${Math.round(Number(run.status.claim.value) * 100)}% rather than ${Math.round(run.value * 100)}%.`);
      }
      push(t, { title: `Water stands on ${m.name(road)} outside ${p.site.name}`, siteId: p.site.id, metric: "flood", severity: flood.p50 >= 30 ? "high" : flood.p50 >= 10 ? "medium" : "low", range: formatRange("flood", flood), share: flood.share, alternatives });
    }

    const ind = c.outcome[i].metrics.industry;
    const was = c.baseline[i].metrics.industry;
    if (ind && was && was.p50 - ind.p50 > 20) {
      const works = c.outcome[i].targets.industry!;
      const plan = m.book.claims(works, "expansion_plan_m")[0];
      const t = new Trail(m).step(works, m.name(works), "expands towards", `Boundary moves out ${act.expansion.get(works)} m`).claim(plan)
        .step(null, p.site.name, "", `${Math.round(was.p50)} m away before, ${Math.round(ind.p50)} m after`).assume("screening");
      const alternatives = [`The site stays outside 500 m if growth is limited to ${Math.max(0, Math.floor((was.p50 - 500) / 10) * 10)} m.`];
      if (plan) alternatives.push(`The recorded proposal is ${plan.claim.value} m. ${plan.source.note}`);
      push(t, { title: `${m.name(works)} comes closer to ${p.site.name}`, siteId: p.site.id, metric: "industry", severity: ind.p50 < 500 ? "medium" : "low", range: `${formatMetric("industry", was.p50)} → ${formatMetric("industry", ind.p50)}`, share: 1, alternatives });
    }
  });

  // 2. Effects on shared infrastructure.
  for (const [u, tripped] of Object.entries(c.downUtilities)) {
    const t = new Trail(m);
    const l = m.to(u, "floods_onto").find((d) => c.floodedDrains[d.from]);
    if (l) { drainSteps(t, l.from); t.link(l); }
    t.step(u, m.name(u), "trips and stops supplying", `Floods past its threshold in ${Math.round(tripped * 100)}% of runs`).assume("substation");
    const fed = m.from(u, "supplies");
    fed.forEach((d) => { t.link(d).claim(m.book.claims(d.to, "supply_link")[0]).uses(d.to); });
    const first = fed.find((d) => m.entity.get(d.to)?.kind === "hospital") ?? fed[0];
    // The supply link itself is uncertain, so losing the customer is rarer than losing the substation.
    const s = first ? c.states.filter((x) => x.down.has(u) && x.noPower.has(first.to)).length / c.states.length : tripped;
    if (first) t.step(first.to, fed.map((d) => m.name(d.to)).join(", "), "", "Rely on backup power if they have it");
    push(t, {
      title: `${m.name(u)} floods and ${first ? m.name(first.to) : "its customers"} lose${first ? "s" : ""} mains power`, siteId: null, metric: "power",
      severity: s > 0.4 ? "high" : s > 0.15 ? "medium" : "low", range: `${Math.round(s * 100)}% of runs`, share: s,
      alternatives: ["The supply diagram does not show switching. A second feed would remove this effect.", "Raising the equipment above 0.6 m would remove it in this model."]
    });
  }
  for (const [r, s] of Object.entries(c.stoppedRoutes)) {
    if (s < 0.1) continue;
    const t = new Trail(m);
    const carried = m.to(r, "carries").find((d) => act.closed.has(d.from) || c.states.some((x) => (x.roadDepth.get(d.from) ?? 0) >= IMPASSABLE));
    if (carried) { explainRoad(t, carried.from, c.states.find((x) => act.closed.has(carried.from) || (x.roadDepth.get(carried.from) ?? 0) >= IMPASSABLE)!); t.link(carried); }
    const stops = m.from(r, "serves");
    stops.forEach((d) => t.link(d).uses(d.to));
    t.step(r, m.name(r), "stops", act.stopped.has(r) ? "Suspended in this scenario" : "A road on its route is blocked").assume("bus").step(null, plural(stops.length, "stop"), "", stops.map((d) => m.name(d.to)).join(", "));
    push(t, { title: `${m.name(r)} stops running`, siteId: null, metric: null, severity: s > 0.5 ? "medium" : "low", range: `${plural(stops.length, "stop")} affected`, share: s, alternatives: ["A diversion could keep part of the route running."] });
  }
  const homes = (roadId: string) => m.from(roadId, "gives_access_to").filter((d) => m.entity.get(d.to)?.kind === "building");
  const wetRoads = m.of("road").filter((r) => c.states.filter((s) => (s.roadDepth.get(r.id) ?? 0) >= 0.1).length / c.states.length >= 0.3);
  if (wetRoads.length) {
    const t = new Trail(m);
    const l = wetRoads.flatMap((r) => m.to(r.id, "floods_onto")).filter((d) => c.floodedDrains[d.from]).sort((a, b) => c.floodedDrains[b.from].p50 - c.floodedDrains[a.from].p50)[0];
    if (l) { drainSteps(t, l.from); t.link(l); }
    const count = wetRoads.reduce((n, r) => n + homes(r.id).length, 0);
    wetRoads.forEach((r) => t.uses(r.id));
    t.step(wetRoads[0].id, [...new Set(wetRoads.map((r) => r.name))].join(", "), "gives access to", `${plural(wetRoads.length, "road section")} with at least 10 cm of water`)
      .step(null, `${count} buildings`, "", "Their nearest road is one of these").assume("speed-depth");
    push(t, { title: `${count} buildings front a flooded road`, siteId: null, metric: null, severity: count > 60 ? "medium" : "low", range: plural(wetRoads.length, "road section"), share: Math.max(...wetRoads.map((r) => c.states.filter((s) => (s.roadDepth.get(r.id) ?? 0) >= 0.1).length / c.states.length)), alternatives: ["Counts whole road sections, so buildings at the dry end are included."] });
  }
  if (act.closed.size) {
    const t = new Trail(m);
    let count = 0;
    act.closed.forEach((r) => { if (!m.entity.has(r)) return; const h = homes(r); count += h.length; t.step(r, m.name(r), "gives access to", "Closed in this scenario"); });
    t.step(null, `${count} buildings`, "", "Can leave only towards one end of the closed section").assume("frontage");
    if (count) push(t, { title: `${count} buildings front a closed road`, siteId: null, metric: null, severity: count > 40 ? "medium" : "low", range: plural(act.closed.size, "road section"), share: 1, alternatives: ["Access from the nearest road is inferred from distance. Some buildings may have another entrance."] });
  }
  for (const [f, metres] of act.expansion) {
    const e = m.entity.get(f);
    if (!e) continue;
    const buffer = Number(e.attrs.bufferM ?? 500);
    const sensitive = m.bundle.entities.filter((x) => x.kind === "building" || x.kind === "school" || x.kind === "hospital").map((x) => ({ x, d: distanceTo(centerOf(x.geom), e.geom) }));
    const was = sensitive.filter((s) => s.d <= buffer).length;
    const now = sensitive.filter((s) => s.d <= buffer + metres);
    const schools = now.filter((s) => s.x.kind !== "building" && s.d > buffer).map((s) => s.x);
    const t = new Trail(m).step(f, e.name, "expands towards", `Boundary moves out ${metres} m`).claim(m.book.claims(f, "expansion_plan_m")[0]).assume("screening");
    schools.forEach((s) => t.step(s.id, s.name, "comes inside", `The ${buffer} m screening distance`));
    t.step(null, `${now.length - was} more buildings`, "", `Now within ${buffer} m of the boundary`);
    push(t, { title: `${now.length - was} more buildings fall within ${buffer} m of ${e.name}`, siteId: null, metric: null, severity: schools.length || now.length - was > 50 ? "medium" : "low", range: `${was} → ${now.length} buildings`, share: 1, alternatives: ["Growth is applied in every direction. A one-sided extension would affect fewer."] });
  }
  for (const w of act.works) {
    const near = m.bundle.entities.filter((e) => ["building", "school", "hospital"].includes(e.kind) && dist(centerOf(e.geom), w.at) <= w.radiusM);
    const t = new Trail(m).step(null, "Construction site", "affects", `Works radius ${w.radiusM} m`).assume("works");
    [...w.roads].forEach((r) => t.uses(r));
    near.filter((e) => e.kind !== "building").forEach((e) => t.step(e.id, e.name, "is inside", "The works radius"));
    t.step(null, `${near.filter((e) => e.kind === "building").length} buildings and ${w.roads.size} road sections`, "", "Noise, dust and slower access during works");
    push(t, { title: `Construction affects ${near.length} buildings and ${w.roads.size} road sections`, siteId: null, metric: null, severity: near.length > 40 || near.some((e) => e.kind !== "building") ? "medium" : "low", range: `${w.radiusM} m radius`, share: 1, alternatives: ["Effects last only while work continues. Duration is not modelled."] });
  }

  const rank = { high: 0, medium: 1, low: 2, benefit: 3 };
  return list.sort((a, b) => rank[a.severity] - rank[b.severity] || b.share - a.share);
}

/** Everything reachable downstream of one entity in the dependency graph. */
export function downstream(bundle: AreaBundle, rootId: string, maxHops = 3): Array<{ entity: Entity; hop: number; via: Dependency; confidence: number }> {
  const entity = new Map(bundle.entities.map((e) => [e.id, e]));
  const out = new Map<string, Dependency[]>();
  for (const d of bundle.dependencies) {
    // Road-to-road links describe the network itself; following them would reach every road.
    if (d.relation === "connects_to") continue;
    out.set(d.from, [...(out.get(d.from) ?? []), d]);
  }
  const best = new Map<string, { entity: Entity; hop: number; via: Dependency; confidence: number }>();
  let front: Array<{ id: string; c: number }> = [{ id: rootId, c: 1 }];
  for (let hop = 1; hop <= maxHops && front.length; hop++) {
    const next: typeof front = [];
    for (const f of front) for (const d of out.get(f.id) ?? []) {
      if (d.to === rootId || best.has(d.to)) continue;
      const e = entity.get(d.to);
      if (!e) continue;
      const confidence = f.c * d.confidence;
      best.set(d.to, { entity: e, hop, via: d, confidence });
      next.push({ id: d.to, c: confidence });
    }
    front = next;
  }
  return [...best.values()].sort((a, b) => a.hop - b.hop || b.confidence - a.confidence);
}
