// The six outlines below are the Lucide icons used in the Milestone 2 figures.
// Inlined so the report can be built with milestone3 as the Typst root.
/*
ISC License

Copyright (c) 2026 Lucide Icons and Contributors

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
*/
#let icons = (
  messages-square: "<path d='M16 10a2 2 0 0 1-2 2H6.828a2 2 0 0 0-1.414.586l-2.202 2.202A.71.71 0 0 1 2 14.286V4a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z' /><path d='M20 9a2 2 0 0 1 2 2v10.286a.71.71 0 0 1-1.212.502l-2.202-2.202A2 2 0 0 0 17.172 19H10a2 2 0 0 1-2-2v-1' />",
  notebook-pen: "<path d='M13.4 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7.4' /><path d='M2 6h4' /><path d='M2 10h4' /><path d='M2 14h4' /><path d='M2 18h4' /><path d='M21.378 5.626a1 1 0 1 0-3.004-3.004l-5.01 5.012a2 2 0 0 0-.506.854l-.837 2.87a.5.5 0 0 0 .62.62l2.87-.837a2 2 0 0 0 .854-.506z' />",
  bot: "<path d='M12 8V4H8' /><rect width='16' height='12' x='4' y='8' rx='2' /><path d='M2 14h2' /><path d='M20 14h2' /><path d='M15 13v2' /><path d='M9 13v2' />",
  circle-check: "<circle cx='12' cy='12' r='10' /><path d='m16 9-5.5 5.5L8 12' />",
  users-round: "<path d='M18 21a8 8 0 0 0-16 0' /><circle cx='10' cy='8' r='5' /><path d='M22 20c0-3.37-2-6.5-4-8a5 5 0 0 0-.45-8.3' />",
  route: "<circle cx='6' cy='19' r='3' /><path d='M9 19h8.5a3.5 3.5 0 0 0 0-7h-11a3.5 3.5 0 0 1 0-7H15' /><circle cx='18' cy='5' r='3' />",
)

// Milestone 2 inks distinguish member actions, trip services and model calls.
#let member = rgb("#3a62d6")
#let service = rgb("#14988a")
#let model = rgb("#8d4fb0")

#let icon(name, ink) = {
  let svg = "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='" + ink.to-hex() + "' stroke-width='2.1' stroke-linecap='round' stroke-linejoin='round'>" + icons.at(name) + "</svg>"
  image(bytes(svg), format: "svg", width: 14pt, alt: none)
}

#let step(symbol, ink, title, detail) = grid.cell(
  inset: (x: 7pt, y: 6pt),
  stroke: 0.85pt + ink,
  align: left + top,
)[
  #grid(columns: (auto, 1fr), column-gutter: 5pt, align: left + horizon,
    icon(symbol, ink), strong(title))
  #v(3.5pt)
  #detail
]

#let planning-flow() = block(width: 100%, breakable: false)[
  #set text(size: 9.5pt, fill: black)
  #set par(justify: false, leading: 0.4em, spacing: 0pt)
  #set align(center + horizon)
  #grid(
    columns: (1fr, 16pt, 1fr, 16pt, 1fr),
    rows: (auto, 21pt, auto),
    align: center + horizon,
    step("messages-square", member, [Member request],
      [Mia uses Ask AI to revise Day 3 of the shared trip.]),
    [#text(size: 15pt)[→]],
    step("notebook-pen", service, [Planning job],
      [The server reads the accepted plan and trip memory from SQLite.]),
    [#text(size: 15pt)[→]],
    step("bot", model, [Planning model],
      [OpenRouter returns a proposed edit as JSON.]),

    grid.cell(colspan: 4)[],
    [#text(size: 9pt)[↓ reply #h(4pt) ↑ errors (once)]],

    step("route", service, [Shared itinerary],
      [Apply saves v2. Keep original leaves the group on v1.]),
    [#text(size: 15pt)[←]],
    step("users-round", member, [Member review],
      [Alex sees the changes and decides whether to apply them.]),
    [#text(size: 15pt)[←]],
    step("circle-check", service, [Server checks],
      [Check IDs, the time window and the scheduled meetup.]),
  )
]
