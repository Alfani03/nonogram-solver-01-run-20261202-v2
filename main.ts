// Nonogram solver for make.fun nonogram-solver-01-run-20261202.
// SPDX-License-Identifier: MIT
// One program answers all 10 instances of a set in a single run.
// Method: exact DP line solving to a fixed point, then depth-first search
// branching on whole lines (the most constrained line's placements first,
// falling back to a single cell when a line has too many placements).
// All budgets are counted in work (line solves / search nodes), never in
// wall-clock time, so two executions on the same set write identical bytes.
// Input:  /input/<id>/puzzle.txt  ("W H", H row clues, W column clues;
//         an empty line's clue is "0").
// Output: /output/<id>/solution.txt ("#" filled, "." empty, one row a line).
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const UNKNOWN = 0;
const FILLED = 1;
const EMPTY = 2;

type Clue = number[];
type Puzzle = { width: number; height: number; rows: Clue[]; cols: Clue[] };

// Work budget, counted in line solves. A line solve is the unit of work:
// propagation and search both pay for every line they solve, so the total
// work of a puzzle is bounded no matter how the search tree grows.
class Budget {
  work = 0;
  limit: number;
  out = false;
  constructor(limit: number) { this.limit = limit; }
  spend(n: number): boolean {
    this.work += n;
    if (this.work > this.limit) { this.out = true; return false; }
    return true;
  }
}

// Scratch buffers reused by every line solve of one puzzle, so the hot
// loop never allocates. Sized for the longest line and the longest clue.
class LineSolver {
  fwd: Uint8Array;
  bwd: Uint8Array;
  emptyPref: Int32Array;
  filledPref: Int32Array;
  canEmpty: Uint8Array;
  fillMark: Int32Array;
  maxL: number;
  maxK: number;
  constructor(maxL: number, maxK: number) {
    this.maxL = maxL;
    this.maxK = maxK;
    this.fwd = new Uint8Array((maxK + 1) * (maxL + 1));
    this.bwd = new Uint8Array((maxK + 1) * (maxL + 2));
    this.emptyPref = new Int32Array(maxL + 1);
    this.filledPref = new Int32Array(maxL + 1);
    this.canEmpty = new Uint8Array(maxL);
    this.fillMark = new Int32Array(maxL + 1);
  }

