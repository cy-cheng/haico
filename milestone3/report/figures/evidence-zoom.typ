// Crop coordinates are in pixels of the unchanged 1494 × 842 film captures.
// Each detail PNG is an unresampled crop of the full capture at these coordinates.
#let details = (
  request: (
    file: "discord-proposal-full.png", detail: "discord-request-detail.png",
    label: [Mia’s request],
    full-alt: "The pending proposal lists three days of changes, cites Mia’s request and gives members Apply and Keep original buttons.",
    detail-alt: "The visible part of Mia’s request asks for Shilin on the first evening, Elephant Mountain on the second, and a start after 10:30 each day. The card truncates the remainder.",
    x: 382, y: 566, w: 497, h: 71, detail-width: 120mm,
  ),
  confirmation: (
    file: "discord-confirmation-full.png", detail: "discord-confirmation-detail.png",
    label: [Confirmed],
    full-alt: "Discord shows itinerary v1, the members’ confirmations, and buttons for confirming, saving and opening the app.",
    detail-alt: "Mia, Alex, Ben and Chloe each have a check mark. The count is four out of four.",
    x: 383, y: 573, w: 209, h: 42, detail-width: 66mm,
  ),
  tie: (
    file: "discord-tied-poll-full.png", detail: "discord-poll-detail.png",
    label: [Poll results],
    full-alt: "Discord’s trip summary leaves the evening undecided. The two evening activities appear below it as voting buttons.",
    detail-alt: "Xiangshan Trail night view has two votes and Shilin Night Market snacks has two votes.",
    x: 369, y: 613, w: 279, h: 77, detail-width: 81mm,
  ),
)

#let evidence-zoom(kind, width: 80%) = layout(region => {
  let item = details.at(kind)
  let outline = 0.9pt + rgb("#efa12a")
  let w = region.width * width
  let px = w / 1494
  let full = box(width: w, height: px * 842, [
    #place(top + left, image(item.file, width: w, alt: item.full-alt))
    #place(top + left, dx: px * item.x, dy: px * item.y,
      rect(width: px * item.w, height: px * item.h, stroke: outline))
  ])
  let dw = calc.min(item.detail-width, region.width * 77%)
  let enlarged = image(item.detail, width: dw, alt: item.detail-alt)
  align(center, stack(dir: ttb, spacing: 3.5pt, full,
    align(center, grid(columns: (auto, auto), gutter: 6pt, align: horizon,
      text(size: 9.5pt, item.label), box(stroke: outline, inset: 0pt, enlarged)))))
})
