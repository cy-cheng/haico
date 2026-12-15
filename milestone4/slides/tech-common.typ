// Helpers and data shared by sections 3 and 4 and the appendix (harness.typ, evaluation.typ, appendix.typ).
// Every number comes from data/technical.json, which tools/make_data.py writes from
// ../technical/analysis/out and ../technical/results. Do not type numbers into the slides.
#import "theme.typ": *
// ── drawing helpers (from milestone2/slides_presentation/visuals.typ) ──────────
#let put(x, y, w, body) = place(top + left, dx: x, dy: y, block(width: w, body))
#let v-icon(name, size: 0.85cm, c: "#23201b") = image(
  bytes(read("assets/icons/" + name + ".svg").replace("currentColor", c)),
  format: "svg", width: size, height: size)
#let v-label(body, c: muted, size: 10pt) = text(font: f-mono, size: size, fill: c, tracking: 0.8pt, upper(body))
#let v-arrow(a, b, c: ink, dash: none) = {
  import cetz.draw: *
  line(a, b, stroke: (paint: c, thickness: 1.2pt, dash: dash),
    mark: (end: "stealth", fill: c, scale: 1.2))
}
#let v-sheet(w, h, c, body, angle: 0deg, stock: paper) = rotate(angle, reflow: false,
  box(width: w, height: h, {
    place(dx: 0.11cm, dy: 0.12cm, box(width: w, height: h, fill: c.transparentize(35%), radius: 3pt)[])
    box(width: w, height: h, fill: stock, stroke: 1.05pt + ink, radius: 3pt, body)
  }))

// ── slide grammar (milestone 2, section 4): statement, picture, rule, takeaway, quiet line ──
#let statement(body) = text(size: 19pt, body)
#let takeaway(body) = text(size: takeaway-size, body)
#let quiet(body) = text(size: 19pt, fill: muted, body)
#let frame(body) = box(width: 27cm, height: 10.9cm, body)
#let foot(a, b: none) = {
  put(0cm, 8.3cm, 27cm, line(length: 27cm, stroke: 0.7pt + faint))
  put(0.1cm, 8.8cm, 26.6cm, takeaway(a))
  if b != none { put(0.1cm, 9.9cm, 26.6cm, quiet(b)) }
}
// paragraphs inside a placed block (par() would merge them into one)
#let ppar(leading: 0.45em, body) = { set par(leading: leading, spacing: 0.9em); body }
#let big(body, size: 26pt, fill: ink) = text(font: f-display, size: size, weight: 600, fill: fill, body)
#let note(body) = text(font: f-display, style: "italic", size: 14pt, fill: muted, body)

// ── data ───────────────────────────────────────────────────────────
#let D = json("data/technical.json")
#let C = D.conditions                    // ("W", "A1", "B0")
#let son = "Sonnet 5.5"
#let hai = "Haiku 5.5"
#let E(m, c) = D.edit.at(m).at(c)        // Experiments 1, 2, 6 (edit requests)
#let O(m, c) = D.open.at(m).at(c)        // Experiment 3
#let F(m, c) = D.feasibility.by.at(m).at(c)
#let MS(m, c) = D.messages.by.at(m).at(c)
#let T(key) = D.tests.at(key)
#let edit-cases = D.cases.filter(k => k.id.starts-with("T"))
#let open-cases = D.cases.filter(k => k.id.starts-with("P"))
#let n-edit = edit-cases.len()
#let n-open = open-cases.len()
#let n-runs = int(E(son, "W").runs / n-edit)   // repetitions per case and condition
#let n-answers = (n-edit + n-open) * C.len() * D.models.len() * n-runs
#let thousands(n) = {
  let s = str(n)
  let out = ""
  for (i, ch) in s.clusters().enumerate() {
    if i > 0 and calc.rem(s.len() - i, 3) == 0 { out += "," }
    out += ch
  }
  out
}
#let pct(v) = str(int(calc.round(v * 100))) + "%"
#let signed(v) = if v < 0 { "−" + str(calc.abs(v)) } else { "+" + str(v) }

