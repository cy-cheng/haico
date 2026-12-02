// Scenario 4 step 5, App only: Manage -> Export .ics, show the downloaded file in a text-editor view, back to Trip -> Day 3 for 5 s.
import { launch, openApp, finish, sleep, settled, PLAN_OUT } from './lib.mjs'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
const SC = process.argv[2]
const OUT = PLAN_OUT
const browser = await launch()
const { m, page } = await openApp(browser, 'alex', '08_export', 'Manage')
await sleep(2500)
const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /Export itinerary/ }).click()])
m.mark('Export .ics clicked')
const name = download.suggestedFilename()
mkdirSync(OUT, { recursive: true })
const target = join(OUT, name); await download.saveAs(target); m.mark('downloaded ' + name)
await sleep(1500)
const text = readFileSync(target, 'utf8')
console.log('ICS saved', target, text.length, 'bytes; events:', (text.match(/BEGIN:VEVENT/g) || []).length)
console.log(text.split(/\r?\n/).filter(l => /^(SUMMARY|DTSTART|LOCATION)/.test(l)).join('\n'))
// The file shown as a plain text editor would show it (an overlay on the recorded page).
await page.evaluate(([name, text]) => {
  const w = document.createElement('div'); w.id = 'ed'
  w.style.cssText = 'position:fixed;inset:40px 90px;z-index:99999;background:#1e1f22;color:#d8dae0;border-radius:10px;box-shadow:0 20px 60px #0008;display:flex;flex-direction:column;font:14px/1.5 ui-monospace,Menlo,Consolas,monospace;overflow:hidden'
  const bar = document.createElement('div'); bar.textContent = name + ' — Text Editor'
  bar.style.cssText = 'padding:10px 16px;background:#2b2d31;color:#aab;font:600 14px system-ui,sans-serif'
  const pre = document.createElement('pre'); pre.id = 'edpre'; pre.textContent = text.replace(/\r\n/g, '\n')
  pre.style.cssText = 'margin:0;padding:14px 18px;overflow:auto;flex:1;white-space:pre'
  w.append(bar, pre); document.body.append(w)
}, [name, text])
m.mark('file open in editor view'); await sleep(2500)
for (let i = 0; i < 40; i++) { const more = await page.evaluate(() => { const p = document.getElementById('edpre'); p.scrollTop += 120; return p.scrollTop + p.clientHeight < p.scrollHeight }); await sleep(450); if (!more) break }
m.mark('end of file'); await sleep(2500)
await page.evaluate(() => document.getElementById('ed').remove())
await page.getByText('Trip', { exact: true }).first().click(); await sleep(800)
await page.getByRole('button', { name: 'Next day' }).click(); await sleep(500); await page.getByRole('button', { name: 'Next day' }).click(); m.mark('Day 3 still')
await settled(page, 500)
await sleep(5000)
await finish(m, page, '08_export')
await browser.close()
