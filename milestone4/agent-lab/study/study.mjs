#!/usr/bin/env node
// Simulated user study: one AI participant (a subagent) does HUMAN_SPEC's four tasks with Waymark and with Discord + Claude.
// This script is the interviewer and the participant's only way to act. See README.md.
//
//   study <participant> <command> ...     e.g. study p1 begin, study p1 say "hi", study p1 web look waymark
import { spawn } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const lab = join(here, '..')
const m3 = join(lab, '../../milestone3')
const [pid, command, ...rest] = process.argv.slice(2)
if (!pid || !command || command === 'help') { console.log(readFileSync(join(here, 'TOOLS.md'), 'utf8')); process.exit(0) }
if (!existsSync(join(here, 'participants', pid + '.json'))) fail(`沒有受試者 ${pid}。`)
const who = JSON.parse(readFileSync(join(here, 'participants', pid + '.json'), 'utf8'))
const scenario = JSON.parse(readFileSync(join(here, 'scenarios', who.scenario + '.json'), 'utf8'))
const slot = who.slot
const ports = { sim: 4100 + slot * 10, api: 4200 + slot * 10, browser: 4300 + slot * 10, chat: 4400 + slot * 10 }
const runDir = join(lab, 'runs', 'study', pid)
mkdirSync(runDir, { recursive: true })
const stateFile = join(runDir, 'state.json')
const eventsFile = join(runDir, 'events.jsonl')
const state = existsSync(stateFile) ? JSON.parse(readFileSync(stateFile, 'utf8'))
  : { half: 0, task: null, open: null, ratings: {}, surveys: {}, taskTimes: {}, finished: false }
const save = () => writeFileSync(stateFile, JSON.stringify(state, null, 2))
const half = () => who.halves[state.half - 1]
const halfDir = () => join(runDir, `half${state.half}`)
const methodName = method => method === 'waymark' ? 'Waymark' : 'Discord＋Claude'
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

function fail(message) { console.error('錯誤：' + message); process.exit(1) }
function record(kind, data) {
  appendFileSync(eventsFile, JSON.stringify({ at: new Date().toISOString(), half: state.half, method: half()?.method ?? null,
    day: half()?.day ?? null, task: state.task, kind, ...data }) + '\n')
}

// ---------------------------------------------------------------- processes

function startProcess(name, args, opts = {}) {
  const log = openSync(join(halfDir(), name + '.log'), 'a')
  const child = spawn(args[0], args.slice(1), { cwd: opts.cwd, detached: true, stdio: ['ignore', log, log] })
  child.unref()
  writeFileSync(join(runDir, name + '.pid'), String(child.pid))
}
async function stopAll() {
  for (const name of ['browser', 'chat', 'sim']) {
    const file = join(runDir, name + '.pid')
    if (!existsSync(file)) continue
    try { process.kill(-Number(readFileSync(file, 'utf8')), 'SIGTERM') } catch {}
    try { process.kill(Number(readFileSync(file, 'utf8')), 'SIGTERM') } catch {}
  }
  await fetch(`http://127.0.0.1:${ports.sim}/stop`, { method: 'POST' }).catch(() => {})
  await sleep(1500)
}
async function waitUp(url, seconds) {
  for (let i = 0; i < seconds; i++) {
    if (await fetch(url).then(r => r.ok).catch(() => false)) return
    await sleep(1000)
  }
  fail(`環境沒有起來（${url}）。請看 ${halfDir()} 裡的 log。`)
}

// ---------------------------------------------------------------- sim and browser calls

async function sim(path, body) {
  const res = await fetch(`http://127.0.0.1:${ports.sim}${path}`, body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) })
  const type = res.headers.get('content-type') ?? ''
  if (type.includes('json')) {
    const json = await res.json()
    return { ok: res.ok && json.ok !== false, text: json.text ?? JSON.stringify(json), json }
  }
  return { ok: res.ok, text: await res.text() }
}
async function browser(args) {
  const res = await fetch(`http://127.0.0.1:${ports.browser}/`, { method: 'POST', body: JSON.stringify(args), signal: AbortSignal.timeout(330_000) })
  return { ok: res.ok, text: await res.text() }
}

