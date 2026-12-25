import type { PGlite } from "@electric-sql/pglite";
import { detectChanges } from "./change";
import { DEMO_GRID, syntheticEpochs } from "./change-demo";
import { inferDependencies, readDependencies, writeArea } from "./db";
import { buildDistrict, DISTRICT_SOURCES } from "./district";
import type { AreaBundle, ChangeEvent } from "./types";

export const DEMO_ID = "vellmoor";

export function demoChanges(): ChangeEvent[] {
  const { epochs } = syntheticEpochs();
  const raster = [1, 2, 3].flatMap((i) => detectChanges(epochs[i - 1], epochs[i], DEMO_GRID, "V-SAT").events);
  const record: ChangeEvent = {
    id: "chg-east-bridge", kind: "new_road", from: "2022-02-10", to: "2023-02-10", areaHa: null, confidence: 0.92,
    center: [3360, 1960], cells: [], sourceId: "V-ROADS", detail: "East Bridge first appears in the 2023 register, giving the south side a second crossing"
  };
  return [...raster, record].sort((a, b) => b.to.localeCompare(a.to));
}

/** Builds the demonstration area through the same PostGIS path as real places. */
export async function buildDemoBundle(db: PGlite): Promise<AreaBundle> {
  const d = buildDistrict();
  const area = { id: DEMO_ID, label: "Vellmoor (fictional)", fictional: true, origin: null };
  await writeArea(db, area, d.entities, d.recorded);
  await inferDependencies(db, DEMO_ID);
  return {
    ...area, extent: d.extent, builtAt: "2026-12-23", entities: d.entities, dependencies: await readDependencies(db, DEMO_ID),
    sources: DISTRICT_SOURCES, claims: d.claims, sites: d.sites, changes: demoChanges(),
    gaps: ["No water or sewer pipe records, so loss of water supply is not modelled.", "Traffic volumes are unknown, so extra congestion on detours is not included."]
  };
}
