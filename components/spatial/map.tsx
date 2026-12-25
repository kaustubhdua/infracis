"use client";

import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Maximize, Minus, Plus } from "lucide-react";
import { centerOf, distanceTo, lowPoint } from "@/lib/spatial/geometry";
import type { AreaBundle, ChangeEvent, Entity, EntityKind, Geometry, Intervention, Pt, SimulationResult, Site } from "@/lib/spatial/types";

export const SITE_COLORS = ["var(--sx-a)", "var(--sx-b)", "var(--sx-c)", "var(--sx-d)"];

export interface Layers { buildings: boolean; drains: boolean; transit: boolean; power: boolean; changes: boolean; route: boolean; evidence: boolean }
export const LAYER_LABEL: Record<keyof Layers, string> = {
  buildings: "Buildings", drains: "Drains", transit: "Transit", power: "Power supply",
  changes: "Detected changes", route: "Routes to hospital", evidence: "Colour roads by evidence"
};

interface Props {
  bundle: AreaBundle;
  sites: Site[];
  interventions: Intervention[];
  result: SimulationResult | null;
  changes: ChangeEvent[];
  layers: Layers;
  onLayers: (l: Layers) => void;
  highlight: Set<string>;
  focus: { at: Pt; key: number } | null;
  /** Evidence confidence per road, for the evidence layer. */
  confidence: Map<string, number>;
  pick: { hint: string; roads: boolean; first?: Pt } | null;
  onPick: (at: Pt, entity: Entity | null) => void;
  onCancelPick: () => void;
  onSelect: (e: Entity | null) => void;
}

const pt = (p: Pt) => `${p[0].toFixed(1)} ${(-p[1]).toFixed(1)}`;
const path = (g: Geometry): string =>
  g.type === "LineString" ? `M${g.coordinates.map(pt).join("L")}` : g.type === "Polygon" ? g.coordinates.map((r) => `M${r.map(pt).join("L")}Z`).join("") : "";
const roadWidth = (e: Entity) => ({ motorway: 5, trunk: 4.5, primary: 4, secondary: 3.2, tertiary: 2.6 })[String(e.attrs.class)] ?? 1.8;
const POINT: Partial<Record<EntityKind, { letter: string; color: string; layer?: keyof Layers }>> = {
  hospital: { letter: "H", color: "#b3312e" }, school: { letter: "S", color: "#37628f" },
  transit_stop: { letter: "T", color: "#1f7a55", layer: "transit" }, utility: { letter: "P", color: "#8f6207", layer: "power" }
};
const PICKABLE: EntityKind[] = ["road", "hospital", "school", "transit_stop", "utility", "drain", "industrial", "green", "water"];

const Base = memo(function Base({ bundle, layers, confidence }: Pick<Props, "bundle" | "layers" | "confidence">) {
  const of = (k: EntityKind) => bundle.entities.filter((e) => e.kind === k);
  const buildings = useMemo(() => bundle.entities.filter((e) => e.kind === "building").map((e) => path(e.geom)).join(""), [bundle]);
  return (
    <g fill="none" strokeLinecap="round" strokeLinejoin="round">
      {of("green").map((e) => <path key={e.id} d={path(e.geom)} fill="var(--sx-green)" />)}
      {of("industrial").map((e) => <path key={e.id} d={path(e.geom)} fill="var(--sx-industry)" fillOpacity={0.25} stroke="var(--sx-industry)" vectorEffect="non-scaling-stroke" />)}
      {of("water").map((e) => e.geom.type === "LineString"
        ? <path key={e.id} d={path(e.geom)} stroke="var(--sx-water)" strokeWidth={Number(e.attrs.widthM ?? 8)} />
        : <path key={e.id} d={path(e.geom)} fill="var(--sx-water)" />)}
      {layers.buildings && <path d={buildings} fill="var(--sx-building)" />}
      {layers.drains && of("drain").map((e) => <path key={e.id} d={path(e.geom)} stroke="var(--sx-drain)" strokeWidth={1.5} strokeDasharray="5 3" vectorEffect="non-scaling-stroke" />)}
      {of("road").map((e) => {
        const c = confidence.get(e.id) ?? 0;
        const stroke = !layers.evidence ? "var(--sx-road)" : c >= 0.6 ? "var(--ix-good)" : c >= 0.35 ? "var(--ix-accent)" : "var(--ix-bad)";
        return <path key={e.id} d={path(e.geom)} stroke={stroke} strokeWidth={roadWidth(e)} vectorEffect="non-scaling-stroke" />;
      })}
    </g>
  );
});

