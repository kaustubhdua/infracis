# Infracis

**Evidence-first location due diligence for property decisions.**

Infracis helps a home buyer or renter investigate a location before committing to a property. It brings together sourced location evidence, transparent analysis, and explicit unknowns in one decision report.

> **Product principle:** No unsupported risk claims. Every material finding must be traceable to a source, a timestamp, and a method—or be labeled as an inference or unknown.

## Demo video

[Watch the demo](https://manofdiamond.vercel.app/infracis-demo.webm)

## The initial product

The first release focuses on **one user: a home buyer/renter evaluating a specific location**.

A user searches for a place, reviews nearby amenities and available environmental and mapped-amenity context, compares it with a second location, and receives a report that separates:

- **Observed facts** — retrieved from a named source.
- **Calculated metrics** — derived using documented formulas.
- **Rule-based interpretations** — deterministic explanations assembled from retrieved evidence IDs.
- **AI interpretations** — optional Groq-generated narrative grounded only in the report payload; it does not replace source records or generate risk scores.
- **Unknowns** — unavailable, stale, incomplete, or unverified information.

The first release is not a property valuation engine, legal title verification service, safety guarantee, or investment recommendation.

## Why this matters

Property listings usually optimize discovery of properties. Infracis focuses on the location-specific questions a buyer needs to investigate before deciding: what is known, what could matter to my preferences, how current is the evidence, and what should I verify next?

Existing products already offer real-estate analytics and location/risk layers. Infracis must differentiate through **auditable evidence, uncertainty-aware comparison, and actionable due-diligence gaps**, not through unsupported AI claims.

## MVP scope

1. Search for a real location, choose a point on the map, or explicitly opt in to browser geolocation for a current-position investigation.
2. Collect evidence from a small, documented set of real data sources.
3. Display source, observation time, retrieval time, coverage, and limitations.
4. Calculate simple, deterministic proximity/amenity metrics.
5. Compare two locations using the same criteria.
6. Generate an evidence-linked report with findings, unknowns, and next checks.
7. Persist reports only after the core flow works reliably.

## Non-goals for the first release

- Nationwide completeness.
- Builder/site-development scoring.
- Unsupported crime or flood predictions.
- Fake live metrics, synthetic property records presented as real, or invented source coverage.
- AI-generated scores without visible formulas and evidence.
- Legal, financial, or engineering certification.

## Documentation

- [Product roadmap](docs/ROADMAP.md)
- [Research and competitive landscape](docs/RESEARCH.md)
- [Architecture](docs/ARCHITECTURE.md)
- [Data provenance and scoring policy](docs/DATA_POLICY.md)
- [Provider source registry and launch gates](docs/SOURCE_REGISTRY.md)
- [MVP acceptance and test plan](docs/TEST_PLAN.md)
- [Production release runbook](docs/PRODUCTION_RUNBOOK.md)
- [Implementation and verification status](docs/IMPLEMENTATION_STATUS.md)
- [Prioritized backlog](docs/BACKLOG.md)
- [Product validation protocol](docs/PRODUCT_VALIDATION.md)

## Proposed stack

- Frontend: Next.js + TypeScript + Tailwind CSS
- Map: lazily loaded Leaflet with CARTO Voyager basemap, OpenStreetMap fallback, and optional NASA GIBS Earth-observation imagery
- Backend/data: Supabase (Postgres, Auth, Storage, Row Level Security)
- Geospatial utilities: PostGIS where enabled, otherwise well-tested geospatial helpers
- AI: optional server-side Groq chat completion for cautious location and comparison interpretation; the deterministic report remains available without AI. Configure `GROQ_API_KEY` and optionally `GROQ_MODEL` as server-side environment variables only.
- Deployment: Vercel or another supported host after local build and environment configuration are verified

## Current implementation status

The repository includes an interactive location-analysis flow wired to real public services:
- OpenStreetMap Nominatim for explicit user-submitted location geocoding.
- Open-Meteo for weather-model and air-quality grid output at the resolved coordinate.
- OpenStreetMap via Overpass for mapped amenities, using a bounded best-effort public-instance fallback for low-volume evaluation; operators should configure a capacity- and terms-appropriate HTTPS provider for commercial/high-volume production.

The UI shows source URLs, retrieval time, source availability, and limitations. Users can explicitly request browser geolocation; the app reverse-geocodes that point through Nominatim when available while retaining the exact selected coordinates for analysis. Location permission is requested only after the user clicks the control. Provider failures remain unavailable rather than being replaced with synthetic values. The map is dynamically loaded and defaults to a CARTO Voyager basemap, falls back to OpenStreetMap if the selected basemap fails, and offers an optional NASA GIBS satellite-imagery layer. Repeated NASA tile failures automatically return the map to the Voyager basemap; GIBS imagery is visual Earth-observation context, not evidence of property-level hazards. Optional Groq interpretation is available only when `GROQ_API_KEY` is configured server-side. Private locality reviews are stored on the current device only. Users can save an overall 1–5 rating plus optional personal ratings for walkability, public transport, noise comfort, street lighting, and cleanliness. These are not public reviews or an aggregate community rating, and they do not alter sourced evidence or the preference-based fit score. A live pilot on Delhi NCR queries is recorded in the [production runbook](docs/PRODUCTION_RUNBOOK.md). The product remains **not production-ready** until provider reliability, shared Redis operations, dedicated cloud persistence, product validation, accessibility QA, and deployment verification pass their release gates.

The public Nominatim service is rate-limited and must not be used for autocomplete or high-volume traffic. Production API requests now require a configured shared Redis limiter; geocoding slot reservations and provider caches use the same dedicated Redis service. The implementation remains unverified until Redis-backed concurrent and multi-instance tests pass.

Weather values are model output, not on-site measurements. Mapped amenities are not guaranteed to be complete, open, accessible, or high-quality. This version does not make flood, crime, pollution, title, structural, or property-value claims.

## Latest repository verification — 29 October 2026

The map/comparison candidate [`4333135cb41e40da6bc04a3a2412b25c2b073b89`](https://github.com/kaustubhdua/infracis/commit/4333135cb41e40da6bc04a3a2412b25c2b073b89) passed [GitHub Actions CI](https://github.com/kaustubhdua/infracis/actions/runs/40816259585), including dependency installation and audits, unit tests, lint, TypeScript type-check, and production build. Follow-up commits add strict calendar-date validation for NASA GIBS tiles, align the Overpass timeout test with the actual six-second query budget, and bound provider/API function timeouts. Check [the latest GitHub Actions runs](https://github.com/kaustubhdua/infracis/actions) for validation of the newest `main` commit.

**This is not a production sign-off.** The measured provider pilot has unresolved real-data reliability issues, shared Redis must be configured and tested in the deployed environment, and deployed browser journeys/accessibility still require verification. Browser-saved reports and locality ratings are device-local; they are not cloud-synced or community aggregates. NASA GIBS does not require a NASA API key for the current imagery layer. CARTO Voyager does require the app's public `NEXT_PUBLIC_CARTO_API_KEY` as a tile URL parameter; restrict that dedicated basemap key by HTTP Referer and never use a master/private data API token. Groq interpretation requires a valid server-side `GROQ_API_KEY`. Never put secrets in `NEXT_PUBLIC_*` variables or commit them.

## Production release warning

This repository is a functional MVP, not yet verified as production-ready. Before public or commercial launch:

- Verify the branch-pinned Next.js 15.5.28 dependency and npm-generated lockfile using a green GitHub Actions run on the exact release candidate SHA; do not infer success from package metadata alone.
- Confirm the Open-Meteo service plan matches the intended use. Its free API tier is for non-commercial use; commercial use requires an appropriate plan or a compliant self-hosted alternative. Attribute data under CC BY 4.0.
- Configure a dedicated Upstash Redis REST store for the deployment. The API now fails closed in production if the shared limiter is absent or unreachable; Nominatim request-slot reservations and provider cache are shared through Redis. Prove aggregate limits under concurrent requests and across instances before launch.
- Confirm GitHub Actions is green for the exact release commit and verify the actual deployed domain. The 2026-10-28 [20-location live-provider pilot](https://github.com/kaustubhdua/infracis/actions/runs/40660404776) is complete and its measured failures are recorded in the runbook; do not claim the providers are production-reliable from that run.
- Saved reports are explicitly browser-local; cloud save is deferred. No dedicated Infracis Supabase project was found in the connected account, and the migration is not considered applied. Do not use unrelated projects.

References: [Next.js support policy](https://nextjs.org/support-policy), [Next.js security advisories](https://github.com/vercel/next.js/security/advisories), [Open-Meteo terms](https://open-meteo.com/en/terms), [Nominatim usage policy](https://operations.osmfoundation.org/policies/nominatim/).

## Run locally

**Requirements:** Node.js 22 LTS and npm.

```bash
git clone https://github.com/kaustubhdua/infracis.git
cd infracis
npm ci
cp .env.example .env.local
npm run dev
```

Open the local URL printed by Next.js (normally `http://localhost:3000`). On Windows, copy `.env.example` to `.env.local` using File Explorer or `Copy-Item .env.example .env.local` in PowerShell.

The app uses real public data providers during local development. Their availability, response quality, and rate limits can vary; failed sources should remain marked unavailable. Do not use the public Nominatim endpoint for autocomplete or high-volume traffic. Local development can use process-local fallback controls, but production analysis and comparison require a reachable shared Redis limiter. Production amenity retrieval also requires one or more operator-verified HTTPS endpoints via `OVERPASS_API_URL` or `OVERPASS_API_URLS` (up to three, tried sequentially); do not copy an unverified endpoint into production.

### Verify changes

```bash
npm run test
npm run lint
npm run typecheck
npm run build
```

On Windows, if Turbopack hits a junction-point permission error in `.next/node_modules/@electric-sql/pglite`, run `npx next build --webpack`.

### Spatial Consequence Engine

Infracis also includes the Spatial Consequence Engine (`lib/spatial/`, `components/spatial/`, `app/api/spatial/`):
- **Spatial Dependency Graph** (`lib/spatial/db.ts`, `lib/spatial/district.ts`, `lib/spatial/osm.ts`): models roads, buildings, drains, utilities, water networks, schools, hospitals, transit stops/routes, industrial facilities, and green features using PostGIS (`@electric-sql/pglite-postgis` with `GIST` spatial indexing) and builds the fictional demonstration district (`Alder Court` vs `Quarry Rise`, 551 entities, 742 links) or imports real places from OpenStreetMap.
- **What-If Consequence Simulator** (`lib/spatial/simulate.ts`, `lib/spatial/network.ts`, `lib/spatial/runner.ts`): runs road closures, new roads, access speed changes, rainfall/drainage overload, industrial expansion, construction, and transit disruptions in a Web Worker (`lib/spatial/worker.ts`) with explainable causal chains, model assumptions, uncertainty intervals (p10–p90), and alternative explanations.
- **Neighbourhood Change Memory** (`lib/spatial/change.ts`, `lib/spatial/sentinel.ts`, `lib/spatial/map-history.ts`): detects construction, vegetation loss/gain, water changes, new roads, and new buildings from Sentinel-2 L2A imagery and historical OSM snapshots.
- **Evidence Decay & Decision Regret** (`lib/spatial/evidence.ts`, `lib/spatial/regret.ts`): tracks source reliability, observation date, geographic coverage, and confidence decay over time, and compares candidate locations across multiple future scenarios.
- **Evaluation & Build Scripts**:
  - `npm run spatial:build` — rebuilds the demonstration graph (`lib/spatial/generated/demo.json`) through PostGIS.
  - `npm run spatial:evaluate` — runs graph recovery, OSRM routing comparison, change-detection precision/calibration, and historical Sentinel-2 event checks (`lib/spatial/generated/evaluation.json`).

The separate FastAPI service has its own instructions in [backend/README.md](backend/README.md); it is not used by the current frontend.

## Runtime configuration and release readiness

See [Vercel runtime configuration](docs/VERCEL_SETUP.md) for the exact server-side environment variables, NASA GIBS map-layer behavior, Groq narrative configuration, and provider readiness checks. The release checklist and known limitations are in [the production runbook](docs/PRODUCTION_RUNBOOK.md).

## Development principles

- Real data or clearly labeled demo fixtures only.
- Cite sources inline for consequential findings.
- Fail visibly when a provider is unavailable; do not silently substitute fabricated data.
- Keep secrets server-side and out of committed files.
- Test failure paths and data freshness as first-class behavior.
- Use accessible UI patterns and mobile-first responsive layouts.


## Standalone backend source (prepared, not deployed)

A separate FastAPI backend now lives in `backend/` for the later hosting step. The existing Next.js route handlers remain the active API; this standalone service is **not yet connected to the frontend and has not been deployed**.

- [Backend README and local run instructions](backend/README.md)
- [FastAPI service](backend/app/main.py)
- [Backend configuration example](backend/.env.example)
- [Backend tests](backend/tests/test_api.py)
- [Backend CI workflow](.github/workflows/backend-ci.yml)

The backend integrates real Nominatim, Open-Meteo, and Overpass endpoints. It validates inputs, requires server-to-server authentication when configured, uses Redis for shared request limiting and Nominatim request pacing, and reports provider failures explicitly rather than generating substitute data. It does not yet implement Supabase report persistence or user authentication. Do not expose backend secrets in browser variables. See the backend README for the local setup and verification commands.
