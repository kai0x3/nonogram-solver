// Nonogram solver — exact, deterministic.
//
// Method (written for this entry, from the standard nonogram line-solve DP):
//   1. Exact line solving: for every row and column, a forward/backward DP over the
//      block placements finds the cells every consistent placement agrees on.
//      Repeated to a fixed point.
//   2. Probing: every still-unknown cell is tried filled and empty (with line
//      solving after each trial); a value that contradicts is ruled out, and the
//      cells both trials agree on are kept. Repeated until nothing moves.
//   3. Depth-first search: branch on one unknown cell of the line with the fewest
//      unknown cells, filled first, then empty, with line solving and probing at
//      every node. The search is bounded by a fixed amount of work (counted in
//      line solves), never by the clock, so two executions write the same bytes.
//
// Every instance always gets an answer file in the stated format: a solved grid
// when the search finds one, otherwise the best partial grid with the unknown
// cells left empty.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const UNKNOWN = 0;
const FILLED = 1;
const EMPTY = 2;

interface Puzzle {
  width: number;
  height: number;
  rows: number[][];
  cols: number[][];
}

function parsePuzzle(text: string): Puzzle {
  const lines = text.split('\n');
  const [width, height] = lines[0]!.split(' ').map(Number);
  const clue = (s: string): number[] => (s === '0' || s === '' ? [] : s.split(' ').map(Number));
  const rows: number[][] = [];
  const cols: number[][] = [];
  for (let y = 0; y < height!; y++) rows.push(clue(lines[1 + y] ?? '0'));
  for (let x = 0; x < width!; x++) cols.push(clue(lines[1 + height! + x] ?? '0'));
  return { width: width!, height: height!, rows, cols };
}

/** Scratch buffers reused by the line solver so the hot path allocates nothing. */
class LineScratch {
  fwd: Float64Array;
  bwd: Float64Array;
  emptyBefore: Int32Array;
  filledBefore: Int32Array;
  canEmpty: Uint8Array;
  fillMark: Int32Array;
  constructor(maxLen: number, maxBlocks: number) {
    this.fwd = new Float64Array((maxBlocks + 1) * (maxLen + 1));
    this.bwd = new Float64Array((maxBlocks + 1) * (maxLen + 2));
    this.emptyBefore = new Int32Array(maxLen + 1);
    this.filledBefore = new Int32Array(maxLen + 1);
    this.canEmpty = new Uint8Array(maxLen);
    this.fillMark = new Int32Array(maxLen + 1);
  }
}

/**
 * Solve one line exactly: `line` (UNKNOWN/FILLED/EMPTY) against `clue`.
 * Writes the cells every consistent placement agrees on into `out` (UNKNOWN
 * where placements disagree) and returns true, or false when no placement fits.
 */
