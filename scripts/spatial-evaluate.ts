/** Database- and network-backed checks: npm run spatial:evaluate. Writes lib/spatial/generated/evaluation.json */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { inferDependencies, openSpatialDb, readDependencies, writeArea } from "../lib/spatial/db";
import { buildDistrict, jitter } from "../lib/spatial/district";
import demo from "../lib/spatial/generated/demo.json";
import { calibration, changeAccuracy, compareSets, type SavedEvaluation } from "../lib/spatial/evaluate";
import { toLatLon } from "../lib/spatial/geometry";
import { checkHistoricalEvents } from "../lib/spatial/historical";
import { anchor, costTo, networkFor, shortest, trace } from "../lib/spatial/network";
import { importArea } from "../lib/spatial/osm";
import { seeded } from "../lib/spatial/random";
import type { AreaBundle, Dependency } from "../lib/spatial/types";

const FILE = "lib/spatial/generated/evaluation.json";

async function main() {
  const db = await openSpatialDb();
  const d = buildDistrict();
  const roads = d.entities.filter((e) => e.kind === "road");
  const ends = (id: string) => id.split("-").slice(1);
  const truth: Partial<Record<Dependency["relation"], Set<string>>> = {
    connects_to: new Set(roads.flatMap((a) => roads.filter((b) => a !== b && ends(a.id).some((n) => ends(b.id).includes(n))).map((b) => `${a.id}>${b.id}`))),
    gives_access_to: new Set(d.entities.filter((e) => e.kind === "building").map((e) => `${e.attrs.frontsRoad}>${e.id}`)),
    discharges_to: new Set(d.recorded.filter((r) => r.relation === "discharges_to").map((r) => `${r.from}>${r.to}`))
  };
  const graph: SavedEvaluation["graph"] = [];
  for (const noiseM of [0, 2, 5, 10]) {
    const found: Record<string, Set<string>> = { connects_to: new Set(), gives_access_to: new Set(), discharges_to: new Set() };
    // Recorded links are withheld: this measures what geometry alone recovers.
    await writeArea(db, { id: "eval", label: "Evaluation", fictional: true, origin: null }, jitter(d.entities, noiseM, 5), []);
    await inferDependencies(db, "eval");
    const buildings = new Set(d.entities.filter((e) => e.kind === "building").map((e) => e.id));
    for (const l of await readDependencies(db, "eval")) {
      if (l.relation === "gives_access_to" && !buildings.has(l.to)) continue;
      found[l.relation]?.add(`${l.from}>${l.to}`);
    }
    for (const [relation, t] of Object.entries(truth)) graph.push({ noiseM, relation: relation as Dependency["relation"], result: compareSets(found[relation], t!) });
  }
  graph.forEach((g) => console.log(g.noiseM, g.relation, g.result));

  const routing: SavedEvaluation["routing"] = [];
  let database: SavedEvaluation["database"] = { features: 0, links: 0, inferMs: 0, usesIndex: false };
  for (const p of [{ place: "Sector 62, Noida", lat: 28.627, lon: 77.3649 }, { place: "Koramangala, Bengaluru", lat: 12.9352, lon: 77.6245 }]) {
    const bundle = await importArea(db, p.lat, p.lon, 1500, p.place);
    if (!database.features) {
      const t = performance.now();
      await inferDependencies(db, bundle.id, 1.5);
      const inferMs = Math.round(performance.now() - t);
      const plan = JSON.stringify((await db.query("explain (format json) select id from spatial_entity where area_id = $1 and ST_DWithin(geom, ST_MakePoint(0,0), 50)", [bundle.id])).rows);
      database = { features: bundle.entities.length, links: bundle.dependencies.length, inferMs, usesIndex: plan.includes("spatial_entity_geom_idx") };
    }
    const net = networkFor(bundle);
    const rand = seeded(42);
    const pts = Array.from({ length: 12 }, () => { const e = net.edges[Math.floor(rand() * net.edges.length)]; return net.nodes[e.a]; }).filter((q) => Math.hypot(...q) < 1000);
    const url = `https://router.project-osrm.org/table/v1/driving/${pts.map((q) => { const g = toLatLon(p, q); return `${g.lon.toFixed(6)},${g.lat.toFixed(6)}`; }).join(";")}?annotations=duration,distance`;
    const osrm = (await (await fetch(url, { signal: AbortSignal.timeout(20_000) })).json()) as { durations: number[][]; distances: number[][] };
    const kmh = net.edges.map((e) => Number(bundle.entities.find((x) => x.id === e.roadId)!.attrs.speedKmh));
    const per = Float64Array.from(kmh, (k) => 60 / (k * 1000));
    const te: number[] = [];
    const de: number[] = [];
    let unreachable = 0;
    const anchors = pts.map((q) => anchor(net, q)!);
    anchors.forEach((a, i) => {
      const paths = shortest(net, a, per, per);
      anchors.forEach((b, j) => {
        const [sec, m] = [osrm.durations[i][j], osrm.distances[i][j]];
        if (i === j || !sec || m < 300) return;
        const r = costTo(net, paths, a, b, per);
        if (!Number.isFinite(r.cost)) { unreachable++; return; }
        te.push(Math.abs(r.cost * 60 - sec) / sec);
        const len = r.node < 0 ? Math.abs(a.toA - b.toA) : trace(net, paths, a, r.node).reduce((s, k) => s + net.edges[k].length, 0);
        de.push(Math.abs(len - m) / m);
      });
    });
    const med = (v: number[]) => v.sort((x, y) => x - y)[v.length >> 1] ?? NaN;
    routing.push({ place: p.place, pairs: te.length, medianTimeError: med(te), medianDistanceError: med(de), unreachable });
    console.log(routing[routing.length - 1], database);
  }

  const old = existsSync(FILE) ? (JSON.parse(readFileSync(FILE, "utf8")) as SavedEvaluation) : null;
  const historical = process.argv.includes("--skip-imagery") && old ? old.historical : await checkHistoricalEvents();
  historical.forEach((h) => console.log(h.event.id, h.status, h.matchedHa, h.flaggedShare));
  const saved: SavedEvaluation = { ranAt: new Date().toISOString().slice(0, 10), graph, database, change: changeAccuracy(), calibration: calibration(demo as unknown as AreaBundle, "2026-12-23"), historical, routing };
  writeFileSync(FILE, JSON.stringify(saved, null, 1));
  await db.close();
}
main().catch((e) => { console.error(e); process.exit(1); });