  // Solve one line exactly. `line` holds the current cells, `clue` the
  // block lengths. Writes the cells every consistent placement agrees on
  // into `out` and returns true, or false when no placement fits.
  solve(line: Int8Array, clue: Clue, out: Int8Array): boolean {
    const L = line.length;
    const k = clue.length;
    // The buffers are reused across lines, so clear the region this call
    // uses first: the DP recurrences read fwd[j][0] and bwd[j][L] /
    // bwd[j][L+1], which no loop writes, and a stale 1 there would invent
    // placements that do not exist (or hide real ones).
    const W1 = L + 1;
    const W2 = L + 2;
    const fwd = this.fwd;
    const bwd = this.bwd;
    fwd.fill(0, 0, (k + 1) * W1);
    bwd.fill(0, 0, (k + 1) * W2);
    const emptyPref = this.emptyPref;
    const filledPref = this.filledPref;
    emptyPref[0] = 0;
    filledPref[0] = 0;
    for (let i = 0; i < L; i++) {
      emptyPref[i + 1] = emptyPref[i] + (line[i] === EMPTY ? 1 : 0);
      filledPref[i + 1] = filledPref[i] + (line[i] === FILLED ? 1 : 0);
    }
    const noEmpty = (a: number, b: number): boolean => emptyPref[b] - emptyPref[a] === 0;
    const noFilled = (a: number, b: number): boolean => filledPref[b] - filledPref[a] === 0;
    // fwd[j][i]: first j blocks fit in the first i cells.
    for (let i = 0; i <= L; i++) fwd[i] = noFilled(0, i) ? 1 : 0;
    for (let j = 1; j <= k; j++) {
      const len = clue[j - 1]!;
      const base = j * W1;
      const prev = (j - 1) * W1;
      for (let i = 1; i <= L; i++) {
        let ok = fwd[base + i - 1] === 1 && line[i - 1] !== FILLED;
        const s = i - len;
        if (!ok && s >= 0 && noEmpty(s, i)) {
          if (j === 1) ok = fwd[s] === 1;
          else ok = s >= 1 && line[s - 1] !== FILLED && fwd[prev + s - 1] === 1;
        }
        fwd[base + i] = ok ? 1 : 0;
      }
    }
    if (fwd[k * W1 + L] !== 1) return false;
    // bwd[j][i]: blocks j..k-1 fit in cells [i, L).
    for (let i = 0; i <= L; i++) bwd[k * W2 + i] = noFilled(i, L) ? 1 : 0;
    for (let j = k - 1; j >= 0; j--) {
      const len = clue[j]!;
      const base = j * W2;
      const next = (j + 1) * W2;
      for (let i = L - 1; i >= 0; i--) {
        let ok = line[i] !== FILLED && bwd[base + i + 1] === 1;
        const e = i + len;
        if (!ok && e <= L && noEmpty(i, e)) {
          if (j === k - 1) ok = bwd[k * W2 + e] === 1;
          else ok = e < L && line[e] !== FILLED && bwd[next + e + 1] === 1;
        }
        bwd[base + i] = ok ? 1 : 0;
      }
    }
    const canEmpty = this.canEmpty;
    const fillMark = this.fillMark;
    for (let c = 0; c < L; c++) { canEmpty[c] = 0; fillMark[c] = 0; }
    fillMark[L] = 0;
    for (let c = 0; c < L; c++) {
      if (line[c] === FILLED) continue;
      for (let j = 0; j <= k; j++) {
        if (fwd[j * W1 + c] === 1 && bwd[j * W2 + c + 1] === 1) { canEmpty[c] = 1; break; }
      }
    }
    for (let j = 0; j < k; j++) {
      const len = clue[j]!;
      for (let s = 0; s + len <= L; s++) {
        if (!noEmpty(s, s + len)) continue;
        const left = j === 0 ? fwd[s] === 1 : s >= 1 && line[s - 1] !== FILLED && fwd[j * W1 + s - 1] === 1;
        if (!left) continue;
        const e = s + len;
        const right = j === k - 1 ? bwd[k * W2 + e] === 1 : e < L && line[e] !== FILLED && bwd[(j + 1) * W2 + e + 1] === 1;
        if (!right) continue;
        fillMark[s]++;
        fillMark[e]--;
      }
    }
    let run = 0;
    for (let c = 0; c < L; c++) {
      run += fillMark[c];
      const f = run > 0;
      const e = canEmpty[c] === 1;
      if (!f && !e) return false;
      out[c] = f && e ? UNKNOWN : f ? FILLED : EMPTY;
    }
    return true;
  }
}

function parsePuzzle(text: string): Puzzle {
  const lines = text.split('\n').map((s) => s.trim()).filter((s) => s.length > 0);
  const parts = lines[0]!.split(/\s+/).map(Number);
  const width = parts[0]!;
  const height = parts[1]!;
  const readClue = (s: string): Clue => (s === '0' ? [] : s.split(/\s+/).map(Number));
  const rows: Clue[] = [];
  const cols: Clue[] = [];
  for (let y = 0; y < height; y++) rows.push(readClue(lines[1 + y]!));
  for (let x = 0; x < width; x++) cols.push(readClue(lines[1 + height + x]!));
  return { width, height, rows, cols };
}

function cluesMatch(cells: Int8Array, clue: Clue): boolean {
  const got: number[] = [];
  let run = 0;
  for (let i = 0; i < cells.length; i++) {
    if (cells[i] === FILLED) run++;
    else if (run > 0) { got.push(run); run = 0; }
  }
  if (run > 0) got.push(run);
  if (got.length !== clue.length) return false;
  for (let i = 0; i < got.length; i++) if (got[i] !== clue[i]) return false;
  return true;
}

