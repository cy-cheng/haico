#import "theme.typ": *
#import "figures.typ": *

#divider("3", [Inside Waymark / Taipei Fall Trip], [AI Harnessing \ #em(teal)[Methods]],
  [How can a morning edit leave the afternoon intact?], teal, methods-art())

#slide(title: [Who can change the shared itinerary?], kicker-text: [AI harnessing / System architecture], accent: teal)[
  #scene({ put(0cm, 0.08cm, 27cm, architecture-figure()) })
]

#method-slide(1, [Prompt design and retrieval / L06, L08], [What does the planner see?])[
  #scene({
    put(0cm, 0cm, 27cm, words([Claude Haiku 5.5 routes Discord mentions, identifies places and summarizes the chat.], size: 19.5pt))
    put(0cm, 1.12cm, 27cm, context-figure())
    put(0cm, 8.32cm, 26.9cm, line(length: 26.9cm, stroke: 0.7pt + faint))
    note(0cm, 8.79cm, 12.92cm, [Context selection], [The server selects confirmed preferences, filters out excluded places and clips long messages.], c: teal, size: 17.5pt)
    note(13.93cm, 8.79cm, 12.91cm, [Prompt structure], [Planning rules go in the system prompt. The model sees chat excerpts as quoted data.], c: plum, size: 17.5pt)
  })
]

#method-slide(2, [Structured output with JSON Schema / L06], [Two edits change the morning of Day 3])[
  #scene({
    put(0cm, 0.02cm, 26.7cm, v-dc-msg(26.7cm, 1.67cm, "Mia",
      [On Day 3, leave at 11:00 and skip Chiang Kai-shek Memorial Hall.], c: plum, size: 17pt))
    put(0cm, 2.17cm, 27cm, split-figure())
    put(0cm, 8.09cm, 26.8cm, line(length: 26.8cm, stroke: 0.7pt + faint))
    put(0cm, 8.58cm, 26.9cm, words([Claude Sonnet 5.5 can draft, edit, ask a question or explain a conflict.], size: 20pt))
    put(0cm, 9.87cm, 26.9cm, text(font: f-mono, size: 15pt, fill: plum.darken(20%))[Edit (patch) #h(0.6cm) retime_day(Day 3, 11:00) #h(0.6cm) remove_stop(sMemorial)])
  })
]

#method-slide(3, [Checks and repair / L08, L09], [What if the AI moves the meetup to 17:00?])[
  #scene({
    put(0cm, 0cm, 27cm, words([The server checks the proposed itinerary against the group’s #hl(c: teal)[16:00 commitment].], size: 20pt))
    put(0cm, 1.52cm, 27cm, repair-figure())
    put(0cm, 8.55cm, 26.9cm, line(length: 26.9cm, stroke: 0.7pt + faint))
    note(0cm, 8.92cm, 12.84cm, [Blocking error], [Moving the meetup violates the edit scope. The model gets one chance to fix it.], c: tomato, size: 17pt)
    note(13.88cm, 8.92cm, 12.97cm, [Travel warning], [Google Routes can flag a tight connection. Members decide whether to accept it.], c: teal, size: 17pt)
  })
]

#method-slide(4, [Human approval and checkpoints / L10], [Can an old proposal overwrite a new decision?])[
  #scene({
    put(0cm, 0cm, 27cm, words([Before applying a proposal, Waymark checks the plan version and memory revision.], size: 19.5pt))
    put(0cm, 1.34cm, 27cm, checkpoint-figure())
    footline([Switching to another branch of a restaurant closes the proposal, even if the plan is still v1.], color: cobalt, size: 17.5pt)
  })
]