export default function PlanMap(p: Props) {
  const box = useRef<HTMLDivElement>(null);
  const svg = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState({ w: 800, h: 500 });
  const fit = useCallback((w: number, h: number) => {
    const [x0, y0, x1, y1] = p.bundle.extent;
    return { x: (x0 + x1) / 2, y: (y0 + y1) / 2, k: Math.max((x1 - x0) / w, (y1 - y0) / h) * 1.03, auto: true };
  }, [p.bundle.extent]);
  const [view, setView] = useState(() => fit(800, 500));

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => {
      const { width: w, height: h } = entry.contentRect;
      if (w < 10 || h < 10) return;
      setSize({ w, h });
      setView((v) => (v.auto ? fit(w, h) : v));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [fit]);

  const zoom = useCallback((factor: number, at?: Pt) => {
    setView((v) => {
      const k = Math.min(20, Math.max(0.15, v.k * factor));
      const [ax, ay] = at ?? [v.x, v.y];
      return { auto: false, k, x: ax + (v.x - ax) * (k / v.k), y: ay + (v.y - ay) * (k / v.k) };
    });
  }, []);

  const toMap = useCallback((clientX: number, clientY: number): Pt => {
    const r = svg.current!.getBoundingClientRect();
    return [view.x + (clientX - r.left - r.width / 2) * view.k, view.y - (clientY - r.top - r.height / 2) * view.k];
  }, [view]);

  // React attaches wheel listeners as passive, which cannot stop the page scrolling.
  useEffect(() => {
    const el = svg.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => { e.preventDefault(); zoom(Math.exp(Math.max(-60, Math.min(60, e.deltaY)) * 0.004), toMap(e.clientX, e.clientY)); };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [zoom, toMap]);

  const [seen, setSeen] = useState(p.focus);
  if (p.focus !== seen) {
    setSeen(p.focus);
    if (p.focus) setView({ ...view, auto: false, x: p.focus.at[0], y: p.focus.at[1] });
  }

  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const drag = useRef(0);
  const onDown = (e: React.PointerEvent<SVGSVGElement>) => {
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 1) drag.current = 0;
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onMove = (e: React.PointerEvent) => {
    const prev = pointers.current.get(e.pointerId);
    if (!prev) return;
    const other = [...pointers.current.entries()].find(([id]) => id !== e.pointerId)?.[1];
    const now = { x: e.clientX, y: e.clientY };
    pointers.current.set(e.pointerId, now);
    drag.current += Math.hypot(now.x - prev.x, now.y - prev.y);
    if (other) {
      const was = Math.hypot(prev.x - other.x, prev.y - other.y);
      const is = Math.hypot(now.x - other.x, now.y - other.y);
      if (is > 5) zoom(was / is, toMap((now.x + other.x) / 2, (now.y + other.y) / 2));
    } else if (drag.current > 4) {
      setView((v) => ({ ...v, auto: false, x: v.x - (now.x - prev.x) * v.k, y: v.y + (now.y - prev.y) * v.k }));
    }
  };
  const onUp = (e: React.PointerEvent) => {
    const was = pointers.current.size;
    pointers.current.delete(e.pointerId);
    if (was !== 1 || drag.current > 4) return;
    const at = toMap(e.clientX, e.clientY);
    const kinds = p.pick?.roads ? ["road"] : PICKABLE;
    let best: { e: Entity; d: number } | null = null;
    for (const x of p.bundle.entities) {
      if (!kinds.includes(x.kind)) continue;
      // Point symbols win over the roads they sit on.
      const d = distanceTo(at, x.geom) / view.k - (POINT[x.kind] ? 6 : x.kind === "road" ? 2 : 0);
      if (d < (e.pointerType === "touch" ? 18 : 10) && (!best || d < best.d)) best = { e: x, d };
    }
    if (p.pick) p.onPick(at, best?.e ?? null);
    else p.onSelect(best?.e ?? null);
  };

  const byId = useMemo(() => new Map(p.bundle.entities.map((e) => [e.id, e])), [p.bundle]);
  const k = view.k;
  const r = p.result;
  const chosenSlow = p.interventions.flatMap((i) => (i.type === "access_change" ? i.roadIds : []));
  const chosenClosed = p.interventions.flatMap((i) => (i.type === "road_closure" ? i.roadIds : []));
  const scale = [50, 100, 200, 500, 1000, 2000].find((m) => m / k > 50) ?? 5000;
  const names = useMemo(() => {
    const seen = new Set<string>();
    return p.bundle.entities.filter((e) => e.kind === "road" && !e.name.startsWith("Unnamed") && ["trunk", "primary", "secondary"].includes(String(e.attrs.class)) && !seen.has(e.name) && seen.add(e.name)).slice(0, 14);
  }, [p.bundle]);
  const outside = p.sites.filter((s) => !r || r.outcome.some((o) => o.siteId === s.id));

  return (
    <div ref={box} className={`sx-map ${p.pick ? "sx-map--pick" : ""}`}>
      <svg
        ref={svg} role="img" aria-label={`Map of ${p.bundle.label}. Everything on it can also be chosen from the lists beside it.`}
        viewBox={`${view.x - (size.w * k) / 2} ${-view.y - (size.h * k) / 2} ${size.w * k} ${size.h * k}`}
        onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={(e) => pointers.current.delete(e.pointerId)}
      >
        <Base bundle={p.bundle} layers={p.layers} confidence={p.confidence} />

        {p.layers.changes && p.changes.map((c) => (
          <g key={c.id} fill="var(--ix-accent)" fillOpacity={0.4}>
            {c.cells.map(([x, y, w, h], i) => <rect key={i} x={x} y={-(y + h)} width={w} height={h} />)}
          </g>
        ))}

        {/* Predicted state. Dashes and halos are used only for predictions. */}
        <g fill="none" strokeLinecap="round" strokeLinejoin="round">
          {r && Object.entries(r.floodedDrains).filter(([, s]) => s.share > 0.1).map(([id, s]) => {
            const d = byId.get(id);
            if (!d) return null;
            const [x, y] = lowPoint(d);
            return <circle key={id} cx={x} cy={-y} r={Math.max(Number(d.attrs.pondRadius ?? 60), 9 * k)} fill="var(--sx-flood)" fillOpacity={0.2 + 0.35 * s.share} stroke="var(--sx-flood)" strokeWidth={1.5} strokeDasharray="4 3" vectorEffect="non-scaling-stroke" />;
          })}
          {p.layers.route && r?.outcome.map((o) => {
            const i = p.sites.findIndex((s) => s.id === o.siteId);
            return i >= 0 && o.routeLine.length > 1 ? <path key={o.siteId} d={`M${o.routeLine.map(pt).join("L")}`} stroke={SITE_COLORS[i]} strokeWidth={5} strokeOpacity={0.55} vectorEffect="non-scaling-stroke" /> : null;
          })}
          {r && Object.entries(r.roads).map(([id, s]) => {
            const e = byId.get(id);
            if (!e || (!s.closed && s.depthM < 0.02 && s.speedFactor > 0.95)) return null;
            return <path key={id} d={path(e.geom)} stroke={s.closed ? "var(--ix-bad)" : s.depthM >= 0.02 ? "var(--sx-flood)" : "var(--ix-warn)"} strokeWidth={5} strokeDasharray="7 6" vectorEffect="non-scaling-stroke" />;
          })}
          {chosenSlow.map((id) => byId.get(id)).filter((e) => e !== undefined).map((e) => <path key={`slow-${e.id}`} d={path(e.geom)} stroke="var(--ix-warn)" strokeWidth={4} strokeDasharray="7 6" vectorEffect="non-scaling-stroke" />)}
          {chosenClosed.map((id) => byId.get(id)).filter((e) => e !== undefined).map((e) => <path key={`closed-${e.id}`} d={path(e.geom)} stroke="var(--ix-bad)" strokeWidth={4} strokeDasharray="7 6" vectorEffect="non-scaling-stroke" />)}
          {p.pick?.first && <circle cx={p.pick.first[0]} cy={-p.pick.first[1]} r={8 * k} fill="var(--ix-good)" fillOpacity={0.28} stroke="var(--ix-good)" strokeWidth={2} strokeDasharray="3 2" vectorEffect="non-scaling-stroke" />}
          {r?.addedRoads.map((l, i) => <path key={i} d={`M${l.map(pt).join("L")}`} stroke="var(--ix-good)" strokeWidth={5} strokeDasharray="7 6" vectorEffect="non-scaling-stroke" />)}
          {p.interventions.map((i, n) => i.type === "construction"
            ? <circle key={n} cx={i.at[0]} cy={-i.at[1]} r={i.radiusM} fill="var(--ix-accent)" fillOpacity={0.18} stroke="var(--ix-warn)" strokeWidth={1.5} strokeDasharray="4 3" vectorEffect="non-scaling-stroke" />
            : i.type === "industrial_expansion" && byId.get(i.facilityId)
              ? <path key={n} d={path(byId.get(i.facilityId)!.geom)} stroke="var(--sx-industry)" strokeOpacity={0.25} strokeWidth={i.metres * 2} /> : null)}
        </g>

        <g fill="none" stroke="var(--ix-brand)" strokeLinecap="round" strokeLinejoin="round">
          {[...p.highlight].map((id) => byId.get(id)).filter((e) => e !== undefined).map((e) => e.geom.type === "Point"
            ? <circle key={e.id} cx={e.geom.coordinates[0]} cy={-e.geom.coordinates[1]} r={13 * k} strokeWidth={3} vectorEffect="non-scaling-stroke" />
            : <path key={e.id} d={path(e.geom)} strokeWidth={e.kind === "road" ? 9 : 3} strokeOpacity={e.kind === "road" ? 0.35 : 1} vectorEffect="non-scaling-stroke" />)}
        </g>

        {names.map((e) => { const [x, y] = centerOf(e.geom); return <text key={e.id} x={x} y={-y - 5 * k} fontSize={11 * k} strokeWidth={3 * k} style={{ strokeWidth: 3 * k }} textAnchor="middle">{e.name}</text>; })}
        {p.bundle.entities.map((e) => {
          const s = POINT[e.kind];
          if (!s || (s.layer && !p.layers[s.layer])) return null;
          const [x, y] = centerOf(e.geom);
          const down = (r?.downUtilities[e.id] ?? 0) > 0.1;
          return (
            <g key={e.id} transform={`translate(${x} ${-y}) scale(${k})`}>
              <title>{e.name}</title>
              {down && <circle r={14} fill="none" stroke="var(--ix-bad)" strokeWidth={2} strokeDasharray="4 3" />}
              <rect x={-8} y={-8} width={16} height={16} rx={3} fill={s.color} stroke="#fff" />
              <text className="sx-pin" style={{ fill: "#fff" }} y={4} fontSize={11} textAnchor="middle">{s.letter}</text>
            </g>
          );
        })}
        {p.sites.map((s, i) => (
          <g key={s.id} transform={`translate(${s.at[0]} ${-s.at[1]}) scale(${k})`} opacity={outside.includes(s) ? 1 : 0.45}>
            <path d="M0 0L-7 -12A11 11 0 1 1 7 -12Z" fill={SITE_COLORS[i]} stroke="var(--ix-surface)" strokeWidth={1.5} />
            <text className="sx-pin" y={-16} fontSize={12} textAnchor="middle">{"ABCD"[i]}</text>
            <text x={14} y={-14} fontSize={12} style={{ strokeWidth: 3 }}>{s.name}</text>
          </g>
        ))}
      </svg>

      <details className="sx-map__layers">
        <summary className="sx-btn">Layers</summary>
        <div>
          {(Object.keys(LAYER_LABEL) as Array<keyof Layers>).map((key) => (
            <label key={key}><input type="checkbox" checked={p.layers[key]} onChange={() => p.onLayers({ ...p.layers, [key]: !p.layers[key] })} />{LAYER_LABEL[key]}</label>
          ))}
          {p.layers.evidence && <span className="sx-muted">Green strong, amber usable, red weak</span>}
        </div>
      </details>
      <div className="sx-map__tools">
        <button type="button" className="sx-btn sx-btn--icon" aria-label="Zoom in" onClick={() => zoom(0.7)}><Plus size={14} /></button>
        <button type="button" className="sx-btn sx-btn--icon" aria-label="Zoom out" onClick={() => zoom(1.4)}><Minus size={14} /></button>
        <button type="button" className="sx-btn sx-btn--icon" aria-label="Show whole area" onClick={() => setView(fit(size.w, size.h))}><Maximize size={13} /></button>
      </div>
      {p.pick && <div className="sx-map__hint" role="status">{p.pick.hint}<button type="button" onClick={p.onCancelPick}>Done</button></div>}
      <div className="sx-map__foot">
        <span>Solid lines are mapped. Dashed lines are predicted or proposed.</span>
        <span className="sx-row">
          {!p.bundle.fictional && <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap contributors</a>}
          <span className="sx-map__scale sx-num" style={{ width: scale / k }}>{scale >= 1000 ? `${scale / 1000} km` : `${scale} m`}</span>
        </span>
      </div>
    </div>
  );
}