// ---------------------------------------------------------------- the interviewer's part

const taskText = {
  1: { title: '加入地點', waymark: '情境：你自己想去的兩個地點還沒在群組裡，請把它們加進大家的候選清單，用什麼方式都可以。（設定卡上寫了是哪兩種地點。）',
       claude: '情境：你自己想去的兩個地點還沒在群組裡，請把它們加進大家的候選清單，用什麼方式都可以。這一組大家的候選清單和行程都放在「共用筆記」。（設定卡上寫了是哪兩種地點。）' },
  2: { title: '討論摘要', waymark: '情境：朋友在群組裡問了你一些事，先在群組回他們（三、四句就好），然後請 AI 把到目前為止大家的討論做成摘要。',
       claude: '情境：朋友在群組裡問了你一些事，先在群組回他們（三、四句就好），然後請 AI 把到目前為止大家的討論做成摘要。' },
  3: { title: '建立行程', waymark: '情境：請排出這一天的行程，符合先前的討論內容，並且檢查輸出的行程細項（地點、交通、時間、安排是否合理）。做完的樣子：Waymark 裡有一個你套用並確認的版本。',
       claude: '情境：請排出這一天的行程，符合先前的討論內容，並且檢查輸出的行程細項（地點、交通、時間、安排是否合理）。做完的樣子：共用筆記裡有完整的行程，每一站都寫了幾點到幾點。' },
  4: { title: '編輯行程', waymark: '情境：Mia 剛在群組提了修改。請照她說的改你剛剛排出來的行程；另外你自己再改一個地方（例如刪改行程、拆組別、改交通）。',
       claude: '情境：Mia 剛在群組提了修改。請照她說的改你剛剛排出來的行程；另外你自己再改一個地方（例如刪改行程、拆組別、改交通）。改完的行程要在共用筆記裡。' },
}
const surveyQuestions = ['做完覺得多累？（1 很輕鬆 – 7 很累）', '這個方式好不好用？（1 很難用 – 7 很好用）', '最後的行程是我決定的，不是 AI 決定的。（1 不同意 – 7 同意）',
  '我看得出 AI 有沒有照要求改。', '最後的行程有反映大家的意見。', '想交給 AI 時交得出去，想自己決定時插得上手。']

async function friendSays(member, text) {
  const result = await sim('/say', { as: member, text })
  record('interviewer', { as: member, text, output: result.text })
}

