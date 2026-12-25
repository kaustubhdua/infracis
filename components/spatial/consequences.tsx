"use client";

import { assumption } from "@/lib/spatial/assumptions";
import { gradeOf, type EvidenceBook } from "@/lib/spatial/evidence";
import type { SimulationResult, Site } from "@/lib/spatial/types";
import { EvidenceRow, GRADE } from "./parts";
import { SITE_COLORS } from "./map";

const SEVERITY = { high: "High impact", medium: "Medium impact", low: "Low impact", benefit: "Improvement" };

interface Props {
  result: SimulationResult; sites: Site[]; book: EvidenceBook; gaps: string[]; changed: boolean;
  open: string | null; onOpen: (id: string | null) => void; onEvidence: (id: string) => void; onReport: () => void;
}

export default function Consequences({ result, sites, book, gaps, changed, open, onOpen, onEvidence, onReport }: Props) {
  return (
    <>
      <div className="sx-sec">
        <div className="sx-head">
          <h2>{changed ? `${result.consequences.length} predicted consequence${result.consequences.length === 1 ? "" : "s"}` : "Present situation"}</h2>
          <button type="button" className="sx-btn" onClick={onReport}>Download report</button>
        </div>
        <p className="sx-small sx-muted">
          {changed
            ? `Predictions from ${result.draws} model runs in ${Math.round(result.elapsedMs)} ms, not observations. A share of runs is not a probability.`
            : "Choose a scenario to see what would follow from it."}
        </p>
        {result.notes.map((n) => <p key={n} className="sx-note">{n}</p>)}
        {changed && result.consequences.length === 0 && <p>No material effect was found on the compared locations or mapped infrastructure. That can mean the network has another way round, or that the data needed to see an effect is missing.</p>}
      </div>
      <ul>
        {result.consequences.map((c) => {
          const isOpen = open === c.id;
          const i = sites.findIndex((s) => s.id === c.siteId);
          const evidence = c.evidenceIds.map((id) => book.byId.get(id)).filter((e) => e !== undefined).sort((a, b) => a.confidence - b.confidence);
          const weakest = c.weakestEvidenceId ? book.byId.get(c.weakestEvidenceId) : undefined;
          return (
            <li key={c.id} className="sx-item" data-open={isOpen}>
              <button type="button" aria-expanded={isOpen} onClick={() => onOpen(isOpen ? null : c.id)}>
                <span className="sx-row" style={{ flexWrap: "nowrap", alignItems: "flex-start" }}>
                  {i >= 0 && <span className="sx-letter" style={{ "--c": SITE_COLORS[i] } as React.CSSProperties}>{"ABCD"[i]}</span>}
                  <strong style={{ fontWeight: 600 }}>{c.title}</strong>
                </span>
                <span className="sx-row sx-small">
                  <span className={`sx-tag sx-tag--${c.severity}`}>{SEVERITY[c.severity]}</span>
                  <span className="sx-num">{c.range}</span>
                  <span className="sx-muted sx-num">{Math.round(c.share * 100)}% of runs, {GRADE[gradeOf(c.strength)].label.toLowerCase()} evidence</span>
                </span>
              </button>
              {isOpen && (
                <div className="sx-item__body">
                  <div>
                    <h3>How it follows</h3>
                    <ol className="sx-chain">
                      {c.chain.map((s, k) => <li key={k}>{s.label} <em>{s.relation}</em><div className="sx-small sx-muted">{s.detail}</div></li>)}
                    </ol>
                  </div>
                  {c.alternatives.length > 0 && <div><h3>What could make it different</h3><ul className="sx-bullets sx-small">{c.alternatives.map((a) => <li key={a}>{a}</li>)}</ul></div>}
                  <div>
                    <h3>Evidence, weakest first</h3>
                    {weakest && <p className="sx-small sx-muted">A conclusion is only as strong as its weakest record. Checking {weakest.entity?.name ?? "that record"} would help most.</p>}
                    {evidence.slice(0, 6).map((e) => <EvidenceRow key={e.claim.id} e={e} onOpen={onEvidence} />)}
                    {evidence.length > 6 && <p className="sx-small sx-muted">And {evidence.length - 6} stronger records, listed in the report.</p>}
                  </div>
                  <details>
                    <summary><b>{c.assumptionIds.length} assumptions</b></summary>
                    <ul className="sx-bullets sx-small">
                      {c.assumptionIds.map((id) => assumption(id)).filter((a) => a !== undefined).map((a) => (
                        <li key={a.id}><b>{a.title}.</b> {a.text} <span className="sx-muted">{a.basis}</span>{a.url && <> <a className="underline" href={a.url} target="_blank" rel="noreferrer">Read the paper</a></>}</li>
                      ))}
                    </ul>
                  </details>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {gaps.length > 0 && <div className="sx-sec"><h2>What this cannot see</h2><ul className="sx-bullets sx-small">{gaps.map((g) => <li key={g}>{g}</li>)}</ul></div>}
    </>
  );
}
