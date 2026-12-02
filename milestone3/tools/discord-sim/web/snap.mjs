import { launch, memberContext, APP, sleep } from './lib.mjs'
const [,, who, tab, out] = process.argv
const browser = await launch()
const m = await memberContext(browser, who)
const page = await m.context.newPage()
await page.goto(APP); await sleep(2500)
await page.getByText(tab, { exact: true }).first().click(); await sleep(2000)
await page.screenshot({ path: out })
console.log((await page.evaluate(() => document.body.innerText)).slice(-700))
await browser.close()
