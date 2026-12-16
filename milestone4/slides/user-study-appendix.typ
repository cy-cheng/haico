// Appendix · user study backup, after the technical backup pages. Data: data/user-study.json.
#import "study-common.typ": *

// One slide per task: what worked and why on the left; each HAI problem with its cause and, beside it, its fix;
// HCI problems in a strip below.
#let task-slide(n, key, title, claim, worked, why, hai, hci, see-items) = slide(title: title,
  kicker-text: [Backup · User study · Task #n of 4], accent: plum)[
  #anchor(key)
  #back("us-tasks")
  #frame({
    put(0cm, 0.05cm, 26.7cm, statement(claim))
    let wa = 6.5cm
    put(0cm, 1.45cm, wa, v-label([What worked, and why], c: teal.darken(15%), size: 10.5pt))
    put(0cm, 2.0cm, wa, {
      set par(leading: 0.42em, spacing: 0.55em)
      text(size: 14pt, worked)
      parbreak()
      text(size: 12.5pt, fill: muted, why)
    })
    put(7.0cm, 1.45cm, 20cm, grid(columns: (9.6cm, 0.7cm, 1fr), row-gutter: 0cm, column-gutter: 0.1cm,
      block(inset: (bottom: 0.14cm), v-label([HAI problem · cause], c: tomato.darken(10%), size: 10.5pt)), [], block(inset: (bottom: 0.14cm), v-label([Fix], c: plum.darken(10%), size: 10.5pt)),
      ..hai.map(((p, cause, fix)) => (
        block(inset: (top: 0.22cm, bottom: 0.22cm), par(leading: 0.36em, [#text(size: 13.5pt, weight: 600, p) \ #text(size: 11.5pt, fill: muted, cause)])),
        block(inset: (top: 0.22cm), text(size: 15pt, fill: plum, sym.arrow.r)),
        block(inset: (top: 0.22cm, bottom: 0.22cm), par(leading: 0.4em, text(size: 13pt, fix))),
      )).flatten().enumerate().map(((k, c)) => grid.cell(stroke: (top: 0.5pt + faint), c)),
    ))
    put(0cm, 8.4cm, 26.9cm, line(length: 26.9cm, stroke: 0.7pt + faint))
    put(0cm, 8.62cm, 3.2cm, v-label([HCI problems], c: marigold.darken(20%), size: 10.5pt))
    put(3.3cm, 8.55cm, 23.6cm, par(leading: 0.5em, text(size: 13pt, hci.join[#h(0.25cm)#text(fill: faint)[·]#h(0.25cm)])))
  })
]



#slide(title: [The study protocol], kicker-text: [Backup · User study · Protocol], accent: teal)[
  #anchor("us-protocol")
  #back("us-design")
  #box(width: 27cm, height: 11cm, {
    put(0cm, 0cm, 17.4cm, spec-table((4.1cm, 1fr), ([Part], [What we did]), (
      ([Sessions], [Two human sessions with friends outside the group, plus four AI-simulated sessions, one per order. The human recruitment target is eight.]),
      ([Trip], [A template (Taipei, Penghu, Yilan) or the person's own recent trip. The interviewer plays Mia, Ben and Chloe by pasting about 14 scripted messages into the channel.]),
      ([Same on both sides], [Discord channel, friends' chat, task wording, introduction length, time limits (3, 3, 8, 4 min), the model family (Sonnet 5.5). Claude had extended thinking on; Waymark did not.]),
      ([Measures], [Per step: ease and “as expected” (1–7), time, hints, done or not. Step 3: the plan against 8 written requirements. Step 4: did the AI do what was asked, did the person notice. Per tool: 6-item questionnaire. Then a short interview.]),
      ([Bias], [Friends know we built Waymark. Before starting: “If something is hard or annoying, just say so. That helps us most.”]),
    ), teal, size: 13pt))
    put(18.2cm, 0cm, 8.8cm, num-table((2.2cm, 1fr, 1fr), ([Order], [First], [Second]), (
      ([1], [W · Day 1], [C · Day 2]),
      ([2], [W · Day 2], [C · Day 1]),
      ([3], [C · Day 2], [W · Day 1]),
      ([4], [C · Day 1], [W · Day 2]),
    ), teal, size: 14pt))
    put(18.2cm, 3.95cm, 8.8cm, text(size: 12.5pt, fill: muted)[W = Waymark, C = Discord + Claude.])
    put(18.2cm, 4.75cm, 8.8cm, ppar(leading: 0.45em, text(size: 13.5pt)[
      *Why both tool and day.* The second session benefits from knowing the trip (order effect), and the two days differ in difficulty. The 2 × 2 orders are full counterbalancing: each tool goes first, and plans each day, equally often.]))
    put(18.2cm, 8.1cm, 8.8cm, note[Full script: milestone4/user-study/HUMAN_SPEC.md, protocol.md, questionnaires.md.])
  })
]

#slide(title: [Kyoto and Taipei: every score and time], kicker-text: [Backup · User study · Session scores], accent: teal)[
  #anchor("us-r01")
  #back("us-results")
  #box(width: 27cm, height: 11cm, {
    put(0cm, 0cm, 16.2cm, num-table((3.3cm, 1fr, 1fr, 2.25cm, 1fr, 1fr, 2.25cm),
      ([Step], [W ease], [W exp.], [W time], [C ease], [C exp.], [C time]),
      U.steps.enumerate().map(((i, s)) => (s, str(R1.W.ease.at(i)), str(R1.W.match.at(i)), R1.W.time.at(i),
        str(R1.C.ease.at(i)), str(R1.C.match.at(i)), R1.C.time.at(i))) +
      (([*Mean · total*], [*#rating(mean(R1.W.ease))*], [*#rating(mean(R1.W.match))*], [*#duration(total-seconds(R1.W.time))*], [*#rating(mean(R1.C.ease))*], [*#rating(mean(R1.C.match))*], [*#duration(total-seconds(R1.C.time))*]),),
      teal, size: 13.5pt))
    put(0cm, 4.6cm, 16.2cm, num-table((1fr, 2.4cm, 2.4cm), ([Questionnaire, 1–7], [Waymark], [Claude]),
      U.questions.enumerate().map(((i, it)) => (it.item, str(R1.W.survey.at(i)), str(R1.C.survey.at(i)))), teal, size: 13pt))
    put(17cm, 0cm, 10cm, ppar(leading: 0.45em, text(size: 14pt)[
      #text(size: 12.5pt, fill: muted)[W = Waymark, C = Discord + Claude; ease and “as expected” (exp.) are 1–7.]

      *Setting.* Older offline scenario. Waymark planned Day 2 of a Kyoto trip; Discord + Claude planned Day 2 of a Taipei trip. Not the same trip, so trip and tool are confounded.

      *Hints:* none on either side. *Done:* all four steps on both, but the Claude edit took 8:07, past today's 4-minute limit.

      *The AI's edit.* Mia asked to move dinner to 19:30 and drop Yasaka Shrine. Waymark moved dinner and kept the shrine; the participant applied it. We cannot tell from the record whether they noticed.

      *Involvement:* usually 3 of 5, wants 4. *Prefers:* #R1.prefers.]))
  })
]

#slide(title: [An own Yilan trip: Waymark scores only], kicker-text: [Backup · User study · Session scores], accent: teal)[
  #anchor("us-r02")
  #back("us-results")
  #box(width: 27cm, height: 11cm, {
    put(0cm, 0cm, 11.5cm, num-table((4.2cm, 1fr, 1fr), ([Waymark step], [Ease], [Satisfied]),
      U.steps.enumerate().map(((i, s)) => (s, str(R2.W.ease.at(i)), str(R2.W.satisfaction.at(i)))) +
      (([*Mean*], [*#rating(mean(R2.W.ease))*], [*#rating(mean(R2.W.satisfaction))*]),), teal, size: 14pt))
    put(0cm, 4.6cm, 11.5cm, ppar(leading: 0.45em, text(size: 13.5pt)[
      *Trip.* Yilan, three days, seven students, by car, relaxed, starting at 11:00.

      *Missing.* Order and day, step times, hints, the Claude side's step scores, both questionnaires. This session rated “satisfied” instead of “as expected”.

      *Prefers:* Waymark if place recommendations improve and workflow issues are fixed.]))
    put(12.4cm, 0cm, 14.6cm, spec-table((3.4cm, 1fr), ([Theme], [What was said (paraphrased)]), (
      ([Overall], [No step failed, but the plan was not what was wanted: easy, not good.]),
      ([Recommend], [It never adds suggested places, so a short list leaves gaps: #said-anon([It won't find places for me.])]),
      ([Travel], [A driving trip: the times were roughly right, but every leg stayed bus or walking, and the AI did not change them.]),
      ([Lodging], [Should be a real place that starts and ends each day, or a meeting point; now it has to be told to the AI.]),
      ([Reasons], [Why a stop is there, what is missing, what may go wrong: shown in the chat, not on the plan.]),
      ([Versions], [#said-anon([The version control is really bad.]) Too much like git.]),
      ([Discord], [Feels like a tool, not an agent: cards for everything, even plain answers; must be tagged every time.]),
      ([vs. a chat AI], [One place for many systems; Instagram's own assistant reads posts better; a chat AI needs endless back and forth. Similar ability.]),
    ), teal, size: 11.5pt))
  })
]

// Task 1 in detail, about 35 seconds.
// Say: a shared Reel or map link becomes a place card with its source; code reads the preview and the model only picks
// among Google's results. The HAI problems: it never suggests places, so give it a search tool whose finds arrive as a
// new kind of card, AI suggestion, that the group votes on; it reads only a post's public preview, so use the
// platforms' APIs; and its cards drift from the chat, so manage them per place.
#task-slide(1, "us-t1", [Adding places], [Links become places #hl(c: teal)[with their source], but Waymark #hl(c: tomato)[never suggests a place].],
  [A shared Reel or map link becomes a place card that keeps the post and who shared it. With Claude, users had to work out the place themselves.],
  [Code reads the preview; the model names the place and picks one of at most five Google results by ID.],
  (
    ([Never suggests places; a short list leaves gaps.],
      [Only shared places may be used (our guard against invented ones), and there is no search tool.],
      [A place-search tool whose finds arrive as a third kind of card, *AI suggestion*, beside Draft and Saved; a plan may use one only after the group votes.]),
    ([Reads a social post less well than Instagram's own assistant.],
      [Without a login it sees only the public preview.],
      [Read posts through the platforms' APIs: caption, tagged location and media.]),
    ([Cards drift from the chat: rejected places, duplicates, stuck drafts.],
      [Every mention becomes a card that is never revisited.],
      [Manage cards per place: merge by Google ID, retire rejected ones, let members clear drafts.]),
  ),
  ([Must go · Want · Skip unclear], [The source should open the original message], [Small places are hard to find], [Card layout and hover details]),
  (("us-causes", [Causes in code]), ("us-hci", [Interface issues])))

// Task 2 in detail, about 35 seconds.
// Say: the summary cites every message, which a chat AI cannot do. Three HAI problems: it calls one person's idea a
// decision, so require an explicit yes or a vote; it speaks only when tagged, so make it an agent that lives in the
// conversation and joins at natural moments; and it cannot see what a reply answers, so store the chat as threads.
#task-slide(2, "us-t2", [Summarizing the discussion], [The summary #hl(c: teal)[cites every message], but it #hl(c: tomato)[calls one person's idea a decision].],
  [The group's own chat, summarized in the channel, each line linked to its message. Users called it the smoothest step, and something other AIs cannot do.],
  [Members choose which messages Waymark reads; each is stored with author and time and cited by ID. A chat AI sees only what is pasted.],
  (
    ([Calls one person's suggestion “decided”.],
      [Agreement is inferred from the wording alone.],
      [Decided only after an explicit yes or a vote; otherwise “proposed by Mia”.]),
    ([Speaks only when tagged; feels like a tool.],
      [Acts only on an \@mention or a button: a low autonomy level we chose.],
      [An immersive agent that follows the chat and joins at natural moments, such as offering a summary when a discussion settles, in plain messages.]),
    ([Cannot see what a reply answers.],
      [A stored message keeps only its own text.],
      [Store the chat as threads, each reply linked to its parent, so the model sees who answered what.]),
  ),
  ([Replies too long], [Grouped by topic, not by person], [Cards even for plain answers]),
  (("us-causes", [Causes in code]),))

// Task 3 in detail, about 40 seconds.
// Say: the plan keeps every request and opening hour, because of the checks. But travel is always bus and walking,
// even on a driving trip: set the filters from what the group says, and let the agent change them and confirm the
// route. And its reasons stay in the chat: keep AI notes on the plan itself.
#task-slide(3, "us-t3", [Building the day], [The plan keeps #hl(c: teal)[every request], but not #hl(c: tomato)[how the group travels or why].],
  [The day meets the group's requests and opening hours and adds nothing strange. Checked against the chat, every request was there.],
  [The model sees only trip places by ID; code checks hours, overlaps and travel, and asks for one repair.],
  (
    ([Bus and walking on every leg, even when the group drives.],
      [The trip has no travel mode; the travel check asks only for rail, bus and walking.],
      [Set the travel filters from what the group says (“we drive”, “we rent scooters”), per trip and per leg; the agent may change a filter and confirm the route for the group.]),
    ([The reasons stay in the chat, not on the plan.],
      [A stop holds only a place and times; the reasoning is gone after Apply.],
      [*AI notes* on the plan: for each stop and day, why it is there, what is still missing and what could go wrong.]),
  ),
  ([Lodging is not a real place: it cannot start or end a day], [No sign the AI is working; slow], [Proposals buried in warnings]),
  (("us-causes", [Causes in code]),))

// Task 4 in detail, about 45 seconds.
// Say: the card shows exactly what changed. Three HAI problems. An edit done halfway was applied, so
// list each request with its status before Apply. Removing a stop leaves a gap, a missing lunch or a late end:
// the agent should reason over the whole arrangement, stops and drafts. And the versions are too strict: every Apply
// resets everyone's confirmation. Instead, generate a few clean alternatives, let the group pick one, and notify.
#task-slide(4, "us-t4", [Editing the plan], [The card shows #hl(c: teal)[what changed], but approving every version #hl(c: tomato)[costs too much].],
  [A change card with exactly the edits, plus Apply or Keep original. Questionnaire: “I could tell if the AI did as asked”, #rating(mean(questionnaires("W").map(s => s.survey.at(3)))) with Waymark vs #rating(mean(questionnaires("C").map(s => s.survey.at(3)))) with Claude.],
  [The answer is a short list of edits in a schema, so the card shows each one; other days stay as they were.],
  (
    ([An edit done halfway was applied (one shrine stayed).],
      [The card lists completed changes, leaving the user to check for omissions.],
      [Before Apply, list each request beside its status (Section 5).]),
    ([A removal leaves a gap, no lunch or a late end.],
      [The agent edits only the stops named in the request.],
      [Reason over the whole arrangement, scheduled stops and drafts alike, and propose what fills the gap.]),
    ([Version control too strict: each Apply resets every confirmation.],
      [Every Apply is a new version, and open proposals go stale.],
      [Generate a few edits, drop those that break the rules, let the group pick one plan, and notify instead of asking all to confirm.]),
  ),
  ([Confirmation messages flood the channel], [Which version is current is hard to see]),
  (("us-causes", [Causes in code]), ("us-hci", [Interface issues])))

#slide(title: [Interface feedback], kicker-text: [Backup · User study · Interface], accent: marigold)[
  #anchor("us-hci")
  #back("us-tasks")
  #spec-table((9cm, 1fr), ([Problem], [What we would change]), (
    ([Too many Apply, Confirm and version steps], [One message that collects everyone's confirmation; collapse old versions.]),
    ([Bot messages bury the conversation], [Edit one card in place instead of posting a new one.]),
    ([Must go · Want · Skip are unclear], [Plain labels with a one-line hint.]),
    ([A source should open the original message], [Make the card a reply to the message it came from.]),
    ([No sign the AI is working; edits are slow], [A “thinking” line with the step it is on.]),
    ([Replies too long; cards for plain questions], [Answer questions as plain messages.]),
    ([Travel preference is not kept], [Store the group's travel mode with the trip.]),
    ([Place cards: more on hover], [Show the Google rating and a one-line summary.]),
  ), marigold, size: 13.5pt)
]

#slide(title: [Where each problem comes from in the code], kicker-text: [Backup · User study · Causes], accent: plum)[
  #anchor("us-causes")
  #back("us-flaws")
  #spec-table((6.2cm, 1fr, 6.3cm), ([Problem], [Cause], [Where]), (
    ([No suggested places], [The prompt allows only candidate IDs from the input; the planner has no search tool.], [planner/prompt.ts]),
    ([Social posts read poorly], [Without a login, only the page's preview tags or oEmbed are read.], [links/html.ts, links/preview.ts]),
    ([Bus and walking on a driving trip], [The trip has no travel mode. New legs default to transit; the travel check asks only for rail, bus and walk; the app's route filter defaults to rail and bus.], [planner/build.ts, planner/travel.ts, routes/service.ts]),
    ([Lodging is not a place], [Lodging is a free-text detail of the trip; a stop must be a candidate place.], [contracts: TripDetails.stay, Stop]),
    ([Reasons not on the plan], [A stop has only a place, times and sources; reasons are warnings on the proposal.], [contracts: Stop, Proposal.warnings]),
    ([Edits cannot change travel], [Edit kinds are add, remove, retime, reorder, retime day.], [planner/schema.ts]),
    ([Git-like versions], [Each Apply writes a new version and clears confirmations; any change makes open proposals stale.], [review/service.ts]),
    ([Planned days nobody asked for], [A request with no instruction, such as Generate plan, becomes “Plan the whole trip.”], [trip/service.ts]),
    ([Speaks only when tagged], [A command needs a typed mention or a button.], [discord/bot.ts]),
  ), plum, size: 12pt)
  #v(0.15cm)
  #note[Paths under milestone3/apps/server/src and packages/contracts.]
]

#slide(title: [How the four simulated sessions ran], kicker-text: [Backup · User study · Setup], accent: teal)[
  #anchor("us-sim-method")
  #back("us-outcomes")
  #frame({
    let run-pairs = U.sessions.pairs().filter(((id, _)) => id.starts-with("S"))
    let summary-errors(tool) = run-pairs.map(((_, s)) => str(s.at(tool).summary_errors)).join(", ")
    put(0cm, 0cm, 13cm, ppar(leading: 0.45em, text(size: 14pt)[
      *Setup.* Sonnet 5.5 agents played four personas. Each used a local Waymark deployment with the real OpenRouter and Google Maps APIs through the web interface. A simulated Discord channel delivered the friends' chat.

      *Comparison.* The baseline used a Claude Sonnet 5.5 chat page with extended thinking. Web search was available from the second run on.

      *Order.* The four runs covered the four tool and trip-day orders. They are not in any average on the main slides.]))
    put(13.8cm, 0cm, 13.2cm, spec-table((1fr,), ([Examples from the four sessions],), (
      ([*Generate plan* also planned days outside the request.],),
      ([Applying an edit cleared confirmations without notice.],),
      ([Dinner was pushed past 20:00 without warning.],),
      ([Place lookup failed or took four steps. Some places appeared twice.],),
      ([Waymark summaries had #summary-errors("W") errors. Claude summaries had #summary-errors("C"). Some Claude input had been tidied before pasting.],),
      ([One explanation said 20 minutes by scooter. The check beside it showed 40 minutes by bus.],),
    ), teal, size: 13pt))
  })
]

#slide(title: [How to read the averages], kicker-text: [Backup · User study · Validity], accent: tomato)[
  #anchor("us-validity")
  #back("us-results")
  #frame({
    put(0cm, 0cm, 12.6cm, ppar(leading: 0.45em, text(size: 14pt)[
      *Averages.* The main slides average only sessions with people; each contributes equally. Simulated runs appear only in the backup.

      *Interpretation.* The results are descriptive. More sessions with people follow before the report; the target is eight (the brief asks for at least six).

      *Planned analysis.* For complete human pairs, compare each person's mean 1–7 rating with a Wilcoxon signed-rank test.]))
    put(13.6cm, 0cm, 13.4cm, spec-table((4cm, 1fr), ([Threat], [Effect]), (
      ([Confound], [One session used an older build and a different trip per tool.]),
      ([Missing data], [One session has only Waymark task ratings.]),
      ([Question wording], [One session rated satisfaction; the other, how closely the result matched expectations.]),
      ([Demand], [Friends know we built Waymark and may be kind to it.]),
      ([Realism], [The group chats were scripted. Real groups write far more messages.]),
      ([Model], [Claude used extended thinking. Waymark used its usual planner settings.]),
    ), tomato, size: 13pt))
  })
]
