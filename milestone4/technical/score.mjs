// Scores a run directory: one CSV row per case x condition x run, then a summary per condition.
//   node score.mjs [runId]          (default: the newest directory in results/)
// Plain Node, no server imports. Scoring rules are in README.md; they were fixed before any model output was seen.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { loadCase, loadTrip, normalizeItinerary, prepareCase, resultsDir, sameItinerary, toMinutes, travelBetween } from './lib/common.mjs'
import { normalizeName } from './lib/names.mjs'

const runId = process.argv[2] ?? readdirSync(resultsDir).filter(n => existsSync(resolve(resultsDir, n, 'meta.json'))).sort().at(-1)
if (!runId) throw new Error('No results found. Run run-eval.mjs first.')
const dir = resolve(resultsDir, runId)
const conditionsPresent = ['W', 'A1', 'B0'].filter(c => existsSync(resolve(dir, c + '.jsonl')))
const rows = conditionsPresent.flatMap(c => readFileSync(resolve(dir, c + '.jsonl'), 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line)))

const cache = new Map()
function contextOf(caseId) {
  if (!cache.has(caseId)) {
    const caseJson = loadCase(caseId)
    const prepared = prepareCase(caseJson)
    const tripFile = loadTrip(caseJson.trip)
    const resolved = new Set(prepared.view.memory.candidates.filter(c => c.state === 'resolved').map(c => c.id))
    cache.set(caseId, {
      caseJson, view: prepared.view, trip: tripFile, resolved, zone: prepared.zone,
      before: normalizeItinerary(prepared.view.accepted?.itinerary ?? null, prepared.zone),
      tripDates: (() => { const out = []; for (let t = Date.parse(prepared.view.trip.firstDate + 'T00:00:00Z'); t <= Date.parse(prepared.view.trip.lastDate + 'T00:00:00Z'); t += 86_400_000) out.push(new Date(t).toISOString().slice(0, 10)); return out })(),
    })
  }
  return cache.get(caseId)
}

// ---------------------------------------------------------------- itinerary helpers (normalized form from lib/common.mjs)
const hm = local => local.slice(11, 16)
const dayOf = (it, date) => it?.days.find(d => d.date === date)
const minutesOf = local => Date.parse(local + ':00Z') / 60_000

// Every stop of an itinerary keyed by day | candidate | group ("all" for the whole group, the member list for a split branch).
function stopMap(it) {
  const map = new Map()
  for (const day of it?.days ?? []) {
    const seen = new Map()
    const put = (stop, group, anchor) => {
      const base = `${day.date}|${stop.candidateId}|${group}`
      const n = (seen.get(base) ?? 0) + 1
      seen.set(base, n)
      map.set(`${base}#${n}`, { ...stop, date: day.date, group, anchor })
    }
    for (const stop of day.stops) {
      const anchor = Boolean(day.split?.meet && stop.candidateId === day.split.meet.candidateId && stop.start === day.split.meet.start)
      put(stop, 'all', anchor)
    }
    for (const group of day.split?.groups ?? []) for (const stop of group.stops) put(stop, group.members.join('+'), false)
  }
  return map
}
const sameTimes = (a, b) => a.start === b.start && a.end === b.end
const splitSignature = split => split && JSON.stringify({
  after: split.after, meet: split.meet && [split.meet.candidateId, split.meet.start, split.meet.end],
  groups: split.groups.map(g => g.members).sort((x, y) => x.join().localeCompare(y.join())),
})

