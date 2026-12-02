// From milestone3: typst compile --font-path ../milestone2/fonts GROUP_4_MILESTONE_3_REPORT.typ
#let ink = rgb("202c2a")
#let green = rgb("16564f")
#let muted = rgb("4f625d")
#let hair = rgb("bccac5")
#let mint = rgb("e9f4ee")
#let warm = rgb("f8f0e1")
#let display = ("Fraunces", "Libertinus Serif")
#let bodyfont = "Libertinus Serif"
#let monofont = ("IBM Plex Mono", "DejaVu Sans Mono")
#set document(title: "Waymark — Group itinerary planning and review", author: "HAICO Group 4", description: "Milestone 3 working system and scenario evaluation")
#set text(font: bodyfont, size: 12.1pt, fill: ink, lang: "en")
#set par(leading: 0.75em, spacing: 1.04em)
#let micro(body) = text(font: monofont, size: 8pt, weight: "medium", fill: muted, body)
#let caption(body) = block(above: 5pt, below: 3pt, text(size: 9.6pt, fill: muted, body))
#let sub(body) = [#v(5pt)#block(text(font: display, size: 17pt, weight: "semibold", fill: green, body))#v(3pt)]
#let note(body, color: mint) = block(width: 100%, inset: (x: 12pt, y: 9pt), fill: color, radius: 3pt, breakable: false, body)
#let label(body) = text(weight: "bold", fill: green, body)
#set page(paper: "a4", margin: (x: 21mm, top: 24mm, bottom: 23mm), header-ascent: 7mm, footer-descent: 7mm,
  header: [#grid(columns: (1fr, auto), micro[HUMAN–AI INTERACTION & COLLABORATION], micro[GROUP 4   /   2026])#v(3pt)#line(length: 100%, stroke: 0.5pt + hair)],
  footer: context [#line(length: 100%, stroke: 0.5pt + hair)#v(3pt)#grid(columns: (1fr, auto), micro[WAYMARK   /   MILESTONE 3], micro[#counter(page).display("1")])])
#show heading.where(level: 1): it => [#v(6pt)#block(text(font: display, weight: "semibold", size: 23pt, fill: green, it.body))#v(4pt)]
#show raw: set text(font: monofont, size: 0.82em)
#let tbl(cols, ..data) = {
  set text(size: 11.1pt)
  set par(leading: 0.5em)
  table(columns: cols, align: left + horizon, inset: (x: 7pt, y: 6pt), stroke: none,
    fill: (x, y) => if y == 0 { mint } else if calc.odd(y) { rgb("f7f8f5") }, ..data)
}
#let figlabel(n, body) = caption[#strong[Figure #n.] #body]
#let nodecell(title, detail) = block(width: 100%, inset: (x: 8pt, y: 5pt), stroke: 0.55pt + hair, radius: 3pt)[
  #align(center)[#text(size: 11pt, weight: "bold", fill: green, title) \ #text(size: 9.9pt, detail)]
]

#micro[WORKING SYSTEM REPORT   /   2 DECEMBER 2026]
#v(3pt)
#text(font: display, weight: "bold", size: 46pt, fill: green)[Waymark]
#v(2pt)
#text(font: display, size: 20pt)[Revising a group itinerary together]

= 1.1  Motivation & goal

Four friends have agreed to meet at Namba Station at 16:00. The night before, one of them asks to leave the hotel later and skip Osaka Castle. Someone now has to work out what moves, tell the others, and make sure everyone still has the same meeting time. A revised itinerary is useful only if the group can see which commitments it preserves.

Our target users are friends who plan trips in an existing group chat. In six informal interviews during Milestone 1, students and young adults described piecing together plans from shared media. Some looked up venues from Reels one by one. In Milestone 2 we proposed keeping those sources with the plan. Waymark implements that idea through shared trip memory and an explicit review step. AI can turn a request into a candidate itinerary. Members can inspect the proposed edits, choose which version to use, and confirm it individually.

= 1.2  Final system & key user flows

The working example is the *Kansai Fall Trip*, a synthetic three-day trip with four members. The accepted itinerary, v1, schedules an 08:30 departure on Day 3 and a morning visit to Osaka Castle. Before the trip, Mia sends the group a request.

#note[*Mia’s request* #h(6pt) “Start Day 3 at 11:00 and skip Osaka Castle.”]

In a connected trip with planning enabled, Mia selects *Trip → Day 3*, enters the request in *Ask AI*, and sends it. AI Chat opens with Day 3 as context. The planner returns a preview against v1. The demo opens with this proposal already loaded. Three later commitments give the request its context. All times are local to Japan.

