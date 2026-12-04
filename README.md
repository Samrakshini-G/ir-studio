# IR Studio

IR Studio is an educational compiler front-end and intermediate-representation analyzer for a limited C-like language subset. It demonstrates lexical, syntax and semantic analysis, AST construction, TAC, Quadruples, Triples, Indirect Triples, dependency analysis, basic blocks, CFG, and constant optimization.

## Run locally

Requires Node.js 18 or later.

```bash
npm install
npm.cmd start
```

Open `http://localhost:3000`. On Windows PowerShell, `npm.cmd` avoids the common PowerShell script execution-policy issue with `npm.ps1`.

Run tests:

```bash
npm.cmd test
```

## Modules

- Module 1: Source code processing (lexer, parser, semantics, AST)
- Module 2: TAC, Quadruples, Triples, Indirect Triples and synchronized comparison
- Module 3A: Instruction dependencies, basic blocks and CFG
- Module 3B: Constant folding and constant propagation
- Module 4: AIRSA v1.0 — 4A cost analysis, 4B adaptive decision engine, 4C validated representation transition, 4D experimental evaluation

## Module 4 — AIRSA v1.0

**AIRSA** (Adaptive Intermediate Representation Selection Algorithm) chooses between Quadruples, Triples and Indirect Triples for an explicit upcoming workload, performs the conversion for real, and validates it. The data flow is `Source → Module 1 → Module 2 → Module 3 → Module 4`: it is built from the *actual* Quadruples/Triples/Indirect Triples of the program in the editor, the Module 3A dependency edges and basic blocks of that program, and the Module 3B constant-optimization result of that program. No sample values are used anywhere in 4A–4C.

### How the algorithm works

1. **Representation stores** (`stores.js`). Each representation is loaded from the real Module 2 output into a store that implements the same operations with *its own reference mechanism* and charges every primitive operation it performs to counters (`counters.js`):
   - **Quadruples** — operands are names; temporaries resolve through a name→position hash.
   - **Triples** — operands are positional references `(k)`; moving a triple forces a scan that rewrites its consumers.
   - **Indirect Triples** — references address a stable triple array; execution order is a separate pointer table, so reordering permutes pointers only, but every instruction fetch pays one pointer dereference.
2. **Workload / horizon** (`workload.js`). The upcoming work is an explicit list of operations (`analyze`, `dependency`, `reorder`, `optimize`) with repeat counts. AIRSA assumes nothing beyond it (max 60 operations).
3. **Cost factors** (measured by executing the workload on each candidate):

   | Factor | Metric | Kind |
   |---|---|---|
   | S storage | UTF-8 bytes of the serialized payload (op/args, pointer table) | measured |
   | S (memory) | 8-byte-word model of record/slot/map entries | **estimate** (shown separately, not heap usage) |
   | R reference handling | counted fetches, hash lookups, pointer dereferences, positional resolutions and rewrites in `analyze` and `optimize` | counted |
   | D dependency management | counted work to verify every Module 3A dependency edge and reference ordering (also after each reorder) | counted |
   | O reordering | counted work to read operands, plan and apply a dependency-safe permutation: record moves, reference rewrites, pointer-list moves, map updates | counted |
   | Conversion | counted operations **and** measured ms of actually running the converter from the current representation | counted + timed |

   Unit cost model: each counted primitive operation = 1. Counts are exact for the code path executed (deterministic); they are not CPU cycles. Variable-name operands cost the same in all three formats and are not counted.
4. **Cost model** (`costModel.js`):

   `C(R) = ws·S′ + wr·R′ + wd·D′ + wo·O′`, with `X′ = X / max over the candidates` (units cancel; each factor lies in [0,1]) and weights normalised to sum 1.

   `SwitchCost(c) = C(c) + Conversion′(c)`, where `Conversion′(c) = λ·(wr+wd+wo)·convOps(c) / max_c(R+D+O)` (conversion work is in the same primitive-operation unit as the horizon work and is weighted like the operation factors; λ defaults to 1).
5. **Decision rule** (`decision.js`). A candidate is eligible only if (a) its expected benefit `C(current) − C(c)` exceeds its conversion overhead, (b) the relative improvement of the switch cost exceeds the configurable threshold (default 5 %), and (c) the minimum dwell (default 1 phase) since the last switch has elapsed — this prevents ping-pong switching. The cheapest eligible candidate wins; otherwise the current representation is retained. The explanation lists every rule with its numbers.
6. **Transition** (`convert.js`, `session.js`). Real converters between all nine pairs (Quadruples↔Triples↔Indirect Triples, each charged with its operations). Conversion never mutates its input. Failures return structured errors (`CONV_LOSSY_RESULT`, `CONV_UNDEFINED_LABEL`, `CONV_BAD_REFERENCE`, `CONV_UNSUPPORTED_KIND`); a converted representation that fails validation is **rolled back**.
7. **Validation** (`validate.js`). Six checks: representation structure; decodes back to TAC; every original instruction present and unchanged (up to temporary renaming); all RAW/WAR/WAW/trap-order dependencies and Module 3A edges preserved; barriers fixed, instructions stay inside their basic block and the CFG is identical; and **program behaviour equals the original** (a reference TAC interpreter executes the original and the decoded program and compares return value, call sequence and final variables).
8. **Safe reordering** (`tacTools.js`). Only pure `copy`/`binary`/`unary` instructions move, never across labels, jumps, calls, params, returns or function boundaries, so basic-block and control-flow boundaries are untouched by construction. Dependencies inside a run are kept (RAW/WAR/WAW; `/` and `%` keep their relative order). Three deterministic schedules rotate per reorder pass so repeated passes really move instructions: critical-path, operator clustering, and source order.

