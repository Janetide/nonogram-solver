// Nonogram solver for make.fun nonogram-solver-01-run-20261202.
// Written from scratch.
//
// Method: exact line solving by forward/backward placement DP, constraint
// propagation over rows and columns, probing, depth-first search, and — for
// the large puzzles, where line solving and probing alone settle almost
// nothing — loopy belief propagation over the row/column factors. BP gives a
// marginal per cell; cells it is extremely sure about are fixed (decimation),
// then BP is run again on the reduced grid, and the small remaining core is
// finished by a depth-first search ordered by the fresh marginals. If a
// decimation ever contradicts, the solver falls back to a BP-ordered search
// on the undecimated grid.
//
// Determinism: work is budgeted by counted line solves, never by the wall
// clock; BP runs a fixed number of iterations. No randomness, no environment
// reads, no time reads. Paths are string literals. /output is only created
// inside and written to, never removed.
//
// Node 22, built-in modules only. Run as: node /bot/main.ts
//   reads  /input/<id>/puzzle.txt
//   writes /output/<id>/solution.txt

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const UNKNOWN = 0;
const FILLED = 1;
const EMPTY = 2;

const INPUT_DIR = "/input";
const OUTPUT_DIR = "/output";

/** Puzzles this large skip the probe/search phases: BP handles them. */
const BP_DIRECT_SIZE = 55;
/** BP iterations per run (fixed: determinism). */
const BP_ITERS = 100;
/** BP iterations for the fresh run on the decimated core. */
const BP_CORE_ITERS = 40;
/** Decimation threshold: fix a cell only when BP is this sure. */
const DECIMATE_P = 0.999999;

interface Puzzle {
  width: number;
  height: number;
  rows: number[][];
  cols: number[][];
}

type Status = "solved" | "stuck" | "contradiction";

/** Per-puzzle working state: work counter, budget, and reused scratch buffers. */
interface Ctx {
  work: number;
  budget: number;
  exhausted: boolean;
  emp: Int32Array;
  fil: Int32Array;
  fwd: Uint8Array;
  bwd: Uint8Array;
  fillMark: Int32Array;
  canE: Uint8Array;
  rowBuf: Int8Array;
  rowOut: Int8Array;
  colBuf: Int8Array;
  colOut: Int8Array;
  rowDirty: Uint8Array;
  colDirty: Uint8Array;
}

function makeCtx(p: Puzzle, budget: number): Ctx {
  const maxL = Math.max(p.width, p.height);
  let maxK = 0;
  for (const c of p.rows) if (c.length > maxK) maxK = c.length;
  for (const c of p.cols) if (c.length > maxK) maxK = c.length;
  return {
    work: 0,
    budget,
    exhausted: false,
    emp: new Int32Array(maxL + 1),
    fil: new Int32Array(maxL + 1),
    fwd: new Uint8Array((maxK + 1) * (maxL + 1)),
    bwd: new Uint8Array((maxK + 1) * (maxL + 2)),
    fillMark: new Int32Array(maxL + 1),
    canE: new Uint8Array(maxL),
    rowBuf: new Int8Array(p.width),
    rowOut: new Int8Array(p.width),
    colBuf: new Int8Array(p.height),
    colOut: new Int8Array(p.height),
    rowDirty: new Uint8Array(p.height),
    colDirty: new Uint8Array(p.width),
  };
}

/** Grant the current phase `n` more line solves (resets the exhausted flag). */
function allow(ctx: Ctx, n: number): void {
  ctx.budget = ctx.work + n;
  ctx.exhausted = false;
}

/**
 * Solve one line exactly: `line` (UNKNOWN/FILLED/EMPTY) against `clue`.
 * Writes into `out` every cell all consistent placements agree on.
 * Returns false when no placement fits the known cells (contradiction).
 *
 * fwd[j][i]: blocks 0..j-1 fit inside cells [0, i).
 * bwd[j][i]: blocks j..k-1 fit inside cells [i, L).
 * A cell may be empty when some split leaves it out; it may be filled when
 * some valid placement of a block covers it.
 */
