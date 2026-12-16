// A long-running browser for agent testers: one headless Chromium page per trip member, driven over a tiny HTTP API.
// Started by lab.sh; agents use it through `lab <slot> app ...` (app-cli.mjs). 127.0.0.1 only.
//
//   node browser.mjs --port 4310 --sim http://127.0.0.1:4110 --app http://127.0.0.1:4210 --out runs/slot1
import { createServer } from 'node:http'
import { mkdirSync, appendFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

const here = dirname(fileURLToPath(import.meta.url))
const { chromium } = await import(join(here, '../../milestone3/tools/discord-sim/player/node_modules/playwright/index.mjs'))

const { values: flags } = parseArgs({ options: {
  port: { type: 'string', default: '4300' }, sim: { type: 'string', default: 'http://127.0.0.1:4100' },
  app: { type: 'string', default: 'http://127.0.0.1:4200' }, out: { type: 'string', default: join(here, 'runs', 'default') },
} })
const out = flags.out
mkdirSync(join(out, 'shots'), { recursive: true })
const actionLog = join(out, 'app-actions.log')
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

// Playwright's own Chromium build may be missing; fall back to the system Chrome (still headless, no window).
import { existsSync } from 'node:fs'
const chrome = process.env.LAB_CHROME ?? ['/usr/bin/google-chrome-stable', '/opt/google/chrome/chrome'].find(path => existsSync(path))
const browser = await chromium.launch({ headless: true, ...(chrome ? { executablePath: chrome } : {}) })
const pages = new Map() // member -> { context, page, problems: string[], downloads: string[] }
const shotCount = new Map() // member -> screenshots taken, kept across re-opens so files are never overwritten

const sizes = { phone: { width: 390, height: 844 }, desktop: { width: 1280, height: 800 } }

async function simJson(path) {
  const res = await fetch(flags.sim + path)
  return res.json()
}

async function settle(page) {
  try { await page.waitForLoadState('networkidle', { timeout: 4000 }) } catch {}
  await sleep(500)
}

// `member` names the page. Without `url` it is the Waymark app signed in as that member (`as` gives the member when the page name is
// not one); with `url` it is a plain page at that address (the study's Claude chat and shared notes).
async function open(member, device = 'phone', url, as) {
  if (pages.has(member)) await pages.get(member).context.close()
  const context = await browser.newContext({ viewport: sizes[device] ?? sizes.phone, locale: 'en-US', acceptDownloads: true,
    isMobile: device !== 'desktop', hasTouch: device !== 'desktop' })
  if (!url) {
    const s = await simJson('/session?as=' + encodeURIComponent(as ?? member))
    if (!s.ok) { await context.close(); throw new Error(s.error ?? 'Unknown member ' + member) }
    const stored = JSON.stringify({ accessToken: s.session.accessToken, expiresAt: s.session.expiresAt, origin: s.origin })
    await context.addInitScript(([key, value]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, value) } catch {} }, ['waymark.session', stored])
  }
  const page = await context.newPage()
  const entry = { context, page, problems: [], downloads: [] }
  page.on('pageerror', error => entry.problems.push('PAGE ERROR: ' + error.message.split('\n')[0]))
  page.on('console', message => { if (message.type() === 'error') entry.problems.push('CONSOLE ERROR: ' + message.text().slice(0, 300)) })
  page.on('response', async response => {
    const url = response.url()
    if (!url.includes('/api/') || response.status() < 400) return
    let body = ''
    try { body = (await response.text()).slice(0, 300) } catch {}
    entry.problems.push(`API ${response.request().method()} ${new URL(url).pathname} -> ${response.status()} ${body}`)
  })
  page.on('download', async download => {
    const path = join(out, 'downloads', `${member}-${download.suggestedFilename()}`)
    mkdirSync(dirname(path), { recursive: true })
    await download.saveAs(path)
    entry.downloads.push(path)
  })
  pages.set(member, entry)
  await page.goto(url ?? flags.app)
  await settle(page)
  return entry
}

function entryFor(member) {
  const entry = pages.get(member)
  if (!entry) throw new Error(`No app open for ${member}. Run: app open ${member}`)
  return entry
}

async function look(member, mode = 'tree') {
  const { page, problems, downloads } = entryFor(member)
  await settle(page)
  let body
  if (mode === 'text') body = await page.locator('body').innerText()
  else body = await page.locator('body').ariaSnapshot()
  const max = 14000
  if (body.length > max) body = body.slice(0, max) + `\n… (cut at ${max} characters; use "scroll" or "look ${member} text")`
  const lines = [`URL: ${page.url()}`, body]
  if (problems.length) lines.push('', 'Problems seen since the last look:', ...problems.splice(0).map(item => '  ' + item))
  if (downloads.length) lines.push('', 'Downloaded files:', ...downloads.splice(0).map(item => '  ' + item))
  return lines.join('\n')
}

const roles = ['button', 'link', 'tab', 'checkbox', 'radio', 'switch', 'menuitem', 'option', 'textbox', 'combobox', 'heading', 'img']