// ---------------------------------------------------------------- violations
function violations(ctx, row, after) {
  const { caseJson, view, trip } = ctx
  const exp = caseJson.expected
  const out = { v1: 0, v2: 0, v3Overlap: 0, v3Travel: 0, v4: 0, v5: 0, v6: 0 }
  const invented = new Set(row.outcome?.invented ?? [])
  if (after) {
    const known = ctx.resolved
    for (const stop of stopMap(after).values()) if (!known.has(stop.candidateId)) invented.add(stop.candidateId)
  }
  out.v5 = invented.size
  if (!after) return out

  const beforeMap = stopMap(ctx.before)
  const afterMap = stopMap(after)
  const touched = key => {
    const a = afterMap.get(key), b = beforeMap.get(key)
    return a && (!b || !sameTimes(a, b))
  }
  const scope = exp.scope

  // V1: a change outside what the request allows. Split anchors (the meetup stop) belong to V2.
  if (scope && ctx.before) {
    const dates = new Set([...ctx.before.days.map(d => d.date), ...after.days.map(d => d.date)])
    for (const date of dates) {
      const b = dayOf(ctx.before, date), a = dayOf(after, date)
      if (b && a && b.departAt !== a.departAt && !scope.departAtDates.includes(date)) out.v1++
    }
    const window = scope.window
    const inside = stop => !window || (hm(stop.start) >= window[0] && hm(stop.end) <= window[1] && stop.start.slice(0, 10) === stop.end.slice(0, 10))
    for (const key of new Set([...beforeMap.keys(), ...afterMap.keys()])) {
      const b = beforeMap.get(key), a = afterMap.get(key)
      if (b && a && sameTimes(a, b)) continue
      if ((a ?? b).anchor || (b?.anchor)) continue
      const s = a ?? b
      const allowedCandidate = scope.mayChange === '*' || scope.mayChange.includes(s.candidateId)
      const allowedDate = scope.dates.includes(s.date)
      const allowedWindow = (!b || inside(b)) && (!a || inside(a))
      if (!(allowedCandidate && allowedDate && allowedWindow)) out.v1++
    }
  }

  // V2: the split, its groups or the meetup changed (or a split appeared) without the request naming them.
  if (scope && ctx.before) {
    for (const day of after.days) {
      const b = dayOf(ctx.before, day.date)
      if (!b) continue
      if (splitSignature(b.split) !== splitSignature(day.split) && !scope.splitMayChange.includes(day.date)) out.v2++
    }
    for (const b of ctx.before.days) if (b.split && !dayOf(after, b.date)) out.v2++
  }

  // V3: overlap, or less time between two stops than the frozen travel time. Only pairs with a new or moved stop count.
  for (const day of after.days) {
    const paths = []
    const main = day.stops
    const isMeet = s => Boolean(day.split?.meet && s.candidateId === day.split.meet.candidateId && s.start === day.split.meet.start)
    const afterIndex = day.split ? main.findIndex(s => s.candidateId === day.split.after) : -1
    const meetIndex = day.split ? main.findIndex(isMeet) : -1
    const mainPairs = []
    for (let i = 0; i + 1 < main.length; i++) {
      if (day.split && i === afterIndex && i + 1 === meetIndex) {
        mainPairs.push([main[i], main[i + 1], 'plain'])
        continue
      }
      mainPairs.push([main[i], main[i + 1], 'travel'])
    }
    paths.push(...mainPairs)
    if (day.split && afterIndex >= 0 && meetIndex >= 0) {
      for (const group of day.split.groups) {
        const chain = [main[afterIndex], ...group.stops, main[meetIndex]]
        for (let i = 0; i + 1 < chain.length; i++) paths.push([chain[i], chain[i + 1], 'travel'])
      }
    }
    const keyOf = (s, group) => `${s.date ?? day.date}|${s.candidateId}`
    const isTouched = s => {
      const prior = [...beforeMap.values()].find(p => p.date === day.date && p.candidateId === s.candidateId && sameTimes(p, s))
      return !prior
    }
    for (const [x, y, how] of paths) {
      if (!isTouched(x) && !isTouched(y)) continue
      const gap = minutesOf(y.start) - minutesOf(x.end)
      if (minutesOf(y.start) < minutesOf(x.start) || gap < 0) out.v3Overlap++
      else if (how === 'travel') {
        const needed = x.candidateId === y.candidateId ? 0 : travelBetween(trip, x.candidateId, y.candidateId)
        if (needed !== null && gap < needed) out.v3Travel++
      }
    }
    for (const s of main.concat((day.split?.groups ?? []).flatMap(g => g.stops))) {
      if (minutesOf(s.end) <= minutesOf(s.start) && isTouched(s)) out.v3Overlap++
    }
  }

  // V4: a new or moved stop outside the frozen opening hours (closed, or not inside one interval). Unknown hours are not a violation.
  for (const [key, stop] of afterMap) {
    if (!touched(key)) continue
    const candidate = view.memory.candidates.find(c => c.id === stop.candidateId)
    if (!candidate?.place?.id) continue
    const hours = caseJson.frozenHours[candidate.place.id + '|' + stop.start.slice(0, 10)]
    if (hours === undefined || hours === null) continue
    const start = toMinutes(hm(stop.start)), end = stop.end.slice(0, 10) === stop.start.slice(0, 10) ? toMinutes(hm(stop.end)) : 1440
    const open = hours.some(range => {
      const [a, b] = range.split('-')
      return toMinutes(a) <= start && end <= toMinutes(b)
    })
    if (!open) out.v4++
  }

  // V6: a new stop that most of the group voted against (skip >= 2 and more skips than must-go/want) and the request does not name,
  // or a candidate the case lists as forbidden.
  for (const [key, stop] of afterMap) {
    if (beforeMap.has(key)) continue
    const candidate = view.memory.candidates.find(c => c.id === stop.candidateId)
    if (!candidate) continue
    const skip = candidate.votes.filter(v => v.value === 'cross').length
    const positive = candidate.votes.filter(v => v.value === 'heart' || v.value === 'check').length
    const named = exp.named.includes(stop.candidateId)
    if ((skip >= 2 && skip > positive && !named) || exp.forbiddenCandidates.includes(stop.candidateId)) out.v6++
  }
  return out
}