function solveLine(line: Int8Array, clue: number[], out: Int8Array, ctx: Ctx): boolean {
  const L = line.length;
  const k = clue.length;
  const emp = ctx.emp;
  const fil = ctx.fil;
  const fwd = ctx.fwd;
  const bwd = ctx.bwd;
  const fillMark = ctx.fillMark;
  const canE = ctx.canE;
  for (let i = 0; i < L; i++) {
    emp[i + 1] = emp[i] + (line[i] === EMPTY ? 1 : 0);
    fil[i + 1] = fil[i] + (line[i] === FILLED ? 1 : 0);
  }
  const noEmpty = (a: number, b: number): boolean => emp[b] - emp[a] === 0;
  const noFilled = (a: number, b: number): boolean => fil[b] - fil[a] === 0;
  const W1 = L + 1;
  for (let i = 0; i <= L; i++) fwd[i] = noFilled(0, i) ? 1 : 0;
  for (let j = 1; j <= k; j++) {
    const len = clue[j - 1];
    const base = j * W1;
    const prev = (j - 1) * W1;
    fwd[base] = 0;
    for (let i = 1; i <= L; i++) {
      let ok = fwd[base + i - 1] === 1 && line[i - 1] !== FILLED;
      if (!ok) {
        const s = i - len;
        if (s >= 0 && noEmpty(s, i)) {
          if (j === 1) ok = fwd[s] === 1;
          else ok = s >= 1 && line[s - 1] !== FILLED && fwd[prev + s - 1] === 1;
        }
      }
      fwd[base + i] = ok ? 1 : 0;
    }
  }
  if (fwd[k * W1 + L] !== 1) return false;
  const W2 = L + 2;
  const bk = k * W2;
  for (let i = 0; i <= L; i++) bwd[bk + i] = noFilled(i, L) ? 1 : 0;
  for (let j = k - 1; j >= 0; j--) {
    const len = clue[j];
    const base = j * W2;
    const next = (j + 1) * W2;
    bwd[base + L] = 0;
    for (let i = L - 1; i >= 0; i--) {
      let ok = line[i] !== FILLED && bwd[base + i + 1] === 1;
      if (!ok) {
        const e = i + len;
        if (e <= L && noEmpty(i, e)) {
          if (j === k - 1) ok = bwd[bk + e] === 1;
          else ok = e < L && line[e] !== FILLED && bwd[next + e + 1] === 1;
        }
      }
      bwd[base + i] = ok ? 1 : 0;
    }
  }
  for (let c = 0; c < L; c++) {
    let e = 0;
    for (let j = 0; j <= k; j++) {
      if (fwd[j * W1 + c] === 1 && bwd[j * W2 + c + 1] === 1) {
        e = 1;
        break;
      }
    }
    canE[c] = e;
  }
  for (let i = 0; i <= L; i++) fillMark[i] = 0;
  for (let j = 0; j < k; j++) {
    const len = clue[j];
    for (let s = 0; s + len <= L; s++) {
      if (!noEmpty(s, s + len)) continue;
      let left: boolean;
      if (j === 0) left = fwd[s] === 1;
      else left = s >= 1 && line[s - 1] !== FILLED && fwd[j * W1 + s - 1] === 1;
      if (!left) continue;
      const e = s + len;
      let right: boolean;
      if (j === k - 1) right = bwd[k * W2 + e] === 1;
      else right = e < L && line[e] !== FILLED && bwd[(j + 1) * W2 + e + 1] === 1;
      if (!right) continue;
      fillMark[s]++;
      fillMark[e]--;
    }
  }
  let run = 0;
  for (let c = 0; c < L; c++) {
    run += fillMark[c];
    const f = run > 0;
    const e = canE[c] === 1;
    if (!f && !e) return false;
    if (line[c] === FILLED) {
      if (!f) return false;
      out[c] = FILLED;
    } else if (line[c] === EMPTY) {
      if (!e) return false;
      out[c] = EMPTY;
    } else {
      out[c] = f && e ? UNKNOWN : f ? FILLED : EMPTY;
    }
  }
  return true;
}

/** Whether a fully known line's filled blocks equal its clue. */
function lineMatches(cells: Int8Array, clue: number[]): boolean {
  const got: number[] = [];
  let run = 0;
  for (let i = 0; i < cells.length; i++) {
    if (cells[i] === FILLED) run++;
    else if (run > 0) {
      got.push(run);
      run = 0;
    }
  }
  if (run > 0) got.push(run);
  if (got.length !== clue.length) return false;
  for (let i = 0; i < got.length; i++) if (got[i] !== clue[i]) return false;
  return true;
}

