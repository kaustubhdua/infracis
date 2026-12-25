/** Coordinates are metres on a local plane: x east, y north. */
export type Pt = [number, number];

export type Geometry =
  | { type: "Point"; coordinates: Pt }
  | { type: "LineString"; coordinates: Pt[] }
  | { type: "Polygon"; coordinates: Pt[][] };

export type EntityKind =
  | "road" | "building" | "drain" | "utility" | "water" | "school"
  | "hospital" | "transit_stop" | "transit_route" | "industrial" | "green";

export type AttrValue = string | number | boolean | null | number[];

export interface Entity {
  id: string;
  kind: EntityKind;
  name: string;
  geom: Geometry;
  attrs: Record<string, AttrValue>;
  sourceId: string;
  /** Date the source last observed this feature (YYYY-MM-DD). */
  observedAt: string;
}

export type Relation =
  | "connects_to" | "gives_access_to" | "discharges_to" | "floods_onto"
  | "supplies" | "carries" | "serves" | "exposes" | "absorbs_runoff_for";

/** Direction is always cause → affected: a change to `from` can affect `to`. */
export interface Dependency {
  id: string;
  from: string;
  to: string;
  relation: Relation;
  method: "recorded" | "inferred";
  /** 0–1 strength of the link itself, before evidence age is considered. */
  confidence: number;
  distanceM: number | null;
  sourceId: string | null;
  rule: string;
}

export interface Source {
  id: string;
  name: string;
  url: string | null;
  license: string;
  /** 0–1 prior reliability of the source type. */
  reliability: number;
  fictional: boolean;
  note: string;
}

export type ClaimAttribute =
  | "mapped_feature" | "speed_kmh" | "capacity_m3s" | "runoff_coefficient" | "catchment_ha"
  | "pond_area_m2" | "service_running" | "supply_link" | "expansion_plan_m";

export interface Claim {
  id: string;
  entityId: string;
  attribute: ClaimAttribute;
  value: number | string | boolean;
  unit: string;
  sourceId: string;
  observedAt: string;
  /** Share (0–1) of the entity the observation actually covered. */
  coverage: number;
  note?: string;
  userAdded?: boolean;
}

export interface Site {
  id: string;
  name: string;
  at: Pt;
  description?: string;
}

export type ChangeKind =
  | "construction" | "vegetation_loss" | "vegetation_gain" | "water_change" | "new_road" | "new_buildings";

export interface ChangeEvent {
  id: string;
  kind: ChangeKind;
  from: string;
  to: string;
  areaHa: number | null;
  /** 0–1 detector confidence. */
  confidence: number;
  center: Pt;
  /** Changed cells as [x, y, width, height] rectangles in local metres. */
  cells: Array<[number, number, number, number]>;
  sourceId: string;
  detail: string;
}

export interface AreaBundle {
  id: string;
  label: string;
  fictional: boolean;
  origin: { lat: number; lon: number } | null;
  extent: [number, number, number, number];
  builtAt: string;
  entities: Entity[];
  dependencies: Dependency[];
  sources: Source[];
  claims: Claim[];
  sites: Site[];
  changes: ChangeEvent[];
  /** Data that is absent and which conclusions that blocks. */
  gaps: string[];
}

export type Intervention =
  | { type: "road_closure"; roadIds: string[] }
  | { type: "new_road"; from: Pt; to: Pt; speedKmh: number }
  | { type: "access_change"; roadIds: string[]; mode: "slow" | "one_way"; speedKmh: number }
  | { type: "industrial_expansion"; facilityId: string; metres: number }
  | { type: "drainage_failure"; drainIds: string[]; remaining: number }
  | { type: "rainfall"; mmPerHour: number; hours: number }
  | { type: "construction"; at: Pt; radiusM: number }
  | { type: "transit_disruption"; ids: string[] };

export type InterventionType = Intervention["type"];

export interface Scenario {
  id: string;
  name: string;
  interventions: Intervention[];
}

export type MetricKey = "hospital" | "school" | "transit" | "flood" | "power" | "industry";

export interface Spread {
  p10: number;
  p50: number;
  p90: number;
  /** Share of model runs where the target is cut off (or the condition holds). */
  share: number;
}

export interface SiteOutcome {
  siteId: string;
  metrics: Partial<Record<MetricKey, Spread>>;
  /** Road entity ids on the median route to hospital. */
  routeRoads: string[];
  routeLine: Pt[];
  targets: Partial<Record<MetricKey, string>>;
}

export interface ChainStep {
  entityId: string | null;
  label: string;
  relation: string;
  detail: string;
}

export interface Consequence {
  id: string;
  title: string;
  siteId: string | null;
  severity: "high" | "medium" | "low" | "benefit";
  metric: MetricKey | null;
  chain: ChainStep[];
  entityIds: string[];
  dependencyIds: string[];
  evidenceIds: string[];
  assumptionIds: string[];
  range: string;
  /** Share of runs in which this consequence appears. */
  share: number;
  /** 0–1 weakest-link evidence strength. Not a probability of the event. */
  strength: number;
  weakestEvidenceId: string | null;
  alternatives: string[];
}

export interface RoadState { closed: boolean; depthM: number; speedFactor: number }

export interface SimulationResult {
  scenarioId: string;
  baseline: SiteOutcome[];
  outcome: SiteOutcome[];
  consequences: Consequence[];
  roads: Record<string, RoadState>;
  floodedDrains: Record<string, Spread>;
  downUtilities: Record<string, number>;
  stoppedRoutes: Record<string, number>;
  addedRoads: Pt[][];
  notes: string[];
  draws: number;
  elapsedMs: number;
}