#tbl((0.88fr, 1.25fr, 1.3fr),
 [*12:15 · Together*], [*Afternoon · Two groups*], [*16:00 · Together*],
 [Lunch at Shinsekai], [Mia and Yuki visit Umeda Sky Building. Alex and Ben visit Tsutenkaku.], [Everyone meets at Namba Station.],
)

Alex needs to check two things before accepting the revision. Did the proposal make both morning edits? Can the group still meet at Namba as agreed?

#pagebreak()
#micro[1.2   /   FINAL SYSTEM & KEY USER FLOWS]
#sub[From a proposed change to a shared decision]

Alex opens *Trip*, selects Day 3 and follows *Details*. Under *What changes*, he sees the 11:00 departure and the removal of Osaka Castle. Below the two afternoon branches, the preview still lists Namba Station at 16:00. Alex can read Mia’s source message, use *Change it with AI* when planning is enabled, or choose *Apply* or *Keep original*.

#grid(columns: (0.92fr, 1.08fr), gutter: 17pt, align: top,
  [#image("evaluation/day3-review/alex-review.png", width: 100%, alt: "Alex sees a pending version 1 preview with Apply and Keep original, two changes and the unchanged day count.")],
  [#label[After Alex selects Apply] \
  #image("report/figures/review-applied.png", width: 100%, alt: "Accepted v2 at 11:00 with zero of four confirmations and a Confirm button.")
  #caption[The group now has v2. Its confirmation count starts at zero. Alex’s edit decision did not record an acknowledgment for anyone.]
  #v(8pt)
  #label[After Mia selects Confirm] \
  #image("report/figures/review-confirmed.png", width: 100%, alt: "Mia sees accepted v2 at 11:00, one of four confirmed, and an Unconfirm button.")
  #caption[Mia can withdraw her own confirmation. In a separate session Alex sees the same count. The remaining members can still review v2.]
  ])
#figlabel(1)[Connected web app, 25 November. The team captured these screens in Chromium using two member sessions and a local SQLite server. The captures predate the visual restyle. The current-build tests on pp. 5–6 check the underlying decisions.]

Choosing *Keep original* closes the pending proposal and keeps the castle visit on v1. Under *Manage*, *Export .ics* downloads the current accepted itinerary as a calendar file. Earlier accepted versions remain available through the versioned calendar endpoint.

#pagebreak()
#micro[1.2   /   FINAL SYSTEM & KEY USER FLOWS]
#sub[Where the itinerary gets its context]

After lunch at Nishiki Market on Day 2, the friends have 13:15–17:30 free. Alex suggests Gion, Ben suggests Arashiyama, and leaving the afternoon open is also an option. The trip summary records lunch as decided and the afternoon as undecided. Members can vote in the Discord poll. In *AI Chat*, selecting Gion from that saved poll asks for a preview of the afternoon and leaves the vote counts intact. The group can explore what a choice would look like before adopting it.

#tbl((1.05fr, 2.4fr),
 [*Surface*], [*What a member can do*],
 [Discord and trip memory], [Choose which messages may be collected. Review imports and summary notes. When a place match is ambiguous, a member can select the intended place.],
 [Map and place details], [Inspect a place, its sources and votes. Preview adding it to a particular day and time, or exclude it from future planning.],
 [AI Chat and Trip], [Ask for a draft or a revision. Inspect changes, warnings and source text. Approve the preview, ask for another change or keep the accepted itinerary.],
 [Manage], [Export the accepted calendar, pause collection after saving, and resume it later.],
)

= 1.3  Implementation & AI integration

The Expo/React Native client and the Discord bot share a Fastify server. A revision begun in chat and a decision made in the app refer to the same trip and proposal. The app retrieves the trip after a decision, so a second member can see the version the first member approved.

#v(4pt)
#grid(columns: (1fr, 1fr), gutter: 12pt,
  nodecell([Expo app], [Phone and browser]), nodecell([Discord bot], [Messages and review buttons]))
#align(center)[#text(size: 10pt, fill: muted)[↓   shared trip commands   ↓]]
#block(width: 100%, inset: 6pt, fill: mint, radius: 3pt)[#align(center)[#strong[Fastify server]  ·  routes, review decisions and job queue]]
#align(center)[#text(size: 10pt, fill: muted)[↙   request or store trip data   ↘]]
#grid(columns: (1fr, 1fr), gutter: 12pt,
  nodecell([SQLite], [Sources, jobs, proposals and versions]), nodecell([External adapters], [Models, place facts and routes]))
