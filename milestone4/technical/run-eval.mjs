// Runs case x condition x run against the real OpenRouter model and writes one JSON line per run.
//   cd milestone4/technical
//   node --import tsx run-eval.mjs --cases T01,T02 --conditions W,A1,B0 --runs 3 --run-id <id>
// Conditions: W (the Waymark planner exactly as handlers.ts execute() uses it), A1 (W without validation and repair: one model call),
// B0 (same model and information as plain text, short prompt, minimal schema, no validator).
// The API key comes from milestone3/.env (or the environment). It is never printed or written; recorded requests are the JSON bodies only.
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { execSync } from 'node:child_process'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { createOpenRouterModel } from '../../milestone3/apps/server/src/model/openrouter.ts'
import { ProviderError, transientRetry } from '../../milestone3/apps/server/src/model/provider.ts'
import { generateValidated } from '../../milestone3/apps/server/src/model/repair.ts'
import { buildItinerary } from '../../milestone3/apps/server/src/planner/build.ts'
import { collectFacts } from '../../milestone3/apps/server/src/planner/facts.ts'
import { instruction, renderInput } from '../../milestone3/apps/server/src/planner/prompt.ts'
import { outputSchema, readOutput } from '../../milestone3/apps/server/src/planner/schema.ts'
import { tripDates } from '../../milestone3/apps/server/src/planner/time.ts'
import { estimateTravel } from '../../milestone3/apps/server/src/planner/travel.ts'
import { createPlanValidator } from '../../milestone3/apps/server/src/planner/validate.ts'
import { manualPreview, relinkLegs } from '../../milestone3/apps/server/src/review/manual.ts'
import { b0Instruction, b0Schema, renderB0Input } from './b0-prompt.mjs'
import { caseIds, hoursLookup, loadCase, normalizeItinerary, prepareCase, resultsDir, sameItinerary, technicalDir, travelBetween } from './lib/common.mjs'
import { normalizeB0 } from './normalize-b0.mjs'

const { values: args } = parseArgs({
  options: {
    cases: { type: 'string' }, conditions: { type: 'string', default: 'W,A1,B0' }, runs: { type: 'string', default: '3' },
    'run-id': { type: 'string' }, concurrency: { type: 'string', default: '3' }, 'max-cost': { type: 'string', default: '5' },
    'print-only': { type: 'boolean', default: false }, resume: { type: 'boolean', default: false },
  },
})
const conditions = args.conditions.split(',').map(s => s.trim()).filter(Boolean)
for (const c of conditions) if (!['W', 'A1', 'B0'].includes(c)) throw new Error('Unknown condition ' + c)
const selected = args.cases ? args.cases.split(',').map(s => s.trim().toUpperCase().replace(/^T(\d)$/, 'T0$1')) : caseIds()
const runs = Number(args.runs)
const concurrency = Math.max(1, Number(args.concurrency))
const maxCost = Number(args['max-cost'])
const runId = args['run-id'] ?? new Date().toISOString().replace(/[-:]/g, '').slice(0, 13)
const outDir = resolve(resultsDir, runId)

if (!args['print-only']) {
  const envPath = resolve(technicalDir, '../../milestone3/.env')
  if (!process.env.OPENROUTER_API_KEY && existsSync(envPath)) process.loadEnvFile(envPath)
  if (!process.env.OPENROUTER_API_KEY?.trim() || !process.env.WAYMARK_MODEL_PLANNING?.trim()) {
    throw new Error('OPENROUTER_API_KEY and WAYMARK_MODEL_PLANNING must be set (milestone3/.env or the environment).')
  }
}
const planningModel = process.env.WAYMARK_MODEL_PLANNING?.trim() ?? '(print-only)'

// ---- model with a recorder: every HTTP attempt is kept (request body, status, response body, duration). Headers are never kept.
function makeModel(recorder) {
  const key = process.env.OPENROUTER_API_KEY?.trim()
  const recordingFetch = async (url, init) => {
    const call = { index: recorder.calls.length, request: JSON.parse(String(init.body)) }
    recorder.calls.push(call)
    const headers = new Headers(init.headers)
    headers.set('authorization', 'Bearer ' + key)
    const t0 = performance.now()
    try {
      const response = await fetch(url, { ...init, headers })
      call.status = response.status
      const text = await response.clone().text()
      call.durationMs = Math.round(performance.now() - t0)
      try { call.response = JSON.parse(text) } catch { call.responseText = text.slice(0, 4000) }
      return response
    } catch (error) {
      call.durationMs = Math.round(performance.now() - t0)
      call.error = error?.name ?? 'Error'
      throw error
    }
  }
  // Same construction as planner/wiring.ts: planning model for draft/revise, 6000 output tokens, transient retry.
  return createOpenRouterModel({
    fetch: recordingFetch, models: { extraction: planningModel, planning: planningModel }, maxTokens: 6000, retry: transientRetry,
  })
}

