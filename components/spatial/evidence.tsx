"use client";

import { useState } from "react";
import { ATTRIBUTE_LABEL, HALF_LIFE_DAYS, REFRESH_BELOW, type EvidenceBook, type EvidenceStatus, type Grade } from "@/lib/spatial/evidence";
import { formatDate } from "@/lib/spatial/suggest";
import type { Claim, ClaimAttribute, Source } from "@/lib/spatial/types";
import { age, EvidenceRow, GRADE, Score, valueText } from "./parts";

export const USER_SOURCES: Source[] = [
  { id: "you-measured", name: "You, measured or from an official record", url: null, license: "Stored in this browser only", reliability: 0.85, fictional: false, note: "Added by you. Not checked by anyone else." },
  { id: "you-seen", name: "You, seen in person", url: null, license: "Stored in this browser only", reliability: 0.65, fictional: false, note: "Added by you. Not checked by anyone else." },
  { id: "you-told", name: "You, told by someone", url: null, license: "Stored in this browser only", reliability: 0.35, fictional: false, note: "Added by you. Not checked by anyone else." }
];

interface Props {
  book: EvidenceBook; usedBy: Map<string, number>; asOf: string; today: string; onAsOf: (d: string) => void;
  selected: string | null; onSelect: (id: string | null) => void; onShow: (entityId: string) => void;
  onAdd: (c: Claim) => void; onRemove: (id: string) => void;
}

function Detail({ e, today, book, onBack, onShow, onAdd, onRemove, onSelect }: { e: EvidenceStatus; today: string; book: EvidenceBook; onBack: () => void } & Pick<Props, "onShow" | "onAdd" | "onRemove" | "onSelect">) {
  const numeric = typeof e.claim.value === "number";
  const [value, setValue] = useState(numeric ? String(e.claim.value) : "");
  const [date, setDate] = useState(today);
  const [source, setSource] = useState(USER_SOURCES[0].id);
  const [error, setError] = useState("");
  const decay = Math.round(e.decay * 100);
  const submit = (ev: React.FormEvent) => {
    ev.preventDefault();
    const v = Number(value);
    if (numeric && (!Number.isFinite(v) || v < 0 || value.trim() === "")) return setError("Enter a number of zero or more.");
    if (e.claim.attribute === "runoff_coefficient" && v > 1) return setError("The runoff share must be between 0 and 1.");
    if (!date || date > today) return setError("Choose a date that is not in the future.");
    const id = `you:${e.claim.entityId}:${e.claim.attribute}:${Date.now()}`;
    onAdd({ id, entityId: e.claim.entityId, attribute: e.claim.attribute, value: numeric ? v : e.claim.value, unit: e.claim.unit, sourceId: source, observedAt: date, coverage: 1, userAdded: true });
    onSelect(id);
  };
  return (
    <>
      <div className="sx-sec">
        <button type="button" className="sx-btn sx-btn--text" onClick={onBack}>Back to all evidence</button>
        <div className="sx-head"><h2>{e.entity?.name ?? e.claim.entityId}: {ATTRIBUTE_LABEL[e.claim.attribute].toLowerCase()}</h2><Score value={e.confidence} grade={e.grade} /></div>
        <table className="sx-table"><tbody>
          <tr><th scope="row">Value</th><td>{valueText(e)}</td></tr>
          <tr><th scope="row">Source</th><td>{e.source.url ? <a className="underline" href={e.source.url} target="_blank" rel="noreferrer">{e.source.name}</a> : e.source.name}{e.source.fictional && <> <span className="sx-tag">Fictional</span></>}<div className="sx-muted">{e.source.license}. {e.source.note}</div></td></tr>
          <tr><th scope="row">Observed</th><td>{formatDate(e.claim.observedAt)}, {age(e.ageDays)}</td></tr>
          <tr><th scope="row">Covers</th><td>{Math.round(e.claim.coverage * 100)}% of the feature</td></tr>
          <tr><th scope="row">Refresh</th><td>{e.refreshBy ? `By ${formatDate(e.refreshBy)}` : "Needed now"}</td></tr>
          {e.claim.note && <tr><th scope="row">Note</th><td>{e.claim.note}</td></tr>}
        </tbody></table>
        <h3>How the score is made</h3>
        <p className="sx-small sx-num">
          {Math.round(e.source.reliability * 100)}% source reliability × {Math.round(e.claim.coverage * 100)}% coverage × {decay}% after ageing{e.supersededBy ? " × 50% because the ground has changed" : ""} = {Math.round(e.confidence * 100)}
        </p>
        <p className="sx-small sx-muted">This kind of record is assumed to lose half its value every {(HALF_LIFE_DAYS[e.claim.attribute] / 365).toFixed(1)} years. That is a planning judgement, not a measured rate.</p>
        {e.supersededBy && <p className="sx-note">Satellite change on {formatDate(e.supersededBy.to)}: {e.supersededBy.detail}. This record predates it.</p>}
        {e.conflictsWith.map((id) => book.byId.get(id)).filter((x) => x !== undefined).map((x) => (
          <div key={x.claim.id}><h3>Another source disagrees</h3><EvidenceRow e={x} onOpen={onSelect} /></div>
        ))}
        <div className="sx-row">
          <button type="button" className="sx-btn" onClick={() => onShow(e.claim.entityId)}>Show on map</button>
          {e.claim.userAdded && <button type="button" className="sx-btn" onClick={() => { onRemove(e.claim.id); onBack(); }}>Remove my observation</button>}
        </div>
      </div>
      <form className="sx-sec" onSubmit={submit}>
        <h2>{numeric ? "Add a newer observation" : "Confirm this is still true"}</h2>
        <p className="sx-small sx-muted">Kept in this browser only. Simulations rerun with it straight away, and the older record stays visible.</p>
        {numeric && <label className="sx-field"><span>Value{e.claim.unit && ` in ${e.claim.unit}`}</span><input className="sx-in" inputMode="decimal" value={value} onChange={(x) => setValue(x.target.value)} /></label>}
        <label className="sx-field"><span>Date observed</span><input className="sx-in" type="date" max={today} value={date} onChange={(x) => setDate(x.target.value)} /></label>
        <label className="sx-field"><span>How you know</span><select className="sx-in" value={source} onChange={(x) => setSource(x.target.value)}>{USER_SOURCES.map((s) => <option key={s.id} value={s.id}>{s.name.replace("You, ", "").replace(/^./, (c) => c.toUpperCase())}</option>)}</select></label>
        {error && <p role="alert" className="sx-note sx-note--bad">{error}</p>}
        <button type="submit" className="sx-btn sx-btn--main">{numeric ? "Add observation" : "Confirm"}</button>
      </form>
    </>
  );
}

