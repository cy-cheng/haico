#!/usr/bin/env node
// Plays a transcript in headless Chromium (Playwright) and records it to mp4, or takes review screenshots.
//   node record.mjs [--transcript FILE] [--out FILE] [--speed N] [--viewer NAME] [--screenshot] [--shots-dir DIR] [--max-shots N] [--keep-webm]
// Defaults: transcript ../out/transcript.json, out ../out/demo.mp4, speed 1 (6 in --screenshot mode).
import { createServer } from 'node:http'
import { spawnSync } from 'node:child_process'
import { createReadStream, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { dirname, extname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'
import { chromium } from 'playwright'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..') // tools/discord-sim
const args = process.argv.slice(2)
const flag = name => args.includes(`--${name}`)
const opt = (name, fallback) => { const i = args.indexOf(`--${name}`); return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : fallback }

const transcriptPath = resolve(opt('transcript', join(root, 'out', 'transcript.json')))
const screenshotMode = flag('screenshot')
const speed = Number(opt('speed', screenshotMode ? '6' : '1'))
const outFile = resolve(opt('out', join(root, 'out', 'demo.mp4')))
const shotsDir = resolve(opt('shots-dir', join(root, 'out', 'screenshots')))
const maxShots = Number(opt('max-shots', '30'))
const ffmpeg = existsSync('/usr/bin/ffmpeg') ? '/usr/bin/ffmpeg' : 'ffmpeg'

if (!existsSync(transcriptPath)) { console.error(`Transcript not found: ${transcriptPath}`); process.exit(1) }

const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif' }

const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost')
  let file
  if (url.pathname === '/__transcript.json') file = transcriptPath
  else {
    file = resolve(root, '.' + decodeURIComponent(url.pathname))
    if (file !== root && !file.startsWith(root + sep)) { res.writeHead(403).end(); return }
  }
  if (file.includes(`${sep}node_modules${sep}`) || !existsSync(file) || !statSync(file).isFile()) { res.writeHead(404).end('not found'); return }
  res.writeHead(200, { 'content-type': mime[extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' })
  createReadStream(file).pipe(res)
})
await new Promise(r => server.listen(0, '127.0.0.1', r))
const base = `http://127.0.0.1:${server.address().port}`
const viewerParam = opt('viewer', '') ? `&viewer=${encodeURIComponent(opt('viewer', ''))}` : ''
const pageUrl = `${base}/player/index.html?transcript=${encodeURIComponent('/__transcript.json')}&speed=${speed}${viewerParam}`

const browser = await chromium.launch({ headless: true, args: ['--font-render-hinting=none', '--disable-lcd-text', '--force-color-profile=srgb'] })
const viewport = { width: 1920, height: 1080 }
let videoDir = null
const ctxOptions = { viewport, deviceScaleFactor: 1, locale: 'zh-TW' }
if (!screenshotMode) {
  videoDir = mkdtempSync(join(tmpdir(), 'waymark-rec-'))
  ctxOptions.recordVideo = { dir: videoDir, size: viewport }
}
const startedCtx = Date.now()
const context = await browser.newContext(ctxOptions)
const page = await context.newPage()
page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') console.log(`[page ${m.type()}] ${m.text()}`) })
page.on('pageerror', e => console.log(`[page error] ${e.message}`))

// Normal mode: log when each event plays (seconds from the start of the written mp4), to <out>.events.json, so clips can be cut by event.
const playLog = []
if (!screenshotMode) {
  await page.exposeFunction('__stepHook', (ev, phase) => {
    playLog.push({ phase, type: ev.type, id: ev.id ?? ev.messageId ?? null, t: ev.t, label: ev.label, userId: ev.userId ?? ev.authorId ?? null, wall: (Date.now() - startedCtx) / 1000 })
  })
}
const shots = []
if (screenshotMode) {
  mkdirSync(shotsDir, { recursive: true })
  const seen = new Set()
  const slug = s => String(s ?? '').normalize('NFKD').replace(/[^\w一-鿿]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'x'
  const shoot = async (name) => {
    if (shots.length >= maxShots) return
    await page.waitForTimeout(1000) // the player is paused while this hook runs, so the CSS animations finish
    const file = join(shotsDir, `${String(shots.length + 1).padStart(2, '0')}-${slug(name)}.png`)
    await page.screenshot({ path: file })
    shots.push(file)
  }
  await page.exposeFunction('__stepHook', async (ev, phase) => {
    const title = ev.body?.embeds?.[0]?.title
    if (phase === 'after' && ['bot_post', 'bot_edit', 'ephemeral'].includes(ev.type)) {
      const key = `${ev.type}:${title ?? ev.body?.content}`
      if (!seen.has(key)) { seen.add(key); await shoot(`${ev.type}-${title ?? 'text'}`) }
    } else if (phase === 'after' && ev.type === 'message') {
      const key = 'message'
      if (!seen.has(key)) { seen.add(key); await shoot('first-message') }
    } else if (phase === 'hover' && !seen.has('click')) { seen.add('click'); await shoot('click-hover') }
    else if (phase === 'after' && ev.type === 'modal_open') await shoot('modal-open')
    else if (phase === 'filled') await shoot('modal-filled')
  })
}

await page.goto(pageUrl, { waitUntil: 'load' })
const loadedAfter = (Date.now() - startedCtx) / 1000
console.log(`Playing ${transcriptPath} at speed ${speed}${screenshotMode ? ' (screenshot mode)' : ''}...`)
const t0 = Date.now()
await page.waitForFunction('window.__done === true', null, { timeout: Number(opt('timeout-min', '60')) * 60_000, polling: 250 })
const err = await page.evaluate('window.__error')
const log = await page.evaluate('window.__log.filter(x => x.unsupportedEvent || x.unsupportedComponent || x.missingEdit || x.error)')
if (screenshotMode) {
  await page.waitForTimeout(500)
  if (shots.length < maxShots + 1) { const file = join(shotsDir, `${String(shots.length + 1).padStart(2, '0')}-final.png`); await page.screenshot({ path: file }); shots.push(file) }
}
console.log(`Playback finished in ${((Date.now() - t0) / 1000).toFixed(1)}s`)
if (err) console.error('Player error:', err)
if (log.length) console.warn('Player notes:', JSON.stringify(log))

const video = page.video()
await context.close()
await browser.close()
server.close()

if (screenshotMode) {
  console.log(`Screenshots (${shots.length}):\n` + shots.map(s => '  ' + s).join('\n'))
  process.exit(err ? 1 : 0)
}

const webm = await video.path()
mkdirSync(dirname(outFile), { recursive: true })
const trim = Math.max(0, loadedAfter - 0.15)
import('node:fs').then(fs => fs.writeFileSync(outFile.replace(/\.mp4$/, '') + '.events.json', JSON.stringify({ trim, events: playLog.map(e => ({ ...e, at: +(e.wall - trim).toFixed(3) })) }, null, 1)))
const r = spawnSync(ffmpeg, ['-y', '-loglevel', 'error', '-ss', trim.toFixed(2), '-i', webm, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '20',
  '-preset', 'medium', '-r', '25', '-movflags', '+faststart', '-an', outFile], { stdio: 'inherit' })
if (r.status !== 0) { console.error(`ffmpeg failed (${r.status}); webm kept at ${webm}`); process.exit(1) }
if (flag('keep-webm')) console.log(`webm: ${webm}`)
else rmSync(videoDir, { recursive: true, force: true })
console.log(`Wrote ${outFile}`)
if (err) process.exit(1)
