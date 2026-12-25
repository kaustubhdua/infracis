/** Rebuilds the demonstration graph with PostGIS: npm run spatial:build */
import { writeFileSync } from "node:fs";
import { openSpatialDb } from "../lib/spatial/db";
import { buildDemoBundle } from "../lib/spatial/demo";

async function main() {
  const db = await openSpatialDb();
  const bundle = await buildDemoBundle(db);
  writeFileSync("lib/spatial/generated/demo.json", JSON.stringify(bundle));
  const count = <T,>(items: T[], key: (item: T) => string) => items.reduce<Record<string, number>>((m, i) => ({ ...m, [key(i)]: (m[key(i)] ?? 0) + 1 }), {});
  console.log(count(bundle.entities, (e) => e.kind), count(bundle.dependencies, (d) => `${d.relation}/${d.method}`));
  console.log(bundle.changes.map((c) => `${c.kind} ${c.from}→${c.to} ${c.areaHa}ha conf ${c.confidence} @${c.center}`).join("\n"));
  await db.close();
}
main().catch((e) => { console.error(e); process.exit(1); });
