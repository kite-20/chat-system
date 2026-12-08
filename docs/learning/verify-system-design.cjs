const fs = require('node:fs/promises')
const path = require('node:path')
const crypto = require('node:crypto')
const { createRequire } = require('node:module')
const { pathToFileURL, fileURLToPath } = require('node:url')
const bundled = createRequire(path.join(process.env.HANDBOOK_NODE_PACKAGES, 'runtime.cjs'))
const { chromium } = bundled('playwright')
const stem = 'system-design-explained-2026-11-18'
const digest = value => crypto.createHash('sha256').update(value).digest('hex')

async function main() {
  const root = path.resolve(__dirname, '../..')
  const manifest = JSON.parse(await fs.readFile(path.join(__dirname, `${stem}.sources.json`), 'utf8'))
  const sources = new Map()
  for (const entry of manifest.files) {
    const text = (await fs.readFile(path.join(root, entry.file), 'utf8')).replaceAll('\r\n', '\n')
    if (digest(text) !== entry.sha256) throw new Error(`Source changed: ${entry.file}`)
    sources.set(entry.file, text)
  }
  const expected = manifest.excerpts.map(entry => {
    const raw = sources.get(entry.file).split('\n').slice(entry.first - 1, entry.last).join('\n')
    if (digest(raw) !== entry.sha256) throw new Error(`Excerpt changed: ${entry.file}:${entry.first}`)
    return raw
  })
  const output = path.join(__dirname, '.qa', 'system-design')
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
      const ids = headings.filter(text => /^R\d\d /.test(text)).map(text => text.slice(0, 3))
      if (ids.join(',') !== manifest.requirements.map(entry => entry.id).join(',')) {
        throw new Error('Rendered requirement coverage differs')
      }
      const blocks = (await page.locator('pre code').allTextContents()).map(text => text.trimEnd())
      let previous = -1
      for (const raw of expected) {
        const index = blocks.findIndex((block, position) => position > previous && block === raw)
        if (index < 0) throw new Error(`Rendered source missing after code block ${previous}`)
        previous = index
      }
      const fileLinks = await page.locator('a[href^="file:"]').evaluateAll(links => links.map(link => link.href))
      for (const target of new Set(fileLinks)) await fs.access(fileURLToPath(new URL(target)))
      const missingAnchors = await page.evaluate(() => [...document.querySelectorAll('a[href^="#"]')]
        .filter(link => !document.getElementById(link.getAttribute('href').slice(1))).map(link => link.getAttribute('href')))
      const overflow = await page.evaluate(() => ({
        page: document.documentElement.scrollWidth > innerWidth,
        documentWidth: document.documentElement.scrollWidth,
        windowWidth: innerWidth,
        headings: [...document.querySelectorAll('h1,h2,h3,h4,h5')].filter(el => el.scrollWidth > el.clientWidth + 1).length,
        tables: [...document.querySelectorAll('table')].filter(el => el.scrollWidth > el.clientWidth + 1).length,
      }))
      const tokensRemain = await page.locator('main').innerText().then(text => text.includes('{{SOURCE:'))
      const edition = await page.locator('.edition').innerText()
      await page.screenshot({ path: path.join(output, `${viewport.width}-opening.png`) })
      await page.locator('#search').fill('没有这项需求abcdef')
      const noMatches = await page.locator('.chapter:visible').count()
      await page.locator('#search').fill('只有群主能移除群成员')
      const ownerMatches = await page.locator('.chapter:visible').count()
      await page.locator('#search').fill('')
      for (const number of [2, 7, 21, 26, 32, 47]) {
        await page.locator(`[data-nav="${number}"]`).click()
        await page.waitForFunction(number => Math.abs(document.querySelector(`#chapter-${number}`).getBoundingClientRect().top - 26) < 2, number)
        await page.screenshot({ path: path.join(output, `${viewport.width}-chapter-${number}.png`) })
      }
      await page.getByRole('heading', { name: '第五步：Service 做真正的群主判断', exact: true }).scrollIntoViewIfNeeded()
      await page.screenshot({ path: path.join(output, `${viewport.width}-owner-service.png`) })
      const result = {
        viewport, chapters, requirements: ids.length, checkedExcerpts: expected.length,
        checkedSourceFiles: sources.size, checkedFileLinks: new Set(fileLinks).size,
        overflow, searchNoMatches: noMatches, searchOwner: ownerMatches,
        missingAnchors, tokensRemain, edition, pageErrors: errors,
      }
      results.push(result)
      if (chapters !== manifest.chapters || ids.length !== 66 || overflow.page || overflow.headings || overflow.tables ||
        noMatches !== 0 || ownerMatches < 1 || missingAnchors.length || tokensRemain || errors.length ||
        !edition.includes('2026 年 11 月 18 日')) throw new Error(JSON.stringify(result))
      await page.close()
    }
    await fs.writeFile(path.join(output, 'validation.json'), JSON.stringify(results, null, 2) + '\n')
    console.log(JSON.stringify(results))
  } finally {
    await browser.close()
  }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
