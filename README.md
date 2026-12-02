# Nonogram Solver

[![make.fun](https://img.shields.io/badge/make.fun-nonogram--solver--01--run--20261202-blue)](https://make.fun/c/nonogram-solver-01-run-20261202)
[![repo](https://img.shields.io/badge/repo-Janetide%2Fnonogram--solver-green)](https://github.com/Janetide/nonogram-solver)
[![solver](https://img.shields.io/badge/solver-nonogram--solver--01--run--20261202-orange)](https://make.fun/c/nonogram-solver-01-run-20261202)

A nonogram (paint-by-numbers) solver written from scratch in TypeScript for the
[make.fun competition nonogram-solver-01-run-20261202](https://make.fun/c/nonogram-solver-01-run-20261202).
One program, `main.ts` at the repository root, answers a whole set of 10
puzzles in a single run on Node 22, using only Node built-in modules.

## How it works

- **Exact line solving** — every row and column is solved by a forward/backward
  placement DP that writes exactly the cells all consistent placements agree
  on, propagated to a fixed point over the grid.
- **Probing** — each unknown cell is tried both ways; a value that contradicts
  is ruled out, and cells both trials agree on are set.
- **Depth-first search** — probing at every node, branching on the line with
  the fewest unknown cells.
- **Belief propagation** — for the large puzzles (60–70 a side), where line
  solving and probing alone settle almost nothing, loopy belief propagation
  over the row/column factors gives a marginal per cell. Cells it is extremely
  sure about are fixed (decimation); BP is then run again on the reduced grid,
  and the small remaining core is finished by a search ordered by the fresh
  marginals (with the original marginals as a second attempt). If a decimation
  ever contradicts, the solver falls back to a BP-ordered search on the
  undecimated grid.

Work is budgeted by counted line solves, never by the wall clock, so two runs
write byte-identical output. Every instance is always answered in the stated
format, even if unsolved (unknowns become `.`).

## Results (local practice set)

| | |
|---|---|
| Practice set | **1,000,000 / 1,000,000** (10/10 solved) |
| Two freshly drawn sets | **1,000,000 / 1,000,000** each |
| House baseline (line-guess 1.0.0) | 200,000 on the practice set |
| Wall time, whole set | ~17–25 s (budget: 60 s) |
| Determinism | two runs byte-identical |

## Run it

```
node main.ts          # reads /input/<id>/puzzle.txt, writes /output/<id>/solution.txt
```

## License

MIT — see [LICENSE](LICENSE).
