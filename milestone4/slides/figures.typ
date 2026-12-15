// Reuse the frozen October presentation artwork, including its original icons.
#import "theme.typ": *
#import "illustrations.typ": v-put, v-arrow, v-node, v-label, v-icon, v-sheet, v-dc-msg, v-cover-art, v-needs-timeline, v-manual-work, v-section-art, v-forgotten-context

#let put = v-put
#let scene(body) = box(width: 27cm, height: 11.2cm, body)
#let display(body, size: 22pt, color: ink) = text(font: f-display, size: size, fill: color, weight: 600, body)
#let words(body, size: 19pt, color: ink) = par(leading: 0.42em, text(size: size, fill: color, body))
#let label(body, color: muted) = v-label(body, c: color, size: 11pt)
#let footline(body, color: teal, y: 8.88cm, size: 20pt) = {
  put(0cm, y, 27cm, line(length: 26.9cm, stroke: 0.7pt + faint))
  put(0cm, y + 0.56cm, 26.9cm, align(center,
    par(leading: 0.32em, text(font: f-display, size: size, style: "italic", fill: color.darken(20%), body))))
}
#let note(x, y, w, head, body, c: teal, size: 18.5pt) = put(x, y, w, {
  label(head, color: c.darken(18%))
  v(0.11cm)
  words(body, size: size)
})

// Screen crops stay in the slide layout. Coordinates are pixels in the original
// Milestone 3 demo frames. These are two separate trips, as in the M3 report.
#let frames = (
  invite: ("discord-activation", 1732, 338, 425, 748, 322, "Alex mentions Waymark and gets an Open in app button."),
  place: ("map-place-source", 1732, 763, 1, 963, 657, "The map shows two positive votes, Mia’s original Reel and her Discord message for Yongkang Beef Noodles."),
  poll: ("discord-tied-poll", 1494, 361, 377, 552, 319, "The evening is undecided. Two votes for Xiangshan and two for Shilin."),
  proposal: ("discord-proposal", 1494, 362, 324, 550, 436, "The revised proposal lists each day, the request and the Apply and Keep original buttons."),
  confirmed: ("discord-confirmation", 1494, 310, 446, 595, 225, "All four travelers have confirmed version one."),
  saved: ("discord-calendar", 1494, 310, 217, 596, 188, "Collection is paused and members can download the calendar."),
)
#let shot(name, width, c: teal) = {
  let (file, original, x, y, w, h, alt) = frames.at(name)
  let unit = width / w
  let height = unit * h
  box(width: width, height: height, {
    place(dx: 3.1pt, dy: 3.4pt, rect(width: width, height: height, radius: 4pt, fill: c, stroke: none))
    box(width: width, height: height, clip: true, radius: 4pt, stroke: 0.9pt + ink, {
      place(top + left, dx: -x * unit, dy: -y * unit,
        image("../../milestone3/report/figures/" + file + "-full.png", width: original * unit, height: (if file.starts-with("map-") { 810 } else { 842 }) * unit, alt: alt))
    })
  })
}
#let frame(x, y, name, w, c: teal) = put(x, y, w, shot(name, w, c: c))

// The divider drawings use the same outlines and offset colors as sections 1 and 2.
#let review-art() = cetz.canvas(length: 1cm, {
  import cetz.draw: *
  for (i, icon, col) in ((0, "file-text", plum), (1, "search", marigold), (2, "users-round", teal)) {
    let x = i * 2.75
    v-node((x, 0), v-icon(icon, size: 0.8cm), col, w: 1.4, h: 1.28)
    if i < 2 { v-arrow((x + 0.86, 0), (x + 1.91, 0)) }
  }
})
#let methods-art() = cetz.canvas(length: 1cm, {
  import cetz.draw: *
  v-node((0, 0), v-icon("messages-square", size: 0.86cm), cobalt, w: 1.52, h: 1.2)
  v-arrow((0.9, 0), (1.95, 0))
  v-node((2.88, 0), text(font: f-mono, size: 17pt)[{ }], plum, w: 1.52, h: 1.2)
  v-arrow((3.8, 0), (4.85, 0))
  v-node((5.75, 0), v-icon("circle-check", size: 0.86cm), teal, w: 1.52, h: 1.2)
})

// Labels stay adjacent to the operation or state they describe.
#let node-label(title, desc, width: 5.6cm, sz: 17pt) = box(width: width, align(center, {
  set par(leading: 0.24em, spacing: 0.37em)
  display(title, size: sz)
  parbreak()
  text(size: 15pt, fill: ink.lighten(16%), desc)
}))
#let action(p, body, col: muted, sz: 14pt) = {
  import cetz.draw: *
  content(p, text(font: f-display, style: "italic", size: sz, fill: col, body))
}

