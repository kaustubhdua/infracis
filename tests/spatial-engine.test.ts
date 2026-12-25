import { describe, expect, it } from "vitest";
import demoJson from "@/lib/spatial/generated/demo.json";
import { ASSUMPTIONS } from "@/lib/spatial/assumptions";
import { detectChanges } from "@/lib/spatial/change";
import { DEMO_GRID, syntheticEpochs } from "@/lib/spatial/change-demo";
import { compareSets, freshness } from "@/lib/spatial/evaluate";
import { decayFactor, EvidenceBook, gradeOf } from "@/lib/spatial/evidence";
import { DEMO_SCENARIOS, TODAY } from "@/lib/spatial/presets";
import { DEFAULT_WEIGHTS, regretTable } from "@/lib/spatial/regret";
import { reportHtml } from "@/lib/spatial/report";
import { downstream, METRICS, simulate } from "@/lib/spatial/simulate";
import type { AreaBundle, Claim, Intervention, Scenario, SimulationResult } from "@/lib/spatial/types";
import { isScenario, isSite } from "@/lib/spatial/validate";

const demo = demoJson as unknown as AreaBundle;
const AS_OF = "2026-12-23";
const [A, B] = demo.sites;
const preset = (id: string) => DEMO_SCENARIOS.find((s) => s.id === id)!;
const run = (s: Scenario, bundle = demo, asOf = AS_OF) => simulate(bundle, s, bundle.sites, { asOf });
const of = (list: SimulationResult["outcome"], id: string) => list.find((o) => o.siteId === id)!.metrics;
const make = (...interventions: Intervention[]): Scenario => ({ id: "t", name: "t", interventions });

describe("evidence decay", () => {
  it("halves with each half-life and never rises above the starting value", () => {
    expect(decayFactor(0, 100)).toBe(1);
    expect(decayFactor(100, 100)).toBeCloseTo(0.5);
    expect(decayFactor(200, 100)).toBeCloseTo(0.25);
  });

  it("grades at the documented thresholds", () => {
    expect([0.6, 0.59, 0.35, 0.34].map(gradeOf)).toEqual(["strong", "usable", "usable", "weak"]);
  });

  it("weakens as time passes and ignores records from the future", () => {
    const now = new EvidenceBook(demo, "2026-12-23");
    const later = new EvidenceBook(demo, "2031-12-23");
    expect(freshness(later).strong).toBeLessThan(freshness(now).strong);
    const early = new EvidenceBook(demo, "2021-12-31");
    expect(early.all().every((e) => e.claim.observedAt <= "2021-12-31")).toBe(true);
  });

  it("finds conflicting capacities and records older than a detected change", () => {
    const all = new EvidenceBook(demo, AS_OF).all();
    expect(all.some((e) => e.conflictsWith.length > 0)).toBe(true);
    expect(all.some((e) => e.supersededBy)).toBe(true);
  });

  it("puts records that conclusions use first in the list to check", () => {
    const book = new EvidenceBook(demo, AS_OF);
    const plain = book.refreshRequests(new Map());
    const target = plain[plain.length - 1].claim.id;
    expect(book.refreshRequests(new Map([[target, 50]]))[0].claim.id).toBe(target);
  });
});

