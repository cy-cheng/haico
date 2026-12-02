// Scenario 4 steps 1-4. Alex's App on Trip -> Day 3; Mia presses Confirm on the Discord card; Alex touches nothing until 1/4 shows (no reload),
// holds 3 s, then reloads the page and 1/4 is still there. (The Discord half comes from the transcript; the sim press is the shared moment.)
import { launch, openApp, finish, control, sleep } from './lib.mjs'
const SC = process.argv[2], CARD = process.argv[3]
const browser = await launch()
const { m, page } = await openApp(browser, 'alex', '07_app', 'Trip')
await sleep(1500)
await page.getByRole('button', { name: 'Next day' }).click(); await sleep(600)
await page.getByRole('button', { name: 'Next day' }).click(); m.mark('Day 3 shown'); await sleep(5000)
await page.screenshot({ path: SC + '/s07-before.png' })
m.mark('Mia presses Confirm'); const r = await control('/press', { as: 'mia', messageId: CARD, button: 'Confirm version' }); m.mark('press returned')
console.log(String(r.text).slice(0, 300))
const t0 = Date.now()
while (!(await page.getByText('1/4', { exact: true }).count())) { if (Date.now() - t0 > 30000) { m.mark('NO LIVE SYNC in 30s'); break } await sleep(250) }
m.mark('app shows 1/4 without reload'); await page.screenshot({ path: SC + '/s07-live.png' })
await sleep(3000)
await page.reload(); await page.waitForSelector('text=Connected'); await sleep(1200)
await page.getByText('Trip', { exact: true }).first().click(); await sleep(800)
await page.getByRole('button', { name: 'Next day' }).click(); await sleep(500); await page.getByRole('button', { name: 'Next day' }).click(); await sleep(1500)
m.mark('reloaded'); console.log('after reload has 1/4:', await page.getByText('1/4', { exact: true }).count())
await page.screenshot({ path: SC + '/s07-reload.png' })
await sleep(3500)
await finish(m, page, '07_app')
await browser.close()
