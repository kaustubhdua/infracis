"use client";

import { useCallback, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { LocationReport, EvidenceClassification } from "@/lib/types";
const LocationMap = dynamic(() => import("@/components/location-map"), {
  ssr: false,
  loading: () => <div className="grid h-[360px] place-items-center rounded-3xl border border-[#d7e1d5] bg-[#edf3e8] text-sm text-[#53675a] sm:h-[440px]">Loading interactive map…</div>
});
import { saveReportToStorage, exportReportJson } from "@/lib/browser-saved-reports";
const SavedReportsModal = dynamic(() => import("@/components/saved-reports-modal"), { ssr: false });
import Nav, { type AppTab } from "@/components/nav";
import type { PlaceRequest } from "@/components/spatial/workspace";

const Workspace = dynamic(() => import("@/components/spatial/workspace"), {
  ssr: false,
  loading: () => <p role="status" className="p-6 text-sm">Loading the simulator…</p>
});
const PILOTS = ["Sector 62, Noida", "New Delhi", "Koramangala, Bengaluru", "Bandra West, Mumbai"];
const REPORT_TABS = [["summary", "Summary"], ["map", "Map and reviews"], ["findings", "Findings"], ["checks", "Site checklist"], ["evidence", "Evidence"]] as const;
const sectionFallback = () => <div className="animate-pulse rounded-2xl border border-[#dce5d8] bg-white/80 p-5 text-sm text-[#718275]">Loading section…</div>;
const EvidenceCard = dynamic(() => import("@/components/evidence-card"), { loading: sectionFallback });
const ChecklistSection = dynamic(() => import("@/components/checklist-section"), { loading: sectionFallback });
const CompareView = dynamic(() => import("@/components/compare-view"), { loading: sectionFallback });
const MethodologyView = dynamic(() => import("@/components/methodology-view"), { loading: sectionFallback });
const DecisionBrief = dynamic(() => import("@/components/decision-brief"), { loading: sectionFallback });
const AiInsight = dynamic(() => import("@/components/ai-insight"), { loading: sectionFallback });
const LocalityReview = dynamic(() => import("@/components/locality-review"), { loading: sectionFallback });
const PersonalizedLocalityAnalysis = dynamic(() => import("@/components/personalized-locality-analysis"), { loading: sectionFallback });
import {
  MapPin,
  LoaderCircle,
  ExternalLink,
  ShieldCheck,
  Waypoints,
  Bookmark,
  Download,
  AlertTriangle,
  Layers,
  Wind,
  Bus,
  HeartPulse,
  LocateFixed
} from "lucide-react";

export default function AnalyzeClient() {
  const [activeTab, setActiveTab] = useState<AppTab>("spatial");
  const [section, setSection] = useState<(typeof REPORT_TABS)[number][0]>("summary");
  const [place, setPlace] = useState<PlaceRequest | null>(null);
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [report, setReport] = useState<LocationReport | null>(null);
  const [savedSuccess, setSavedSuccess] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [savedModalOpen, setSavedModalOpen] = useState(false);
  const [geoLoading, setGeoLoading] = useState(false);
  const [geoError, setGeoError] = useState("");
  const [evidenceFilter, setEvidenceFilter] = useState<EvidenceClassification | "all">("all");
  const analysisRequestId = useRef(0);

  const runAnalysis = useCallback(async (searchQuery: string, lat?: number, lon?: number, reverseGeocode = false) => {
    const requestId = ++analysisRequestId.current;
    setLoading(true);
    setError("");
    // Hide the previous result while a new investigation is pending. If the
    // request fails, an older location report must not look like the new result.
    setReport(null);
    setSavedSuccess(false);

    try {
      const res = await fetch("/api/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          query: searchQuery,
          lat,
          lon,
          reverseGeocode
        })
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Could not analyze this location.");
      }

      // Quick successive searches can finish out of order. Only the newest
      // request may update the visible report or loading/error state.
      if (requestId !== analysisRequestId.current) return;
      setReport(data as LocationReport);
      setSection("summary");
      if (searchQuery) setQuery(searchQuery);
    } catch (err) {
      if (requestId !== analysisRequestId.current) return;
      setError(err instanceof Error ? err.message : "Failed to analyze location.");
    } finally {
      if (requestId === analysisRequestId.current) setLoading(false);
    }
  }, []);

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!query.trim()) return;
    runAnalysis(query.trim());
  };

  const handleUseMyLocation = () => {
    setGeoError("");
    if (!navigator.geolocation) {
      setGeoError("This browser does not support location access. Enter your locality or address instead.");
      return;
    }
    setGeoLoading(true);
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        const lat = coords.latitude;
        const lon = coords.longitude;
        const coordinateLabel = `Coordinates ${lat.toFixed(5)}, ${lon.toFixed(5)}`;
        setQuery(coordinateLabel);
        setGeoLoading(false);
        runAnalysis(coordinateLabel, lat, lon, true);
      },
      (error) => {
        setGeoLoading(false);
        setGeoError(error.code === error.PERMISSION_DENIED
          ? "Location permission was denied. You can still search for a locality manually."
          : "Your location could not be determined. Check device location settings and try again.");
      },
      { enableHighAccuracy: false, timeout: 12000, maximumAge: 60000 }
    );
  };

  const handleMapCoordinatePick = useCallback((lat: number, lon: number) => {
    runAnalysis(`Coordinates ${lat.toFixed(5)}, ${lon.toFixed(5)}`, lat, lon);
  }, [runAnalysis]);

  const handleSave = () => {
    if (!report) return;
    setSaveError("");
    const saved = saveReportToStorage(report);
    setSavedSuccess(saved);
    if (!saved) setSaveError("Could not save in this browser. Check browser storage settings or export the report as JSON.");
    if (saved) setTimeout(() => setSavedSuccess(false), 3000);
  };

  return (
    <div className="min-h-screen bg-[#f5f6ef] text-[#20352a]">
      <Nav
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        onOpenSaved={() => setSavedModalOpen(true)}
      />

      {activeTab === "spatial" && <main><h1 className="sr-only">Simulate spatial consequences</h1><Workspace place={place} /></main>}
      {activeTab !== "spatial" && <main className="mx-auto max-w-6xl px-4 py-4 sm:px-6">
        {activeTab === "compare" && <CompareView />}

        {activeTab === "methodology" && <MethodologyView />}

        {activeTab === "analyze" && (
          <div className="space-y-4">
            {/* Search Input Banner */}
            <section className="rounded-xl border border-[#d6e1d2] bg-white p-4">
              <h1 className="text-lg font-bold text-[#153a2b]">Investigate a location before you commit</h1>
              <p className="mt-1 max-w-3xl text-sm text-[#53675a]">Finds what OpenStreetMap and Open-Meteo record near an address, and lists what still needs checking on the ground.</p>

              <form onSubmit={handleFormSubmit} className="mt-3">
                <div className="flex flex-col gap-2 sm:flex-row">
                  <div className="flex min-w-0 flex-1 items-center gap-2.5 rounded-lg border border-[#dce3da] bg-[#fbfcf9] px-3 focus-within:border-[#104c38] focus-within:ring-2 focus-within:ring-[#104c38]/10 transition">
                    <MapPin size={18} className="shrink-0 text-[#104c38]" />
                    <input
                      id="location-input"
                      aria-label="Address or locality to investigate"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      minLength={3}
                      maxLength={180}
                      required
                      placeholder="e.g. Sector 62, Noida, Uttar Pradesh"
                      className="min-w-0 flex-1 bg-transparent py-2 text-sm outline-none placeholder:text-[#91a094]"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={loading}
                    className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#104c38] px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-[#0c3829] disabled:opacity-60 disabled:cursor-not-allowed"
                  >
                    {loading ? (
                      <>
                        <LoaderCircle size={16} className="animate-spin" /> Checking sources…
                      </>
                    ) : (
                      <>
                        Investigate
                      </>
                    )}
                  </button>
                </div>

                <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-[#6e7f72]">
                  <button
                    type="button"
                    onClick={handleUseMyLocation}
                    disabled={geoLoading || loading}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#cdddc8] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#174b38] transition hover:bg-[#f0f5ed] disabled:cursor-wait disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#e8a23a]"
                  >
                    {geoLoading ? <LoaderCircle size={14} className="animate-spin" /> : <LocateFixed size={14} />}
                    {geoLoading ? "Finding your location…" : "Use my current location"}
                  </button>
                  <span>Try:</span>
                  {PILOTS.map((p) => (
                    <button key={p} type="button" disabled={loading} onClick={() => { setQuery(p); runAnalysis(p); }} className="rounded-md bg-[#eef3eb] px-2 py-1 text-xs font-medium text-[#104c38] hover:bg-[#e2ede0] disabled:opacity-60">{p}</button>
                  ))}
                </div>
              </form>
              {geoError && <p role="status" className="mt-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">{geoError}</p>}
            </section>

            {error && (
              <div
                role="alert"
                className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm font-medium text-rose-800"
              >
                {error}
              </div>
            )}

            {/* Analysis Report View */}
            {report && (
              <div className="space-y-4">
                {/* Header Action Bar */}
                <div className="rounded-xl border border-[color:var(--ix-line)] bg-[color:var(--ix-surface)] p-4">
                  <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-start">
                    <div className="min-w-0">
                      <h2 className="text-base font-bold text-[color:var(--ix-ink)]">{report.location.label}</h2>
                      <p className="mt-1 text-xs text-[color:var(--ix-muted)]">
                        {report.location.latitude.toFixed(5)}, {report.location.longitude.toFixed(5)}. Retrieved {new Date(report.generatedAt).toLocaleString()}. Source coverage {report.scores.completenessScore}%, which describes the evidence returned, not the quality of the property.
                      </p>
                      <p className="mt-1 text-xs text-[color:var(--ix-ink-2)]">Check that the pin is the place you meant. Address search can land on a nearby place or boundary.</p>
                    </div>
                    <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                      <button type="button" onClick={() => { setPlace({ lat: report.location.latitude, lon: report.location.longitude, label: report.location.label, key: Date.now() }); setActiveTab("spatial"); }} className="inline-flex items-center gap-1.5 rounded-lg bg-[color:var(--ix-brand)] px-3 py-1.5 text-xs font-semibold text-[color:var(--ix-surface)]"><Waypoints size={14} /> Simulate this place</button>
                      <button type="button" onClick={handleSave} className="inline-flex items-center gap-1.5 rounded-lg border border-[color:var(--ix-line)] bg-[color:var(--ix-surface)] px-3 py-1.5 text-xs font-semibold text-[color:var(--ix-ink)] hover:border-[color:var(--ix-brand)]"><Bookmark size={14} /> {savedSuccess ? "Saved" : "Save"}</button>
                      <button type="button" onClick={() => exportReportJson(report)} className="inline-flex items-center gap-1.5 rounded-lg border border-[color:var(--ix-line)] bg-[color:var(--ix-surface)] px-3 py-1.5 text-xs font-semibold text-[color:var(--ix-ink)] hover:border-[color:var(--ix-brand)]"><Download size={14} /> Export JSON</button>
                      <a href={report.location.mapUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 rounded-lg border border-[color:var(--ix-line)] bg-[color:var(--ix-surface)] px-3 py-1.5 text-xs font-semibold text-[color:var(--ix-ink)] hover:border-[color:var(--ix-brand)]">Open OSM <ExternalLink size={13} /></a>
                    </div>
                  </div>
                  <p className="mt-2 text-xs text-[color:var(--ix-muted)]">Saved reports stay in this browser on this device.</p>
                  {saveError && <p role="alert" className="mt-2 text-xs text-[color:var(--ix-bad)]">{saveError}</p>}
                  <div className="-mb-4 mt-2 flex gap-1 overflow-x-auto border-t border-[color:var(--ix-line)]" role="group" aria-label="Report sections">
                    {REPORT_TABS.map(([id, label]) => (
                      <button key={id} type="button" aria-pressed={section === id} onClick={() => setSection(id)} className={`shrink-0 border-b-2 px-3 py-2 text-xs font-semibold ${section === id ? "border-[color:var(--ix-brand)] text-[color:var(--ix-brand)]" : "border-transparent text-[color:var(--ix-muted)] hover:text-[color:var(--ix-ink)]"}`}>{label}</button>
                    ))}
                  </div>
                </div>

                {/* Action-first decision summary, derived only from retrieved report data */}
                {section === "summary" && <>
                {/* Score & Dimension Cards */}
                <section className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                  <div className="rounded-xl border border-[#dce3da] bg-white p-3">
                    <div className="flex items-center justify-between text-[#5f7064]">
                      <span className="text-xs font-semibold">Transit Walking Distance</span>
                      <Bus size={16} className="text-[#2563eb]" />
                    </div>
                    <div className="mt-1.5 flex items-baseline gap-2">
                      <span className="text-lg font-bold text-[#143023]">
                        {!report.amenities
                          ? "Unavailable"
                          : report.amenities.resultLimitReached
                            ? "Sample capped"
                            : report.amenities.nearest.transit
                              ? `~${report.amenities.nearest.transit.distanceMeters}m`
                              : "Unmapped"}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-[#6e7e72]">
                      {!report.amenities
                        ? "Nearby amenity data could not be retrieved; transit distance is unknown."
                        : report.amenities.resultLimitReached
                          ? "The provider response was capped; nearest transit cannot be verified from this sample."
                          : report.amenities.nearest.transit
                            ? report.amenities.nearest.transit.name
                            : "No mapped transit stop returned within 1.2 km. Map coverage may be incomplete."}
                    </p>
                  </div>

                  <div className="rounded-xl border border-[#dce3da] bg-white p-3">
                    <div className="flex items-center justify-between text-[#5f7064]">
                      <span className="text-xs font-semibold">Nearest Healthcare</span>
                      <HeartPulse size={16} className="text-[#dc2626]" />
                    </div>
                    <div className="mt-1.5 flex items-baseline gap-2">
                      <span className="text-lg font-bold text-[#143023]">
                        {!report.amenities
                          ? "Unavailable"
                          : report.amenities.resultLimitReached
                            ? "Sample capped"
                            : report.amenities.nearest.healthcare
                              ? `~${report.amenities.nearest.healthcare.distanceMeters}m`
                              : "Unmapped"}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-[#6e7e72]">
                      {!report.amenities
                        ? "Nearby amenity data could not be retrieved; healthcare distance is unknown."
                        : report.amenities.resultLimitReached
                          ? "The provider response was capped; nearest healthcare cannot be verified from this sample."
                          : report.amenities.nearest.healthcare
                            ? report.amenities.nearest.healthcare.name
                            : "No mapped clinic or hospital returned within 1.2 km. Map coverage may be incomplete."}
                    </p>
                  </div>

                  <div className="rounded-xl border border-[#dce3da] bg-white p-3">
                    <div className="flex items-center justify-between text-[#5f7064]">
                      <span className="text-xs font-semibold">European Air Quality (AQI)</span>
                      <Wind size={16} className="text-[#104c38]" />
                    </div>
                    <div className="mt-1.5 flex items-baseline gap-2">
                      <span className="text-lg font-bold text-[#143023]">
                        {report.airQuality?.europeanAqi ?? "—"}
                      </span>
                      {report.airQuality && (
                        <span className="text-xs font-semibold text-[#104c38]">
                          {report.airQuality.aqiLabel}
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-xs text-[#6e7e72]">
                      PM2.5: {report.airQuality?.pm25 ?? "N/A"} µg/m³
                    </p>
                  </div>

                  <div className="rounded-xl border border-[#dce3da] bg-white p-3">
                    <div className="flex items-center justify-between text-[#5f7064]">
                      <span className="text-xs font-semibold">Ground Elevation (DEM)</span>
                      <Layers size={16} className="text-[#7c3aed]" />
                    </div>
                    <div className="mt-1.5 flex items-baseline gap-2">
                      <span className="text-lg font-bold text-[#143023]">
                        {report.weather?.elevationMeters != null
                          ? `${report.weather.elevationMeters}m`
                          : "—"}
                      </span>
                      <span className="text-xs text-[#6e7e72]">above sea level</span>
                    </div>
                    <p className="mt-1 text-xs text-[#6e7e72]">
                      Temp: {report.weather?.temperature ?? "—"}°C · {report.weather?.weatherDescription ?? "Weather unavailable"}
                    </p>
                  </div>
                </section>
                <DecisionBrief report={report} onCompare={() => setActiveTab("compare")} />
                <AiInsight kind="location" data={report} />

                </>}

                {section === "map" && <>
                {/* Interactive Map */}
                <section>
                  <LocationMap
                    location={report.location}
                    amenities={report.amenities?.items || []}
                    onPickCoordinates={handleMapCoordinatePick}
                  />
                </section>
                <LocalityReview key={report.location.label} locationLabel={report.location.label} />
                <PersonalizedLocalityAnalysis report={report} />
                </>}

                {section === "findings" && <>
                {/* Grounded Findings Section */}
                <section className="rounded-xl border border-[#dce3da] bg-white p-4">
                  <div className="flex items-center gap-2">
                    <ShieldCheck className="text-[#104c38]" size={20} />
                    <h3 className="text-lg font-semibold tracking-tight text-[#143023]">
                      Findings
                    </h3>
                  </div>
                  <p className="mt-1 text-xs text-[#647468]">
                    Each finding references the evidence records used to derive it. Open the cited sources and review limitations before relying on a claim.
                  </p>

                  <div className="mt-5 space-y-3">
                    {report.findings.map((fnd) => (
                      <div
                        key={fnd.id}
                        className="rounded-2xl border border-[#e5ebe3] bg-[#fbfcf9] p-4 transition hover:border-[#104c38]/30"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <h4 className="text-sm font-semibold text-[#143023]">{fnd.headline}</h4>
                          <div className="flex items-center gap-1.5">
                            {fnd.riskLevel === "caution" ? (
                              <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-amber-800">
                                Attention Needed
                              </span>
                            ) : fnd.riskLevel === "favorable" ? (
                              <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-emerald-800">
                                Favorable Fact
                              </span>
                            ) : (
                              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-slate-700">
                                Neutral
                              </span>
                            )}
                          </div>
                        </div>
                        <p className="mt-2 text-xs leading-relaxed text-[#506155]">
                          {fnd.explanation}
                        </p>
                        <div className="mt-2.5 flex flex-wrap items-center gap-1 text-[10px] text-[#718275]">
                          <span className="font-semibold text-[#104c38]">Supporting Evidence:</span>
                          {fnd.supportingEvidenceIds.map((id) => (
                            <span
                              key={id}
                              className="rounded bg-white px-1.5 py-0.5 font-mono border border-[#e2e8e0]"
                            >
                              {id}
                            </span>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </section>

                {/* Explicit Unknowns Section */}
                <section className="rounded-xl border border-amber-200 bg-amber-50/60 p-4">
                  <div className="flex items-center gap-2">
                    <AlertTriangle className="text-amber-800" size={20} />
                    <h3 className="text-lg font-semibold tracking-tight text-amber-950">
                      What is not known
                    </h3>
                  </div>
                  <p className="mt-1 text-xs text-amber-900">
                    Infracis does not manufacture answers where open evidence is missing. These critical property aspects must be confirmed through on-ground verification:
                  </p>
                  <ul className="mt-4 list-disc space-y-1.5 pl-5 text-xs leading-relaxed text-amber-950">
                    {report.unknowns.map((gap, i) => (
                      <li key={i}>{gap}</li>
                    ))}
                  </ul>
                </section>

                </>}

                {/* Due Diligence On-Ground Checklist */}
                {section === "checks" && <section>
                  <ChecklistSection
                    checklist={report.checklist}
                    locationLabel={report.location.label}
                  />
                </section>}

                {section === "evidence" && <>
                {/* Evidence Registry & Cards */}
                <section className="rounded-xl border border-[#dce3da] bg-white p-4">
                  <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
                    <div>
                      <h3 className="text-lg font-semibold tracking-tight text-[#143023]">
                        Evidence records
                      </h3>
                      <p className="mt-0.5 text-xs text-[#66776b]">
                        Full provenance of every observation and calculation.
                      </p>
                    </div>

                    {/* Filter buttons */}
                    <div className="flex flex-wrap gap-1.5">
                      {(["all", "observed", "provider_model", "calculated", "rule_based_interpretation", "unknown"] as const).map(
                        (f) => (
                          <button
                            key={f}
                            type="button"
                            onClick={() => setEvidenceFilter(f)}
                            className={`rounded-full px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wider transition ${
                              evidenceFilter === f
                                ? "bg-[#104c38] text-white"
                                : "bg-[#f1f5ee] text-[#55665a] hover:bg-[#e2ebe0]"
                            }`}
                          >
                            {f.replaceAll("_", " ")}
                          </button>
                        )
                      )}
                    </div>
                  </div>

                  <div className="mt-5 grid gap-3 sm:grid-cols-2">
                    {report.evidence
                      .filter((e) =>
                        evidenceFilter === "all" ? true : e.classification === evidenceFilter
                      )
                      .map((ev) => (
                        <EvidenceCard key={ev.id} evidence={ev} />
                      ))}
                  </div>
                </section>

                {/* Source Disclaimers & Limits */}
                <section className="rounded-xl border border-[#dce3da] bg-[#fbfcf9] p-4 text-xs text-[#6b7b70]">
                  <h4 className="font-semibold text-[#143023]">Limitations</h4>
                  <ul className="mt-2 list-disc space-y-1 pl-5 leading-relaxed">
                    {report.limitations.map((lim, i) => (
                      <li key={i}>{lim}</li>
                    ))}
                  </ul>
                </section>
                </>}
              </div>
            )}
          </div>
        )}
      </main>}

      {savedModalOpen && <SavedReportsModal
        isOpen={savedModalOpen}
        onClose={() => setSavedModalOpen(false)}
        onSelectReport={(selectedReport) => {
          setReport(selectedReport);
          setActiveTab("analyze");
        }}
      />}
    </div>
  );
}