function solveLine(line: Int8Array, clue: number[], out: Int8Array, sc: LineScratch): boolean {
  const L = line.length;
  const k = clue.length;
  const { fwd, bwd, emptyBefore, filledBefore, canEmpty, fillMark } = sc;
  // The scratch arrays are reused across calls: clear them, since the DP only
  // writes part of each row and reads boundary entries (e.g. fwd[j][0]) that a
  // previous call with a different line may have left set.
  fwd.fill(0);
  bwd.fill(0);
  for (let i = 0; i < L; i++) {
    emptyBefore[i + 1] = emptyBefore[i] + (line[i] === EMPTY ? 1 : 0);
    filledBefore[i + 1] = filledBefore[i] + (line[i] === FILLED ? 1 : 0);
  }
  const noEmpty = (a: number, b: number): boolean => emptyBefore[b] - emptyBefore[a] === 0;
  const noFilled = (a: number, b: number): boolean => filledBefore[b] - filledBefore[a] === 0;
  const W1 = L + 1;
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
  const W2 = L + 2;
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
  canEmpty.fill(0);
  fillMark.fill(0);
  for (let c = 0; c < L; c++) {
    if (line[c] === FILLED) continue;
    for (let j = 0; j <= k; j++) {
      if (fwd[j * W1 + c] === 1 && bwd[j * W2 + c + 1] === 1) {
        canEmpty[c] = 1;
        break;
      }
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

/** Solver state for one puzzle: grid, work counter, scratch buffers. */
class Solver {
  p: Puzzle;
  grid: Int8Array;
  work: number;
  budget: number;
  sc: LineScratch;
  rowBuf: Int8Array;
  rowOut: Int8Array;
  colBuf: Int8Array;
  colOut: Int8Array;

  constructor(p: Puzzle, budget: number) {
    this.p = p;
    this.grid = new Int8Array(p.width * p.height);
    this.work = 0;
    this.budget = budget;
    const maxLen = Math.max(p.width, p.height);
    let maxBlocks = 0;
    for (const c of [...p.rows, ...p.cols]) maxBlocks = Math.max(maxBlocks, c.length);
    this.sc = new LineScratch(maxLen, maxBlocks);
    this.rowBuf = new Int8Array(p.width);
    this.rowOut = new Int8Array(p.width);
    this.colBuf = new Int8Array(p.height);
    this.colOut = new Int8Array(p.height);
  }

  unknownCount(): number {
    let n = 0;
    for (let i = 0; i < this.grid.length; i++) if (this.grid[i] === UNKNOWN) n++;
    return n;
  }

  /** Line solving to a fixed point. Returns 'solved' | 'stuck' | 'contradiction'. */
  propagate(dirtyRows?: Uint8Array, dirtyCols?: Uint8Array): string {
    const { width: W, height: H, rows, cols } = this.p;
    const rowDirty = dirtyRows ?? new Uint8Array(H).fill(1);
    const colDirty = dirtyCols ?? new Uint8Array(W).fill(1);
    for (let more = true; more; ) {
      more = false;
      for (let y = 0; y < H; y++) {
        if (!rowDirty[y]) continue;
        rowDirty[y] = 0;
        let unknown = 0;
        for (let x = 0; x < W; x++) {
          this.rowBuf[x] = this.grid[y * W + x];
          if (this.rowBuf[x] === UNKNOWN) unknown++;
        }
        if (unknown === 0) continue;
        if (++this.work > this.budget) return 'stuck';
        if (!solveLine(this.rowBuf, rows[y]!, this.rowOut, this.sc)) return 'contradiction';
        for (let x = 0; x < W; x++) {
          if (this.rowOut[x] !== this.rowBuf[x]) {
            this.grid[y * W + x] = this.rowOut[x];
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
          this.colBuf[y] = this.grid[y * W + x];
          if (this.colBuf[y] === UNKNOWN) unknown++;
        }
        if (unknown === 0) continue;
        if (++this.work > this.budget) return 'stuck';
        if (!solveLine(this.colBuf, cols[x]!, this.colOut, this.sc)) return 'contradiction';
        for (let y = 0; y < H; y++) {
          if (this.colOut[y] !== this.colBuf[y]) {
            this.grid[y * W + x] = this.colOut[y];
            rowDirty[y] = 1;
            more = true;
          }
        }
      }
    }
    for (let i = 0; i < this.grid.length; i++) if (this.grid[i] === UNKNOWN) return 'stuck';
    return this.verify() ? 'solved' : 'contradiction';
  }

  verify(): boolean {
    const { width: W, height: H, rows, cols } = this.p;
    const lineClue = (cells: Int8Array): number[] => {
      const out: number[] = [];
      let run = 0;
      for (const c of cells) {
        if (c === FILLED) run++;
        else if (run > 0) {
          out.push(run);
          run = 0;
        }
      }
      if (run > 0) out.push(run);
      return out;
    };
    const same = (a: number[], b: number[]): boolean => a.length === b.length && a.every((v, i) => v === b[i]);
    for (let y = 0; y < H; y++) {
      if (!same(lineClue(this.grid.subarray(y * W, (y + 1) * W)), rows[y]!)) return false;
    }
    for (let x = 0; x < W; x++) {
      for (let y = 0; y < H; y++) this.colBuf[y] = this.grid[y * W + x];
      if (!same(lineClue(this.colBuf), cols[x]!)) return false;
    }
    return true;
  }

  /** One trial: set `cell` to `value` on a copy, propagate from its row/column. */
  trial(cell: number, value: number): { grid: Int8Array; status: string } {
    const g = this.grid.slice();
    g[cell] = value;
    const { width: W, height: H } = this.p;
    const dr = new Uint8Array(H);
    const dc = new Uint8Array(W);
    dr[(cell / W) | 0] = 1;
    dc[cell % W] = 1;
    const saved = this.grid;
    this.grid = g;
    const status = this.propagate(dr, dc);
    this.grid = saved;
    return { grid: g, status };
  }

  /**
   * Probing: line solving, then each unknown cell tried both ways. A value that
   * contradicts is ruled out; cells both trials agree on are kept. Repeats
   * until a full pass moves nothing.
   */
  probe(): string {
    let r = this.propagate();
    if (r !== 'stuck' || this.work > this.budget) return r;
    for (let moved = true; moved; ) {
      moved = false;
      for (let cell = 0; cell < this.grid.length; cell++) {
        if (this.grid[cell] !== UNKNOWN) continue;
        const a = this.trial(cell, FILLED);
        if (a.status === 'solved') {
          this.grid.set(a.grid);
          return 'solved';
        }
        const b = this.trial(cell, EMPTY);
        if (this.work > this.budget) return 'stuck';
        if (b.status === 'solved' && a.status === 'contradiction') {
          this.grid.set(b.grid);
          return 'solved';
        }
        if (a.status === 'contradiction' && b.status === 'contradiction') return 'contradiction';
        let changed = false;
        if (a.status === 'contradiction') {
          this.grid.set(b.grid);
          changed = true;
        } else if (b.status === 'contradiction') {
          this.grid.set(a.grid);
          changed = true;
        } else {
          for (let i = 0; i < this.grid.length; i++) {
            if (this.grid[i] === UNKNOWN && a.grid[i] !== UNKNOWN && a.grid[i] === b.grid[i]) {
              this.grid[i] = a.grid[i];
              changed = true;
            }
          }
          if (changed) {
            r = this.propagate();
            if (r !== 'stuck') return r;
          }
        }
        if (changed) moved = true;
      }
    }
    return 'stuck';
  }

  /** The unknown cell to branch on: first unknown of the line with fewest unknowns. */
  branchCell(): number {
    const { width: W, height: H } = this.p;
    let best = -1;
    let bestCount = Infinity;
    for (let y = 0; y < H; y++) {
      let n = 0;
      let first = -1;
      for (let x = 0; x < W; x++) {
        if (this.grid[y * W + x] === UNKNOWN) {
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
        if (this.grid[y * W + x] === UNKNOWN) {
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

  /** Depth-first search for one solution, within the work budget. */
  search(): boolean {
    let bestGrid = this.grid.slice();
    let bestUnknown = this.grid.length;
    const visit = (grid: Int8Array): Int8Array | null => {
      if (this.work > this.budget) return null;
      this.grid = grid;
      const status = this.probe();
      if (this.work > this.budget || status === 'contradiction') return null;
      if (status === 'solved') return this.grid;
      const unk = this.unknownCount();
      if (unk < bestUnknown) {
        bestUnknown = unk;
        bestGrid = this.grid.slice();
      }
      const cell = this.branchCell();
      if (cell < 0) return null;
      const base = this.grid.slice();
      for (const v of [FILLED, EMPTY]) {
        const g = base.slice();
        g[cell] = v;
        const r = visit(g);
        if (r) return r;
        if (this.work > this.budget) return null;
      }
      return null;
    };
    const solved = visit(this.grid.slice());
    if (solved) {
      this.grid = solved;
      return true;
    }
    // No solution within budget: answer with the most-determined partial grid.
    this.grid = bestGrid;
    return false;
  }
}

/**
 * Work budget per puzzle, in line solves. Small puzzles solve in a few thousand;
 * the large ones get a bounded attempt so the whole set stays well inside the
 * 60-second wall on the slower grading machine.
 */
function budgetFor(p: Puzzle): number {
  const cells = p.width * p.height;
  if (cells <= 700) return 40000;
  if (cells <= 2100) return 150000;
  // The 60-70 puzzles do not yield to this search within any affordable budget
  // (they burn the whole allowance without solving), so cap them low and keep
  // the whole set well inside the 60-second wall on the slower grading machine.
  return 25000;
}

function solvePuzzle(p: Puzzle): { grid: Int8Array; solved: boolean; work: number } {
  const budget = budgetFor(p);
  const s = new Solver(p, budget);
  const ok = s.search();
  return { grid: s.grid, solved: ok, work: s.work };
}

function gridText(p: Puzzle, grid: Int8Array): string {
  const lines: string[] = [];
  for (let y = 0; y < p.height; y++) {
    let s = '';
    for (let x = 0; x < p.width; x++) s += grid[y * p.width + x] === FILLED ? '#' : '.';
    lines.push(s);
  }
  return lines.join('\n') + '\n';
}

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
for (const id of readdirSync(I).sort()) {
  const p = parsePuzzle(readFileSync(join(I, id, 'puzzle.txt'), 'utf8'));
  const { grid } = solvePuzzle(p);
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), gridText(p, grid));
}
