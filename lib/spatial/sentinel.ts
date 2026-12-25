import { toLatLon } from "./geometry";
import { detectChanges, type Epoch, type Grid } from "./change";
import type { ChangeEvent, Pt, Source } from "./types";

const STAC = "https://earth-search.aws.element84.com/v1/search";
const COG_HOST = "https://sentinel-cogs.s3.us-west-2.amazonaws.com/";
const CELL = 20;

export const SENTINEL_SOURCE: Source = {
  id: "sentinel-2", name: "Copernicus Sentinel-2 L2A", url: "https://registry.opendata.aws/sentinel-2-l2a-cogs/",
  license: "Contains modified Copernicus Sentinel data, free and open", reliability: 0.9, fictional: false,
  note: "10–20 m surface reflectance. A change in greenness or bareness shows that the surface changed, not what was built or why."
};

/** WGS84 to UTM, metres. Snyder series; agrees with PROJ to under a millimetre at these latitudes. */
export function toUtm(lat: number, lon: number, epsg: number): Pt {
  const zone = epsg % 100;
  const south = Math.floor(epsg / 100) === 327;
  const a = 6378137;
  const f = 1 / 298.257223563;
  const k0 = 0.9996;
  const e2 = f * (2 - f);
  const ep2 = e2 / (1 - e2);
  const rad = Math.PI / 180;
  const phi = lat * rad;
  const lam = (lon - (zone * 6 - 183)) * rad;
  const s = Math.sin(phi);
  const c = Math.cos(phi);
  const t = Math.tan(phi) ** 2;
  const n = a / Math.sqrt(1 - e2 * s * s);
  const cc = ep2 * c * c;
  const A = lam * c;
  const M = a * ((1 - e2 / 4 - (3 * e2 ** 2) / 64 - (5 * e2 ** 3) / 256) * phi
    - ((3 * e2) / 8 + (3 * e2 ** 2) / 32 + (45 * e2 ** 3) / 1024) * Math.sin(2 * phi)
    + ((15 * e2 ** 2) / 256 + (45 * e2 ** 3) / 1024) * Math.sin(4 * phi)
    - ((35 * e2 ** 3) / 3072) * Math.sin(6 * phi));
  const x = k0 * n * (A + ((1 - t + cc) * A ** 3) / 6 + ((5 - 18 * t + t * t + 72 * cc - 58 * ep2) * A ** 5) / 120) + 500000;
  const y = k0 * (M + n * Math.sqrt(t) * Math.sign(phi || 1) * (A ** 2 / 2 + ((5 - t + 9 * cc + 4 * cc * cc) * A ** 4) / 24 + ((61 - 58 * t + t * t + 600 * cc - 330 * ep2) * A ** 6) / 720));
  return [x, y + (south ? 10000000 : 0)];
}

interface StacItem {
  id: string;
  properties: Record<string, unknown> & { datetime: string };
  assets: Record<string, { href: string }>;
}

async function search(bbox: number[], from: string, to: string): Promise<StacItem[]> {
  const res = await fetch(STAC, {
    method: "POST", headers: { "Content-Type": "application/json" }, signal: AbortSignal.timeout(15_000), cache: "no-store",
    body: JSON.stringify({ collections: ["sentinel-2-l2a"], bbox, datetime: `${from}T00:00:00Z/${to}T23:59:59Z`, query: { "eo:cloud_cover": { lt: 40 } }, limit: 40 })
  });
  if (!res.ok) throw new Error(`The satellite catalogue answered with HTTP ${res.status}. Try again shortly.`);
  const json = (await res.json()) as { features?: StacItem[] };
  return json.features ?? [];
}

/** Reads one band onto the local grid, sampling at each cell centre. */
async function band(item: StacItem, key: string, grid: Grid, utm: Pt[], average: boolean): Promise<Float32Array> {
  const href = item.assets[key]?.href;
  if (!href?.startsWith(COG_HOST)) throw new Error("The scene is missing a band.");
  const { fromUrl } = await import("geotiff");
  const image = await (await fromUrl(href, {}, AbortSignal.timeout(25_000))).getImage();
  const [ox, oy] = image.getOrigin();
  const [rx, ry] = image.getResolution();
  const xs = utm.map((p) => p[0]);
  const ys = utm.map((p) => p[1]);
  const px = (x: number) => (x - ox) / rx;
  const py = (y: number) => (y - oy) / ry;
  const lo = (v: number) => Math.max(0, Math.floor(v) - 2);
  let [x0, x1, y0, y1] = [Infinity, -Infinity, Infinity, -Infinity];
  for (let i = 0; i < xs.length; i++) { x0 = Math.min(x0, px(xs[i])); x1 = Math.max(x1, px(xs[i])); y0 = Math.min(y0, py(ys[i])); y1 = Math.max(y1, py(ys[i])); }
  const win = [lo(x0), lo(y0), Math.min(image.getWidth(), Math.ceil(x1) + 2), Math.min(image.getHeight(), Math.ceil(y1) + 2)];
  if (win[2] <= win[0] || win[3] <= win[1]) throw new Error("The scene does not cover this area.");
  const [data] = (await image.readRasters({ window: win, signal: AbortSignal.timeout(25_000) })) as unknown as [ArrayLike<number>];
  const w = win[2] - win[0];
  const h = win[3] - win[1];
  const at = (x: number, y: number) => (x < 0 || y < 0 || x >= w || y >= h ? NaN : data[y * w + x]);
  const out = new Float32Array(grid.width * grid.height);
  for (let i = 0; i < out.length; i++) {
    const fx = px(xs[i]) - win[0];
    const fy = py(ys[i]) - win[1];
    if (average) {
      const [cx, cy] = [Math.round(fx), Math.round(fy)];
      out[i] = (at(cx, cy) + at(cx - 1, cy) + at(cx, cy - 1) + at(cx - 1, cy - 1)) / 4;
    } else out[i] = at(Math.floor(fx), Math.floor(fy));
  }
  return out;
}

