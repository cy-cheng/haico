#import "theme.typ": *
#import "figures.typ": *
#import "tech-common.typ": anchor, see

#divider("5", [Waymark], [Limitations \ & #em(tomato)[Future Work]],
  [How can we help people spot a missing edit?], tomato, cetz.canvas(length: 1cm, {
    import cetz.draw: *
    for (x, name, col) in ((0, "file-text", tomato), (2.8, "search", marigold), (5.6, "circle-check", teal)) {
      v-node((x, 0), v-icon(name, size: 0.85cm), col, w: 1.45, h: 1.3)
      if x < 5 { v-arrow((x + 0.93, 0), (x + 1.91, 0)) }
    }
  }))

#slide(title: [A valid schedule can still miss a request], kicker-text: [Limitations & future work], accent: tomato)[
  #anchor("limits")
  #see(("summary", [Summary]), ("dropped", [Dropped measures]), ("repro", [Reproduce]))
  #scene({
    put(0cm, 0.05cm, 26.9cm, words([The change list shows what the AI edited. Members still have to spot what it left out.], size: 19pt))
    put(0cm, 1.9cm, 13.04cm, v-sheet(12.94cm, 5.86cm, tomato, {
      put(0.5cm, 0.45cm, 11.8cm, label([Proposed review screen / Example], color: tomato.darken(18%)))
      put(0.5cm, 1.42cm, 11.8cm, display([Did both requests make it in?], size: 19pt))
      for (i, icon, task, state, col) in (
        (0, "circle-check", [Skip the memorial], [Done], teal),
        (1, "x", [Leave at 11:00], [Still 08:30], tomato),
      ) {
        let y = 3.08cm + i * 1.32cm
        put(0.5cm, y - 0.31cm, 11.9cm, line(length: 11.85cm, stroke: 0.6pt + faint))
        put(0.53cm, y, 0.81cm, v-icon(icon, size: 0.7cm, c: col.darken(17%).to-hex()))
        put(1.62cm, y + 0.1cm, 7.15cm, text(size: 17.5pt, task))
        put(8.4cm, y + 0.1cm, 3.92cm, align(right, text(size: 17pt, weight: 600, fill: col.darken(23%), state)))
      }
    }))
    note(14.15cm, 1.85cm, 12.63cm, [Next design step], [Show each request beside its status before anyone presses *Apply*.], c: tomato, size: 18.5pt)
    note(14.15cm, 5.0cm, 12.63cm, [What the studies leave open], [Fixed travel times and scripted chats leave out real delays and the negotiations that follow.], c: plum, size: 18.5pt)
    footline([Next, follow groups of friends as they revise a real trip together.], color: teal, y: 8.88cm)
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
