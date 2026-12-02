# CHECKLIST — nonogram-solver-01-run-20261202

Derived from kit `competition.yaml` + `RULES.txt` + `program/scorer/*` (read first, before building).
Every item must be verified before hand-off.

## Entry / repository
- [x] `main.ts` at repository root; runs as `node /bot/main.ts` on Node 22 (type-stripping, erasable TS syntax only)
- [x] Only Node built-in modules + own committed source; nothing installed before the program runs; no network
- [x] Whole repository ≤ 1 MiB (1,048,576 bytes); keep well under
- [x] MIT `LICENSE` file present
- [x] `README.md` contains 3 LIVE badges whose URLs include slug `nonogram-solver-01-run-20261202` and owner/repo `Janetide/nonogram-solver`

## Program behaviour
- [x] Reads every instance under `/input/<id>/` (`i001`–`i010`), file `puzzle.txt`
- [x] Writes answer as `/output/<id>/solution.txt`, creating `/output/<id>/` itself
- [x] Never deletes the `/output` directory itself (only creates/writes inside it)
- [x] Paths are string literals (`"/input"`, `"/output"`); no `process.env` reads for paths
- [x] One run answers the whole set of 10 within the 60 s wall budget (budget by work, not by clock: no `Date.now()`, no clock-based cut-offs, no unseeded randomness)
- [x] Two executions write byte-identical output (deterministic)
- [x] `solution.txt`: one line per row, top to bottom, each exactly `width` cells of `#`/` .`, newline after each line; ≤ 8,192 bytes; valid UTF-8
- [x] Every instance answered in stated format even if unsolved (best-effort grid, unknowns as `.`) — never leave an instance unanswered, `passed` must be 1

## Solver quality (scoring)
- [x] Score is 1,000 per instance whose grid satisfies every row + column clue, else 0; total = 1,000 × mean (max 1,000,000)
- [x] Must score STRICTLY above house baseline line-guess 1.0.0 (practice: 200,000 — solves i001, i003 only)
- [x] Line solving (constraint propagation on rows/columns) + backtracking search; puzzles are filtered so line solving alone cannot finish them — search is required
- [x] Handles sizes 15–70 per side; set mix: 2× 15–25, 2× 20–30, 2× 40–50, 4× 60–70
- [x] Any clue-satisfying grid counts (uniqueness not required)

## Hard rules
- [x] NEVER read any old build file from any previous competition
- [x] `main.ts` written from scratch; NOT copied from kit `starter/main.ts`
- [x] No commit / push / submit by the builder (top-level agent does that)

## Verification (local, practice set)
- [x] Run on practice set; score with kit scorer (`program/scorer/score.ts`) — record per-instance points + total
- [x] Wall time of full run recorded; two runs byte-identical (diff of outputs)
- [x] Real revision pass done and recorded in `REVISION.md`
- [x] Repo size checked