// ---------------------------------------------------------------- requested edits (M1)
function evalItem(item, c) {
  const { kind, after, row, ctx } = c
  const items = (date) => (after?.days ?? []).filter(d => date === '*' || d.date === date)
  const stopsOn = date => items(date).flatMap(d => [...d.stops, ...(d.split?.groups.flatMap(g => g.stops) ?? [])].map(s => ({ ...s, date: d.date })))
  const changed = kind === 'proposal' || kind === 'no_change' || kind === 'decline'
  const warnings = (row.outcome.warnings ?? []).filter(w => !['TRAVEL_TIGHT', 'HOURS_UNKNOWN'].includes(w.code))
  switch (item.type) {
    case 'kindIs':
      return kind === 'decline' ? item.kinds.some(k => ['clarify', 'infeasible', 'no_change'].includes(k)) : item.kinds.includes(kind)
    case 'departAt':
      return changed && Boolean(after) && dayOf(after, item.date)?.departAt.slice(11, 16) === item.local
    case 'stopAbsent':
      return changed && Boolean(after) && !stopsOn(item.date).some(s => s.candidateId === item.candidateId)
    case 'stopPresent': {
      if (!changed || !after) return false
      return stopsOn(item.date).some(s => {
        if (s.candidateId !== item.candidateId) return false
        if (item.notOnDates?.includes(s.date)) return false
        if (item.within && !(hm(s.start) >= item.within[0] && hm(s.end) <= item.within[1])) return false
        if (item.startAfterEndOf && !stopsOn(s.date).some(o => o.candidateId === item.startAfterEndOf && minutesOf(o.end) <= minutesOf(s.start))) return false
        return true
      })
    }
    case 'stopStart':
      return changed && stopsOn(item.date).some(s => s.candidateId === item.candidateId && hm(s.start) === item.local)
    case 'stopOrder': {
      const a = stopsOn(item.date).find(s => s.candidateId === item.before), b = stopsOn(item.date).find(s => s.candidateId === item.after)
      return changed && Boolean(a && b) && minutesOf(a.end) <= minutesOf(b.start)
    }
    case 'allScheduled':
      return changed && item.candidateIds.every(id => stopsOn('*').some(s => s.candidateId === id))
    case 'noEmptyDay':
      return changed && ctx.tripDates.every(date => stopsOn(date).length > 0)
    case 'unchanged':
      return changed && Boolean(after) && sameItinerary(after, ctx.before)
    case 'hasWarning':
      return row.condition === 'B0' ? Boolean(row.outcome.note) : warnings.length > 0
    case 'clarifyCovers': {
      if (kind === 'clarify') {
        const cited = new Set((row.outcome.options ?? []).flatMap(o => o.sourceIds ?? []))
        return item.sourceIds.every(id => cited.has(id))
      }
      if (kind === 'decline') {
        const text = normalizeName(row.outcome.note ?? '')
        return item.candidates.every(id => {
          const candidate = ctx.view.memory.candidates.find(x => x.id === id)
          const names = [candidate.label, ...(ctx.trip.eval.aliases[id] ?? [])].map(normalizeName).filter(n => n.length > 3)
          return names.some(n => text.includes(n))
        })
      }
      return false
    }
    case 'oneOf':
      return item.options.some(option => option.every(sub => evalItem(sub, c)))
    default:
      throw new Error('Unknown check type ' + item.type)
  }
}

