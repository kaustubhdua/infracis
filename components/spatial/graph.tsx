"use client";

import { useMemo, useState } from "react";
import { downstream } from "@/lib/spatial/simulate";
import type { AreaBundle, Dependency, Entity, EntityKind, Relation } from "@/lib/spatial/types";

const RELATION: Record<Relation, string> = {
  connects_to: "connects to", gives_access_to: "gives access to", discharges_to: "discharges to", floods_onto: "floods onto",
  supplies: "supplies", carries: "carries", serves: "serves", exposes: "is close to", absorbs_runoff_for: "absorbs runoff for"
};
const KIND: Record<EntityKind, string> = {
  road: "Road", building: "Building", drain: "Drain", utility: "Substation", water: "Water", school: "School", hospital: "Hospital",
  transit_stop: "Stop", transit_route: "Route", industrial: "Industry", green: "Green space"
};
const ORDER: EntityKind[] = ["drain", "utility", "road", "industrial", "transit_route", "transit_stop", "green", "water", "hospital", "school"];

type Node = { entity: Entity; via: Dependency; confidence: number };

export default function Graph({ bundle, root, onRoot }: { bundle: AreaBundle; root: string | null; onRoot: (id: string) => void }) {
  const [hops, setHops] = useState(3);
  const linked = useMemo(() => new Set(bundle.dependencies.filter((d) => d.relation !== "connects_to").map((d) => d.from)), [bundle]);
  const fallback = useMemo(() => ORDER.flatMap((k) => bundle.entities.filter((e) => e.kind === k && linked.has(e.id)))[0]?.id ?? bundle.entities[0].id, [bundle, linked]);
  const byId = useMemo(() => new Map(bundle.entities.map((e) => [e.id, e])), [bundle]);
  const id = root && byId.has(root) ? root : fallback;
  const e = byId.get(id)!;
  const nodes = useMemo(() => downstream(bundle, id, hops), [bundle, id, hops]);
  const kids = useMemo(() => { const m = new Map<string, Node[]>(); nodes.forEach((n) => m.set(n.via.from, [...(m.get(n.via.from) ?? []), n])); return m; }, [nodes]);
  const incoming = bundle.dependencies.filter((d) => d.to === id && d.relation !== "connects_to");
  const joined = bundle.dependencies.filter((d) => d.to === id && d.relation === "connects_to").length;
  const recorded = bundle.dependencies.filter((d) => d.method === "recorded").length;

  const link = (x: Entity) => <button type="button" className="hover:underline" style={{ color: "var(--ix-brand)", fontWeight: 600, textAlign: "left" }} onClick={() => onRoot(x.id)}>{x.name}</button>;
  const how = (d: Dependency) => <span className="sx-small sx-muted" title={d.rule}>{d.method === "recorded" ? "recorded" : `inferred, ${Math.round(d.confidence * 100)}`}</span>;
  const branch = (parent: string): React.ReactNode => {
    const list = kids.get(parent) ?? [];
    if (!list.length) return null;
    // Buildings are summarised: a road can front dozens of them.
    const homes = list.filter((n) => n.entity.kind === "building");
    const rest = list.filter((n) => n.entity.kind !== "building");
    return (
      <ul className="sx-tree">
        {rest.map((n) => <li key={n.entity.id}><span className="sx-muted">{RELATION[n.via.relation]}</span> {link(n.entity)} {how(n.via)}{branch(n.entity.id)}</li>)}
        {homes.length > 0 && <li><span className="sx-muted">{RELATION[homes[0].via.relation]}</span> <b>{homes.length} building{homes.length > 1 ? "s" : ""}</b> {how(homes[0].via)}</li>}
      </ul>
    );
  };

  return (
    <>
      <div className="sx-sec">
        <h2>What depends on what</h2>
        <p className="sx-small sx-muted">{bundle.entities.length.toLocaleString("en")} features and {bundle.dependencies.length.toLocaleString("en")} links. {recorded.toLocaleString("en")} links come from records, and the rest are inferred from distance or contact, with a score.</p>
        <div className="sx-row" style={{ flexWrap: "nowrap" }}>
          <select className="sx-in" aria-label="Start from" value={id} onChange={(x) => onRoot(x.target.value)}>
            {!linked.has(id) && <option value={id}>{e.name}</option>}
            {ORDER.map((k) => {
              const list = bundle.entities.filter((x) => x.kind === k && linked.has(x.id));
              return list.length ? <optgroup key={k} label={KIND[k]}>{list.slice(0, 200).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</optgroup> : null;
            })}
          </select>
          <select className="sx-in" style={{ width: "auto" }} aria-label="How far to follow links" value={hops} onChange={(x) => setHops(Number(x.target.value))}>
            {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n} step{n > 1 ? "s" : ""}</option>)}
          </select>
        </div>
        <p className="sx-small sx-muted">You can also click any feature on the map.</p>
      </div>
      <div className="sx-sec">
        <h3>If {e.name} fails, these could be affected</h3>
        {nodes.length ? <><p className="sx-small sx-num">{nodes.length} features within {hops} step{hops > 1 ? "s" : ""}</p>{branch(id)}</> : <p>Nothing downstream is recorded or could be inferred.</p>}
      </div>
      <div className="sx-sec">
        <h3>{e.name} depends on</h3>
        {incoming.length ? <ul className="sx-tree">{incoming.slice(0, 40).map((d) => { const from = byId.get(d.from); return from ? <li key={d.id}>{link(from)} <span className="sx-muted">{RELATION[d.relation]} it</span> {how(d)}</li> : null; })}</ul> : <p className="sx-small">No upstream links.</p>}
        {joined > 0 && <p className="sx-small sx-muted">Joined to {joined} other road section{joined > 1 ? "s" : ""}.</p>}
      </div>
    </>
  );
}
