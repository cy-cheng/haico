// From milestone3: typst compile --font-path ../milestone2/fonts GROUP_4_MILESTONE_3_REPORT.typ
#import "report/figures/planning-flow.typ": planning-flow
#import "report/figures/evidence-zoom.typ": evidence-zoom
#set document(title: "Waymark", author: "HAICO Group 4",
  description: "Milestone 3 report on group itinerary planning and review")
#set page(paper: "a4", margin: (x: 24mm, top: 21mm, bottom: 22mm),
  numbering: "1", number-align: center)
#set text(font: "Libertinus Serif", size: 12pt, fill: black, lang: "en")
#set par(justify: true, leading: 0.68em, spacing: 0.85em)
#set heading(numbering: none)
#show heading.where(level: 1): set text(size: 16pt)
#show heading.where(level: 1): set block(above: 1.1em, below: 0.6em)
#set figure(gap: 6pt)
#show figure: set block(above: 12pt, below: 12pt)
#show figure.caption: set par(justify: false, leading: 0.45em)
#show figure.caption: set text(size: 10.4pt)
#let still(file, desc, width: 100%) = image("report/figures/" + file, width: width, alt: desc)
#let ruled-table(columns, ..cells) = {
  set text(size: 11pt)
  set par(justify: false, leading: 0.45em)
  table(columns: columns, inset: (x: 6pt, y: 6pt), align: left + horizon,
    stroke: none, table.hline(stroke: 0.7pt), ..cells, table.hline(stroke: 0.7pt))
}

#align(center, grid(
  columns: (auto, auto), column-gutter: 8mm, align: horizon,
  text(font: ("Fraunces", "Libertinus Serif"), weight: "bold", style: "italic", size: 38pt)[Waymark],
  still("waymark-cover.svg", "Two shared media cards and a Waymark chat message lead to a group itinerary.", width: 27mm),
))
#v(5mm)

= 1.1  Motivation & goal

Four friends have lunch together in Tamsui. Mia and Alex want to visit Bopiliao, while Ben and Yuki would rather see Dihua Street. All four still plan to meet at Taipei Main Station at 16:00. When someone updates the afternoon plan in the group chat, how does each traveler know which way to go and when to meet the others?

Our target users are friends who plan trips in a group chat. In our six Milestone 1 interviews, one traveler described looking up places from shared Reels one by one. When a delay disrupted that traveler’s own trip, the group searched Google Maps for nearby places and discussed where to go next. Other accounts described one person planning while companions voted or split up when they disagreed. We carried these observations into Waymark. Shared trip memory keeps the suggestion and its source together, and adopting a revision and acknowledging it are two separate actions. One friend can update the itinerary while each traveler can check the plan they are being asked to follow.

= 1.2  Final system & key user flows

Waymark is designed as a phone app. We built its four screens (AI Chat, Map, Trip and Manage) in Expo and React Native and exported client bundles for Android, iOS and the web. We configured Android and iPhone preview builds with EAS Build. Distributing our iPhone build to registered test devices requires a paid Apple Developer Program membership. For this milestone, the group opens the web version at #link("https://waymark.csie.org")[waymark.csie.org] directly from Discord.

The video uses two Taipei examples. In the setup sequence, Alex mentions #raw("@Waymark") in Discord, follows *Open in app* and creates an April 2–4 trip in the Asia/Taipei time zone. *Manage* shows him as the organizer and identifies the linked channel. The planning and review sequence follows a January 15–17 itinerary. The draft, the accepted v1 and its calendar link document the group’s decisions for the January plan. A separate example on p. 3 follows one locally stored trip through review and export.

#figure(still("discord-activation-full.png", "Alex mentions Waymark. The bot asks him to create the trip and offers an Open in app button.", width: 81%),
  caption: [Alex’s first mention and Waymark’s reply in Discord (1:07).])