export default function Evidence(p: Props) {
  const { book, usedBy, asOf, today, selected, onSelect } = p;
  const [filter, setFilter] = useState<"requests" | Grade | "all">("requests");
  const [text, setText] = useState("");
  const [limit, setLimit] = useState(40);
  const item = selected ? book.byId.get(selected) : undefined;
  if (item) return <Detail key={item.claim.id} e={item} {...p} onBack={() => onSelect(null)} />;

  const all = book.all();
  const requests = book.refreshRequests(usedBy);
  const pool = filter === "requests" ? requests : all.filter((e) => filter === "all" || e.grade === filter).sort((a, b) => a.confidence - b.confidence);
  const q = text.trim().toLowerCase();
  const list = q ? pool.filter((e) => `${e.entity?.name} ${ATTRIBUTE_LABEL[e.claim.attribute as ClaimAttribute]} ${e.source.name}`.toLowerCase().includes(q)) : pool;
  return (
    <>
      <div className="sx-sec">
        <h2>Evidence ages, and conclusions weaken with it</h2>
        <div className="sx-row">
          <label className="sx-row sx-small">Judge as of <input className="sx-in" style={{ width: "auto" }} type="date" min="2010-01-01" max="2045-12-31" value={asOf} onChange={(e) => { if (e.target.value) p.onAsOf(e.target.value); }} /></label>
          {asOf !== today && <button type="button" className="sx-btn sx-btn--text" onClick={() => p.onAsOf(today)}>Back to today</button>}
        </div>
        <p className="sx-small sx-muted">Move the date forward to see which records expire first. Records observed after the date are ignored.</p>
        <div role="img" aria-label={(["strong", "usable", "weak"] as Grade[]).map((g) => `${all.filter((e) => e.grade === g).length} ${g}`).join(", ")} style={{ display: "flex", height: 8, gap: 2 }}>
          {(["strong", "usable", "weak"] as Grade[]).map((g) => <span key={g} style={{ flex: all.filter((e) => e.grade === g).length, background: GRADE[g].color, borderRadius: 2 }} />)}
        </div>
        <div className="sx-row" role="group" aria-label="Filter evidence">
          <button type="button" className="sx-btn" aria-pressed={filter === "requests"} onClick={() => setFilter("requests")}>To check {requests.length}</button>
          {(["strong", "usable", "weak"] as Grade[]).map((g) => <button key={g} type="button" className="sx-btn" aria-pressed={filter === g} onClick={() => setFilter(g)}>{GRADE[g].label} {all.filter((e) => e.grade === g).length}</button>)}
          <button type="button" className="sx-btn" aria-pressed={filter === "all"} onClick={() => setFilter("all")}>All {all.length}</button>
        </div>
        <input className="sx-in" type="search" aria-label="Search evidence" placeholder="Search by place, kind or source" value={text} onChange={(e) => setText(e.target.value)} />
      </div>
      <div className="sx-sec">
        {filter === "requests" && <p className="sx-small sx-muted">Records below {REFRESH_BELOW * 100}, in conflict, or older than a detected change. Those that current conclusions rely on come first.</p>}
        <div>{list.slice(0, limit).map((e) => <EvidenceRow key={e.claim.id} e={e} used={usedBy.get(e.claim.id)} onOpen={onSelect} />)}</div>
        {list.length === 0 && <p>{q ? "No record matches that search." : filter === "requests" ? "Nothing needs checking on this date." : "No records have this grade."}</p>}
        {list.length > limit && <button type="button" className="sx-btn" onClick={() => setLimit(limit + 80)}>Show more of {list.length}</button>}
      </div>
    </>
  );
}
