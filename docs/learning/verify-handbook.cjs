const fs = require('node:fs/promises')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { createRequire } = require('node:module')
const bundled = createRequire(path.join(process.env.HANDBOOK_NODE_PACKAGES, 'runtime.cjs'))
const { chromium } = bundled('playwright')

async function main() {
  const directory = path.join(__dirname, '.qa')
  await fs.mkdir(directory, { recursive: true })
  const browser = await chromium.launch({ headless: true, channel: 'msedge' })
  const records = []
  try {
    for (const viewport of [{ width: 1440, height: 1000 }, { width: 390, height: 844 }]) {
      const page = await browser.newPage({ viewport, deviceScaleFactor: 1 })
      const errors = []
      page.on('pageerror', error => errors.push(error.message))
      await page.goto(pathToFileURL(path.join(__dirname, 'project-handbook-2026-11-17.html')).href)
      await page.addStyleTag({ content: 'html{scroll-behavior:auto!important}' })
      await page.screenshot({ path: path.join(directory, `${viewport.width}-opening.png`) })
      const counts = await page.locator('.chapter').count()
      const overflow = await page.evaluate(() => ({
        page: document.documentElement.scrollWidth > innerWidth,
        tables: [...document.querySelectorAll('table')].filter(element => element.scrollWidth > element.clientWidth + 1).length,
        headings: [...document.querySelectorAll('h1,h2,h3')].filter(element => element.scrollWidth > element.clientWidth + 1).length,
      }))
      await page.locator('#search').fill('不存在的测试词abcdefghijk')
      const noMatches = await page.locator('.chapter:visible').count()
      await page.locator('#search').fill('Outbox')
      const matches = await page.locator('.chapter:visible').count()
      await page.locator('#search').fill('')
      await page.locator('[data-nav="13"]').click()
      await page.waitForFunction(() => Math.abs(document.querySelector('#chapter-13').getBoundingClientRect().top - 26) < 2)
      await page.screenshot({ path: path.join(directory, `${viewport.width}-ack.png`) })
      await page.locator('[data-nav="19"]').click()
      await page.waitForFunction(() => Math.abs(document.querySelector('#chapter-19').getBoundingClientRect().top - 26) < 2)
      await page.screenshot({ path: path.join(directory, `${viewport.width}-evidence.png`) })
      await page.locator('[data-nav="23"]').click()
      await page.waitForFunction(() => Math.abs(document.querySelector('#chapter-23').getBoundingClientRect().top - 26) < 2)
      await page.screenshot({ path: path.join(directory, `${viewport.width}-navigation.png`) })
      if (viewport.width === 1440) {
        await page.pdf({ path: path.join(directory, 'handbook-layout.pdf'), printBackground: true, preferCSSPageSize: true })
        for (const chapter of [3, 5, 8, 11, 13, 14, 19]) {
          await page.locator(`[data-chapter="${chapter}"]`).screenshot({ path: path.join(directory, `chapter-${chapter}.png`) })
        }
      }
      const result = { viewport, chapters: counts, overflow, errors, searchNoMatches: noMatches, searchMatches: matches }
      records.push(result)
      if (counts !== 23 || overflow.page || overflow.tables || overflow.headings || errors.length || noMatches !== 0 || matches < 1) {
        throw new Error(JSON.stringify(result))
      }
      await page.close()
    }
    await fs.writeFile(path.join(directory, 'validation.json'), JSON.stringify(records, null, 2))
    console.log(JSON.stringify(records))
  } finally { await browser.close() }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
