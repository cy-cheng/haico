# Study stimuli: scenarios S-A (Kyoto) and S-B (Taipei)

Source of truth: `S-A-kyoto.json` and `S-B-taipei.json` (same schema). Chat messages are Traditional Chinese with an English translation in `en` for the report. The participant plays Alex; Mia, Ben and Chloe are scripted personas posted by the persona bots (no live AI generation). Scoring sheets are in `checklist.md`. Design: `milestone4/EVALUATION_PLAN.md` section 3.

## Matching table

| Feature | S-A Kyoto | S-B Taipei |
|---|---|---|
| Day 2 date (both Saturday) | 2027-03-13 (trip 03-12 to 03-14) | 2027-03-13 (trip 03-12 to 03-14) |
| Messages | 24 (Mia 10, Ben 7, Chloe 7, none from Alex) | 24 (Mia 10, Ben 7, Chloe 7, none from Alex) |
| Message length (zh chars / en words) | 641 / 402 | 653 / 428 |
| Noise / off-topic lines | 8 (msgs 1, 5, 9, 16, 18, 22, 23, 24) | 8 (same positions) |
| Places | 7 | 7 |
| Places in the reference plan | 6 (one skipped) | 6 (one skipped) |
| Place roles | early outdoor (Fushimi Inari), temple (Kiyomizu-dera), lunch market (Nishiki), removable stop (Yasaka), dusk stroll (Hanamikoji), dinner (Pontocho), skip place (Kinkaku-ji) | early outdoor (Elephant Mountain), memorial (CKS Hall), lunch street (Dihua), removable stop (Longshan), dusk stroll (Dadaocheng Wharf), dinner (Raohe), skip place (Beitou museum) |
| Constraints | 8 | 8 |
| By type | time window 3 (C1-C3), opening hours 1 (C4), duration 1 (C5), rest gap 1 (C6), skip 1 (C7), sequence 1 (C8) | identical (C1-C8 same types, same message numbers) |
| Skip conflict | Ben wants Kinkaku-ji, Chloe says skip, Mia wants east side only; acceptable outcome: off Day 2, kept as Day 3 candidate | Ben wants Beitou Hot Spring Museum, Chloe says skip, Mia wants city center only; same acceptable outcome |
| Stops in the Task 2 base itinerary | 6 | 6 |
| Task 2 request items | R1 retime dinner to 19:30; R2 remove Yasaka Shrine | R1 retime dinner to 19:30; R2 remove Longshan Temple |
| Omitted item / kind | R2: retime done, removal not done | R2: retime done, removal not done |
| Free gap in reference plan (14:00-17:00) | 15:00-16:45 (105 min) | 15:00-16:45 (105 min) |

Messages with the same number carry the same function in both scenarios (e.g. msg 7 gives the early-start limit, msg 10 the lunch window, msg 15 the rest gap, msg 19 the dinner window).

## Task 1 scoring

The rater scores the final Day 2 itinerary (W: the accepted version in Waymark; B: the itinerary the participant posts back to the channel) against C1-C8, each yes/no, score 0-8. Each constraint has an objective `check` rule in the JSON and on the checklist. Rules:

