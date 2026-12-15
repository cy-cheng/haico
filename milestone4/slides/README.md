# Milestone 4 · technical evaluation slides

Sections 3 and 4 (technical part) of the Milestone 4 talk, in the Milestone 2 "Riso paper" style, with the icons, divider art and footer of the group deck:

- **3 · AI Harnessing Methods, about 3.5 minutes:** divider, architecture, the life of a Discord message, one real request through the harness (case T04 from the evaluation log), the system prompt and prompt template, and retrieval from the SQLite trip memory. The four-layer pipeline, its risks and a real answer are in the appendix.
- **4 · Evaluation Results, technical part, 2.5 minutes:** divider, design, results (pass rate and wrong plans), the other metrics (time and travel errors, explanation matches the plan, latency), failure cases. The user study follows in the same section.

Speaker notes with timings are comments above each slide in `technical_evaluation.typ`. Everything after the "A" divider is backup for Q&A: the six experiments one slide each, definitions, full tables and statistics.

| File | Contents |
|---|---|
| `technical_evaluation.pdf` | The built deck: 11 main pages (2 dividers, 9 slides) and the appendix |
| `technical_evaluation.typ` | Deck source; reads every number from `data/technical.json` |
| `data/technical.json` | Numbers for the slides, written by `tools/make_data.py`; do not edit |
| `tools/make_data.py` | Collects the numbers from `../technical/analysis/out/` and `../technical/results/` (no new statistics) |
| `theme.typ` | Copy of `milestone2/slides_presentation/theme.typ`; only the footer text differs |
| `assets/icons/` | Lucide icons (ISC licence, see `LICENSE`) |
| `assets/screens/discord-proposal.png` | Proposal card, cropped from `milestone3/report/figures/discord-proposal-full.png` |

## Build

Typst 0.15.1, with the fonts bundled in Milestone 2. The first build fetches the CeTZ 0.4.2 package.

```sh
make data   # after re-running the analysis in ../technical (README steps 7-10)
make        # technical_evaluation.pdf
```

Without `make`: `typst compile --font-path ../../milestone2/slides_presentation/fonts technical_evaluation.typ technical_evaluation.pdf`.
