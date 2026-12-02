// Scenario 3 steps 3-4, App only: Trip -> Day 3 -> proposal -> Details, scroll slowly, Apply, hold 3 s on the new version.
import { launch, openApp, finish, sleep } from './lib.mjs'
const SC = process.argv[2]
const browser = await launch()
const { m, page } = await openApp(browser, 'alex', '06_review', 'Trip')
await sleep(2000)
await page.getByRole('button', { name: 'Next day' }).click(); await sleep(700)
await page.getByRole('button', { name: 'Next day' }).click(); m.mark('Day 3'); await sleep(2500)
await page.getByRole('button', { name: /Review proposal/ }).click(); m.mark('Details'); await sleep(3500)
for (let i = 0; i < 6; i++) { await page.mouse.move(640, 500); await page.mouse.wheel(0, 170); await sleep(1500) }
m.mark('scrolled to end'); await sleep(1500)
for (let i = 0; i < 6; i++) { await page.mouse.wheel(0, -170); await sleep(500) }
await sleep(1000)
await page.screenshot({ path: SC + '/s06-top.png' })
await page.getByRole('button', { name: 'Apply', exact: true }).click(); m.mark('clicked Apply')
await sleep(1200); await page.screenshot({ path: SC + '/s06-after1.png' })
await sleep(3000); m.mark('held 3 s'); await page.screenshot({ path: SC + '/s06-after2.png' })
console.log((await page.evaluate(() => document.body.innerText)).slice(0, 900).replace(/\n/g, ' | '))
await finish(m, page, '06_review')
await browser.close()
