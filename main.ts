// Deep two-phase Rubik's Cube solver, written from scratch for the
// make.fun bounty "Build the best Rubik's Cube solver, 6 December 2026"
// (competition rubiks-cube-solver-01-run-20261206).
//
// Method: Kociemba's two-phase algorithm over cubie coordinates.
//   Phase 1 drives the cube into the subgroup <U, D, R2, F2, L2, B2>,
//   pruned by the (edge-flip, slice) and (corner-twist, slice) tables.
//   Phase 2 finishes inside the subgroup, pruned by the
//   (corner-perm, slice-perm, parity) and (edge-perm, slice-perm, parity)
//   tables.
// All move and pruning tables are computed at run time from the cube
// geometry; the entry ships no data tables. The search is iterative
// deepening, keeps the shortest solution it finds, and is budgeted
// purely by counted nodes: no wall clock, no randomness, no network, so
// two runs on the same input are byte-identical. The whole cube is also
// solved in each of its 48 symmetric views and the shortest verified
// solution wins.
// Node 22 type-stripping: erasable TypeScript only, stdlib only.
//
// Usage: node main.ts (reads /input, writes /output; the env overrides
// MAKEFUN_INPUT_DIR / MAKEFUN_OUTPUT_DIR exist for local runs.)

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------- faces

const FACES = 'URFDLB';
const faceOf = (m: number): number => (m / 3) | 0;
const moveName = (m: number): string => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// Quarter turns of U R F D L B, as cubie permutations and orientation
// deltas (the classic cubejs move set). new[to] = old[perm[to]].
const QCP = [
  [3, 0, 1, 2, 4, 5, 6, 7],
  [4, 1, 2, 0, 7, 5, 6, 3],
  [1, 5, 2, 3, 0, 4, 6, 7],
  [0, 1, 2, 3, 5, 6, 7, 4],
  [0, 2, 6, 3, 4, 1, 5, 7],
  [0, 1, 3, 7, 4, 5, 2, 6],
];
const QCO = [
  [0, 0, 0, 0, 0, 0, 0, 0],
  [2, 0, 0, 1, 1, 0, 0, 2],
  [1, 2, 0, 0, 2, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 2, 0, 0, 2, 1, 0],
  [0, 0, 1, 2, 0, 0, 2, 1],
];
const QEP = [
  [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11],
  [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0],
  [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11],
  [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11],
  [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11],
  [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7],
];
const QEO = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1],
];

// ---------------------------------------------------------------- cube