// ── condition identity: W cobalt, A1 amber, B0 teal (validated for colour-blind separation) ──
#let ccol = (W: cobalt, A1: rgb("#d98a14"), B0: teal)
#let cname = (W: [Waymark], A1: [No checks], B0: [Plain prompt])
#let ctag(c, size: 12pt) = tag(c: ccol.at(c), size: size, text(font: f-mono, weight: "bold", c))
#let ckey(c, size: 11pt, full: false) = box(baseline: 0.05cm, {
  box(width: size * 0.95, height: size * 0.95, fill: ccol.at(c), stroke: 0.8pt + ink, radius: 1.5pt)
  h(size * 0.45)
  if full { text(size: size, cname.at(c)) } else { text(font: f-mono, size: size, weight: "bold", c) }
})

// run marks: passes (dot), wrong plan (cross), held back (ring)
#let mk-size = 0.36cm
#let mk(kind, s: mk-size) = box(width: s, height: s, {
  if kind == "ok" {
    place(center + horizon, circle(radius: s * 0.27, fill: muted, stroke: none))
  } else if kind == "wrong" {
    let (a, b) = (s * 0.16, s * 0.84)
    place(line(start: (a, a), end: (b, b), stroke: (paint: tomato, thickness: 2.4pt, cap: "round")))
    place(line(start: (a, b), end: (b, a), stroke: (paint: tomato, thickness: 2.4pt, cap: "round")))
  } else if kind == "held" {
    place(center + horizon, circle(radius: s * 0.3, fill: none, stroke: 1.7pt + plum))
  } else {
    place(center + horizon, line(length: s * 0.6, stroke: 1.4pt + muted))
  }
})
#let mk-legend = {
  set text(size: 13pt)
  box(baseline: 0.08cm, mk("ok")); [ passes] ; h(0.6cm)
  box(baseline: 0.08cm, mk("wrong")); [ hands over a wrong plan] ; h(0.6cm)
  box(baseline: 0.08cm, mk("held")); [ asks or declines when it should act]
}

// a Discord-like message
#let bubble(who, body, w: 12cm, c: cobalt) = block(width: w, fill: rgb("#313338"), radius: 6pt,
  inset: (x: 12pt, y: 10pt), grid(columns: (0.8cm, 1fr), column-gutter: 9pt,
    circle(radius: 0.36cm, fill: c, stroke: none,
      align(center + horizon, text(fill: white, size: 12pt, weight: 600, who.first()))),
    {
      text(fill: white, weight: 600, size: 12.5pt, font: f-body, who)
      v(0.05cm)
      set par(leading: 0.45em)
      text(fill: rgb("#dbdee1"), size: 15pt, body)
    }))

// a block with a misregistered colour plate, for timelines
#let plate(w, h, c, body, fill: paper, dash: none) = box(width: w, height: h, {
  place(dx: 0.07cm, dy: 0.08cm, box(width: w, height: h, fill: c.transparentize(30%), radius: 3pt)[])
  box(width: w, height: h, fill: fill, stroke: (paint: ink, thickness: 1pt, dash: dash), radius: 3pt,
    inset: 2pt, align(center + horizon, par(leading: 0.3em, text(size: 10.5pt, body))))
})

// a ruled table for the appendix (milestone 2's spec-table, smaller)
#let spec-table(widths, header, rows, accent, size: 13.5pt) = table(
  columns: widths, align: left + top, inset: (x: 6pt, y: 6.5pt),
  stroke: (x, y) => (bottom: if y == 0 { 1pt + ink } else { 0.5pt + faint }),
  ..header.map(h => kicker(c: accent.darken(10%), h)),
  ..rows.map(r => r.enumerate().map(((i, cell)) =>
    if i == 0 { text(font: f-display, size: size + 0.5pt, weight: 600, cell) }
    else { par(leading: 0.4em, text(size: size, cell)) })).flatten(),
)
#let num-table(widths, header, rows, accent, size: 14pt) = table(
  columns: widths, inset: (x: 6pt, y: 6pt),
  align: (x, y) => if x == 0 { left + horizon } else { right + horizon },
  stroke: (x, y) => (bottom: if y == 0 { 1pt + ink } else { 0.5pt + faint }),
  ..header.map(h => kicker(c: accent.darken(10%), h)),
  ..rows.map(r => r.enumerate().map(((i, cell)) =>
    if i == 0 { text(size: size, cell) } else { text(size: size, font: f-body, cell) })).flatten(),
)


