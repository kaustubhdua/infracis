"use client";

import type { LocationReport } from "@/lib/types";

interface DecisionBriefProps {
  report: LocationReport;
  onCompare: () => void;
}

/**
 * An action-first summary built only from the current report.
 * It deliberately does not turn completeness or proximity into a buy/no-buy verdict.
 */
export default function DecisionBrief({ report, onCompare }: DecisionBriefProps) {
  const available = report.sources.filter((s) => s.status === "available").length;
  const missing = report.sources.length - available;
  const cautions = report.findings.filter((f) => f.riskLevel === "caution").length;
  const high = report.checklist.filter((i) => i.priority === "high");
  const next = (high.length ? high : report.checklist).slice(0, 3);
  const facts = [
    { label: "Sources that answered", value: `${available} of ${report.sources.length}`, note: missing ? `Treat gaps from the other ${missing} as unknown.` : "Every listed source returned data." },
    { label: "Things not known", value: report.unknowns.length, note: "Not evidence of safety or of danger." },
    { label: "Cautions", value: cautions, note: "Prompts to check, not risk predictions." }
  ];

  return (
    <section aria-labelledby="decision-brief-title" className="ix-card p-4 text-[color:var(--ix-ink)]">
      <h3 id="decision-brief-title" className="text-base font-bold">What to verify before you commit</h3>
      <dl className="mt-2 grid gap-x-6 gap-y-2 border-b border-[color:var(--ix-line)] pb-3 sm:grid-cols-3">
        {facts.map((f) => (
          <div key={f.label}>
            <dt className="text-xs text-[color:var(--ix-muted)]">{f.label}</dt>
            <dd className="text-sm"><strong className="tabular-nums">{f.value}</strong>. {f.note}</dd>
          </div>
        ))}
      </dl>

      {next.length > 0 ? (
        <ol className="divide-y divide-[color:var(--ix-line)]">
          {next.map((item, i) => (
            <li key={item.id} className="flex gap-3 py-2.5 text-sm">
              <span className="w-4 shrink-0 font-bold text-[color:var(--ix-brand)]">{i + 1}</span>
              <div>
                <p className="font-semibold">{item.question}</p>
                <p className="mt-0.5 text-xs text-[color:var(--ix-muted)]">{item.rationale}</p>
                <p className="mt-0.5 text-xs"><strong>Verify with:</strong> {item.verificationSource}</p>
              </div>
            </li>
          ))}
        </ol>
      ) : (
        <p className="py-3 text-sm">No checklist items were returned. Review the evidence and unknowns before deciding.</p>
      )}

      {report.unknowns.length > 0 && (
        <div className="border-t border-[color:var(--ix-line)] pt-3">
          <h4 className="text-sm font-bold">Do not overlook these gaps</h4>
          <ul className="mt-1 list-disc space-y-1 pl-4 text-xs text-[color:var(--ix-ink-2)]">
            {report.unknowns.slice(0, 3).map((u, i) => <li key={i}>{u}</li>)}
          </ul>
          {report.unknowns.length > 3 && <p className="mt-1 text-xs text-[color:var(--ix-muted)]">{report.unknowns.length - 3} more under Findings.</p>}
        </div>
      )}

      <button type="button" onClick={onCompare} className="mt-3 rounded-lg border border-[color:var(--ix-line)] px-3 py-1.5 text-xs font-semibold hover:border-[color:var(--ix-brand)]">Compare with another location</button>
    </section>
  );
}