// Facelet slots of each corner / edge (Kociemba order, faces U R F D L B,
// nine facelets each). Corner slots list the U/D facelet first.
const CORNER_SLOT = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EDGE_SLOT = [
  [5, 10], [7, 19], [3, 37], [1, 46],
  [32, 16], [28, 25], [30, 43], [34, 52],
  [23, 12], [21, 41], [50, 39], [48, 14],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

class Cube {
  cp: number[];
  co: number[];
  ep: number[];
  eo: number[];
  constructor() {
    this.cp = [0, 1, 2, 3, 4, 5, 6, 7];
    this.co = [0, 0, 0, 0, 0, 0, 0, 0];
    this.ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
    this.eo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  }
  clone(): Cube {
    const c = new Cube();
    c.cp = this.cp.slice();
    c.co = this.co.slice();
    c.ep = this.ep.slice();
    c.eo = this.eo.slice();
    return c;
  }
  // One clockwise quarter turn of face f (0..5).
  quarter(f: number): void {
    const pcp = QCP[f];
    const pco = QCO[f];
    const pep = QEP[f];
    const peo = QEO[f];
    const ncp = new Array(8);
    const nco = new Array(8);
    for (let to = 0; to < 8; to++) {
      const from = pcp[to];
      ncp[to] = this.cp[from];
      nco[to] = (this.co[from] + pco[to]) % 3;
    }
    const nep = new Array(12);
    const neo = new Array(12);
    for (let to = 0; to < 12; to++) {
      const from = pep[to];
      nep[to] = this.ep[from];
      neo[to] = (this.eo[from] + peo[to]) % 2;
    }
    this.cp = ncp;
    this.co = nco;
    this.ep = nep;
    this.eo = neo;
  }
  // Move m = face*3 + power (0 quarter, 1 half, 2 counter-quarter).
  turn(m: number): void {
    const f = (m / 3) | 0;
    const times = (m % 3) + 1;
    for (let k = 0; k < times; k++) this.quarter(f);
  }
  apply(moves: number[]): void {
    for (const m of moves) this.turn(m);
  }
  isSolved(): boolean {
    for (let i = 0; i < 8; i++) if (this.cp[i] !== i || this.co[i] !== 0) return false;
    for (let i = 0; i < 12; i++) if (this.ep[i] !== i || this.eo[i] !== 0) return false;
    return true;
  }
  toFacelets(): string {
    const out = new Array(54);
    for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
    for (let i = 0; i < 8; i++) {
      for (let n = 0; n < 3; n++) {
        out[CORNER_SLOT[i][(n + this.co[i]) % 3]] = CORNER_COLOR[this.cp[i]][n];
      }
    }
    for (let i = 0; i < 12; i++) {
      for (let n = 0; n < 2; n++) {
        out[EDGE_SLOT[i][(n + this.eo[i]) % 2]] = EDGE_COLOR[this.ep[i]][n];
      }
    }
    return out.join('');
  }
  static fromFacelets(s: string): Cube | null {
    if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
    for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
    const c = new Cube();
    const seenC = new Set<number>();
    for (let i = 0; i < 8; i++) {
      let ori = 0;
      while (ori < 3 && s[CORNER_SLOT[i][ori]] !== 'U' && s[CORNER_SLOT[i][ori]] !== 'D') ori++;
      if (ori === 3) return null;
      const col1 = s[CORNER_SLOT[i][(ori + 1) % 3]];
      const col2 = s[CORNER_SLOT[i][(ori + 2) % 3]];
      const j = CORNER_COLOR.findIndex(
        (cc) => cc[0] === s[CORNER_SLOT[i][ori]] && cc[1] === col1 && cc[2] === col2,
      );
      if (j < 0 || seenC.has(j)) return null;
      seenC.add(j);
      c.cp[i] = j;
      c.co[i] = ori;
    }
    const seenE = new Set<number>();
    for (let i = 0; i < 12; i++) {
      const a = s[EDGE_SLOT[i][0]];
      const b = s[EDGE_SLOT[i][1]];
      let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
      let o = 0;
      if (j < 0) {
        j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a);
        o = 1;
      }
      if (j < 0 || seenE.has(j)) return null;
      seenE.add(j);
      c.ep[i] = j;
      c.eo[i] = o;
    }
    if (c.toFacelets() !== s) return null;
    return c;
  }
}

// ---------------------------------------------------------------- combinatorics

const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320, 362880, 3628800, 39916800, 479001600];
function cnk(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  if (k > n - k) k = n - k;
  let s = 1;
  for (let i = n, j = 1; i !== n - k; i--, j++) {
    s *= i;
    s /= j;
  }
  return s;
}

// Factorial number system (Lehmer code) for a permutation of 0..n-1.
function lehmerEncode(seq: number[]): number {
  const n = seq.length;
  let code = 0;
  for (let k = 0; k < n; k++) {
    let c = 0;
    for (let j = k + 1; j < n; j++) if (seq[j] < seq[k]) c++;
    code += c * FACT[n - 1 - k];
  }
  return code;
}
function lehmerDecode(code: number, n: number): number[] {
  const pool = [];
  for (let i = 0; i < n; i++) pool.push(i);
  const out = new Array(n);
  for (let k = 0; k < n; k++) {
    const f = FACT[n - 1 - k];
    const c = (code / f) | 0;
    code %= f;
    out[k] = pool.splice(c, 1)[0];
  }
  return out;
}

// Combination rank: positions p[0] < ... < p[r-1] chosen from 0..n-1 map to
// sum_k C(p[k], k+1); unrank inverts it (positions ascending).
function combRank(pos: number[]): number {
  let a = 0;
  for (let k = 0; k < pos.length; k++) a += cnk(pos[k], k + 1);
  return a;
}
function combUnrank(a: number, n: number, r: number): number[] {
  const pos = new Array(r);
  for (let k = r - 1; k >= 0; k--) {
    let p = k;
    while (p + 1 < n && cnk(p + 1, k + 1) <= a) p++;
    pos[k] = p;
    a -= cnk(p, k + 1);
  }
  return pos;
}

