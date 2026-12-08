const fs = require('node:fs/promises')
const path = require('node:path')
const crypto = require('node:crypto')
const { createRequire } = require('node:module')
const { pathToFileURL } = require('node:url')
const bundled = createRequire(path.join(process.env.HANDBOOK_NODE_PACKAGES, 'runtime.cjs'))
const { chromium } = bundled('playwright')
const stem = 'open-and-read-code-2026-11-17'
const digest = value => crypto.createHash('sha256').update(value).digest('hex')

async function main() {
  const root = path.resolve(__dirname, '../..')
  const manifest = JSON.parse(await fs.readFile(path.join(__dirname, `${stem}.sources.json`), 'utf8'))
  const expected = []
  for (const entry of manifest.excerpts) {
    const source = (await fs.readFile(path.join(root, entry.file), 'utf8')).replaceAll('\r\n', '\n')
    const raw = source.split('\n').slice(entry.first - 1, entry.last).join('\n')
    if (digest(raw) !== entry.sha256) throw new Error(`Source excerpt changed: ${entry.file}:${entry.first}`)
    expected.push(raw)
  }
  const output = path.join(__dirname, '.qa', 'code-guide')
  await fs.mkdir(output, { recursive: true })
  const browser = await chromium.launch({ headless: true, channel: 'msedge' })
  const results = []
  try {
    for (const viewport of [{ width: 1440, height: 1000 }, { width: 390, height: 844 }]) {
      const page = await browser.newPage({ viewport, deviceScaleFactor: 1 })
      const errors = []
      page.on('pageerror', error => errors.push(error.message))
      await page.goto(pathToFileURL(path.join(__dirname, `${stem}.html`)).href)
      await page.addStyleTag({ content: 'html{scroll-behavior:auto!important}' })
      const chapters = await page.locator('.chapter').count()
      const headings = await page.locator('h3').allTextContents()
      const requirementIds = headings.filter(text => /^R\d\d /.test(text))
      const blocks = (await page.locator('pre code').allTextContents()).map(text => text.trimEnd())
      let previous = -1
      for (const raw of expected) {
        const index = blocks.findIndex((block, position) => position > previous && block === raw)
        if (index < 0) throw new Error(`Rendered excerpt missing after block ${previous}`)
        previous = index
      }
      const overflow = await page.evaluate(() => ({
        page: document.documentElement.scrollWidth > innerWidth,
        documentWidth: document.documentElement.scrollWidth,
        windowWidth: innerWidth,
        offenders: [...document.querySelectorAll('body *')].filter(el => {
          if (el.parentElement?.closest('pre')) return false
          const rect = el.getBoundingClientRect()
          return rect.right > innerWidth + 1 && rect.width > 0
        }).slice(0, 8).map(el => ({ tag: el.tagName, text: el.textContent.slice(0, 70), right: el.getBoundingClientRect().right })),
        headings: [...document.querySelectorAll('h1,h2,h3,h4')].filter(el => el.scrollWidth > el.clientWidth + 1).length,
        tables: [...document.querySelectorAll('table')].filter(el => el.scrollWidth > el.clientWidth + 1).length,
      }))
      await page.screenshot({ path: path.join(output, `${viewport.width}-opening.png`) })
      await page.locator('#search').fill('没有这项需求abcdef')
      const empty = await page.locator('.chapter:visible').count()
      await page.locator('#search').fill('只有群主能移除群成员')
      const ownerMatches = await page.locator('.chapter:visible').count()
      await page.locator('#search').fill('')
      for (const number of [1, 3, 5, 13, 20]) {
        await page.locator(`[data-nav="${number}"]`).click()
        await page.waitForFunction(number => Math.abs(document.querySelector(`#chapter-${number}`).getBoundingClientRect().top - 26) < 2, number)
        await page.screenshot({ path: path.join(output, `${viewport.width}-chapter-${number}.png`) })
      }
      await page.getByRole('heading', { name: '第五步：Service 做真正的群主判断', exact: true }).scrollIntoViewIfNeeded()
      await page.screenshot({ path: path.join(output, `${viewport.width}-owner-service.png`) })
      const result = { viewport, chapters, requirements: requirementIds.length, checkedExcerpts: expected.length, overflow, searchEmpty: empty, searchOwner: ownerMatches, pageErrors: errors }
      results.push(result)
      if (chapters !== 21 || requirementIds.length !== 66 || overflow.page || overflow.headings || overflow.tables ||
        empty !== 0 || ownerMatches !== 1 || errors.length) throw new Error(JSON.stringify(result))
      await page.close()
    }
    await fs.writeFile(path.join(output, 'validation.json'), JSON.stringify(results, null, 2))
    console.log(JSON.stringify(results))
  } finally {
    await browser.close()
  }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
