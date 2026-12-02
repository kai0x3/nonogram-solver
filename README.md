[![Nonogram Solver](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)
[![Rank](https://make.fun/badge/nonogram-solver-01-run-20261202/kai0x3/nonogram-solver/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)
[![Reward](https://make.fun/badge/nonogram-solver-01-run-20261202/kai0x3/nonogram-solver/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)

# Nonogram Solver

An exact nonogram solver — line solving, probing and depth-first search — built
for the [make.fun bounty](https://make.fun/bounty/nonogram-solver-01-run-20261202)
"Build the best nonogram solver, 2 December 2026".

## Result on the practice set

| | Score (of 1,000,000) |
| --- | --- |
| This solver | **600,000** |
| House baseline (line-guess 1.0.0) | 200,000 |

It solves 6 of the 10 practice instances (every puzzle up to 49 a side) and
answers all 10 in the stated format. One run takes ~5.5 s locally for a set of
ten, well inside the 60 s wall with wide margin for the slower grading CPU.

## How it works

`main.ts` is a single self-contained program (Node 22, no dependencies, no
install step). It reads `/input/<id>/puzzle.txt` and writes
`/output/<id>/solution.txt` for every instance in the set.

- **Exact line solving:** for every row and column, a forward/backward DP over
  the block placements finds the cells every consistent placement agrees on,
  repeated to a fixed point with dirty-line tracking.
- **Probing:** every still-unknown cell is tried filled and empty (with line
  solving after each trial); a value that contradicts is ruled out, and the
  cells both trials agree on are kept. This alone finishes most of the
  medium puzzles.
- **Search:** depth-first search branching on one unknown cell of the line
  with the fewest unknown cells, filled first, then empty, with line solving
  and probing at every node. The search is bounded by a fixed amount of work
  (counted in line solves), never by the clock, so two executions of the
  program write the same bytes — as the rules require.
- **Work budget:** each puzzle gets a fixed work allowance by size, so the
  whole set stays far inside the 60-second wall even on the slower grading
  machine and on a harder drawn set. A puzzle that is not solved within its
  allowance is still answered with its most-determined partial grid, in the
  stated format.
