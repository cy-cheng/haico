// Saves a simulated participant's Waymark result as static web pages: the real Waymark web app, reopened read-only on the run's
// database (milestone3/tools/discord-sim/view.ts), each screen copied with its styles, fonts and pictures inlined and its scripts
// removed. The map is a WebGL canvas, so it is replaced by a picture of itself.
//
//   node snapshot.mjs p1 ../../user-study/results/S01/waymark-app
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const m3 = resolve(here, '../../../milestone3')
const { chromium } = await import(join(m3, 'tools/discord-sim/player/node_modules/playwright/index.mjs'))
const [pid, destArg] = process.argv.slice(2)
const dest = resolve(destArg)
rmSync(join(dest, 'assets'), { recursive: true, force: true })
mkdirSync(dest, { recursive: true })
const who = JSON.parse(readFileSync(join(here, 'participants', pid + '.json'), 'utf8'))
const half = who.halves.findIndex(h => h.method === 'waymark') + 1
const runDir = join(here, '..', 'runs', 'study', pid, `half${half}`)
const port = 4290 + Number(who.slot)

// ---------------------------------------------------------------- the read-only server
const viewer = spawn('node', ['--env-file=.env', '--import', 'tsx', 'tools/discord-sim/view.ts', '--run', runDir, '--api-port', String(port),
  '--web-dir', join(here, '..', '.web')], { cwd: m3, stdio: ['ignore', 'pipe', 'pipe'], detached: true })
const info = await new Promise((ok, fail) => {
  let buffer = ''
  let errors = ''
  viewer.stdout.on('data', chunk => {
    buffer += chunk
    const line = buffer.split('\n').find(item => item.startsWith('{'))
    if (line) ok(JSON.parse(line))
  })
  viewer.stderr.on('data', chunk => { errors += chunk })
  viewer.on('exit', code => fail(new Error(`viewer exited ${code}: ${errors.slice(-800)}`)))
  setTimeout(() => fail(new Error('viewer did not start: ' + errors.slice(-800))), 60_000)
})
const stopViewer = () => { try { process.kill(-viewer.pid, 'SIGTERM') } catch {} }