// ---------------------------------------------------------------- coordinates
// twist: corner orientation, 0..2186 (base 3 of co[0..6]).
// flip:  edge orientation,   0..2047 (base 2 of eo[0..10]).
// slice: which 4 of the 12 edge slots hold the middle-slice edges
//        (FR FL BL BR, ids 8..11), 0..494. Ranked from the back, so the
//        solved placement (slots 8..11) ranks 0.
// slicePerm: order of the slice edges in their slots, 0..23 (Lehmer).
// cornerPerm: placement of corners 0..5 (URF..DLF), 0..20159
//        = combRank(positions) * 720 + lehmerCode(order).
// edgePerm: placement of edges 0..5 (UR..DF), 0..20159, same scheme.
// parity: inversion parity of the corner permutation, 0..1.

const N_TWIST = 2187;
const N_FLIP = 2048;
const N_SLICE = 495;
const N_SLICE_PERM = 24;
const N_CORNER_PERM = 20160;
const N_EDGE_PERM = 20160;

function twistOf(co: number[]): number {
  let v = 0;
  for (let i = 0; i < 7; i++) v = 3 * v + co[i];
  return v;
}
function flipOf(eo: number[]): number {
  let v = 0;
  for (let i = 0; i < 11; i++) v = 2 * v + eo[i];
  return v;
}
function sliceOf(ep: number[]): number {
  let a = 0;
  let x = 0;
  for (let j = 11; j >= 0; j--) {
    if (ep[j] >= 8) {
      a += cnk(11 - j, x + 1);
      x++;
    }
  }
  return a;
}
function slicePermOf(ep: number[]): number {
  const seq = [];
  for (let j = 0; j < 12; j++) if (ep[j] >= 8) seq.push(ep[j] - 8);
  return lehmerEncode(seq);
}
function cornerPermOf(cp: number[]): number {
  const pos = [];
  const seq = [];
  for (let j = 0; j < 8; j++) {
    if (cp[j] <= 5) {
      pos.push(j);
      seq.push(cp[j]);
    }
  }
  return combRank(pos) * 720 + lehmerEncode(seq);
}
function edgePermOf(ep: number[]): number {
  const pos = [];
  const seq = [];
  for (let j = 0; j < 12; j++) {
    if (ep[j] <= 5) {
      pos.push(j);
      seq.push(ep[j]);
    }
  }
  return combRank(pos) * 720 + lehmerEncode(seq);
}
function parityOf(cp: number[]): number {
  let s = 0;
  for (let i = 7; i >= 1; i--) for (let j = i - 1; j >= 0; j--) if (cp[j] > cp[i]) s++;
  return s % 2;
}

// "Set" helpers: write one coordinate into scratch arrays. Used only
// while building move tables.
function setTwist(co: number[], v: number): void {
  let sum = 0;
  for (let i = 6; i >= 0; i--) {
    co[i] = v % 3;
    v = (v / 3) | 0;
    sum += co[i];
  }
  co[7] = (3 - (sum % 3)) % 3;
}
function setFlip(eo: number[], v: number): void {
  let sum = 0;
  for (let i = 10; i >= 0; i--) {
    eo[i] = v % 2;
    v = (v / 2) | 0;
    sum += eo[i];
  }
  eo[11] = (2 - (sum % 2)) % 2;
}
function setSlice(ep: number[], a: number): void {
  const q = combUnrank(a, 12, 4);
  for (let j = 0; j < 12; j++) ep[j] = -1;
  let k = 0;
  for (let t = 0; t < 4; t++) {
    const p = 11 - q[3 - t];
    ep[p] = 8 + k;
    k++;
  }
}
function setSlicePerm(ep: number[], idx: number): void {
  // idx = slice * 24 + perm: place the slice edges, in perm order, into
  // the slots the slice coordinate names.
  const a = (idx / 24) | 0;
  const b = idx % 24;
  const q = combUnrank(a, 12, 4);
  const pos = [];
  for (let t = 0; t < 4; t++) pos.push(11 - q[3 - t]);
  pos.sort((x, y) => x - y);
  const perm = lehmerDecode(b, 4);
  for (let j = 0; j < 12; j++) ep[j] = -1;
  for (let t = 0; t < 4; t++) ep[pos[t]] = 8 + perm[t];
}
function setCornerPerm(cp: number[], idx: number): void {
  const a = (idx / 720) | 0;
  const b = idx % 720;
  const pos = combUnrank(a, 8, 6);
  const perm = lehmerDecode(b, 6);
  for (let j = 0; j < 8; j++) cp[j] = -1;
  for (let k = 0; k < 6; k++) cp[pos[k]] = perm[k];
  let rest = 6;
  for (let j = 0; j < 8; j++) if (cp[j] === -1) cp[j] = rest++;
}
function setEdgePerm(ep: number[], idx: number): void {
  const a = (idx / 720) | 0;
  const b = idx % 720;
  const pos = combUnrank(a, 12, 6);
  const perm = lehmerDecode(b, 6);
  for (let j = 0; j < 12; j++) ep[j] = -1;
  for (let k = 0; k < 6; k++) ep[pos[k]] = perm[k];
  let rest = 6;
  for (let j = 0; j < 12; j++) if (ep[j] === -1) ep[j] = rest++;
}

