// Scenario 2 step 3, App only: AI Chat, the Day 2 afternoon request, wait for the full answer, Apply.
import { launch, openApp, finish, sleep, settled } from './lib.mjs'
const SC = process.argv[2]
const browser = await launch()
const { m, page } = await openApp(browser, 'alex', '04_ai_chat', 'AI Chat')
await sleep(2000)
const box = page.getByPlaceholder('Message AI')
await box.click()
await box.pressSequentially('Plan our free afternoon on Day 2, from 13:15 to 17:30. Use the places the group voted for, and keep the walking light.', { delay: 55 })
m.mark('typed'); await sleep(800)
await page.getByRole('button', { name: 'Send' }).click(); m.mark('sent')
const t0 = Date.now()
// the answer is complete when an Apply button shows (or the AI asks something first)
// The answer is complete when an Apply button shows, or when the AI asks which place (options): then this take stops (see scene04b.mjs).
let asked = false
const noun = /^[A-D]\b/
while (true) {
  if (await page.getByRole('button', { name: /^Apply/ }).count()) break
  if (await page.getByText(/Which place|What should we|Which one/i).count() && await page.locator('[role=button]').filter({ hasText: /From (Alex|Mia|Ben|Yuki)/ }).count()) { asked = true; break }
  if (Date.now() - t0 > 300000) { console.log('TIMEOUT'); break }
  await sleep(1000)
}
if (asked) m.mark('AI asks a question with options')
m.mark('answer ready'); await sleep(3000)
console.log((await page.evaluate(() => document.body.innerText)).slice(-1800))
await page.screenshot({ path: SC + '/s04-ready.png' })
if (!asked && process.argv[3] === 'apply') {
  await page.getByRole('button', { name: /^Apply/ }).first().click(); m.mark('clicked Apply')
  await sleep(4000); await page.screenshot({ path: SC + '/s04-applied.png' }); m.mark('applied shown'); await sleep(2000)
}
await settled(page, 800)
await finish(m, page, asked ? '04a' : '04_ai_chat')
await browser.close()
