import { NextResponse, type NextRequest } from "next/server";
import { loadBundle, spatialDb } from "@/lib/spatial/db";
import { fail, guard } from "@/lib/spatial/api";
import { importArea, parseAreaId } from "@/lib/spatial/osm";
import { geocodeLocation } from "@/lib/providers/nominatim";
import { readJsonWithLimit } from "@/lib/request-body";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Imports a real place: { query } or { lat, lon }, plus { radius: 800 | 1500 | 2500 }. */
export async function POST(request: NextRequest) {
  const stop = await guard(request, "spatial-area", 6);
  if (stop) return stop;
  const body = await readJsonWithLimit(request, 4096);
  if (!body.ok) return fail(body.status, body.error);
  if (!body.value || typeof body.value !== "object") return fail(400, "Request body must be a JSON object.");
  const input = body.value as { query?: unknown; lat?: unknown; lon?: unknown; radius?: unknown; label?: unknown };
  const radius = input.radius === undefined ? 1500 : input.radius;
  let lat: number;
  let lon: number;
  let label = typeof input.label === "string" ? input.label.trim().slice(0, 120) : "";
  if (typeof input.lat === "number" && typeof input.lon === "number") {
    [lat, lon] = [input.lat, input.lon];
  } else {
    const query = typeof input.query === "string" ? input.query.trim() : "";
    if (query.length < 3 || query.length > 180) return fail(400, "Enter a place name between 3 and 180 characters.");
    try {
      const place = await geocodeLocation(query);
      [lat, lon, label] = [place.latitude, place.longitude, label || place.label];
    } catch (e) {
      const none = e instanceof Error && e.message.includes("No matching location");
      return fail(none ? 404 : 502, none ? `No place found for "${query}". Add a city or country.` : "The place search service failed. Try again shortly.");
    }
  }
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return fail(400, "Coordinates must be numbers.");
  const id = `osm:${lat.toFixed(4)},${lon.toFixed(4)},${String(radius)}`;
  const parsed = parseAreaId(id);
  if (!parsed) return fail(400, "Coordinates must be on land between 85°S and 85°N, with a radius of 800, 1500 or 2500 m.");
  try {
    const db = await spatialDb();
    let bundle = await loadBundle(db, id, 24);
    if (!bundle) {
      try {
        bundle = await importArea(db, parsed.lat, parsed.lon, parsed.radius, label || `${lat.toFixed(4)}, ${lon.toFixed(4)}`);
      } catch (e) {
        // An older copy is still useful: every record in it carries its own date, so its age is not hidden.
        bundle = await loadBundle(db, id, 24 * 60);
        if (!bundle) throw e;
      }
    }
    return NextResponse.json(bundle, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    const message = e instanceof Error ? e.message : "";
    // Only messages written for users are passed on; database errors are logged instead.
    if (/^(No roads are mapped|The OpenStreetMap|No OpenStreetMap)/.test(message)) return fail(502, message);
    console.error("spatial import failed", e);
    return fail(500, "The area could not be built. Try again or choose a smaller radius.");
  }
}