// ---------------------------------------------------------------- move tables
// Each table maps (coordinate, move) -> coordinate after the move. Built
// once at startup by decoding the coordinate, applying the face turn to
// the raw arrays, and re-encoding.

const T: Record<string, Int32Array> = {};

function buildMoveTables(): void {
  // twist
  {
    const tab = new Int32Array(N_TWIST * 18);
    const co = new Array(8).fill(0);
    const nco = new Array(8);
    for (let i = 0; i < N_TWIST; i++) {
      setTwist(co, i);
      for (let f = 0; f < 6; f++) {
        const pcp = QCP[f];
        const pco = QCO[f];
        for (let k = 0; k < 3; k++) {
          for (let to = 0; to < 8; to++) nco[to] = (co[pcp[to]] + pco[to]) % 3;
          for (let to = 0; to < 8; to++) co[to] = nco[to];
          tab[i * 18 + f * 3 + k] = twistOf(co);
        }
        setTwist(co, i);
      }
    }
    T.twist = tab;
  }
  // flip
  {
    const tab = new Int32Array(N_FLIP * 18);
    const eo = new Array(12).fill(0);
    const neo = new Array(12);
    for (let i = 0; i < N_FLIP; i++) {
      setFlip(eo, i);
      for (let f = 0; f < 6; f++) {
        const pep = QEP[f];
        const peo = QEO[f];
        for (let k = 0; k < 3; k++) {
          for (let to = 0; to < 12; to++) neo[to] = (eo[pep[to]] + peo[to]) % 2;
          for (let to = 0; to < 12; to++) eo[to] = neo[to];
          tab[i * 18 + f * 3 + k] = flipOf(eo);
        }
        setFlip(eo, i);
      }
    }
    T.flip = tab;
  }
  // slice (which slots hold slice edges)
  {
    const tab = new Int32Array(N_SLICE * 18);
    const ep = new Array(12).fill(-1);
    const nep = new Array(12);
    for (let i = 0; i < N_SLICE; i++) {
      setSlice(ep, i);
      for (let f = 0; f < 6; f++) {
        const pep = QEP[f];
        for (let k = 0; k < 3; k++) {
          for (let to = 0; to < 12; to++) nep[to] = ep[pep[to]];
          for (let to = 0; to < 12; to++) ep[to] = nep[to];
          tab[i * 18 + f * 3 + k] = sliceOf(ep);
        }
        setSlice(ep, i);
      }
    }
    T.slice = tab;
  }
  // slice perm (FR..BR within the subgroup: indices 0..23 only, slice
  // edges starting in their home slots). Entries for non-subgroup moves
  // are never read by the phase-2 search, which only applies subgroup
  // moves that keep the slice at 0.
  {
    const tab = new Int32Array(N_SLICE_PERM * 18);
    const ep = new Array(12).fill(-1);
    const nep = new Array(12);
    for (let i = 0; i < N_SLICE_PERM; i++) {
      setSlicePerm(ep, i);
      for (let f = 0; f < 6; f++) {
        const pep = QEP[f];
        for (let k = 0; k < 3; k++) {
          for (let to = 0; to < 12; to++) nep[to] = ep[pep[to]];
          for (let to = 0; to < 12; to++) ep[to] = nep[to];
          tab[i * 18 + f * 3 + k] = sliceOf(ep) * 24 + slicePermOf(ep);
        }
        setSlicePerm(ep, i);
      }
    }
    T.slicePerm = tab;
  }
  // corner perm (URF..DLF)
  {
    const tab = new Int32Array(N_CORNER_PERM * 18);
    const cp = new Array(8).fill(-1);
    const ncp = new Array(8);
    for (let i = 0; i < N_CORNER_PERM; i++) {
      setCornerPerm(cp, i);
      for (let f = 0; f < 6; f++) {
        const pcp = QCP[f];
        for (let k = 0; k < 3; k++) {
          for (let to = 0; to < 8; to++) ncp[to] = cp[pcp[to]];
          for (let to = 0; to < 8; to++) cp[to] = ncp[to];
          tab[i * 18 + f * 3 + k] = cornerPermOf(cp);
        }
        setCornerPerm(cp, i);
      }
    }
    T.cornerPerm = tab;
  }
  // edge perm (UR..DF)
  {
    const tab = new Int32Array(N_EDGE_PERM * 18);
    const ep = new Array(12).fill(-1);
    const nep = new Array(12);
    for (let i = 0; i < N_EDGE_PERM; i++) {
      setEdgePerm(ep, i);
      for (let f = 0; f < 6; f++) {
        const pep = QEP[f];
        for (let k = 0; k < 3; k++) {
          for (let to = 0; to < 12; to++) nep[to] = ep[pep[to]];
          for (let to = 0; to < 12; to++) ep[to] = nep[to];
          tab[i * 18 + f * 3 + k] = edgePermOf(ep);
        }
        setEdgePerm(ep, i);
      }
    }
    T.edgePerm = tab;
  }
}