export interface SceneEpoch extends Epoch { sceneId: string; clearShare: number }

export async function loadEpoch(origin: { lat: number; lon: number }, grid: Grid, around: string, windowDays = 35): Promise<SceneEpoch> {
  const day = 86_400_000;
  const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
  const t = Date.parse(around);
  const half = (grid.width * grid.cell) / 2;
  const [sw, ne] = [toLatLon(origin, [-half, -half]), toLatLon(origin, [half, half])];
  const items = await search([sw.lon, sw.lat, ne.lon, ne.lat], iso(t - windowDays * day), iso(Math.min(t + windowDays * day, Date.now())));
  // One percent of cloud costs as much as one day away from the requested date.
  const penalty = (i: StacItem) => Number(i.properties["eo:cloud_cover"]) + Math.abs(Date.parse(i.properties.datetime) - t) / day;
  items.sort((a, b) => penalty(a) - penalty(b));
  let reason = "no scene under 40% cloud";
  for (const item of items.slice(0, 5)) {
    const epsg = Number(item.properties["proj:epsg"] ?? String(item.properties["proj:code"] ?? "").replace("EPSG:", ""));
    if (!epsg) continue;
    const utm: Pt[] = [];
    for (let r = 0; r < grid.height; r++) for (let c = 0; c < grid.width; c++) {
      const p = toLatLon(origin, [grid.left + (c + 0.5) * grid.cell, grid.top - (r + 0.5) * grid.cell]);
      utm.push(toUtm(p.lat, p.lon, epsg));
    }
    try {
      const scl = await band(item, "scl", grid, utm, false);
      // Scene classes 4–7: vegetation, bare, water, unclassified. Everything else is cloud, shadow, snow or missing.
      const clear = scl.reduce((n, v) => n + (v >= 4 && v <= 7 ? 1 : 0), 0) / scl.length;
      if (clear < 0.8) { reason = `only ${Math.round(clear * 100)}% of the area was clear`; continue; }
      const [red, nir, green, swir] = await Promise.all([band(item, "red", grid, utm, true), band(item, "nir", grid, utm, true), band(item, "green", grid, utm, true), band(item, "swir16", grid, utm, false)]);
      const offset = Number.parseFloat(String(item.properties["s2:processing_baseline"] ?? "0")) >= 4 && item.properties["earthsearch:boa_offset_applied"] !== true ? -1000 : 0;
      const ratio = (a: number, b: number) => { const [x, y] = [Math.max(1, a + offset), Math.max(1, b + offset)]; return (x - y) / (x + y); };
      const n = scl.length;
      const e: SceneEpoch = { date: item.properties.datetime.slice(0, 10), sceneId: item.id, clearShare: clear, ndvi: new Float32Array(n), ndbi: new Float32Array(n), ndwi: new Float32Array(n) };
      for (let i = 0; i < n; i++) {
        const ok = scl[i] >= 4 && scl[i] <= 7;
        e.ndvi[i] = ok ? ratio(nir[i], red[i]) : NaN;
        e.ndbi[i] = ok ? ratio(swir[i], nir[i]) : NaN;
        e.ndwi[i] = ok ? ratio(green[i], nir[i]) : NaN;
      }
      return e;
    } catch (err) {
      reason = err instanceof Error ? err.message : "a scene could not be read";
    }
  }
  throw new Error(`No usable satellite image within ${windowDays} days of ${around}: ${reason}. Try another month.`);
}

export interface SatelliteChange { events: ChangeEvent[]; from: string; to: string; scenes: string[]; validShare: number; source: Source }

export async function satelliteChange(origin: { lat: number; lon: number }, radiusM: number, from: string, to: string): Promise<SatelliteChange> {
  const size = Math.round((radiusM * 2) / CELL);
  const grid: Grid = { width: size, height: size, cell: CELL, left: -radiusM, top: radiusM };
  // Keep the two search windows apart so both dates can never resolve to the same scene.
  const gapDays = (Date.parse(to) - Date.parse(from)) / 86_400_000;
  if (gapDays < 14) throw new Error("Choose two dates at least two weeks apart.");
  const windowDays = Math.min(35, Math.floor(gapDays / 2) - 1);
  const [before, after] = await Promise.all([loadEpoch(origin, grid, from, windowDays), loadEpoch(origin, grid, to, windowDays)]);
  const { events, validShare } = detectChanges(before, after, grid, SENTINEL_SOURCE.id);
  return { events: events.slice(0, 60), from: before.date, to: after.date, scenes: [before.sceneId, after.sceneId], validShare, source: SENTINEL_SOURCE };
}
