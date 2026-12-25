"use client";

import { useState } from "react";
import { LoaderCircle } from "lucide-react";
import { formatDate } from "@/lib/spatial/suggest";
import type { AreaBundle, ChangeEvent, ChangeKind, Source } from "@/lib/spatial/types";

const KIND: Record<ChangeKind, string> = {
  construction: "New building or bare ground", vegetation_loss: "Vegetation lost", vegetation_gain: "Vegetation gained",
  water_change: "Water changed", new_road: "New road", new_buildings: "Newly mapped buildings"
};

export interface ChangeResponse { events: ChangeEvent[]; from: string; to: string; scenes: string[]; validShare: number; source: Source }

interface Props { bundle: AreaBundle; today: string; open: string | null; onOpen: (e: ChangeEvent | null) => void; onLoaded: (r: ChangeResponse) => void; onClear: () => void }

export default function Changes({ bundle, today, open, onOpen, onLoaded, onClear }: Props) {
  const [from, setFrom] = useState(`${Number(today.slice(0, 4)) - 2}${today.slice(4)}`);
  const [to, setTo] = useState(today);
  const [source, setSource] = useState<"satellite" | "map">("satellite");
  const [state, setState] = useState<{ busy: boolean; error: string; done: string }>({ busy: false, error: "", done: "" });
  const [kind, setKind] = useState<ChangeKind | "all">("all");
  const kinds = [...new Set(bundle.changes.map((c) => c.kind))];
  const list = bundle.changes.filter((c) => kind === "all" || c.kind === kind).sort((a, b) => b.to.localeCompare(a.to) || (b.areaHa ?? 0) - (a.areaHa ?? 0));

  const search = async (e: React.FormEvent) => {
    e.preventDefault();
    setState({ busy: true, error: "", done: "" });
    try {
      const res = await fetch(`/api/spatial/changes?${new URLSearchParams({ area: bundle.id, from, to, source })}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      const r = data as ChangeResponse;
      onLoaded(r);
      setState({ busy: false, error: "", done: source === "satellite" ? `Compared images from ${formatDate(r.from)} and ${formatDate(r.to)}. ${Math.round(r.validShare * 100)}% of the area was clear on both.` : `Compared the map on ${formatDate(r.from)} and ${formatDate(r.to)}.` });
    } catch (x) {
      setState({ busy: false, done: "", error: x instanceof Error && x.message ? x.message : "The change search failed. Check your connection and try again." });
    }
  };

  return (
    <>
      <div className="sx-sec">
        <h2>How this area has changed</h2>
        {bundle.fictional
          ? <p className="sx-small sx-muted">Synthetic images of the fictional district, run through the same detector used for real Sentinel-2 images. A change means the surface looks different. It does not say why.</p>
          : (
            <form onSubmit={search} className="sx-card">
              <div className="sx-row" style={{ flexWrap: "nowrap" }}>
                <label className="sx-field" style={{ flex: 1 }}><span>From</span><input className="sx-in" type="date" required max={to} value={from} onChange={(e) => setFrom(e.target.value)} /></label>
                <label className="sx-field" style={{ flex: 1 }}><span>To</span><input className="sx-in" type="date" required max={today} value={to} onChange={(e) => setTo(e.target.value)} /></label>
              </div>
              <select className="sx-in" aria-label="Where to look" value={source} onChange={(e) => setSource(e.target.value as "satellite" | "map")}>
                <option value="satellite">Sentinel-2 satellite images</option>
                <option value="map">OpenStreetMap history</option>
              </select>
              <p className="sx-small sx-muted">{source === "satellite" ? "Use the same month in both years to avoid seasonal differences. Usually takes 20 to 80 seconds. Expect some false alarms: see Accuracy." : "Shows when features were added to the map, which can be years after they were built."}</p>
              <div className="sx-row">
                <button type="submit" className="sx-btn sx-btn--main" disabled={state.busy}>{state.busy && <LoaderCircle size={13} className="animate-spin" />}{state.busy ? "Looking for changes…" : "Find changes"}</button>
                {bundle.changes.length > 0 && <button type="button" className="sx-btn" onClick={onClear}>Clear results</button>}
              </div>
              {state.error && <p role="alert" className="sx-note sx-note--bad">{state.error}</p>}
              {state.done && <p role="status" className="sx-small">{state.done}</p>}
            </form>
          )}
        {kinds.length > 1 && (
          <select className="sx-in" aria-label="Kind of change" value={kind} onChange={(e) => setKind(e.target.value as ChangeKind | "all")}>
            <option value="all">All {bundle.changes.length} changes</option>
            {kinds.map((k) => <option key={k} value={k}>{KIND[k]}</option>)}
          </select>
        )}
      </div>
      <ul>
        {list.map((c) => {
          const src = bundle.sources.find((s) => s.id === c.sourceId);
          return (
            <li key={c.id} className="sx-item" data-open={open === c.id}>
              <button type="button" aria-expanded={open === c.id} onClick={() => onOpen(open === c.id ? null : c)}>
                <strong style={{ fontWeight: 600 }}>{KIND[c.kind]}{c.areaHa !== null && `, ${c.areaHa} ha`}</strong>
                <span className="sx-small sx-muted sx-num">Between {formatDate(c.from)} and {formatDate(c.to)}. Confidence {Math.round(c.confidence * 100)}</span>
              </button>
              {open === c.id && <div className="sx-item__body sx-small"><p>{c.detail}.</p><p className="sx-muted">Source: {src ? `${src.name}. ${src.note}` : c.sourceId}</p></div>}
            </li>
          );
        })}
      </ul>
      {list.length === 0 && !state.busy && <div className="sx-sec"><p>{state.done ? "No change passed the detector's threshold between these dates." : "Choose two dates to look for changes."}</p></div>}
    </>
  );
}