#let arrow-r(size: 20pt) = text(size: size, fill: ink, sym.arrow.r)
// icon tiles joined by arrows, as on the group deck's dividers
#let tiles(..items) = box(width: 12cm, height: 2.2cm, {
  for (i, (ic, c)) in items.pos().enumerate() {
    let x = i * 2.8cm
    put(x, 0.2cm, 1.5cm, box(width: 1.5cm, height: 1.3cm, {
      place(dx: 0.1cm, dy: 0.1cm, box(width: 1.5cm, height: 1.3cm, fill: c, radius: 4pt)[])
      box(width: 1.5cm, height: 1.3cm, fill: paper, stroke: 1.1pt + ink, radius: 4pt, align(center + horizon, v-icon(ic, size: 0.75cm)))
    }))
    if i < items.pos().len() - 1 { put(x + 1.65cm, 0.62cm, 1.2cm, line(length: 1.05cm, stroke: 1.1pt + ink)); put(x + 2.48cm, 0.42cm, 0.4cm, text(size: 12pt, sym.triangle.filled.r)) }
  }
})
#let art-harness = tiles(("messages-square", cobalt), ("braces", plum), ("circle-check", teal))

// ── section 3 drawing helpers (cetz, y up) ──
// who decides: AI proposes (tomato), code checks (marigold), people decide (teal)
#let cnode(p, w, h, c, title, sub: none, lec: none, ts: 15pt, ss: 12pt, logo: none) = {
  import cetz.draw: *
  let (x, y) = p
  rect((x - w / 2 + 0.08, y - h / 2 - 0.09), (x + w / 2 + 0.08, y + h / 2 - 0.09), fill: c.transparentize(30%), stroke: none, radius: 0.08)
  rect((x - w / 2, y - h / 2), (x + w / 2, y + h / 2), fill: paper, stroke: 1.05pt + ink, radius: 0.08)
  content((x, y), box(width: (w - 0.3) * 1cm, align(center, par(leading: 0.35em, {
    if logo != none { box(baseline: 0.08cm, v-icon(logo, size: ts * 1.05)); box(width: 0.18cm) }
    text(font: f-display, size: ts, weight: 600, title)
    if sub != none { linebreak(); text(size: ss, fill: muted, sub) }
    if lec != none { linebreak(); text(font: f-mono, size: 9pt, weight: "bold", fill: tomato.darken(10%), lec) }
  }))))
}
#let clabel(p, body, at: "center", c: muted) = {
  import cetz.draw: *
  content(p, anchor: at, box(fill: paper, inset: (x: 3pt, y: 1pt),
    text(font: f-display, style: "italic", size: 12.5pt, fill: c, body)))
}
#let cylinder(cx, y0, y1, rx, label, rows: (), logo: none) = {
  import cetz.draw: *
  let ry = 0.32
  circle((cx + 0.08, y0 - 0.09), radius: (rx, ry), fill: faint.transparentize(30%), stroke: none)
  rect((cx - rx + 0.08, y0 - 0.09), (cx + rx + 0.08, y1 - 0.09), fill: faint.transparentize(30%), stroke: none)
  circle((cx, y0), radius: (rx, ry), fill: paper2, stroke: none)
  rect((cx - rx, y0), (cx + rx, y1), fill: paper2, stroke: none)
  line((cx - rx, y0), (cx - rx, y1), stroke: 1.05pt + ink)
  line((cx + rx, y0), (cx + rx, y1), stroke: 1.05pt + ink)
  arc((cx + rx, y0), start: 0deg, stop: -180deg, radius: (rx, ry), stroke: 1.05pt + ink)
  circle((cx, y1), radius: (rx, ry), fill: paper2, stroke: 1.05pt + ink)
  content((cx, (y0 + y1 - ry) / 2), box(width: (2 * rx - 0.4) * 1cm, align(center, stack(spacing: 0.4cm,
    [#if logo != none [#box(baseline: 0.12cm, logo)#h(0.2cm)]#text(font: f-display, size: 18pt, weight: 600, label)],
    par(leading: 0.55em, text(size: 14pt, rows.join(linebreak())))))))
}
#let who-key = {
  set text(size: 13pt)
  for (c, t) in ((tomato, [AI proposes]), (marigold, [Code checks]), (teal, [People decide])) {
    box(baseline: 0.05cm, box(width: 0.34cm, height: 0.34cm, fill: c, stroke: 0.8pt + ink, radius: 1.5pt))
    h(0.15cm); t; linebreak()
  }
}

