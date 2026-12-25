import type { Scenario } from "@/lib/spatial/types";
import { DEMO_SCENARIOS, TODAY } from "@/lib/spatial/presets";

export type Tab = "consequences" | "decide" | "evidence" | "graph" | "changes" | "accuracy";
export interface TourStep { title: string; text: string; scenario: Scenario; tab: Tab; graphRoot?: string; openFirst?: boolean }

const [road, rain] = DEMO_SCENARIOS;

export const TOUR: TourStep[] = [
  { title: "Two places to choose between", text: "Alder Court is close to the hospital and station. Quarry Rise is further out, up the hill. The table under the map shows how each one stands today. Both are fictional.", scenario: TODAY, tab: "consequences" },
  { title: "What they depend on", text: "Follow the Weir Road underpass drain. It protects the road Alder Court uses, a substation, and through that substation the hospital.", scenario: TODAY, tab: "graph", graphRoot: "drain-underpass" },
  { title: "What the evidence is worth", text: "The drainage survey is from 2021, ground has been built on since, and residents dispute one capacity. These records come first in the list to check.", scenario: TODAY, tab: "evidence" },
  { title: "Weir Road closes", text: "Alder Court loses its short route and its bus. Quarry Rise barely notices.", scenario: road, tab: "consequences" },
  { title: "60 mm of rain in an hour", text: "Now the outcome is a range. Whether the underpass floods depends on which capacity record is right.", scenario: rain, tab: "consequences" },
  { title: "Follow one effect downstream", text: "The first conclusion is open. It runs from rain to drain to road to hospital access, one link at a time.", scenario: rain, tab: "consequences", openFirst: true },
  { title: "Compare across every scenario", text: "Alder Court is better on most days and worse in road closures and rain. Move the priorities to see when the answer changes.", scenario: rain, tab: "decide" },
  { title: "Check the reasoning", text: "Accuracy shows what has been tested and what has not. Open any conclusion for its evidence, assumptions and alternatives, or download it as a report.", scenario: rain, tab: "accuracy" }
];