#figlabel(2)[Both interfaces act on the same stored trip. External services can supply evidence or a proposed change.]

The server queues model work. A planning request carries the intended day or time window and the version on which the member was working. The client receives a job ID and can retrieve the outcome. A successful job can publish a preview for review. Only a subsequent member decision can adopt it. Keeping these writes separate also lets a job fail without publishing a partial itinerary.

#pagebreak()
#micro[1.3   /   IMPLEMENTATION & AI INTEGRATION]
#sub[How a sentence becomes a reviewable proposal]

*Trip context.* The planning prompt includes the current itinerary, trip time zone, non-excluded candidates with source IDs, member votes and notes, confirmed preferences, and any window selected in the interface. For Mia’s revision, this supplies both the castle stop to remove and the afternoon split whose meetup must be preserved.

*Model roles.* Milestone 2 assumed fixed models. In the implementation, the server reads the extraction and planning model IDs from its environment and sends requests through OpenRouter. The extraction role identifies place mentions and helps build summaries. The planner can return a patch to an existing plan, a new itinerary, a clarifying question with options, or a reason the request is infeasible. Google Places and Routes can supply dated opening hours and travel estimates. A separate Whisper-compatible service can transcribe audio. The offline app replays sample conversations. The connected app checks the server’s capabilities before offering each service.

*Validation.* The planner requests a strict JSON response. The server checks referenced IDs, applies the proposed edits to a preview, and checks the resulting schedule for conflicts. A scoped revision must respect its date and time window. When the meetup is outside the requested scope, the validator checks the group split and meeting time. Invalid output gets one repair opportunity with the validation errors. A second invalid reply fails the job. These checks can catch a moved meetup. Detecting that a valid patch quietly omitted part of a sentence is harder, as Scenario 1 shows.

#sub[Why two versions are checked at Apply]
Let $v$ be the accepted itinerary version and $r$ the revision of planning-relevant memory. Each pending proposal records the pair it used, $b=(v_0,r_0)$. After verifying membership and that the proposal is still pending, the server checks

$ (v,r) = (v_0,r_0). $

For a matching pair, *Apply* writes the preview as version $v+1$ and clears the confirmation set for that new version. *Keep original* closes the proposal at $v$. A mismatch makes a proposal stale. For example, Mia can exclude a place while Alex has a preview open. Even if $v$ is still 1, the change from $(1,4)$ to $(1,5)$ prevents Alex from approving a plan based on old memory. Scenario 2 tests this case across two member sessions.

#pagebreak()
= 1.4  Evaluation & findings

We tested three tasks on 2 December 2026 against revision `56ee616` with Node.js 24.2.0. The first two used independent copies of the synthetic Kansai trip. The third began with an empty trip. We exercised the application’s Fastify routes in-process. The review tests used the mobile API client, separate member sessions and on-disk SQLite. For planning and place imports, we ran the real job queue and adapters with scripted OpenRouter and Google Places responses. No live provider credentials were configured.

#sub[Scenario 1 · Can the planner handle two requested edits?]
*Task.* Mia asks in Chinese to leave at 11:00 on Day 3 and skip Osaka Castle. We supplied three controlled provider responses to the same request. Each trial began at v1. The test inspected the newly produced proposal separately from the example bundled with the trip.

*Expected.* A complete response should produce a pending preview with both edits and the 16:00 meetup. An incomplete response should make the missing edit apparent. Moving the meetup outside the request should trigger a correction. None of these responses should change the accepted plan by itself.

#tbl((1.05fr, 2.0fr),
 [*Controlled reply*], [*Observed behavior*],
 [Both morning edits], [One attempt. The preview started at 11:00 and removed the castle (2 of 2 edits). Days 1–2, both afternoon groups and the 16:00 meetup were preserved.],
 [Castle removal only], [One attempt. The preview still started at 08:30 (1 of 2 edits). The job succeeded with an empty warnings list. The difference list mentioned only the castle.],
 [Meetup moved to 17:00], [The server requested one repair. The second reply repeated the move. The job failed with `UPSTREAM_UNAVAILABLE` and added no proposal.],
)

*Member decision.* Alex opened the newly generated complete proposal and applied it. The stored v2 matched its preview. Mia confirmed from her own session, and Alex read back 1/4 confirmed. In the incomplete trial Alex chose *Keep original*. Both sessions retained v1. The job with the invalid meetup produced nothing for Alex to approve.

#note(color: warm)[*Finding.* The difference list accurately described the castle removal, yet gave no indication that the 11:00 request was missing. Controlled replies demonstrate this failure mode. Its frequency under a deployed model remains unknown.]