function verify(p: Puzzle, grid: Int8Array): boolean {
  const W = p.width;
  const H = p.height;
  const line = new Int8Array(Math.max(W, H));
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) line[x] = grid[y * W + x];
    line.fill(0, W);
    if (!cluesMatch(line.subarray(0, W), p.rows[y]!)) return false;
  }
  for (let x = 0; x < W; x++) {
    for (let y = 0; y < H; y++) line[y] = grid[y * W + x];
    if (!cluesMatch(line.subarray(0, H), p.cols[x]!)) return false;
  }
  return true;
}

class Solver {
  p: Puzzle;
  ls: LineSolver;
  budget: Budget;
  rowBuf: Int8Array;
  rowOut: Int8Array;
  colBuf: Int8Array;
  colOut: Int8Array;
  nodes = 0;
  constructor(p: Puzzle, budget: Budget) {
    this.p = p;
    this.budget = budget;
    let maxK = 0;
    for (const c of p.rows) maxK = Math.max(maxK, c.length);
    for (const c of p.cols) maxK = Math.max(maxK, c.length);
    this.ls = new LineSolver(Math.max(p.width, p.height), maxK);
    this.rowBuf = new Int8Array(p.width);
    this.rowOut = new Int8Array(p.width);
    this.colBuf = new Int8Array(p.height);
    this.colOut = new Int8Array(p.height);
  }

  // Line solving to a fixed point, in place. Returns 'solved' | 'stuck' |
  // 'contradiction'. 'stuck' also covers an exhausted work budget.
  // `dirtyRows` / `dirtyCols` mark the lines dirty at the start (null for
  // "all lines", the first call on a fresh grid); a trial that changed one
  // cell seeds only its row and column, so a child propagate costs a few
  // line solves instead of a whole pass over the grid. A changed whole
  // line seeds itself plus every line it crosses.
  propagate(grid: Int8Array, dirtyRows: Uint8Array | null = null, dirtyCols: Uint8Array | null = null): string {
    const p = this.p;
    const W = p.width;
    const H = p.height;
    const rowDirty = dirtyRows ?? new Uint8Array(H).fill(1);
    const colDirty = dirtyCols ?? new Uint8Array(W).fill(1);
    for (let more = true; more;) {
      more = false;
      for (let y = 0; y < H; y++) {
        if (!rowDirty[y]) continue;
        rowDirty[y] = 0;
        let unknown = 0;
        for (let x = 0; x < W; x++) {
          this.rowBuf[x] = grid[y * W + x];
          if (this.rowBuf[x] === UNKNOWN) unknown++;
        }
        if (unknown === 0) continue;
        if (!this.budget.spend(1)) return 'stuck';
        if (!this.ls.solve(this.rowBuf, p.rows[y]!, this.rowOut)) return 'contradiction';
        for (let x = 0; x < W; x++) {
          if (this.rowOut[x] !== this.rowBuf[x]) {
            grid[y * W + x] = this.rowOut[x];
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
          this.colBuf[y] = grid[y * W + x];
          if (this.colBuf[y] === UNKNOWN) unknown++;
        }
        if (unknown === 0) continue;
        if (!this.budget.spend(1)) return 'stuck';
        if (!this.ls.solve(this.colBuf, p.cols[x]!, this.colOut)) return 'contradiction';
        for (let y = 0; y < H; y++) {
          if (this.colOut[y] !== this.colBuf[y]) {
            grid[y * W + x] = this.colOut[y];
            rowDirty[y] = 1;
            more = true;
          }
        }
      }
    }
    for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) return 'stuck';
    return verify(p, grid) ? 'solved' : 'contradiction';
  }

