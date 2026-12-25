import type { PGlite } from "@electric-sql/pglite";
import { inferDependencies, readDependencies, saveBundle, writeArea } from "./db";
import { toLocal } from "./geometry";
import type { AreaBundle, Entity, EntityKind, Source } from "./types";

const UA = "InfracisSpatial/1.0 (https://github.com/kaustubhdua/infracis)";
const ROADS = "motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|motorway_link|trunk_link|primary_link|secondary_link|tertiary_link";
/** Used only where a road has no maxspeed tag. Urban free-flow planning values, not measurements. */
const DEFAULT_KMH: Record<string, number> = {
  motorway: 80, trunk: 60, primary: 45, secondary: 40, tertiary: 35, unclassified: 28, residential: 25, living_street: 12
};
const MAX_BUILDINGS = 4000;

export interface OsmElement {
  type: "node" | "way" | "relation";
  id: number;
  timestamp?: string;
  tags?: Record<string, string>;
  lat?: number;
  lon?: number;
  nodes?: number[];
  geometry?: Array<{ lat: number; lon: number } | null>;
}

export function overpassEndpoints(): string[] {
  const configured = (process.env.OVERPASS_API_URLS ?? process.env.OVERPASS_API_URL ?? "").split(/[;,]/).map((s) => s.trim()).filter(Boolean).slice(0, 3);
  const list = configured.length ? configured
    : process.env.NODE_ENV === "production" && process.env.OVERPASS_ALLOW_PUBLIC_FALLBACK !== "true" ? []
      : ["https://overpass.private.coffee/api/interpreter", "https://overpass-api.de/api/interpreter"];
  return list.filter((u) => u.startsWith("https://"));
}

/** Some servers send a sequence number here instead of a date. */
const baseDate = (raw?: string) => (/^\d{4}-\d{2}-\d{2}/.test(raw ?? "") ? raw! : new Date().toISOString()).slice(0, 10);