// The four headings recur on the detail slides. Chat extraction can happen
// before the edit. A direct app request does not have to pass through Haiku.
#let stages = (
  ([01 Context], teal),
  ([02 Planning], plum),
  ([03 Verification], tomato),
  ([04 Review], cobalt),
)
#let method-slide(i, topic, title, body) = {
  let (stage, col) = stages.at(i - 1)
  slide(title: title, kicker-text: [AI harnessing / #stage / #topic], accent: col, body)
}

#let architecture-figure() = cetz.canvas(length: 1cm, {
  import cetz.draw: *
  rect((0, 0), (27, 11.15), stroke: none)
  let x = (2.83, 9.91, 16.99, 24.07)
  let y = 6.05
  let err = tomato.darken(19%)
  let read-col = teal.darken(23%)
  let write-col = cobalt.darken(19%)

  // The middle row follows a single edit. The horizontal arrows are data.
  for (i, actor, part) in (
    (0, [Waymark server], [Selects trip facts \ and opening hours]),
    (1, [Claude Sonnet 5.5], [Proposes edits \ in JSON]),
    (2, [Waymark server], [Checks times and \ the 16:00 meetup]),
    (3, [Authorized member], [Reviews changes, \ sources and warnings]),
  ) {
    let (stage, col) = stages.at(i)
    let cx = x.at(i)
    v-node((cx, y), [], col, w: 5.52, h: 3.25)
    content((cx, y + 1.03), v-label(stage, c: col.darken(22%), size: 12pt))
    content((cx, y + 0.15), display(actor, size: 16pt))
    content((cx, y - 0.83), box(width: 5.38cm, align(center, par(leading: 0.24em, text(size: 15pt, part)))))
    if i < 3 { v-arrow((cx + 2.96, y), (cx + 4.16, y)) }
  }

  // Members can send requests in either client. The error edge returns only
  // to the planner. A rejected edit never traverses the storage write edge.
  content((x.first(), 10.53), v-icon("messages-square", size: 0.87cm))
  content((x.first(), 9.53), display([Discord or app], size: 17pt))
  v-arrow((x.first(), 9.02), (x.first(), 7.86))
  action((4.77, 8.52), [edit request], sz: 14.5pt)
  line((x.at(2), 7.87), (x.at(2), 9.55), (x.at(1), 9.55), stroke: 1.35pt + err)
  v-arrow((x.at(1), 9.55), (x.at(1), 7.86), c: err)
  content((13.45, 10.26), text(size: 17pt, fill: err)[The server sends errors back for one retry])
  content((x.last(), 10.53), v-icon("calendar-days", size: 0.87cm))
  content((x.last(), 9.53), display([Plan stays at v1], size: 17pt))
  v-arrow((x.last(), 7.86), (x.last(), 9.02), c: write-col)
  action((21.79, 8.52), [Keep original], col: write-col, sz: 14.5pt)

  // The server assembles context from the accepted version and trip memory.
  // Only Apply on a current proposal can advance the version.
  let db-y = 1.32
  v-node((13.45, db-y), node-label([Shared trip in SQLite], [Places, votes and the accepted plan], width: 8.9cm, sz: 17pt), marigold, w: 9.25, h: 2.08)
  line((13.45, 2.54), (13.45, 3.21), (x.first(), 3.21), stroke: 1.3pt + read-col)
  v-arrow((x.first(), 3.21), (x.first(), 4.14), c: read-col)
  action((8.13, 3.75), [Read plan v1 and trip memory], col: read-col, sz: 15pt)

  content((2.04, db-y + 0.45), v-icon("notebook-pen", size: 0.82cm))
  content((2.04, db-y - 0.47), display([Selected messages], size: 14.8pt))
  v-arrow((4.20, db-y), (8.63, db-y))
  content((6.42, db-y + 0.51), text(size: 15pt)[Haiku 5.5])
  action((6.42, db-y - 0.53), [extracts places], sz: 14.5pt)

  line((x.last(), 4.14), (x.last(), db-y), stroke: 1.3pt + write-col)
  v-arrow((x.last(), db-y), (18.36, db-y), c: write-col)
  action((21.22, db-y + 0.61), [Apply saves v2], col: write-col, sz: 16pt)
  content((21.22, db-y - 0.60), text(size: 14.5pt, fill: write-col)[if the proposal is current])
})

// L06, L08–09. Separate the service that fetches hours from the model call.
#let context-figure() = cetz.canvas(length: 1cm, {
  import cetz.draw: *
  rect((0, 0), (27, 6.9), stroke: none)
  let y = 3.4
  v-node((3.2, y), node-label([Discord messages], [“Meet at Taipei \ Main Station at 16:00.”]), cobalt, w: 6.1, h: 2.9)
  v-arrow((6.45, y), (9.72, y))
  action((8.08, y + 0.56), [extract], col: cobalt.darken(20%))
  v-node((13.4, y), node-label([Trip memory], [Place IDs, source messages, \ votes and preferences], width: 6.8cm), teal, w: 6.95, h: 2.9)
  v-arrow((17.06, y), (20.41, y))
  action((18.74, y + 0.56), [select], col: teal.darken(22%))
  v-node((23.67, y), node-label([Planner input], [Trip facts, current plan \ and the new request]), plum, w: 6.1, h: 2.9)
  content((3.2, 6.08), v-icon("messages-square", size: 1.15cm))
  content((13.4, 6.08), v-icon("notebook-pen", size: 1.15cm))
  content((23.67, 6.08), v-icon("bot", size: 1.15cm))
  content((3.2, 0.71), label([Selected chat range], color: cobalt.darken(18%)))
  content((13.4, 0.71), label([Shared across the trip], color: teal.darken(21%)))
  v-arrow((23.67, 0.94), (23.67, 1.78))
  content((23.67, 0.43), text(size: 15pt)[Opening hours from Google Places])
})