function usageOf(calls) {
  const total = { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0, costUsd: 0, costMissingCalls: 0 }
  for (const call of calls) {
    const usage = call.response?.usage
    if (!usage) continue
    total.inputTokens += usage.prompt_tokens ?? 0
    total.outputTokens += usage.completion_tokens ?? 0
    total.cachedInputTokens += usage.prompt_tokens_details?.cached_tokens ?? 0
    if (typeof usage.cost === 'number') total.costUsd += usage.cost
    else total.costMissingCalls++
  }
  total.costUsd = Number(total.costUsd.toFixed(6))
  return total
}

// ---- what execute() prepares before it calls the model, from a prepared case
function pipelineInputs(ctx) {
  const { view, evalInfo, requestSourceId, caseJson } = ctx
  const request = structuredClone(caseJson.request)
  const start = view.accepted?.itinerary ?? null
  const context = request.context
  const dates = context ? [context.date] : tripDates(view.trip.firstDate, view.trip.lastDate)
  const hoursFor = hoursLookup(caseJson.frozenHours, view.trip.timezone)
  const lookup = async (placeId, date) => ({ placeId, openingIntervals: hoursFor(placeId, date) })
  const candidateOf = new Map(view.memory.candidates.filter(c => c.place?.id).map(c => [c.place.id, c.id]))
  const routes = {
    async options(from, to) {
      const minutes = travelBetween({ eval: evalInfo }, candidateOf.get(from), candidateOf.get(to))
      return minutes === null ? [] : [{ id: 'frozen', minutes, fare: null, transfers: null, steps: [] }]
    },
  }
  return { request, start, dates, hoursFor, lookup, routes, requestSourceId, requestInput: {
    trip: view.trip, members: view.members, memory: view.memory, accepted: view.accepted, request, requestSourceId, editing: null, answers: [],
  } }
}

// ---- outcome helpers
function afterOutcome(ctx, preview, base, extra) {
  const after = normalizeItinerary(preview, ctx.zone)
  const before = normalizeItinerary(base, ctx.zone)
  return { after, outcome: { kind: sameItinerary(after, before) ? 'no_change' : 'proposal', ...extra } }
}

function inventedInPatch(output, ctx, base) {
  const candidates = new Map(ctx.view.memory.candidates.map(c => [c.id, c]))
  const stopIds = new Set((base?.days ?? []).flatMap(day => [...day.stops, ...(day.split?.branches.flatMap(b => b.stops) ?? [])]).map(s => s.id))
  const invented = []
  for (const change of output.changes) {
    if ('candidateId' in change && candidates.get(change.candidateId)?.state !== 'resolved') invented.push(change.candidateId)
    if ('stopId' in change && !stopIds.has(change.stopId)) invented.push('stop:' + change.stopId)
    if (change.kind === 'reorder') for (const id of change.stopIds) if (!stopIds.has(id)) invented.push('stop:' + id)
  }
  return [...new Set(invented)]
}

// ---- W and A1
async function runWaymark(ctx, model, single) {
  const p = pipelineInputs(ctx)
  const { view } = ctx
  const facts = await collectFacts(view, p.dates, p.lookup)
  const validator = createPlanValidator({
    view, base: p.start, request: p.request, facts, sourceIds: new Set(view.memory.sources.map(s => s.id)), allowClarify: true,
  })
  const generateInput = { task: p.request.kind, instruction, jsonSchema: outputSchema, text: renderInput(p.requestInput, p.start, view, facts, p.dates) }
  const extra = {}
  let result
  if (!single) {
    try {
      const done = await generateValidated({ model, validate: validator, input: generateInput })
      result = done.value
      extra.repairs = done.repairs
      extra.retries = done.retries
    } catch (error) {
      if (!(error instanceof ProviderError)) throw error
      const issues = validator.lastIssues()
      if (error.reason === 'invalid_response' && issues.length > 0 && issues.every(issue => issue.conflict)) {
        return { after: null, outcome: { kind: 'infeasible', via: 'unfixable-conflicts', reason: 'That cannot be scheduled: ' + issues.map(i => i.message).join(' ') }, validatorIssues: issues.map(i => i.message), ...extra }
      }
      return { after: null, outcome: { kind: 'failed', reason: error.reason, httpStatus: error.httpStatus ?? null }, validatorIssues: issues.map(i => i.message), ...extra }
    }
  } else {
    let raw
    try {
      raw = await model.generate(generateInput)
    } catch (error) {
      if (!(error instanceof ProviderError)) throw error
      return { after: null, outcome: { kind: 'failed', reason: error.reason, httpStatus: error.httpStatus ?? null } }
    }
    const verdict = validator(raw)
    extra.validatorValid = verdict.ok
    extra.validatorIssues = verdict.ok ? [] : validator.lastIssues().map(i => i.message)
    if (verdict.ok) result = verdict.value
    else return scoreInvalid(ctx, raw, p, extra)
  }
  return finishWaymark(ctx, result, p, extra)
}