describe("scenario engine", () => {
  it("gives the same answer every time", () => {
    const [a, b] = [run(preset("rain")), run(preset("rain"))];
    expect({ ...a, elapsedMs: 0 }).toEqual({ ...b, elapsedMs: 0 });
  });

  it("changes nothing when nothing is changed", () => {
    const r = run(TODAY);
    expect(r.outcome).toEqual(r.baseline);
    expect(r.consequences).toEqual([]);
  });

  it("detours the location that depends on a closed road and spares the other", () => {
    const r = run(preset("road"));
    expect(of(r.outcome, A.id).hospital!.p50).toBeGreaterThan(of(r.baseline, A.id).hospital!.p50 + 2);
    expect(of(r.outcome, B.id).hospital!.p50 - of(r.baseline, B.id).hospital!.p50).toBeLessThan(1);
  });

  it("makes flooding no less severe as rain gets heavier", () => {
    const depth = [10, 40, 80, 120].map((mm) => of(run(make({ type: "rainfall", mmPerHour: mm, hours: 1 })).outcome, A.id).flood!.p90);
    expect([...depth].sort((x, y) => x - y)).toEqual(depth);
    expect(depth[3]).toBeGreaterThan(depth[0]);
  });

  it("makes the same rain worse when a drain is blocked", () => {
    const rain: Intervention = { type: "rainfall", mmPerHour: 35, hours: 1 };
    const clear = of(run(make(rain)).outcome, A.id).hospital!.share;
    const blocked = run(make(rain, { type: "drainage_failure", drainIds: ["drain-underpass"], remaining: 0 }));
    expect(of(blocked.outcome, A.id).hospital!.share).toBeGreaterThanOrEqual(clear);
    expect(Object.keys(blocked.floodedDrains)).toContain("drain-underpass");
  });

  it("reports the same share for a hospital outage in the table and the conclusion", () => {
    const r = run(preset("rain"));
    const c = r.consequences.find((x) => x.metric === "power")!;
    expect(c.share).toBeGreaterThan(0);
    for (const o of r.outcome) expect(o.metrics.power!.share).toBeCloseTo(c.share, 5);
  });

  it("explains itself when an incomplete change does nothing", () => {
    expect(run(make({ type: "new_road", from: [0, 0], to: [0, 0], speedKmh: 30 })).notes.join()).toMatch(/both ends/);
    expect(run(make({ type: "drainage_failure", drainIds: ["drain-underpass"], remaining: 0 })).notes.join()).toMatch(/dry weather/);
  });

  it("backs every conclusion with real entities, evidence, assumptions and a chain", () => {
    const entities = new Set(demo.entities.map((e) => e.id));
    const links = new Set(demo.dependencies.map((d) => d.id));
    const known = new Set(ASSUMPTIONS.map((a) => a.id));
    const book = new EvidenceBook(demo, AS_OF);
    for (const s of DEMO_SCENARIOS) for (const c of run(s).consequences) {
      const where = `${s.name}: ${c.title}`;
      expect(c.chain.length, where).toBeGreaterThan(1);
      expect(c.evidenceIds.length, where).toBeGreaterThan(0);
      expect(c.assumptionIds.length, where).toBeGreaterThan(0);
      expect(c.alternatives.length, where).toBeGreaterThan(0);
      expect(c.entityIds.filter((id) => !entities.has(id)), where).toEqual([]);
      expect(c.dependencyIds.filter((id) => !links.has(id)), where).toEqual([]);
      expect(c.evidenceIds.filter((id) => !book.byId.has(id)), where).toEqual([]);
      expect(c.assumptionIds.filter((id) => !known.has(id)), where).toEqual([]);
      // A conclusion is never stronger than its weakest record.
      expect(c.strength, where).toBeLessThanOrEqual(Math.min(...c.evidenceIds.map((id) => book.byId.get(id)!.confidence)) + 1e-9);
    }
  });

  it("strengthens a conclusion when a newer observation replaces a weak one", () => {
    const old = new EvidenceBook(demo, AS_OF);
    const c = run(preset("rain")).consequences.find((x) => x.metric === "hospital" && x.siteId === A.id)!;
    const weak = old.byId.get(c.weakestEvidenceId!)!;
    const claim: Claim = { ...weak.claim, id: "you:1", sourceId: "you", observedAt: AS_OF, coverage: 1, userAdded: true };
    const updated: AreaBundle = {
      ...demo, claims: [...demo.claims, claim],
      sources: [...demo.sources, { id: "you", name: "You", url: null, license: "", reliability: 0.85, fictional: false, note: "" }]
    };
    const after = new EvidenceBook(updated, AS_OF).claims(claim.entityId, claim.attribute)[0];
    expect(after.claim.id).toBe("you:1");
    expect(after.confidence).toBeGreaterThan(weak.confidence);
  });

  it("follows links downstream one hop at a time", () => {
    const list = downstream(demo, "drain-underpass", 4);
    expect(list.some((n) => n.entity.kind === "hospital")).toBe(true);
    expect(downstream(demo, "drain-underpass", 1).every((n) => n.hop === 1)).toBe(true);
    expect(list.every((n) => n.confidence > 0 && n.confidence <= 1)).toBe(true);
  });
});