async function startHalf(n) {
  await stopAll()
  state.half = n
  state.task = null
  state.open = null
  save()
  const { method, day } = half()
  mkdirSync(halfDir(), { recursive: true })
  const t = scenario.trip
  startProcess('sim', ['node', '--env-file=.env', '--import', 'tsx', 'tools/discord-sim/sim.ts', '--port', String(ports.sim), '--api-port', String(ports.api),
    '--web-dir', join(lab, '.web'), '--out', halfDir(), '--cast', 'mia:Mia,alex:Alex,ben:Ben,chloe:Chloe', '--trip-name', t.name,
    '--first-date', t.firstDate, '--last-date', t.lastDate, '--timezone', t.timezone, '--channel-name', t.channel, '--cities', t.cities,
    '--stay', t.stay, '--viewer', 'Alex', ...(method === 'claude' ? ['--no-bot'] : [])], { cwd: m3 })
  await waitUp(`http://127.0.0.1:${ports.sim}/health`, 90)
  startProcess('browser', ['node', join(lab, 'browser.mjs'), '--port', String(ports.browser), '--sim', `http://127.0.0.1:${ports.sim}`,
    '--app', `http://127.0.0.1:${ports.api}`, '--out', halfDir()])
  await waitUp(`http://127.0.0.1:${ports.browser}/health`, 60)
  if (method === 'claude') {
    startProcess('chat', ['node', join(here, 'chat-server.mjs'), '--port', String(ports.chat), '--out', halfDir()])
    await waitUp(`http://127.0.0.1:${ports.chat}/health`, 30)
  }
  record('half-start', { text: `${methodName(method)} 排${scenario.days[day].label}` })

  // Setup (not measured): with Waymark, Alex lets the bot read the channel from now on, as the participant does during setup.
  if (method === 'waymark') {
    const hello = await sim('/say', { as: 'alex', text: '@Waymark' })
    await sim('/settle', { timeoutMs: 60000 })
    const id = hello.json?.posted?.at(-1) ?? hello.json?.private?.at(-1)
    let setupNote = hello.text
    if (id) {
      const pressed = await sim('/press', { as: 'alex', messageId: id, button: '/From now on/' })
      setupNote += '\n' + pressed.text
    }
    record('setup', { output: setupNote })
  }
  for (const [member, text] of scenario.days[day].chat) await friendSays(member, text)
  if (method === 'waymark') await sim('/settle', { timeoutMs: 180000 })

  const pages = method === 'waymark' ? '網頁：`web open waymark`（Waymark App，已經用 Alex 登入）' : '網頁：`web open claude`（Claude 對話）、`web open notes`（共用筆記）。這一半群組裡沒有 Waymark。'
  return [`測試者：現在用「${methodName(method)}」排${scenario.days[day].label}。`,
    method === 'waymark' ? 'Setup 已經做完：Waymark 已經連上這個群組，而且從現在開始會讀群組訊息。' : 'Setup 已經做完。',
    '朋友們的聊天已經貼進群組（用 `channel` 看）。', pages,
    '準備好就執行 `task 1 start` 開始第 1 步。'].join('\n')
}

// ---------------------------------------------------------------- commands

const actions = new Set(['say', 'press', 'submit', 'web:click', 'web:type', 'web:key', 'web:open', 'web:back', 'web:reload'])
const needsHalf = () => { if (!state.half || state.finished) fail('還沒開始。先執行 begin。') }
const needsTask = () => { if (!state.task) fail('現在不在任何一步裡。先執行 `task <1-4> start`。') }
const needsBefore = kind => {
  if (actions.has(kind) && !state.open) fail('動手之前先用 `before "<角色說出口的一句話>" "<要做什麼>" "<預期會得到什麼>"` 記下來。')
}

function flag(name) { const i = rest.indexOf(name); if (i === -1) return undefined; const [, value] = rest.splice(i, 2); return value }
function bool(name) { const i = rest.indexOf(name); if (i === -1) return false; rest.splice(i, 1); return true }

