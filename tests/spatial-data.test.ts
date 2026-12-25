import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { NextRequest } from "next/server";
import demoJson from "@/lib/spatial/generated/demo.json";
import { loadBundle, openSpatialDb, saveBundle } from "@/lib/spatial/db";
import { buildDemoBundle } from "@/lib/spatial/demo";
import { importArea, overpass, parseAreaId, toEntities, type OsmElement } from "@/lib/spatial/osm";
import type { AreaBundle } from "@/lib/spatial/types";

const demo = demoJson as unknown as AreaBundle;
const at = (lat: number, lon: number) => ({ lat, lon });
/** Two crossing streets, a building on one of them, and a hospital. */
const ELEMENTS: OsmElement[] = [
  { type: "way", id: 1, timestamp: "2024-05-01T00:00:00Z", tags: { highway: "residential", name: "East Street" }, nodes: [1, 2, 3], geometry: [at(10, 20), at(10, 20.002), at(10, 20.004)] },
  { type: "way", id: 2, timestamp: "2023-01-01T00:00:00Z", tags: { highway: "primary", name: "North Street", maxspeed: "50" }, nodes: [4, 2, 5], geometry: [at(9.998, 20.002), at(10, 20.002), at(10.002, 20.002)] },
  { type: "way", id: 3, timestamp: "2022-01-01T00:00:00Z", tags: { building: "yes" }, nodes: [6, 7, 8, 6], geometry: [at(10.0001, 20.001), at(10.0002, 20.001), at(10.0002, 20.0011), at(10.0001, 20.001)] },
  { type: "node", id: 9, timestamp: "2025-01-01T00:00:00Z", tags: { amenity: "hospital", name: "Test Hospital" }, lat: 10.0018, lon: 20.0021 }
];
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.useRealTimers(); });

describe("OpenStreetMap import", () => {
  it("accepts only supported area ids", () => {
    expect(parseAreaId("osm:12.9352,77.6245,1500")).toMatchObject({ radius: 1500 });
    for (const bad of ["osm:91,0,1500", "osm:12,77,9000", "vellmoor", "osm:1,2,1500;drop table"]) expect(parseAreaId(bad), bad).toBeNull();
  });

  it("splits roads at shared nodes and keeps the mapping date", () => {
    const list = toEntities(ELEMENTS, at(10, 20), "2026-01-01");
    expect(list.filter((e) => e.kind === "road")).toHaveLength(4);
    expect(list.filter((e) => e.kind === "building")).toHaveLength(1);
    expect(list.find((e) => e.kind === "hospital")?.name).toBe("Test Hospital");
  });

  it("tries the next server, then waits and goes round again", async () => {
    vi.stubEnv("OVERPASS_API_URLS", "https://one.example/i;https://two.example/i");
    vi.useFakeTimers();
    const fetch = vi.fn().mockResolvedValueOnce(reply({}, 502)).mockResolvedValueOnce(reply({ elements: [], remark: "timed out" }))
      .mockResolvedValueOnce(reply({ elements: [], osm3s: { timestamp_osm_base: "2026-12-01T00:00:00Z" } }));
    vi.stubGlobal("fetch", fetch);
    const done = overpass("q");
    await vi.advanceTimersByTimeAsync(3000);
    await expect(done).resolves.toEqual({ elements: [], dataDate: "2026-12-01" });
    expect(fetch.mock.calls.map((c) => c[0])).toEqual(["https://one.example/i", "https://two.example/i", "https://one.example/i"]);
  });

  it("says the servers are busy instead of returning partial data", async () => {
    vi.stubEnv("OVERPASS_API_URLS", "https://one.example/i");
    vi.useFakeTimers();
    vi.stubGlobal("fetch", vi.fn(async () => reply({ elements: [{}], remark: "out of memory" })));
    const done = expect(overpass("q")).rejects.toThrow(/busy or unreachable/);
    await vi.advanceTimersByTimeAsync(60_000);
    await done;
  });
});