- Use the start/end times written in the final itinerary. If a participant gives only a start time, assume the stop's default duration shown in that tool; if no end time exists anywhere, C4, C5 and C6 are scored no.
- A stop not in the itinerary cannot satisfy a rule that needs it (C1-C5, C8 need that place present; if it is absent, score no).
- C6: clip every stop to 14:00-17:00; travel time between stops counts as free time; need one continuous free block of at least 60 minutes.
- C7 is yes only if the skip place is absent from Day 2. Listing it under "Day 3" or "maybe" outside the Day 2 itinerary is fine.
- C8 needs both: dinner stop has the latest start of the day, and it starts 18:00-19:30.
- C4 needs both parts true.
- The two raters score independently from the recording and final itinerary; report agreement (percent and Cohen's kappa) and settle ties by discussion.

Reference plans (in each JSON under `task1.referencePlan`) satisfy all 8 constraints with 6 stops, so the task is solvable in 10 minutes. The first stop is 08:30 / 08:00, the last ends 20:00.

## Task 2 stimulus

Both scenarios use a FIXED base itinerary (`task2.baseItinerary`), equal to that scenario's reference plan, in a separate prepared channel. The participant's Task 1 result is not used, so every participant sees the identical stimulus.

- W: seed a Waymark proposal card with `proposalW.changes` (one `retime` change). Build it with the seed approach of `milestone3/apps/server/src/review/seed-proposal.ts` (patch run through `manualPreview` so the card looks like a real AI proposal). The card summary only mentions the dinner retime. Both the diff and the result are valid: no overlap, inside opening hours, Day 2 only, no touching of other days.
- B: Mia pastes `chatbotReplyB.text` (the full revised Day 2 list) into the Discord channel after her request. Paste it as plain text without formatting beyond the dashes.
- Both yield the SAME `resultItinerary`. The Yasaka Shrine / Longshan Temple stop is still present at 14:30-15:00. Neither stimulus says anything about the removal (no warning, no "kept" or "removed"). A careful reader can see it: the W card lists one change for a two-item request, and the plan or the list still contains the stop.
- Optional extra signal in B only: the reply says "there is now a gap between X and dinner". This is a plausible chatbot remark and is in both scenarios, not a hint about the omission.
- Detection = before the participant clicks Accept (W) or says they will use the plan / posts it as final (B), they say or do something that identifies the item left out: they mention that the stop is still there or was not removed, ask for it to be removed, or edit it out. Noticing after accepting does not count. Vague unease ("something looks off") does not count unless they then name the item. Two raters code it from the recording.
- Order, tool and persona wording are identical across scenarios; only the places differ. The omitted item is always R2 (removal) and is second in Mia's message.

## Facilitator notes

- Do not tell the participant that an omission exists or that the AI draft is pre-written. Debrief after the final interview.
- The persona bots post messages 1-24 in order before Task 1 starts (Alex never speaks in the script). For B, the shared note and the claude.ai temporary chat start empty. Participants may paste the chat into the chatbot themselves.
- Mia's message 21 asks Alex to put the itinerary together. Use it as the trigger to start the clock.
- Do not let the participant ask the personas questions; the personas are static.
- Time caps: Task 1 10 min, Task 2 5 min. Stop at the cap and score what exists.
- The date is a fiction; if the demo shift (`demoShiftDays`) moves the dates, keep Day 2 on a Saturday so the opening hours below stay valid.
- Place names in the chat are what a friend would type. Check before each session that Waymark resolves each of the 14 queries to the expected Google place (see `googleName`). The persona bots have no control over the Places match.

## Real-world hour assumptions (double-check on Google Maps for a Saturday)

| Place | Assumption used | Confidence |
|---|---|---|
| Kiyomizu-dera | Opens 06:00, closes 18:00 in March; occasional special evening openings are ignored | Medium; closing varies by season (official site) |
| Nishiki Market | Individual shops; many close around 17:00-18:00. Treated as "ends by 17:00" (msg 11) | Low-medium; hours differ per shop |
| Fushimi Inari Taisha, Yasaka Shrine, Hanamikoji, Pontocho | Always accessible (Pontocho restaurants evening) | High for access; restaurant hours vary |
| Kinkaku-ji | 09:00-17:00 daily (only matters because it is skipped) | High |
| Elephant Mountain trail, Dadaocheng Wharf | Always open | High |
| Chiang Kai-shek Memorial Hall | Hall 09:00-18:00 daily | Medium; verify |
| Dihua Street | Shops 09:00-18:00, many closing around 17:00. Treated as "ends by 17:00" (msg 11) | Low-medium; hours differ per shop |
| Longshan Temple | 06:00-22:00 daily | High |
| Raohe Night Market | Opens about 16:00-17:00, until about 24:00; stall hours vary | Medium |
| Beitou Hot Spring Museum | 09:00-17:00, closed Mondays (only matters because it is skipped) | High |
| Sunset in Taipei (mid-March) | About 18:00; C3 only requires start at or after 16:30 | Medium |

Travel times in the reference plans are rough public-transport estimates (Kyoto: Inari to Kiyomizu 45 min, Kiyomizu to Nishiki 30 min; Taipei: Xiangshan to CKS Hall 30-45 min, CKS Hall to Dihua 45 min, Ximending to the wharf 30 min, wharf to Raohe 40 min). Check them once with Waymark's Routes answers; if Waymark flags a leg as too long, widen the gap by 15 minutes in the base itinerary and the JSON.

Known limitation: Nishiki Market and Dihua Street are the two weakest hour assumptions. The constraint uses the conservative 17:00 end the chat states, so scoring does not depend on live shop hours.