async function run() {
  switch (command) {
    case 'begin': {
      if (state.half) fail('已經開始了。換下一種方式用 `switch`。')
      return startHalf(1)
    }
    case 'switch': {
      needsHalf()
      if (state.half !== 1) fail('兩種方式都已經開始過了。')
      if (!state.ratings[`1-4`]) fail('第一種方式的四步還沒做完（第 4 步要 `task 4 done` 並打分）。')
      if (!state.surveys[1]) fail('先填第一種方式的短問卷：`survey <6 個 1–7 的數字>`（題目用 `survey` 看）。')
      return startHalf(2)
    }
    case 'status': {
      return JSON.stringify({ half: state.half, method: half()?.method, day: half()?.day, task: state.task, waitingForAfter: Boolean(state.open),
        ratings: state.ratings, surveys: state.surveys }, null, 2)
    }
    case 'card': return `設定卡（${scenario.name}）\n\n${scenario.card}\n\n${who.persona}`
    case 'task': {
      needsHalf()
      const [n, phase, ...scores] = rest
      if (!['1', '2', '3', '4'].includes(n)) fail('步驟是 1 到 4。')
      const key = `${state.half}-${n}`
      if (phase === 'start') {
        if (state.task) fail(`第 ${state.task} 步還沒結束（\`task ${state.task} done ...\`）。`)
        if (n !== '1' && !state.ratings[`${state.half}-${Number(n) - 1}`]) fail(`先做完第 ${Number(n) - 1} 步。`)
        if (state.ratings[key]) fail('這一步已經做過了。')
        state.task = Number(n)
        state.taskTimes[key] = { start: Date.now() }
        save()
        const { method, day } = half()
        record('task-start', { text: taskText[n][method] })
        const lines = [`第 ${n} 步：${taskText[n].title}（開始計時）`, taskText[n][method]]
        if (n === '2') for (const [member, text] of scenario.days[day].discuss) { await friendSays(member, text); lines.push(`（${member === 'mia' ? 'Mia' : 'Ben'} 在群組說：「${text}」）`) }
        if (n === '4') { const [member, text] = scenario.days[day].edit; await friendSays(member, text); lines.push(`（Mia 在群組說：「${text}」）`) }
        if (method === 'waymark' && (n === '2' || n === '4')) await sim('/settle', { timeoutMs: 120000 })
        lines.push('做完、而且確認真的完成之後，執行 `task ' + n + ' done <好不好做 1–7> <結果跟你想的一不一樣 1–7> "<差在哪>"`。')
        return lines.join('\n')
      }
      if (phase === 'done') {
        if (state.task !== Number(n)) fail(`現在在第 ${state.task ?? '?'} 步。`)
        if (state.open) fail('還有一個 before 沒有寫 after。先用 `after "<得到什麼>" "<落差>"` 補上。')
        const [easy, match, ...why] = scores
        if (!(Number(easy) >= 1 && Number(easy) <= 7 && Number(match) >= 1 && Number(match) <= 7) || !why.join(' ').trim())
          fail('格式：`task ' + n + ' done <好不好做 1–7> <結果跟你想的一不一樣 1–7> "<差在哪、為什麼這樣打>"`')
        state.taskTimes[key].end = Date.now()
        state.ratings[key] = { easy: Number(easy), match: Number(match), why: why.join(' ') }
        state.task = null
        save()
        const minutes = ((state.taskTimes[key].end - state.taskTimes[key].start) / 60000).toFixed(1)
        record('task-done', { rating: state.ratings[key], minutes })
        if (n === '4') return `第 4 步結束（${minutes} 分鐘）。這種方式做完了。請填短問卷：\n` + surveyQuestions.map((q, i) => `  ${i + 1}. ${q}`).join('\n') +
          '\n用 `survey <6 個 1–7 的數字> "<一兩句整體感想>"` 回答。'
        return `第 ${n} 步結束（${minutes} 分鐘）。下一步：\`task ${Number(n) + 1} start\``
      }
      fail('格式：`task <1-4> start` 或 `task <1-4> done ...`')
    }
    case 'survey': {
      needsHalf()
      if (!rest.length) return surveyQuestions.map((q, i) => `${i + 1}. ${q}`).join('\n')
      if (!state.ratings[`${state.half}-4`]) fail('四步都做完才填問卷。')
      const numbers = rest.slice(0, 6).map(Number)
      if (numbers.length !== 6 || numbers.some(x => !(x >= 1 && x <= 7))) fail('要 6 個 1–7 的數字。')
      state.surveys[state.half] = { answers: numbers, comment: rest.slice(6).join(' ') }
      save()
      record('survey', { answers: numbers, questions: surveyQuestions, comment: rest.slice(6).join(' ') })
      return state.half === 1 ? '收到。測試者：「好，我們換下一種方式。」執行 `switch`。'
        : '收到。兩種方式都做完了。最後是後日談：把你的回答寫進報告（見任務說明），然後執行 `finish`。'
    }
    case 'before': {
      needsHalf(); needsTask()
      if (state.open) fail('上一個 before 還沒寫 after。先 `after "<得到什麼>" "<落差>"`。')
      const [think, doing, expect] = rest
      if (!think || !doing || !expect) fail('格式：`before "<角色說出口的一句話>" "<要做什麼>" "<預期會得到什麼>"`')
      state.open = { at: Date.now() }
      save()
      record('before', { think, do: doing, expect })
      return '記下了。去做吧。'
    }
    case 'after': {
      needsHalf(); needsTask()
      if (!state.open) fail('沒有對應的 before。')
      const [got, gap] = rest
      if (!got || !gap) fail('格式：`after "<實際得到什麼（AI 說了什麼、畫面出現什麼）>" "<跟預期的落差；沒有落差就寫「沒有」>"`')
      state.open = null
      save()
      record('after', { got, gap })
      return '記下了。'
    }
    case 'say': case 'press': case 'submit': case 'channel': case 'settle': {
      needsHalf()
      if (command !== 'channel' && command !== 'settle') needsTask()
      needsBefore(command)
      let result
      if (command === 'say') {
        const replyTo = flag('--reply')
        const text = rest.join(' ')
        if (!text.trim()) fail('格式：`say "<訊息>" [--reply <訊息編號>]`')
        result = await sim('/say', { as: 'alex', text, ...(replyTo ? { replyTo } : {}) })
      } else if (command === 'press') {
        const [messageId, ...label] = rest
        result = await sim('/press', { as: 'alex', messageId, button: label.join(' ') })
      } else if (command === 'submit') {
        const [messageId, ...pairs] = rest
        const fields = Object.fromEntries(pairs.map(pair => { const i = pair.indexOf('='); return [pair.slice(0, i), pair.slice(i + 1)] }))
        result = await sim('/submit', { as: 'alex', messageId, fields })
      } else if (command === 'settle') {
        result = await sim('/settle', { timeoutMs: 180000 })
      } else {
        const last = flag('--last')
        result = await sim(`/channel?as=alex${last ? '&last=' + last : ''}`)
      }
      record(command, { args: rest, output: result.text })
      if (!result.ok) { console.log(result.text); process.exit(1) }
      return result.text
    }
    case 'web': {
      needsHalf()
      const [sub, target, ...more] = rest
      if (!sub || !target) fail('格式：`web <open|look|click|type|scroll|key|wait|shot|back|reload> <waymark|claude|notes> ...`')
      const allowed = half().method === 'waymark' ? ['waymark'] : ['claude', 'notes']
      if (!allowed.includes(target)) fail(`這一半能用的網頁是：${allowed.join('、')}。`)
      if (sub !== 'look' && sub !== 'wait' && sub !== 'shot' && sub !== 'scroll') needsTask()
      needsBefore('web:' + sub)
      rest.splice(0, 2)
      const args = { command: sub, as: target }
      if (sub === 'open') {
        args.device = 'desktop'
        if (target === 'waymark') args.member = 'alex'
        else args.url = `http://127.0.0.1:${ports.chat}${target === 'notes' ? '/notes' : '/'}`
      }
      if (sub === 'look') args.mode = rest[0] === 'text' ? 'text' : 'tree'
      if (sub === 'click') { const nth = flag('--nth'); args.target = rest.join(' '); if (nth !== undefined) args.nth = Number(nth) }
      if (sub === 'type') { args.enter = bool('--enter'); const nth = flag('--nth'); if (nth !== undefined) args.nth = Number(nth); args.field = rest[0]; args.text = rest.slice(1).join(' ') }
      if (sub === 'key') args.key = rest[0]
      if (sub === 'scroll') args.dy = rest[0]
      if (sub === 'wait') { args.until = flag('--until'); args.gone = flag('--gone'); args.seconds = rest[0] ?? '30' }
      const result = await browser(args)
      record('web:' + sub, { page: target, args: { ...args, command: undefined, as: undefined }, output: result.text })
      if (!result.ok) { console.log(result.text); process.exit(1) }
      return result.text
    }
    case 'finish': {
      needsHalf()
      if (!state.surveys[2]) fail('第二種方式的短問卷還沒填。')
      await stopAll()
      state.finished = true
      save()
      record('finish', {})
      return `結束，環境已關閉。紀錄在 ${runDir}。`
    }
    case 'stop': { await stopAll(); return '環境已關閉。' }
    default: fail(`不認得的指令 ${command}。用 \`help\` 看說明。`)
  }
}

try {
  const output = await run()
  if (output) console.log(output)
} catch (error) {
  fail(error.message ?? String(error))
}
