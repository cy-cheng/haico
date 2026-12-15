#import "theme.typ": *
#import "figures.typ": *

#divider("2", [Waymark], [Proposed \ #em(teal)[System]],
  [From a Discord conversation to a shared itinerary], teal, v-section-art(2))

#slide(title: [Waymark drafts a plan the group can review], kicker-text: [Proposed system], accent: teal)[
  #scene({
    put(0cm, 0.05cm, 26.7cm, display([The group keeps planning in #hl(c: teal)[the same Discord channel].], size: key-statement-size))
    put(0cm, 1.35cm, 27cm, v-manual-work(ai: true))
    put(6.1cm, 7.15cm, 14.8cm, align(center, stamp(c: teal, angle: 0deg, size: 11pt)[proposal for review]))
    put(0cm, 8.45cm, 27cm, line(length: 26.9cm, stroke: 0.7pt + faint))
    note(0cm, 8.84cm, 12.6cm, [In Discord], [Share places, vote and ask the bot to draft or revise the trip.], c: teal)
    note(13.8cm, 8.84cm, 13cm, [In the app], [Check sources on the map, edit stops or split up and choose a meetup.], c: teal)
  })
]

#slide(title: [Friends choose which messages Waymark can read], kicker-text: [Proposed system / Taipei setup], accent: cobalt)[
  #scene({
    frame(0cm, 0.36cm, "invite", 14.5cm, c: cobalt)
    note(0cm, 7.15cm, 14.5cm, [Discord], [Alex opens the app to set the trip dates and time zone for this channel.], c: cobalt)
    put(15.72cm, 0.38cm, 11cm, display([When should Waymark start collecting?], size: 23pt))
    note(15.72cm, 3.04cm, 11cm, [From now on], [Mia starts collection here. Earlier messages stay outside the trip.], c: teal)
    note(15.72cm, 6.27cm, 11cm, [Include earlier messages], [If the group has already shared ideas, a member can bring that history into the trip.], c: cobalt)
  })
]

#slide(title: [A saved place keeps its original message], kicker-text: [Proposed system / Taipei map], accent: teal)[
  #scene({
    frame(11.52cm, 0.03cm, "place", 15.32cm, c: teal)
    note(0cm, 0.36cm, 10.73cm, [From a Reel to the map], [Mia shares a Reel. Waymark saves Yongkang Beef Noodles with a link back to her post.], c: teal)
    note(0cm, 4.03cm, 10.73cm, [Member reactions], [Two friends want to go. Their votes stay with the restaurant.], c: teal)
    note(0cm, 7.21cm, 10.73cm, [Wrong branch?], [For a chain, choose *Other branches* in Discord. The source and votes stay attached.], c: cobalt)
  })
]

#slide(title: [The evening vote ends in a tie], kicker-text: [Proposed system / Taipei planning], accent: plum)[
  #scene({
    frame(0cm, 0.2cm, "poll", 14.7cm, c: plum)
    put(15.95cm, 0.18cm, 10.7cm, label([Where should we go?], color: plum.darken(18%)))
    let vote(y, col, name) = {
      put(15.95cm, y, 10.9cm, display(name, size: 21pt))
      put(15.99cm, y + 1.22cm, 10.8cm, grid(columns: (1.15cm, 1.55cm, 1fr), align: horizon,
        ..range(2).map(i => box(width: 0.96cm, height: 0.96cm, fill: tint(col, p: 59%), radius: 50%, stroke: 1pt + ink,
          align(center + horizon, v-icon("user-round", size: 0.63cm)))),
        text(size: 18pt, fill: col.darken(23%))[2 votes]))
    }
    vote(1.55cm, cobalt, [Xiangshan night view])
    vote(5.07cm, tomato, [Shilin Night Market])
    footline([The summary leaves the evening open. The draft gives each option its own night.], color: plum, y: 9.21cm, size: 18pt)
  })
]

#slide(title: [Mia asks to spread the stops across three days], kicker-text: [Proposed system / Revision], accent: tomato)[
  #scene({
    put(0cm, 0.04cm, 12.98cm, label([Chloe / First draft], color: muted))
    put(0cm, 0.74cm, 12.82cm, text(font: f-display, size: 17pt, style: "italic")[“Hmm day 3 looks kinda empty, and day 1 is packed”])
    put(0cm, 2.89cm, 12.9cm, label([Revised proposal], color: tomato.darken(20%)))
    let stop(y, index, name, when) = {
      put(0cm, y, 2.05cm, text(font: f-mono, size: 12pt, weight: "medium", fill: muted)[DAY #index])
      put(2.22cm, y - 0.11cm, 10.6cm, display(name, size: 18.5pt))
      put(2.22cm, y + 0.79cm, 10.6cm, text(size: 17pt, fill: tomato.darken(24%), when))
    }
    stop(3.74cm, 1, [Shilin Night Market], [18:00–21:00])
    stop(5.91cm, 2, [Xiangshan Trail], [17:30–19:30])
    stop(8.08cm, 3, [Huashan 1914 Creative Park], [14:30–17:00])
    frame(13.88cm, 0.03cm, "proposal", 12.87cm, c: tomato)
  })
]

#slide(title: [Ben applies the plan. Each traveler confirms it.], kicker-text: [Proposed system / Review], accent: cobalt)[
  #scene({
    put(0cm, 0.1cm, 12.8cm, display([Who has confirmed v1?], size: 21pt))
    put(14.18cm, 0.1cm, 12.8cm, display([What happens when we finish?], size: 21pt))
    frame(0cm, 1.4cm, "confirmed", 12.56cm, c: cobalt)
    frame(14.18cm, 1.4cm, "saved", 12.56cm, c: teal)
    put(12.95cm, 3.23cm, 0.98cm, text(size: 23pt, fill: teal.darken(18%))[→])
    note(0cm, 7.08cm, 12.5cm, [Confirm], [Every new version starts at zero. Here, all four friends have confirmed.], c: cobalt)
    note(14.18cm, 7.08cm, 12.6cm, [Save & finish], [Mia pauses collection. Everyone can still open the itinerary or download a calendar file.], c: teal)
  })
]
