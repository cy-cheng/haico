// Section 4 · Evaluation Results, technical part, about 3 minutes. The divider is in slides.typ; the user study follows.
#import "theme.typ": *
#import "tech-common.typ": *
#show raw: set text(font: f-mono, size: 10.5pt)


// 4a — design, about 45 seconds.
// Say: does the harness make the planner more reliable than a good plain prompt with the same facts?
// 12 edit requests, each with one right answer written down first (edit, ask or decline); 6 whole-day requests
// scored against every feasible plan. Three set-ups, two models, 3 runs each: 324 answers. Opening hours and travel
// times are frozen; the case, not the run, is the unit of analysis.
#slide(title: [Does the harness make the planner more reliable?], kicker-text: [Technical evaluation], accent: cobalt)[
  #anchor("design")
  #see(("overview", [Overview]), ("conditions", [Set-ups]), ("edit-cases", [Edit requests]), ("open-cases", [Whole-day requests]), ("scoring", [Scoring]))
  #frame({
    put(0cm, 0.05cm, 26.7cm, statement[Plain prompt gets the same facts, so #hl(c: cobalt)[any gap comes from the harness].])
    let col(x, c, label, body) = put(x, 1.7cm, 8.5cm, v-sheet(8.5cm, 6.9cm, c, {
      put(0.5cm, 0.45cm, 7.5cm, v-label(label, c: c.darken(18%), size: 11pt))
      put(0.5cm, 1.2cm, 7.5cm, { set par(leading: 0.45em); set block(spacing: 0.6cm); text(size: 18pt, body) })
    }))
    col(0cm, cobalt, [Test cases], [
      #let ex(t) = block(above: 0.2cm, text(size: 14pt, style: "italic", fill: muted, t))
      #big(size: 30pt)[#n-edit] #h(0.15cm) edit requests
      #ex[“Move the Day 1 dinner to 19:30.” \ “Add the cafe Ben posted on Day 3.”]

      #big(size: 30pt)[#n-open] #h(0.15cm) whole-day plans
      #ex[“Plan Day 1 in Osaka for us, from 09:30 to 18:00.”]
    ])
    col(9.25cm, marigold, [Baselines], [
      #for c in C [#ckey(c, size: 18pt, full: true)

]

      #text(fill: muted)[#son and #hai]
    ])
    col(18.5cm, teal, [Metrics], [
      #set par(leading: 0.75em)
      Success rate \
      Wrong plans \
      Time and travel errors \
      Explanation matches the plan \
      Latency
    ])
  })
]