#pagebreak()
The group controls which part of its conversation Waymark can read for the trip. The new trip initially shows *Not collecting*. After the four members appear in the app, Mia chooses *From now on* in Discord. As members share places, the bot posts cards for suggestions including Taipei 101, Xiangshan Hiking Trail and Shilin Night Market. A card gives the group a place to react without interrupting the conversation.

Chloe asks Waymark to summarize the discussion. The resulting card records seeing Taipei 101 from the outside as a decision. It leaves the evening activity open and offers a vote between the Xiangshan night view and snacks at Shilin Night Market. At 2:52 the two options have two votes each. The card leaves both options visible. Section 1.5 follows what the group did with this tie.

The app’s map lists nine places. Opening Yongkang Beef Noodles shows Mia’s Reel and links to her Discord message. For Chun Shui Tang, a member selects Zhongzheng from five addresses. The saved place still shows Chloe’s original suggestion to get bubble tea after Longshan Temple. In the later build, a member can choose *Other branches* on the Discord card to correct Waymark’s initial selection, and the app shows who made the change alongside the old and new branches.

#figure(still("map-place-source-full.png", "The full map view shows Yongkang Beef Noodles, Mia’s Reel and the link to the original Discord message.", width: 91%),
  caption: [The restaurant on the map and Mia’s original recommendation (2:20).])

#figure(still("map-branch-choice-full.png", "Waymark’s map stays visible while a member selects the Zhongzheng branch of Chun Shui Tang from five addresses.", width: 91%),
  caption: [A member selects the Zhongzheng branch while the surrounding map remains visible (2:26).])

#pagebreak()
In the January draft, Shilin and Xiangshan fall on separate evenings. Mia asks to move Shilin to Day 1, Xiangshan to Day 2 and Huashan to Day 3. Ben reads the revision and selects *Apply*. Each traveler confirms v1 individually. At 4/4, Mia selects *Save & finish* and Discord offers the calendar link.

#figure(
  stack(dir: ttb, spacing: 5pt,
    still("discord-first-draft-full.png", "Chloe and Mia request a revision beneath the January draft in Discord.", width: 61%),
    still("discord-calendar-full.png", "Discord pauses collection and offers a private calendar download for the accepted January itinerary.", width: 61%)),
  kind: image,
  caption: [From Mia’s revision request (3:10, top) to the calendar link for January itinerary v1 (3:30, bottom).])

To reproduce a split on one itinerary, open Day 2 of the bundled *Taipei Fall Trip* on a connected server. Under *Edit → Split the group*, choose where the travelers part, assign members and stops to each group, and set the meetup. Select *Use this split → Done* to review the proposal.

#figure(still("manual-split-taipei.svg", "Mia and Alex visit Bopiliao Historic Block and Ben and Yuki visit Dihua Street after lunch at Tamsui Old Street. Both groups meet at Taipei Main Station at 16:00."),
  caption: [The manual split stored in v2 of the November 21 trip. The two branches share a departure stop and a meetup. All times are local to Taipei.])

Alex applied the split. Mia confirmed v2 in a second session, both saw 1/4, and the calendar contained both visits and the 16:00 meetup. Tapping Group A’s return leg on the map opens *Transport*. A fixed Google Routes reply offered a 21-minute walk–rail–walk option from Bopiliao to the station. *Use* created a proposal for that leg while v2 remained current.

#pagebreak()
= 1.3  Implementation & AI integration

Waymark has two entry points. In Discord, a message or a button click reaches the server through the discord.js gateway. The Expo/React Native app sends HTTP requests to Fastify. Both entry points call the same trip services. A SQLite database holds the source messages, place candidates, planning jobs, pending proposals, accepted itineraries and confirmations. This lets two members look up the same decision from different interfaces.

#figure(still("system-architecture.svg", "Discord enters through discord.js and the app through Fastify. Both reach the shared trip service and worker. SQLite stores state, OpenRouter handles language tasks, and Google Maps supplies place and route information."),
  caption: [The two paths into a trip. The worker uses OpenRouter for extraction and planning, and Google Places and Routes for geographic information.])

