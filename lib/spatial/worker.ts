/// <reference lib="webworker" />
import { simulate } from "./simulate";
import type { AreaBundle, Scenario, Site } from "./types";

export type WorkerRequest =
  | { type: "load"; key: number; bundle: AreaBundle }
  | { type: "run"; id: number; key: number; scenario: Scenario; sites: Site[]; asOf: string };

let held: { key: number; bundle: AreaBundle } | null = null;

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const msg = event.data;
  if (msg.type === "load") { held = { key: msg.key, bundle: msg.bundle }; return; }
  try {
    if (!held || held.key !== msg.key) throw new Error("The area changed while the scenario was running.");
    self.postMessage({ id: msg.id, result: simulate(held.bundle, msg.scenario, msg.sites, { asOf: msg.asOf }) });
  } catch (e) {
    self.postMessage({ id: msg.id, error: e instanceof Error ? e.message : "The scenario could not be run." });
  }
};
