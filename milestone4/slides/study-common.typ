// Helpers and data shared by the user-study slides (user-study.typ) and their backup pages (user-study-appendix.typ).
// Session scores come from data/user-study.json, transcribed from milestone4/user-study/results/.
#import "theme.typ": *
#import "tech-common.typ": *

#let U = json("data/user-study.json")
#let R1 = U.sessions.R01
#let R2 = U.sessions.R02
// The main slides average only sessions with people (IDs starting with R); simulated runs appear only in the backup.
#let sessions = U.sessions.pairs().filter(((id, _)) => id.starts-with("R")).map(((_, s)) => s)
#let label-of(id) = if id.starts-with("R") [Participant #str(int(id.slice(1)))] else [Simulated #str(int(id.slice(1)))]
#let scores(tool) = sessions.map(s => s.at(tool, default: none)).filter(s => s != none)
#let questionnaires(tool) = scores(tool).filter(s => "survey" in s)
#let result-scores(score) = score.at("match", default: score.at("satisfaction", default: none))
#let mean(values) = values.sum() / values.len()
#let two-digits(n) = if n < 10 { "0" + str(n) } else { str(n) }
#let rating(value) = {
  let cents = int(calc.round(value * 100))
  str(calc.quo(cents, 100)) + "." + two-digits(calc.rem(cents, 100))
}
#let total-seconds(times) = times.map(t => {
  let (m, s) = t.split(":").map(int)
  60 * m + s
}).sum()
#let duration(seconds) = {
  let rounded = int(calc.round(seconds))
  str(calc.quo(rounded, 60)) + ":" + two-digits(calc.rem(rounded, 60))
}
#let wc = cobalt   // Waymark
#let cc = teal     // Discord + Claude chat
// a quotation from a participant, translated from Mandarin
#let said(who, body) = [#text(font: f-display, style: "italic")[“#body”] #text(size: 0.85em, fill: muted)[— #who]]
#let said-anon(body) = text(font: f-display, style: "italic")[“#body”]
#let lec(body) = text(font: f-mono, size: 9.5pt, weight: "bold", fill: tomato.darken(10%), body)
