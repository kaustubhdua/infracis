"use client";

import { ATTRIBUTE_LABEL, type EvidenceStatus, type Grade } from "@/lib/spatial/evidence";
import { formatDate } from "@/lib/spatial/suggest";

export const GRADE: Record<Grade, { label: string; color: string }> = {
  strong: { label: "Strong", color: "var(--ix-good)" },
  usable: { label: "Usable", color: "var(--ix-accent)" },
  weak: { label: "Weak", color: "var(--ix-bad)" }
};

export function age(days: number): string {
  if (days < 45) return `${days} day${days === 1 ? "" : "s"} old`;
  return days < 700 ? `${Math.round(days / 30.4)} months old` : `${(days / 365.25).toFixed(1)} years old`;
}

export function Score({ value, grade }: { value: number; grade: Grade }) {
  return (
    <span className="sx-small sx-num" style={{ whiteSpace: "nowrap" }}>
      <span className="sx-meter" aria-hidden="true"><span style={{ width: `${value * 100}%`, background: GRADE[grade].color }} /></span> {Math.round(value * 100)} {GRADE[grade].label.toLowerCase()}
    </span>
  );
}

export const valueText = (e: EvidenceStatus) => (typeof e.claim.value === "boolean" ? (e.claim.value ? "Yes" : "No") : `${e.claim.value} ${e.claim.unit}`.trim());

export function EvidenceRow({ e, used, onOpen }: { e: EvidenceStatus; used?: number; onOpen: (id: string) => void }) {
  return (
    <button type="button" className="sx-ev" onClick={() => onOpen(e.claim.id)}>
      <span>{e.entity?.name ?? e.claim.entityId}: {ATTRIBUTE_LABEL[e.claim.attribute].toLowerCase()}{e.claim.attribute === "mapped_feature" ? "" : `, ${valueText(e)}`}</span>
      <Score value={e.confidence} grade={e.grade} />
      <span className="sx-small sx-muted" style={{ gridColumn: "1 / -1" }}>
        {e.source.name}, {formatDate(e.claim.observedAt)}
        {e.conflictsWith.length > 0 && ". Another source disagrees"}
        {e.supersededBy && ". Ground has changed since"}
        {used ? `. Used by ${used} conclusion${used > 1 ? "s" : ""}` : ""}
      </span>
    </button>
  );
}
