# Waymark final presentation

The [PDF](../GROUP_4_MILESTONE_4_SLIDES.pdf) is the English presentation for Group 4. The [speaker notes](notes.md) include a timed script and an optional video route. The five-minute Evaluation Results section has a divider only. The rest takes about ten minutes, followed by five minutes of Q&A after the full talk.

## Build

In this folder, run `make` once or `make watch` while editing. From the repository root, run `make -C milestone4/slides`. The build uses Typst 0.15.1, CeTZ 0.4.2 and the fonts from the frozen Milestone 2 presentation. The first build needs the Typst package cache or a connection to fetch CeTZ. The direct command from this folder is

```sh
typst compile --root ../.. --ignore-system-fonts --font-path ../../milestone2/slides_presentation/fonts slides.typ ../GROUP_4_MILESTONE_4_SLIDES.pdf
```

## Edit

- [slides.typ](slides.typ) assembles the sections. Add the team's slides to [evaluation.typ](evaluation.typ) immediately after the existing imports. The section 4 divider is already in the main file. The following pages renumber automatically.
- [motivation.typ](motivation.typ), [system.typ](system.typ), [methods.typ](methods.typ) and [closing.typ](closing.typ) contain the other sections. [theme.typ](theme.typ) adapts the original paper theme and [illustrations.typ](illustrations.typ) carries the opening drawings. [figures.typ](figures.typ) contains the screen crops and editable diagrams.
- Use the repository's Milestone 2 fonts and icons and Milestone 3 stills. Their relative paths also work in the source ZIP. The optional clip is separate from the PDF. It is a muted excerpt from 02:14 to 03:31 of GROUP_4_MILESTONE_3_DEMO.mp4. The stills are sufficient without playback.

## Sources and scope

- The [Milestone 4 brief, sections D and E](https://docs.google.com/document/d/1VFBGHJ9jJvz0iOkNL8I71LPN2krtLcncEW4ZgRxJV1w/edit?tab=t.0#heading=h.vj7x20lyht08) specifies the English talk, timing and PDF filename. The opening artwork follows `milestone2/slides_presentation/`. The Osaka chat is illustrative. The six interviews and Reel example come from the group's Milestone 3 report, section 1.1.
- Section 2 uses frames from the group's Milestone 3 recording. The April setup and map are separate from the January planning sequence. The remark about Day 1 comes from `milestone3/report/figures/discord-first-draft-full.png`. The current Discord branch correction and confirmation behavior follows `milestone3/apps/server/src/discord/README.md` at `c8e32af`.
- The architecture overview and its four detail slides follow the four layers in `milestone4/figures/architecture.html`. Selected Discord messages feed trip memory separately from a planning request. The repair arrow runs from the server to Sonnet. The only write to the accepted plan in this flow is an authorized **Apply** on a current proposal. Edit the drawing in `architecture-figure()` and the common stage names in `stages` in [figures.typ](figures.typ).
- The method example follows `milestone3/fixtures/trip-view.json` and `day3-patch.json`. It is also available at [Waymark](https://waymark.csie.org) through **Try the offline demo → Review**. This is a scripted example. The displayed operation names abbreviate the full JSON payload. The restaurant correction is a separate example of a concurrent change. Model names follow `milestone4/figures/architecture.html`, not an attribution to the recording.
- [NTU COOL modules](https://cool.ntu.edu.tw/courses/64477/modules) supply the lecture numbering. The team's architecture notes map these topics to code under `milestone3/apps/server/src/`.

| Lecture | Design choice | Implementation |
| --- | --- | --- |
| [6 · Harnessing AI Models](https://cool.ntu.edu.tw/courses/64477/modules/items/2738251) | Select context, separate quoted data and enforce structured output | `planner/prompt.ts`, `planner/schema.ts` |
| [8 · AI-Native Systems](https://cool.ntu.edu.tw/courses/64477/modules/items/2788702) | Route requests and fetch external facts in code | `memory/assist.ts`, `planner/facts.ts` |
| [9 · Agentic AI Systems](https://cool.ntu.edu.tw/courses/64477/modules/items/2788703) | Check the preview, send back precise errors and limit repair | `planner/check.ts`, `model/repair.ts`, `planner/travel.ts` |
| [10 · Human-Agent Interaction](https://cool.ntu.edu.tw/courses/64477/modules/items/2788704) | Ask for approval and prevent stale edits | `review/service.ts`, `discord/review-cards.ts` |

The closing example is a proposed interface. Fixed travel estimates and scripted conversations are design limitations documented in `milestone4/technical/README.md` and `milestone4/user-study/protocol.md`. The checklist illustrates a possible omission and presents no measured outcome.
