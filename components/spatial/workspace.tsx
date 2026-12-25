"use client";

import "./spatial.css";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { LoaderCircle, Search } from "lucide-react";
import demoJson from "@/lib/spatial/generated/demo.json";
import { EvidenceBook } from "@/lib/spatial/evidence";
import { centerOf } from "@/lib/spatial/geometry";
import { DEMO_SCENARIOS, TODAY } from "@/lib/spatial/presets";
import { reportHtml } from "@/lib/spatial/report";
import { Runner } from "@/lib/spatial/runner";
import { formatRange, METRICS } from "@/lib/spatial/simulate";
import { describe, suggestScenarios } from "@/lib/spatial/suggest";
import type { AreaBundle, ChangeEvent, Claim, Entity, Intervention, MetricKey, Pt, Scenario, SimulationResult, Site, SiteOutcome, Source } from "@/lib/spatial/types";
import Accuracy from "./accuracy";
import Changes, { type ChangeResponse } from "./changes";
import Consequences from "./consequences";
import Decide from "./decide";
import Evidence, { USER_SOURCES } from "./evidence";
import Graph from "./graph";
import PlanMap, { SITE_COLORS, type Layers } from "./map";
import ScenarioPanel, { type Pick } from "./scenario-panel";
import { TOUR, type Tab } from "./tour";

const DEMO = demoJson as unknown as AreaBundle;
const TABS: Array<{ id: Tab; label: string }> = [
  { id: "consequences", label: "Effects" }, { id: "decide", label: "Decide" }, { id: "evidence", label: "Evidence" },
  { id: "graph", label: "Graph" }, { id: "changes", label: "Changes" }, { id: "accuracy", label: "Accuracy" }
];

interface Kept { claims: Claim[]; scenarios: Scenario[]; sites: Site[] | null }
const keyOf = (areaId: string) => `infracis-spatial:${areaId}`;
function readKept(areaId: string): Kept {
  try {
    const v = JSON.parse(window.localStorage.getItem(keyOf(areaId)) ?? "{}") as Partial<Kept>;
    return { claims: Array.isArray(v.claims) ? v.claims : [], scenarios: Array.isArray(v.scenarios) ? v.scenarios : [], sites: Array.isArray(v.sites) && v.sites.length ? v.sites : null };
  } catch {
    return { claims: [], scenarios: [], sites: null };
  }
}

