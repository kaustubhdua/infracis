import { assumption } from "./assumptions";
import { ATTRIBUTE_LABEL, type EvidenceBook } from "./evidence";
import { formatRange, METRICS } from "./simulate";
import { describe, formatDate } from "./suggest";
import type { AreaBundle, MetricKey, Scenario, SimulationResult, Site } from "./types";

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const list = (items: string[]) => (items.length ? `<ul>${items.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : "");

/** A self-contained, printable record of one scenario with everything its conclusions rest on. */
export function reportHtml(bundle: AreaBundle, scenario: Scenario, sites: Site[], r: SimulationResult, book: EvidenceBook): string {
  const name = (id: string) => sites.find((s) => s.id === id)?.name ?? id;
  const keys = (Object.keys(METRICS) as MetricKey[]).filter((k) => r.outcome.some((o) => o.metrics[k]));
  const cell = (o: SimulationResult["outcome"][number] | undefined, k: MetricKey) => (o?.metrics[k] ? esc(formatRange(k, o.metrics[k]!)) : "No data");
  const used = new Set(r.consequences.flatMap((c) => c.evidenceIds));
  const assumed = new Set(r.consequences.flatMap((c) => c.assumptionIds));
  const evidence = [...used].map((id) => book.byId.get(id)).filter((e) => e !== undefined).sort((a, b) => a.confidence - b.confidence);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(scenario.name)}: ${esc(bundle.label)}</title>
<style>body{font:14px/1.5 system-ui,sans-serif;color:#1c2b23;max-width:60rem;margin:2rem auto;padding:0 1rem}h1{font-size:1.5rem;margin:0}h2{font-size:1.1rem;margin:2rem 0 .5rem}h3{font-size:1rem;margin:0}table{border-collapse:collapse;width:100%;font-size:13px}td,th{border:1px solid #cfd8cf;padding:.35rem .5rem;text-align:left;vertical-align:top}article{border-top:1px solid #cfd8cf;padding:.8rem 0;break-inside:avoid}.note{background:#fdf3dc;padding:.6rem .8rem}p{margin:.3rem 0}ul{margin:.3rem 0;padding-left:1.2rem}</style></head><body>
<h1>${esc(scenario.name)}</h1><p>${esc(bundle.label)}. Evidence as of ${esc(formatDate(book.asOf))}.</p>
${bundle.fictional ? '<p class="note">This is a fictional district made for demonstration. None of these places exist.</p>' : ""}
<p class="note">These are predictions from a screening model, not observations. Ranges cover the middle 80% of ${r.draws} runs. "Share of runs" is not the probability that something will happen.</p>
<h2>What was changed</h2>${list(scenario.interventions.map((i) => describe(i, bundle))) || "<p>Nothing. This is the present situation.</p>"}
<h2>Locations compared</h2><table><tr><th>Measure</th>${sites.map((s) => `<th>${esc(s.name)} now</th><th>${esc(s.name)} in this scenario</th>`).join("")}</tr>
${keys.map((k) => `<tr><th>${esc(METRICS[k].label)}</th>${sites.map((s) => `<td>${cell(r.baseline.find((o) => o.siteId === s.id), k)}</td><td>${cell(r.outcome.find((o) => o.siteId === s.id), k)}</td>`).join("")}</tr>`).join("")}</table>
<h2>Predicted consequences</h2>${r.consequences.map((c) => `<article><h3>${esc(c.title)}</h3><p>${esc(c.range)}. Appears in ${Math.round(c.share * 100)}% of runs. Weakest evidence scores ${Math.round(c.strength * 100)} of 100.${c.siteId ? ` Affects ${esc(name(c.siteId))}.` : ""}</p><p>${c.chain.map((s) => `${esc(s.label)} ${esc(s.relation)}`).join(" → ")}</p>${list(c.alternatives)}</article>`).join("") || "<p>No material effect was found.</p>"}
<h2>Evidence used, weakest first</h2><table><tr><th>Record</th><th>Value</th><th>Source</th><th>Observed</th><th>Confidence</th></tr>${evidence.map((e) => `<tr><td>${esc(e.entity?.name ?? e.claim.entityId)}: ${esc(ATTRIBUTE_LABEL[e.claim.attribute])}</td><td>${esc(e.claim.value === true ? "Yes" : `${e.claim.value} ${e.claim.unit}`)}</td><td>${esc(e.source.name)}</td><td>${esc(formatDate(e.claim.observedAt))}</td><td>${Math.round(e.confidence * 100)}</td></tr>`).join("")}</table>
<h2>Assumptions</h2>${list([...assumed].map((id) => assumption(id)).filter((a) => a !== undefined).map((a) => `${a.title}. ${a.text} Basis: ${a.basis}`))}
<h2>What is missing</h2>${list([...bundle.gaps, ...r.notes])}
<h2>Sources</h2>${list(bundle.sources.map((s) => `${s.name}. ${s.license}. ${s.note}`))}</body></html>`;
}