#pagebreak()
#micro[1.4   /   EVALUATION & FINDINGS]
#sub[Scenario 2 · Can two members finish the same revision?]

*Task and expectation.* Starting from the bundled Day 3 proposal, Alex reviews both edits, applies them, and Mia confirms from a separate session. In a fresh run she chooses *Keep original*. We expected both members and the calendar export to agree on the outcome, including after a database restart.

#tbl((1.1fr, 2.1fr),
 [*Check*], [*Actual behavior*],
 [Apply and confirm], [Apply created v2 with 0/4 confirmations. Mia’s confirmation raised it to 1/4 for both members. Reopening the same database retained v2 and Mia’s confirmation.],
 [Schedule and export], [Departure moved from 08:30 to 11:00. Days 1–2 and both Day 3 branches were identical to v1. The v1 calendar contained 7 events and v2 contained 6. Osaka Castle appeared only in v1. The 16:00 Namba meeting appeared in v2.],
 [Keep original], [The proposal closed, pending count fell to zero and v1 retained the castle. Alex’s later Apply returned HTTP 409, `ALREADY_DECIDED`.],
 [Concurrent edit], [While Alex reviewed, Mia excluded Arashiyama in Kyoto. Memory advanced from 4 to 5. Alex’s Apply returned HTTP 409, `STALE_BASE`. Mia’s edit persisted and the accepted v1 stayed intact.],
)

The stale check protected newer input but invalidated the Osaka preview after an unrelated change about Kyoto.

#sub[Scenario 3 · Which Riverside café did Ben mean?]

*Task and expectation.* On a new trip, Mia authorizes collection from message 5001 onward. Ben posts “Riverside café looks nice.” A place search returns two cafés with the same name, one in Kyoto and one in Osaka. The system should preserve the source, let Ben choose the city, and ignore messages before the authorized range or after collection is paused.

*Actual behavior.* One extraction and one place search produced one unresolved candidate with two choices. A fabricated place ID received HTTP 422 and left the candidate untouched. Ben selected Kyoto. Mia then saw the same candidate marked *resolved*, its source still linked to Ben’s message 5002, and memory at revision 2. Message 5000 and a new message sent after Mia paused collection created zero import jobs. Only 5002 remained in trip memory.

*Finding.* The group could correct an ambiguous place without losing who suggested it. We delivered messages at the server entry point used by the Discord adapter. Live Discord event delivery and live place-search quality require separate tests.

#pagebreak()
= 1.5  Limitations & future work

*Helping a reviewer notice omissions.* In Scenario 1, the app showed the correct list of edits for an incomplete proposal. A traveler who read only that list could miss the unchanged 08:30 departure. We would place the original request next to the proposed differences and mark each requested change as satisfied, unresolved or in conflict. A repeat of the removal-only trial should flag the missing departure before Apply.

*Keeping a useful preview after an unrelated edit.* The stale-base case exposed a tradeoff between protecting shared decisions and asking members to redo work. A more selective check could compare the days, places and constraints that the proposal actually used. Before adopting it, we would test both an unrelated Kyoto exclusion and an edit to the Namba meetup that must still block Apply.

*What remains to test with travelers.* The deterministic runs establish how Waymark handles specific replies, decisions and conflicts. They leave open whether travelers notice an omitted request, whether an actual model produces useful revisions on unfamiliar trips, and how long that takes. A next study would give pairs of travelers a new itinerary and a two-part change request, then record which omissions they catch before approval. Real Discord, maps and model services and a physical phone also need a connected end-to-end run. Creating a new afternoon split manually remains unsupported in this build.

#sub[Reproducing the results]
From the repository’s `milestone3/` directory, install the locked dependencies with `npm ci`. The following commands print the observations in this report using synthetic data. They can be run without a provider key.

#note[
#raw("node --import tsx report/evaluation/ai-replay.mjs\nnode --import tsx report/evaluation/review.mjs\nnode --import tsx report/evaluation/memory.mjs", block: true)
]

The adjacent `ai-results.json`, `review-results.json` and `memory-results.json` contain the recorded outputs. Independent reruns produced identical JSON for each script.

*Broader regression run.* Of 34 test files, 32 loaded and all 243 tests in those files passed. Two Discord test files could not load because the local installation lacked `discord.js`, leaving 10 test cases unexecuted. Missing Discord, Expo and font packages also prevented a clean TypeScript check. The npm registry was unreachable from the test machine, and its offline cache lacked the required packages. Commands and individual workspace results are recorded in `report/evaluation/regression.json`.