function localToday() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function OutcomeTable({ result, sites, changed }: { result: SimulationResult; sites: Site[]; changed: boolean }) {
  const shown = sites.filter((s) => result.outcome.some((o) => o.siteId === s.id));
  const keys = (Object.keys(METRICS) as MetricKey[]).filter((k) => result.outcome.some((o) => o.metrics[k]));
  const at = (list: SiteOutcome[], id: string) => list.find((o) => o.siteId === id);
  const tone = (k: MetricKey, before: SiteOutcome | undefined, after: SiteOutcome | undefined) => {
    const [b, a] = [before?.metrics[k], after?.metrics[k]];
    if (!a || !b) return "";
    const [x, y] = k === "power" ? [b.share * 100, a.share * 100] : [b.p50, a.p50];
    const spreadUp = k !== "power" && a.p90 - b.p90 > 5;
    const gap = x === y ? 0 : (y - x) * (METRICS[k].lowerIsBetter ? 1 : -1);
    return gap > (k === "industry" ? 20 : 0.5) || spreadUp ? "is-worse" : gap < -0.5 ? "is-better" : "";
  };
  return (
    <table className="sx-table">
      <thead>
        <tr><th scope="col">{changed ? "Now, then predicted" : "Today, estimated"}</th>{shown.map((s) => { const i = sites.indexOf(s); return <th key={s.id} scope="col" colSpan={changed ? 2 : 1} style={{ color: "var(--ix-ink)" }}><span className="sx-letter" style={{ "--c": SITE_COLORS[i] } as React.CSSProperties}>{"ABCD"[i]}</span> {s.name}</th>; })}</tr>
      </thead>
      <tbody>
        {keys.map((k) => (
          <tr key={k}>
            <th scope="row" title={METRICS[k].hint}>{METRICS[k].label}</th>
            {shown.flatMap((s) => {
              const [b, a] = [at(result.baseline, s.id), at(result.outcome, s.id)];
              const cells = [<td key={`${s.id}b`} className={changed ? "sx-muted" : ""} title={b?.targets[k] ? undefined : METRICS[k].hint}>{b?.metrics[k] ? formatRange(k, b.metrics[k]!) : "no data"}</td>];
              if (changed) cells.push(<td key={`${s.id}a`} className={tone(k, b, a)}>{a?.metrics[k] ? formatRange(k, a.metrics[k]!) : "no data"}</td>);
              return cells;
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export interface PlaceRequest { lat: number; lon: number; label: string; key: number }

export default function Workspace({ place }: { place: PlaceRequest | null }) {
  const [area, setArea] = useState<AreaBundle>(DEMO);
  const [kept, setKept] = useState<Kept>(() => readKept(DEMO.id));
  const [found, setFound] = useState<{ events: ChangeEvent[]; sources: Source[] }>({ events: [], sources: [] });
  const [today] = useState(localToday);
  const [asOf, setAsOf] = useState(today);
  const [scenario, setScenario] = useState<Scenario>(DEMO_SCENARIOS[1]);
  const [auto, setAuto] = useState<Scenario[]>([]);
  const [result, setResult] = useState<{ area: string; scenario: Scenario; value: SimulationResult } | null>(null);
  const [error, setError] = useState("");
  const [running, setRunning] = useState(false);
  const [tab, setTab] = useState<Tab>("consequences");
  const [pick, setPick] = useState<Pick | null>(null);
  const [openCase, setOpenCase] = useState<string | null>(null);
  const [openClaim, setOpenClaim] = useState<string | null>(null);
  const [openChange, setOpenChange] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [focus, setFocus] = useState<{ at: Pt; key: number } | null>(null);
  const [layers, setLayers] = useState<Layers>({ buildings: true, drains: true, transit: true, power: true, changes: false, route: true, evidence: false });
  const [step, setStep] = useState<number | null>(null);
  const [query, setQuery] = useState("");
  const [radius, setRadius] = useState(1500);
  const [loading, setLoading] = useState("");
  const [loadError, setLoadError] = useState("");
  const runner = useRef<Runner | null>(null);

  useEffect(() => {
    const r = new Runner();
    runner.current = r;
    return () => { r.close(); runner.current = null; };
  }, []);

  const sites = kept.sites ?? area.sites;
  const keep = useCallback((next: Partial<Kept>) => setKept((k) => {
    const v = { ...k, ...next };
    try { window.localStorage.setItem(keyOf(area.id), JSON.stringify(v)); } catch { /* Private browsing: the change still applies until the page closes. */ }
    return v;
  }), [area.id]);

  const bundle = useMemo<AreaBundle>(() => (kept.claims.length || found.events.length
    ? { ...area, claims: [...area.claims, ...kept.claims], changes: [...area.changes, ...found.events], sources: [...area.sources, ...USER_SOURCES, ...found.sources] }
    : area), [area, kept.claims, found]);
  const book = useMemo(() => new EvidenceBook(bundle, asOf), [bundle, asOf]);
  const presets = useMemo(() => [TODAY, ...(area.fictional ? DEMO_SCENARIOS : auto)], [area, auto]);

  // Live run. Debounced, and only the newest answer is shown.
  const token = useRef(0);
  useEffect(() => {
    const mine = ++token.current;
    const t = setTimeout(async () => {
      if (!runner.current) return;
      setRunning(true);
      try {
        const value = await runner.current.run(bundle, scenario, sites, asOf);
        if (mine !== token.current) return;
        setResult({ area: bundle.id, scenario, value });
        setError("");
        if (!bundle.fictional && scenario.interventions.length === 0) setAuto((a) => (a.length ? a : suggestScenarios(bundle, sites, value)));
      } catch (e) {
        if (mine === token.current) setError(e instanceof Error ? e.message : "The scenario could not be run.");
      } finally {
        if (mine === token.current) setRunning(false);
      }
    }, 90);
    return () => clearTimeout(t);
  }, [bundle, scenario, sites, asOf]);

  // Every scenario, for the regret table. Runs only while that tab is open.
  const [batch, setBatch] = useState<{ results: Map<string, SimulationResult>; progress: number }>({ results: new Map(), progress: 0 });
  const compared = useMemo(() => [...presets, ...kept.scenarios], [presets, kept.scenarios]);
  useEffect(() => {
    if (tab !== "decide" || sites.length < 2) return;
    let live = true;
    const t = setTimeout(async () => {
      const results = new Map<string, SimulationResult>();
      setBatch({ results, progress: 0 });
      for (const [i, s] of compared.entries()) {
        try {
          const r = await runner.current?.run(bundle, s, sites, asOf);
          if (!live) return;
          if (r) results.set(s.id, r);
        } catch { if (!live) return; }
        setBatch({ results: new Map(results), progress: i + 1 });
      }
    }, 150);
    return () => { live = false; clearTimeout(t); };
  }, [tab, bundle, sites, asOf, compared]);

  const openArea = useCallback((next: AreaBundle) => {
    setArea(next);
    setKept(readKept(next.id));
    setFound({ events: [], sources: [] });
    setAuto([]);
    setResult(null);
    setError("");
    setScenario(next.fictional ? DEMO_SCENARIOS[1] : TODAY);
    setPick(null); setOpenCase(null); setOpenClaim(null); setOpenChange(null); setSelected(null); setStep(null); setFocus(null);
    setTab("consequences");
  }, []);

  const load = useCallback(async (body: Record<string, unknown>, label: string) => {
    setLoading(label); setLoadError("");
    try {
      const res = await fetch("/api/spatial/areas", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      openArea(data as AreaBundle);
    } catch (e) {
      setLoadError(e instanceof Error && e.message ? e.message : "The place could not be loaded. Check your connection and try again.");
    } finally {
      setLoading("");
    }
  }, [openArea]);

  const asked = useRef(0);
  useEffect(() => {
    if (!place || asked.current === place.key) return;
    asked.current = place.key;
    const t = setTimeout(() => void load({ lat: place.lat, lon: place.lon, label: place.label, radius: 1500 }, place.label), 0);
    return () => { clearTimeout(t); asked.current = 0; };
  }, [place, load]);

  const current = result && result.area === bundle.id ? result.value : null;
  const changed = (result?.scenario.interventions.length ?? 0) > 0;
  const usedBy = useMemo(() => {
    const m = new Map<string, number>();
    current?.consequences.forEach((c) => c.evidenceIds.forEach((id) => m.set(id, (m.get(id) ?? 0) + 1)));
    return m;
  }, [current]);
  const roadConfidence = useMemo(() => {
    const m = new Map<string, number>();
    bundle.entities.forEach((e) => { if (e.kind === "road") m.set(e.id, Math.min(book.claims(e.id, "mapped_feature")[0]?.confidence ?? 0, book.claims(e.id, "speed_kmh")[0]?.confidence ?? 1)); });
    return m;
  }, [bundle, book]);

  const tour = step === null ? null : TOUR[step];
  const openId = tour?.openFirst && openCase === null ? current?.consequences.find((c) => c.metric === "hospital")?.id ?? null : openCase;
  const highlight = useMemo(() => {
    if (tab === "consequences" && openId) return new Set(current?.consequences.find((c) => c.id === openId)?.entityIds ?? []);
    if (tab === "evidence" && openClaim) { const e = book.byId.get(openClaim)?.claim.entityId; return new Set(e ? [e] : []); }
    return new Set(selected ? [selected] : []);
  }, [tab, openId, current, openClaim, book, selected]);

  const showEntity = (id: string) => {
    const e = bundle.entities.find((x) => x.id === id);
    if (e) { setSelected(id); setFocus({ at: centerOf(e.geom), key: Date.now() }); }
  };
  const go = (i: number) => {
    const s = TOUR[i];
    setStep(i); setScenario(s.scenario); setTab(s.tab); setOpenCase(null); setOpenClaim(null); setPick(null); setAsOf(today);
    setSelected(s.graphRoot ?? null);
  };
  // The demo text describes the original two locations, so moved ones are put back.
  const startTour = () => { if (!area.fictional) openArea(DEMO); else if (kept.sites) keep({ sites: null }); go(0); };

  const setIntervention = (index: number, v: Intervention) =>
    setScenario((s) => ({ id: "custom", name: s.id === "today" ? "Your scenario" : s.name, interventions: s.interventions.map((x, i) => (i === index ? v : x)) }));
  const onPick = (at: Pt, entity: Entity | null) => {
    if (!pick) return;
    if (pick.kind === "site") { keep({ sites: sites.map((s) => (s.id === pick.siteId ? { ...s, at, description: undefined } : s)) }); setPick(null); return; }
    const v = scenario.interventions[pick.index];
    if (pick.kind === "roads" && entity && (v?.type === "road_closure" || v?.type === "access_change")) {
      const roadIds = v.roadIds.includes(entity.id) ? v.roadIds.filter((x) => x !== entity.id) : [...v.roadIds, entity.id].slice(0, 50);
      setIntervention(pick.index, { ...v, roadIds });
    } else if (pick.kind === "point" && v?.type === "construction") { setIntervention(pick.index, { ...v, at }); setPick(null); }
    else if (pick.kind === "line" && v?.type === "new_road") {
      if (!pick.first) setPick({ ...pick, first: at });
      else { setIntervention(pick.index, { ...v, from: pick.first, to: at }); setPick(null); }
    }
  };
  const hint = !pick ? null : pick.kind === "roads" ? "Click roads to add or remove them" : pick.kind === "site" ? "Click where this location should be" : pick.kind === "point" ? "Click the centre of the site" : pick.first ? "Now click the other end" : "Click one end of the new road";

  const download = () => {
    if (!current || !result) return;
    const url = URL.createObjectURL(new Blob([reportHtml(bundle, result.scenario, sites, current, book)], { type: "text/html" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `infracis-${result.scenario.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.html`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <div className="sx">
      <div className="sx-bar">
        <div className="sx-bar__place">
          <strong title={area.label}>{area.label}</strong>
          {area.fictional ? <span className="sx-tag sx-tag--warn">Fictional demo</span> : <button type="button" className="sx-btn" onClick={() => openArea(DEMO)}>Back to demo</button>}
        </div>
        <button type="button" className="sx-btn" onClick={startTour}>{step === null ? "Guided demo" : "Restart demo"}</button>
        <form className="sx-find" onSubmit={(e) => { e.preventDefault(); if (query.trim().length >= 3) void load({ query: query.trim(), radius }, query.trim()); }}>
          <input className="sx-in" aria-label="Load a real place" placeholder="Load a real place" minLength={3} maxLength={180} required value={query} onChange={(e) => setQuery(e.target.value)} />
          <select className="sx-in" style={{ width: "auto" }} aria-label="Radius" value={radius} onChange={(e) => setRadius(Number(e.target.value))}>
            <option value={800}>800 m</option><option value={1500}>1.5 km</option><option value={2500}>2.5 km</option>
          </select>
          <button type="submit" className="sx-btn sx-btn--main" disabled={loading !== ""}>{loading ? <LoaderCircle size={13} className="animate-spin" /> : <Search size={13} />}Load</button>
        </form>
      </div>
      {loading && <p role="status" className="sx-sec">Building the dependency graph for {loading} from OpenStreetMap. The first place takes about 20 seconds.</p>}
      {loadError && <p role="alert" className="sx-sec sx-note--bad">{loadError}</p>}

      <div className="sx-grid">
        <aside className="sx-col sx-col--left" aria-label="Scenario">
          <ScenarioPanel
            bundle={bundle} sites={sites} scenario={scenario} presets={presets} saved={kept.scenarios} pick={pick} onPick={setPick}
            onScenario={(s) => { setScenario(s); setOpenCase(null); if (s.id !== "custom") setPick(null); if (tab !== "decide") setTab("consequences"); }}
            onSites={(s) => keep({ sites: s })}
            onSave={(name) => { const s = { ...scenario, id: `saved-${Date.now()}`, name }; keep({ scenarios: [...kept.scenarios, s] }); setScenario(s); }}
            onRemoveSaved={(id) => { keep({ scenarios: kept.scenarios.filter((s) => s.id !== id) }); if (scenario.id === id) setScenario(TODAY); }}
          />
        </aside>

        <section className="sx-mid" aria-label="Map and outcomes">
          <PlanMap
            key={area.id} bundle={bundle} sites={sites} interventions={scenario.interventions} result={current}
            changes={tab === "changes" && openChange && !layers.changes ? bundle.changes.filter((c) => c.id === openChange) : bundle.changes}
            layers={tab === "changes" ? { ...layers, changes: true } : layers} onLayers={setLayers}
            highlight={highlight} focus={focus} confidence={roadConfidence}
            pick={hint ? { hint, roads: pick?.kind === "roads", first: pick?.kind === "line" ? pick.first : undefined } : null} onPick={onPick} onCancelPick={() => setPick(null)}
            onSelect={(e) => { setSelected(e?.id ?? null); if (e) setTab("graph"); }}
          />
          {tour && step !== null && (
            <div className="sx-tour" role="region" aria-label="Guided demo">
              <div className="sx-head">
                <h2>{step + 1} of {TOUR.length}. {tour.title}</h2>
                <span className="sx-row" style={{ flexWrap: "nowrap" }}>
                  <button type="button" className="sx-btn" disabled={step === 0} onClick={() => go(step - 1)}>Back</button>
                  {step < TOUR.length - 1 ? <button type="button" className="sx-btn sx-btn--main" onClick={() => go(step + 1)}>Next</button> : null}
                  <button type="button" className="sx-btn" onClick={() => setStep(null)}>{step < TOUR.length - 1 ? "Leave" : "Finish"}</button>
                </span>
              </div>
              <p aria-live="polite">{tour.text}</p>
            </div>
          )}
          <div className="sx-out" aria-busy={running}>
            {error ? <p role="alert" className="sx-sec sx-note--bad">{error}</p>
              : current && result ? <>
                {changed && <p className="sx-small sx-muted" style={{ padding: "5px 8px 0" }}>{result.scenario.name}: {result.scenario.interventions.map((i) => describe(i, bundle)).join("; ")}</p>}
                <OutcomeTable result={current} sites={sites} changed={changed} />
              </> : <p className="sx-sec">Running the first simulation…</p>}
          </div>
        </section>

        <aside className="sx-col sx-col--right" aria-label="Results">
          <div className="sx-tabs" role="tablist" aria-label="Results">
            {TABS.map((t, i) => (
              <button
                key={t.id} type="button" role="tab" id={`sx-tab-${t.id}`} aria-selected={tab === t.id} aria-controls="sx-pane" tabIndex={tab === t.id ? 0 : -1}
                onClick={() => setTab(t.id)}
                onKeyDown={(e) => {
                  const d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
                  if (!d) return;
                  const next = TABS[(i + d + TABS.length) % TABS.length].id;
                  setTab(next);
                  document.getElementById(`sx-tab-${next}`)?.focus();
                }}
              >{t.label}</button>
            ))}
          </div>
          <div className="sx-pane" id="sx-pane" role="tabpanel" aria-labelledby={`sx-tab-${tab}`} key={tab}>
            {tab === "consequences" && (current
              ? <Consequences result={current} sites={sites} book={book} gaps={bundle.gaps} changed={changed} open={openId} onOpen={(id) => { setOpenCase(id ?? ""); }} onEvidence={(id) => { setOpenClaim(id); setTab("evidence"); }} onReport={download} />
              : <p className="sx-sec">{error || "Running…"}</p>)}
            {tab === "decide" && <Decide scenarios={compared} results={batch.results} progress={batch.progress} sites={sites} onOpenScenario={(s) => { setScenario(s); setTab("consequences"); setOpenCase(null); }} />}
            {tab === "evidence" && <Evidence
              book={book} usedBy={usedBy} asOf={asOf} today={today} onAsOf={setAsOf} selected={openClaim} onSelect={setOpenClaim} onShow={showEntity}
              onAdd={(c) => keep({ claims: [...kept.claims, c] })} onRemove={(id) => keep({ claims: kept.claims.filter((c) => c.id !== id) })} />}
            {tab === "graph" && <Graph bundle={bundle} root={selected} onRoot={showEntity} />}
            {tab === "changes" && <Changes
              bundle={bundle} today={today} open={openChange}
              onOpen={(c) => { setOpenChange(c?.id ?? null); if (c) setFocus({ at: c.center, key: Date.now() }); }}
              onLoaded={(r: ChangeResponse) => setFound((f) => ({ events: [...f.events.filter((e) => !r.events.some((x) => x.id === e.id)), ...r.events], sources: [...f.sources.filter((s) => s.id !== r.source.id), r.source] }))}
              onClear={() => setFound({ events: [], sources: [] })} />}
            {tab === "accuracy" && <Accuracy bundle={bundle} asOf={asOf} scenarios={compared} />}
          </div>
        </aside>
      </div>
    </div>
  );
}