// 4b — results, about 55 seconds.
// Say: each bar is the 36 runs of one set-up: 12 edit requests, 3 runs each. Grey passes; amber is held back, it asks or
// declines and the plan stays as it was; red is a wrong plan handed to the group. On Sonnet, Waymark passes all 36 and
// Plain prompt hands over 8 wrong plans. On Haiku, Waymark passes fewer runs than Plain prompt, but 4 of its 5 misses
// are held back and only 1 is a wrong plan. Only 3 of 12 cases differ, so no difference is significant.
#slide(title: [On Sonnet, the harness stops wrong plans], kicker-text: [Technical evaluation], accent: cobalt)[
  #anchor("results")
  #see(("exp1", [Sonnet runs]), ("exp2", [Haiku runs]), ("exp2-pre", [Expectations]), ("scoring", [Scoring]), ("stats", [Statistics]))
  #frame({
    put(0cm, 0.05cm, 26.7cm, statement[Plain prompt hands over #E(son, "B0").wrong_plan wrong plans#[;] #hl(c: cobalt)[Waymark none].])
    let (pass-c, held-c, wrong-c) = (faint.lighten(35%), marigold, tomato)
    let sw(c) = box(baseline: 0.05cm, box(width: 0.42cm, height: 0.42cm, fill: c, stroke: 0.8pt + ink, radius: 1.5pt))
    put(0cm, 1.45cm, 27cm, text(size: 14.5pt)[
      #sw(pass-c) Passes #h(0.7cm)
      #sw(held-c) Held back: asks or declines, the plan stays #h(0.7cm)
      #sw(wrong-c) Wrong plan handed to the group])
    let (bx, unit, bh) = (4.4cm, 0.52cm, 0.55cm)
    for (gi, m) in D.models.enumerate() {
      let gy = 2.55cm + gi * 3.95cm
      put(0cm, gy, 8cm, [#text(font: f-display, size: 16pt, weight: 600, m) #h(0.3cm) #text(size: 13pt, fill: muted)[36 runs per set-up]])
      for (ci, c) in C.enumerate() {
        let e = E(m, c)
        let y = gy + 0.85cm + ci * 0.95cm
        let (p, hb, w) = (e.successes, e.held_back, e.wrong_plan)
        put(0cm, y + 0.02cm, 4.2cm, text(size: 15pt, cname.at(c)))
        let seg(x0, n, c, body) = if n > 0 { put(bx + x0 * unit, y, n * unit - 0.06cm,
          box(width: n * unit - 0.06cm, height: bh, fill: c, stroke: 0.8pt + ink, radius: 2pt,
            align(left + horizon, pad(left: 0.2cm, body)))) }
        seg(0, p, pass-c, text(size: 13pt)[#p pass])
        seg(p, hb, held-c, [])
        seg(p + hb, w, wrong-c, [])
        let tail = ()
        if hb > 0 { tail.push(text(fill: marigold.darken(30%), weight: 600)[#hb held back]) }
        if w > 0 { tail.push(text(fill: tomato.darken(15%), weight: 600)[#w wrong]) }
        put(bx + 36 * unit + 0.3cm, y + 0.02cm, 5cm, text(size: 14.5pt, tail.join([ · ])))
      }
    }
  })
]

// 4b2 — the other metrics, about 40 seconds.
// Say: time and travel errors: Waymark has the fewest on both models, none on Sonnet, and on Haiku its travel
// check warns the group about every one. Explanations that contradict their own plan: the harness does not help;
// Waymark and No checks reorder stops, the server re-times them, and the explanation keeps the old time (next slide).
// Latency: Waymark's median answer is faster than Plain prompt's, but a repair call makes its slowest answers slower.
#slide(title: [Fewer time errors, but not a more accurate explanation], kicker-text: [Technical evaluation], accent: cobalt)[
  #anchor("other")
  #see(("exp4", [Time and travel]), ("exp4-def", [Definitions]), ("exp5", [Explanations]), ("exp5-check", [Checker]), ("exp6", [Latency]), ("exp6-full", [Latency in full]))
  #frame({
    put(0cm, 0.05cm, 26.7cm, statement[Waymark makes #hl(c: cobalt)[the fewest time and travel errors]#[;] its explanations are no more accurate.])
    let (pw, gap) = (8.4cm, 0.9cm)
    let panel(i, label, unit, get, fmt, scale, takeaway) = {
      let x = i * (pw + gap)
      put(x, 1.55cm, pw, v-label(label, size: 10.5pt))
      put(x, 2.05cm, pw, text(size: 12.5pt, fill: muted, unit))
      for (gi, m) in D.models.enumerate() {
        let gy = 2.75cm + gi * 2.65cm
        put(x, gy, pw, text(font: f-display, size: 15pt, weight: 600, m))
        for (ci, c) in C.enumerate() {
          let y = gy + 0.65cm + ci * 0.58cm
          let v = get(m, c)
          put(x, y - 0.05cm, 3.4cm, ckey(c, size: 12.5pt, full: true))
          let bx = x + 3.4cm
          if v > 0 { put(bx, y, v * scale, box(width: v * scale, height: 0.38cm, fill: ccol.at(c), stroke: 0.8pt + ink, radius: (right: 3pt))) }
          else { put(bx, y - 0.05cm, 0.1cm, line(start: (0cm, 0cm), end: (0cm, 0.48cm), stroke: 1.2pt + ink)) }
          put(bx + v * scale + 0.18cm, y - 0.1cm, 2.2cm, text(font: f-display, size: 14pt, weight: 600, fmt(v)))
        }
      }
      put(x, 8.25cm, pw, par(leading: 0.4em, text(size: 14pt, takeaway)))
    }
    panel(0, [Time and travel errors], [answers with an error, of #F(son, "W").runs],
      (m, c) => F(m, c).bad, v => str(v), 0.42cm,
      [On Haiku, Waymark warned the group about all #F(hai, "W").warned of its travel errors.])
    panel(1, [Explanation matches the plan], [explanations that contradict the plan, of #MS(son, "W").checked],
      (m, c) => MS(m, c).confirmed, v => str(v), 0.42cm,
      [No better with the harness: a reorder moves lunch, the explanation keeps the old time.])
    panel(2, [Latency], [median seconds per edit request],
      (m, c) => E(m, c).median_s, v => str(calc.round(v, digits: 1)), 0.33cm,
      [Usually faster than Plain prompt. The slowest, #E(son, "W").max_txt s, made a repair call.])
  })
]

// 4c — failure cases, about 45 seconds.
// Say: two things the harness does not fix. Asked to plan a whole day (P03), every condition makes the same kind of
// plan: 5 of 7 must-go places with long visits and a 5-minute tightest leg, where a solver fits all 7 with 30
// minutes spare. And the explanation can contradict the plan: after a reorder (T08), lunch moved to 14:00 but the
// explanation says 12:30; 11 of 12 flagged answers are this case. Next: check the explanation inside the validator.
#slide(title: [Where the harness does not help], kicker-text: [Technical evaluation], accent: plum)[
  #anchor("failure")
  #see(("exp3", [Whole-day plans]), ("exp3-full", [Criteria]), ("exp5", [Explanations]))
  #frame({
    put(0cm, 0.05cm, 26.7cm, statement[The checks guard the rules, #hl(c: plum)[not quality or the explanation].])
    let p = D.p03
    let short = (dihua: [Dihua Street], cafeMaple: [Maple Leaf Cafe], dintaifung: [Din Tai Fung], taipei101: [Taipei 101],
      raohe: [Raohe dinner], beitou: [Beitou], tamsui: [Tamsui])
    put(0cm, 1.55cm, 27cm, v-label([Whole-day plan · #p.sonnet_must_go.first() of #p.max_must_go must-go places], size: 10.5pt))
    let tm(s) = int(s.slice(0, 2)) * 60 + int(s.slice(3, 5))
    let (t0, t1) = (tm(p.window.at(0)), tm(p.window.at(1)))
    let (ax, aw, lh) = (3.9cm, 23.0cm, 1.05cm)
    let xt(s) = ax + (tm(s) - t0) / (t1 - t0) * aw
    let dropped = p.solver.map(s => s.id).filter(i => i not in p.model.map(s => s.id))
    for (k, (stops, c, label, y)) in ((p.model, cobalt, [Sonnet], 2.1cm), (p.solver, faint, [Solver], 3.35cm)).enumerate() {
      put(0cm, y + 0.25cm, 3.7cm, text(font: f-display, size: 15pt, weight: 600, label))
      for s in stops {
        let w = xt(s.end) - xt(s.start)
        put(xt(s.start), y, w, plate(w, lh, if s.id in dropped { tomato } else { c }, short.at(s.id),
          fill: if s.id in dropped { tomato.lighten(85%) } else { paper }))
      }
    }
    // the message against the plan
    let ex = D.messages.example
    let parts = ex.quote.split(ex.claimed)
    put(0cm, 5.05cm, 13.4cm, v-label([The explanation], size: 10.5pt))
    put(0cm, 5.6cm, 13.4cm, bubble("Waymark", [#parts.at(0)#highlight(fill: tomato.transparentize(55%), text(weight: 600, fill: white, ex.claimed))#parts.slice(1).join(ex.claimed)], w: 13.4cm, c: cobalt))
    put(13.7cm, 6.1cm, 1.4cm, align(center, text(font: f-display, size: 36pt, weight: 700, fill: tomato, sym.eq.not)))
    put(15.4cm, 5.05cm, 11.6cm, v-label([The plan], size: 10.5pt))
    put(15.4cm, 5.6cm, 11.6cm, {
      for s in ex.plan {
        let hit = s.name.contains("Lunch")
        block(spacing: 0.2cm, grid(columns: (3.2cm, 1fr), align: horizon,
          text(font: f-mono, size: 12.5pt, weight: if hit { "bold" } else { "regular" }, fill: if hit { tomato.darken(15%) } else { ink })[#s.start–#s.end],
          if hit { hl(c: tomato, text(size: 15pt, s.name)) } else { text(size: 15pt, s.name) }))
      }
    })
  })
]

