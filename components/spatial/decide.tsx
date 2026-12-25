"use client";

import { useMemo, useState } from "react";
import { DEFAULT_WEIGHTS, LOSS_SCALE, regretTable, type Judge, type Weights } from "@/lib/spatial/regret";
import { METRICS } from "@/lib/spatial/simulate";
import type { MetricKey, Scenario, SimulationResult, Site } from "@/lib/spatial/types";
import { SITE_COLORS } from "./map";

interface Props {
  scenarios: Scenario[]; results: Map<string, SimulationResult>; progress: number; sites: Site[];
  onOpenScenario: (s: Scenario) => void;
}

export default function Decide({ scenarios, results, progress, sites, onOpenScenario }: Props) {
  const [weights, setWeights] = useState<Weights>(DEFAULT_WEIGHTS);
  const [judge, setJudge] = useState<Judge>("typical");
  const [off, setOff] = useState<Set<string>>(new Set());
  const ready = progress >= scenarios.length;
  const used = scenarios.filter((s) => !off.has(s.id));
  const name = (id: string) => sites.find((s) => s.id === id)?.name ?? id;
  const table = useMemo(() => {
    const list = scenarios.filter((s) => !off.has(s.id)).map((s) => results.get(s.id)).filter((r) => r !== undefined);
    return ready && list.length ? regretTable(list, weights, judge, (k) => METRICS[k].label, (id) => sites.find((s) => s.id === id)?.name ?? id) : null;
  }, [ready, scenarios, off, results, weights, judge, sites]);

  if (sites.length < 2) return <div className="sx-sec"><h2>Compare locations</h2><p>Add a second location to compare how each one holds up across the scenarios.</p></div>;
  const pct = (v: number) => Math.round(v * 100);
  const wins = (id: string) => table?.rows.filter((r) => r.bestSiteId === id).map((r) => scenarios.find((s) => s.id === r.scenarioId)?.name ?? "") ?? [];

  return (
    <>
      <div className="sx-sec">
        <h2>Which choice would you regret least?</h2>
        <p className="sx-small sx-muted">Regret is how much worse a location does than the best one in the same scenario, from 0 to 100. No scenario is assumed to be more likely than another.</p>
        {!ready && <p role="status">Running scenario {Math.min(progress + 1, scenarios.length)} of {scenarios.length}…</p>}
        {table && (
          <p className="sx-note">
            {table.robustSiteId
              ? <><b>{name(table.robustSiteId)}</b> has the smaller worst-case regret, {pct(table.worst[table.robustSiteId].regret)} against {pct(Math.min(...Object.entries(table.worst).filter(([id]) => id !== table.robustSiteId).map(([, w]) => w.regret)))}, with your current priorities. It is not the better choice in every scenario.</>
              : <><b>Too close to call.</b> The worst-case regrets differ by {pct(table.gap)} points, which is inside what this model can separate.</>}
          </p>
        )}
        <div className="sx-row" role="group" aria-label="Outcome to judge by">
          <button type="button" className="sx-btn" aria-pressed={judge === "typical"} onClick={() => setJudge("typical")}>Typical run</button>
          <button type="button" className="sx-btn" aria-pressed={judge === "bad"} onClick={() => setJudge("bad")}>Bad run (worst 10%)</button>
        </div>
      </div>

      {table && (
        <div className="sx-sec">
          <table className="sx-heat">
            <thead><tr><th scope="col">Regret by scenario</th>{table.rows[0].cells.map((c) => { const i = sites.findIndex((s) => s.id === c.siteId); return <th key={c.siteId} scope="col" style={{ textAlign: "center" }}><span className="sx-letter" title={name(c.siteId)} style={{ "--c": SITE_COLORS[i] } as React.CSSProperties}>{"ABCD"[i]}</span></th>; })}</tr></thead>
            <tbody>
              {scenarios.map((s) => {
                const row = table.rows.find((r) => r.scenarioId === s.id);
                return (
                  <tr key={s.id}>
                    <th scope="row"><span className="sx-row" style={{ flexWrap: "nowrap" }}>
                      <input type="checkbox" aria-label={`Include ${s.name}`} checked={!off.has(s.id)} disabled={!off.has(s.id) && used.length === 1} onChange={() => setOff((o) => { const n = new Set(o); if (!n.delete(s.id)) n.add(s.id); return n; })} />
                      <button type="button" style={{ textAlign: "left" }} className="hover:underline" onClick={() => onOpenScenario(s)}>{s.name}</button>
                    </span></th>
                    {table.rows[0].cells.map((c) => {
                      const cell = row?.cells.find((x) => x.siteId === c.siteId);
                      if (!cell) return <td key={c.siteId} className="sx-muted">–</td>;
                      const parts = cell.parts.filter((p) => p.loss > 0.01).map((p) => `${METRICS[p.key].label} ${pct(p.loss)}`).join(", ");
                      return <td key={c.siteId} title={`Loss ${pct(cell.loss)}${parts ? `: ${parts}` : ""}`} style={{ background: `color-mix(in srgb, var(--ix-bad) ${Math.min(60, cell.regret * 170)}%, var(--ix-surface-2))` }}>{pct(cell.regret)}</td>;
                    })}
                  </tr>
                );
              })}
              <tr><th scope="row"><b>Worst case</b></th>{table.rows[0].cells.map((c) => <td key={c.siteId}><b>{pct(table.worst[c.siteId].regret)}</b></td>)}</tr>
            </tbody>
          </table>
        </div>
      )}

      {table && (
        <div className="sx-sec">
          <h2>The trade-off</h2>
          <ul className="sx-bullets sx-small">
            {table.rows[0].cells.map((c) => { const w = wins(c.siteId); return <li key={c.siteId}><b>{name(c.siteId)}</b> {w.length ? `does best in: ${w.join(", ")}.` : "is not clearly best in any chosen scenario."}</li>; })}
          </ul>
          <h3>What would change this answer</h3>
          {table.flips.length ? <ul className="sx-bullets sx-small">{table.flips.map((f) => <li key={f}>{f}</li>)}</ul> : <p className="sx-small">{table.robustSiteId ? "No single priority between 0 and 5 would change it." : "It is already undecided. Adjust the priorities to see which ones separate the locations."}</p>}
        </div>
      )}

      <div className="sx-sec">
        <div className="sx-head"><h2>Your priorities</h2><button type="button" className="sx-btn sx-btn--text" onClick={() => setWeights(DEFAULT_WEIGHTS)}>Reset</button></div>
        {(Object.keys(METRICS) as MetricKey[]).map((k) => {
          const missing = [...results.values()].some((r) => r.outcome.some((o) => !o.metrics[k]));
          return (
            <label key={k} className="sx-field">
              <span>{METRICS[k].label}<b className="sx-num">{missing ? "no data" : weights[k]}</b></span>
              <input type="range" min={0} max={5} step={1} value={weights[k]} disabled={missing} onChange={(e) => setWeights({ ...weights, [k]: Number(e.target.value) })} />
              <span className="sx-muted">{LOSS_SCALE[k].text}</span>
            </label>
          );
        })}
      </div>
    </>
  );
}
