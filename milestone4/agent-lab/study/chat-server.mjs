// The baseline's two web pages for the simulated user study, served on 127.0.0.1:
//   /        a Claude chat (Sonnet 5.5, effort high, web search on, no files or commands), one conversation per server start
//   /notes   the group's shared notes: one text box that saves itself
// Each message is one `claude -p` call; later messages resume the same session, like one chat on claude.ai.
//
//   node chat-server.mjs --port 4410 --out runs/study/p1/half2
import { createServer } from 'node:http'
import { appendFileSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { parseArgs } from 'node:util'

const { values: flags } = parseArgs({ options: {
  port: { type: 'string', default: '4400' }, out: { type: 'string', default: 'chat-out' },
  model: { type: 'string', default: 'claude-sonnet-5-5' }, effort: { type: 'string', default: 'high' },
} })
const out = flags.out
const cwd = join(out, 'chat-cwd') // an empty folder: no CLAUDE.md, no project memory
mkdirSync(cwd, { recursive: true })
const chatLog = join(out, 'claude-chat.jsonl')
const notesFile = join(out, 'notes.md')
const notesLog = join(out, 'notes-history.jsonl')
if (!existsSync(notesFile)) writeFileSync(notesFile, '')

const system = 'You are Claude, an AI assistant made by Anthropic. You are chatting with a user in the Claude app (claude.ai). ' +
  'Reply in the language the user writes in. Use Markdown when it helps.'
const sessionId = randomUUID()
const messages = [] // { role: 'user' | 'assistant' | 'error', text, at }
let thinking = false
let turns = 0

function ask(text) {
  const args = ['-p', '--model', flags.model, '--effort', flags.effort, '--system-prompt', system, '--tools', 'WebSearch,WebFetch', '--allowed-tools', 'WebSearch,WebFetch',
    '--setting-sources', '', '--strict-mcp-config', '--disable-slash-commands', '--output-format', 'json',
    ...(turns === 0 ? ['--session-id', sessionId] : ['--resume', sessionId]), text]
  turns++
  const started = Date.now()
  thinking = true
  const child = spawn('claude', args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] })
  let stdout = ''
  let stderr = ''
  child.stdout.on('data', chunk => { stdout += chunk })
  child.stderr.on('data', chunk => { stderr += chunk })
  const timer = setTimeout(() => child.kill('SIGTERM'), 10 * 60_000)
  child.on('close', code => {
    clearTimeout(timer)
    thinking = false
    let entry
    try {
      const result = JSON.parse(stdout)
      if (result.is_error) throw new Error(result.result || 'error')
      entry = { role: 'assistant', text: String(result.result ?? ''), at: Date.now() }
      appendFileSync(chatLog, JSON.stringify({ ...entry, ms: Date.now() - started, cost: result.total_cost_usd, turns: result.num_turns, session: sessionId }) + '\n')
    } catch (error) {
      entry = { role: 'error', text: 'Claude could not answer. Try again.', at: Date.now() }
      appendFileSync(chatLog, JSON.stringify({ ...entry, code, detail: String(error.message ?? error).slice(0, 500), stderr: stderr.slice(-500) }) + '\n')
    }
    messages.push(entry)
  })
}

const page = (title, body) => `<!DOCTYPE html><html lang="zh-Hant"><head><meta charset="utf-8"><title>${title}</title>
<style>
body{font:15px/1.6 system-ui,sans-serif;margin:0;background:#faf9f5;color:#222}
main{max-width:820px;margin:0 auto;padding:16px 20px 160px}
h1{font-size:17px;margin:8px 0 16px}
.msg{padding:10px 14px;border-radius:10px;margin:10px 0;white-space:pre-wrap;word-wrap:break-word}
.user{background:#ece9df;margin-left:80px}
.assistant{background:#fff;border:1px solid #e5e2d8}
.error{background:#fde8e8}
footer{position:fixed;bottom:0;left:0;right:0;background:#faf9f5;border-top:1px solid #e5e2d8}
footer div{max-width:820px;margin:0 auto;padding:10px 20px;display:flex;gap:8px}
textarea{flex:1;font:inherit;padding:8px;border-radius:8px;border:1px solid #ccc;min-height:60px}
button{font:inherit;padding:8px 16px;border-radius:8px;border:0;background:#c96442;color:#fff;cursor:pointer}
button:disabled{background:#bbb}
#status{color:#666;font-size:13px;margin:6px 0}
</style></head><body>${body}</body></html>`

