#import "theme.typ": *
#import "figures.typ": *

// Cover and opening figures adapted from milestone2/slides_presentation/front.typ.
#{
  place(top + left, dx: 1.3cm, ribbon(teal))
  place(top + left, dx: 2.05cm, dy: 0.62cm, kicker[HAICO 2026 / Milestone 4 / Group 4])
  place(top + left, dx: 1.25cm, dy: 3.55cm, display([Waymark], size: 78pt))
  place(top + left, dx: 1.4cm, dy: 7.18cm, block(width: 15.6cm,
    par(leading: 0.45em, display([Travel planning \ in #em(teal)[group chats]], size: 35pt))))
  place(top + left, dx: 16.7cm, dy: 1.65cm,
    scale(x: 94%, y: 94%, origin: top + left, reflow: false, v-cover-art()))
  place(bottom + left, dx: 1.4cm, dy: -1.33cm,
    text(size: 15pt)[Human–AI Interaction & Collaboration \ 16 December 2026])
  place(bottom + right, dx: -1.2cm, dy: -0.5cm, folio())
  box(width: 100%, height: 100%)[]
}

#divider("1", [The problem], [Motivation \ & #em(tomato)[Problem]],
  [Who keeps the itinerary up to date?], tomato, v-section-art(1))

#slide(title: [Travel needs emerge through conversation], kicker-text: [Motivation], accent: teal)[
  #scene({
    put(0cm, 0.05cm, 26.5cm, words([Four friends are planning an Osaka trip in their group chat.], size: 21pt))
    put(0.1cm, 1.5cm, 27cm, v-needs-timeline())
    put(0.3cm, 9.55cm, 26.4cm, align(center,
      text(font: f-display, size: takeaway-size, style: "italic", fill: teal.darken(15%))[Preferences become clearer over time.]))
  })
]

// M1 interview evidence appears in M3 §1.1. The Osaka chat above is illustrative.
#slide(title: [Keeping the itinerary aligned takes work], kicker-text: [Motivation], accent: tomato)[
  #scene({
    put(0cm, 0.05cm, 26.7cm, display([Someone has to #hl(c: tomato)[rebuild the plan].], size: key-statement-size))
    put(0cm, 1.35cm, 27cm, v-manual-work())
    put(6.1cm, 7.15cm, 14.8cm, align(center, stamp(c: tomato, angle: 0deg, size: 11pt)[repeat after new messages]))
    put(0cm, 8.45cm, 27cm, line(length: 26.9cm, stroke: 0.7pt + faint))
    note(0cm, 8.86cm, 26cm, [Milestone 1 / Six informal interviews],
      [One traveler described looking up places from shared Reels one by one.], c: tomato, size: 19pt)
  })
]

#slide(title: [One forgotten detail can derail the plan], kicker-text: [Motivation / Osaka example], accent: tomato)[
  #scene({
    put(0cm, 0.35cm, 27cm, v-forgotten-context())
    put(0cm, 8.3cm, 27cm, line(length: 26.9cm, stroke: 0.7pt + faint))
    note(0cm, 8.77cm, 12.7cm, [A shared map], [A pin saves the museum. Who remembers the daily budget?], c: tomato)
    note(13.95cm, 8.77cm, 12.9cm, [A separate AI chat], [The organizer has to pass along each new request and share the updated plan.], c: tomato)
  })
]