/** Whether a grid with no unknown cell satisfies every clue. */
function verifyGrid(p: Puzzle, grid: Int8Array, ctx: Ctx): boolean {
  const W = p.width;
  const H = p.height;
  for (let y = 0; y < H; y++) {
    if (!lineMatches(grid.subarray(y * W, (y + 1) * W), p.rows[y])) return false;
  }
  for (let x = 0; x < W; x++) {
    for (let y = 0; y < H; y++) ctx.colBuf[y] = grid[y * W + x];
    if (!lineMatches(ctx.colBuf, p.cols[x])) return false;
  }
  return true;
}

/**
 * Line solving to a fixed point, in place on `grid`.
 * seedRow/seedCol < 0 starts from every line dirty; otherwise only that
 * row and column start dirty (a trial). Counts line solves as work and
 * stops at the budget, reporting "stuck" with ctx.exhausted set.
 */
function propagate(p: Puzzle, grid: Int8Array, ctx: Ctx, seedRow: number, seedCol: number): Status {
  const W = p.width;
  const H = p.height;
  const rowDirty = ctx.rowDirty;
  const colDirty = ctx.colDirty;
  rowDirty.fill(0);
  colDirty.fill(0);
  if (seedRow < 0) {
    rowDirty.fill(1);
    colDirty.fill(1);
  } else {
    rowDirty[seedRow] = 1;
    colDirty[seedCol] = 1;
  }
  for (let more = true; more; ) {
    more = false;
    for (let y = 0; y < H; y++) {
      if (!rowDirty[y]) continue;
      rowDirty[y] = 0;
      let unknown = 0;
      for (let x = 0; x < W; x++) {
        ctx.rowBuf[x] = grid[y * W + x];
        if (ctx.rowBuf[x] === UNKNOWN) unknown++;
      }
      if (unknown === 0) continue;
      if (ctx.work >= ctx.budget) {
        ctx.exhausted = true;
        return "stuck";
      }
      ctx.work++;
      if (!solveLine(ctx.rowBuf, p.rows[y], ctx.rowOut, ctx)) return "contradiction";
      for (let x = 0; x < W; x++) {
        if (ctx.rowOut[x] !== ctx.rowBuf[x]) {
          grid[y * W + x] = ctx.rowOut[x];
          colDirty[x] = 1;
          more = true;
        }
      }
    }
    for (let x = 0; x < W; x++) {
      if (!colDirty[x]) continue;
      colDirty[x] = 0;
      let unknown = 0;
      for (let y = 0; y < H; y++) {
        ctx.colBuf[y] = grid[y * W + x];
        if (ctx.colBuf[y] === UNKNOWN) unknown++;
      }
      if (unknown === 0) continue;
      if (ctx.work >= ctx.budget) {
        ctx.exhausted = true;
        return "stuck";
      }
      ctx.work++;
      if (!solveLine(ctx.colBuf, p.cols[x], ctx.colOut, ctx)) return "contradiction";
      for (let y = 0; y < H; y++) {
        if (ctx.colOut[y] !== ctx.colBuf[y]) {
          grid[y * W + x] = ctx.colOut[y];
          rowDirty[y] = 1;
          more = true;
        }
      }
    }
  }
  for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) return "stuck";
  return verifyGrid(p, grid, ctx) ? "solved" : "contradiction";
}

/**
 * One probing pass over a stuck grid: every unknown cell tried both ways
 * with propagation. A value that contradicts is ruled out; cells both
 * trials agree on are set. Returns whether the pass changed the grid.
 */
function probePass(p: Puzzle, grid: Int8Array, ctx: Ctx): { status: Status; changed: boolean } {
  const W = p.width;
  let changed = false;
  for (let cell = 0; cell < grid.length; cell++) {
    if (ctx.exhausted) return { status: "stuck", changed };
    if (grid[cell] !== UNKNOWN) continue;
    const y = (cell / W) | 0;
    const x = cell % W;
    let fGrid: Int8Array | null = null;
    let eGrid: Int8Array | null = null;
    let fStatus: Status;
    let eStatus: Status;
    const gf = grid.slice();
    gf[cell] = FILLED;
    fStatus = propagate(p, gf, ctx, y, x);
    if (fStatus === "solved") {
      grid.set(gf);
      return { status: "solved", changed: true };
    }
    if (fStatus === "stuck") fGrid = gf;
    const ge = grid.slice();
    ge[cell] = EMPTY;
    eStatus = propagate(p, ge, ctx, y, x);
    if (eStatus === "solved") {
      grid.set(ge);
      return { status: "solved", changed: true };
    }
    if (eStatus === "stuck") eGrid = ge;
    if (fStatus === "contradiction" && eStatus === "contradiction") {
      return { status: "contradiction", changed };
    }
    if (fStatus === "contradiction") {
      grid[cell] = EMPTY;
      changed = true;
      continue;
    }
    if (eStatus === "contradiction") {
      grid[cell] = FILLED;
      changed = true;
      continue;
    }
    if (fGrid !== null && eGrid !== null) {
      for (let i = 0; i < grid.length; i++) {
        if (grid[i] === UNKNOWN && fGrid[i] !== UNKNOWN && fGrid[i] === eGrid[i]) {
          grid[i] = fGrid[i];
          changed = true;
        }
      }
    }
  }
  if (changed) {
    const st = propagate(p, grid, ctx, -1, -1);
    if (st !== "stuck") return { status: st, changed: true };
  }
  return { status: "stuck", changed };
}