async function finishWaymark(ctx, result, p, extra) {
  if (result.kind === 'infeasible') return { after: null, outcome: { kind: 'infeasible', reason: result.reason }, ...extra }
  if (result.kind === 'clarify') return { after: null, outcome: { kind: 'clarify', question: result.question, options: result.options }, ...extra }
  const travelWarnings = await estimateTravel(ctx.view, p.start, result.preview, p.routes)
  const warnings = [...result.warnings, ...travelWarnings]
  const done = afterOutcome(ctx, result.preview, p.start, { warnings, sourceIds: result.sourceIds })
  return { ...done, ...extra }
}

// A1 only: the output failed validation and nothing repairs it. Score it as it is when it can be turned into an itinerary.
function scoreInvalid(ctx, raw, p, extra) {
  const read = readOutput(raw)
  if (!read.ok) return { after: null, outcome: { kind: 'unscoreable', reason: 'unparseable: ' + read.errors.join(' | ') }, ...extra }
  const output = read.value
  if (output.kind === 'clarify') return { after: null, outcome: { kind: 'clarify', question: output.question, options: output.options }, ...extra }
  if (output.kind === 'infeasible') return { after: null, outcome: { kind: 'infeasible', reason: output.reason }, ...extra }
  const { view } = ctx
  if (output.kind === 'patch') {
    if (!p.start) return { after: null, outcome: { kind: 'unscoreable', reason: 'patch without an itinerary' }, ...extra }
    const invented = inventedInPatch(output, ctx, p.start)
    if (invented.length) return { after: null, outcome: { kind: 'unscoreable', reason: 'unknown ids in the patch', invented }, ...extra }
    try {
      const preview = output.changes.length ? manualPreview(view, p.start, output.changes, { skipValidation: true }).preview : structuredClone(p.start)
      for (const day of preview.days) {
        const earlier = p.start.days.find(item => item.date === day.date)
        if (earlier && JSON.stringify(earlier) !== JSON.stringify(day)) relinkLegs(day)
      }
      const done = afterOutcome(ctx, preview, p.start, { warnings: output.warnings, sourceIds: output.sourceIds })
      return { ...done, ...extra }
    } catch (error) {
      return { after: null, outcome: { kind: 'unscoreable', reason: 'patch could not be applied: ' + String(error?.message ?? error).slice(0, 300) }, ...extra }
    }
  }
  const built = buildItinerary(view.trip, p.start, output.days)
  const done = afterOutcome(ctx, built.itinerary, p.start, { warnings: output.warnings, sourceIds: output.sourceIds, buildErrors: built.errors })
  return { ...done, ...extra }
}

// ---- B0
async function runB0(ctx, model) {
  const p = pipelineInputs(ctx)
  const { view } = ctx
  const text = renderB0Input({ view, request: p.request, asker: ctx.caseJson.asker, requestSourceId: p.requestSourceId, hoursFor: p.hoursFor, dates: p.dates, itinerary: p.start })
  let raw
  try {
    raw = await model.generate({ task: p.request.kind, instruction: b0Instruction, jsonSchema: b0Schema, text })
  } catch (error) {
    if (!(error instanceof ProviderError)) throw error
    return { after: null, outcome: { kind: 'failed', reason: error.reason, httpStatus: error.httpStatus ?? null } }
  }
  const normalized = normalizeB0(raw, { view, aliases: ctx.evalInfo.aliases, base: p.start })
  const extra = { unmatched: normalized.unmatched, normalizeErrors: normalized.errors }
  if (!normalized.itinerary) return { after: null, outcome: { kind: 'unscoreable', reason: 'B0 answer could not be normalized: ' + normalized.errors.join(' | '), note: normalized.note }, ...extra }
  const after = normalizeItinerary(normalized.itinerary, ctx.zone)
  const before = normalizeItinerary(p.start, ctx.zone)
  const changed = !sameItinerary(after, before)
  return { after, outcome: { kind: changed ? 'proposal' : normalized.note ? 'decline' : 'no_change', note: normalized.note }, ...extra }
}

