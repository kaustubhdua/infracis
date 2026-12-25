import { toLocal } from "./geometry";
import { overpass } from "./osm";
import type { ChangeEvent, Source } from "./types";

export const HISTORY_SOURCE: Source = {
  id: "osm-history", name: "OpenStreetMap history", url: "https://wiki.openstreetmap.org/wiki/Overpass_API/Overpass_QL#Date",
  license: "ODbL 1.0", reliability: 0.5, fictional: false,
  note: "Compares two dated states of the map. A feature can be mapped years after it was built, so this shows when it was recorded, not when it appeared."
};

const CELL = 200;

/** Features present on `to` but absent on `from`, grouped into 200 m cells. */
export async function mapHistory(origin: { lat: number; lon: number }, radiusM: number, from: string, to: string): Promise<ChangeEvent[]> {
  const query = (date: string) => `[out:json][timeout:25][date:"${date}T00:00:00Z"];(
    way(around:${radiusM},${origin.lat},${origin.lon})[highway~"^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street)$"];
    way(around:${radiusM},${origin.lat},${origin.lon})[building];);out tags center;`;
  type Centred = { id: number; tags?: Record<string, string>; center?: { lat: number; lon: number } };
  // One after the other: public servers limit simultaneous queries per client.
  const before = new Set((await overpass(query(from))).elements.map((e) => e.id));
  const after = (await overpass(query(to))).elements as unknown as Centred[];
  const cells = new Map<string, { kind: "new_road" | "new_buildings"; x: number; y: number; n: number; names: Set<string> }>();
  for (const e of after) {
    if (before.has(e.id) || !e.center) continue;
    const kind = e.tags?.building ? "new_buildings" : "new_road";
    const [px, py] = toLocal(origin, e.center.lat, e.center.lon);
    const [x, y] = [Math.floor(px / CELL), Math.floor(py / CELL)];
    const key = `${kind}:${x}:${y}`;
    const c = cells.get(key) ?? { kind, x, y, n: 0, names: new Set<string>() };
    c.n++;
    if (e.tags?.name) c.names.add(e.tags.name);
    cells.set(key, c);
  }
  return [...cells.values()].filter((c) => c.kind === "new_road" || c.n >= 3).sort((a, b) => b.n - a.n).slice(0, 40).map((c) => ({
    id: `hist-${c.kind}-${c.x}-${c.y}-${from}-${to}`, kind: c.kind, from, to, areaHa: null,
    confidence: Math.round(HISTORY_SOURCE.reliability * (1 - Math.exp(-c.n / 3)) * 100) / 100,
    center: [(c.x + 0.5) * CELL, (c.y + 0.5) * CELL], cells: [[c.x * CELL, c.y * CELL, CELL, CELL]], sourceId: HISTORY_SOURCE.id,
    detail: c.kind === "new_buildings" ? `${c.n} buildings newly mapped in this 200 m square`
      : `${c.n} road section${c.n > 1 ? "s" : ""} newly mapped${c.names.size ? `: ${[...c.names].slice(0, 2).join(", ")}` : ""}`
  }));
}
