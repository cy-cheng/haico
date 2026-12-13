#!/usr/bin/env node
// CLI for browser.mjs. Usage: lab <slot> app help
const port = process.env.BROWSER_PORT ?? '4300'
const help = `Waymark app (web, phone-sized) — one browser page per member.

  open <member> [--desktop]            open the Waymark app signed in as that member (phone size by default)
  look <member> [text]                 what is on screen: accessibility tree (default) or plain text
  click <member> <target> [--nth N]    click: "Apply", "button: Apply", "tab: Map", "text: Day 3", or /regex/
  type <member> <field> <text> [--enter]   fill a text field found by its label or placeholder
  key <member> <Key>                   press a key, e.g. Enter, Escape, Tab
  scroll <member> [dy]                 scroll the page (default 600 px; negative = up)
  back <member> | reload <member>      browser back / reload
  shot <member>                        save a screenshot PNG (then Read the file to see it)
  close <member>

Every command prints the screen afterwards, plus any errors the page or the API reported since the last look.`

const [command, as, ...rest] = process.argv.slice(2)
if (!command || command === 'help') { console.log(help); process.exit(0) }
const flag = name => { const i = rest.indexOf(name); if (i === -1) return undefined; const [, value] = rest.splice(i, 2); return value }
const bool = name => { const i = rest.indexOf(name); if (i === -1) return false; rest.splice(i, 1); return true }

const args = { command, as }
if (command === 'open') args.device = bool('--desktop') ? 'desktop' : 'phone'
if (command === 'look') args.mode = rest[0] === 'text' ? 'text' : 'tree'
if (command === 'click') { const nth = flag('--nth'); args.target = rest.join(' '); if (nth !== undefined) args.nth = Number(nth) }
if (command === 'type') { args.enter = bool('--enter'); const nth = flag('--nth'); if (nth !== undefined) args.nth = Number(nth); args.field = rest[0]; args.text = rest.slice(1).join(' ') }
if (command === 'key') args.key = rest[0]
if (command === 'scroll') args.dy = rest[0]
if (!as) { console.error('Name the member, e.g. alex.'); process.exit(2) }

let response
try {
  response = await fetch(`http://127.0.0.1:${port}/`, { method: 'POST', body: JSON.stringify(args), signal: AbortSignal.timeout(120_000) })
} catch (error) {
  console.error(`Cannot reach the app browser on port ${port} (${error.cause?.code ?? error.message}). Is the lab up?`)
  process.exit(2)
}
process.stdout.write(await response.text())
process.exit(response.ok ? 0 : 1)
