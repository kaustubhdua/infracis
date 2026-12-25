import type { Entity, Geometry, Pt } from "./types";

export const dist = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1]);

export function lineLength(line: Pt[]): number {
  let total = 0;
  for (let i = 1; i < line.length; i++) total += dist(line[i - 1], line[i]);
  return total;
}

export function pointSegment(p: Pt, a: Pt, b: Pt): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2));
  return dist(p, [a[0] + t * dx, a[1] + t * dy]);
}

function insideRing(p: Pt, ring: Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Distance in metres from a point to a geometry; 0 when inside a polygon. */
export function distanceTo(p: Pt, geom: Geometry): number {
  if (geom.type === "Point") return dist(p, geom.coordinates);
  const line = geom.type === "LineString" ? geom.coordinates : geom.coordinates[0];
  if (geom.type === "Polygon" && insideRing(p, line)) return 0;
  let best = Infinity;
  for (let i = 1; i < line.length; i++) best = Math.min(best, pointSegment(p, line[i - 1], line[i]));
  return best;
}

export function centerOf(geom: Geometry): Pt {
  if (geom.type === "Point") return geom.coordinates;
  if (geom.type === "LineString") {
    const line = geom.coordinates;
    const half = lineLength(line) / 2;
    let run = 0;
    for (let i = 1; i < line.length; i++) {
      const d = dist(line[i - 1], line[i]);
      if (run + d >= half && d > 0) {
        const t = (half - run) / d;
        return [line[i - 1][0] + t * (line[i][0] - line[i - 1][0]), line[i - 1][1] + t * (line[i][1] - line[i - 1][1])];
      }
      run += d;
    }
    return line[0];
  }
  const ring = geom.coordinates[0];
  const n = ring.length - 1 || 1;
  return [ring.slice(0, n).reduce((s, p) => s + p[0], 0) / n, ring.slice(0, n).reduce((s, p) => s + p[1], 0) / n];
}

/** Low point of a drain: recorded if surveyed, otherwise its downstream end. */
export function lowPoint(drain: Entity): Pt {
  const lp = drain.attrs.lowPoint;
  if (Array.isArray(lp) && lp.length === 2) return [lp[0], lp[1]];
  return drain.geom.type === "LineString" ? drain.geom.coordinates[drain.geom.coordinates.length - 1] : centerOf(drain.geom);
}

const EARTH = 6371008.8;
const rad = Math.PI / 180;

/** Equirectangular plane centred on `origin`. Error is under 0.1% within 5 km. */
export function toLocal(origin: { lat: number; lon: number }, lat: number, lon: number): Pt {
  return [
    Math.round((lon - origin.lon) * rad * EARTH * Math.cos(origin.lat * rad) * 10) / 10,
    Math.round((lat - origin.lat) * rad * EARTH * 10) / 10
  ];
}

export function toLatLon(origin: { lat: number; lon: number }, p: Pt): { lat: number; lon: number } {
  return { lat: origin.lat + p[1] / EARTH / rad, lon: origin.lon + p[0] / (EARTH * Math.cos(origin.lat * rad)) / rad };
}