const browser = await chromium.launch({ headless: true, executablePath: '/usr/bin/google-chrome-stable' })
try {
  const session = info.sessions.alex
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'en-US' })
  await context.addInitScript(([key, value]) => { if (!localStorage.getItem(key)) localStorage.setItem(key, value) },
    ['waymark.session', JSON.stringify({ accessToken: session.accessToken, expiresAt: session.expiresAt, origin: info.origin })])
  const page = await context.newPage()
  await page.goto(info.origin)
  await page.waitForTimeout(3000)
  const dataUris = new Map()
  const dataUri = async url => {
    if (dataUris.has(url)) return dataUris.get(url)
    let value = null
    try {
      const response = await context.request.get(url, { timeout: 20_000 })
      if (response.ok()) value = `data:${response.headers()['content-type'] ?? 'application/octet-stream'};base64,${(await response.body()).toString('base64')}`
    } catch {}
    dataUris.set(url, value)
    return value
  }
  const tab = async name => { await page.getByRole('tab', { name }).click(); await page.waitForTimeout(2500) }
  const saved = []

  async function save(file, title) {
    await page.waitForTimeout(1500)
    // The map: a picture of it, laid over the canvas.
    const map = page.getByRole('region', { name: 'Map' })
    const mapShot = (await map.count()) && await map.first().isVisible() ? (await map.first().screenshot()).toString('base64') : null
    // Every picture and font the page uses, fetched here (no CORS) and handed back as data URIs.
    const urls = await page.evaluate(() => {
      const found = new Set()
      for (const img of document.images) if (img.currentSrc && !img.currentSrc.startsWith('data:')) found.add(img.currentSrc)
      for (const el of document.querySelectorAll('[style*="url("]')) for (const m of el.getAttribute('style').matchAll(/url\(["']?([^"')]+)["']?\)/g)) found.add(new URL(m[1], location.href).href)
      for (const sheet of document.styleSheets) {
        let rules = []
        try { rules = [...sheet.cssRules] } catch {}
        for (const rule of rules) for (const m of rule.cssText.matchAll(/url\(["']?([^"')]+)["']?\)/g)) if (!m[1].startsWith('data:')) found.add(new URL(m[1], sheet.href ?? location.href).href)
      }
      return [...found]
    })
    const map2 = {}
    for (const url of urls) { const value = await dataUri(url); if (value) map2[url] = value }
    const html = await page.evaluate(({ map2, mapShot, title }) => {
      const abs = url => { try { return new URL(url, location.href).href } catch { return url } }
      const swap = text => text.replace(/url\(["']?([^"')]+)["']?\)/g, (all, url) => map2[abs(url)] ? `url("${map2[abs(url)]}")` : all)
      const css = []
      for (const sheet of document.styleSheets) {
        let rules = []
        try { rules = [...sheet.cssRules] } catch {}
        for (const rule of rules) css.push(swap(rule.cssText))
      }
      const doc = document.documentElement.cloneNode(true)
      for (const el of doc.querySelectorAll('script, style, link[rel="stylesheet"], link[rel="preload"], link[rel="modulepreload"]')) el.remove()
      // Live values the clone would lose.
      const liveInputs = [...document.querySelectorAll('input, textarea')]
      ;[...doc.querySelectorAll('input, textarea')].forEach((el, i) => { const v = liveInputs[i]?.value ?? ''; if (el.tagName === 'TEXTAREA') el.textContent = v; else el.setAttribute('value', v) })
      for (const img of doc.querySelectorAll('img')) { const src = map2[abs(img.getAttribute('src') ?? '')]; if (src) img.setAttribute('src', src); img.removeAttribute('srcset') }
      for (const el of doc.querySelectorAll('[style*="url("]')) el.setAttribute('style', swap(el.getAttribute('style')))
      // The map canvas (MapLibre labels it role=region "Map") becomes a picture of itself, same place and size.
      for (const canvas of doc.querySelectorAll('canvas')) {
        if (mapShot && canvas.getAttribute('aria-label') === 'Map') {
          const img = document.createElement('img')
          img.src = 'data:image/png;base64,' + mapShot
          img.alt = 'Map'
          img.setAttribute('style', (canvas.getAttribute('style') ?? '') + ';display:block')
          canvas.replaceWith(img)
        } else canvas.remove()
      }
      const head = doc.querySelector('head')
      const style = document.createElement('style')
      style.textContent = css.join('\n') + '\n#wm-static-note{position:fixed;right:12px;bottom:12px;z-index:5000;background:#1d3b2f;color:#fff;font:13px system-ui;padding:6px 10px;border-radius:8px;opacity:.85}'
      head.appendChild(style)
      const titleEl = doc.querySelector('title') ?? head.appendChild(document.createElement('title'))
      titleEl.textContent = title
      const note = document.createElement('div')
      note.id = 'wm-static-note'
      note.textContent = '靜態畫面 · AI 模擬受試者 · ' + title
      doc.querySelector('body').appendChild(note)
      return '<!DOCTYPE html>\n' + doc.outerHTML
    }, { map2, mapShot, title })
    // Links between the saved screens: the side tabs and the day arrows.
    const nav = `<script>
const go = { 'AI Chat': 'ai-chat.html', 'Map': 'map.html', 'Trip': 'trip-day1.html', 'Manage': 'manage.html' }
document.querySelectorAll('[role="tab"]').forEach(el => { const name = el.textContent.trim(); if (go[name]) { el.style.cursor = 'pointer'; el.addEventListener('click', () => { location.href = go[name] }) } })
const day = (location.pathname.match(/trip-day(\\d+)\\.html$/) || [])[1]
const link = (label, href) => document.querySelectorAll('[aria-label="' + label + '"]').forEach(el => { el.style.cursor = 'pointer'; el.addEventListener('click', () => { location.href = href }) })
if (day) { link('Next day', 'trip-day' + (Number(day) + 1) + '.html'); link('Previous day', 'trip-day' + (Number(day) - 1) + '.html'); link('Version history', 'versions.html') }
link('Trip memory', 'memory.html')
</script>`
    writeFileSync(join(dest, file), html.replace('</body>', nav + '</body>'))
    saved.push([file, title])
    console.log('saved', file)
  }

  await tab('AI Chat')
  await save('ai-chat.html', 'AI Chat')
  await tab('Trip')
  const dayCount = 2 // every scenario is a two-day trip
  for (let d = 1; d <= dayCount; d++) {
    if (d > 1) { await page.getByRole('button', { name: 'Next day' }).click(); await page.waitForTimeout(2500) }
    await save(`trip-day${d}.html`, `Trip · Day ${d}`)
  }
  await page.getByRole('button', { name: 'Version history' }).first().click()
  await save('versions.html', 'Version history')
  await page.keyboard.press('Escape')
  await tab('Map')
  await save('map.html', 'Map · Saved places')
  await tab('Manage')
  await save('manage.html', 'Manage')
  await page.getByRole('button', { name: 'Trip memory' }).first().click()
  await save('memory.html', 'Trip memory')
  writeFileSync(join(dest, 'index.html'), `<!DOCTYPE html><html lang="zh-Hant"><head><meta charset="utf-8"><title>Waymark 成果（${pid}）</title>
</head><body>
<p>AI 模擬受試者的 Waymark 成果（靜態畫面）：</p><ul>${saved.map(([f, t]) => `<li><a href="${f}">${t}</a></li>`).join('')}</ul></body></html>\n`)
} finally {
  await browser.close()
  stopViewer()
}

// Fonts and pictures used by several pages: one file each in assets/, instead of a copy inside every page.
mkdirSync(join(dest, 'assets'), { recursive: true })
const ext = { 'font/woff2': 'woff2', 'font/woff': 'woff', 'font/ttf': 'ttf', 'application/font-woff': 'woff', 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/svg+xml': 'svg' }
for (const file of readdirSync(dest).filter(name => name.endsWith('.html'))) {
  const html = readFileSync(join(dest, file), 'utf8').replace(/data:([\w/+.-]+);base64,([A-Za-z0-9+/=]{20000,})/g, (all, mime, data) => {
    const name = createHash('sha1').update(data).digest('hex').slice(0, 16) + '.' + (ext[mime] ?? 'bin')
    writeFileSync(join(dest, 'assets', name), Buffer.from(data, 'base64'))
    return 'assets/' + name
  })
  writeFileSync(join(dest, file), html)
}
