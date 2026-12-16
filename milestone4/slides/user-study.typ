// Section 4 · Evaluation Results, user study, about 5 minutes. Follows evaluation.typ (technical part).
// Averages use only sessions with people (see study-common.typ). Source: data/user-study.json.
#import "study-common.typ": *


// 4d — design, about 35 seconds.
#slide(title: [How we ran the study], kicker-text: [User study · Design], accent: teal)[
  #anchor("us-design")
  #see(("us-protocol", [Protocol]), ("us-validity", [Limits]))
  #frame({
    put(0cm, 0.05cm, 26.7cm, statement[We compared #hl(c: teal)[Waymark] with Discord and a Claude chat across four planning tasks.])
    let flow = ([Consent], [Background + involvement], [Trip card], [Tool A], [Survey], [Tool B], [Survey], [Interview])
    put(0cm, 1.45cm, 27cm, {
      set text(size: 12.5pt)
      text(fill: muted, weight: 600)[Each session]
      h(0.2cm)
      flow.map(f => box(inset: (x: 5pt, y: 3pt), radius: 3pt, fill: paper2, f)).join(text(fill: muted)[ #sym.arrow.r ])
    })
    let tasks = (
      ("map-pin", [Add places], [Put two places of your own on the group's list.]),
      ("messages-square", [Summarize], [After a short discussion: what has the group agreed?]),
      ("calendar-days", [Build the day], [A plan that fits the chat; check places, times, travel.]),
      ("notebook-pen", [Edit the plan], [Mia asks for two changes; add one of your own.]),
    )
    let (w, gap, y, h) = (6.3cm, 0.5cm, 2.6cm, 2.55cm)
    for (i, (ic, t, sub)) in tasks.enumerate() {
      let x = i * (w + gap)
      put(x, y, w, v-sheet(w, h, faint, {
        put(0.4cm, 0.35cm, 1cm, v-icon(ic, size: 0.8cm))
        put(1.5cm, 0.38cm, w - 1.8cm, text(font: f-display, size: 18pt, weight: 600)[#(i + 1). #t])
        put(0.45cm, 1.25cm, w - 0.8cm, par(leading: 0.4em, text(size: 13.5pt, fill: muted, style: "italic", sub)))
      }))
    }
    let cond(x, c, head, body) = put(x, 5.5cm, 13.05cm, v-sheet(13.05cm, 2.1cm, c, {
      put(0.45cm, 0.3cm, 12.2cm, v-label(head, c: c.darken(15%), size: 11pt))
      put(0.45cm, 0.85cm, 12.2cm, par(leading: 0.42em, text(size: 15pt, body)))
    }))
    cond(0cm, wc, [Waymark], [The bot in the group's Discord channel, plus the web app. Planner: Sonnet 5.5.])
    cond(13.65cm, cc, [Discord + Claude · today's habit], [Same channel, no bot; claude.ai and a shared note. Sonnet 5.5, extended thinking.])
    put(0cm, 7.95cm, 27cm, line(length: 26.9cm, stroke: 0.7pt + faint))
    let cell(x, w, head, body) = put(x, 8.2cm, w, {
      v-label(head, size: 10.5pt)
      v(0.08cm)
      par(leading: 0.42em, text(size: 14.5pt, body))
    })
    cell(0cm, 8.6cm, [Research question], [Does Waymark make group planning easier and keep the group in charge? We expected higher ratings for Waymark.])
    cell(9.2cm, 8.4cm, [Participants and design], [University students who plan trips, on the Milestone 3 build. Each used both tools; order and day balanced.])
    cell(18.2cm, 8.7cm, [Measured], [Per task: ease, and whether the result matched what you expected (1–7). Per tool: 6 questions. Think-aloud.])
  })
]

// 4e — ratings, about 40 seconds.
#slide(title: [Waymark was rated easier on all four tasks], kicker-text: [User study · Ratings], accent: teal)[
  #anchor("us-results")
  #see(("us-r01", [Full scores]), ("us-r02", [Own trip]), ("us-validity", [Limits]))
  #frame({
    let tools = ("W", "C")
    let task-means = tools.map(tool => {
      let rows = scores(tool)
      U.steps.enumerate().map(((i, _)) => (
        mean(rows.map(s => s.ease.at(i))),
        mean(rows.map(s => result-scores(s).at(i))),
      ))
    })
    let mean-row = task-means.map(t => (mean(t.map(x => x.first())), mean(t.map(x => x.last()))))
    let survey = tools.map(questionnaires)
    let tasks = U.steps.enumerate().map(((i, step)) => (
      step, ..task-means.map(t => rating(t.at(i).first())), ..task-means.map(t => rating(t.at(i).last())),
    ))
    put(0cm, 0.05cm, 26.7cm, statement[
      Mean ease across tasks was #hl(c: wc)[#rating(mean-row.first().first()) for Waymark] and
      #hl(c: cc)[#rating(mean-row.last().first()) for Discord + Claude].])
    put(0cm, 1.7cm, 13.5cm, {
      v-label([After each task · Mean on a 1–7 scale], size: 10.5pt)
      v(0.15cm)
      num-table((4.1cm, 1fr, 1fr, 1fr, 1fr),
        ([Task], [W ease], [C ease], [W result], [C result]),
        tasks + (([*Overall*], ..mean-row.map(t => [*#rating(t.first())*]), ..mean-row.map(t => [*#rating(t.last())*])),),
        teal, size: 13.5pt)
    })
    put(14.2cm, 1.7cm, 12.7cm, {
      v-label([After each tool · Mean on a 1–7 scale], size: 10.5pt)
      v(0.15cm)
      num-table((1fr, 2.15cm, 2.15cm), ([Questionnaire], [W], [C]),
        U.questions.slice(0, 6).enumerate().map(((i, q)) =>
          (q.short, ..survey.map(rows => rating(mean(rows.map(s => s.survey.at(i))))))), teal, size: 13pt)
    })
    let timed = tools.map(tool => scores(tool).filter(s => "time" in s))
    put(0cm, 8.55cm, 13.5cm, text(size: 13.5pt)[Total time for the four tasks:
      #hl(c: wc)[Waymark #duration(mean(timed.first().map(s => total-seconds(s.time))))],
      Discord + Claude #duration(mean(timed.last().map(s => total-seconds(s.time)))).])
    put(0cm, 9.55cm, 26.9cm, note[
      W = Waymark. C = Discord + Claude. Result: how well it matched expectations, or satisfaction with it.])
  })
]

// 4f — the four tasks in one page, about 50 seconds. Details per task are in the backup.
// Say: in each task the harness gave one clear strength, and each had one main problem with a fix.
#slide(title: [Four tasks: what worked and what broke], kicker-text: [User study · Tasks], accent: plum)[
  #anchor("us-tasks")
  #see(("us-t1", [Task 1]), ("us-t2", [2]), ("us-t3", [3]), ("us-t4", [4]), ("us-hci", [Interface]))
  #frame({
    put(0cm, 0.05cm, 26.7cm, statement[Each task had #hl(c: teal)[one strength from the harness] and #hl(c: tomato)[one main problem].])
    put(0cm, 1.5cm, 26.9cm, spec-table((3.7cm, 7.6cm, 7.4cm, 1fr), ([Task], [What worked], [Main problem], [Fix]), (
      ([*1. Add places*], [A shared link becomes a place card that keeps the post and who shared it.],
        [Never suggests a place; sees only a post's preview.], [Place search and *AI suggestion* cards.]),
      ([*2. Summarize*], [Every line links to its message. "The smoothest step."],
        [Calls one person's idea a decision.], [Decided only after a yes or a vote.]),
      ([*3. Build the day*], [Keeps every request and opening hour, because code checks them.],
        [Bus and walking on every leg, even for a driving trip.], [Travel mode set from the chat.]),
      ([*4. Edit the plan*], [The card shows exactly what changed before Apply.],
        [A half-done edit was applied; each Apply resets everyone's OK.], [A request checklist; pick one plan and notify.]),
    ), plum, size: 13.5pt))
  })
]

// 4g — design flaws, about 45 seconds.
// Say: between Milestone 3 and today, the study and our own use showed six design choices that limit what the AI
// can produce. We fix them before the final report and test the new build with more participants.
#slide(title: [Six design flaws we are fixing], kicker-text: [User study · What we change], accent: tomato)[
  #anchor("us-flaws")
  #see(("us-causes", [Causes in code]),)
  #frame({
    put(0cm, 0.05cm, 26.7cm, statement[From Milestone 3 to now, we found design choices that #hl(c: tomato)[limit the AI's output].])
    let flaws = (
      ("search", [No web access], [It plans only from shared messages.], [A search tool for places, hours and reviews.]),
      ("bot", [No recommendations], [A short list leaves gaps in the day.], [*AI suggestion* cards the group votes on.]),
      ("route", [Travel is too manual], [Every leg defaults to transit and walking.], [Mode set from the chat; the agent confirms the route.]),
      ("circle-check", [Versions are too heavy], [Each Apply resets everyone's confirmation.], [Generate a few options, pick one, notify.]),
      ("map-pin", [Lodging is plain text], [It cannot start or end a day.], [Lodging as a real place on the map.]),
      ("notebook-pen", [Reasons get lost], [Why a stop is there stays in the chat.], [*AI notes* on each stop and day.]),
    )
    let (w, h, gap) = (8.6cm, 3.05cm, 0.55cm)
    for (i, (ic, head, why, fix)) in flaws.enumerate() {
      let x = calc.rem(i, 3) * (w + gap)
      let y = 1.45cm + calc.quo(i, 3) * (h + 0.35cm)
      put(x, y, w, v-sheet(w, h, faint, {
        put(0.4cm, 0.3cm, 0.9cm, v-icon(ic, size: 0.7cm, c: tomato.darken(15%).to-hex()))
        put(1.35cm, 0.32cm, w - 1.6cm, text(font: f-display, size: 17pt, weight: 600, head))
        put(0.45cm, 1.12cm, w - 0.8cm, par(leading: 0.4em, [
          #text(size: 12.5pt, fill: muted, why) \
          #text(size: 13pt)[#text(fill: plum)[#sym.arrow.r] #fix]]))
      }))
    }
    put(0cm, 8.45cm, 26.9cm, line(length: 26.9cm, stroke: 0.7pt + faint))
    put(0cm, 8.75cm, 26.9cm, align(center, text(font: f-display, size: 19pt, style: "italic", fill: teal.darken(20%))[
      We fix these before the final report, then test the new build with more participants.]))
  })
]

// 4j — overall, about 40 seconds.
// Say: beyond putting everything in one place, four things Waymark does better than a chat AI, all from the harness:
// it already has the context, it shows where each fact came from, it previews proposed changes,
// and its hours and travel come from Google, not from the model's guess. A chat AI is still better at finding new
// places, at explaining, and, built into Instagram, at reading posts. The model is the same; the difference is the
// workflow and the context.
#slide(title: [Where Waymark beats a chat AI, and where it does not], kicker-text: [User study · Overall], accent: plum)[
  #anchor("us-overall")
  #see(("us-r01", [Full scores]),)
  #frame({
    put(0cm, 0.05cm, 26.7cm, statement[Same model underneath: the advantage is #hl(c: plum)[the context and the checks around it].])
    let item(head, body) = block(below: 0.36cm, par(leading: 0.4em, [#text(size: 15.5pt, weight: 600, head) \ #text(size: 13.5pt, body)]))
    put(0cm, 1.45cm, 15.2cm, {
      v-label([Better than a chat AI], c: teal.darken(15%), size: 10.5pt)
      v(0.2cm)
      item([It already has the context.], [It reads the messages members allow, so users can work directly in the channel.])
      item([Every fact shows its source.], [Places and summary lines link back to who said it.])
      item([It shows proposed changes before applying them.], [Claude moved other stops in all four scripted comparisons.])
      item([Hours and travel come from Google, in code.], [Claude said its travel times were estimates.])
    })
    put(16.2cm, 1.45cm, 10.8cm, {
      v-label([Still better in a chat AI], c: tomato.darken(10%), size: 10.5pt)
      v(0.2cm)
      item([Finding new places.], [It searches the web and fills gaps; Waymark only uses what was shared.])
      item([Reading social posts.], [An assistant built into Instagram sees the whole post.])
      item([Explaining.], [Longer reasons, and it says what it is unsure of.])
      item([Raw ability.], [About the same; the gap is the workflow.])
    })
  })
]

// 4k — conclusion, about 40 seconds.
// Say: compared with the baseline, Waymark was rated easier, the result closer to what people wanted, and they felt
// more in charge, in about a third of the time. The gain comes from the workflow around the same model. The weak spots
// are where the AI should take initiative. These are descriptive differences from few people, not a significance test.
#slide(title: [What the user study tells us], kicker-text: [User study · Conclusion], accent: teal)[
  #anchor("us-outcomes")
  #see(("us-flaws", [Fixes]), ("us-r01", [Full scores]), ("us-validity", [Limits]))
  #frame({
    let tools = ("W", "C")
    let ease = tools.map(tool => mean(scores(tool).map(s => mean(s.ease))))
    let result = tools.map(tool => mean(scores(tool).map(s => mean(result-scores(s)))))
    let survey = tools.map(questionnaires)
    let q(i) = survey.map(rows => mean(rows.map(s => s.survey.at(i))))
    let secs = tools.map(tool => mean(scores(tool).filter(s => "time" in s).map(s => total-seconds(s.time))))
    let signed(d) = if d >= 0 { "+" + rating(d) } else { "−" + rating(-d) }
    let row(name, pair) = (name, rating(pair.first()), rating(pair.last()), [*#signed(pair.first() - pair.last())*])
    put(0cm, 0.05cm, 26.7cm, statement[Against the baseline, Waymark was #hl(c: wc)[easier and kept people in charge], in about a third of the time.])
    put(0cm, 1.7cm, 15.4cm, {
      v-label([Waymark vs. Discord + Claude · 1–7 unless noted], size: 10.5pt)
      v(0.15cm)
      num-table((1fr, 2.1cm, 2.1cm, 2.3cm), ([Measure], [W], [C], [W − C]), (
        row([Ease, mean of four tasks], ease),
        row([Result matched what I wanted], result),
        row([I decided the plan, not the AI], q(2)),
        row([The plan reflects everyone's views], q(4)),
        row([Tired afterwards (lower is better)], q(0)),
        ([Total time, four tasks (m:s)], duration(secs.first()), duration(secs.last()),
          [*−#duration(secs.last() - secs.first())*]),
      ), teal, size: 13.5pt)
    })
    put(16.3cm, 1.7cm, 10.6cm, {
      v-label([What we conclude], c: teal.darken(15%), size: 10.5pt)
      v(0.2cm)
      set par(leading: 0.42em, spacing: 0.75em)
      let pt(head, body) = [#text(size: 15pt, weight: 600, head) \ #text(size: 13.5pt, body)]
      pt([The gain is the workflow, not the model.], [Same Sonnet underneath; context, sources and previews made the difference.])
      parbreak()
      pt([Its weak spots are design choices.], [No search, no suggestions, manual travel: we fix them before the report.])
      parbreak()
      pt([All preferred Waymark.], [One wants it to recommend places first.])
    })
    put(0cm, 9.55cm, 26.9cm, note[Milestone 3 build. Descriptive differences from a small sample; no significance test yet.])
  })
]