  // Count the placements of one line, capped at cap+1 (so a huge count
  // costs the same as a count just over the cap).
  countPlacements(line: Int8Array, clue: Clue, cap: number): number {
    const L = line.length;
    const k = clue.length;
    const emptyPref = new Int32Array(L + 1);
    const filledPref = new Int32Array(L + 1);
    for (let i = 0; i < L; i++) {
      emptyPref[i + 1] = emptyPref[i] + (line[i] === EMPTY ? 1 : 0);
      filledPref[i + 1] = filledPref[i] + (line[i] === FILLED ? 1 : 0);
    }
    const noEmpty = (a: number, b: number): boolean => emptyPref[b] - emptyPref[a] === 0;
    const noFilled = (a: number, b: number): boolean => filledPref[b] - filledPref[a] === 0;
    const W1 = L + 1;
    const dp = new Float64Array((k + 1) * W1);
    for (let i = 0; i <= L; i++) dp[i] = noFilled(0, i) ? 1 : 0;
    for (let j = 1; j <= k; j++) {
      const len = clue[j - 1]!;
      for (let i = 1; i <= L; i++) {
        let v = line[i - 1] !== FILLED ? dp[j * W1 + i - 1] : 0;
        const s = i - len;
        if (s >= 0 && noEmpty(s, i)) {
          if (j === 1) v += dp[s];
          else if (s >= 1 && line[s - 1] !== FILLED) v += dp[(j - 1) * W1 + s - 1];
        }
        dp[j * W1 + i] = Math.min(v, cap + 1);
      }
    }
    return dp[k * W1 + L]!;
  }

  // All placements of one line consistent with its current cells, in
  // left-to-right order, at most `limit` of them. Each placement is a
  // full line of FILLED/EMPTY cells.
  enumeratePlacements(line: Int8Array, clue: Clue, limit: number): Int8Array[] {
    const L = line.length;
    const k = clue.length;
    const out: Int8Array[] = [];
    const cur = new Int8Array(L).fill(EMPTY);
    const gapHasFilled = (a: number, b: number): boolean => {
      for (let i = a; i < b; i++) if (line[i] === FILLED) return true;
      return false;
    };
    const rec = (j: number, pos: number): void => {
      if (out.length >= limit) return;
      if (j === k) {
        if (gapHasFilled(pos, L)) return;
        out.push(cur.slice());
        return;
      }
      const len = clue[j]!;
      let rest = 0;
      for (let t = j + 1; t < k; t++) rest += clue[t]! + 1;
      const maxS = L - len - rest;
      for (let s = pos; s <= maxS; s++) {
        if (gapHasFilled(pos, s)) break;
        let ok = true;
        for (let i = s; i < s + len; i++) if (line[i] === EMPTY) { ok = false; break; }
        if (!ok) continue;
        if (s > 0 && line[s - 1] === FILLED) continue;
        const e = s + len;
        if (j < k - 1 && e < L && line[e] === FILLED) continue;
        for (let i = s; i < e; i++) cur[i] = FILLED;
        rec(j + 1, e + 1);
        for (let i = s; i < e; i++) cur[i] = EMPTY;
        if (out.length >= limit) return;
        // A filled cell at s forces the block to cover it: no later start.
        if (line[s] === FILLED) break;
      }
    };
    rec(0, 0);
    return out;
  }

