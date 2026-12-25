"use client";

import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import type { AreaBundle, Entity, EntityKind, Intervention, InterventionType, Scenario, Site } from "@/lib/spatial/types";
import { SITE_COLORS } from "./map";

export type Pick =
  | { kind: "roads"; index: number }
  | { kind: "line"; index: number; first?: [number, number] }
  | { kind: "point"; index: number }
  | { kind: "site"; siteId: string };

const TYPES: Array<{ type: InterventionType; label: string }> = [
  { type: "road_closure", label: "Road closure" },
  { type: "new_road", label: "New road" },
  { type: "access_change", label: "Slower or one-way road" },
  { type: "rainfall", label: "Heavy rain" },
  { type: "drainage_failure", label: "Drain failure" },
  { type: "industrial_expansion", label: "Industrial expansion" },
  { type: "construction", label: "Construction site" },
  { type: "transit_disruption", label: "Transit disruption" }
];

/** Why a change cannot be simulated here, or null when it can. */
function blocked(type: InterventionType, bundle: AreaBundle): string | null {
  const has = (k: EntityKind) => bundle.entities.some((e) => e.kind === k);
  if ((type === "rainfall" || type === "drainage_failure") && !bundle.claims.some((c) => c.attribute === "capacity_m3s")) return "needs drain capacities";
  if (type === "industrial_expansion" && !has("industrial")) return "no industry mapped";
  if (type === "transit_disruption" && !has("transit_stop") && !has("transit_route")) return "no transit mapped";
  return null;
}

function create(type: InterventionType, bundle: AreaBundle, sites: Site[]): Intervention {
  const first = (k: EntityKind) => bundle.entities.find((e) => e.kind === k)?.id;
  const at = sites[0]?.at ?? [0, 0];
  switch (type) {
    case "road_closure": return { type, roadIds: [] };
    case "new_road": return { type, from: at, to: at, speedKmh: 40 };
    case "access_change": return { type, roadIds: [], mode: "slow", speedKmh: 15 };
    case "rainfall": return { type, mmPerHour: 50, hours: 1 };
    case "drainage_failure": return { type, drainIds: [bundle.claims.find((c) => c.attribute === "capacity_m3s")!.entityId], remaining: 0.3 };
    case "industrial_expansion": return { type, facilityId: first("industrial")!, metres: 300 };
    case "construction": return { type, at, radiusM: 200 };
    case "transit_disruption": return { type, ids: [first("transit_route") ?? first("transit_stop")!] };
  }
}

function Slider({ label, value, text, min, max, step, onChange }: { label: string; value: number; text: string; min: number; max: number; step: number; onChange: (v: number) => void }) {
  return (
    <label className="sx-field">
      <span>{label}<b className="sx-num">{text}</b></span>
      <input type="range" min={min} max={max} step={step} value={value} aria-valuetext={text} onChange={(e) => onChange(Number(e.target.value))} />
    </label>
  );
}

function Checks({ options, chosen, onChange }: { options: Entity[]; chosen: string[]; onChange: (ids: string[]) => void }) {
  return (
    <ul className="sx-small" style={{ maxHeight: 130, overflowY: "auto" }}>
      {options.map((e) => (
        <li key={e.id}><label className="sx-row"><input type="checkbox" checked={chosen.includes(e.id)} onChange={() => onChange(chosen.includes(e.id) ? chosen.filter((x) => x !== e.id) : [...chosen, e.id])} />{e.name}</label></li>
      ))}
    </ul>
  );
}

function RoadPicker({ ids, bundle, picking, onPick, onChange }: { ids: string[]; bundle: AreaBundle; picking: boolean; onPick: () => void; onChange: (ids: string[]) => void }) {
  const roads = bundle.entities.filter((e) => e.kind === "road");
  const names = [...new Set(roads.map((r) => r.name))].filter((n) => !n.startsWith("Unnamed")).sort();
  const chosen = new Map<string, number>();
  ids.forEach((id) => { const n = roads.find((r) => r.id === id)?.name ?? id; chosen.set(n, (chosen.get(n) ?? 0) + 1); });
  return (
    <>
      <div className="sx-row">
        <button type="button" className="sx-btn" aria-pressed={picking} onClick={onPick}>{picking ? "Click roads on the map" : "Pick on map"}</button>
        {ids.length > 0 && <button type="button" className="sx-btn sx-btn--text" onClick={() => onChange([])}>Clear</button>}
      </div>
      <select className="sx-in" aria-label="Add a whole road by name" value="" onChange={(e) => onChange([...new Set([...ids, ...roads.filter((r) => r.name === e.target.value).map((r) => r.id)])].slice(0, 50))}>
        <option value="">Add a whole road by name</option>
        {names.map((n) => <option key={n}>{n}</option>)}
      </select>
      <p className="sx-small sx-muted">{chosen.size ? [...chosen].map(([n, c]) => `${n}${c > 1 ? ` (${c} sections)` : ""}`).join(", ") : "No road chosen yet, so this change has no effect."}</p>
    </>
  );
}