// ---------------------------------------------------------------- pruning tables

function buildPrune(size: number, moves: number[], next: (i: number, m: number) => number): Uint8Array {
  const tab = new Uint8Array(size).fill(255);
  tab[0] = 0;
  const queue = new Int32Array(size);
  let head = 0;
  let tail = 0;
  queue[tail++] = 0;
  while (head < tail) {
    const i = queue[head++];
    const d = tab[i] + 1;
    for (const m of moves) {
      const j = next(i, m);
      if (j >= 0 && j < size && tab[j] === 255) {
        tab[j] = d;
        queue[tail++] = j;
      }
    }
  }
  return tab;
}

const ALL_MOVES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17];
// Phase-2 moves: U U2 U' R2 F2 D D2 D' L2 B2.
const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];

function buildPruneTables(): void {
  T.pruneFlipSlice = buildPrune(N_FLIP * N_SLICE, ALL_MOVES, (i, m) => {
    const f = (i / N_SLICE) | 0;
    const s = i % N_SLICE;
    return T.flip[f * 18 + m] * N_SLICE + T.slice[s * 18 + m];
  });
  T.pruneTwistSlice = buildPrune(N_TWIST * N_SLICE, ALL_MOVES, (i, m) => {
    const t = (i / N_SLICE) | 0;
    const s = i % N_SLICE;
    return T.twist[t * 18 + m] * N_SLICE + T.slice[s * 18 + m];
  });
  // Phase-2 index: (perm * 24 + slicePerm) * 2 + parity. A quarter turn
  // flips the corner parity; a half turn leaves it.
  const flipPar = (par: number, m: number): number => par ^ (m % 3 === 1 ? 0 : 1);
  T.pruneCorner = buildPrune(N_CORNER_PERM * N_SLICE_PERM * 2, MOVES2, (i, m) => {
    const par = i % 2;
    const rest = (i / 2) | 0;
    const sp = rest % N_SLICE_PERM;
    const c = (rest / N_SLICE_PERM) | 0;
    const nsp = T.slicePerm[sp * 18 + m];
    return (T.cornerPerm[c * 18 + m] * N_SLICE_PERM + nsp) * 2 + flipPar(par, m);
  });
  T.pruneEdge = buildPrune(N_EDGE_PERM * N_SLICE_PERM * 2, MOVES2, (i, m) => {
    const par = i % 2;
    const rest = (i / 2) | 0;
    const sp = rest % N_SLICE_PERM;
    const e = (rest / N_SLICE_PERM) | 0;
    const nsp = T.slicePerm[sp * 18 + m];
    return (T.edgePerm[e * 18 + m] * N_SLICE_PERM + nsp) * 2 + flipPar(par, m);
  });
}

// Moves allowed after a move of face `last` (6 = none): no face twice in
// a row, and opposite faces only in the order U D, R L, F B.
function allowedMoves(moves: number[], last: number): number[] {
  if (last === 6) return moves.slice();
  const out = [];
  for (const m of moves) {
    const f = (m / 3) | 0;
    if (f === last) continue;
    if (last >= 3 && f === last - 3) continue;
    out.push(m);
  }
  return out;
}
const NEXT1: number[][] = [];
const NEXT2: number[][] = [];
for (let last = 0; last < 7; last++) {
  NEXT1.push(allowedMoves(ALL_MOVES, last));
  NEXT2.push(allowedMoves(MOVES2, last));
}
const IS_PHASE2 = new Uint8Array(18);
for (const m of MOVES2) IS_PHASE2[m] = 1;