  // Probing: try every unknown cell both ways (each trial is a cheap
  // seeded propagate). A value that contradicts is ruled out; cells both
  // surviving trials agree on are set. Stops when the probing work cap
  // is spent. Returns 'solved' | 'stuck' | 'contradiction'.
  probe(grid: Int8Array, cap: number): string {
    const p = this.p;
    const W = p.width;
    const startWork = this.budget.work;
    // Loop until a full pass moves nothing, like the reference prober:
    // each pass only sets a few cells, and the cascade needs many passes
    // (three passes left a 44x43 puzzle with 1,260 unknowns; the full
    // loop leaves about two dozen). The work cap is the real bound.
    for (let pass = 0; pass < 20; pass++) {
      let moved = false;
      let probedSinceSet = 0;
      let setsInPass = 0;
      for (let cell = 0; cell < grid.length; cell++) {
        if (grid[cell] !== UNKNOWN) continue;
        if (this.budget.work - startWork > cap || this.budget.out) return 'stuck';
        // Early stop: if probing has set nothing in a long stretch, the
        // remaining cells will not force anything either (this is what
        // happens on the 60-70 puzzles, where probing is wasted work).
        // The stretch must be long: on the 40-50 puzzles the cells that
        // force others can sit far into the scan order.
        if (probedSinceSet > 1500 && setsInPass === 0) return 'stuck';
        probedSinceSet++;
        const y = (cell / W) | 0;
        const x = cell % W;
        const dr = new Uint8Array(p.height);
        const dc = new Uint8Array(W);
        dr[y] = 1;
        dc[x] = 1;
        const gA = grid.slice();
        gA[cell] = FILLED;
        const sA = this.propagate(gA, dr.slice(), dc.slice());
        if (sA === 'solved') { grid.set(gA); return 'solved'; }
        const gB = grid.slice();
        gB[cell] = EMPTY;
        const sB = this.propagate(gB, dr.slice(), dc.slice());
        if (sB === 'solved') { grid.set(gB); return 'solved'; }
        if (sA === 'contradiction' && sB === 'contradiction') return 'contradiction';
        if (sA === 'contradiction') { grid.set(gB); moved = true; setsInPass++; probedSinceSet = 0; }
        else if (sB === 'contradiction') { grid.set(gA); moved = true; setsInPass++; probedSinceSet = 0; }
        else {
          let changed = false;
          for (let i = 0; i < grid.length; i++) {
            if (grid[i] === UNKNOWN && gA[i] !== UNKNOWN && gA[i] === gB[i]) {
              grid[i] = gA[i];
              changed = true;
            }
          }
          if (changed) {
            const st = this.propagate(grid);
            if (st !== 'stuck') return st;
            moved = true;
            setsInPass++;
            probedSinceSet = 0;
          }
        }
      }
      if (!moved) break;
    }
    return 'stuck';
  }

  // Line probing: the most constrained line's placements are tried one
  // by one; placements that contradict are discarded, and the cells every
  // surviving placement agrees on are set. Returns 'solved' | 'stuck' |
  // 'contradiction'.
  lineProbe(grid: Int8Array, cap: number): string {
    const p = this.p;
    const W = p.width;
    const H = p.height;
    const startWork = this.budget.work;
    for (let round = 0; round < 5; round++) {
      if (this.budget.work - startWork > cap || this.budget.out) return 'stuck';
      // Most constrained line: fewest unknown cells.
      let bestKind = 0;
      let bestIdx = 0;
      let bestUnknown = Infinity;
      for (let y = 0; y < H; y++) {
        let n = 0;
        for (let x = 0; x < W; x++) if (grid[y * W + x] === UNKNOWN) n++;
        if (n > 0 && n < bestUnknown) { bestUnknown = n; bestKind = 0; bestIdx = y; }
      }
      for (let x = 0; x < W; x++) {
        let n = 0;
        for (let y = 0; y < H; y++) if (grid[y * W + x] === UNKNOWN) n++;
        if (n > 0 && n < bestUnknown) { bestUnknown = n; bestKind = 1; bestIdx = x; }
      }
      if (bestUnknown === Infinity) return verify(p, grid) ? 'solved' : 'contradiction';
      const lineLen = bestKind === 0 ? W : H;
      const line = new Int8Array(lineLen);
      const clue = bestKind === 0 ? p.rows[bestIdx]! : p.cols[bestIdx]!;
      if (bestKind === 0) {
        for (let x = 0; x < W; x++) line[x] = grid[bestIdx * W + x];
      } else {
        for (let y = 0; y < H; y++) line[y] = grid[y * W + bestIdx];
      }
      const count = this.countPlacements(line, clue, 32);
      if (count <= 1 || count > 32) return 'stuck';
      const placements = this.enumeratePlacements(line, clue, 32);
      const survivors: Int8Array[] = [];
      for (const pl of placements) {
        if (this.budget.work - startWork > cap || this.budget.out) return 'stuck';
        const g = grid.slice();
        const dr = new Uint8Array(H);
        const dc = new Uint8Array(W);
        if (bestKind === 0) {
          for (let x = 0; x < W; x++) g[bestIdx * W + x] = pl[x]!;
          dr[bestIdx] = 1;
          dc.fill(1);
        } else {
          for (let y = 0; y < H; y++) g[y * W + bestIdx] = pl[y]!;
          dc[bestIdx] = 1;
          dr.fill(1);
        }
        const st = this.propagate(g, dr, dc);
        if (st === 'solved') { grid.set(g); return 'solved'; }
        if (st !== 'contradiction') survivors.push(g);
      }
      if (survivors.length === 0) return 'contradiction';
      if (survivors.length === 1) {
        grid.set(survivors[0]!);
        continue;
      }
      let changed = false;
      for (let i = 0; i < grid.length; i++) {
        if (grid[i] !== UNKNOWN) continue;
        const v = survivors[0]![i];
        if (v === UNKNOWN) continue;
        let all = true;
        for (let s = 1; s < survivors.length; s++) if (survivors[s]![i] !== v) { all = false; break; }
        if (all) { grid[i] = v; changed = true; }
      }
      if (!changed) return 'stuck';
      const st = this.propagate(grid);
      if (st !== 'stuck') return st;
    }
    return 'stuck';
  }

