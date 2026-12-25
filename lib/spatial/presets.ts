import type { Scenario } from "./types";

export const TODAY: Scenario = { id: "today", name: "No change", interventions: [] };

export const DEMO_SCENARIOS: Scenario[] = [
  { id: "road", name: "Weir Road closes", interventions: [{ type: "road_closure", roadIds: ["road-N2-N3"] }] },
  { id: "rain", name: "60 mm/h of rain", interventions: [{ type: "rainfall", mmPerHour: 60, hours: 1 }] },
  { id: "drain", name: "Underpass drain blocked in 35 mm/h", interventions: [{ type: "drainage_failure", drainIds: ["drain-underpass"], remaining: 0.3 }, { type: "rainfall", mmPerHour: 35, hours: 1 }] },
  { id: "industry", name: "Eastmill Works grows 600 m", interventions: [{ type: "industrial_expansion", facilityId: "works-eastmill", metres: 600 }] },
  { id: "bridge", name: "East Bridge closes", interventions: [{ type: "road_closure", roadIds: ["road-S5-N5"] }] },
  { id: "transit", name: "Bus 7 withdrawn", interventions: [{ type: "transit_disruption", ids: ["bus-7"] }] },
  { id: "newroad", name: "Weir Road closes, new link built", interventions: [{ type: "road_closure", roadIds: ["road-N2-N3"] }, { type: "new_road", from: [1440, 3120], to: [2080, 3120], speedKmh: 40 }] },
  { id: "works", name: "Building site by Quarry Road", interventions: [{ type: "construction", at: [2300, 700], radiusM: 250 }] },
  { id: "access", name: "Mill Lane slowed to 15 km/h", interventions: [{ type: "access_change", roadIds: ["road-S3-S4", "road-S4-S5"], mode: "slow", speedKmh: 15 }] }
];