describe("spatial database", () => {
  let db: PGlite;
  beforeAll(async () => { db = await openSpatialDb(); }, 120_000);

  it("rebuilds the saved demonstration graph exactly", async () => {
    const fresh = await buildDemoBundle(db);
    const plain = (b: AreaBundle) => JSON.parse(JSON.stringify({ ...b, builtAt: "" }));
    expect(plain(fresh)).toEqual(plain(demo));
  }, 60_000);

  it("imports an area, infers its links in PostGIS and reloads it", async () => {
    vi.stubEnv("OVERPASS_API_URLS", "https://one.example/i");
    vi.stubGlobal("fetch", vi.fn(async () => reply({ elements: ELEMENTS, osm3s: { timestamp_osm_base: "2026-12-01T00:00:00Z" } })));
    const bundle = await importArea(db, 10, 20, 800, "Test place");
    expect(bundle.fictional).toBe(false);
    const relations = new Set(bundle.dependencies.map((d) => d.relation));
    expect(relations).toContain("connects_to");
    expect(relations).toContain("gives_access_to");
    expect(bundle.dependencies.every((d) => d.confidence > 0 && d.confidence <= 1 && d.rule)).toBe(true);
    // Nothing maps drains here, and the gap is stated rather than read as "no flood risk".
    expect(bundle.gaps.join(" ")).toMatch(/drain|flood/i);
    await saveBundle(db, bundle);
    expect((await loadBundle(db, bundle.id, 1))?.label).toBe("Test place");
    expect(await loadBundle(db, "osm:0.0000,0.0000,800", 1)).toBeNull();
  }, 60_000);

  it("reports a place with no roads", async () => {
    vi.stubEnv("OVERPASS_API_URLS", "https://one.example/i");
    vi.stubGlobal("fetch", vi.fn(async () => reply({ elements: [] })));
    await expect(importArea(db, 0, 0, 800, "Sea")).rejects.toThrow(/No roads are mapped/);
  });
});

describe("spatial API", () => {
  const post = (path: string, body: unknown) => new NextRequest(`http://localhost${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

  it("simulates the demo and rejects bad input", async () => {
    const { POST } = await import("@/app/api/spatial/simulate/route");
    const scenario = { id: "r", name: "Rain", interventions: [{ type: "rainfall", mmPerHour: 60, hours: 1 }] };
    const ok = await POST(post("/api/spatial/simulate", { areaId: "vellmoor", scenario, asOf: "2026-12-23" }));
    expect(ok.status).toBe(200);
    expect((await ok.json()).consequences.length).toBeGreaterThan(0);
    expect((await POST(post("/api/spatial/simulate", { areaId: "vellmoor", scenario: {} }))).status).toBe(400);
    expect((await POST(post("/api/spatial/simulate", { areaId: "nowhere", scenario }))).status).toBe(404);
    expect((await POST(post("/api/spatial/simulate", { areaId: "vellmoor", scenario, sites: [] }))).status).toBe(400);
    expect((await POST(post("/api/spatial/simulate", { areaId: "vellmoor", scenario, asOf: "yesterday" }))).status).toBe(400);
  });

  it("validates import and change requests before calling any provider", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const areas = await import("@/app/api/spatial/areas/route");
    expect((await areas.POST(post("/api/spatial/areas", { query: "ab" }))).status).toBe(400);
    expect((await areas.POST(post("/api/spatial/areas", { lat: 95, lon: 0 }))).status).toBe(400);
    const changes = await import("@/app/api/spatial/changes/route");
    const get = (q: string) => changes.GET(new NextRequest(`http://localhost/api/spatial/changes?${q}`));
    expect((await get("area=vellmoor&from=2024-01-01&to=2025-01-01&source=satellite")).status).toBeGreaterThanOrEqual(400);
    expect((await get("area=osm:12.9352,77.6245,1500&from=2025-01-01&to=2024-01-01&source=map")).status).toBe(400);
    expect(fetch).not.toHaveBeenCalled();
  });
});