  // Depth-first search. `grid` is changed in place to a solution on
  // success; returns true when a solution was found.
  dfs(grid: Int8Array, dirtyRows: Uint8Array | null = null, dirtyCols: Uint8Array | null = null): boolean {
    if (this.budget.out) return false;
    this.nodes++;
    const status = this.propagate(grid, dirtyRows, dirtyCols);
    if (status === 'solved') return true;
    if (status !== 'stuck') return false;
    if (this.budget.out) return false;
    const p = this.p;
    const W = p.width;
    const H = p.height;
    // Most constrained line: the row or column with the fewest unknown
    // cells (ties: the first one found, rows before columns).
    let bestKind = 0; // 0 = row, 1 = column
    let bestIdx = 0;
    let bestUnknown = Infinity;
    let bestFirst = -1;
    for (let y = 0; y < H; y++) {
      let n = 0;
      let first = -1;
      for (let x = 0; x < W; x++) if (grid[y * W + x] === UNKNOWN) { n++; if (first < 0) first = y * W + x; }
      if (n > 0 && n < bestUnknown) { bestUnknown = n; bestKind = 0; bestIdx = y; bestFirst = first; }
    }
    for (let x = 0; x < W; x++) {
      let n = 0;
      let first = -1;
      for (let y = 0; y < H; y++) if (grid[y * W + x] === UNKNOWN) { n++; if (first < 0) first = y * W + x; }
      if (n > 0 && n < bestUnknown) { bestUnknown = n; bestKind = 1; bestIdx = x; bestFirst = first; }
    }
    if (bestFirst < 0) return false;
    // Build that line's current cells and count its placements.
    const lineLen = bestKind === 0 ? W : H;
    const line = new Int8Array(lineLen);
    const clue = bestKind === 0 ? p.rows[bestIdx]! : p.cols[bestIdx]!;
    if (bestKind === 0) {
      for (let x = 0; x < W; x++) line[x] = grid[bestIdx * W + x];
    } else {
      for (let y = 0; y < H; y++) line[y] = grid[y * W + bestIdx];
    }
    const count = this.countPlacements(line, clue, 64);
    if (count > 1 && count <= 64) {
      // Branch on the whole line: every placement, left to right.
      const placements = this.enumeratePlacements(line, clue, 64);
      for (const pl of placements) {
        const g = grid.slice();
        const dr = new Uint8Array(H);
        const dc = new Uint8Array(W);
        if (bestKind === 0) {
          for (let x = 0; x < W; x++) g[bestIdx * W + x] = pl[x]!;
          dr[bestIdx] = 1;
          dc.fill(1);
        } else {
          for (let y = 0; y < H; y++) g[y * W + bestIdx] = pl[y]!;
          dc[bestIdx] = 1;
          dr.fill(1);
        }
        if (this.dfs(g, dr, dc)) { grid.set(g); return true; }
        if (this.budget.out) return false;
      }
      return false;
    }
    // Otherwise branch on one cell of that line, filled first (the
    // planted density is above one half, so filled is the likelier value).
    const cy = (bestFirst / W) | 0;
    const cx = bestFirst % W;
    for (const v of [FILLED, EMPTY]) {
      const g = grid.slice();
      g[bestFirst] = v;
      const dr = new Uint8Array(H);
      const dc = new Uint8Array(W);
      dr[cy] = 1;
      dc[cx] = 1;
      if (this.dfs(g, dr, dc)) { grid.set(g); return true; }
      if (this.budget.out) return false;
    }
    return false;
  }

