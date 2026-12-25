export interface Assumption { id: string; title: string; text: string; basis: string; url: string | null }

export const ASSUMPTIONS: Assumption[] = [
  { id: "speed-depth", title: "Water slows traffic",
    text: "Safe speed falls with water depth w in mm as v = 0.0009w² − 0.5529w + 86.9448 km/h. A road is impassable at 300 mm.",
    basis: "Pregnolato et al. 2017, Transportation Research Part D 55. Coefficients reproduce the paper's Fig. 2.",
    url: "https://research-information.bris.ac.uk/ws/files/191868409/Full_text_PDF_final_published_version_.pdf" },
  { id: "rational", title: "Runoff by the rational method",
    text: "Peak flow Q = C·i·A / 360 (m³/s, mm/h, ha). Each drain passes on up to its capacity and the excess ponds at its low point. Water backing up from the river is not modelled.",
    basis: "Standard small-catchment drainage practice. Unsuitable for large or tidal catchments.", url: null },
  { id: "pond", title: "Ponds are flat",
    text: "Depth is excess volume divided by ponding area, capped at 1.2 m, and is the same across the pond.",
    basis: "Modelling simplification. A 2D flood model would replace it.", url: null },
  { id: "substation", title: "Substations trip in floodwater",
    text: "A substation is lost when water at it exceeds a threshold drawn between 0.3 and 0.6 m.",
    basis: "Engineering judgement. Actual plinth heights are not in the data.", url: null },
  { id: "free-flow", title: "No extra congestion",
    text: "Travel times use typical speeds. Detours are likely to be slower than shown because diverted traffic is not modelled.",
    basis: "Traffic volumes are not available.", url: null },
  { id: "frontage", title: "Closed roads keep frontage access",
    text: "A closed or flooded road blocks through traffic. Addresses on it can still leave towards either end.",
    basis: "Typical works closure. Optimistic if the blockage is at the entrance.", url: null },
  { id: "bus", title: "Routes stop when a road on them is blocked",
    text: "A bus route is suspended if any road it uses is closed or under 300 mm of water. Diversions are not assumed.",
    basis: "Conservative simplification.", url: null },
  { id: "screening", title: "Industrial screening distance",
    text: "Homes, schools and hospitals inside the screening distance (500 m unless recorded) are flagged for review. It is not a finding of harm.",
    basis: "Screening value chosen for this product. Local planning rules differ.", url: null },
  { id: "works", title: "Construction slows nearby roads",
    text: "Roads inside the works radius run at 40–70% of their usual speed.",
    basis: "Engineering judgement.", url: null },
  { id: "new-ground", title: "Detected building work raises runoff",
    text: "Ground detected as newly built or cleared after a drainage survey is given a runoff coefficient of 0.9.",
    basis: "Upper range used for paved surfaces in rational-method tables.", url: null },
  { id: "spread", title: "Weak evidence widens the range",
    text: "Each run draws capacity, runoff and speed from a spread that grows as evidence confidence falls. When sources disagree, runs are split between them in proportion to confidence.",
    basis: "Design choice of this engine. Checked for internal calibration only.", url: null }
];

export const assumption = (id: string) => ASSUMPTIONS.find((a) => a.id === id);

/** Safe speed in km/h for water depth in metres. */
export function speedAtDepth(depthM: number): number {
  if (depthM >= 0.3) return 0;
  const w = Math.max(0, depthM) * 1000;
  return Math.max(0, 0.0009 * w * w - 0.5529 * w + 86.9448);
}