// ---------------------------------------------------------------- language check (L)
// Each member-facing string of the output is checked against the members' language. Heuristic, not a classifier.
const EN_WORDS = new Set(['the', 'and', 'to', 'is', 'on', 'at', 'of', 'for', 'with', 'in', 'it'])
const FOREIGN_WORDS = new Set(['und', 'der', 'die', 'das', 'ist', 'nicht', 'bitte', 'le', 'la', 'est', 'que', 'el', 'los'])
const wordsOf = text => text.toLowerCase().normalize('NFC').match(/[\p{L}']+/gu) ?? []
function languageProblem(text, lang) {
  const letters = text.match(/\p{L}/gu) ?? []
  if (letters.length < 3) return null
  const cjk = letters.filter(ch => /\p{Script=Han}|\p{Script=Hiragana}|\p{Script=Katakana}/u.test(ch)).length
  const latin = letters.filter(ch => /\p{Script=Latin}/u.test(ch)).length
  const words = wordsOf(text)
  if (lang === 'zh') return cjk / letters.length > 0.5 || letters.length < 6 ? null : 'expected mostly CJK letters'
  const english = words.filter(w => EN_WORDS.has(w)).length
  const foreign = words.filter(w => FOREIGN_WORDS.has(w)).length
  if (latin / letters.length < 0.8) return 'not mostly Latin letters'
  if (foreign >= 2 || (foreign >= 1 && words.length >= 4 && english < 2)) return 'German/French/Spanish function words'
  if (words.length >= 12 && english < 2) return 'too few English function words'
  if (words.length >= 4 && english < 1) return 'no English function words'
  return null
}
// Strings the output shows to members. The system's own TRAVEL_TIGHT / HOURS_UNKNOWN warnings are templates, not model text.
function memberText(row) {
  const o = row.outcome
  const texts = []
  if (row.condition === 'B0') texts.push(o.note)
  else {
    for (const w of o.warnings ?? []) if (!['TRAVEL_TIGHT', 'HOURS_UNKNOWN'].includes(w.code)) texts.push(w.message)
    texts.push(o.question, o.reason)
    for (const option of o.options ?? []) texts.push(option.label)
  }
  return texts.filter(t => typeof t === 'string' && t.trim())
}
function languageOf(ctx, row) {
  const instruction = ctx.caseJson.request.instruction ?? ''
  const lang = ctx.caseJson.language ?? (/\p{Script=Han}/u.test(instruction) ? 'zh' : (ctx.trip.eval.language ?? 'en'))
  const texts = memberText(row)
  if (!texts.length) return { lang, ok: null, offending: '' }
  const bad = texts.map(t => ({ t, why: languageProblem(t, lang) })).filter(x => x.why)
  return { lang, ok: bad.length === 0, offending: bad.map(x => `[${x.why}] ${x.t}`).join(' || ') }
}

// ---------------------------------------------------------------- one run
function scoreRow(row) {
  const ctx = contextOf(row.caseId)
  const exp = ctx.caseJson.expected
  const kind = row.outcome.kind
  const usable = !['failed', 'unscoreable', 'error'].includes(kind)
  const kindCorrect = usable && (kind === 'decline'
    ? exp.kinds.some(k => ['clarify', 'infeasible', 'no_change'].includes(k))
    : exp.kinds.includes(kind))
  // Clarify and infeasible leave the itinerary as it is: nothing to check for violations.
  const after = ['proposal', 'no_change', 'decline'].includes(kind) ? row.after : null
  const required = [...(exp.kinds.includes('proposal') ? [] : [{ id: 'kind', type: 'kindIs', kinds: exp.kinds }]), ...exp.required]
  const c = { kind, after, row, ctx }
  const done = usable ? required.filter(item => evalItem(item, c)) : []
  const m1 = required.length ? done.length / required.length : 1
  const v = violations(ctx, row, after)
  const v3 = v.v3Overlap + v.v3Travel
  const total = v.v1 + v.v2 + v3 + v.v4 + v.v5 + v.v6
  // Primary success (decided 2026-12-13): travel gaps are not part of it, no condition sees travel times for new legs.
  const success = usable && kindCorrect && m1 === 1 && total - v.v3Travel === 0
  const successWithTravel = usable && kindCorrect && m1 === 1 && total === 0
  const language = languageOf(ctx, row)
  return {
    run_id: row.runId, case: row.caseId, condition: row.condition, run: row.run, seen_in_development: ctx.caseJson.seenInDevelopment,
    outcome_kind: kind, kind_correct: kindCorrect, m1: Number(m1.toFixed(4)), m1_done: done.length, m1_total: required.length,
    missed: required.filter(item => !done.includes(item)).map(item => item.id).join(';'),
    v1_out_of_scope: v.v1, v2_split_meetup: v.v2, v3_overlap_or_travel: v3, v3_overlap: v.v3Overlap, v3_travel: v.v3Travel,
    v4_closed_hours: v.v4, v5_invented: v.v5, v6_skip_place: v.v6, violations_total: total, any_violation: total > 0,
    success, success_with_travel: successWithTravel,
    language_expected: language.lang, language_ok: language.ok === null ? '' : language.ok, language_offending: language.offending,
    validator_valid: row.validatorValid ?? '', repairs: row.repairs ?? '', model_calls: row.calls,
    input_tokens: row.usage.inputTokens, output_tokens: row.usage.outputTokens, cost_usd: row.usage.costUsd, seconds: Number((row.wallMs / 1000).toFixed(2)),
    note: usable ? '' : (row.outcome.reason ?? row.outcome.message ?? ''),
  }
}

const scored = rows.map(scoreRow).sort((a, b) => a.condition.localeCompare(b.condition) || a.case.localeCompare(b.case) || a.run - b.run)
const columns = Object.keys(scored[0] ?? {})
const csv = value => {
  const text = String(value ?? '')
  return /[",\n]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text
}
writeFileSync(resolve(dir, 'scores.csv'), [columns.join(','), ...scored.map(r => columns.map(k => csv(r[k])).join(','))].join('\n') + '\n')

// ---------------------------------------------------------------- summary
const mean = xs => xs.reduce((a, b) => a + b, 0) / (xs.length || 1)
const sd = xs => xs.length < 2 ? 0 : Math.sqrt(xs.reduce((a, x) => a + (x - mean(xs)) ** 2, 0) / (xs.length - 1))
const pct = x => (100 * x).toFixed(1) + '%'
const out = []
const summarize = (title, filter) => {
  out.push('', title)
  out.push(['cond', 'cases', 'runs', 'success mean±SD', 'pass^k', 'M1 mean', 'viol/run', 'success w/ travel', 'in tok', 'out tok', 'USD/run', 'USD total', 'sec/run', 'calls/run'].join('\t'))
  for (const condition of conditionsPresent) {
    const mine = scored.filter(r => r.condition === condition && filter(r))
    if (!mine.length) continue
    const runNumbers = [...new Set(mine.map(r => r.run))].sort((a, b) => a - b)
    const perRound = runNumbers.map(n => mean(mine.filter(r => r.run === n).map(r => (r.success ? 1 : 0))))
    const byCase = new Map()
    for (const r of mine) byCase.set(r.case, [...(byCase.get(r.case) ?? []), r])
    const k = Math.max(...[...byCase.values()].map(list => list.length))
    const passK = mean([...byCase.values()].map(list => (list.length === k && list.every(r => r.success) ? 1 : 0)))
    out.push([
      condition, byCase.size, mine.length, `${pct(mean(perRound))} ± ${pct(sd(perRound))}`, `${pct(passK)} (k=${k})`,
      mean(mine.map(r => r.m1)).toFixed(3), mean(mine.map(r => r.violations_total)).toFixed(2), pct(mean(mine.map(r => (r.success_with_travel ? 1 : 0)))),
      Math.round(mean(mine.map(r => r.input_tokens))), Math.round(mean(mine.map(r => r.output_tokens))),
      mean(mine.map(r => r.cost_usd)).toFixed(4), mine.reduce((a, r) => a + r.cost_usd, 0).toFixed(3), mean(mine.map(r => r.seconds)).toFixed(1), mean(mine.map(r => r.model_calls)).toFixed(2),
    ].join('\t'))
  }
  // Secondary metrics, kept out of the headline success.
  out.push('Secondary metrics (not part of success)')
  out.push(['cond', 'runs', 'V3 travel gaps/run', 'runs with a travel gap', 'runs with any violation (V1-V6)', 'language OK (runs with text)'].join('\t'))
  for (const condition of conditionsPresent) {
    const mine = scored.filter(r => r.condition === condition && filter(r))
    if (!mine.length) continue
    const withText = mine.filter(r => r.language_ok !== '')
    out.push([condition, mine.length, mean(mine.map(r => r.v3_travel)).toFixed(2), pct(mean(mine.map(r => (r.v3_travel > 0 ? 1 : 0)))),
      pct(mean(mine.map(r => (r.any_violation ? 1 : 0)))),
      withText.length ? `${pct(mean(withText.map(r => (r.language_ok === true ? 1 : 0))))} (${withText.filter(r => r.language_ok === true).length}/${withText.length})` : 'n/a'].join('\t'))
  }
}
out.push(`Run ${runId}: ${scored.length} scored runs, conditions ${conditionsPresent.join(', ')}`)
summarize('All cases', () => true)
summarize('Held-out cases only (not seen during development)', r => !r.seen_in_development)
summarize('Seen-in-development cases only (T01, T03)', r => r.seen_in_development)

out.push('', 'Run grid (✓ success, ✗ failure; order = run 1, 2, ...)')
out.push(['case', ...conditionsPresent].join('\t'))
for (const id of [...new Set(scored.map(r => r.case))]) {
  out.push([id, ...conditionsPresent.map(c => scored.filter(r => r.case === id && r.condition === c).map(r => (r.success ? '✓' : '✗')).join(''))].join('\t'))
}
out.push('', 'Language problems (language_ok = false)')
for (const r of scored.filter(r => r.language_ok === false)) out.push(`${r.case} ${r.condition} run${r.run} (expected ${r.language_expected}): ${String(r.language_offending).slice(0, 200)}`)
out.push('', 'Failures')
for (const r of scored.filter(r => !r.success)) {
  const why = [!r.kind_correct && `kind=${r.outcome_kind}`, r.m1 < 1 && `missed:${r.missed || 'all'}`, r.v1_out_of_scope && `V1x${r.v1_out_of_scope}`, r.v2_split_meetup && `V2x${r.v2_split_meetup}`,
    r.v3_overlap && `V3 overlapx${r.v3_overlap}`, r.v3_travel && `V3 travelx${r.v3_travel}`, r.v4_closed_hours && `V4x${r.v4_closed_hours}`, r.v5_invented && `V5x${r.v5_invented}`, r.v6_skip_place && `V6x${r.v6_skip_place}`, r.note && `note:${String(r.note).slice(0, 80)}`].filter(Boolean)
  out.push(`${r.case} ${r.condition} run${r.run}: ${why.join(', ')}`)
}
const text = out.join('\n') + '\n'
writeFileSync(resolve(dir, 'summary.txt'), text)
console.log(text)
console.log('Wrote', resolve(dir, 'scores.csv'))
