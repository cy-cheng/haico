// Shared helpers for driving the Waymark web app (served by the sim on its API origin) with Playwright.
import { chromium } from '../player/node_modules/playwright/index.mjs'
import { mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const here = dirname(fileURLToPath(import.meta.url))
export const CONTROL = process.env.SIM_URL ?? 'http://127.0.0.1:4100'
export const APP = process.env.APP_URL ?? 'http://127.0.0.1:4200'
export const sleep = ms => new Promise(r => setTimeout(r, ms))
export const viewport = { width: 1280, height: 800 }

export async function control(path, body) {
  const res = await fetch(CONTROL + path, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
  return res.json()
}

export async function launch() {
  return chromium.launch({ headless: true, args: ['--font-render-hinting=none', '--disable-lcd-text', '--force-color-profile=srgb'] })
}

// A browser context for one member. The session goes into localStorage before the app starts, exactly where the web app's own sign-in
// would have put it ("waymark.session"). With `record`, the context records a video; `events` collects wall-clock stamps (ms) for cutting.
export async function memberContext(browser, member, { record, size = viewport, tag } = {}) {
  const s = await control('/session?as=' + member)
  if (!s.ok) throw new Error('no session for ' + member)
  const stored = JSON.stringify({ accessToken: s.session.accessToken, expiresAt: s.session.expiresAt, origin: s.origin })
  const options = { viewport: size, deviceScaleFactor: 1, locale: 'en-US', acceptDownloads: true }
  if (record) { mkdirSync(record, { recursive: true }); options.recordVideo = { dir: record, size } }
  const context = await browser.newContext(options)
  await context.addInitScript(([key, value]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, value) } catch {} }, ['waymark.session', stored])
  const stamps = { startedAtMs: Date.now(), events: [] }
  const mark = name => { stamps.events.push({ name, wall: Date.now(), at: (Date.now() - stamps.startedAtMs) / 1000 }); console.log(`[${tag ?? member}] ${name} @${((Date.now() - stamps.startedAtMs) / 1000).toFixed(1)}s`) }
  return { context, stamps, mark, tripId: s.tripId, name: s.name }
}

import { writeFileSync, renameSync } from 'node:fs'
export const PLAN_OUT = join(here, '..', 'out', process.env.PLAN_DIR || 'plan')
export const RAW = join(PLAN_OUT, 'raw')
// Closes the context, moves the recorded video to raw/<name>.webm and writes the stamps next to it as raw/<name>.json.
export async function finish(m, page, name) {
  const video = page.video()
  await m.context.close()
  const path = await video.path()
  mkdirSync(RAW, { recursive: true })
  renameSync(path, join(RAW, name + '.webm'))
  writeFileSync(join(RAW, name + '.json'), JSON.stringify(m.stamps, null, 2))
  console.log('saved', name)
}
export async function openApp(browser, member, name, tab) {
  const m = await memberContext(browser, member, { record: join(RAW, 'tmp-' + name), tag: name })
  const page = await m.context.newPage()
  await page.goto(APP)
  await page.waitForSelector('text=Connected', { timeout: 20000 })
  m.mark('app loaded')
  if (tab) { await page.getByText(tab, { exact: true }).first().click(); m.mark('opened ' + tab) }
  return { m, page }
}

// Waits until the page has stopped loading (map tiles, photos) so a clip never ends on a half-drawn map.
export async function settled(page, extra = 1200) {
  await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {})
  await sleep(extra)
}