// ---------------------------------------------------------------- search

interface SearchState {
  nodes: number;
  budget: number;
  stop: boolean;
  best: number[] | null;
  bestLen: number;
  first: boolean;
  path: Int8Array;
  firstD1: number;
  cube: Cube;
}

function dist1(flip: number, twist: number, slice: number): number {
  const a = T.pruneFlipSlice[flip * N_SLICE + slice];
  const b = T.pruneTwistSlice[twist * N_SLICE + slice];
  return a > b ? a : b;
}
function dist2(edge: number, corner: number, sp: number, par: number): number {
  const a = T.pruneEdge[(edge * N_SLICE_PERM + sp) * 2 + par];
  const b = T.pruneCorner[(corner * N_SLICE_PERM + sp) * 2 + par];
  return a > b ? a : b;
}

function phase2(st: SearchState, depth: number, togo: number, corner: number, edge: number, sp: number, par: number, last: number): boolean {
  if (++st.nodes > st.budget) {
    st.stop = true;
    return false;
  }
  if (togo === 0) return corner === 0 && edge === 0 && sp === 0 && par === 0;
  if (dist2(edge, corner, sp, par) > togo) return false;
  const next = NEXT2[last];
  for (let k = 0; k < next.length; k++) {
    const m = next[k];
    st.path[depth] = m;
    if (
      phase2(
        st,
        depth + 1,
        togo - 1,
        T.cornerPerm[corner * 18 + m],
        T.edgePerm[edge * 18 + m],
        T.slicePerm[sp * 18 + m],
        par ^ (m % 3 === 1 ? 0 : 1),
        faceOf(m),
      )
    ) {
      return true;
    }
    if (st.stop) return false;
  }
  return false;
}

function tryPhase2(st: SearchState, d1: number, corner: number, edge: number, sp: number, par: number, last: number): void {
  const d2min = dist2(edge, corner, sp, par);
  for (let d2 = d2min; d1 + d2 < st.bestLen; d2++) {
    if (phase2(st, d1, d2, corner, edge, sp, par, last)) {
      if (st.best === null) st.firstD1 = d1;
      st.best = Array.from(st.path.subarray(0, d1 + d2));
      st.bestLen = d1 + d2;
      if (st.first) st.stop = true;
      return;
    }
    if (st.stop) return;
  }
}

// Phase 1 walks the (flip, twist, slice) coordinates. At a leaf that
// reaches the subgroup, the phase-1 path is replayed on a clone of the
// cube to read the phase-2 coordinates (corner perm, edge perm, slice
// perm, parity) and enter phase 2. Such leaves are rare, so the replay
// costs almost nothing; the edge-perm coordinate is only meaningful
// inside the subgroup, which is why it is read off the replayed cube
// instead of a move table.
function phase1(
  st: SearchState,
  depth: number,
  togo: number,
  flip: number,
  twist: number,
  slice: number,
  last: number,
): void {
  if (++st.nodes > st.budget) {
    st.stop = true;
    return;
  }
  if (togo === 0) {
    if (flip === 0 && twist === 0 && slice === 0 && (depth === 0 || !IS_PHASE2[st.path[depth - 1]])) {
      const c = st.cube.clone();
      for (let i = 0; i < depth; i++) c.turn(st.path[i]);
      tryPhase2(
        st,
        depth,
        cornerPermOf(c.cp),
        edgePermOf(c.ep),
        slicePermOf(c.ep),
        parityOf(c.cp),
        last,
      );
    }
    return;
  }
  if (dist1(flip, twist, slice) > togo) return;
  const next = NEXT1[last];
  for (let k = 0; k < next.length; k++) {
    const m = next[k];
    st.path[depth] = m;
    phase1(
      st,
      depth + 1,
      togo - 1,
      T.flip[flip * 18 + m],
      T.twist[twist * 18 + m],
      T.slice[slice * 18 + m],
      faceOf(m),
    );
    if (st.stop) return;
  }
}

