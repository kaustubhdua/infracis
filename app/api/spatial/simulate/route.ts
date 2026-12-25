import { NextResponse, type NextRequest } from "next/server";
import demo from "@/lib/spatial/generated/demo.json";
import { loadBundle, spatialDb } from "@/lib/spatial/db";
import { fail, guard } from "@/lib/spatial/api";
import { parseAreaId } from "@/lib/spatial/osm";
import { simulate } from "@/lib/spatial/simulate";
import type { AreaBundle } from "@/lib/spatial/types";
import { isScenario, isSite } from "@/lib/spatial/validate";
import { readJsonWithLimit } from "@/lib/request-body";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

/**
 * The same engine the page runs in the browser, for other programs:
 * { areaId, scenario, sites?, asOf? }. A real area must have been imported first.
 */
export async function POST(request: NextRequest) {
  const stop = await guard(request, "spatial-simulate", 30);
  if (stop) return stop;
  const body = await readJsonWithLimit(request, 32 * 1024);
  if (!body.ok) return fail(body.status, body.error);
  const input = (body.value ?? {}) as { areaId?: unknown; scenario?: unknown; sites?: unknown; asOf?: unknown };
  if (!isScenario(input.scenario)) return fail(400, "scenario must have an id, a name and up to 10 valid interventions.");
  const asOf = input.asOf === undefined ? new Date().toISOString().slice(0, 10) : input.asOf;
  if (typeof asOf !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(asOf) || Number.isNaN(Date.parse(asOf))) return fail(400, "asOf must be YYYY-MM-DD.");
  let bundle: AreaBundle | null = null;
  if (input.areaId === demo.id) bundle = demo as unknown as AreaBundle;
  else if (typeof input.areaId === "string" && parseAreaId(input.areaId)) bundle = await loadBundle(await spatialDb(), input.areaId, 24 * 30);
  if (!bundle) return fail(404, "Unknown area. Import it first with POST /api/spatial/areas.");
  const sites = input.sites === undefined ? bundle.sites : input.sites;
  if (!Array.isArray(sites) || sites.length < 1 || sites.length > 4 || !sites.every(isSite)) return fail(400, "sites must be 1 to 4 locations with id, name and at.");
  try {
    return NextResponse.json(simulate(bundle, input.scenario, sites, { asOf }), { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return fail(422, e instanceof Error ? e.message : "The scenario could not be run.");
  }
}
