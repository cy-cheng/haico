#!/usr/bin/env node
// Turns one simulated participant's logs into RECORD-actions.md: per task, every before/after pair with the commands run in between
// and what the AI answered (the Waymark bot in the channel, the Waymark app, Claude).
//
//   node build-record.mjs p1
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const pid = process.argv[2] ?? 'p1'
const runDir = join(here, '..', 'runs', 'study', pid)
const who = JSON.parse(readFileSync(join(here, 'participants', pid + '.json'), 'utf8'))
const scenario = JSON.parse(readFileSync(join(here, 'scenarios', who.scenario + '.json'), 'utf8'))
const state = JSON.parse(readFileSync(join(runDir, 'state.json'), 'utf8'))
const events = readFileSync(join(runDir, 'events.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line))
const methodName = method => method === 'waymark' ? 'Waymark' : 'Discord＋Claude'
const titles = { 1: '加入地點', 2: '討論摘要', 3: '建立行程', 4: '編輯行程' }
const time = iso => new Date(iso).toLocaleTimeString('zh-TW', { hour12: false, timeZone: 'Asia/Taipei' })
const quote = text => String(text).split('\n').map(line => '> ' + line).join('\n')
const fence = (text, max = 6000) => {
  let body = String(text ?? '').trim()
  if (body.length > max) body = body.slice(0, max) + `\n…（後面省略 ${body.length - max} 字）`
  return '```text\n' + body.replace(/```/g, "'''") + '\n```'
}

// Claude's replies, by time, for each half that used it.
const claude = {}
for (const n of [1, 2]) {
  const file = join(runDir, `half${n}`, 'claude-chat.jsonl')
  if (existsSync(file)) claude[n] = readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line))
}

function command(event) {
  const a = event.args
  switch (event.kind) {
    case 'say': return `say "${a.join(' ')}"`
    case 'press': return `press ${a[0]} "${a.slice(1).join(' ')}"`
    case 'submit': return `submit ${a.join(' ')}`
    case 'settle': return 'settle'
    case 'channel': return 'channel'
    default: {
      const sub = event.kind.replace('web:', '')
      const extra = [a.target && `"${a.target}"`, a.field && `"${a.field}"`, a.text && `"${a.text}"`, a.key, a.dy, a.seconds, a.until && `--until "${a.until}"`,
        a.gone && `--gone "${a.gone}"`, a.enter && '--enter', a.nth !== undefined && `--nth ${a.nth}`, a.mode === 'text' && 'text'].filter(Boolean).join(' ')
      return `web ${sub} ${event.page}${extra ? ' ' + extra : ''}`
    }
  }
}

const out = []
out.push(`# ${pid} 每個動作的紀錄（自動整理）`, '',
  `AI 模擬的受試者，不是真人資料。旅遊設定「${scenario.name}」。原始紀錄：\`runs/study/${pid}/events.jsonl\`。`, '',
  '每個動作：受試者動手前寫的「在想什麼／要做什麼／預期」，中間實際下的指令和 AI 或系統的輸出，最後受試者寫的「得到什麼／落差」。', '')

for (const n of [1, 2]) {
  const h = who.halves[n - 1]
  out.push(`## 第 ${n} 種方式：${methodName(h.method)} 排${scenario.days[h.day].label}`, '')
  const inHalf = events.filter(event => event.half === n)
  for (const t of [1, 2, 3, 4]) {
    const list = inHalf.filter(event => event.task === t || (event.kind === 'task-start' && event.task === t))
    if (!list.length) continue
    const key = `${n}-${t}`
    const times = state.taskTimes[key]
    const rating = state.ratings[key]
    out.push(`### 第 ${t} 步：${titles[t]}`, '')
    if (times?.end) out.push(`- 花了 ${((times.end - times.start) / 60000).toFixed(1)} 分鐘`)
    if (rating) out.push(`- 好不好做 ${rating.easy}／7，結果跟想的一不一樣 ${rating.match}／7`, `- 受試者的理由：${rating.why}`)
    out.push('')
    let step = 0
    let pending = null // the open before, with the commands since
    const flush = after => {
      if (!pending) return
      step++
      out.push(`**動作 ${step}**（${time(pending.before.at)}）`, '',
        `- 在想什麼：${pending.before.think}`, `- 要做什麼：${pending.before.do}`, `- 預期：${pending.before.expect}`)
      if (pending.commands.length) {
        out.push('- 實際下的指令：', ...pending.commands.map(event => `  - \`${command(event).replace(/`/g, "'")}\``))
      }
      const outputs = pending.commands.filter(event => ['say', 'press', 'submit', 'settle'].includes(event.kind) && event.output && !/^Posted message #\d+\.\n\(the bot did nothing visible\)$/.test(event.output.trim()))
      for (const event of outputs) out.push('', `<details><summary>群組裡機器人的反應（${command(event).slice(0, 40).replace(/</g, '&lt;')}）</summary>`, '', fence(event.output), '', '</details>')
      if (claude[n]) {
        const from = Date.parse(pending.before.at)
        const to = after ? Date.parse(after.at) : Infinity
        for (const reply of claude[n].filter(entry => entry.role !== 'user' && entry.at >= from && entry.at <= to)) {
          out.push('', `<details><summary>Claude 的回覆（${time(new Date(reply.at).toISOString())}${reply.ms ? `，${Math.round(reply.ms / 1000)} 秒` : ''}）</summary>`, '', fence(reply.text, 20000), '', '</details>')
        }
      }
      const lastWeb = [...pending.commands].reverse().find(event => event.kind.startsWith('web:') && event.kind !== 'web:shot')
      if (lastWeb && n && who.halves[n - 1].method === 'waymark') {
        out.push('', `<details><summary>最後看到的 App 畫面（${command(lastWeb).slice(0, 40).replace(/</g, '&lt;')}）</summary>`, '', fence(lastWeb.output, 5000), '', '</details>')
      }
      if (after) out.push('', `- 得到什麼：${after.got}`, `- 落差：${after.gap}`)
      else out.push('', '- （沒有寫 after）')
      out.push('')
      pending = null
    }
    for (const event of list) {
      if (event.kind === 'task-start') { out.push('情境：', '', quote(event.text), ''); continue }
      if (event.kind === 'interviewer') { out.push(`（測試者以 ${event.as} 的身分在群組貼：「${event.text}」）`, ''); continue }
      if (event.kind === 'before') { flush(null); pending = { before: event, commands: [] }; continue }
      if (event.kind === 'after') { flush(event); continue }
      if (event.kind === 'task-done') continue
      if (pending) pending.commands.push(event)
    }
    flush(null)
  }
  const survey = state.surveys[n]
  if (survey) {
    out.push('### 短問卷', '', '| 題目 | 分數 |', '|---|---|')
    const qs = events.find(event => event.kind === 'survey' && event.half === n)?.questions ?? []
    survey.answers.forEach((value, i) => out.push(`| ${qs[i] ?? i + 1} | ${value} |`))
    if (survey.comment) out.push('', `整體感想：${survey.comment}`)
    out.push('')
  }
}

writeFileSync(join(runDir, 'RECORD-actions.md'), out.join('\n'))
console.log('wrote ' + join(runDir, 'RECORD-actions.md'))