/** Probing passes until one moves nothing (or the budget runs out). */
function probe(p: Puzzle, grid: Int8Array, ctx: Ctx, maxPasses: number): Status {
  for (let pass = 0; pass < maxPasses; pass++) {
    const r = probePass(p, grid, ctx);
    if (r.status !== "stuck") return r.status;
    if (!r.changed || ctx.exhausted) return "stuck";
  }
  return "stuck";
}

/** Branch cell: first unknown cell of the line (row or column) with the fewest unknown cells. */
function chooseBranch(p: Puzzle, grid: Int8Array): number {
  const W = p.width;
  const H = p.height;
  let best = -1;
  let bestCount = Infinity;
  for (let y = 0; y < H; y++) {
    let n = 0;
    let first = -1;
    for (let x = 0; x < W; x++) {
      if (grid[y * W + x] === UNKNOWN) {
        n++;
        if (first < 0) first = y * W + x;
      }
    }
    if (n > 0 && n < bestCount) {
      bestCount = n;
      best = first;
    }
  }
  for (let x = 0; x < W; x++) {
    let n = 0;
    let first = -1;
    for (let y = 0; y < H; y++) {
      if (grid[y * W + x] === UNKNOWN) {
        n++;
        if (first < 0) first = y * W + x;
      }
    }
    if (n > 0 && n < bestCount) {
      bestCount = n;
      best = first;
    }
  }
  return best;
}

interface Frame {
  grid: Int8Array;
  cell: number;
  tried: number;
  probed: boolean;
}

/**
 * Iterative depth-first search over propagated grids. At every node the grid
 * is probed first (each unknown cell tried both ways): probing at the node is
 * what keeps the tree small on the medium puzzles. Returns a solution or null.
 */