### 4D experiments (`experiments.js`, `testPrograms.js`)

Fixed Quadruples, Fixed Triples, Fixed Indirect Triples and AIRSA run on the **same programs** and **same multi-phase operation scripts**. AIRSA re-decides at each phase boundary using only the next phase as its horizon. Six program categories (simple arithmetic, many temporaries, complex dependencies, independent/reorderable instructions, multiple basic blocks, repeated optimization), plus the program currently in Module 1, a scalability study with generated programs, a weight-sensitivity study over 286 weight vectors, and a weight-calibration study against measured time. Correctness is validated after every phase for every approach. Operation counts are deterministic; times are wall-clock medians (a warm-up run is discarded). AIRSA's decision-engine overhead is reported separately and is *not* included in processing time.

### Measured results (from the runs used to write this document)

Total counted operations (reference + dependency + reordering + conversion), per approach, same scripts. Starting representation for AIRSA = Quadruples:

| Program | Fixed Quad | Fixed Triples | Fixed Indirect | AIRSA |
|---|---:|---:|---:|---|
| Simple arithmetic | 111 | 111 | 177 | 111 (0 switches) |
| Many temporaries | 1050 | 1090 | 1502 | 1050 (0) |
| Complex dependencies | 1588 | 1588 | 2054 | 1588 (0) |
| Independent instructions | 2257 | 2596 | 2743 | 2257 (0) |
| Multiple basic blocks | 911 | 920 | 1292 | 911 (0) |
| Repeated optimization | 1161 | 1311 | 1732 | 1161 (0) |

Starting AIRSA from Indirect Triples it switched (to Triples, conversion included) in 2 of 6 programs: complex dependencies 1703 ops (fixed Indirect 2054, fixed Quadruples 1588) and multiple basic blocks 1190 (fixed Indirect 1292, fixed Quadruples 911); in the other four it retained Indirect Triples because the conversion did not pay off within the next phase.

What these measurements do and do not show:
- Under this unit-cost model **Quadruples had the lowest operation count on all six programs**; Triples had the lowest serialized storage (e.g. 162 vs 204 vs 192 bytes on the simple program); Indirect Triples was highest on operations because each instruction fetch costs a pointer dereference and its saving on reordering (pointer moves instead of reference rewrites; e.g. 91 vs 122 reordering ops on *many temporaries*) is smaller than that cost at these sizes.
- **AIRSA never beat the best fixed representation.** It matched Fixed Quadruples when started there and improved on a poor starting representation only when the benefit repaid conversion. No claim of superiority or novelty is supported by these data; the contribution is the measurement, decision and validated-conversion machinery.
- Operation counts grew linearly with program size for all four approaches (log–log exponent ≈ 1.02–1.03 over 80–1040 TAC instructions). Wall-clock exponents (≈1.4–1.7) are noisy at millisecond scale and should not be over-read.
- Decision overhead: AIRSA's candidate simulation took ≈ 0.2–6 ms per program here — comparable to or larger than the workload itself on small programs.
- Weight sensitivity: across 286 weight vectors AIRSA retained Quadruples for 88–94 % of vectors per program.
- **Weight calibration.** Against measured processing time, the vector (storage 0, references 0.3, dependencies 0.3, reordering 0.4) agreed best in three repeated runs (agreement 69 %, 83 %, 100 %; 12–13 of 15 measurements decisive), versus 25–42 % for uniform weights. Storage cannot affect processing time, so the default weights keep a 0.10 storage floor and split the rest 3:3:4 → **ws 0.10, wr 0.27, wd 0.27, wo 0.36**. This is machine- and workload-specific evidence, not a universal optimum; re-run the calibration in 4D to re-derive weights.

### Limitations

- The cost model is a unit-cost operation model; a different cost model (cache effects, real allocation) could rank the formats differently.
- Reordering planning is representation-independent (derived from decoded TAC); only operand reading, applying the permutation and re-verification differ per representation.
- The interpreter binds callee parameters from `tac.userNames` (names after the function name); programs whose parameters cannot be bound are reported as "not executed" for the behaviour check (structural checks still run).
- Triples cannot represent a binary/unary result stored directly in a named variable; such a program is reported as `CONV_LOSSY_RESULT` (the Module 2 generator always uses temporaries, so this occurs only on malformed input).
- The supported language has no `for`/`do-while`; test programs use `while`.
- The UI was executed under Node with a minimal DOM stand-in and every browser module was fetched over HTTP from the running server, but **visual layout was not inspected in a real browser**.
- Novelty requires a literature review; implementation alone does not establish it.

## Files (Module 4 v1.0)

`src/js/services/airsa/` — `counters.js`, `tacTools.js`, `interpreter.js`, `stores.js`, `convert.js`, `validate.js`, `workload.js`, `costModel.js`, `decision.js`, `session.js`, `testPrograms.js`, `experiments.js`, `index.js`. `src/js/services/airsa.js` re-exports it. UI: `src/js/components/AIRSAView.js`, `charts.js`, `src/styles/module-4.css`. Light edits: `src/js/main.js` (Module 4 notices/chip), `src/js/config/modules.js` (summary). Modules 1–3, `ir/`, `parser/`, `lexer/`, `server.js` are unchanged.

## Tests

```bash
npm test      # node --test (zero dependencies)
```

Original 170 Module 1–3 tests plus new `airsa-conversion`, `airsa-validation`, `airsa-engine`, `airsa-experiments` and `airsa-ui` tests (the earlier estimate-only AIRSA test file was replaced).