// Search cube for a solution of at most maxLen moves, spending at most
// `budget` nodes, starting the phase-1 depth at minD1. With first=true it
// stops at the first solution found. Returns the d1 at which the first
// solution was found (null when none), so a later, tighter search can
// skip depths already proven to hold no solution that short.
function search(cube: Cube, maxLen: number, budget: number, first: boolean, minD1 = 0): { moves: number[] | null; nodes: number; firstD1: number | null } {
  const st: SearchState = {
    nodes: 0,
    budget,
    stop: false,
    best: null,
    bestLen: maxLen + 1,
    first,
    path: new Int8Array(64),
    firstD1: -1,
    cube,
  };
  const flip = flipOf(cube.eo);
  const twist = twistOf(cube.co);
  const slice = sliceOf(cube.ep);
  for (let d1 = minD1; d1 < st.bestLen && !st.stop; d1++) {
    phase1(st, 0, d1, flip, twist, slice, 6);
  }
  return { moves: st.best, nodes: Math.min(st.nodes, budget), firstD1: st.firstD1 < 0 ? null : st.firstD1 };
}

// ---------------------------------------------------------------- symmetries
// The 48 symmetries of the cube (24 rotations + 24 reflections), each a
// 3x3 signed permutation matrix acting on facelet slots. A symmetry maps
// a cube to another cube (permute the facelets, then relabel the colours
// by the face map so the centres come out right) and maps moves to moves:
// solving the symmetric cube and mapping the solution back through the
// inverse move map gives a solution of the original cube. Everything
// here is computed at run time from the slot geometry.

// Slot geometry: 3D position and outward normal of each facelet slot.
const SLOT_POS: number[][] = [];
const SLOT_NORM: number[][] = [];
for (let f = 0; f < 6; f++) {
  for (let t = 0; t < 9; t++) {
    const r = (t / 3) | 0;
    const c = t % 3;
    let p: number[];
    let n: number[];
    if (f === 0) { p = [c - 1, 1, r - 1]; n = [0, 1, 0]; }
    else if (f === 1) { p = [1, 1 - r, 1 - c]; n = [1, 0, 0]; }
    else if (f === 2) { p = [c - 1, 1 - r, 1]; n = [0, 0, 1]; }
    else if (f === 3) { p = [c - 1, -1, 1 - r]; n = [0, -1, 0]; }
    else if (f === 4) { p = [-1, 1 - r, c - 1]; n = [-1, 0, 0]; }
    else { p = [1 - c, 1 - r, -1]; n = [0, 0, -1]; }
    SLOT_POS.push(p);
    SLOT_NORM.push(n);
  }
}
const SLOT_KEY = new Map<string, number>();
for (let s = 0; s < 54; s++) {
  SLOT_KEY.set(SLOT_POS[s].join(',') + '|' + SLOT_NORM[s].join(','), s);
}

interface Sym {
  isIdentity: boolean;
  transform: (s: string) => string;
  invMoveMap: number[];
}

function buildSymmetries(): Sym[] {
  const syms: Sym[] = [];
  const perms = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
  const signs: number[][] = [];
  for (let s = 0; s < 8; s++) signs.push([s & 1 ? -1 : 1, s & 2 ? -1 : 1, s & 4 ? -1 : 1]);
  const solvedStr = new Cube().toFacelets();
  for (const p of perms) {
    for (const sg of signs) {
      // (Mv)[i] = sg[i] * v[p[i]]
      const perm = new Array(54);
      let ok = true;
      for (let s = 0; s < 54; s++) {
        const pos = SLOT_POS[s];
        const nrm = SLOT_NORM[s];
        const np = [sg[0] * pos[p[0]], sg[1] * pos[p[1]], sg[2] * pos[p[2]]];
        const nn = [sg[0] * nrm[p[0]], sg[1] * nrm[p[1]], sg[2] * nrm[p[2]]];
        const d = SLOT_KEY.get(np.join(',') + '|' + nn.join(','));
        if (d === undefined) {
          ok = false;
          break;
        }
        perm[s] = d;
      }
      if (!ok) continue;
      const faceMap = [];
      for (let f = 0; f < 6; f++) faceMap.push((perm[9 * f + 4] / 9) | 0);
      const transform = (str: string): string => {
        const out = new Array(54);
        for (let s = 0; s < 54; s++) out[perm[s]] = FACES[faceMap[FACES.indexOf(str[s])]];
        return out.join('');
      };
      if (transform(solvedStr) !== solvedStr) continue;
      const moveMap = new Array(18);
      for (let m = 0; m < 18 && ok; m++) {
        const c = new Cube();
        c.turn(m);
        const target = transform(c.toFacelets());
        let found = -1;
        for (let mp = 0; mp < 18; mp++) {
          const c2 = new Cube();
          c2.turn(mp);
          if (c2.toFacelets() === target) {
            found = mp;
            break;
          }
        }
        if (found < 0) ok = false;
        else moveMap[m] = found;
      }
      if (!ok) continue;
      const invMoveMap = new Array(18);
      for (let m = 0; m < 18; m++) invMoveMap[moveMap[m]] = m;
      let isIdentity = true;
      for (let s = 0; s < 54; s++) if (perm[s] !== s) isIdentity = false;
      syms.push({ isIdentity, transform, invMoveMap });
    }
  }
  return syms;
}