Consider Chloe’s tea suggestion. The collection settings determine whether the message enters trip memory. A worker sends the authorized text to the extraction model through OpenRouter. Waymark can then look up the extracted name through Google Places. Several branches can share a name. Storing the candidates alongside the source lets the app show the alternatives and lets a member choose the right one. The selected branch becomes available to future plans, and Chloe’s message remains available to the reviewer.

The extraction model also summarizes what the group has decided and what remains open. Each note cites messages in the requested range, and the server checks those references. In the later build (`75244bd`), the summary and planning prompts tell the model who marked a place *Must go*, *Want to*, *No opinion* or *Skip*. If one friend wants to go and another votes to skip, the summary prompt asks the model to keep the choice open and name both voters. The planning prompt gives *Must go* places first priority when scheduling visits.

Milestone 2 (pp. 24 and 41) specifies Claude Haiku 5.5 for reading shared links and Claude Opus 5.5 for drafting and revising itineraries. The implementation selects its extraction and planning models independently in the server configuration. For a revision, it sends the planning model the member’s request, current itinerary, time zone, eligible places, votes and any selected time window. Google Places and Routes can supply opening hours and travel estimates when configured.

In the Taipei filming session, Mia’s Discord message triggered a live OpenRouter planning call. The progress card shows the job reading 12 messages and matching seven places. Her instruction to move Shilin to the first evening appears in the source of the revised preview, which lists Shilin from 18:00 to 21:00 (3:10–3:12). The submitted recording shows the request and result. It does not display OpenRouter’s model ID for the call.

#pagebreak()
When a planning job starts, the server records which itinerary and trip memory it read. The planner returns structured data. A reply can propose edits to an itinerary, draft a new one, ask a clarifying question or explain why a request is infeasible. For a proposed edit, the server checks the referenced places and permitted operations, applies the changes to a preview, and checks the proposed schedule against the selected scope. An invalid response gets one repair attempt with the errors. If that attempt also fails, the job ends without a new proposal.

#figure(planning-flow(), kind: image,
  caption: [Mia requests a Day 3 edit in the bundled Taipei trip. Alex reviews the proposed changes before deciding whether to apply them.])

Suppose the group asks Waymark to revise only the morning. The afternoon already includes two separate visits and a 16:00 meetup. The server compares those stops and the meetup time with the accepted itinerary. A proposal that moves the meetup falls outside the requested window and goes back to the model for repair.

A valid preview still requires a member’s decision. While Alex is reviewing a proposal, someone else could accept a newer itinerary or change a place that the proposal uses. Let $v$ be the current itinerary version and $r$ the revision of planning-relevant trip memory. A pending proposal records the pair $(v_0, r_0)$ from its planning context. Once membership and pending status have been checked, *Apply* requires
$ (v, r) = (v_0, r_0). $
For example, a preview built at $(1, 4)$ is stale if a member updates the memory to $(1, 5)$. The version number alone would miss that edit. A matching pair lets the server save the preview as version $v+1$ with an empty set of confirmations. *Keep original* closes the proposal and preserves the accepted itinerary.

#figure(still("proposal-review.svg", "Apply checks the itinerary version and memory revision. A match creates a new version with zero confirmations. A mismatch requires a fresh review. Keep original closes the proposal."),
  caption: [A member can adopt a pending proposal, keep the original or return to a newer trip state. Individual confirmations belong to the accepted version.])

In the film, Ben’s decision establishes which schedule the group will use. A checkmark appears beside Mia’s name when she confirms that version herself.

#pagebreak()
= 1.4  Evaluation & findings

We evaluated three tasks using a scripted Taipei walkthrough and controlled replays. The final demo records the messages, choices and times a member could see. We also reproduced the archived Kansai evaluations at revision #raw("5fdc155"). They use fixed model and place-search replies, the server’s job queue, and separate member sessions against SQLite. These checks let us hold a request constant while changing the reply, or inspect the stored itinerary after restarting the server.

