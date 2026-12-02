# Nonogram Solver
[![make.fun · nonogram-solver-01-run-20261202](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![rank](https://make.fun/badge/nonogram-solver-01-run-20261202/Alfani03/nonogram-solver-01-run-20261202/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![reward](https://make.fun/badge/nonogram-solver-01-run-20261202/Alfani03/nonogram-solver-01-run-20261202/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)

A fast, deterministic nonogram (paint-by-numbers) solver in a single
`main.ts` (Node 22, no dependencies). It answers all 10 instances of a set
in one run, within the 60-second wall budget.

## How it works

1. **Exact DP line solving** — every row and column is solved exactly with
   a forward/backward dynamic program over its block placements, to a
   fixed point. Cells every consistent placement agrees on are set.
2. **Probing** — each unknown cell is tried both ways with a cheap seeded
   propagate; a value that contradicts is ruled out, and cells both
   surviving trials agree on are set. On the practice set this collapses
   the 44x43 puzzle from 1,874 unknowns to 26.
3. **Line probing** — for puzzles cell probing cannot move, every
   placement of the most constrained line is tried; placements that
   contradict are discarded and the cells all survivors agree on are set.
4. **Depth-first search** — branches on the whole line when it has few
   placements, otherwise on one cell of the most constrained line.
   Seeded propagation (only the changed lines are dirty) keeps each node
   cheap.

All budgets are counted in work (line solves), never in wall-clock time,
so two executions on the same set write byte-identical outputs.

## Practice-set score

**600,000 of 1,000,000** (6 of 10 solved) on the kit's practice set in
~18 s locally — 3x the house baseline `line-guess 1.0.0`, which scores
200,000 on the same set.

## Run it

```sh
mkdir -p out && MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

Reads `/input/<id>/puzzle.txt` (or `$MAKEFUN_INPUT_DIR`) and writes
`/output/<id>/solution.txt` (`#` filled, `.` empty, one row a line).

## License

MIT — see `LICENSE`.
