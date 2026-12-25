import { readFile, mkdir } from "node:fs/promises";
import path from "node:path";
import type { PGlite } from "@electric-sql/pglite";
import type { AreaBundle, Dependency, Entity } from "./types";

const MIGRATION = path.join(process.cwd(), "supabase", "migrations", "202612230001_spatial_graph.sql");

/** Opens an embedded Postgres with PostGIS and applies the migration. */
export async function openSpatialDb(dataDir?: string): Promise<PGlite> {
  const [{ PGlite: Lite }, { postgis }] = await Promise.all([
    import("@electric-sql/pglite"), import("@electric-sql/pglite-postgis")
  ]);
  if (dataDir) await mkdir(dataDir, { recursive: true });
  const db = new Lite({ dataDir, extensions: { postgis } });
  await db.exec(await readFile(MIGRATION, "utf8"));
  return db as unknown as PGlite;
}

const holder = globalThis as unknown as { infracisDb?: Promise<PGlite> };

/** One database per server process. Persistent on disk locally, in memory on serverless hosts. */
export function spatialDb(): Promise<PGlite> {
  holder.infracisDb ??= openSpatialDb(process.env.VERCEL || process.env.NETLIFY ? undefined : path.join(process.cwd(), ".data", "spatial"))
    .catch((err) => { holder.infracisDb = undefined; throw err; });
  return holder.infracisDb;
}

/**
 * Rules that turn geometry into dependencies. `d` is distance in metres.
 * Confidence falls with distance, and for nearest-neighbour rules also when a
 * second candidate is almost as close, because the choice is then ambiguous.
 */
const rules = (SNAP: number): Array<{ sql: string }> => [
  {
    // Roads that share an end point.
    sql: `select a.id f, b.id t, 'connects_to' r, greatest(0.5, 1 - d / 30) c, d, 'Road ends meet within ${SNAP} m' rule
      from spatial_entity a join spatial_entity b on b.area_id = a.area_id and b.kind = 'road' and b.id <> a.id and ST_DWithin(a.geom, b.geom, ${SNAP})
      cross join lateral (select least(
        ST_Distance(ST_StartPoint(a.geom), ST_StartPoint(b.geom)), ST_Distance(ST_StartPoint(a.geom), ST_EndPoint(b.geom)),
        ST_Distance(ST_EndPoint(a.geom), ST_StartPoint(b.geom)), ST_Distance(ST_EndPoint(a.geom), ST_EndPoint(b.geom))) d) x
      where a.area_id = $1 and a.kind = 'road' and d <= ${SNAP}`
  },
  {
    // Each building or facility takes access from its nearest road, found with the GiST index.
    sql: `select n[1] f, e.id t, 'gives_access_to' r,
        greatest(0.3, least(0.95, 0.55 + 0.4 * (1 - ds[1] / greatest(coalesce(ds[2], 200), 1)))) c, ds[1] d, 'Nearest road within 150 m' rule
      from spatial_entity e cross join lateral (
        select array_agg(id order by d) n, array_agg(d order by d) ds from (
          select q.id, q.geom <-> e.geom d from spatial_entity q
          where q.area_id = e.area_id and q.kind = 'road' order by q.geom <-> e.geom limit 2) k) x
      where e.area_id = $1 and e.kind in ('building','school','hospital','transit_stop','industrial') and ds[1] <= 150`
  },
  {
    // Drains whose downstream end meets the start of another drain or a watercourse.
    sql: `select a.id f, b.id t, 'discharges_to' r, greatest(0.4, 0.9 - d / 60) c, d, 'Drain end within ${SNAP} m of the next drain start, or 45 m of water' rule
      from spatial_entity a join spatial_entity b on b.area_id = a.area_id and b.id <> a.id and b.kind in ('drain','water') and ST_DWithin(a.geom, b.geom, 45)
      cross join lateral (select case when b.kind = 'drain' then ST_Distance(ST_EndPoint(a.geom), ST_StartPoint(b.geom)) else ST_Distance(ST_EndPoint(a.geom), b.geom) end d) x
      where a.area_id = $1 and a.kind = 'drain' and GeometryType(a.geom) = 'LINESTRING' and (GeometryType(b.geom) = 'LINESTRING' or b.kind = 'water')
        and d <= case when b.kind = 'drain' then ${SNAP} else 45 end`
  },
  {
    // What sits inside the pond that forms at a drain's low point.
    sql: `select a.id f, b.id t, 'floods_onto' r, greatest(0.45, 0.9 - 0.45 * d / pr) c, d, 'Within the ponding radius of the drain low point' rule
      from spatial_entity a
      cross join lateral (select coalesce((a.attrs->>'pondRadius')::float, 25) pr,
        case when a.attrs ? 'lowPoint' then ST_MakePoint((a.attrs->'lowPoint'->>0)::float, (a.attrs->'lowPoint'->>1)::float) else ST_EndPoint(a.geom) end lp) p
      join spatial_entity b on b.area_id = a.area_id and b.kind in ('road','building','utility','school','hospital','transit_stop') and ST_DWithin(b.geom, lp, pr)
      cross join lateral (select ST_Distance(b.geom, lp) d) x
      where a.area_id = $1 and a.kind = 'drain' and GeometryType(a.geom) = 'LINESTRING'`
  },
  {
    sql: `select a.id f, b.id t, 'exposes' r, greatest(0.4, 0.9 - 0.5 * d / br) c, d, 'Inside the industrial screening distance' rule
      from spatial_entity a cross join lateral (select coalesce((a.attrs->>'bufferM')::float, 500) br) p
      join spatial_entity b on b.area_id = a.area_id and b.kind in ('building','school','hospital') and ST_DWithin(a.geom, b.geom, br)
      cross join lateral (select ST_Distance(a.geom, b.geom) d) x
      where a.area_id = $1 and a.kind = 'industrial'`
  },
  {
    sql: `select a.id f, b.id t, 'absorbs_runoff_for' r, greatest(0.4, 0.8 - d / 250) c, d, 'Green space within 100 m of the drain' rule
      from spatial_entity a join spatial_entity b on b.area_id = a.area_id and b.kind = 'drain' and ST_DWithin(a.geom, b.geom, 100)
      cross join lateral (select ST_Distance(a.geom, b.geom) d) x
      where a.area_id = $1 and a.kind = 'green'`
  }
];