function contextFor(caseJson) {
  return { caseJson, ...prepareCase(caseJson) }
}

async function runOne(caseJson, condition, run) {
  const ctx = contextFor(caseJson)
  const recorder = { calls: [] }
  const model = makeModel(recorder)
  const startedAt = new Date().toISOString()
  const t0 = performance.now()
  let body
  try {
    body = condition === 'B0' ? await runB0(ctx, model) : await runWaymark(ctx, model, condition === 'A1')
  } catch (error) {
    body = { after: null, outcome: { kind: 'error', message: String(error?.message ?? error).slice(0, 500) } }
  }
  const wallMs = Math.round(performance.now() - t0)
  return {
    runId, caseId: caseJson.id, condition, run, model: planningModel, startedAt, wallMs, calls: recorder.calls.length,
    usage: usageOf(recorder.calls), ...body,
    requests: recorder.calls.map(c => c.request),
    responses: recorder.calls.map(c => ({ index: c.index, status: c.status ?? null, durationMs: c.durationMs ?? null, error: c.error ?? null, body: c.response ?? null, bodyText: c.responseText ?? null })),
  }
}

// ---- main
mkdirSync(outDir, { recursive: true })
let commit = null
try { commit = execSync('git rev-parse --short HEAD', { cwd: technicalDir, encoding: 'utf8' }).trim() } catch { /* not a checkout */ }

if (args['print-only']) {
  mkdirSync(resolve(outDir, 'prints'), { recursive: true })
  for (const id of selected) {
    const caseJson = loadCase(id)
    const ctx = contextFor(caseJson)
    const p = pipelineInputs(ctx)
    const facts = await collectFacts(ctx.view, p.dates, p.lookup)
    const w = renderInput(p.requestInput, p.start, ctx.view, facts, p.dates)
    const b0 = renderB0Input({ view: ctx.view, request: p.request, asker: caseJson.asker, requestSourceId: p.requestSourceId, hoursFor: p.hoursFor, dates: p.dates, itinerary: p.start })
    writeFileSync(resolve(outDir, 'prints', `${id}-W.txt`), instruction + '\n\n=====\n\n' + w + '\n')
    writeFileSync(resolve(outDir, 'prints', `${id}-B0.txt`), b0Instruction + '\n\n=====\n\n' + b0 + '\n')
  }
  console.log('Rendered prompts (no model call) to', resolve(outDir, 'prints'))
  process.exit(0)
}

writeFileSync(resolve(outDir, 'meta.json'), JSON.stringify({
  runId, startedAt: new Date().toISOString(), model: planningModel, cases: selected, conditions, runs, commit, node: process.version, maxTokens: 6000,
}, null, 1) + '\n')

const done = new Set()
if (args.resume) {
  for (const condition of conditions) {
    const file = resolve(outDir, condition + '.jsonl')
    if (!existsSync(file)) continue
    for (const line of readFileSync(file, 'utf8').split('\n').filter(Boolean)) {
      const row = JSON.parse(line)
      if (row.outcome?.kind !== 'error') done.add(`${row.caseId}|${row.condition}|${row.run}`)
    }
  }
}
const queue = []
for (let run = 1; run <= runs; run++) for (const id of selected) for (const condition of conditions) {
  if (!done.has(`${id}|${condition}|${run}`)) queue.push({ id, condition, run })
}
let spent = 0
let finished = 0
async function worker() {
  for (;;) {
    if (spent > maxCost) return
    const job = queue.shift()
    if (!job) return
    const row = await runOne(loadCase(job.id), job.condition, job.run)
    spent += row.usage.costUsd
    finished++
    appendFileSync(resolve(outDir, job.condition + '.jsonl'), JSON.stringify(row) + '\n')
    console.log(`[${finished}/${finished + queue.length}] ${job.id} ${job.condition} run${job.run}: ${row.outcome.kind}`
      + ` calls=${row.calls} in=${row.usage.inputTokens} out=${row.usage.outputTokens} $${row.usage.costUsd.toFixed(4)} ${(row.wallMs / 1000).toFixed(1)}s`)
  }
}
await Promise.all(Array.from({ length: concurrency }, worker))
if (queue.length) console.log(`Stopped with ${queue.length} runs left: spend cap of $${maxCost} reached (spent $${spent.toFixed(4)}). Use --resume to continue.`)
console.log(`Done. Results in ${outDir}`)
