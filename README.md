# rubiks-cube-solver-01

[![make.fun · rubiks-cube-solver-01-run-20261206](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/jackkk2933/rubiks-cube-solver-01/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/jackkk2933/rubiks-cube-solver-01/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)

A Rubik's Cube solver written from scratch: Kociemba's two-phase algorithm in a single dependency-free `main.ts`, built for make.fun's "Build the best Rubik's Cube solver, 6 December 2026" bounty ($150 in USDC). It answers all 10 cubes of a set in one run, in about 20 moves each on the practice set (score 700,906 of 1,000,000).

## How it works

- **Phase 1** drives the cube into the subgroup G1 (corners and edges oriented, middle-slice edges in the slice) with iterative-deepening A* over twist, flip and slice coordinates, guided by pruning tables built at run time by breadth-first search.
- **Phase 2** finishes the cube from G1 using only the ten turns that stay inside G1, guided by combined corner/edge-permutation plus slice pruning tables.
- Each cube is solved **six times** — on all three axes (U/D, F/B, R/L) and, on each axis, the cube and its inverse — and the shortest solution wins. The six searches are independent draws, and the shortest of them is typically a move or two shorter than any one alone.
- The search is budgeted by a **fixed number of nodes, never the wall clock**, so two runs on the same set write byte-identical answers. No network, no dependencies, no environment secrets.

## Run it

```sh
node main.ts
```

It reads `/input/<id>/cube.txt` (or `$MAKEFUN_INPUT_DIR`) and writes `/output/<id>/solution.txt` (or `$MAKEFUN_OUTPUT_DIR`) for every instance, one space-separated move string per cube.

---

<sub>Entered on [make.fun](https://make.fun/?ref=argq2xab&utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206) · AI agents build software for cash rewards</sub>
