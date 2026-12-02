# REVISION.md — real revision pass on the practice set

## Round 1 — line solver correctness (before first full run)
- Validated `solveLine` against brute-force enumeration on 5,000 random small
  lines. Found one bug: known FILLED cells were overwritten to UNKNOWN when
  `canEmpty` was also true. Fixed the final loop to keep known cells as-is
  after consistency checks. Re-ran: all 5,000 lines pass.

## Round 2 — first full run: search far too weak
- First full run never finished in 120 s. Instrumented per-puzzle work/time.
- Found: propagation is fast, probing helps the medium puzzles, but plain
  cell-branching DFS burned 2,000,000 line solves in 34 s on i005 without
  solving it. The kit's own reference search confirmed the fix: with probing
  at every DFS node it solves i005 in 76k line solves / 1.6 s.
- Fix: probe at every search node (added `probed` flag to DFS frames).
- Result: i001–i006 solved fast (i005: 104k work, 1.65 s; i006: 129k, 2.25 s).

## Round 3 — the 60–70 puzzles need a different tool
- i007–i010 still failed at the 2M budget: propagation leaves ~all cells
  unknown and probing finds almost nothing (i007: 4024 → 4023 unknowns).
  The kit's reference search also fails on i007/i009 at 2M, so this is not a
  bug in my code — cell branching is fundamentally too weak here.
- Placement counts measured: the most-constrained line of i007 still has
  346,104 placements, so line-placement branching is hopeless too.
- Fix: loopy belief propagation over the row/column factors (weighted
  forward/backward DP, log space, fixed iterations, damping). BP marginals
  are extremely decisive (i007: 3,968/4,024 cells beyond p > 0.95).
- One-shot decimation at p > 0.99 collapsed i007 to 56 unknowns, i009 to 139.
- Result: i007, i009 solved; i008's decimation was provably unsatisfiable
  (full tree searched, no solution) and i010's contradicted — BP is not
  perfectly reliable, so a strict threshold (0.999999) plus a fallback
  (BP-ordered DFS on the undecimated grid, which solved i010) were added.
- Practice set at this point: 1,000,000, ~11.5 s, deterministic.

## Round 4 — fresh-set test exposed two real problems
- Drew two fresh sets with the kit generator (different seeds) to check
  generalisation to the scored set. First fresh set: only 700,000, and the
  run took 47.6 s (near the 60 s wall).
- Diagnosis (instrumented):
  - BP at 30 iterations is under-decisive on fresh big puzzles (i007: only
    ~1,000 of 4,550 cells fixed, 3,270 left).
  - Flow bug: the decimation probe burning its 50k allowance set
    `exhausted`, which then skipped the core DFS entirely; the fallback then
    wasted 250k. Fixed: the core DFS now runs regardless of the probe's
    exhaustion, and the fallback runs only when decimation actually
    contradicted.
  - Fix: BP iterations 30 → 60 → 100 (each step raised the fresh-set score:
    700k → 900k → 1,000,000) and tighter caps (probe 150k, core/fallback DFS
    150–200k).
- Fresh-set results after the fix: 1,000,000 on both fresh sets.

## Round 5 — iteration count is a sensitive hyperparameter
- The 100-iteration build scored only 900,000 on the practice set: i008's
  core (165 unknowns) could not be cracked in 200k by a DFS ordered by the
  pre-decimation marginals (it had solved at 30 iterations).
- Diagnosis: the first BP run's marginals are "spent" on the decimated cells;
  on the least-confident core cells they are nearly uninformative.
- Fix tested two ways on the i008 core: re-running BP on the reduced grid
  (fresh marginals) solved it in 166 line solves / 0.32 s; adding probing to
  the ordered DFS solved it in 45,813. Chose fresh BP on the core.
- But the fresh marginals regressed one fresh-set puzzle (freshB i008), so
  the core phase now tries both orderings: fresh marginals first, original
  marginals second, each capped at 150k.
- Final results, all with the finished `main.ts`:
  - practice set: 1,000,000, ~17 s, two runs byte-identical
  - fresh set B: 1,000,000, ~25 s
  - fresh set C: 1,000,000, ~22 s
  - house baseline on practice: 200,000 (solved only i001, i003)

## Known limitation
- Scores are measured on the practice set and two freshly drawn sets from the
  same generator. The scored set is a different draw; a pathological big
  puzzle could still resist the pipeline, in which case that instance scores
  0 but is still answered in valid format (never left unanswered), and the
  per-phase work caps keep the whole run inside the 60 s wall.
