import { dist, lowPoint, centerOf } from "./geometry";
import type { AreaBundle, ChangeEvent, Claim, ClaimAttribute, Entity, Source } from "./types";

/**
 * Evidence decay engine.
 *
 *   confidence = reliability × coverage × 0.5^(age / half-life) × (0.5 if the ground has since changed)
 *
 * Half-lives are planning judgements about how fast each kind of fact goes out of
 * date. They are listed in the interface and are not measured constants.
 */
export const HALF_LIFE_DAYS: Record<ClaimAttribute, number> = {
  mapped_feature: 1825,
  speed_kmh: 1460,
  capacity_m3s: 1460,
  runoff_coefficient: 1095,
  catchment_ha: 3650,
  pond_area_m2: 3650,
  service_running: 270,
  supply_link: 1825,
  expansion_plan_m: 365
};

export const ATTRIBUTE_LABEL: Record<ClaimAttribute, string> = {
  mapped_feature: "Location and shape",
  speed_kmh: "Typical speed",
  capacity_m3s: "Drain capacity",
  runoff_coefficient: "Share of rain that runs off",
  catchment_ha: "Area drained",
  pond_area_m2: "Ponding area at low point",
  service_running: "Service running",
  supply_link: "Power supply link",
  expansion_plan_m: "Planned expansion"
};

const CHANGE_SENSITIVE: ClaimAttribute[] = ["runoff_coefficient", "mapped_feature"];
export const REFRESH_BELOW = 0.35;
const DAY = 86_400_000;

export type Grade = "strong" | "usable" | "weak";

export interface EvidenceStatus {
  claim: Claim;
  entity: Entity | null;
  source: Source;
  ageDays: number;
  decay: number;
  confidence: number;
  grade: Grade;
  /** Date after which confidence falls below the refresh threshold; null if already below. */
  refreshBy: string | null;
  supersededBy: ChangeEvent | null;
  conflictsWith: string[];
}

export function decayFactor(ageDays: number, halfLife: number): number {
  return Math.pow(0.5, Math.max(0, ageDays) / halfLife);
}

export const gradeOf = (c: number): Grade => (c >= 0.6 ? "strong" : c >= REFRESH_BELOW ? "usable" : "weak");

/** The claim that an entity exists where it is mapped, derived from its source record. */
export function existenceClaim(entity: Entity): Claim {
  return {
    id: `${entity.id}:mapped`,
    entityId: entity.id,
    attribute: "mapped_feature",
    value: true,
    unit: "",
    sourceId: entity.sourceId,
    observedAt: entity.observedAt,
    coverage: 1
  };
}

function changedSince(claim: Claim, entity: Entity | undefined, changes: ChangeEvent[]): ChangeEvent | null {
  if (!entity || !CHANGE_SENSITIVE.includes(claim.attribute)) return null;
  const drain = entity.kind === "drain";
  const c = entity.attrs.catchmentCenter;
  const at = drain ? (Array.isArray(c) ? ([c[0], c[1]] as [number, number]) : lowPoint(entity)) : centerOf(entity.geom);
  // A drain's runoff depends on its whole catchment; a mapped green space on its own footprint.
  if (!drain && entity.kind !== "green") return null;
  if (drain && claim.attribute !== "runoff_coefficient") return null;
  const reach = Number(entity.attrs.catchmentRadius ?? (drain ? 0 : 150));
  return changes.find((e) =>
    (e.kind === "construction" || e.kind === "vegetation_loss") &&
    e.to > claim.observedAt && e.from >= claim.observedAt && dist(e.center, at) <= reach
  ) ?? null;
}

export class EvidenceBook {
  readonly byId = new Map<string, EvidenceStatus>();
  private readonly byKey = new Map<string, EvidenceStatus[]>();

  constructor(readonly bundle: AreaBundle, readonly asOf: string) {
    const sources = new Map(bundle.sources.map((s) => [s.id, s]));
    const entities = new Map(bundle.entities.map((e) => [e.id, e]));
    const now = Date.parse(asOf);
    // Buildings are too numerous to list one by one; they stay addressable through `existence`.
    const claims = [...bundle.claims, ...bundle.entities.filter((e) => e.kind !== "building").map(existenceClaim)];
    for (const claim of claims) {
      const source = sources.get(claim.sourceId);
      // An observation from the future of the "as of" date does not exist yet.
      if (!source || Date.parse(claim.observedAt) > now) continue;
      const entity = entities.get(claim.entityId);
      const halfLife = HALF_LIFE_DAYS[claim.attribute];
      const ageDays = Math.floor((now - Date.parse(claim.observedAt)) / DAY);
      const decay = decayFactor(ageDays, halfLife);
      const supersededBy = changedSince(claim, entity, bundle.changes.filter((c) => c.to <= asOf));
      const start = source.reliability * claim.coverage * (supersededBy ? 0.5 : 1);
      const confidence = start * decay;
      const daysToRefresh = start > REFRESH_BELOW ? halfLife * Math.log2(start / REFRESH_BELOW) : -1;
      const status: EvidenceStatus = {
        claim, entity: entity ?? null, source, ageDays, decay, confidence,
        grade: gradeOf(confidence),
        refreshBy: confidence >= REFRESH_BELOW
          ? new Date(Date.parse(claim.observedAt) + daysToRefresh * DAY).toISOString().slice(0, 10) : null,
        supersededBy,
        conflictsWith: []
      };
      this.byId.set(claim.id, status);
      const key = `${claim.entityId}|${claim.attribute}`;
      this.byKey.set(key, [...(this.byKey.get(key) ?? []), status]);
    }
    for (const group of this.byKey.values()) {
      group.sort((a, b) => b.confidence - a.confidence);
      for (const a of group) for (const b of group) {
        if (a === b) continue;
        const x = Number(a.claim.value);
        const y = Number(b.claim.value);
        if (Math.abs(x - y) > 0.15 * Math.max(Math.abs(x), Math.abs(y))) a.conflictsWith.push(b.claim.id);
      }
    }
  }

  /** All observations of one attribute, strongest first. */
  claims(entityId: string, attribute: ClaimAttribute): EvidenceStatus[] {
    return this.byKey.get(`${entityId}|${attribute}`) ?? [];
  }

  value(entityId: string, attribute: ClaimAttribute): number | null {
    const top = this.claims(entityId, attribute)[0];
    return top ? Number(top.claim.value) : null;
  }

  all(): EvidenceStatus[] {
    return [...this.byId.values()];
  }

  /** Weak evidence ranked by how many current conclusions lean on it. */
  refreshRequests(usedBy: Map<string, number>): Array<EvidenceStatus & { used: number }> {
    return this.all()
      .filter((s) => s.grade === "weak" || s.supersededBy || s.conflictsWith.length > 0)
      .map((s) => ({ ...s, used: usedBy.get(s.claim.id) ?? 0 }))
      .sort((a, b) => b.used - a.used || a.confidence - b.confidence);
  }
}
