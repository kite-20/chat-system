import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'

// Only the marked excerpts are generated; explanations remain hand-authored Markdown.
const directory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const root = path.resolve(directory, '../../..')
const refresh = process.argv.includes('--refresh')
const read = file => fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '').replaceAll('\r\n', '\n')
const hash = value => crypto.createHash('sha256').update(value).digest('hex')
const slash = value => value.replaceAll('\\', '/')
const aliases = {
  java: 'backend/src/main/java/com/example/chat',
  test: 'backend/src/test/java/com/example/chat',
  resources: 'backend/src/main/resources',
}
const resolveSource = name => {
  const [prefix, ...rest] = name.split('/')
  const relative = aliases[prefix] ? `${aliases[prefix]}/${rest.join('/')}` : name
  const absolute = path.resolve(root, relative)
  if (!absolute.startsWith(root + path.sep)) throw Error(`Outside project: ${name}`)
  return absolute
}
const marker = /<!-- source-begin (\{[^\n]+\}) -->\n[\s\S]*?<!-- source-end -->/g
const testMarker = /<!-- tests-begin (\{[^\n]+\}) -->\n[\s\S]*?<!-- tests-end -->/g
const required = ['本轮目标', '先补这几个概念', '源码带读', '手算一遍', '动手练习', '闭卷检查', '参考答案', '验收标准', '面试表达']
const excerpts = []
const sources = new Map()
const documents = []
const testSelections = new Set()
for (let index = 0; index < 16; index++) {
  const number = String(index).padStart(2, '0')
  const file = path.join(directory, `round-${number}.md`)
  const original = read(file)
  for (const heading of required) if (!original.includes(`## ${heading}`)) throw Error(`round-${number}: missing ${heading}`)
  for (const heading of ['闭卷检查', '参考答案']) {
    const section = original.split(`## ${heading}`)[1]?.split('\n## ')[0] || ''
    if ([...section.matchAll(/^\d+\.\s/gm)].length !== 5) throw Error(`round-${number}: requires five items in ${heading}`)
  }
  let count = 0
  let updated = original.replace(marker, (block, specText) => {
    count++
    const spec = JSON.parse(specText)
    const source = resolveSource(spec.file)
    const text = read(source)
    const lines = text.split('\n')
    const matches = lines.flatMap((line, i) => line.includes(spec.start) ? [i] : [])
    if (matches.length !== 1) throw Error(`${number} ${spec.file}: anchor must match once: ${spec.start} (${matches.length})`)
    const start = matches[0]
    if (!Number.isInteger(spec.lines) || spec.lines < 1 || spec.lines > 80 || start + spec.lines > lines.length)
      throw Error(`Invalid excerpt length: ${spec.file}`)
    const body = lines.slice(start, start + spec.lines).join('\n')
    const extension = path.extname(source)
    const language = ({ '.java': 'java', '.ts': 'typescript', '.vue': 'vue', '.sql': 'sql', '.lua': 'lua',
      '.mjs': 'javascript', '.xml': 'xml', '.yaml': 'yaml', '.ps1': 'powershell', '.json': 'json', '.conf': 'nginx' })[extension] || 'text'
    const relative = slash(path.relative(root, source))
    const digest = hash(fs.readFileSync(source))
    sources.set(relative, { file: relative, sha256: digest })
    excerpts.push({ round: number, source: relative, anchor: spec.start, firstLine: start + 1,
      lastLine: start + spec.lines, excerptSha256: hash(body), sourceSha256: digest })
    return `<!-- source-begin ${specText} -->\n[打开 ${path.basename(source)} 第 ${start + 1} 行](${slash(source)}:${start + 1})。以下为当前源码原文节选；看不全的方法请在源文件继续读，摘录不作为独立可编译代码。\n\n\`\`\`${language}\n${body}\n\`\`\`\n<!-- source-end -->`
  })
  updated = updated.replace(testMarker, (block, specText) => {
    const spec = JSON.parse(specText)
    if (typeof spec.tests !== 'string' || !spec.tests) throw Error(`Missing test selection in ${number}`)
    testSelections.add(spec.tests)
    const command = `powershell -NoProfile -ExecutionPolicy Bypass -File .\\docs\\study\\tools\\run-focused-tests.ps1 -Tests "${spec.tests}"`
    return `<!-- tests-begin ${specText} -->\n### 本轮定向测试命令\n\n先预览，再实际执行；两个命令按顺序分别运行。Preview不会启动服务或执行测试，实际命令会使用隔离测试库并留下报告。范围与断言按上文解释。\n\n\`\`\`powershell\nSet-Location 'D:\\CodexWork\\chat-system'\n${command} -Preview\n\`\`\`\n\n预览路径与选择正确后运行：\n\n\`\`\`powershell\n${command}\n\`\`\`\n\n本次结果查看命令最后打印的Evidence目录，读取其中run.json与Surefire报告。没有实际运行成功时，在进度中写“待实操”。\n<!-- tests-end -->`
  })
  if (count < 3) throw Error(`round-${number}: requires at least three source stops`)
  if (refresh) fs.writeFileSync(file, updated, 'utf8')
  else if (updated !== original) throw Error(`Stale excerpt: ${file}; inspect changes, then use --refresh`)
  documents.push({ file: `round-${number}.md`, excerptCount: count, bytes: Buffer.byteLength(updated), sha256: hash(updated) })
}
const localLinks = []
const markdown = fs.readdirSync(directory).filter(name => name.endsWith('.md'))
const generatedTargets = new Set(['verification.json', 'source-snapshot.json'].map(name => path.join(directory, name)))
for (const name of markdown) {
  const content = read(path.join(directory, name))
  const fences = content.match(/^```/gm) || []
  if (fences.length % 2 !== 0) throw Error(`Unbalanced fences: ${name}`)
  for (const match of content.matchAll(/\]\((?:<)?([A-Za-z]:\/[^)\n>]+)(?:>)?\)/g)) {
    const target = match[1]
    const line = target.match(/:(\d+)$/)
    const file = line ? target.slice(0, -line[0].length) : target
    if (!fs.existsSync(file) && !generatedTargets.has(path.resolve(file)))
      throw Error(`Broken local link in ${name}: ${target}`)
    if (line && Number(line[1]) > read(file).split('\n').length) throw Error(`Invalid source line: ${target}`)
    localLinks.push(target)
  }
}
const snapshot = { sourceRoot: slash(root), sources: [...sources.values()].sort((a,b) => a.file.localeCompare(b.file)), excerpts }
const snapshotFile = path.join(directory, 'source-snapshot.json')
if (refresh) fs.writeFileSync(snapshotFile, JSON.stringify(snapshot, null, 2) + '\n', 'utf8')
else if (read(snapshotFile).trim() !== JSON.stringify(snapshot, null, 2))
  throw Error('Source snapshot changed; review the related explanations before refreshing')
const previewScript = `
$ErrorActionPreference='Stop'
$guidePreviews=@()
foreach ($guideSelection in (ConvertFrom-Json $env:CHAT_GUIDE_SELECTIONS)) {
  $guideResult=(& $env:CHAT_GUIDE_HELPER -Tests $guideSelection -Preview | Out-String | ConvertFrom-Json)
  if ($guideResult.mode -ne 'PREVIEW_ONLY' -or $guideResult.servicesStarted -or $guideResult.testsExecuted) {
    throw 'Unexpected test execution during documentation preview'
  }
  $guidePreviews += $guideResult.tests
}
@{count=$guidePreviews.Count; selections=$guidePreviews; servicesStarted=$false; testsExecuted=$false} | ConvertTo-Json -Depth 4
`
const preview = spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', previewScript], {
  encoding: 'utf8', windowsHide: true, timeout: 60000,
  env: { ...process.env, CHAT_GUIDE_HELPER: path.join(root, 'docs/study/tools/run-focused-tests.ps1'),
    CHAT_GUIDE_SELECTIONS: JSON.stringify([...testSelections]) },
})
if (preview.status !== 0) throw Error(`Test selection Preview failed: ${preview.error?.message || preview.stderr}`)
const previewResult = JSON.parse(preview.stdout.replace(/^\uFEFF/, ''))
const report = {
  checkedAt: new Date().toISOString(), status: 'PASS', rounds: documents.length,
  excerpts: excerpts.length, sourceFiles: sources.size, localLinks: localLinks.length,
  selfCheckQuestions: 80, referenceAnswers: 80,
  checks: ['16 independent guides', 'required teaching sections', 'unique source anchors', 'verbatim excerpts',
    'valid source lines', 'source SHA256', 'local links', 'balanced code fences', '80 paired questions and answers',
    'focused test class/method Preview'],
  testSelectionPreview: previewResult,
  scope: 'Static documentation checks only; no Docker, Maven, browser, faults or load tests executed.',
  documents,
}
fs.writeFileSync(path.join(directory, 'verification.json'), JSON.stringify(report, null, 2) + '\n', 'utf8')
for (const file of generatedTargets) if (!fs.existsSync(file)) throw Error(`Missing generated report: ${file}`)
console.log(JSON.stringify({ ...report, documents: undefined }, null, 2))