// Per-cube node budgets, tuned by measurement on the practice set (see
// README). The wall budget is 60 s for 10 cubes on 1 CPU; the search
// runs at over ten million nodes per second locally, so these caps keep
// a local run near 16 s and leave room for a slower grader CPU and a
// harder final set. A cube already solved in 14 moves or fewer cannot
// score any higher (par is at least 14), so no further work is spent
// on it. The secure budget is 2M because the first-solution search
// needs it on the harder cubes (at 400k it failed on 4 of 10 and fell
// back to a costly retry); every improvement search exhausts its
// budget, so a larger direct budget directly buys shorter solutions.
const NODES_PER_CUBE = 36000000;
const SECURE_NODES = 2000000;
const DIRECT_BUDGET = 12000000;
const PER_VIEW_CAP = 2000000;

// Solve one cube: secure any solution of at most 22 moves on the direct
// view, improve it there, then try the symmetric views (each searched
// for the first strictly shorter solution it holds, so many views can be
// tried inside the budget) until the node budget is spent. Every
// symmetric solution is mapped back and verified against the original
// cube before it is accepted.
function solveCube(cube: Cube): { moves: number[]; nodes: number } {
  let spent = 0;
  const secured = search(cube, 22, SECURE_NODES, true, 0);
  spent += secured.nodes;
  let best: number[] | null = secured.moves;
  let minD1 = secured.firstD1 ?? 0;
  if (best === null) {
    const retry = search(cube, 22, Math.min(DIRECT_BUDGET, NODES_PER_CUBE - spent), false, 0);
    spent += retry.nodes;
    best = retry.moves;
    minD1 = retry.firstD1 ?? 0;
  }
  if (best !== null && best.length > 14) {
    const imp = search(cube, best.length - 1, Math.min(DIRECT_BUDGET, NODES_PER_CUBE - spent), false, minD1);
    spent += imp.nodes;
    if (imp.moves !== null) best = imp.moves;
  }
  for (const sym of SYMS) {
    if (sym.isIdentity) continue;
    if (best === null || best.length <= 14) break;
    if (spent >= NODES_PER_CUBE) break;
    const tc = Cube.fromFacelets(sym.transform(cube.toFacelets()));
    if (tc === null) continue;
    const cap = Math.min(PER_VIEW_CAP, NODES_PER_CUBE - spent);
    const r = search(tc, best.length - 1, cap, true, 0);
    spent += r.nodes;
    if (r.moves !== null) {
      const mapped = r.moves.map((m) => sym.invMoveMap[m]);
      const check = cube.clone();
      check.apply(mapped);
      if (check.isSolved() && mapped.length < best.length) best = mapped;
    }
  }
  return { moves: best ?? [], nodes: spent };
}

const SYMS: Sym[] = buildSymmetries();

// ---------------------------------------------------------------- driver

const IN = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUT = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

buildMoveTables();
buildPruneTables();

for (const id of readdirSync(IN).sort()) {
  const cube = Cube.fromFacelets(readFileSync(join(IN, id, 'cube.txt'), 'utf8').trim());
  let moves: number[] = [];
  if (cube !== null) {
    const solved = solveCube(cube);
    moves = solved.moves;
    // Safety net: never emit a solution that does not solve the cube.
    const check = cube.clone();
    check.apply(moves);
    if (!check.isSolved()) moves = [];
  }
  mkdirSync(join(OUT, id), { recursive: true });
  writeFileSync(join(OUT, id, 'solution.txt'), (moves.length ? moves.map(moveName).join(' ') : '') + '\n');
}