describe("decision regret", () => {
  const results = DEMO_SCENARIOS.map((s) => run(s));
  const table = (w = DEFAULT_WEIGHTS) => regretTable(results, w, "typical", (k) => METRICS[k].label, (id) => id);

  it("gives the best location zero regret in every scenario", () => {
    for (const row of table().rows) expect(Math.min(...row.cells.map((c) => c.regret))).toBe(0);
  });

  it("finds neither location best everywhere, and names what would change the answer", () => {
    const t = table();
    const winners = new Set(t.rows.map((r) => r.bestSiteId).filter(Boolean));
    expect(winners.size).toBe(2);
    expect(t.robustSiteId).toBe(B.id);
    expect(t.flips.length).toBeGreaterThan(0);
  });

  it("declines to choose when no measure has any weight", () => {
    const none = Object.fromEntries(Object.keys(DEFAULT_WEIGHTS).map((k) => [k, 0])) as typeof DEFAULT_WEIGHTS;
    expect(table(none).robustSiteId).toBeNull();
  });

  it("leaves out a measure that one location lacks", () => {
    const partial = results.map((r) => ({ ...r, outcome: r.outcome.map((o, i) => (i ? o : { ...o, metrics: { ...o.metrics, flood: undefined } })) }));
    const t = regretTable(partial, DEFAULT_WEIGHTS, "typical", String, String);
    expect(t.rows.flatMap((r) => r.cells.flatMap((c) => c.parts.map((p) => p.key)))).not.toContain("flood");
  });
});

describe("change detection", () => {
  it("finds known changes and ignores seasonal shift and cloud", () => {
    const { epochs, truth } = syntheticEpochs();
    const { mask, validShare } = detectChanges(epochs[2], epochs[3], DEMO_GRID, "s");
    const cells = (m: Uint8Array) => new Set([...m.keys()].filter((i) => m[i]).map(String));
    const score = compareSets(cells(mask), cells(truth(2, 3)));
    expect(score.precision).toBeGreaterThan(0.95);
    expect(score.recall).toBeGreaterThan(0.95);
    expect(validShare).toBeLessThan(1);
  });

  it("reports nothing between identical images", () => {
    const { epochs } = syntheticEpochs();
    expect(detectChanges(epochs[0], epochs[0], DEMO_GRID, "s").events).toEqual([]);
  });
});

describe("report and validation", () => {
  it("escapes names in the report and labels it as prediction", () => {
    const sites = [{ ...A, name: "<img src=x onerror=alert(1)>" }, B];
    const r = simulate(demo, preset("rain"), sites, { asOf: AS_OF });
    const html = reportHtml(demo, { ...preset("rain"), name: "<script>x</script>" }, sites, r, new EvidenceBook(demo, AS_OF));
    expect(html).not.toMatch(/<img src=x|<script>x/);
    expect(html).toMatch(/not observations/);
    expect(html).toMatch(/fictional/i);
  });

  it("accepts every preset and rejects malformed input", () => {
    expect(DEMO_SCENARIOS.every(isScenario)).toBe(true);
    expect(isScenario({ id: "a", name: "a", interventions: [{ type: "rainfall", mmPerHour: 9999, hours: 1 }] })).toBe(false);
    expect(isScenario({ id: "a", name: "a", interventions: [{ type: "meteor" }] })).toBe(false);
    expect(isSite({ id: "a", name: "a", at: [0, Number.NaN] })).toBe(false);
    expect(isSite(null)).toBe(false);
  });
});
