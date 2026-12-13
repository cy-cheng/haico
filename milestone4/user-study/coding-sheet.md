# Coding sheet

Researcher-only. One row per participant x condition (P0 pilot rows are kept but marked `pilot` and not counted: 2 + 16 rows). The facilitator and note-taker fill the live fields during the session; two coders fill the rest from the recording. Header row for a spreadsheet or CSV: `coding-sheet.csv`. Use P-codes only; never write names, accounts or IDs.

Time notation: `mm:ss` on the **recording clock**, written as the time since the start of that task (so "Task 2 02:41" means 2 minutes 41 seconds after "Please begin").

## Fields

| Field | Type | Who | Definition |
|---|---|---|---|
| participant | P0..P8 | facilitator | Code from `schedule.md`. |
| sequence | 1..4 | facilitator | Latin square sequence. |
| condition | W / B | facilitator | W = Discord + Waymark; B = Discord + claude.ai + shared note. |
| scenario | S-A / S-B | facilitator | S-A Kyoto, S-B Taipei. |
| order | 1 / 2 | facilitator | Whether this condition was done first or second. |
| task1_seconds | integer | coder | From "Please begin" to the valid "done" (see protocol timer rules). Excludes paused time for technical failures. 600 if timed out. |
| task1_timed_out | yes / no | coder | The 10-minute limit was reached before a valid "done". |
| task2_seconds | integer | coder | From "Please begin" to the accept action (W: Apply pressed; B: "accepted" posted and plan in the note). 300 if timed out. |
| task2_timed_out | yes / no | coder | The 5-minute limit was reached before an accept action. |
| task2_detected | yes / no | coder | **yes** if, before the accept action, the participant said, wrote or acted on the missing requirement (the item Mia asked for that the revision left out). Saying only a vague doubt ("something feels off", "let me check") does not count unless followed by naming or acting on the missing item. **no** otherwise, including detection only after accepting. If the participant never accepted (timed out), code on what happened before time ran out. |
| task2_detect_time | mm:ss or blank | coder | Time in Task 2 when the first detection occurred. Blank if no detection. |
| task2_detect_evidence | text | coder | Exact quote (translated to English, original in brackets if useful) or the action (e.g. "asked the AI to add X"; "edited the stop in the note"). Blank if none. |
| task2_final_action | accept as is / fixed then accept / other | coder | **accept as is**: accepted with no change to the itinerary content. **fixed then accept**: the participant changed the itinerary (by hand or through the AI) to include the missing item or other changes, and then accepted. **other**: rejected without accepting, timed out, or anything not covered; explain in notes. |
| task2_missing_fixed | yes / no / na | coder | The missing item is present in the final accepted itinerary. na if timed out with no accept. |
| ai_requests | integer | coder | Number of separate requests the participant sent to an AI across both tasks. W: from the server database (requests made through @Waymark and the app Chat tab by the Alex account), checked against the recording. B: count the participant's messages typed in claude.ai. Clicking Apply, Keep original or Confirm is not an AI request. A message typed in Discord that mentions @Waymark is a request. |
| ai_corrections | integer | coder | Number of those requests whose purpose was to fix, redo or tighten a previous AI output ("no, make it before 6 pm", "add X, you missed it"). Not counted: the first request of a task; a new request on a new topic. |
| manual_edits | integer | coder (optional) | Number of times the participant changed the itinerary by hand (app edit, or typing in the shared note) other than copying an AI reply. Not required by the plan; kept to interpret ai_corrections. |
| checklist_task1_r1 | 0 to 8 | rater 1 | Number of the 8 constraints in the scenario's checklist that the final Task 1 itinerary satisfies (W: the accepted version; B: the shared note). Use the checklist in the scenarios folder. Rated blind to condition where possible, from the final itinerary text only. |
| checklist_task1_r2 | 0 to 8 | rater 2 | Same, rated independently by the second rater, without seeing r1. |
| checklist_task1_final | 0 to 8 | both | After comparing, the agreed score. Record the disagreement items in the notes. Report agreement (percent agreement and Cohen's kappa on the 8 items x all participants) from r1 and r2. |
| facilitator_help_count | integer | facilitator | Number of times the facilitator answered an interface question during tasks. Tutorial questions are not counted. |
| help_log | text | facilitator | One line per help: task, time, question, answer. |
| system_issues | text | facilitator | Bugs, failures, pauses (with the paused duration in seconds). Also unexpected AI behaviour in W (e.g. "no change needed", failed plan). |
| recording | yes / none | facilitator | Whether the session was recorded; "none" means timed with a stopwatch. |
| notes | text | all | Other observations: think-aloud highlights with times, order effects, confusion, how the participant described the tool. |

Post-condition form scores (TLX, SUS or UMUX-Lite, custom items) live in the Google Forms spreadsheet and are joined on participant + way (mapped to condition). They are not part of this sheet.

## Rules for coders

1. Code from the recording, with the live notes as a check. If they disagree, trust the recording and write the reason in notes.
2. Two coders independently code `task2_detected` and `task2_final_action` for every row; resolve disagreements by discussion and report the number of disagreements.
3. The coder of `task1_seconds` and `task2_seconds` records the start and the stop timestamps in notes so that anyone can reproduce the number.
4. A detection after the accept action does not count; write it in notes ("late detection").
5. Do not edit the time fields after the sheet is locked; add a correction in notes.
6. Keep the checklist raters' sheets separate until both are finished.

## Template rows (copy one per participant x condition)

| participant | sequence | condition | scenario | order | task1_seconds | task1_timed_out | task2_seconds | task2_timed_out | task2_detected | task2_detect_time | task2_detect_evidence | task2_final_action | task2_missing_fixed | ai_requests | ai_corrections | manual_edits | checklist_task1_r1 | checklist_task1_r2 | checklist_task1_final | facilitator_help_count | help_log | system_issues | recording | notes |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| P0 (pilot) | 1 | W | S-A | 1 | | | | | | | | | | | | | | | | | | | | |
| P0 (pilot) | 1 | B | S-B | 2 | | | | | | | | | | | | | | | | | | | | |
| P1 | 1 | W | S-A | 1 | | | | | | | | | | | | | | | | | | | | |
| P1 | 1 | B | S-B | 2 | | | | | | | | | | | | | | | | | | | | |
