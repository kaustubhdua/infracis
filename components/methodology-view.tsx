"use client";

import { ASSUMPTIONS } from "@/lib/spatial/assumptions";

const KINDS = [
  ["Observed", "Returned by a named source with a date. Weather and air quality are model estimates, not readings taken at the property."],
  ["Calculated", "Worked out from observations with a stated formula, such as a distance or a travel time."],
  ["Predicted", "What the simulator says would follow from a change. Always shown as a range or a share of model runs, never as a fact."],
  ["Unknown", "Not available from open data, such as past waterlogging, pipe condition or structural safety. Listed, never filled in."]
];

const SOURCES = [
  ["OpenStreetMap, through Overpass", "ODbL", "Roads, buildings, drains, stops, hospitals and schools for the simulator, and nearby amenities for reports.", "Mapped by volunteers. Something missing from the map may still exist. The free public servers are sometimes busy."],
  ["OpenStreetMap Nominatim", "ODbL", "Turns a place name into coordinates.", "Finds a central point, not a plot boundary."],
  ["Copernicus Sentinel-2, through Earth Search", "Copernicus open licence", "Compares two dates to find ground that has changed.", "10 to 20 m pixels. It sees that a surface changed, not why, and gives some false alarms."],
  ["Open-Meteo weather", "CC BY 4.0", "Temperature, rain, wind and elevation.", "Forecast model on a grid of about 11 km, not a sensor at the building."],
  ["Open-Meteo air quality (Copernicus)", "Copernicus open licence", "European air quality index, PM2.5, PM10 and nitrogen dioxide.", "Regional model. It misses local generators and construction dust."]
];

const cell = "border-t border-[color:var(--ix-line)] py-2 pr-4 align-top";

export default function MethodologyView() {
  return (
    <div className="space-y-4 text-sm text-[color:var(--ix-ink)]">
      <section className="ix-card p-4">
        <h1 className="text-lg font-bold">How Infracis reaches a conclusion</h1>
        <p className="mt-1 max-w-3xl text-[color:var(--ix-ink-2)]">Every statement is one of four kinds, and the interface says which.</p>
        <dl className="mt-3 grid gap-x-8 gap-y-3 sm:grid-cols-2">
          {KINDS.map(([k, t]) => <div key={k}><dt className="font-semibold">{k}</dt><dd className="text-xs leading-relaxed text-[color:var(--ix-ink-2)]">{t}</dd></div>)}
        </dl>
      </section>

      <section className="ix-card p-4">
        <h2 className="text-base font-bold">The simulator</h2>
        <ol className="mt-2 max-w-3xl list-decimal space-y-1.5 pl-5 text-[color:var(--ix-ink-2)]">
          <li>Mapped features become a graph of what depends on what. Links are either recorded or inferred from distance and contact, with a score.</li>
          <li>Each record is scored: source reliability × share covered × ageing, and halved if a satellite change is newer than the record.</li>
          <li>A change is run up to 200 times. Weak or disputed records are varied more widely, so they give wider ranges.</li>
          <li>Each effect is traced back link by link. A conclusion is only as strong as its weakest record.</li>
          <li>Locations are compared by regret: how much worse each does than the best one in the same scenario. No scenario is assumed to be more likely.</li>
        </ol>
        <h3 className="mt-4 font-bold">Assumptions</h3>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[560px] text-left text-xs">
            <thead><tr><th scope="col" className="py-1.5 pr-4 font-semibold">Assumption</th><th scope="col" className="pr-4 font-semibold">What the model does</th><th scope="col" className="font-semibold">Basis</th></tr></thead>
            <tbody>
              {ASSUMPTIONS.map((a) => (
                <tr key={a.id}>
                  <th scope="row" className={`${cell} w-44 font-semibold`}>{a.title}</th>
                  <td className={cell}>{a.text}</td>
                  <td className={`${cell} w-64 text-[color:var(--ix-muted)]`}>{a.url ? <a href={a.url} target="_blank" rel="noreferrer" className="underline">{a.basis}</a> : a.basis}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-xs text-[color:var(--ix-muted)]">Test results, including misses and false alarms, are under Simulate, in the Accuracy tab.</p>
      </section>

      <section className="ix-card p-4">
        <h2 className="text-base font-bold">Sources</h2>
        <p className="mt-1 text-xs text-[color:var(--ix-muted)]">Being listed here does not mean a source answered for a particular report.</p>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[560px] text-left text-xs">
            <thead><tr><th scope="col" className="py-1.5 pr-4 font-semibold">Source</th><th scope="col" className="pr-4 font-semibold">Used for</th><th scope="col" className="font-semibold">Limits</th></tr></thead>
            <tbody>
              {SOURCES.map(([name, licence, role, limit]) => (
                <tr key={name}>
                  <th scope="row" className={`${cell} w-52 font-semibold`}>{name}<span className="block font-normal text-[color:var(--ix-muted)]">{licence}</span></th>
                  <td className={cell}>{role}</td>
                  <td className={cell}>{limit}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="ix-card p-4">
        <h2 className="text-base font-bold">What this is not</h2>
        <p className="mt-1 max-w-3xl text-[color:var(--ix-ink-2)]">Infracis is a screening tool. It is not an engineering survey, flood guarantee, title check or valuation. Use a qualified engineer and a local lawyer before you buy. The optional AI summary only rewords a report. It does not feed the simulator or any score.</p>
      </section>
    </div>
  );
}