First, we tested whether a member could correct an ambiguous place without losing the suggestion behind it. We expected a choice of branches and a link back to the original message. In the film, selecting Zhongzheng resolves Chun Shui Tang and preserves Chloe’s message. In a controlled replay, Ben posts “Riverside café looks nice.” The search returns cafés in Kyoto and Osaka. A fabricated place identifier receives HTTP 422, after which both choices remain available. Ben selects Kyoto. Mia sees that selection linked to Ben’s original message. A message before the collection boundary and another sent after collection paused produced zero import jobs.

Second, we followed the group’s revision of its three-day draft. Mia asked for Shilin Night Market on the first evening, Xiangshan on the second evening, and Huashan on the third afternoon. We expected each visit to move to its requested slot and the group to see the revised schedule before adopting it.

#figure(kind: table, ruled-table((1fr, 1.25fr, 0.85fr),
  table.header([*Day*], [*Requested placement*], [*Preview*]), table.hline(stroke: 0.45pt),
  [Day 1], [Shilin in the evening], [18:00–21:00],
  [Day 2], [Xiangshan in the evening], [17:30–19:30],
  [Day 3], [Huashan in the afternoon], [14:30–17:00]),
  caption: [The three requested visits in the revised Taipei preview (3:12).])

#figure(evidence-zoom("request", width: 72%), kind: image,
  caption: [Discord shows the proposed times and Mia’s source message together (3:12).])

All three visits landed in the requested slots. The preview cited Mia’s and Ben’s messages alongside the new times.

#pagebreak()
Third, we checked what the group could see after adopting the Taipei itinerary. When Ben selected *Apply*, the revised schedule became v1. The Discord card displayed the version number and a checkmark beside each member who confirmed it. At 3:24, Mia, Alex, Ben and Chloe each had a checkmark, bringing the count to 4/4. Mia then selected *Save & finish*. At 3:30, Discord showed that collection had paused and offered a private calendar download for the same January itinerary.

#figure(evidence-zoom("confirmation", width: 94%), kind: image,
  caption: [The four members have confirmed itinerary v1. The group can now save it and finish collecting messages (3:24).])

The controlled Kansai replay let us check the same workflow across two sessions and a server restart. Applying a revision created v2 with 0/4 confirmations. Mia confirmed from a second session, and both sessions showed 1/4. After the restart, the server still returned v2 with Mia’s confirmation. The exported calendar reflected the accepted revision. It contained six events, including the 16:00 meetup, compared with seven in v1.

We also checked what happens when a member chooses *Keep original* or returns to an older preview. Keeping the original preserved v1. In a separate run, trip memory changed from revision 4 to 5 while a proposal was pending. When the member tried to apply it, the server returned HTTP 409 and the group stayed on v1.

All three controlled replays matched the archived Kansai results in `report/evaluation/`.

#pagebreak(weak: true)
= 1.5  Limitations & future work

Four friends vote on how to spend an evening in Taipei. Two choose the night view from Xiangshan and two choose Shilin Night Market. They can change or withdraw their votes, but Waymark has no tie-breaking rule. In the film, the planner finds room for both across two evenings and Mia changes their order. What should Waymark do if the group has only one evening left?

#figure(evidence-zoom("tie", width: 85%), kind: image,
  caption: [Discord’s summary leaves the evening open. Two members voted for the Xiangshan night view and two for Shilin Night Market (2:52).])

The same 2–2 tally could mean that everyone would enjoy either outing, or that one traveler cannot manage the climb. Even if that traveler also marks Xiangshan *Skip* on its place card, the planner learns who objected but still has to ask why. Picking the shorter route would give travel time a weight nobody agreed on. Splitting up would assume the friends value their first choices more than spending the evening together.

We would first ask, “Would either outing work for you, or would one be difficult?” The AI could then compare return times, or suggest a meetup if the friends are willing to split up. If they still want to stay together, they could agree to let one pair choose this evening and the other choose a later activity. We would ask each traveler privately whether the outcome was acceptable and whether they felt they had a say, especially those whose first choice was set aside.