#let rnode(x, y, w, h, c, ic, title, sub) = put(x, y, w, box(width: w, height: h, {
  place(dx: 0.09cm, dy: 0.1cm, box(width: w, height: h, fill: c.transparentize(55%), radius: 4pt)[])
  box(width: w, height: h, fill: paper, stroke: 1.4pt + c, radius: 4pt, inset: (x: 0.4cm), align(left + horizon,
    grid(columns: (0.95cm, 1fr), column-gutter: 0.3cm, align: left + horizon,
      v-icon(ic, size: 0.85cm),
      par(leading: 0.4em, [#text(font: f-display, size: 18pt, weight: 600, title) \ #text(size: 14pt, fill: muted, sub)]))))
}))
#let down(x, y0, y1, label: none) = {
  put(x - 0.5cm, y0, 1cm, align(center, line(start: (0cm, 0cm), end: (0cm, y1 - y0 - 0.25cm), stroke: 1.2pt + ink)))
  put(x - 0.3cm, y1 - 0.45cm, 0.6cm, align(center, text(size: 13pt, sym.triangle.filled.b)))
  if label != none { put(x + 0.25cm, y0 + (y1 - y0) / 2 - 0.35cm, 6cm, text(font: f-display, style: "italic", size: 13.5pt, fill: muted, label)) }
}
#let art-results = tiles(("file-text", plum), ("search", marigold), ("users-round", teal))

#let art-appendix = box(width: 12cm, height: 2cm, {
  for i in range(4) {
    put(i * 0.5cm, 0.1cm + calc.rem(i, 2) * 0.12cm, 2.2cm, v-sheet(2.2cm, 1.6cm, plum, angle: (i - 1.5) * 3deg, {
      for j in range(3) { put(0.3cm, 0.35cm + j * 0.35cm, 1.6cm, line(length: 1.6cm - j * 0.3cm, stroke: 1.6pt + plum.transparentize(45%))) }
    }))
  }
  put(4.4cm, 0.45cm, 1cm, text(size: 22pt, sym.arrow.r))
  put(5.7cm, 0.3cm, 6cm, stamp(c: plum, angle: -3deg, size: 10pt)[definitions · tables · tests])
})


// ── tiny cross-links between main slides and the appendix ──
// anchor("key") marks a slide; see(..) lists appendix slides at the bottom right with their page numbers;
// back("key") on an appendix slide links to the main slide that leads to it. Page numbers follow the build.
#let anchor(key) = [#metadata(("slide-anchor", key))]
#let anchor-of(key) = query(metadata).find(m => m.value == ("slide-anchor", key))
#let xlink(key, name) = context {
  let m = anchor-of(key)
  if m == none { return text(fill: tomato)[?#key] }
  let n = counter(page).at(m.location()).first()
  link(m.location(), [#name #n])
}
#let xlinks(lead, items) = place(bottom + right, dx: -0.8cm, dy: 0.66cm,
  text(font: f-display, style: "italic", size: 10pt, fill: muted, {
    lead
    items.map(((key, name)) => text(fill: cobalt.darken(10%), xlink(key, name))).join([ · ])
  }))
#let see(..items) = xlinks([Appendix: ], items.pos())
#let back(key, name: [back to p.]) = xlinks([], ((key, [↩ #name]),))
