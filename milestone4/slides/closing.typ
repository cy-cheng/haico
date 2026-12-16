#import "theme.typ": *
#import "figures.typ": *
#import "tech-common.typ": anchor, see

#divider("5", [Waymark], [Limitations \ & #em(tomato)[Future Work]],
  [What it cannot do yet, and what we would build next], tomato, cetz.canvas(length: 1cm, {
    import cetz.draw: *
    for (x, name, col) in ((0, "file-text", tomato), (2.8, "search", marigold), (5.6, "circle-check", teal)) {
      v-node((x, 0), v-icon(name, size: 0.85cm), col, w: 1.45, h: 1.3)
      if x < 5 { v-arrow((x + 0.93, 0), (x + 1.91, 0)) }
    }
  }))

#slide(title: [What Waymark cannot do yet, and what comes next], kicker-text: [Limitations & future work], accent: tomato)[
  #anchor("limits")
  #see(("summary", [Summary]), ("us-flaws", [Six fixes]), ("us-validity", [Study limits]), ("dropped", [Dropped measures]), ("repro", [Reproduce]))
  #scene({
    let col(x, w, head, c, items) = put(x, 0.1cm, w, {
      label(head, color: c.darken(18%))
      v(0.25cm)
      set par(leading: 0.4em, spacing: 0.62em)
      for it in items { block(below: 0.42cm, text(size: 14pt, it)) }
    })
    col(0cm, 8.4cm, [Limits beyond the six fixes], tomato, (
      [An edit can drop part of a request; the explanation can contradict the plan.],
      [The harness gains did not carry over to Haiku.],
      [It reads only a post's public preview.],
      [It speaks only when tagged, so it feels like a tool.],
      [It cannot see what a reply answers.],
    ))
    col(9.2cm, 7.6cm, [Evaluation limits], plum, (
      [User study: few people so far, all on the Milestone 3 build.],
      [Scripted chats and fixed travel times.],
      [Participants are friends who know we built it.],
      [Claude had extended thinking.],
      [Technical evaluation: 18 cases, all written by us.],
    ))
    col(17.6cm, 9.3cm, [Next, by priority], teal, (
      [*1. Before the report:* fix the six design flaws (search, suggestions, travel mode, versions, lodging, AI notes).],
      [*2.* A request checklist before Apply, and a validator that also checks the explanation.],
      [*3.* Test the new build with more participants (at least 6, target 8) and run Wilcoxon.],
      [*4.* Then: read posts through platform APIs, store the chat as threads, follow real groups on a real trip.],
    ))
  })
]

#{
  pagebreak(weak: true)
  place(top + left, dx: 1.3cm, ribbon(teal))
  place(top + left, dx: 2.05cm, dy: 0.62cm, kicker[HAICO 2026 / Group 4])
  place(top + left, dx: 1.28cm, dy: 3.1cm, display([Questions?], size: 63pt))
  place(top + left, dx: 1.42cm, dy: 6.55cm, block(width: 14.6cm,
    par(leading: 0.42em, display([#em(teal)[Waymark] turns group chats into plans everyone can check.], size: 26pt))))
  place(top + left, dx: 16.7cm, dy: 1.65cm, scale(x: 94%, y: 94%, origin: top + left, reflow: false, v-cover-art()))
  place(top + left, dx: 1.42cm, dy: 10.65cm,
    link("https://waymark.csie.org", image("waymark-qr.svg", width: 4.42cm, alt: "Scan to visit Waymark.")))
  place(top + left, dx: 6.55cm, dy: 11.78cm,
    link("https://waymark.csie.org", text(font: f-mono, size: 16pt, fill: teal.darken(22%))[waymark.csie.org]))
  place(top + left, dx: 6.55cm, dy: 13.12cm, text(size: 17.5pt)[Choose *Try the offline demo*.])
  place(bottom + right, dx: -1.2cm, dy: -0.5cm, folio())
  box(width: 100%, height: 100%)[]
}
