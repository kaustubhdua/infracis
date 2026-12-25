import { simulate } from "./simulate";
import type { WorkerRequest } from "./worker";
import type { AreaBundle, Scenario, SimulationResult, Site } from "./types";

type Reply = { id: number; result?: SimulationResult; error?: string };

/** Runs simulations off the main thread. Falls back to the main thread where workers are unavailable. */
export class Runner {
  private worker: Worker | null = null;
  private bundle: AreaBundle | null = null;
  private key = 0;
  private next = 0;
  private readonly waiting = new Map<number, { resolve: (r: SimulationResult) => void; reject: (e: Error) => void }>();

  constructor() {
    try {
      this.worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
      this.worker.onmessage = (e: MessageEvent<Reply>) => {
        const w = this.waiting.get(e.data.id);
        this.waiting.delete(e.data.id);
        if (e.data.result) w?.resolve(e.data.result);
        else w?.reject(new Error(e.data.error));
      };
      this.worker.onerror = () => {
        this.waiting.forEach((w) => w.reject(new Error("The simulation stopped unexpectedly. Reload the page to restart it.")));
        this.waiting.clear();
      };
    } catch {
      this.worker = null;
    }
  }

  run(bundle: AreaBundle, scenario: Scenario, sites: Site[], asOf: string): Promise<SimulationResult> {
    if (!this.worker) return new Promise((resolve) => setTimeout(() => resolve(simulate(bundle, scenario, sites, { asOf })), 0));
    if (bundle !== this.bundle) {
      this.bundle = bundle;
      this.post({ type: "load", key: ++this.key, bundle });
    }
    const id = ++this.next;
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { resolve, reject });
      this.post({ type: "run", id, key: this.key, scenario, sites, asOf });
    });
  }

  close() { this.worker?.terminate(); this.waiting.clear(); }
  private post(m: WorkerRequest) { this.worker?.postMessage(m); }
}
