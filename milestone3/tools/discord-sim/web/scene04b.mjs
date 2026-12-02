// Scenario 2 step 3, second half: the AI asked which place to add; Alex picks option B, waits for the full answer, then Apply.
import { launch, openApp, finish, sleep, settled } from './lib.mjs'
const SC = process.argv[2]
const browser = await launch()
const { m, page } = await openApp(browser, 'alex', '04b', 'AI Chat')
await sleep(3000)
await page.getByRole('button', { name: new RegExp(process.argv[3]) }).click(); m.mark('picked option B')
const t0 = Date.now()
while (!(await page.getByRole('button', { name: /^Apply/ }).count())) { if (Date.now() - t0 > 300000) { console.log('TIMEOUT'); break }; await sleep(1000) }
m.mark('answer ready'); await sleep(3500)
await page.screenshot({ path: SC + '/s04b-ready.png' })
console.log((await page.evaluate(() => document.body.innerText)).slice(-1500))
await page.getByRole('button', { name: /^Apply/ }).first().click(); m.mark('clicked Apply')
await settled(page, 1500); await page.screenshot({ path: SC + '/s04b-applied.png' }); m.mark('applied shown'); await sleep(3000)
await finish(m, page, '04b')
await browser.close()