export async function overpass(query: string, timeoutMs = 18_000): Promise<{ elements: OsmElement[]; dataDate: string }> {
  const endpoints = overpassEndpoints();
  if (endpoints.length === 0) throw new Error("No OpenStreetMap query service is configured. Set OVERPASS_API_URL on the server.");
  let last = "";
  const started = Date.now();
  // Busy public servers ask clients to retry with growing pauses, so go round again after 2, 4 and 8 seconds.
  for (let i = 0; i < endpoints.length * 4; i++) {
    const url = endpoints[i % endpoints.length];
    if (i > 0 && i % endpoints.length === 0) {
      const pause = 1000 * 2 ** (i / endpoints.length);
      if (Date.now() - started + pause > 38_000) break;
      await new Promise((ok) => setTimeout(ok, pause));
    }
    try {
      const res = await fetch(url, { method: "POST", headers: { "User-Agent": UA, "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ data: query }), signal: AbortSignal.timeout(timeoutMs), cache: "no-store" });
      if (!res.ok) { last = `HTTP ${res.status}`; continue; }
      const json = (await res.json()) as { elements?: OsmElement[]; osm3s?: { timestamp_osm_base?: string }; remark?: string };
      // Overpass reports timeouts inside a 200 response; partial data must not look complete.
      if (!Array.isArray(json.elements) || json.remark) { last = json.remark ? "the query was cut short" : "an unreadable response"; continue; }
      return { elements: json.elements, dataDate: baseDate(json.osm3s?.timestamp_osm_base) };
    } catch (e) {
      last = !(e instanceof Error) ? "no connection" : e.name === "TimeoutError" ? "no answer in time" : e.name === "SyntaxError" ? "an unreadable response" : "no connection";
    }
  }
  throw new Error(`The OpenStreetMap query servers are busy or unreachable (${last}). Try again in a minute or use a smaller radius.`);
}

function kindOf(t: Record<string, string>): EntityKind | null {
  if (t.highway === "bus_stop" || /^(station|halt|tram_stop)$/.test(t.railway ?? "")) return "transit_stop";
  if (t.highway) return "road";
  if (/^(hospital)$/.test(t.amenity ?? "")) return "hospital";
  if (/^(school|college|university)$/.test(t.amenity ?? "")) return "school";
  if (/^(drain|ditch)$/.test(t.waterway ?? "")) return "drain";
  if (t.waterway || t.natural === "water") return "water";
  if (t.power === "substation") return "utility";
  if (t.landuse === "industrial") return "industrial";
  if (/^(park|garden|nature_reserve)$/.test(t.leisure ?? "") || /^(forest|grass|recreation_ground)$/.test(t.landuse ?? "") || t.natural === "wood") return "green";
  if (t.building) return "building";
  return null;
}

const FALLBACK: Record<EntityKind, string> = {
  road: "Unnamed road", building: "Building", drain: "Unnamed drain", utility: "Substation", water: "Water", school: "School",
  hospital: "Hospital", transit_stop: "Stop", transit_route: "Route", industrial: "Industrial area", green: "Green space"
};

/** Converts raw OSM elements to entities, splitting roads wherever they share a node. */
export function toEntities(elements: OsmElement[], origin: { lat: number; lon: number }, dataDate: string): Entity[] {
  const uses = new Map<number, number>();
  for (const el of elements) {
    if (el.type !== "way" || !el.nodes || kindOf(el.tags ?? {}) !== "road") continue;
    el.nodes.forEach((n, i) => uses.set(n, (uses.get(n) ?? 0) + (i === 0 || i === el.nodes!.length - 1 ? 2 : 1)));
  }
  const out: Entity[] = [];
  let buildings = 0;
  for (const el of elements) {
    const t = el.tags ?? {};
    const kind = kindOf(t);
    if (!kind) continue;
    const base = { kind, name: t["name:en"] ?? t.name ?? FALLBACK[kind], sourceId: "osm", observedAt: (el.timestamp ?? dataDate).slice(0, 10) };
    const id = `${el.type[0]}${el.id}`;
    if (el.type === "node" && el.lat !== undefined && el.lon !== undefined) {
      if (kind !== "building" && kind !== "road") out.push({ ...base, id, geom: { type: "Point", coordinates: toLocal(origin, el.lat, el.lon) }, attrs: { osm: `node/${el.id}` } });
      continue;
    }
    if (el.type !== "way" || !el.geometry || !el.nodes) continue;
    if (el.geometry.some((g) => !g)) continue;
    const pts = el.geometry.map((g) => toLocal(origin, g!.lat, g!.lon));
    if (pts.length < 2) continue;
    if (kind === "road") {
      const cls = t.highway.replace("_link", "");
      const tagged = Number.parseInt(t.maxspeed ?? "", 10);
      // Posted limits overstate urban travel speed, so 70% of the limit is used.
      const speedKmh = Number.isFinite(tagged) ? Math.round(tagged * (/mph/.test(t.maxspeed) ? 1.609 : 1) * 0.7) : DEFAULT_KMH[cls] ?? 25;
      const reversed = t.oneway === "-1";
      const oneWay = reversed || t.oneway === "yes" || t.junction === "roundabout" || (cls === "motorway" && t.oneway !== "no");
      let start = 0;
      let part = 0;
      for (let i = 1; i < pts.length; i++) {
        if (i < pts.length - 1 && (uses.get(el.nodes[i]) ?? 0) < 2) continue;
        const line = pts.slice(start, i + 1);
        out.push({
          ...base, id: `${id}-${part++}`, geom: { type: "LineString", coordinates: reversed ? line.reverse() : line },
          attrs: { class: cls, speedKmh, speedFrom: Number.isFinite(tagged) ? "70% of posted limit" : "road class default", oneWay, bridge: t.bridge === "yes", osm: `way/${el.id}` }
        });
        start = i;
      }
      continue;
    }
    const closed = el.nodes[0] === el.nodes[el.nodes.length - 1] && pts.length >= 4;
    const lineal = kind === "drain" || (kind === "water" && Boolean(t.waterway) && t.waterway !== "riverbank");
    if (kind === "building" && ++buildings > MAX_BUILDINGS) continue;
    if (lineal) out.push({ ...base, id, geom: { type: "LineString", coordinates: pts }, attrs: { osm: `way/${el.id}`, waterway: t.waterway } });
    else if (closed) out.push({ ...base, id, geom: { type: "Polygon", coordinates: [pts] }, attrs: { osm: `way/${el.id}` } });
  }
  return out;
}

export function osmAreaId(lat: number, lon: number, radius: number): string {
  return `osm:${lat.toFixed(4)},${lon.toFixed(4)},${radius}`;
}

export function parseAreaId(id: string): { lat: number; lon: number; radius: number } | null {
  const m = /^osm:(-?\d{1,2}\.\d{4}),(-?\d{1,3}\.\d{4}),(800|1500|2500)$/.exec(id);
  if (!m) return null;
  const [lat, lon, radius] = [Number(m[1]), Number(m[2]), Number(m[3])];
  return Math.abs(lat) <= 85 && Math.abs(lon) <= 180 ? { lat, lon, radius } : null;
}

const osmSource = (dataDate: string): Source => ({
  id: "osm", name: "OpenStreetMap", url: "https://www.openstreetmap.org/copyright", license: "ODbL 1.0", reliability: 0.75, fictional: false,
  note: `Volunteer mapping, database state of ${dataDate}. Each date is the feature's last edit, which may differ from when it was last checked on the ground.`
});

export async function importArea(db: PGlite, lat: number, lon: number, radius: number, label: string): Promise<AreaBundle> {
  const origin = { lat, lon };
  const around = `(around:${radius},${lat},${lon})`;
  const { elements, dataDate } = await overpass(`[out:json][timeout:25];(
    way${around}[highway~"^(${ROADS})$"];
    way${around}[building];
    nwr${around}[amenity~"^(hospital|school|college|university)$"];
    node${around}[highway=bus_stop];
    node${around}[railway~"^(station|halt|tram_stop)$"];
    way${around}[waterway~"^(river|stream|canal|drain|ditch)$"];
    way${around}[natural~"^(water|wood)$"];
    nwr${around}[power=substation];
    way${around}[landuse~"^(industrial|forest|recreation_ground)$"];
    way${around}[leisure~"^(park|garden|nature_reserve)$"];
  );out meta geom;`);
  const entities = toEntities(elements, origin, dataDate);
  const count = (k: EntityKind) => entities.filter((e) => e.kind === k).length;
  if (count("road") === 0) throw new Error("No roads are mapped here, so nothing can be simulated. Choose a point in a built-up area.");

  const id = osmAreaId(lat, lon, radius);
  const area = { id, label, fictional: false, origin };
  await writeArea(db, area, entities, []);
  await inferDependencies(db, id, 1.5);
  const gaps = ["Drain capacities, catchments and ground levels are not in OpenStreetMap, so rainfall and drain failure cannot be simulated here."];
  if (!count("hospital")) gaps.push(`No hospital is mapped within ${radius} m. Travel to hospital cannot be compared. Try a larger radius.`);
  if (!count("school")) gaps.push(`No school is mapped within ${radius} m.`);
  if (!count("transit_stop")) gaps.push("No stops are mapped. Absence from the map does not mean absence on the ground.");
  if (!count("industrial")) gaps.push("No industrial land is mapped, so expansion scenarios are unavailable.");
  if (count("transit_stop")) gaps.push("Transit routes and timetables are not linked, so stops are assumed to be in service unless you disrupt them.");
  if (count("building") >= MAX_BUILDINGS) gaps.push(`Only the first ${MAX_BUILDINGS} buildings were loaded.`);
  gaps.push("Travel stops at the edge of the loaded area, so detours outside it are not found.");
  const edge = Math.round(radius * 1.05);
  const third = Math.round(radius / 3);
  const bundle: AreaBundle = {
    ...area, extent: [-edge, -edge, edge, edge], builtAt: new Date().toISOString().slice(0, 10), entities, dependencies: await readDependencies(db, id),
    sources: [osmSource(dataDate)], claims: [], changes: [], gaps,
    sites: [
      { id: "A", name: "Location A", at: [0, 0], description: "The point you searched for" },
      { id: "B", name: "Location B", at: [third, -third], description: "Placeholder. Move it to the place you want to compare" }
    ]
  };
  await saveBundle(db, bundle);
  return bundle;
}