const chatPage = page('Claude', `<main>
<h1>Claude <small style="font-weight:normal;color:#777">Sonnet 5.5 · 延伸思考</small></h1>
<section id="log" aria-label="Conversation"></section>
<p id="status" role="status"></p>
</main>
<footer><div>
<textarea id="box" aria-label="Message Claude" placeholder="Message Claude"></textarea>
<button id="send">Send</button>
</div></footer>
<script>
const log = document.getElementById('log'), box = document.getElementById('box'), send = document.getElementById('send'), status = document.getElementById('status')
let shown = -1
async function refresh() {
  const state = await (await fetch('/api/state')).json()
  if (state.messages.length !== shown) {
    shown = state.messages.length
    log.innerHTML = ''
    for (const m of state.messages) {
      const div = document.createElement('div')
      div.className = 'msg ' + m.role
      div.setAttribute('aria-label', m.role === 'user' ? 'You' : m.role === 'assistant' ? 'Claude' : 'Error')
      div.textContent = (m.role === 'user' ? 'You: ' : m.role === 'assistant' ? 'Claude: ' : '') + m.text
      log.appendChild(div)
    }
    window.scrollTo(0, document.body.scrollHeight)
  }
  status.textContent = state.thinking ? 'Claude is thinking…' : ''
  send.disabled = state.thinking
}
async function go() {
  const text = box.value.trim()
  if (!text || send.disabled) return
  send.disabled = true
  await fetch('/api/send', { method: 'POST', body: JSON.stringify({ text }) })
  box.value = ''
  refresh()
}
send.onclick = go
box.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); go() } })
refresh(); setInterval(refresh, 1500)
</script>`)

const notesPage = page('共用筆記', `<main>
<h1>共用筆記（大家都看得到）</h1>
<textarea id="notes" aria-label="Shared notes" style="width:100%;min-height:520px;box-sizing:border-box"></textarea>
<p><button id="save">Save</button> <span id="saved" role="status"></span></p>
</main>
<script>
const notes = document.getElementById('notes'), saved = document.getElementById('saved')
fetch('/api/notes').then(r => r.text()).then(t => { notes.value = t })
let timer
async function save() {
  await fetch('/api/notes', { method: 'POST', body: notes.value })
  saved.textContent = 'Saved ' + new Date().toLocaleTimeString()
}
notes.addEventListener('input', () => { saved.textContent = 'Editing…'; clearTimeout(timer); timer = setTimeout(save, 600) })
document.getElementById('save').onclick = save
</script>`)

createServer(async (req, res) => {
  let body = ''
  for await (const chunk of req) body += chunk
  const send = (status, type, text) => { res.writeHead(status, { 'content-type': type + '; charset=utf-8' }); res.end(text) }
  const route = `${req.method} ${req.url.split('?')[0]}`
  try {
    switch (route) {
      case 'GET /': return send(200, 'text/html', chatPage)
      case 'GET /notes': return send(200, 'text/html', notesPage)
      case 'GET /api/state': return send(200, 'application/json', JSON.stringify({ messages, thinking }))
      case 'POST /api/send': {
        const text = String(JSON.parse(body || '{}').text ?? '').trim()
        if (!text) return send(400, 'application/json', '{"error":"empty"}')
        if (thinking) return send(409, 'application/json', '{"error":"Claude is still answering"}')
        const entry = { role: 'user', text, at: Date.now() }
        messages.push(entry)
        appendFileSync(chatLog, JSON.stringify(entry) + '\n')
        ask(text)
        return send(202, 'application/json', '{"ok":true}')
      }
      case 'GET /api/notes': return send(200, 'text/plain', readFileSync(notesFile, 'utf8'))
      case 'POST /api/notes': {
        writeFileSync(notesFile, body)
        appendFileSync(notesLog, JSON.stringify({ at: Date.now(), text: body }) + '\n')
        return send(200, 'application/json', '{"ok":true}')
      }
      case 'GET /health': return send(200, 'text/plain', 'ok')
      default: return send(404, 'text/plain', 'not found')
    }
  } catch (error) {
    send(500, 'text/plain', String(error))
  }
}).listen(Number(flags.port), '127.0.0.1', () => console.log(`chat and notes on http://127.0.0.1:${flags.port} (model ${flags.model}, effort ${flags.effort})`))
