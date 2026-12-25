"use client";

import { useState } from "react";
import saved from "@/lib/spatial/generated/evaluation.json";
import { freshness, timing, type SavedEvaluation } from "@/lib/spatial/evaluate";
import { EvidenceBook } from "@/lib/spatial/evidence";
import { DEMO_SCENARIOS } from "@/lib/spatial/presets";
import { formatDate } from "@/lib/spatial/suggest";
import type { AreaBundle, Scenario } from "@/lib/spatial/types";

const data = saved as unknown as SavedEvaluation;
const pct = (v: number) => `${Math.round(v * 100)}%`;
const STATUS = { found: "Found", missed: "Missed", quiet: "Quiet, as expected", false_alarm: "False alarm", no_image: "No clear image" };
const LINK: Record<string, string> = { connects_to: "Road joins road", gives_access_to: "Road serves building", discharges_to: "Drain flows to drain" };

function Reliability() {
  const bins = data.calibration[0].bins;
  const at = (v: number) => 24 + v * 150;
  return (
    <svg viewBox="0 0 200 200" role="img" aria-label={`Stated against observed share. ${bins.map((b) => `${pct(b.stated)} stated, ${pct(b.happened)} observed`).join(". ")}`} style={{ width: "100%", maxWidth: 230 }} fontSize={9} fill="var(--ix-muted)">
      <path d={`M${at(0)} ${198 - at(0)}L${at(1)} ${198 - at(1)}`} stroke="var(--ix-line)" strokeWidth={1.5} />
      <path d={`M${at(0)} ${198 - at(1)}V${198 - at(0)}H${at(1)}`} fill="none" stroke="var(--ix-muted)" strokeWidth={0.75} />
      {bins.map((b) => <circle key={b.stated} cx={at(b.stated)} cy={198 - at(b.happened)} r={3 + Math.sqrt(b.n) / 2} fill="var(--ix-brand)" fillOpacity={0.75}><title>{`${b.n} cases: stated ${pct(b.stated)}, observed ${pct(b.happened)}`}</title></circle>)}
      {[0, 0.5, 1].map((v) => <g key={v}><text x={at(v)} y={186} textAnchor="middle">{pct(v)}</text><text x={21} y={201 - at(v)} textAnchor="end">{pct(v)}</text></g>)}
      <text x={at(0.5)} y={197} textAnchor="middle">Share the engine stated</text>
      <text x={at(0) + 4} y={18}>Share observed</text>
    </svg>
  );
}