export async function writeArea(db: PGlite, area: Pick<AreaBundle, "id" | "label" | "fictional" | "origin">, entities: Entity[], recorded: Dependency[]): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.query("delete from spatial_area where id = $1", [area.id]);
    await tx.query("insert into spatial_area (id, label, fictional, origin_lat, origin_lon) values ($1,$2,$3,$4,$5)",
      [area.id, area.label, area.fictional, area.origin?.lat ?? null, area.origin?.lon ?? null]);
    for (let i = 0; i < entities.length; i += 500) {
      await tx.query(
        `insert into spatial_entity (area_id, id, kind, name, attrs, source_id, observed_at, geom)
         select $1, r.id, r.kind, r.name, r.attrs, r."sourceId", r."observedAt", ST_SetSRID(ST_GeomFromGeoJSON(r.geom::text), 0)
         from jsonb_to_recordset($2::jsonb) as r(id text, kind text, name text, attrs jsonb, "sourceId" text, "observedAt" date, geom jsonb)`,
        [area.id, JSON.stringify(entities.slice(i, i + 500))]);
    }
    if (recorded.length) {
      await tx.query(
        `insert into spatial_dependency (area_id, from_id, to_id, relation, method, confidence, distance_m, source_id, rule)
         select $1, r."from", r."to", r.relation, 'recorded', r.confidence, null, r."sourceId", r.rule
         from jsonb_to_recordset($2::jsonb) as r("from" text, "to" text, relation text, confidence real, "sourceId" text, rule text)`,
        [area.id, JSON.stringify(recorded)]);
    }
  });
  await db.exec("analyze spatial_entity");
}

/** Runs the inference rules. A recorded link always wins over an inferred one. */
export async function inferDependencies(db: PGlite, areaId: string, snapM = 15): Promise<void> {
  for (const { sql } of rules(snapM)) {
    await db.query(
      `insert into spatial_dependency (area_id, from_id, to_id, relation, method, confidence, distance_m, source_id, rule)
       select $1, f, t, r, 'inferred', c, d, null, rule from (${sql}) q on conflict do nothing`, [areaId]);
  }
}

export async function readDependencies(db: PGlite, areaId: string): Promise<Dependency[]> {
  const { rows } = await db.query<{ f: string; t: string; relation: Dependency["relation"]; method: Dependency["method"]; c: number; d: number | null; s: string | null; rule: string }>(
    `select from_id f, to_id t, relation, method, confidence c, distance_m d, source_id s, rule
     from spatial_dependency where area_id = $1 order by relation, from_id, to_id`, [areaId]);
  return rows.map((r) => ({
    id: `${r.f}>${r.relation}>${r.t}`, from: r.f, to: r.t, relation: r.relation, method: r.method,
    confidence: Math.round(r.c * 100) / 100, distanceM: r.d === null ? null : Math.round(r.d * 10) / 10, sourceId: r.s, rule: r.rule
  }));
}

export async function saveBundle(db: PGlite, bundle: AreaBundle): Promise<void> {
  await db.query("update spatial_area set bundle = $2::jsonb, built_at = now() where id = $1", [bundle.id, JSON.stringify(bundle)]);
}

export async function loadBundle(db: PGlite, id: string, maxAgeHours: number): Promise<AreaBundle | null> {
  const { rows } = await db.query<{ bundle: AreaBundle | null }>(
    "select bundle from spatial_area where id = $1 and built_at > now() - make_interval(hours => $2)", [id, maxAgeHours]);
  return rows[0]?.bundle ?? null;
}
