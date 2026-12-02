// Extra test step (not in the filmed script): Alex and Mia both Ask AI "Make the afternoon lighter" on Day 2; Mia applies first, Alex second.
import { launch, memberContext, finish, APP, RAW, sleep } from './lib.mjs'
import { join } from 'node:path'
const SC = process.argv[2]
const browser = await launch()
const open = async who => {
  const m = await memberContext(browser, who, { record: join(RAW, 'tmp-sim-' + who), tag: who })
  const page = await m.context.newPage()
  await page.goto(APP); await page.waitForSelector('text=Connected')
  await page.getByText('Trip', { exact: true }).first().click(); await sleep(1500)
  await page.getByRole('button', { name: 'Next day' }).click(); await sleep(1200)
  await page.getByRole('button', { name: 'Ask AI', exact: true }).click(); await sleep(800)
  return { m, page, who }
}
const [alex, mia] = [await open('alex'), await open('mia')]
const ask = async ({ m, page, who }) => {
  const box = page.getByPlaceholder(/Ask AI/)
  await box.click(); await box.pressSequentially('Make the afternoon lighter', { delay: 50 }); await sleep(400)
  await page.getByRole('button', { name: 'Send' }).click(); m.mark('sent')
}
await Promise.all([ask(mia), sleep(1500).then(() => ask(alex))])
const ready = async ({ m, page, who }) => {
  const t0 = Date.now()
  while (Date.now() - t0 < 240000) {
    if (await page.getByRole('button', { name: /^Apply/ }).count()) { m.mark('preview ready'); return true }
    await sleep(1000)
  }
  m.mark('NO PREVIEW'); return false
}
const ok = await Promise.all([ready(alex), ready(mia)])
console.log('previews', ok)
await alex.page.screenshot({ path: SC + '/sim-alex-preview.png' }); await mia.page.screenshot({ path: SC + '/sim-mia-preview.png' })
console.log('ALEX TEXT:', (await alex.page.evaluate(() => document.body.innerText)).slice(-900).replace(/\n/g, ' | '))
if (ok[0] && ok[1]) {
  await sleep(2000)
  // Mia's preview is the first Apply in the shared thread, Alex's the last. Alex clicks right after Mia, before the 8 s poll shows him the new version.
  await mia.page.getByRole('button', { name: /^Apply/ }).first().click(); mia.m.mark('Mia clicked Apply')
  await sleep(700)
  await alex.page.getByRole('button', { name: /^Apply/ }).last().click(); alex.m.mark('Alex clicked Apply')
  await sleep(1500); await alex.page.screenshot({ path: SC + '/sim-alex-after.png' }); await mia.page.screenshot({ path: SC + '/sim-mia-applied.png' })
  console.log('ALEX AFTER:', (await alex.page.evaluate(() => document.body.innerText)).slice(-1200).replace(/\n/g, ' | '))
  await sleep(4000)
  await alex.page.screenshot({ path: SC + '/sim-alex-after2.png' })
  console.log('ALEX AFTER 5s:', (await alex.page.evaluate(() => document.body.innerText)).slice(-700).replace(/\n/g, ' | '))
}
await finish(alex.m, alex.page, 'sim_alex'); await finish(mia.m, mia.page, 'sim_mia')
await browser.close()