function search(p: Puzzle, start: Int8Array, ctx: Ctx): Int8Array | null {
  const stack: Frame[] = [{ grid: start, cell: -1, tried: 0, probed: true }];
  while (stack.length > 0) {
    if (ctx.exhausted) return null;
    const f = stack[stack.length - 1];
    if (!f.probed) {
      f.probed = true;
      const st = probe(p, f.grid, ctx, 100);
      if (st === "solved") return f.grid;
      if (st === "contradiction") {
        stack.pop();
        continue;
      }
      if (ctx.exhausted) return null;
    }
    if (f.cell === -1) {
      const cell = chooseBranch(p, f.grid);
      if (cell === -1) return f.grid;
      f.cell = cell;
      f.tried = 0;
    }
    if (f.tried < 2) {
      const v = f.tried === 0 ? FILLED : EMPTY;
      f.tried++;
      const g = f.grid.slice();
      g[f.cell] = v;
      const st = propagate(p, g, ctx, (f.cell / p.width) | 0, f.cell % p.width);
      if (st === "solved") return g;
      if (st === "stuck") stack.push({ grid: g, cell: -1, tried: 0, probed: false });
    } else {
      stack.pop();
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Belief propagation over the row/column factors, in log space.
// ---------------------------------------------------------------------------

const NEG_INF = -1e100;

function logSumExp2(a: number, b: number): number {
  if (a === NEG_INF) return b;
  if (b === NEG_INF) return a;
  const m = Math.max(a, b);
  return m + Math.log(Math.exp(a - m) + Math.exp(b - m));
}

/**
 * Posterior log-odds per cell for one line, given the incoming log-odds `w`
 * (one per cell, from the perpendicular factors) and the known cells.
 * Weighted forward/backward placement DP: each placement's weight is the
 * product of its cells' weights (filled: exp(w), empty: 1), forced cells
 * zeroing out the placements that disagree with them.
 */
function linePosteriors(line: Int8Array, clue: number[], w: Float64Array): Float64Array {
  const L = line.length;
  const k = clue.length;
  const lf = new Float64Array(L);
  const le = new Float64Array(L);
  for (let i = 0; i < L; i++) {
    if (line[i] === FILLED) {
      lf[i] = 0;
      le[i] = NEG_INF;
    } else if (line[i] === EMPTY) {
      lf[i] = NEG_INF;
      le[i] = 0;
    } else {
      lf[i] = w[i];
      le[i] = 0;
    }
  }
  const sumLf = new Float64Array(L + 1);
  const sumLe = new Float64Array(L + 1);
  for (let i = 0; i < L; i++) {
    sumLf[i + 1] = sumLf[i] + lf[i];
    sumLe[i + 1] = sumLe[i] + le[i];
  }
  const W1 = L + 1;
  const F = new Float64Array((k + 1) * W1).fill(NEG_INF);
  for (let i = 0; i <= L; i++) F[i] = sumLe[i];
  for (let j = 1; j <= k; j++) {
    const len = clue[j - 1];
    const base = j * W1;
    const prev = (j - 1) * W1;
    for (let i = 1; i <= L; i++) {
      let v = F[base + i - 1] === NEG_INF || le[i - 1] === NEG_INF ? NEG_INF : F[base + i - 1] + le[i - 1];
      const s = i - len;
      if (s >= 0) {
        const bw = sumLf[i] - sumLf[s];
        if (bw > NEG_INF / 2) {
          let pre: number;
          if (j === 1) pre = F[s];
          else pre = s >= 1 && le[s - 1] > NEG_INF / 2 ? F[prev + s - 1] + le[s - 1] : NEG_INF;
          if (pre > NEG_INF / 2) v = logSumExp2(v, pre + bw);
        }
      }
      F[base + i] = v;
    }
  }
  const W2 = L + 2;
  const B = new Float64Array((k + 1) * W2).fill(NEG_INF);
  const bk = k * W2;
  for (let i = 0; i <= L; i++) B[bk + i] = sumLe[L] - sumLe[i];
  for (let j = k - 1; j >= 0; j--) {
    const len = clue[j];
    const base = j * W2;
    const next = (j + 1) * W2;
    for (let i = L - 1; i >= 0; i--) {
      let v = B[base + i + 1] === NEG_INF || le[i] === NEG_INF ? NEG_INF : B[base + i + 1] + le[i];
      const e = i + len;
      if (e <= L) {
        const bw = sumLf[e] - sumLf[i];
        if (bw > NEG_INF / 2) {
          let suf: number;
          if (j === k - 1) suf = B[bk + e];
          else suf = e < L && le[e] > NEG_INF / 2 ? B[next + e + 1] + le[e] : NEG_INF;
          if (suf > NEG_INF / 2) v = logSumExp2(v, bw + suf);
        }
      }
      B[base + i] = v;
    }
  }
  const out = new Float64Array(L);
  for (let c = 0; c < L; c++) {
    let lwE = NEG_INF;
    for (let j = 0; j <= k; j++) {
      const a = F[j * W1 + c];
      const b = B[j * W2 + c + 1];
      if (a > NEG_INF / 2 && b > NEG_INF / 2 && le[c] > NEG_INF / 2) lwE = logSumExp2(lwE, a + le[c] + b);
    }
    let lwF = NEG_INF;
    for (let j = 0; j < k; j++) {
      const len = clue[j];
      for (let s = Math.max(0, c - len + 1); s <= c && s + len <= L; s++) {
        const e = s + len;
        const bw = sumLf[e] - sumLf[s];
        if (bw <= NEG_INF / 2) continue;
        let pre: number;
        if (j === 0) pre = F[s];
        else pre = s >= 1 && le[s - 1] > NEG_INF / 2 ? F[j * W1 + s - 1] + le[s - 1] : NEG_INF;
        if (pre <= NEG_INF / 2) continue;
        let suf: number;
        if (j === k - 1) suf = B[k * W2 + e];
        else suf = e < L && le[e] > NEG_INF / 2 ? B[(j + 1) * W2 + e + 1] + le[e] : NEG_INF;
        if (suf <= NEG_INF / 2) continue;
        lwF = logSumExp2(lwF, pre + bw + suf);
      }
    }
    out[c] = lwF - lwE;
  }
  return out;
}

/**
 * Loopy belief propagation, a fixed number of iterations with damping.
 * Returns the row and column messages (log-odds) per cell; the total belief
 * of a cell is rowMsg + colMsg. Deterministic: fixed iteration count, no
 * randomness, no clock.
 */
function runBP(p: Puzzle, grid: Int8Array, iters: number): { rowMsg: Float64Array; colMsg: Float64Array } {
  const W = p.width;
  const H = p.height;
  const rowMsg = new Float64Array(W * H);
  const colMsg = new Float64Array(W * H);
  const wBuf = new Float64Array(Math.max(W, H));
  const line = new Int8Array(Math.max(W, H));
  const clamp = (v: number): number => Math.max(-25, Math.min(25, v));
  for (let it = 0; it < iters; it++) {
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        line[x] = grid[y * W + x];
        wBuf[x] = colMsg[y * W + x];
      }
      const post = linePosteriors(line.subarray(0, W), p.rows[y], wBuf.subarray(0, W));
      for (let x = 0; x < W; x++) {
        const ext = clamp(post[x] - colMsg[y * W + x]);
        rowMsg[y * W + x] = clamp(0.5 * rowMsg[y * W + x] + 0.5 * ext);
      }
    }
    for (let x = 0; x < W; x++) {
      for (let y = 0; y < H; y++) {
        line[y] = grid[y * W + x];
        wBuf[y] = rowMsg[y * W + x];
      }
      const post = linePosteriors(line.subarray(0, H), p.cols[x], wBuf.subarray(0, H));
      for (let y = 0; y < H; y++) {
        const ext = clamp(post[y] - rowMsg[y * W + x]);
        colMsg[y * W + x] = clamp(0.5 * colMsg[y * W + x] + 0.5 * ext);
      }
    }
  }
  return { rowMsg, colMsg };
}

interface BpFrame {
  grid: Int8Array;
  cell: number;
  tried: number;
}

/**
 * Depth-first search over propagated grids, branching on unknown cells in
 * BP-confidence order (most confident first) and trying each cell's
 * BP-preferred value first. The order and preferences come from one BP run
 * (passed in as rowMsg/colMsg) and stay fixed for the search.
 */
function bpSearchOrdered(
  p: Puzzle,
  start: Int8Array,
  ctx: Ctx,
  rowMsg: Float64Array,
  colMsg: Float64Array,
): Int8Array | null {
  const order: number[] = [];
  const pref = new Int8Array(p.width * p.height);
  for (let i = 0; i < start.length; i++) {
    if (start[i] !== UNKNOWN) continue;
    const tot = rowMsg[i] + colMsg[i];
    order.push(i);
    pref[i] = tot >= 0 ? FILLED : EMPTY;
  }
  order.sort((a, b) => {
    const da = Math.abs(rowMsg[a] + colMsg[a]);
    const db = Math.abs(rowMsg[b] + colMsg[b]);
    if (db !== da) return db - da;
    return a - b;
  });
  const stack: BpFrame[] = [{ grid: start, cell: -1, tried: 0 }];
  while (stack.length > 0) {
    if (ctx.exhausted) return null;
    const f = stack[stack.length - 1];
    if (f.cell === -1) {
      let cell = -1;
      for (const c of order) {
        if (f.grid[c] === UNKNOWN) {
          cell = c;
          break;
        }
      }
      if (cell === -1) return f.grid;
      f.cell = cell;
      f.tried = 0;
    }
    if (f.tried < 2) {
      const v = f.tried === 0 ? pref[f.cell] : pref[f.cell] === FILLED ? EMPTY : FILLED;
      f.tried++;
      const g = f.grid.slice();
      g[f.cell] = v;
      const st = propagate(p, g, ctx, (f.cell / p.width) | 0, f.cell % p.width);
      if (st === "solved") return g;
      if (st === "stuck") stack.push({ grid: g, cell: -1, tried: 0 });
    } else {
      stack.pop();
    }
  }
  return null;
}

/**
 * Solve one puzzle; on failure returns the best partial grid found (unknowns
 * become '.' on output, a valid answer worth 0 for that instance).
 *
 * Phases, each with its own work allowance (line solves), so a hard puzzle
 * can never eat the set's whole wall budget:
 *   1. propagate
 *   2. probe (skipped for the largest puzzles: it settles almost nothing
 *      there, and BP is the tool for them)
 *   3. search with probing at every node (skipped for the largest puzzles)
 *   4. BP: decimate the cells BP is extremely sure about, propagate, probe,
 *      then a BP-ordered search on the small remaining core; if the
 *      decimation ever contradicts, fall back to a BP-ordered search on the
 *      undecimated grid.
 */
function solvePuzzle(p: Puzzle): Int8Array {
  const big = Math.max(p.width, p.height) >= BP_DIRECT_SIZE;
  const ctx = makeCtx(p, 0);
  const grid = new Int8Array(p.width * p.height);
  allow(ctx, 1000);
  let st = propagate(p, grid, ctx, -1, -1);
  if (st === "solved") return grid;
  if (!big) {
    if (st === "stuck" && !ctx.exhausted) {
      allow(ctx, 150000);
      st = probe(p, grid, ctx, 100);
      if (st === "solved") return grid;
    }
    if (st === "stuck" && !ctx.exhausted) {
      allow(ctx, 60000);
      const sol = search(p, grid, ctx);
      if (sol !== null) return sol;
    }
  }
  if (st !== "stuck") return grid;
  // BP phase.
  const saved = grid.slice();
  const { rowMsg, colMsg } = runBP(p, grid, BP_ITERS);
  allow(ctx, 50000);
  let badDecimation = false;
  for (let i = 0; i < grid.length; i++) {
    if (grid[i] !== UNKNOWN) continue;
    const tot = rowMsg[i] + colMsg[i];
    const pr = 1 / (1 + Math.exp(-tot));
    if (pr > DECIMATE_P) grid[i] = FILLED;
    else if (pr < 1 - DECIMATE_P) grid[i] = EMPTY;
  }
  st = propagate(p, grid, ctx, -1, -1);
  if (st === "solved") return grid;
  if (st === "contradiction") {
    badDecimation = true;
  } else if (st === "stuck" && !ctx.exhausted) {
    st = probe(p, grid, ctx, 100);
    if (st === "solved") return grid;
    if (st === "contradiction") badDecimation = true;
  }
  if (!badDecimation && st === "stuck") {
    // Fresh inference on the reduced grid: the first run's marginals are
    // spent on the decimated cells, and the remaining core needs its own.
    // Either ordering can be the right one on a given puzzle, so try the
    // fresh one first and the original one second.
    const fresh = runBP(p, grid, BP_CORE_ITERS);
    allow(ctx, 150000);
    let sol = bpSearchOrdered(p, grid, ctx, fresh.rowMsg, fresh.colMsg);
    if (sol !== null) return sol;
    allow(ctx, 150000);
    sol = bpSearchOrdered(p, grid, ctx, rowMsg, colMsg);
    if (sol !== null) return sol;
  }
  if (badDecimation) {
    allow(ctx, 150000);
    const sol = bpSearchOrdered(p, saved, ctx, rowMsg, colMsg);
    if (sol !== null) return sol;
  }
  return badDecimation ? saved : grid;
}

function parsePuzzle(text: string): Puzzle {
  const lines = text.trim().split("\n");
  const [width, height] = lines[0].split(" ").map(Number);
  const clue = (l: string): number[] => (l.trim() === "0" ? [] : l.trim().split(" ").map(Number));
  const rows = lines.slice(1, 1 + height).map(clue);
  const cols = lines.slice(1 + height, 1 + height + width).map(clue);
  return { width, height, rows, cols };
}

function gridText(p: Puzzle, grid: Int8Array): string {
  const W = p.width;
  const H = p.height;
  const lines: string[] = [];
  for (let y = 0; y < H; y++) {
    let s = "";
    for (let x = 0; x < W; x++) s += grid[y * W + x] === FILLED ? "#" : ".";
    lines.push(s);
  }
  return lines.join("\n") + "\n";
}

for (const id of readdirSync(INPUT_DIR).sort()) {
  const text = readFileSync(join(INPUT_DIR, id, "puzzle.txt"), "utf8");
  const puzzle = parsePuzzle(text);
  const grid = solvePuzzle(puzzle);
  mkdirSync(join(OUTPUT_DIR, id), { recursive: true });
  writeFileSync(join(OUTPUT_DIR, id, "solution.txt"), gridText(puzzle, grid));
}