  solve(): Int8Array {
    const grid = new Int8Array(this.p.width * this.p.height);
    const first = this.propagate(grid);
    if (first === 'solved') return grid;
    if (first === 'contradiction') return grid;
    // Probe once at the root: on puzzles where single-cell trials force
    // cells, this collapses the search (the kit's reference solver shows
    // the same effect); where it forces nothing it only costs its cap.
    const cells = this.p.width * this.p.height;
    const probeCap = cells <= 900 ? 20000 : cells <= 2500 ? 100000 : 60000;
    const probed = this.probe(grid, probeCap);
    if (probed === 'solved') return grid;
    if (probed === 'contradiction') return grid;
    // Line probing, for puzzles cell probing could not move: try every
    // placement of the most constrained line, discard the ones that
    // contradict, and keep the cells all survivors agree on. A whole
    // line carries far more information than one cell, so this can move
    // puzzles where single-cell trials force nothing.
    let unknowns = 0;
    for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) unknowns++;
    if (unknowns > 500) {
      const lp = this.lineProbe(grid, 20000);
      if (lp === 'solved') return grid;
      if (lp === 'contradiction') return grid;
    }
    const ok = this.dfs(grid);
    if (!ok) {
      // Fallback: a validly formatted grid (unknowns written empty) so
      // the instance still counts as answered, even though it scores 0.
      // Keep the probed / partially solved grid, not a fresh one.
      const g = grid.slice();
      for (let i = 0; i < g.length; i++) if (g[i] === UNKNOWN) g[i] = EMPTY;
      return g;
    }
    return grid;
  }
}

function gridText(p: Puzzle, grid: Int8Array): string {
  const rows: string[] = [];
  for (let y = 0; y < p.height; y++) {
    let s = '';
    for (let x = 0; x < p.width; x++) s += grid[y * p.width + x] === FILLED ? '#' : '.';
    rows.push(s);
  }
  return rows.join('\n') + '\n';
}

function main(): void {
  const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  const ids = readdirSync(I).sort();
  for (const id of ids) {
    const p = parsePuzzle(readFileSync(join(I, id, 'puzzle.txt'), 'utf8'));
    const cells = p.width * p.height;
    // Work budget by size: larger puzzles get more, and the per-puzzle
    // caps keep the whole set's worst case inside the 60 s wall. The
    // large puzzles burn their whole budget without solving, so capping
    // them tighter buys time safety on the slower grading machine.
    const limit = cells <= 900 ? 60000 : cells <= 2500 ? 120000 : 140000;
    const solver = new Solver(p, new Budget(limit));
    const grid = solver.solve();
    mkdirSync(join(O, id), { recursive: true });
    writeFileSync(join(O, id, 'solution.txt'), gridText(p, grid));
  }
}

main();
