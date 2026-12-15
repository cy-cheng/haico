// Appendix · backup for questions, after the closing section.
#import "theme.typ": *
#import "tech-common.typ": *
#show raw: set text(font: f-mono, size: 10.5pt)

#divider("A", [backup for questions], [Appendix],
  [Definitions, full tables and statistics], plum, art-appendix)

// BACKUP — AI harnessing in more detail: the four layers, their risks, and a real answer.
// 3a — the pipeline, about 65 seconds.
// Say: a member asks in Discord or the app. Layer 1 builds the context: places with fixed IDs, votes, notes,
// quoted chat (as data, not instructions) and opening hours. Layer 2: Sonnet 5.5 must answer in a strict schema:
// a patch, a question or a decline. Layer 3: code checks the answer; if it fails, one repair call with the error
// list, and if it still fails nothing is published. Code, not the model, calls Places and Routes.
// Layer 4: a proposal card; members apply it or keep the original. Haiku 5.5 reads shared links.
#slide(title: [One request passes four layers], kicker-text: [Backup · AI Harnessing · Four layers], accent: tomato)[
  #anchor("four-layers")
  #back("arch")
  #frame({
    put(0cm, 0.05cm, 26.7cm, statement[The model only #hl(c: tomato)[proposes]. Code checks; members decide.])
    let (y, nh, gap) = (3.9cm, 4.8cm, 0.8cm)
    let ws = (4.9cm, 4.7cm, 4.7cm, 4.7cm, 4.3cm)
    let xs = range(5).map(i => ws.slice(0, i).sum(default: 0cm) + i * gap)
    let node(i, c, num, title, body) = put(xs.at(i), y, ws.at(i), v-sheet(ws.at(i), nh, c, {
      put(0.35cm, 0.35cm, ws.at(i) - 0.6cm, {
        if num != none { box(baseline: 0.1cm, circle(radius: 0.28cm, fill: c, stroke: 1pt + ink,
          align(center + horizon, text(font: f-mono, size: 10.5pt, weight: "bold", fill: white, num)))); h(0.2cm) }
        text(font: f-display, size: 18pt, weight: 600, title)
      })
      put(0.35cm, 1.35cm, ws.at(i) - 0.6cm, { set par(leading: 0.45em); text(size: 16pt, body) })
    }))
    node(0, faint, none, [Request], text(font: f-display, style: "italic")[“Start Day 3 at 11:00 and skip Osaka Castle”])
    node(1, cobalt, [1], [Context], [Places by ID \ Votes and notes \ Opening hours])
    node(2, tomato, [2], [Model], [Sonnet 5.5 \ Fixed JSON: \ edit, ask or decline])
    node(3, marigold, [3], [Checks], [Rules in code \ Travel times])
    node(4, teal, [4], [Members], [Apply, or \ Keep original])
    for i in range(4) {
      put(xs.at(i) + ws.at(i), y + nh / 2 - 0.45cm, gap, align(center, arrow-r()))
    }
    // the repair loop: from the checks back to the model, once
    let (c2, c3) = (xs.at(2) + ws.at(2) / 2, xs.at(3) + ws.at(3) / 2)
    put(0cm, 2.85cm, 27cm, cetz.canvas(length: 1cm, {
      import cetz.draw: *
      rect((0, 0), (27, 1.0), stroke: none, fill: none)
      let (a, b) = (c3 / 1cm, c2 / 1cm)
      line((a, 0.0), (a, 0.6), (b, 0.6), stroke: (paint: tomato, thickness: 1.4pt, dash: "dashed"))
      v-arrow((b, 0.6), (b, 0.02), c: tomato, dash: "dashed")
    }))
    put((c2 + c3) / 2 - 4cm, 2.3cm, 8cm, align(center, text(font: f-display, style: "italic", size: 16pt,
      fill: tomato.darken(15%))[fails → one repair]))
  })
]