export default function Accuracy({ bundle, asOf, scenarios }: { bundle: AreaBundle; asOf: string; scenarios: Scenario[] }) {
  const [time, setTime] = useState<ReturnType<typeof timing> | null>(null);
  const fresh = freshness(new EvidenceBook(bundle, asOf));
  const h = data.historical;
  return (
    <>
      <div className="sx-sec">
        <h2>How far to trust this</h2>
        <p className="sx-small sx-muted">Last run {formatDate(data.ranAt)} with <code>npm run spatial:evaluate</code>. No check here shows that a predicted flood or outage happened in a real city. That needs local flood records, which are not available to this project.</p>
      </div>
      <div className="sx-sec">
        <h2>Change detection on real events</h2>
        <p className="sx-small">Found {h.filter((x) => x.event.role === "validation" && x.status === "found").length} of {h.filter((x) => x.event.role === "validation").length} documented events kept back for testing, and raised a false alarm on {h.filter((x) => x.status === "false_alarm").length} of {h.filter((x) => x.event.role === "control").length} unchanged places. Treat a detected change as a prompt to look, not a finding.</p>
        <table className="sx-table"><thead><tr><th scope="col">Place</th><th scope="col">Images</th><th scope="col">Result</th></tr></thead><tbody>
          {h.map((x) => (
            <tr key={x.event.id}>
              <th scope="row">{x.event.reference ? <a className="underline" href={x.event.reference} target="_blank" rel="noreferrer">{x.event.name}</a> : x.event.name}<div className="sx-muted">{x.event.what}{x.event.role === "development" && " Used while building the detector, so not a fair test."}</div></th>
              <td>{x.from && x.to ? <span style={{ whiteSpace: "nowrap" }}>{x.from.slice(0, 7)}<br />{x.to.slice(0, 7)}</span> : "–"}</td>
              <td className={x.status === "found" || x.status === "quiet" ? "is-better" : "is-worse"}>{STATUS[x.status]}<div className="sx-muted" style={{ fontWeight: 400 }}>{x.event.role === "control" ? `${(x.flaggedShare * 100).toFixed(1)}% flagged` : `${x.matchedHa} ha`}</div></td>
            </tr>
          ))}
        </tbody></table>
      </div>
      <div className="sx-sec">
        <h2>Change detection on synthetic images</h2>
        <p className="sx-small sx-muted">Real images are harder, as the table above shows.</p>
        <table className="sx-table sx-num"><thead><tr><th scope="col">Noise added</th><th scope="col">Precision</th><th scope="col">Recall</th></tr></thead><tbody>
          {data.change.map((c) => <tr key={c.noise}><th scope="row">±{c.noise}</th><td>{pct(c.precision)}</td><td>{pct(c.recall)}</td></tr>)}
        </tbody></table>
      </div>
      <div className="sx-sec">
        <h2>Graph links recovered from shape alone</h2>
        <p className="sx-small sx-muted">Known links in the fictional district were hidden, positions were blurred, and PostGIS inferred them again.</p>
        <table className="sx-table sx-num"><thead><tr><th scope="col">Link</th>{[0, 2, 5, 10].map((n) => <th key={n} scope="col">±{n} m</th>)}</tr></thead><tbody>
          {Object.keys(LINK).map((rel) => <tr key={rel}><th scope="row">{LINK[rel]}</th>{[0, 2, 5, 10].map((n) => { const g = data.graph.find((x) => x.relation === rel && x.noiseM === n); return <td key={n} title={g && `${g.result.found} found, ${g.result.expected} expected`}>{g ? `${pct(g.result.precision)} / ${pct(g.result.recall)}` : "–"}</td>; })}</tr>)}
        </tbody></table>
        <p className="sx-small sx-muted">Precision, then recall. Drain links need survey records, because most cannot be seen from shape.</p>
      </div>
      <div className="sx-sec">
        <h2>Ranges and shares</h2>
        <Reliability />
        <p className="sx-small">If real errors match the engine&apos;s assumptions, its 80% ranges hold {pct(data.calibration[0].coverage)} of the time. If real errors were twice as large, they would hold only {pct(data.calibration[data.calibration.length - 1].coverage)} of the time. This tests the engine against itself, not against a real city.</p>
      </div>
      <div className="sx-sec">
        <h2>Routes against an independent router</h2>
        <table className="sx-table sx-num"><thead><tr><th scope="col">Place</th><th scope="col">Trips</th><th scope="col">Distance</th><th scope="col">Time</th></tr></thead><tbody>
          {data.routing.map((r) => <tr key={r.place}><th scope="row">{r.place}</th><td>{r.pairs}</td><td>{(r.medianDistanceError * 100).toFixed(1)}%</td><td>{(r.medianTimeError * 100).toFixed(1)}%</td></tr>)}
        </tbody></table>
        <p className="sx-small sx-muted">Median difference from OSRM. Both use OpenStreetMap, so this checks the routing, not the map.</p>
      </div>
      <div className="sx-sec">
        <h2>This area</h2>
        <p className="sx-small sx-num">{fresh.records.toLocaleString("en")} evidence records, half of them older than {Math.round(fresh.medianAgeDays / 30.4)} months. {pct(fresh.strong)} strong, {pct(fresh.usable)} usable, {pct(fresh.weak)} weak.</p>
        <div className="sx-row">
          <button type="button" className="sx-btn" onClick={() => setTime(timing(bundle, asOf, bundle.fictional ? DEMO_SCENARIOS : scenarios.slice(0, 2)))}>Time the simulator here</button>
          {time && <span role="status" className="sx-small sx-num">{Math.round(time.median)} ms typical, {Math.round(time.slowest)} ms slowest of {time.runs} runs</span>}
        </div>
      </div>
    </>
  );
}