interface Props {
  bundle: AreaBundle; sites: Site[]; scenario: Scenario; presets: Scenario[]; saved: Scenario[]; pick: Pick | null;
  onScenario: (s: Scenario) => void; onSites: (s: Site[]) => void; onPick: (p: Pick | null) => void;
  onSave: (name: string) => void; onRemoveSaved: (id: string) => void;
}

export default function ScenarioPanel({ bundle, sites, scenario, presets, saved, pick, onScenario, onSites, onPick, onSave, onRemoveSaved }: Props) {
  const [name, setName] = useState("");
  const list = scenario.interventions;
  const change = (next: Intervention[]) => onScenario({ id: "custom", name: scenario.id === "today" ? "Your scenario" : scenario.name, interventions: next });
  const set = (i: number, v: Intervention) => change(list.map((x, k) => (k === i ? v : x)));
  const isSaved = [...presets, ...saved].some((s) => s.id === scenario.id);

  const editor = (v: Intervention, i: number) => {
    switch (v.type) {
      case "road_closure": return <RoadPicker ids={v.roadIds} bundle={bundle} picking={pick?.kind === "roads" && pick.index === i} onPick={() => onPick(pick?.kind === "roads" && pick.index === i ? null : { kind: "roads", index: i })} onChange={(roadIds) => set(i, { ...v, roadIds })} />;
      case "access_change": return (
        <>
          <RoadPicker ids={v.roadIds} bundle={bundle} picking={pick?.kind === "roads" && pick.index === i} onPick={() => onPick(pick?.kind === "roads" && pick.index === i ? null : { kind: "roads", index: i })} onChange={(roadIds) => set(i, { ...v, roadIds })} />
          <select className="sx-in" aria-label="Kind of access change" value={v.mode} onChange={(e) => set(i, { ...v, mode: e.target.value as "slow" | "one_way" })}>
            <option value="slow">Lower speed</option><option value="one_way">One-way in the mapped direction</option>
          </select>
          {v.mode === "slow" && <Slider label="Speed" value={v.speedKmh} text={`${v.speedKmh} km/h`} min={5} max={60} step={5} onChange={(speedKmh) => set(i, { ...v, speedKmh })} />}
        </>
      );
      case "new_road": return (
        <>
          <button type="button" className="sx-btn" aria-pressed={pick?.kind === "line" && pick.index === i} onClick={() => onPick({ kind: "line", index: i })}>Pick both ends on map</button>
          <p className="sx-small sx-muted">Each end joins the nearest junction within 300 m.</p>
          <Slider label="Speed" value={v.speedKmh} text={`${v.speedKmh} km/h`} min={10} max={80} step={5} onChange={(speedKmh) => set(i, { ...v, speedKmh })} />
        </>
      );
      case "rainfall": return (
        <>
          <Slider label="Intensity" value={v.mmPerHour} text={`${v.mmPerHour} mm/h`} min={5} max={150} step={5} onChange={(mmPerHour) => set(i, { ...v, mmPerHour })} />
          <Slider label="Duration" value={v.hours} text={`${v.hours} h`} min={0.5} max={6} step={0.5} onChange={(hours) => set(i, { ...v, hours })} />
        </>
      );
      case "drainage_failure": {
        const known = new Set(bundle.claims.filter((c) => c.attribute === "capacity_m3s").map((c) => c.entityId));
        return (
          <>
            <Checks options={bundle.entities.filter((e) => known.has(e.id))} chosen={v.drainIds} onChange={(drainIds) => set(i, { ...v, drainIds })} />
            <Slider label="Capacity left" value={v.remaining} text={`${Math.round(v.remaining * 100)}%`} min={0} max={1} step={0.05} onChange={(remaining) => set(i, { ...v, remaining })} />
          </>
        );
      }
      case "industrial_expansion": return (
        <>
          <select className="sx-in" aria-label="Industrial site" value={v.facilityId} onChange={(e) => set(i, { ...v, facilityId: e.target.value })}>
            {bundle.entities.filter((e) => e.kind === "industrial").map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
          </select>
          <Slider label="Boundary moves out" value={v.metres} text={`${v.metres} m`} min={0} max={2000} step={50} onChange={(metres) => set(i, { ...v, metres })} />
        </>
      );
      case "construction": return (
        <>
          <button type="button" className="sx-btn" aria-pressed={pick?.kind === "point" && pick.index === i} onClick={() => onPick({ kind: "point", index: i })}>Pick place on map</button>
          <Slider label="Radius" value={v.radiusM} text={`${v.radiusM} m`} min={50} max={600} step={25} onChange={(radiusM) => set(i, { ...v, radiusM })} />
        </>
      );
      case "transit_disruption": return <Checks options={bundle.entities.filter((e) => e.kind === "transit_route" || e.kind === "transit_stop")} chosen={v.ids} onChange={(ids) => set(i, { ...v, ids })} />;
    }
  };

  return (
    <>
      <section className="sx-sec" aria-labelledby="sx-sites">
        <div className="sx-head">
          <h2 id="sx-sites">Locations</h2>
          {sites.length < 4 && <button type="button" className="sx-btn sx-btn--text" onClick={() => {
            const id = ["A", "B", "C", "D"].find((x) => !sites.some((s) => s.id === x))!;
            const [x0, y0, x1, y1] = bundle.extent;
            onSites([...sites, { id, name: `Location ${id}`, at: [(x0 + x1) / 2, (y0 + y1) / 2] }]);
            onPick({ kind: "site", siteId: id });
          }}><Plus size={13} />Add</button>}
        </div>
        <ul>
          {sites.map((s, i) => (
            <li key={s.id} className="sx-row" style={{ flexWrap: "nowrap", marginTop: i ? 4 : 0 }}>
              <span className="sx-letter" style={{ "--c": SITE_COLORS[i] } as React.CSSProperties}>{"ABCD"[i]}</span>
              <input className="sx-in" aria-label={`Name of location ${"ABCD"[i]}`} value={s.name} maxLength={40} onChange={(e) => onSites(sites.map((x) => (x.id === s.id ? { ...x, name: e.target.value } : x)))} />
              <button type="button" className="sx-btn" aria-pressed={pick?.kind === "site" && pick.siteId === s.id} aria-label={`Move ${s.name} on the map`} onClick={() => onPick({ kind: "site", siteId: s.id })}>Move</button>
              {sites.length > 1 && <button type="button" className="sx-btn sx-btn--icon" style={{ flex: "none" }} aria-label={`Remove ${s.name}`} onClick={() => onSites(sites.filter((x) => x.id !== s.id))}><Trash2 size={12} /></button>}
            </li>
          ))}
        </ul>
      </section>

      <section className="sx-sec" aria-labelledby="sx-scenarios">
        <h2 id="sx-scenarios">Scenarios</h2>
        <ul>
          {[...presets, ...saved].map((s) => (
            <li key={s.id} className="sx-row" style={{ flexWrap: "nowrap", gap: 0 }}>
              <button type="button" className="sx-opt" aria-pressed={s.id === scenario.id} onClick={() => onScenario(s)}>{s.name}</button>
              {saved.includes(s) && <button type="button" className="sx-btn sx-btn--text" aria-label={`Delete ${s.name}`} onClick={() => onRemoveSaved(s.id)}><Trash2 size={12} /></button>}
            </li>
          ))}
        </ul>
      </section>

      <section className="sx-sec" aria-labelledby="sx-changes">
        <h2 id="sx-changes">Changes in this scenario</h2>
        {list.length === 0 && <p className="sx-small sx-muted">Nothing changes. Add one below or choose a scenario above.</p>}
        {list.map((v, i) => (
          <div key={i} className="sx-card">
            <div className="sx-head">
              <h3>{TYPES.find((t) => t.type === v.type)!.label}</h3>
              <button type="button" className="sx-btn sx-btn--text" aria-label={`Remove ${TYPES.find((t) => t.type === v.type)!.label.toLowerCase()}`} onClick={() => { onPick(null); change(list.filter((_, k) => k !== i)); }}><Trash2 size={13} /></button>
            </div>
            {editor(v, i)}
          </div>
        ))}
        {list.length < 10 && (
          <select className="sx-in" aria-label="Add a change" value="" onChange={(e) => {
            const type = e.target.value as InterventionType;
            change([...list, create(type, bundle, sites)]);
            if (type === "road_closure" || type === "access_change") onPick({ kind: "roads", index: list.length });
            if (type === "new_road") onPick({ kind: "line", index: list.length });
            if (type === "construction") onPick({ kind: "point", index: list.length });
          }}>
            <option value="">Add a change</option>
            {TYPES.map(({ type, label }) => { const why = blocked(type, bundle); return <option key={type} value={type} disabled={why !== null}>{label}{why ? ` (${why})` : ""}</option>; })}
          </select>
        )}
        {list.length > 0 && !isSaved && (
          <form className="sx-row" style={{ flexWrap: "nowrap" }} onSubmit={(e) => { e.preventDefault(); if (name.trim()) { onSave(name.trim()); setName(""); } }}>
            <input className="sx-in" aria-label="Scenario name" placeholder="Name this scenario" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
            <button type="submit" className="sx-btn" disabled={!name.trim()}>Save</button>
          </form>
        )}
      </section>
    </>
  );
}