// "button: Apply", "Apply", "/regex/" or "text: Day 3". Returns the locator for the n-th visible match.
async function locate(page, target, nth) {
  const roleMatch = target.match(/^(\w+)\s*:\s*(.+)$/)
  const regex = target.match(/^\/(.+)\/$/)
  const candidates = []
  if (roleMatch && roles.includes(roleMatch[1])) candidates.push(page.getByRole(roleMatch[1], { name: roleMatch[2], exact: true }), page.getByRole(roleMatch[1], { name: roleMatch[2] }))
  else if (roleMatch && roleMatch[1] === 'text') candidates.push(page.getByText(roleMatch[2], { exact: true }), page.getByText(roleMatch[2]))
  else if (regex) { const pattern = new RegExp(regex[1], 'i'); candidates.push(page.getByRole('button', { name: pattern }), page.getByText(pattern)) }
  else {
    for (const role of ['button', 'link', 'tab', 'checkbox', 'switch', 'radio', 'menuitem']) candidates.push(page.getByRole(role, { name: target, exact: true }))
    candidates.push(page.getByText(target, { exact: true }), page.getByLabel(target, { exact: true }))
    for (const role of ['button', 'link', 'tab']) candidates.push(page.getByRole(role, { name: target }))
    candidates.push(page.getByText(target))
  }
  for (const locator of candidates) {
    const visible = []
    const count = await locator.count()
    for (let i = 0; i < count && visible.length < 20; i++) if (await locator.nth(i).isVisible()) visible.push(locator.nth(i))
    if (!visible.length) continue
    if (visible.length > 1 && nth === undefined) {
      const labels = await Promise.all(visible.map(async item => (await item.innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 60)))
      throw new Error(`"${target}" matches ${visible.length} visible elements; add --nth N (0-based):\n` + labels.map((label, i) => `  ${i}: ${label}`).join('\n'))
    }
    const index = nth ?? 0
    if (!visible[index]) throw new Error(`"${target}" has only ${visible.length} visible matches.`)
    return visible[index]
  }
  throw new Error(`Nothing visible matches "${target}". Run "look" to see what is on screen (try "button: Name", "text: Words" or "/regex/").`)
}

async function textbox(page, field, nth) {
  const candidates = [page.getByLabel(field, { exact: true }), page.getByPlaceholder(field, { exact: true }), page.getByRole('textbox', { name: field }),
    page.getByPlaceholder(field), page.getByLabel(field)]
  for (const locator of candidates) {
    const count = await locator.count()
    const visible = []
    for (let i = 0; i < count; i++) if (await locator.nth(i).isVisible()) visible.push(locator.nth(i))
    if (visible.length) return visible[nth ?? 0] ?? visible[0]
  }
  throw new Error(`No visible text field labelled or with placeholder "${field}". Run "look" to see the fields.`)
}

const handlers = {
  async open({ as, device, url, member }) { await open(as, device, url, member); return look(as) },
  // Wait up to `seconds` (max 300); with `until` stop as soon as that text is on screen, with `gone` as soon as it is not.
  async wait({ as, seconds, until, gone }) {
    const { page } = entryFor(as)
    const deadline = Date.now() + Math.min(Number(seconds) || 10, 300) * 1000
    let met = !until && !gone ? null : false
    while (Date.now() < deadline) {
      if (until || gone) {
        const text = await page.locator('body').innerText().catch(() => '')
        if ((until && text.includes(until)) || (gone && !text.includes(gone))) { met = true; break }
      }
      await sleep(1000)
    }
    const head = met === null ? '' : met ? 'Condition met.\n' : 'Still waiting: the condition was not met in time.\n'
    return head + await look(as)
  },
  async look({ as, mode }) { return look(as, mode) },
  async click({ as, target, nth }) {
    const { page } = entryFor(as)
    const element = await locate(page, target, nth)
    await element.click({ timeout: 5000 })
    return look(as)
  },
  async type({ as, field, text, enter, nth }) {
    const { page } = entryFor(as)
    const box = await textbox(page, field, nth)
    await box.fill(text)
    if (enter) await box.press('Enter')
    return look(as)
  },
  async key({ as, key }) { const { page } = entryFor(as); await page.keyboard.press(key); return look(as) },
  async scroll({ as, dy }) {
    const { page } = entryFor(as)
    await page.mouse.move(page.viewportSize().width / 2, page.viewportSize().height / 2)
    await page.mouse.wheel(0, Number(dy) || 600)
    return look(as)
  },
  async back({ as }) { const { page } = entryFor(as); await page.goBack().catch(() => {}); return look(as) },
  async reload({ as }) { const { page } = entryFor(as); await page.reload(); return look(as) },
  async shot({ as }) {
    const entry = entryFor(as)
    await settle(entry.page)
    const n = (shotCount.get(as) ?? 0) + 1
    shotCount.set(as, n)
    const path = join(out, 'shots', `${as}-${String(n).padStart(3, '0')}.png`)
    await entry.page.screenshot({ path, fullPage: false })
    return 'Screenshot saved: ' + path + '\n(Read this PNG file to see it.)'
  },
  async close({ as }) { const entry = entryFor(as); await entry.context.close(); pages.delete(as); return 'closed ' + as },
}

const server = createServer(async (req, res) => {
  let body = ''
  for await (const chunk of req) body += chunk
  const send = (status, text) => { res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8' }); res.end(text.endsWith('\n') ? text : text + '\n') }
  try {
    if (req.url === '/health') return send(200, 'ok')
    const { command, ...args } = JSON.parse(body || '{}')
    const handler = handlers[command]
    if (!handler) return send(400, `Unknown command "${command}". Commands: ${Object.keys(handlers).join(', ')}`)
    appendFileSync(actionLog, `${new Date().toISOString()} ${command} ${JSON.stringify(args)}\n`)
    send(200, await handler(args))
  } catch (error) {
    appendFileSync(actionLog, `${new Date().toISOString()}   ERROR ${error.message.split('\n')[0]}\n`)
    send(422, 'ERROR: ' + error.message)
  }
})
server.listen(Number(flags.port), '127.0.0.1', () => console.log(`browser ready on ${flags.port} (app ${flags.app})`))
const stop = async () => { server.close(); await browser.close(); process.exit(0) }
process.on('SIGTERM', stop)
process.on('SIGINT', stop)
