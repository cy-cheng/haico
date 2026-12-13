# Run full-1: results notes

Run on 2026-12-13 at commit `096419e` (tag `m4-eval-freeze`). Model `anthropic/claude-sonnet-5.5` through OpenRouter, `maxTokens` 6000.
The design was 12 cases × 3 conditions × 3 runs, for 108 runs. Every run was scored, and none ended in a harness error.
The model calls cost US$2.64 in total: W $1.00, A1 $0.89, B0 $0.75.
The numbers below come from `summary.txt` and `scores.csv`; this file adds the reading of them.

## Main result

| Condition | Success (runs) | pass^3 (cases) | Mean M1 | Violations per run | USD per run | Seconds per run | Model calls per run |
|---|---|---|---|---|---|---|---|
| W (Waymark) | 36/36 (100%) | 12/12 | 1.00 | 0.00 | 0.028 | 8.3 | 1.11 |
| A1 (no validation and repair) | 33/36 (91.7%) | 11/12 | 0.92 | 0.06 | 0.025 | 7.2 | 1.00 |
| B0 (plain prompt) | 28/36 (77.8%) | 9/12 | 0.83 | 0.19 | 0.021 | 10.0 | 1.00 |

On the held-out cases only (10 cases, without T01 and T03), the success rates are:
- W: 100%
- A1: 90.0%
- B0: 73.3%

All three conditions solved both cases seen during development.

## Where the conditions differ

Only T04, T07 and T09 separate the conditions. The other nine cases succeed in every run of every condition.

- **T04: an afternoon trip to Arashiyama that cannot fit before a fixed split and meetup.**
  - W: succeeds 3/3 (clarify ×2, infeasible ×1).
  - A1: fails 3/3. It proposes a plan anyway, and in 2 of the 3 runs that plan breaks the split or meetup (V2).
  - B0: fails 2/3 for the same reason. Run 3 also changes another day (V1 ×2).
  - **This is the case where validation and repair matter.** In every W run, the first answer broke the meetup rule ("the meetup must be the whole-group stop right after the stop where the groups split"). After the one repair call, the model asked or declined instead.
- **T07: "the cafe Ben posted", when Ben posted two.**
  - W and A1: ask which cafe 3/3, and cite both messages.
  - B0: picks one cafe and schedules it 3/3, without asking.
  - The difference comes from the structured response kinds (`clarify` with options) and the rules in the prompt, not from the validator, since A1 also succeeds.
- **T09: draft all three days from 9 places.**
  - W and A1: succeed 3/3.
  - B0: schedules a place that is not on the case's place list in all 3 runs (V5). Run 1 also leaves out a must-go place and leaves a day empty.
  - The baseline has no candidate IDs and no schema check on places.

**Other repairs W made.** In T06 run 3, the first answer cited two source IDs that do not exist ("sum2", "poll2"). The repair fixed them. This shows in `calls/run`, but it does not change the success rate, because A1's scorer ignores citations.

## Statistics (as planned: case is the unit, n = 12)

| Test | Result |
|---|---|
| Friedman test on per-case success rates (rank sums W 26, A1 24, B0 22) | χ²(2) = 3.20, p = .20 |
| Wilcoxon signed-rank, exact, Holm-corrected: W vs B0 | 3 cases differ, all favour W; p = .25, p_Holm = .75 |
| Wilcoxon signed-rank, exact, Holm-corrected: A1 vs B0 | 3 cases differ (2 favour A1, 1 favours B0); p = .50, p_Holm = 1.0 |
| Wilcoxon signed-rank, exact, Holm-corrected: W vs A1 | 1 case differs (T04); p = 1.0 |
| Run-level exact McNemar, descriptive only, W vs B0 | 8 discordant runs, all favour W; p = .008 |
| Run-level exact McNemar, descriptive only, W vs A1 | 3 discordant runs, all favour W; p = .25 |

The run-level tests are descriptive only, because the runs are clustered within cases and are not independent.

**Reading.** The direction is consistent: W ≥ A1 ≥ B0 in every case except T04, where B0 succeeded once and A1 never did. With 12 cases and most cases at the ceiling, no case-level difference is statistically significant. The report should present the result descriptively, name the three cases where the conditions differ, and state this limitation.

## Language metric: heuristic false positives

The secondary metric in `summary.txt` reports W at 91.7% and A1 at 88.6% "language OK". Every text it flags was checked by hand, and every one is English:
- the clarify options in T07 are place names such as "Maple Leaf Cafe (Dadaocheng, Taipei)";
- the rest are short questions such as "Ben posted two cafes. Which one should be added on Day 3 (Sun 2026-11-22)?".

The heuristic counts English function words and is too strict for proper nouns and short texts. After the manual check, member-facing language is correct in 36/36 runs for W, 35/35 for A1 (one A1 run produced no text) and 36/36 for B0. The scoring rule was fixed before the run, so it is left unchanged; the report should give the manually checked figure and mention this correction.

## Travel check

No condition left a travel gap (V3 travel = 0 everywhere). The frozen travel times in these cases are short, so this run cannot show what the travel check adds. That evidence comes from the agent-lab findings (F1) instead.