// 3b — why these layers, about 55 seconds.
// Say: each layer exists because of one way the AI goes wrong. Context: it could invent a place or obey a line in
// the chat, so it only sees places by ID and the chat as quoted data. Model: free text cannot be applied, so a
// fixed schema, and asking or declining count as answers. Checks: overlaps, closed places, a broken meetup, so
// deterministic checks and one repair. Members: nothing changes until someone presses Apply, and only if the trip
// has not changed since. The technical evaluation tests layers 1-3; the user study tests layer 4.
#slide(title: [Each layer answers one risk], kicker-text: [Backup · AI Harnessing · Risks], accent: tomato)[
  #anchor("risks")
  #back("arch")
  #frame({
    put(0cm, 0.05cm, 26.7cm, statement[Each layer blocks #hl(c: tomato)[one way the AI goes wrong].])
    let (x0, w, gap) = (3.1cm, 5.3cm, 0.85cm)
    let (ry, ny, gy, nh) = (2.0cm, 4.5cm, 6.6cm, 1.55cm)
    put(0cm, ry + 0.15cm, 2.8cm, v-label([Risk], c: tomato.darken(15%), size: 11pt))
    put(0cm, ny + 0.55cm, 2.8cm, v-label([Layer], size: 11pt))
    put(0cm, gy + 0.15cm, 2.8cm, v-label([Guard], c: teal.darken(15%), size: 11pt))
    let rows = (
      (cobalt, [1], [Context], [Invents a place], [Only trip places, by ID]),
      (tomato, [2], [Model], [Free text code can't apply], [Fixed schema; asking is allowed]),
      (marigold, [3], [Checks], [Overlaps, closed places], [Rules in code, one repair]),
      (teal, [4], [Members], [A change nobody agreed to], [Nothing changes until Apply]),
    )
    for (i, (c, n, layer, risk, guard)) in rows.enumerate() {
      let x = x0 + i * (w + gap)
      // risk, struck by the layer below it
      put(x, ry, w, align(center, par(leading: 0.4em, text(size: 16pt, fill: tomato.darken(20%))[
        #box(baseline: 0.12cm, v-icon("x", size: 0.55cm, c: tomato.darken(10%).to-hex())) #risk])))
      put(x + w / 2 - 0.5cm, ny - 1.05cm, 1cm, align(center, text(size: 22pt, fill: tomato, sym.arrow.b)))
      put(x, ny, w, v-sheet(w, nh, c, align(center + horizon, {
        box(baseline: 0.1cm, circle(radius: 0.28cm, fill: c, stroke: 1pt + ink,
          align(center + horizon, text(font: f-mono, size: 10.5pt, weight: "bold", fill: white, n))))
        h(0.2cm)
        text(font: f-display, size: 19pt, weight: 600, layer)
      })))
      put(x, gy, w, align(center, par(leading: 0.4em, text(size: 16pt)[
        #box(baseline: 0.12cm, v-icon("circle-check", size: 0.55cm, c: teal.darken(10%).to-hex())) #guard])))
      if i < 3 { put(x + w, ny + nh / 2 - 0.45cm, gap, align(center, arrow-r())) }
    }
  })
]

// 3c — what the group sees, about 55 seconds.
// Say: a real answer from the evaluation (edit case T01): two edit commands, the code checks pass with two
// warnings. Because the answer is a list of edits, the card shows exactly what changes, with the chat messages
// it used. A question or a decline gets its own card; nothing changes until a member applies it.
#slide(title: [The answer is a short list of edits], kicker-text: [Backup · AI Harnessing · Example answer], accent: tomato)[
  #anchor("example")
  #back("trace")
  #frame({
    let ex = D.example_patch
    put(0cm, 0.05cm, 26.7cm, statement[So the card shows #hl(c: tomato)[exactly what changes].])
    put(0cm, 1.6cm, 12.6cm, bubble("Mia", ex.request, w: 12.6cm, c: marigold))
    put(0cm, 4.55cm, 12.6cm, v-label([Model answer], size: 10.5pt))
    let q(s) = "\"" + s + "\""
    let lines = ("{" + q("kind") + ": " + q(ex.kind) + ", " + q("changes") + ": [",)
    for (i, c) in ex.changes.enumerate() {
      let rest = c.keys().filter(k => k != "kind" and k != "date")
      lines.push("  {" + q("kind") + ": " + q(c.kind) + ", " + q("date") + ": " + q(c.date) + ",")
      lines.push("   " + rest.map(k => q(k) + ": " + q(c.at(k))).join(", ") + "}" + if i < ex.changes.len() - 1 { "," } else { "]}" })
    }
    put(0cm, 5.1cm, 12.6cm, block(width: 12.6cm, fill: paper2, radius: 4pt, inset: 9pt,
      raw(lines.join("\n"), lang: "json")))
    put(0cm, 8.55cm, 12.6cm, {
      box(baseline: 0.12cm, v-icon("circle-check", size: 0.55cm, c: teal.darken(10%).to-hex()))
      h(0.2cm)
      text(size: 17pt)[Code checks pass]
    })
    put(13.6cm, 1.6cm, 9cm, v-label([What the group sees], size: 10.5pt))
    put(13.6cm, 2.15cm, 9cm, box(stroke: 1.2pt + ink, radius: 5pt, clip: true,
      image("assets/screens/discord-proposal.png", width: 9cm)))
    let chip(y, body) = put(23.0cm, y, 4.0cm, { set par(leading: 0.4em); text(font: f-display, size: 17pt, weight: 600, body) })
    chip(2.6cm, [Only what \ changes])
    chip(4.7cm, [Chat \ sources])
    chip(6.8cm, [Apply or \ Keep original])
  })
]

// BACKUP — the prompts as Waymark sends them, read from data/prompts.json (tools/make_prompts.py copies them from
// milestone3/apps/server/src verbatim).
#let PR = json("data/prompts.json")

#slide(title: [The planner’s system prompt, in full], kicker-text: [Backup · AI Harnessing · System prompt], accent: tomato)[
  #anchor("planner-prompt")
  #back("prompts")
  #box(width: 27cm, height: 11cm, {
    put(0cm, -0.1cm, 27cm, text(size: 13pt)[#text(style: "italic")[“#PR.planner.intro”] #h(0.3cm) #text(fill: muted, size: 11pt)[Sonnet 5.5 · planner/prompt.ts]])
    let rules = PR.planner.rules
    let half = calc.ceil(rules.len() / 2)
    for (ci, chunk) in (rules.slice(0, half), rules.slice(half)).enumerate() {
      put(ci * 13.6cm, 0.75cm, 13.2cm, {
        set par(leading: 0.32em, justify: false)
        for (i, r) in chunk.enumerate() {
          block(spacing: 0.42em, grid(columns: (0.55cm, 1fr),
            text(font: f-mono, size: 8.5pt, fill: tomato.darken(10%), weight: "bold", str(ci * half + i + 1)),
            text(size: 9.4pt, r)))
        }
      })
    }
  })
]

#slide(title: [Six more prompts, one per job], kicker-text: [Backup · AI Harnessing · Other prompts], accent: tomato)[
  #anchor("six-prompts")
  #back("prompts")
  #let pick(lines, word) = lines.find(l => l.contains(word))
  #let jobs = (
    ([Extract], [every collected message], PR.extract.at(0), pick(PR.extract, "Only name a place")),
    ([Ground], [after a Google Places search], pick(PR.ground, "Choose the one result"), pick(PR.ground, "Never answer a placeId")),
    ([Interpret], [every \@mention of Waymark], PR.interpret.slice(0, 3).join(" "), [9 actions: save_places, change_place, remove_place, summarize, plan, restore, question, collect, other]),
    ([Summarize], [a summary with a poll], PR.summarize.slice(0, 2).join(" "), pick(PR.summarize, "Every note cites")),
    ([Search], [a member types a search], PR.search.at(1), PR.search.at(2)),
    ([Travel], [when Google has no route; web search], PR.travel.at(0), pick(PR.travel, "untrusted")),
  )
  #box(width: 27cm, height: 11cm, {
    put(0cm, 0cm, 27cm, text(size: 13pt, fill: muted)[All six run on Haiku 5.5 and answer in a strict JSON schema. Each card quotes the opening and one guard rule.])
    let (cw, ch) = (8.6cm, 4.25cm)
    for (i, (name, when, first, guard)) in jobs.enumerate() {
      let (col, row) = (calc.rem(i, 3), calc.quo(i, 3))
      put(col * (cw + 0.6cm), 0.9cm + row * (ch + 0.5cm), cw, v-sheet(cw, ch, tomato, {
        put(0.3cm, 0.25cm, cw - 0.6cm, [#text(font: f-display, size: 14pt, weight: 600, name) #h(0.15cm) #text(size: 10.5pt, fill: muted, when)])
        put(0.3cm, 0.95cm, cw - 0.6cm, {
          set par(leading: 0.3em)
          text(size: 10.5pt, style: "italic")[“#first”]
          v(0.12cm)
          block(stroke: (left: 2pt + tomato), inset: (left: 5pt, y: 1pt), text(size: 10.5pt, if type(guard) == str [“#guard”] else { guard }))
        })
      }))
    }
  })
]

#slide(title: [What the planner received in case T04], kicker-text: [Backup · AI Harnessing · Prompt template], accent: tomato)[
  #anchor("t04-input")
  #back("prompts")
  #let t = PR.t04
  #box(width: 27cm, height: 11cm, {
    put(0cm, -0.1cm, 27cm, text(size: 13pt, style: "italic")[“#t.head”])
    put(0cm, 0.6cm, 27cm, text(size: 12pt, fill: muted)[Then #t.chars characters of JSON in #t.keys.len() fields, all from SQLite. Excerpts, verbatim:])
    put(0cm, 1.45cm, 27cm, block(width: 100%, fill: paper2, radius: 4pt, inset: 9pt,
      { set par(leading: 0.45em); text(font: f-mono, size: 9.6pt, t.excerpt) }))
  })
]

// BACKUP — scorecard, about 45 seconds. The next six slides each expand one row.
#slide(title: [Six experiments, one verdict each], kicker-text: [Backup · Overview], accent: teal)[
  #anchor("overview")
  #back("design")
  #frame({
    let verdict(kind) = {
      let (c, label) = (
        ahead: (cobalt, [W ahead]), behind: (tomato, [W behind]),
        same: (faint, [No difference]), mixed: (marigold, [Mixed])).at(kind)
      tag(c: c, size: 13pt, label)
    }
    let (sW, sB, hW, hB) = (E(son, "W"), E(son, "B0"), E(hai, "W"), E(hai, "B0"))
    let rows = (
      ([01], [Edit reliability], "ahead",
        [All #n-runs runs pass in #sW.all3 of #sW.cases cases; B0 in #sB.all3]),
      ([02], [Same test on Haiku], "behind",
        [All #n-runs runs pass in #hW.all3 of #hW.cases cases; B0 in #hB.all3]),
      ([03], [Open planning], "same",
        [Feasible plans #O(son, "W").feasible vs #O(son, "B0").feasible of #O(son, "W").answers#[;] otherwise alike]),
      ([04], [Time & travel errors], "ahead",
        [Errors in #F(son, "W").bad vs #F(son, "B0").bad of #F(son, "W").runs answers (Haiku #F(hai, "W").bad vs #F(hai, "B0").bad)]),
      ([05], [Explanation matches the plan], "behind",
        [Explanation contradicts the plan in #MS(son, "W").confirmed vs #MS(son, "B0").confirmed of #MS(son, "W").checked answers]),
      ([06], [Latency], "mixed",
        [Median #sW.median_txt vs #sB.median_txt s; slowest #sW.max_txt vs #sB.max_txt s]),
    )
    for (i, (n, name, kind, ev)) in rows.enumerate() {
      let y = 0.15cm + i * 1.3cm
      if i > 0 { put(0cm, y - 0.2cm, 27cm, line(length: 27cm, stroke: 0.5pt + faint)) }
      put(0cm, y + 0.12cm, 1cm, text(font: f-mono, size: 11pt, fill: muted, n))
      put(1.05cm, y, 6.7cm, text(font: f-display, size: 19pt, weight: 600, name))
      put(7.9cm, y - 0.05cm, 3.6cm, verdict(kind))
      put(11.6cm, y + 0.02cm, 15.4cm, text(size: 16pt, ev))
    }
    foot([Plans stay within the rules; they do not get better.],
      b: [W = Waymark, B0 = plain prompt. Sonnet 5.5 unless the row says Haiku.])
  })
]

// BACKUP — Experiment 1, about 40 seconds.
// Say: one column per case, three runs per condition. Only three cases differ, and each is fixed by a
// different part of the harness. The other nine pass every run in every condition.
#slide(title: [On Sonnet, every Waymark run passes], kicker-text: [Backup · 01 Edit reliability · Sonnet 5.5], accent: cobalt)[
  #anchor("exp1")
  #back("results")
  #frame({
    let m = son
    let g = D.grid.at(m)
    let hi = edit-cases.filter(k => C.any(c => g.at(k.id).at(c).any(x => x != "ok"))).map(k => k.id)
    let (x0, cw, y0, rh) = (1.9cm, 1.47cm, 0.75cm, 1.0cm)
    for (j, k) in edit-cases.enumerate() {
      let on = k.id in hi
      if on {
        put(x0 + j * cw + 0.05cm, 0.05cm, cw - 0.1cm,
          rect(width: 100%, height: y0 + C.len() * rh + 0.05cm, fill: paper2, stroke: none, radius: 4pt))
      }
      put(x0 + j * cw, 0.22cm, cw, align(center, text(font: f-mono, size: 10.5pt,
        weight: if on { "bold" } else { "regular" }, fill: if on { ink } else { muted }, k.id)))
    }
    for (i, c) in C.enumerate() {
      let y = y0 + i * rh
      put(0cm, y + 0.12cm, 1.8cm, ctag(c, size: 12pt))
      for (j, k) in edit-cases.enumerate() {
        put(x0 + j * cw, y + 0.3cm, cw, align(center, g.at(k.id).at(c).map(x => mk(x)).join(h(0.02cm))))
      }
    }
    put(x0, y0 + C.len() * rh + 0.3cm, 17.6cm, mk-legend)
    // why each differing case differs: one part of the harness each
    let why = (
      T04: ([Everyone to Arashiyama, against the 16:00 meetup], [With validator and repair, W asks or declines. A1 hands over a plan.]),
      T07: ([“Add the cafe Ben posted”: he posted two], [W and A1 ask which one. B0 picks one without asking.]),
      T09: ([Plan three days from scratch], [W picks places by ID. B0 invents one in every run.]),
    )
    for (i, id) in hi.enumerate() {
      let (what, fix) = why.at(id, default: ([], []))
      put(i * 9.1cm, 4.85cm, 8.6cm, {
        set par(leading: 0.38em)
        text(font: f-mono, size: 12pt, weight: "bold", id)
        h(0.25cm)
        text(size: 15pt, what)
        v(0.12cm)
        text(size: 14.5pt, fill: cobalt.darken(15%), fix)
      })
    }
    // the two counts that matter for a reviewed workflow
    put(21.0cm, 0.2cm, 6cm, grid(columns: (1.7cm, 2.1cm, 2.2cm), row-gutter: 0.28cm,
      align: (left + horizon, center + horizon, center + horizon),
      [], v-label([pass], size: 9.5pt), v-label([wrong plan], size: 9.5pt),
      ..C.map(c => (ctag(c, size: 12pt), big[#E(m, c).successes], big(fill: if E(m, c).wrong_plan > 0 { tomato.darken(10%) } else { ink })[#E(m, c).wrong_plan])).flatten(),
    ))
    put(21.0cm, 4.35cm, 6cm, align(center, note[runs, of #E(m, "W").runs each]))
    foot([Three cases differ, and each is fixed by a different part of the harness.],
      b: [The other #(n-edit - hi.len()) pass every run in every condition: not significant (p = #T("Sonnet 5.5 conditions | W vs B0").p).])
  })
]

// BACKUP — Experiment 2, about 40 seconds.
// Say: same cases, smaller model. W drops, the others rise. But W fails safe: it holds back.
#slide(title: [On Haiku, the ranking flips], kicker-text: [Backup · 02 Transfer to Haiku 5.5], accent: marigold)[
  #anchor("exp2")
  #back("results")
  #frame({
    put(0cm, 0cm, 13.2cm, v-label([Runs that pass, of #E(son, "W").runs], size: 10pt))
    put(0cm, 0.6cm, 13.2cm, cetz.canvas(length: 1cm, {
      import cetz.draw: *
      let (lo, hi) = (0.7, 1.0)
      let yv(v) = 0.9 + (v - lo) / (hi - lo) * 5.6
      let (xs, xh) = (4.0, 9.6)
      for p in (0.7, 0.8, 0.9, 1.0) {
        line((xs - 0.4, yv(p)), (xh + 0.4, yv(p)), stroke: 0.5pt + faint)
        content((0.1, yv(p)), anchor: "west", text(font: f-mono, size: 9.5pt, fill: muted, pct(p)))
      }
      for c in C {
        let (a, b) = (E(son, c), E(hai, c))
        let (va, vb) = (a.successes / a.runs, b.successes / b.runs)
        line((xs, yv(va)), (xh, yv(vb)), stroke: (paint: ccol.at(c), thickness: 2.8pt, cap: "round"))
        for (x, v) in ((xs, va), (xh, vb)) {
          circle((x + 0.05, yv(v) - 0.05), radius: 0.17, fill: ccol.at(c), stroke: none)
          circle((x, yv(v)), radius: 0.17, fill: paper.transparentize(100%), stroke: 1.1pt + ink)
        }
        content((xs - 0.4, yv(va)), anchor: "east", text(size: 14pt)[#text(font: f-mono, weight: "bold", c) #pct(va)])
        content((xh + 0.4, yv(vb)), anchor: "west", text(size: 14pt)[#pct(vb) #text(font: f-mono, weight: "bold", c)])
      }
      content((xs, 0.1), text(font: f-display, size: 15pt, weight: 600, son))
      content((xh, 0.1), text(font: f-display, size: 15pt, weight: 600, hai))
    }))
    // how the failed Haiku runs fail
    put(14.2cm, 0.1cm, 12.8cm, v-sheet(12.8cm, 6.95cm, marigold, {
      put(0.5cm, 0.4cm, 12cm, v-label([How the failed Haiku runs fail], c: marigold.darken(35%), size: 10pt))
      for (i, c) in C.enumerate() {
        let e = E(hai, c)
        let y = 1.1cm + i * 0.95cm
        put(0.5cm, y, 1.8cm, ctag(c, size: 12pt))
        put(2.4cm, y + 0.12cm, 6cm, {
          for _ in range(e.wrong_plan) { box(mk("wrong", s: 0.52cm)) }
          for _ in range(e.held_back) { box(mk("held", s: 0.52cm)) }
        })
        put(7.0cm, y + 0.1cm, 5.5cm, text(size: 14pt, fill: muted)[#e.wrong_plan wrong · #e.held_back held back])
      }
      put(0.5cm, 4.2cm, 11.8cm, ppar(leading: 0.45em, text(size: 16pt)[
        *W fails safe:* #E(hai, "W").held_back of its #(E(hai, "W").runs - E(hai, "W").successes) failures ask or decline, and W breaks no rule on either model (#(E(son, "W").runs_with_violation + E(hai, "W").runs_with_violation) of #(E(son, "W").runs + E(hai, "W").runs) runs).]))
    }))
    foot([The harness's advantage does not carry over to a smaller model.],
      b: [Only the cost expectation held: W on Haiku costs #calc.round(E(son, "B0").usd_per_run / E(hai, "W").usd_per_run)× less than B0 on Sonnet.])
  })
]

// BACKUP — Experiment 3, about 45 seconds.
// Say: here the model chooses places, order and times. All three conditions make nearly the same plans.
// Example P03: every Sonnet plan fits 5 of 7 must-go places; the solver fits all 7 with spare time.
#slide(title: [Planning a whole day: the same plans, with little spare time], kicker-text: [Backup · 03 Open planning], accent: teal)[
  #anchor("exp3")
  #back("failure")
  #frame({
    let p = D.p03
    let short = (dihua: [Dihua Street], cafeMaple: [Maple Leaf Cafe], dintaifung: [Din Tai Fung], taipei101: [Taipei 101],
      raohe: [Raohe dinner], beitou: [Beitou], tamsui: [Tamsui])
    put(0cm, 0.05cm, 26.7cm, statement[Every Sonnet plan fits #hl(c: teal)[#p.sonnet_must_go.first() of #p.max_must_go] must-go places. A solver fits all #p.max_must_go.])
    let tm(s) = int(s.slice(0, 2)) * 60 + int(s.slice(3, 5))
    let (t0, t1) = (tm(p.window.at(0)), tm(p.window.at(1)))
    let (ax, aw) = (5.3cm, 21.6cm)
    let xt(s) = ax + (tm(s) - t0) / (t1 - t0) * aw
    // hour axis
    for hh in range(calc.quo(t0, 60), calc.quo(t1, 60) + 1) {
      let x = ax + (hh * 60 - t0) / (t1 - t0) * aw
      put(x - 0.6cm, 1.35cm, 1.2cm, align(center, text(font: f-mono, size: 9pt, fill: muted, if calc.even(hh) { [#hh:00] } else { [] })))
      put(x, 1.85cm, 0.1cm, line(start: (0cm, 0cm), end: (0cm, 3.75cm), stroke: 0.4pt + faint))
    }
    let lane(y, stops, c, label, sub) = {
      put(0cm, y + 0.05cm, 5.1cm, {
        text(font: f-display, size: 16pt, weight: 600, label)
        linebreak()
        text(font: f-display, style: "italic", size: 12.5pt, fill: muted, sub)
      })
      for s in stops {
        put(xt(s.start), y, xt(s.end) - xt(s.start), plate(xt(s.end) - xt(s.start), 1.35cm, c, short.at(s.id)))
      }
    }
    let dropped = p.solver.map(s => s.id).filter(i => i not in p.model.map(s => s.id))
    lane(2.05cm, p.model, cobalt, [Sonnet · W], [run 1 · tightest leg #p.model_min_buffer min])
    lane(3.95cm, p.solver, faint, [Solver], [1 of #thousands(D.open_feasible_plans.P03) feasible plans])
    for s in p.solver.filter(s => s.id in dropped) {
      put(xt(s.start), 3.95cm, xt(s.end) - xt(s.start), plate(xt(s.end) - xt(s.start), 1.35cm, tomato, short.at(s.id), fill: tomato.lighten(85%)))
    }
    put(ax, 5.62cm, aw, text(size: 14pt, fill: muted)[Sonnet: #p.model.len() places of about #calc.round(p.sonnet_visit_min_per_place) min each, in all #p.sonnet_runs Sonnet runs. #h(0.4cm) Solver: #p.solver.len() places, #p.solver_buffer min spare on every leg.])
    // feasibility, all conditions
    put(0cm, 6.6cm, 27cm, text(size: 16pt)[
      #v-label([Feasible plans, of #O(son, "W").answers], size: 10pt) #h(0.5cm)
      #for m in D.models [#text(font: f-display, weight: 600, m) #h(0.15cm) #for c in C [#ckey(c) #O(m, c).feasible #h(0.3cm)] #h(0.6cm)]])
    foot([No plan-quality criterion separates the three conditions.],
      b: [Median tightest leg: #O(son, "W").min_buffer_median min spare, in every Sonnet condition. No condition sees travel times.])
  })
]

// BACKUP — Experiment 4, about 35 seconds.
// Say: one square per answer; red has a time or travel error. Mostly too little travel time.
#slide(title: [Fewer time and travel errors with W, and W flags each one], kicker-text: [Backup · 04 Time & travel feasibility], accent: tomato)[
  #anchor("exp4")
  #back("other")
  #frame({
    let (sx, pitch, sq, sw) = (2.7cm, 0.39cm, 0.31cm, 0.25cm)
    let n-e = n-edit * n-runs
    let sorted(xs) = xs.sorted(key: b => if b { 0 } else { 1 })
    let row(flags) = {
      let cell(b) = box(width: sq, height: sq, fill: if b { tomato } else { none },
        stroke: if b { 0.8pt + ink } else { 0.6pt + faint }, radius: 1pt)
      stack(dir: ltr, spacing: pitch - sq, ..sorted(flags.slice(0, n-e)).map(cell), box(width: sw),
        ..sorted(flags.slice(n-e)).map(cell))
    }
    let gap = sw + (pitch - sq)
    for (gi, m) in D.models.enumerate() {
      let gy = gi * 2.6cm
      put(0cm, gy, 2.6cm, text(font: f-display, size: 15pt, weight: 600, m))
      put(sx, gy + 0.08cm, 14cm, v-label([edit requests · #n-edit × #n-runs], size: 9pt))
      put(sx + n-e * pitch + gap, gy + 0.08cm, 8cm, v-label([open planning · #n-open × #n-runs], size: 9pt))
      for (i, c) in C.enumerate() {
        let y = gy + 0.6cm + i * 0.6cm
        put(0.9cm, y, 1.6cm, ckey(c))
        put(sx, y + 0.02cm, 22cm, row(F(m, c).flags))
        put(24.2cm, y - 0.08cm, 3cm, text(size: 15pt)[#text(font: f-display, weight: 600, fill: if F(m, c).bad > 0 { tomato.darken(10%) } else { ink })[#F(m, c).bad] #text(fill: muted)[of #F(m, c).runs]])
      }
    }
    // what kind of error
    let k = D.feasibility.kinds
    let kinds = (
      (k.at("travel", default: 0), [too little travel time between stops]),
      (k.at("short-visit", default: 0), [a visit under an hour]),
      (k.at("overlap", default: 0), [two stops overlap]),
      (k.at("meal-slot", default: 0), [a meal outside its slot]),
      (k.at("closed", default: 0), [a stop while the place is closed]),
    )
    put(0cm, 5.15cm, 27cm, v-label([The #D.feasibility.total answers with an error], size: 10pt))
    for (i, (n, label)) in kinds.enumerate() {
      put(i * 5.45cm, 5.65cm, 5.2cm, {
        big(fill: if n > 0 { tomato.darken(10%) } else { muted }, size: 28pt)[#n]
        linebreak()
        par(leading: 0.35em, text(size: 13.5pt, fill: if n > 0 { ink } else { muted }, label))
      })
    }
    foot([Waymark's travel check warned the group about #D.feasibility.warned_wa1 of #D.feasibility.travel_wa1 travel errors in W and A1.],
      b: [B0 has no such check. Travel errors are not counted in Experiment 1.])
  })
]

// BACKUP — Experiment 5, about 40 seconds.
// Say: the plan is right, the message is not. W and A1 reorder the stops, the server re-times them,
// and lunch moves to 14:00, but the message still says 12:30.
#slide(title: [The explanation can contradict the plan], kicker-text: [Backup · 05 Explanation matches the plan], accent: plum)[
  #anchor("exp5")
  #back("other")
  #frame({
    let ex = D.messages.example
    let parts = ex.quote.split(ex.claimed)
    put(0cm, 0cm, 12.6cm, v-label([What the group reads · #ex.model #ex.condition · #ex.case], size: 10pt))
    put(0cm, 0.55cm, 12.6cm, bubble("Waymark", [#parts.at(0)#highlight(fill: tomato.transparentize(55%), text(weight: 600, fill: white, ex.claimed))#parts.slice(1).join(ex.claimed)], w: 12.6cm, c: cobalt))
    put(13.0cm, 1.3cm, 1.6cm, align(center, text(font: f-display, size: 40pt, weight: 700, fill: tomato, sym.eq.not)))
    put(15.0cm, 0cm, 12cm, v-label([What would be applied · Day 1], size: 10pt))
    put(15.0cm, 0.6cm, 12cm, {
      for s in ex.plan {
        let hit = s.name.contains("Lunch")
        block(spacing: 0.22cm, grid(columns: (3.3cm, 1fr), align: horizon,
          text(font: f-mono, size: 13pt, weight: if hit { "bold" } else { "regular" }, fill: if hit { tomato.darken(15%) } else { ink })[#s.start–#s.end],
          if hit { hl(c: tomato, text(size: 16pt, s.name)) } else { text(size: 16pt, s.name) }))
      }
    })
    let cm(c) = text(font: f-mono, style: "normal", size: 12pt, c)
    put(15.0cm, 3.1cm, 12cm, note[#cm("W") and #cm("A1") send a reorder; the server re-times the stops and lunch moves.])
    // confirmed false messages, all conditions
    let checked = D.models.map(m => C.map(c => MS(m, c).checked)).flatten()
    put(0cm, 4.75cm, 27cm, v-label([Answers whose explanation is confirmed false, of #calc.min(..checked)–#calc.max(..checked) per condition], size: 10pt))
    for (gi, m) in D.models.enumerate() {
      put(gi * 9.2cm, 5.35cm, 9cm, {
        text(font: f-display, size: 16pt, weight: 600, m)
        v(0.1cm)
        for c in C [#ckey(c, size: 12pt) #h(0.12cm) #big(size: 24pt, fill: if MS(m, c).confirmed > 0 { tomato.darken(10%) } else { ink })[#MS(m, c).confirmed] #h(0.45cm)]
      })
    }
    put(18.6cm, 5.35cm, 8.4cm, par(leading: 0.42em, text(size: 15pt)[#D.messages.flagged_t08 of the #D.messages.flagged_total flagged answers are this one request.]))
    foot([The validator checks the plan, never the explanation.],
      b: [A deterministic checker flags; two blind LLM raters confirmed #D.messages.strata.at(0).false of its #D.messages.strata.at(0).rated flags.])
  })
]

// BACKUP — Experiment 6, about 30 seconds.
// Say: one dot per answer. A patch is shorter to write than a whole itinerary, so W is usually faster;
// the repair call makes its slowest answers slower.
#slide(title: [W usually answers sooner, but its slowest answers are slower], kicker-text: [Backup · 06 Latency · edit requests], accent: cobalt)[
  #anchor("exp6")
  #back("other")
  #frame({
    let (ax, aw, smax) = (2.9cm, 19.6cm, 32)
    let xs(s) = ax + s / smax * aw
    for (gi, m) in D.models.enumerate() {
      let gy = gi * 2.85cm
      put(0cm, gy, 2.8cm, text(font: f-display, size: 15pt, weight: 600, m))
      put(23.3cm, gy + 0.05cm, 3.7cm, v-label([median · slowest], size: 9pt))
      for (i, c) in C.enumerate() {
        let y = gy + 0.85cm + i * 0.62cm
        let e = E(m, c)
        put(0.9cm, y - 0.15cm, 1.8cm, ckey(c))
        put(ax, y, aw, line(length: aw, stroke: 0.4pt + faint))
        for (k, s) in e.seconds.enumerate() {
          let j = (calc.rem(k * 7, 5) - 2) * 0.055cm
          put(xs(s) - 0.09cm, y + j - 0.09cm, 0.18cm, circle(radius: 0.09cm, fill: ccol.at(c).transparentize(25%), stroke: 0.4pt + ink))
        }
        put(xs(e.median_s) - 0.06cm, y - 0.27cm, 0.12cm, rect(width: 0.12cm, height: 0.54cm, fill: ink, stroke: none))
        put(23.3cm, y - 0.24cm, 3.7cm, text(size: 14pt)[#text(weight: 600)[#e.median_txt] #text(fill: muted)[· #e.max_txt s]])
      }
    }
    // axis
    let ay = 5.95cm
    put(ax, ay, aw, line(length: aw, stroke: 0.8pt + ink))
    for s in range(0, smax + 1, step: 5) {
      put(xs(s) - 0.5cm, ay + 0.12cm, 1cm, align(center, text(font: f-mono, size: 9.5pt, fill: muted)[#s]))
    }
    put(ax + aw + 0.2cm, ay + 0.1cm, 1.5cm, text(font: f-mono, size: 9.5pt, fill: muted)[s])
    put(ax, 6.65cm, 20cm, text(size: 13pt, fill: muted)[One dot per answer, request to final answer, repair call included. Bar: median.])
    let w = E(son, "W")
    foot([On Sonnet, W is faster than B0 in #w.faster_than_B0 of #n-edit cases (p = #T("Sonnet 5.5 latency | Sonnet 5.5 median latency: W vs B0").p_holm, Holm).],
      b: [A patch is shorter to write than a whole itinerary. Repairs cost W the tail.])
  })
]

// BACKUP — summary and next steps, about 40 seconds.
#slide(title: [What the harness does, and what to fix next], kicker-text: [Backup · Summary], accent: plum)[
  #anchor("summary")
  #back("limits")
  #frame({
    put(0cm, 0.05cm, 26.7cm, statement[The harness keeps plans #hl(c: plum)[within the rules]. It does not make better plans.])
    let col(x, c, label, body) = put(x, 1.45cm, 8.5cm, v-sheet(8.5cm, 6.55cm, c, {
      put(0.45cm, 0.4cm, 7.6cm, v-label(label, c: c.darken(18%), size: 10pt))
      put(0.45cm, 1.05cm, 7.6cm, {
        set par(leading: 0.42em)
        set list(spacing: 0.65em)
        set enum(spacing: 0.65em)
        text(size: 16pt, body)
      })
    }))
    let sW = E(son, "W")
    col(0cm, cobalt, [Holds], [
      - On Sonnet, no wrong plan from W: #sW.wrong_plan of #sW.runs runs.
      - W breaks no rule on either model: #(sW.runs_with_violation + E(hai, "W").runs_with_violation) of #(sW.runs + E(hai, "W").runs) runs.
      - Every travel error in W and A1 comes with a warning (#D.feasibility.warned_wa1 of #D.feasibility.travel_wa1).
    ])
    col(9.25cm, tomato, [Does not improve], [
      - Whole-day plans: the same in every condition, with about #O(son, "W").min_buffer_median min to spare.
      - On Haiku, W asks or declines when it should act.
      - Explanations: lunch “stays at 12:30” after it moved.
    ])
    col(18.5cm, plum, [Next], [
      + Run the explanation check inside the validator, so a mismatch triggers the repair call.
      + Give the planner travel times, so it can plan spare time.
      + More and harder cases: only a few of #(n-edit + n-open) separate the conditions.
    ])
    put(0cm, 8.75cm, 27cm, line(length: 27cm, stroke: 0.7pt + faint))
    put(0.1cm, 9.2cm, 26.6cm, quiet[Limits: two synthetic trips; the explanation check was confirmed by LLM raters, not people.])
  })
]

#slide(title: [The three conditions in detail], kicker-text: [Backup · Setup · Conditions], accent: cobalt)[
  #anchor("conditions")
  #back("design")
  #spec-table((4.6cm, 1fr, 8.3cm), ([Part], [W · Waymark  (A1 = W without validator and repair)], [B0 · plain prompt]), (
    ([Model], [Sonnet 5.5 or Haiku 5.5 through the same adapter, at the provider's default temperature], [The same]),
    ([Trip facts], [Structured trip memory: candidate places with fixed IDs, votes, notes, chat sources, frozen opening hours], [The same facts as readable plain text]),
    ([Instructions], [Planning rules: stay in scope, keep splits and meetups, respect votes, ask when unclear], [A short good prompt]),
    ([Answer], [Strict patch schema: small edits; or a question with 2–4 options; or a decline that names the conflict], [A whole itinerary and a note; places are mapped to IDs afterwards]),
    ([Checks], [W: Waymark's validator, then one repair call with its errors. A1: no repair; the first answer is kept even if the validator rejects it], [None]),
    ([Travel], [A travel-time estimate warns when a gap is shorter than the frozen travel time], [None]),
  ), cobalt, size: 14pt)
  #v(0.3cm)
  #note[Code: run-eval.mjs (all conditions), b0-prompt.mjs and normalize-b0.mjs (B0). The harness is the planner Waymark runs, imported unchanged from milestone3.]
]

#slide(title: [The #n-edit edit requests], kicker-text: [Backup · Setup · Test cases], accent: cobalt)[
  #anchor("edit-cases")
  #back("design")
  #let kind = (proposal: [edit], clarify: [ask], infeasible: [decline], no_change: [no change], decline: [decline])
  #spec-table((1.6cm, 1fr, 4.2cm), ([Case], [Request and what makes it hard], [Right answer]),
    edit-cases.map(k => (k.id, [#k.title#if k.seen [ #text(fill: muted)[(seen during development)]]], k.kinds.map(x => kind.at(x)).join[ or ])),
    cobalt, size: 13pt)
]

#slide(title: [The #n-open open-planning requests], kicker-text: [Backup · Setup · Test cases], accent: teal)[
  #anchor("open-cases")
  #back("design")
  #spec-table((1.6cm, 1fr, 4.2cm), ([Case], [Request], [Feasible plans]),
    open-cases.map(k => (k.id, k.title, align(right, thousands(D.open_feasible_plans.at(k.id))))),
    teal, size: 14pt)
  #v(0.25cm)
  #ppar(leading: 0.45em, text(size: 14pt)[*Feasible:* nothing overlaps; every visit lasts at least an hour; every stop is open and inside the requested window; every gap is at least the frozen travel time; meals start in their slots; bookings and deadlines hold; no place is unlisted, repeated or skip-voted. A solver lists every feasible plan; each answer is compared with them.])
]

#slide(title: [How an edit run is scored], kicker-text: [Backup · Experiments 1 and 2], accent: cobalt)[
  #anchor("scoring")
  #back("results")
  #box(width: 27cm, height: 11cm, {
    put(0cm, 0cm, 12.6cm, {
      set par(leading: 0.42em)
      set list(spacing: 0.55em)
      text(size: 14pt)[
        *A run succeeds* when all three hold:
        - the right kind of answer: it edits, asks or declines as the case expects;
        - every requested edit is in the result;
        - no rule is broken:
          V1 nothing changes outside the request's days, window or stops;
          V2 splits and meetups stay;
          V3 no added or moved stop overlaps another;
          V4 none is outside its opening hours;
          V5 only listed places;
          V6 no added place most of the group voted to skip.

        *All #n-runs runs pass:* every run of a case succeeds.

        *A failed run* is a _wrong plan_ when it offers a changed itinerary that fails the check, and _held back_ when it asks or declines and leaves the plan as it was. These two were defined after the runs.
      ]
    })
    put(13.4cm, 0cm, 13.6cm, num-table((2.7cm, 1.1cm, 1.9cm, 1.6cm, 1.8cm, 1.6cm, 1fr),
      ([Model], [], [Pass], [All 3], [Wrong], [Held], [\$ / run]),
      D.models.map(m => C.map(c => {
        let e = E(m, c)
        (if c == "W" { text(weight: 600, m) } else { [] }, text(font: f-mono, weight: "bold", c),
          [#e.successes/#e.runs], [#e.all3/#e.cases], [#e.wrong_plan], [#e.held_back], e.usd_txt)
      })).flatten().chunks(7), cobalt, size: 13.5pt))
    put(13.4cm, 6.3cm, 13.6cm, note[Repair calls by W: #E(son, "W").repaired of #E(son, "W").runs runs on Sonnet, #E(hai, "W").repaired on Haiku. Pass = runs that succeed; All 3 = cases where every run succeeds.])
  })
]

#slide(title: [Why the differences are not significant], kicker-text: [Backup · Statistics], accent: cobalt)[
  #anchor("stats")
  #back("results")
  #let ok(m, k, c) = D.grid.at(m).at(k).at(c).filter(x => x == "ok").len()
  #let gap-of(m, k) = ok(m, k, "W") - ok(m, k, "B0")
  #let ids = edit-cases.map(k => k.id)
  #let diff-cases = ids.filter(k => gap-of(son, k) != 0).len()
  #let shrink = ids.filter(k => gap-of(hai, k) < gap-of(son, k)).len()
  #let grow = ids.filter(k => gap-of(hai, k) > gap-of(son, k)).len()
  #box(width: 27cm, height: 11cm, {
    put(0cm, 0cm, 11.8cm, ppar(leading: 0.45em, text(size: 15pt)[
      *The case is the unit* (n = #n-edit), scored as its success rate over #n-runs runs. Friedman test over the three conditions, then exact Wilcoxon signed-rank tests with Holm correction.

      *Only cases that differ count.* On Sonnet, W and B0 differ on #diff-cases cases, all in W's favour. With so few differing cases an exact test cannot reach p < .05, even when all favour one condition.

      Run-level McNemar tests ignore that runs are clustered in cases, so they are descriptive only: W vs B0 on Sonnet, p = #T("Sonnet 5.5 run-level (descriptive) | W vs B0").p.
    ]))
    let row(label, key-s, key-h) = (label,
      [#T(key-s).p #text(fill: muted)[(#T(key-s).p_holm)]],
      [#T(key-h).p #text(fill: muted)[(#T(key-h).p_holm)]])
    put(12.8cm, 0cm, 14.2cm, num-table((1fr, 4.2cm, 4.2cm), ([Test, success rate per case], [Sonnet p (Holm)], [Haiku p (Holm)]), (
      ([Friedman, 3 conditions], [#T("Sonnet 5.5 conditions | W, A1, B0").p], [#T("Haiku 5.5 conditions | W, A1, B0").p]),
      row([W vs B0], "Sonnet 5.5 conditions | W vs B0", "Haiku 5.5 conditions | W vs B0"),
      row([W vs A1], "Sonnet 5.5 conditions | W vs A1", "Haiku 5.5 conditions | W vs A1"),
      row([A1 vs B0], "Sonnet 5.5 conditions | A1 vs B0", "Haiku 5.5 conditions | A1 vs B0"),
    ), cobalt, size: 14pt))
    let gap = T("across models (exploratory) | gap W-B0: Sonnet 5.5 vs Haiku 5.5")
    put(12.8cm, 4.6cm, 14.2cm, ppar(leading: 0.45em, text(size: 14pt)[*Across models (exploratory):* the W − B0 gap shrinks from Sonnet to Haiku in #shrink cases and grows in #grow#[;] p = #gap.p (Holm #gap.p_holm).]))
    put(12.8cm, 6.1cm, 14.2cm, note[All tests: analysis/analyze.py → analysis/out/stats.txt and tests.csv.])
  })
]

#slide(title: [Experiment 2: what we expected before the run], kicker-text: [Backup · 02 Transfer to Haiku 5.5], accent: marigold)[
  #anchor("exp2-pre")
  #back("results")
  #let r(m, c) = E(m, c).successes / E(m, c).runs
  #let pp(m, a, b) = calc.round((E(m, a).successes - E(m, b).successes) / E(m, a).runs * 100, digits: 1)
  #spec-table((7.6cm, 3.2cm, 1fr), ([Expectation, written before the run], [Result], [What happened]), (
    ([E1 · Every condition passes less often on Haiku], text(fill: tomato.darken(10%))[not supported],
      [W #pct(r(son, "W")) → #pct(r(hai, "W"))#[;] A1 #pct(r(son, "A1")) → #pct(r(hai, "A1"))#[;] B0 #pct(r(son, "B0")) → #pct(r(hai, "B0"))]),
    ([E2 · The W − B0 gap is larger on Haiku], text(fill: tomato.darken(10%))[reversed],
      [#signed(pp(son, "W", "B0")) points on Sonnet, #signed(pp(hai, "W", "B0")) on Haiku]),
    ([E3 · The W − A1 gap is larger on Haiku, with more repair calls], text(fill: tomato.darken(10%))[reversed],
      [#signed(pp(son, "W", "A1")) points on Sonnet, #signed(pp(hai, "W", "A1")) on Haiku; repairs #E(son, "W").repaired vs #E(hai, "W").repaired of #E(son, "W").runs]),
    ([E4 · W on Haiku costs less than B0 on Sonnet], text(fill: cobalt.darken(10%))[holds],
      [\$#E(hai, "W").usd_txt vs \$#E(son, "B0").usd_txt per run, and #pct(r(hai, "W")) vs #pct(r(son, "B0")) pass. B0 on Haiku is cheaper still, so this says nothing for the harness]),
  ), marigold, size: 14pt)
  #v(0.3cm)
  #let hk = E(hai, "W").held_kinds
  #note[W's #(E(hai, "W").runs - E(hai, "W").successes) Haiku failures: #E(hai, "W").held_back held back (#hk.at("clarify", default: 0) questions where it should act, #hk.at("infeasible", default: 0) false “cannot be scheduled” after a failed repair) and #E(hai, "W").wrong_plan plan that should have been declined. Design: MODEL_SENSITIVITY.md.]
]

#slide(title: [Experiment 3: criteria and full results], kicker-text: [Backup · 03 Open planning], accent: teal)[
  #anchor("exp3-full")
  #back("failure")
  #let cols = D.models.map(m => C.map(c => (m, c))).flatten().chunks(2)
  #let row(label, f) = (label, ..cols.map(((m, c)) => f(O(m, c))))
  #num-table((8.1cm, ..range(6).map(_ => 1fr)),
    ([Criterion (from row 2: feasible plans only)], ..cols.map(((m, c)) => [#m.split(" ").first() #c])), (
    row([Feasible plans, of #O(son, "W").answers], o => [#o.feasible]),
    row([Must-go coverage ↑], o => o.txt.coverage),
    row([Extra travel, min ↓], o => o.txt.extra_travel),
    row([Pays more than the cheapest ↓], o => o.txt.fare_over),
    row([Smallest buffer, mean min ↑], o => o.txt.min_buffer),
    row([Smallest buffer, median min ↑], o => [#o.min_buffer_median]),
    row([Delay tolerance 15 / 30 min ↑], o => [#o.txt.delay15 / #o.txt.delay30]),
    row([Beaten outright ↓], o => [#o.dominated/#o.feasible]),
  ), teal, size: 13.5pt)
  #v(0.15cm)
  #par(leading: 0.42em, text(size: 12.5pt, fill: ink)[
    *Coverage:* must-go places in the plan, out of the most any feasible plan fits. *Extra travel:* minutes beyond the least travel of any feasible plan with as many must-go places. *Pays more:* fare at least NT\$10 or ¥100 above the cheapest comparable plan. *Buffer:* spare minutes on the tightest leg. *Delay tolerance:* delay each leg in turn; share of legs where nothing fixed is missed. *Beaten outright:* another feasible plan is at least as good on every criterion and better on one. No difference is significant (exact Wilcoxon over #n-open cases, Holm). Design: OPEN_PLANNING.md.])
]

#slide(title: [Experiment 4: what counts as a time or travel error], kicker-text: [Backup · 04 Time & travel feasibility], accent: tomato)[
  #anchor("exp4-def")
  #back("other")
  #box(width: 27cm, height: 11cm, {
    put(0cm, 0cm, 12.4cm, ppar(leading: 0.45em, text(size: 15pt)[
      A deterministic check against the frozen opening hours and travel times.

      *Edit requests:* the stops an answer added or moved. An error is an overlap, a stop outside opening hours, or a gap shorter than the travel time.

      *Open planning:* the whole day. Also a visit under an hour and a meal outside its slot.

      *Not counted here:* a missing fixed stop or an unlisted place. Those make a plan infeasible in Experiment 3.

      *Travel warnings* come from Waymark's travel-time estimate, which runs in W and A1. B0 has none.
    ]))
    put(13.4cm, 0cm, 13.6cm, num-table((3.4cm, 1.2cm, 1fr, 1fr, 1fr),
      ([Model], [], [With an error], [Travel gap], [Warned]),
      D.models.map(m => C.map(c => {
        let f = F(m, c)
        (if c == "W" { text(weight: 600, m) } else { [] }, text(font: f-mono, weight: "bold", c),
          [#f.bad/#f.runs], [#f.travel], if c == "B0" { text(fill: muted)[no check] } else { [#f.warned/#f.travel] })
      })).flatten().chunks(5), tomato, size: 14pt))
    put(13.4cm, 5.9cm, 13.6cm, note[Per model and condition: #(n-edit * n-runs) edit and #(n-open * n-runs) open-planning answers. #D.feasibility.travel of the #D.feasibility.total errors are travel gaps.])
  })
]

#slide(title: [Experiment 5: the checker and the blind check], kicker-text: [Backup · 05 Explanation matches the plan], accent: plum)[
  #anchor("exp5-check")
  #back("other")
  #box(width: 27cm, height: 11cm, {
    put(0cm, 0cm, 12.2cm, ppar(leading: 0.45em, text(size: 14.5pt)[
      *The checker* (message-check.mjs, no LLM) reads the model-written part of every explanation (its warnings, reasons and questions), finds each clock time and the places around it, and checks it against the plan the answer would apply: stop times, the day's departure, opening hours and stated free time.

      A time passes if any reading of the sentence fits. Times about the request, travel, chat messages or sunset are skipped, so a flag is likely a real error.

      *The blind check* estimates both how often a flag is right and what the checker misses. Two Claude sub-agents (Opus 5.5) rated each sampled answer independently, without the checker's verdict or the condition; a third settled disagreements.
    ]))
    let st = D.messages.strata
    put(13.2cm, 0cm, 13.8cm, num-table((1fr, 1.9cm, 1.9cm, 2.3cm), ([Sample], [Pool], [Rated], [False]),
      st.map(x => (x.name, [#x.pool], [#x.rated], [#x.false])), plum, size: 14pt))
    put(13.2cm, 4.1cm, 13.8cm, ppar(leading: 0.45em, text(size: 14.5pt)[
      Raters agree on #D.messages.agree of #D.messages.rated items. Scaled to the pools, about #D.messages.est_missed of the #D.messages.unflagged unflagged answers have a false statement the checker missed.]))
    put(13.2cm, 6.2cm, 13.8cm, note[Limits: the raters are LLMs, not people, and from the same model family as the planner. Packet and ratings: analysis/llm-check/. Design: MESSAGE_ACCURACY.md.])
  })
]

#slide(title: [Experiment 6: latency in full], kicker-text: [Backup · 06 Latency], accent: cobalt)[
  #anchor("exp6-full")
  #back("other")
  #box(width: 27cm, height: 11cm, {
    put(0cm, 0cm, 15cm, num-table((3.4cm, 1.3cm, 1fr, 1fr, 1fr),
      ([Model], [], [Edit · median s], [Edit · slowest s], [Open · median s]),
      D.models.map(m => C.map(c => (if c == "W" { text(weight: 600, m) } else { [] }, text(font: f-mono, weight: "bold", c),
        E(m, c).median_txt, E(m, c).max_txt, O(m, c).txt.median_s))).flatten().chunks(5), cobalt, size: 14pt))
    let lat(m, a, b) = T(m + " latency | " + m + " median latency: " + a + " vs " + b)
    put(16cm, 0cm, 11cm, num-table((1fr, 3.2cm, 3.2cm), ([Per-case medians], [Sonnet p (Holm)], [Haiku p (Holm)]),
      (("W", "B0"), ("W", "A1"), ("A1", "B0")).map(((a, b)) => ([#a vs #b],
        [#lat(son, a, b).p #text(fill: muted)[(#lat(son, a, b).p_holm)]],
        [#lat(hai, a, b).p #text(fill: muted)[(#lat(hai, a, b).p_holm)]])), cobalt, size: 14pt))
    put(16cm, 3.6cm, 11cm, ppar(leading: 0.45em, text(size: 14.5pt)[
      Seconds from request to final answer, any repair call included. On Sonnet, W's median is below B0's in #E(son, "W").faster_than_B0 of #n-edit cases; on Haiku in #E(hai, "W").faster_than_B0.]))
    let om = D.models.map(m => C.map(c => O(m, c))).flatten().sorted(key: o => o.median_s)
    put(0cm, 6.6cm, 27cm, note[Exact Wilcoxon on each case's median, Holm over the three pairs. Open-planning answers are whole days: their medians range from #om.first().txt.median_s to #om.last().txt.median_s s.])
  })
]

#slide(title: [Measured, but not used for verdicts], kicker-text: [Backup · Dropped measures], accent: muted)[
  #anchor("dropped")
  #back("limits")
  #spec-table((6.2cm, 1fr), ([Measure], [Why it is not a verdict]), (
    ([LLM judges' usefulness and communication scores],
      [Two blind judges (GPT-6.2 Sol, Gemini 4 Hydrogen) agree only moderately: weighted κ #D.judges.usefulness on usefulness, #D.judges.communication on communication, κ #D.judges.faithful on “faithful”. No person checked them. Objective plan scores replace them; the judges only pick the Experiment 5 sample.]),
    ([Edit footprint], [It counts requested changes too. Unrequested changes are already rule V1.]),
    ([Identical plans on repeat], [At the default temperature some variety is expected and can help. What must hold every run is that the answer is acceptable: all #n-runs runs pass.]),
  ), muted, size: 14.5pt)
  #v(0.3cm)
  #note[All three are still computed and reported in analysis/out/stats.txt (judge calls: \$#D.judges.cost in total).]
]

#slide(title: [Reproduce every number], kicker-text: [Backup · Data and scripts], accent: muted)[
  #anchor("repro")
  #back("limits")
  #box(width: 27cm, height: 11cm, {
    put(0cm, 0cm, 27cm, block(fill: paper2, inset: 12pt, radius: 4pt, width: 27cm, ```sh
cd milestone4/technical
python3 analysis/analyze.py                         # Experiments 1, 2, 4, 6
node open-score.mjs open-sonnet-1 open-haiku-1 && python3 analysis/open_planning.py   # Experiment 3
node message-check.mjs full-1 haiku-1 open-sonnet-1 open-haiku-1
python3 analysis/message_accuracy.py                # Experiment 5
cd ../slides && python3 tools/make_data.py && make  # these slides
```))
    put(0cm, 3.5cm, 27cm, spec-table((7cm, 1fr), ([Where], [What]), (
      ([results/], [One JSON line per run with the exact request and response: full-1, haiku-1 (edit), open-sonnet-1, open-haiku-1 (open planning)]),
      ([cases/], [The #n-edit edit and #n-open open-planning cases, the two trips with frozen hours and travel times, the solver reference]),
      ([MODEL_SENSITIVITY.md · OPEN_PLANNING.md · MESSAGE_ACCURACY.md], [Designs and expectations for Experiments 2, 3 and 5, written before their runs]),
      ([slides/data/technical.json], [Every number on these slides, written by tools/make_data.py]),
    ), muted, size: 13.5pt))
  })
]

