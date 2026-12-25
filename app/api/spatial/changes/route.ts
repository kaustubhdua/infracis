import { NextResponse, type NextRequest } from "next/server";
import { fail, guard } from "@/lib/spatial/api";
import { HISTORY_SOURCE, mapHistory } from "@/lib/spatial/map-history";
import { parseAreaId } from "@/lib/spatial/osm";
import { satelliteChange, SENTINEL_SOURCE } from "@/lib/spatial/sentinel";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 90;

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** GET ?area=osm:lat,lon,radius&from=YYYY-MM-DD&to=YYYY-MM-DD&source=satellite|map */
export async function GET(request: NextRequest) {
  const q = request.nextUrl.searchParams;
  const place = parseAreaId(q.get("area") ?? "");
  if (!place) return fail(400, "Load a real place first. Change history needs its coordinates.");
  const [from, to] = [q.get("from") ?? "", q.get("to") ?? ""];
  const today = new Date().toISOString().slice(0, 10);
  if (!DATE.test(from) || !DATE.test(to) || Number.isNaN(Date.parse(from)) || Number.isNaN(Date.parse(to))) return fail(400, "Give both dates as YYYY-MM-DD.");
  if (from >= to || to > today) return fail(400, "The first date must be before the second, and neither can be in the future.");
  const satellite = q.get("source") !== "map";
  if (satellite && from < "2017-04-01") return fail(400, "Surface-reflectance images start in April 2017 or later, depending on the region.");
  const stop = await guard(request, "spatial-change", 6);
  if (stop) return stop;
  try {
    if (!satellite) {
      const events = await mapHistory(place, place.radius, from, to);
      return NextResponse.json({ events, from, to, scenes: [], validShare: 1, source: HISTORY_SOURCE });
    }
    return NextResponse.json(await satelliteChange(place, place.radius, from, to));
  } catch (e) {
    const message = e instanceof Error ? e.message : "";
    if (/^(No usable|The satellite|The OpenStreetMap|No OpenStreetMap|Choose two)/.test(message)) return fail(502, message);
    console.error("change detection failed", e);
    return fail(502, `${satellite ? SENTINEL_SOURCE.name : HISTORY_SOURCE.name} could not be read. Try again shortly.`);
  }
}