// From milestone3/fixtures/trip-view.json and day3-patch.json, with local times.
// The groups and their shared endpoint are unchanged by the two morning edits.
#let split-figure() = cetz.canvas(length: 1cm, {
  import cetz.draw: *
  rect((0, 0), (27, 5.65), stroke: none)
  let y = 2.8
  v-node((2.39, y), node-label([Leave at 11:00], [Skip the memorial], width: 4.46cm, sz: 16pt), tomato, w: 4.6, h: 2.12)
  v-arrow((4.87, y), (6.29, y))
  v-node((8.88, y), node-label([Ximending], [Lunch at 12:15], width: 4.57cm), marigold, w: 4.8, h: 2.12)
  for (y2, name, members, col) in ((4.32, [Taipei 101], [Mia and Yuki], cobalt), (1.28, [Longshan Temple], [Alex and Ben], plum)) {
    line((11.45, y), (12.41, y), (12.41, y2), stroke: 1.2pt + ink)
    v-arrow((12.41, y2), (13.55, y2))
    v-node((16.65, y2), node-label(name, members, width: 5.5cm), col, w: 5.85, h: 2.01)
    line((19.77, y2), (20.65, y2), (20.65, y), stroke: 1.2pt + ink)
  }
  v-arrow((20.65, y), (21.44, y))
  v-node((24.19, y), node-label([16:00 meetup], [Taipei Main Station], width: 5.04cm), teal, w: 5.1, h: 2.12)
  action((2.39, 4.61), [Requested changes], col: tomato.darken(20%))
  action((24.19, 4.61), [Fixed commitment], col: teal.darken(23%))
})

// One correction after a validation error. No other arrow returns to the planner.
#let repair-figure() = cetz.canvas(length: 1cm, {
  import cetz.draw: *
  rect((0, 0), (27, 6.67), stroke: none)
  let y = 2.69
  v-node((3.4, y), node-label([Planning model], [Claude Sonnet 5.5]), plum, w: 6.27, h: 2.35)
  v-arrow((6.75, y), (10.02, y))
  action((8.38, y + 0.56), [patch])
  v-node((13.48, y), node-label([Server checks], [IDs, hours, overlaps \ and protected stops], width: 6.1cm), tomato, w: 6.5, h: 2.76)
  v-arrow((16.93, y), (20.23, y))
  action((18.58, y + 0.56), [valid], col: teal.darken(18%))
  v-node((23.59, y), node-label([Member review], [Changes, sources \ and travel warnings]), cobalt, w: 6.27, h: 2.35)
  let err = tomato.darken(12%)
  line((13.48, 4.23), (13.48, 5.6), (3.4, 5.6), stroke: 1.35pt + err)
  v-arrow((3.4, 5.6), (3.4, 4.05), c: err)
  content((8.44, 6.23), text(size: 16pt, fill: err)[Send the 17:00 error back for one retry])
  line((13.48, 1.11), (13.48, 0.49), stroke: 1.15pt + err)
  v-arrow((13.48, 0.49), (15.25, 0.49), c: err)
  content((20.69, 0.49), text(size: 15.5pt, fill: err)[Still invalid? No new proposal.])
})

#let checkpoint-figure() = cetz.canvas(length: 1cm, {
  import cetz.draw: *
  rect((0, 0), (27, 6.93), stroke: none)
  v-node((3.44, 3.51), node-label([Pending proposal], [Plan v1 \ Memory revision 4]), plum, w: 6.44, h: 2.94)
  for (y, event, state, desc, outcome, why, col) in (
    (5.27, [No changes], [v1 / revision 4], [The proposal still fits.], [Apply creates v2], [0 of 4 confirmed], teal),
    (1.73, [New location], [v1 / revision 5], [The location changed.], [Out of date], [Ask for a new proposal.], tomato),
  ) {
    line((6.9, 3.51), (7.61, 3.51), (7.61, y), stroke: 1.15pt + ink)
    v-arrow((7.61, y), (12.33, y))
    action((9.96, y + 0.57), event, col: col.darken(24%), sz: 13.5pt)
    v-node((15.58, y), node-label(state, desc, width: 5.82cm, sz: 17pt), paper2, w: 6.09, h: 2.19)
    v-arrow((18.83, y), (20.24, y), c: col.darken(15%))
    v-node((23.61, y), node-label(outcome, why, width: 6.01cm, sz: 17pt), col, w: 6.34, h: 2.19)
  }
})
