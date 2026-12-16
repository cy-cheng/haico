# Waymark final presentation

The [PDF](../GROUP_4_MILESTONE_4_SLIDES.pdf) is the English presentation for Group 4: sections 1, 2 and 5 by Vincent, sections 3 and 4 (technical part) and the appendix from the technical evaluation. The [speaker notes](notes.md) include a timed script and an optional video route. The talk takes 15 minutes, followed by five minutes of Q&A; the pages after the closing slide are backup for questions.

## Build

In this folder, run `make` once or `make watch` while editing (`make TYPST=/path/to/typst` if Typst is not on the path). After re-running the analysis in `../technical`, run `make data` first. From the repository root, run `make -C milestone4/slides`. The build uses Typst 0.15.1, CeTZ 0.4.2 and the fonts from the frozen Milestone 2 presentation. The first build needs the Typst package cache or a connection to fetch CeTZ. The direct command from this folder is

```sh
typst compile --root ../.. --ignore-system-fonts --font-path ../../milestone2/slides_presentation/fonts slides.typ ../GROUP_4_MILESTONE_4_SLIDES.pdf
```

## Edit

- [slides.typ](slides.typ) assembles the sections: [motivation.typ](motivation.typ) (1), [system.typ](system.typ) (2), [harness.typ](harness.typ) (3), the section 4 divider, [evaluation.typ](evaluation.typ) (4, technical part) and [user-study.typ](user-study.typ) (4, user study), [closing.typ](closing.typ) (5), [appendix.typ](appendix.typ) and [user-study-appendix.typ](user-study-appendix.typ). Pages renumber automatically.
- [methods.typ](methods.typ) is the earlier section 3 (architecture flow and the four layer slides). It is kept but not included.
- [tech-common.typ](tech-common.typ) holds the helpers and data shared by sections 3 and 4 and the appendix. Every number there comes from [data/technical.json](data/technical.json), which `make data` writes with [tools/make_data.py](tools/make_data.py) from `../technical/analysis/out/` and `../technical/results/`. Do not type numbers into the slides. The prompt pages in the appendix read [data/prompts.json](data/prompts.json), which [tools/make_prompts.py](tools/make_prompts.py) copies verbatim from the prompts in `milestone3/apps/server/src` and the logged planner input of case T04; `make data` runs both scripts. Speaker notes for these sections are also comments above each slide.
- The user-study pages read session records transcribed from `../user-study/results/`. Averages on the main slides use only the sessions with people (IDs starting with R); the AI-simulated runs (S) are described only on a backup page and are not in any average. Update the [session data](data/user-study.json) when a new session is written up. [study-common.typ](study-common.typ) holds the shared calculation and formatting helpers.
- [assets/icons/](assets/icons) holds the Lucide icons used by sections 3 and 4 (ISC licence, see `LICENSE`), and [assets/screens/](assets/screens) a proposal card cropped from `milestone3/report/figures/discord-proposal-full.png`. [theme.typ](theme.typ) adapts the original paper theme and [illustrations.typ](illustrations.typ) carries the opening drawings. [figures.typ](figures.typ) contains the screen crops and editable diagrams.
- Use the repository's Milestone 2 fonts and icons and Milestone 3 stills. Their relative paths also work in the source ZIP. The optional clip is separate from the PDF. It is a muted excerpt from 02:14 to 03:31 of GROUP_4_MILESTONE_3_DEMO.mp4. The stills are sufficient without playback.

## Sources and scope

- The [Milestone 4 brief, sections D and E](https://docs.google.com/document/d/1VFBGHJ9jJvz0iOkNL8I71LPN2krtLcncEW4ZgRxJV1w/edit?tab=t.0#heading=h.vj7x20lyht08) specifies the English talk, timing and PDF filename. The opening artwork follows `milestone2/slides_presentation/`. The Osaka chat is illustrative. The six interviews and Reel example come from the group's Milestone 3 report, section 1.1.
- Section 2 uses frames from the group's Milestone 3 recording. The April setup and map are separate from the January planning sequence. The remark about Day 1 comes from `milestone3/report/figures/discord-first-draft-full.png`. The current Discord branch correction and confirmation behavior follows `milestone3/apps/server/src/discord/README.md` at `c8e32af`.
- In [methods.typ](methods.typ), the architecture overview and its four detail slides follow the four layers in `milestone4/figures/architecture.html`. Selected Discord messages feed trip memory separately from a planning request. The repair arrow runs from the server to Sonnet. The only write to the accepted plan in this flow is an authorized **Apply** on a current proposal. Edit the drawing in `architecture-figure()` and the common stage names in `stages` in [figures.typ](figures.typ).
- The method example follows `milestone3/fixtures/trip-view.json` and `day3-patch.json`. It is also available at [Waymark](https://waymark.csie.org) through **Try the offline demo → Review**. This is a scripted example. The displayed operation names abbreviate the full JSON payload. The restaurant correction is a separate example of a concurrent change. Model names follow `milestone4/figures/architecture.html`, not an attribution to the recording.
- [NTU COOL modules](https://cool.ntu.edu.tw/courses/64477/modules) supply the lecture numbering. The team's architecture notes map these topics to code under `milestone3/apps/server/src/`.

| Lecture | Design choice | Implementation |
| --- | --- | --- |
| [6 · Harnessing AI Models](https://cool.ntu.edu.tw/courses/64477/modules/items/2738251) | Select context, separate quoted data and enforce structured output | `planner/prompt.ts`, `planner/schema.ts` |
| [8 · AI-Native Systems](https://cool.ntu.edu.tw/courses/64477/modules/items/2788702) | Route requests and fetch external facts in code | `memory/assist.ts`, `planner/facts.ts` |
| [9 · Agentic AI Systems](https://cool.ntu.edu.tw/courses/64477/modules/items/2788703) | Check the preview, send back precise errors and limit repair | `planner/check.ts`, `model/repair.ts`, `planner/travel.ts` |
| [10 · Human-Agent Interaction](https://cool.ntu.edu.tw/courses/64477/modules/items/2788704) | Ask for approval and prevent stale edits | `review/service.ts`, `discord/review-cards.ts` |

The user-study results come from the Milestone 3 build. The six design flaws on the user-study pages are fixed before the final report, and the new build is tested with more participants. Fixed travel estimates and scripted conversations are evaluation limits documented in `milestone4/technical/README.md` and `milestone4/user-study/protocol.md`.
