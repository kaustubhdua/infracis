import { dist, lineLength, pointSegment } from "./geometry";
import type { AreaBundle, Entity, Pt } from "./types";

export interface Edge { roadId: string; a: number; b: number; length: number; line: Pt[]; oneWay: boolean }

/** A place's connection to the network: a point part-way along its nearest road. */
export interface Anchor { edge: number; toA: number; toB: number; offRoadM: number }

export interface Network { nodes: Pt[]; edges: Edge[]; out: number[][] }

export function buildNetwork(roads: Entity[], snapM: number): Network {
  const nodes: Pt[] = [];
  const cells = new Map<string, number[]>();
  const size = Math.max(snapM, 1);
  const nodeAt = (p: Pt): number => {
    const cx = Math.floor(p[0] / size);
    const cy = Math.floor(p[1] / size);
    let best = -1;
    let bestD = snapM;
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
      for (const i of cells.get(`${cx + dx},${cy + dy}`) ?? []) {
        const d = dist(nodes[i], p);
        if (d <= bestD) { best = i; bestD = d; }
      }
    }
    if (best >= 0) return best;
    nodes.push(p);
    const key = `${cx},${cy}`;
    cells.set(key, [...(cells.get(key) ?? []), nodes.length - 1]);
    return nodes.length - 1;
  };
  const edges: Edge[] = [];
  for (const road of roads) {
    if (road.geom.type !== "LineString") continue;
    const line = road.geom.coordinates;
    edges.push({ roadId: road.id, a: nodeAt(line[0]), b: nodeAt(line[line.length - 1]), length: lineLength(line), line, oneWay: road.attrs.oneWay === true });
  }
  return index(nodes, edges);
}

function index(nodes: Pt[], edges: Edge[]): Network {
  const out: number[][] = nodes.map(() => []);
  edges.forEach((e, i) => { out[e.a].push(i); if (e.b !== e.a) out[e.b].push(i); });
  return { nodes, edges, out };
}

export function withEdge(net: Network, edge: Edge): Network {
  return index(net.nodes, [...net.edges, edge]);
}

export function nearestNode(net: Network, p: Pt): { node: number; d: number } {
  let node = -1;
  let d = Infinity;
  net.nodes.forEach((n, i) => { const x = dist(n, p); if (x < d) { d = x; node = i; } });
  return { node, d };
}

export function anchor(net: Network, p: Pt): Anchor | null {
  let best: Anchor | null = null;
  net.edges.forEach((e, edge) => {
    let run = 0;
    for (let i = 1; i < e.line.length; i++) {
      const [a, b] = [e.line[i - 1], e.line[i]];
      const d = pointSegment(p, a, b);
      const seg = dist(a, b);
      if (!best || d < best.offRoadM) {
        const t = seg === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / (seg * seg)));
        const toA = run + t * seg;
        best = { edge, toA, toB: Math.max(0, e.length - toA), offRoadM: d };
      }
      run += seg;
    }
  });
  return best;
}

export interface Paths { cost: Float64Array; via: Int32Array }

/** Dijkstra with a binary heap. `cost` per metre is supplied per edge; Infinity blocks through travel. */
export function shortest(net: Network, from: Anchor, perMetre: Float64Array, access: Float64Array): Paths {
  const cost = new Float64Array(net.nodes.length).fill(Infinity);
  const via = new Int32Array(net.nodes.length).fill(-1);
  const heap: Array<[number, number]> = [];
  const push = (c: number, n: number) => {
    heap.push([c, n]);
    let i = heap.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (heap[p][0] <= heap[i][0]) break;
      [heap[p], heap[i]] = [heap[i], heap[p]];
      i = p;
    }
  };
  const pop = () => {
    const top = heap[0];
    const last = heap.pop()!;
    if (heap.length) {
      heap[0] = last;
      for (let i = 0; ;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
        if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
        if (m === i) break;
        [heap[m], heap[i]] = [heap[i], heap[m]];
        i = m;
      }
    }
    return top;
  };
  const start = net.edges[from.edge];
  const seed = (node: number, metres: number) => {
    const c = metres * access[from.edge];
    if (c < cost[node]) { cost[node] = c; via[node] = from.edge; push(c, node); }
  };
  if (!start.oneWay) seed(start.a, from.toA);
  seed(start.b, from.toB);
  while (heap.length) {
    const [c, n] = pop();
    if (c > cost[n]) continue;
    for (const i of net.out[n]) {
      const e = net.edges[i];
      if (e.oneWay && n !== e.a) continue;
      const m = e.a === n ? e.b : e.a;
      const next = c + e.length * perMetre[i];
      if (next < cost[m]) { cost[m] = next; via[m] = i; push(next, m); }
    }
  }
  return { cost, via };
}

/** Cost from the anchored start to an anchored destination. */
export function costTo(net: Network, paths: Paths, from: Anchor, to: Anchor, access: Float64Array): { cost: number; node: number } {
  const e = net.edges[to.edge];
  const viaA = paths.cost[e.a] + to.toA * access[to.edge];
  const viaB = e.oneWay ? Infinity : paths.cost[e.b] + to.toB * access[to.edge];
  const direct = from.edge === to.edge && (!e.oneWay || to.toA >= from.toA) ? Math.abs(from.toA - to.toA) * access[to.edge] : Infinity;
  if (direct <= viaA && direct <= viaB) return { cost: direct, node: -1 };
  return viaA <= viaB ? { cost: viaA, node: e.a } : { cost: viaB, node: e.b };
}

/** Edge indexes from start to `node`, in travel order. */
export function trace(net: Network, paths: Paths, from: Anchor, node: number): number[] {
  const route: number[] = [];
  let n = node;
  for (let guard = 0; n >= 0 && guard < net.nodes.length; guard++) {
    const i = paths.via[n];
    if (i < 0) break;
    route.push(i);
    if (i === from.edge && Math.abs(paths.cost[n]) <= Infinity) {
      const e = net.edges[i];
      const prev = e.a === n ? e.b : e.a;
      // Stop once we are back on the starting road unless the path genuinely passed through it.
      if (paths.via[prev] === i || paths.cost[prev] >= paths.cost[n]) break;
    }
    const e = net.edges[i];
    n = e.a === n ? e.b : e.a;
  }
  return route.reverse();
}

/** Road entities of a bundle turned into a network. Real places use exact shared nodes. */
export const networkFor = (bundle: AreaBundle) =>
  buildNetwork(bundle.entities.filter((e) => e.kind === "road"), bundle.fictional ? 15 : 1.5);
