const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')

const root = path.resolve(__dirname, '../..')
const stem = 'system-design-explained-2026-11-18'
const java = 'backend/src/main/java/com/example/chat/'
const digest = text => crypto.createHash('sha256').update(text).digest('hex')
const normalize = text => text.replaceAll('\r\n', '\n')
const sources = new Map()
const excerpts = []
const link = (file, label = file) => `[${label}](${path.join(root, file).replaceAll('\\', '/')})`

function source(file) {
  if (!sources.has(file)) sources.set(file, normalize(fs.readFileSync(path.join(root, file), 'utf8')))
  return sources.get(file)
}

function code(file, start, end) {
  const text = source(file)
  const at = start == null ? 0 : text.indexOf(start)
  if (at < 0) throw new Error(`Missing start: ${file}: ${start}`)
  const finish = end == null ? text.length : text.indexOf(end, at + (start?.length || 0))
  if (finish < 0) throw new Error(`Missing end: ${file}: ${end}`)
  const firstOffset = text.lastIndexOf('\n', at - 1) + 1
  const raw = text.slice(firstOffset, finish).trimEnd()
  const first = text.slice(0, firstOffset).split('\n').length
  const last = first + raw.split('\n').length - 1
  if (text.split('\n').slice(first - 1, last).join('\n') !== raw) {
    throw new Error(`Excerpt does not include whole lines: ${file}`)
  }
  excerpts.push({ file, first, last, sha256: digest(raw) })
  const language = file.endsWith('.java') ? 'java' : 'typescript'
  return `当前源码：${link(file)}，第 ${first}–${last} 行。以下为连续节选。\n\n\`\`\`${language}\n${raw}\n\`\`\``
}

function walk(directory) {
  return fs.readdirSync(path.join(root, directory), { withFileTypes: true })
    .flatMap(entry => entry.isDirectory() ? walk(`${directory}/${entry.name}`) : [`${directory}/${entry.name}`])
    .sort()
}

const definitions = {
  application: [java + 'ChatApplication.java', null, null],
  'login-controller': [java + 'auth/AuthController.java', '    @PostMapping("/login")', '    @GetMapping("/me")'],
  'login-service': [java + 'auth/AuthService.java', '        if (rawPassword.getBytes', '    public UserView currentUser'],
  'session-lookup': [java + 'auth/SessionMapper.java', '    @Select("""', '    @Select("SELECT device_id'],
  'message-save': [java + 'chat/ChatService.java', '        long seq = lastSeq + 1;', '    private void requireMember'],
  'outbox-insert': [java + 'outbox/OutboxMapper.java', '    @Insert(', '    @Select("""'],
  merge: ['frontend/src/api/conversationSync.ts', '  merge(cache:', '  async sync('],
  'idb-transaction': ['frontend/src/api/localCache.ts', '// 所有写事务都包含', 'type CacheEvent'],
  'device-ack': [java + 'chat/DeviceSyncService.java', '    public Progress ack(', '    private ChatException error'],
}

let markdown = normalize(fs.readFileSync(path.join(__dirname, `${stem}.source.md`), 'utf8'))
markdown = markdown.replace(/\{\{SOURCE:([a-z-]+)\}\}/g, (_, key) => {
  if (!definitions[key]) throw new Error(`Unknown excerpt: ${key}`)
  return code(...definitions[key])
})
if (/\{\{SOURCE:/.test(markdown)) throw new Error('Unresolved source token')

const previousStem = 'open-and-read-code-2026-11-17'
const previous = JSON.parse(fs.readFileSync(path.join(__dirname, `${previousStem}.sources.json`), 'utf8'))
for (const file of previous.files) {
  if (digest(source(file.file)) !== file.sha256) throw new Error(`Prior source changed: ${file.file}`)
}
for (const excerpt of previous.excerpts) {
  const raw = source(excerpt.file).split('\n').slice(excerpt.first - 1, excerpt.last).join('\n')
  if (digest(raw) !== excerpt.sha256) throw new Error(`Prior excerpt changed: ${excerpt.file}:${excerpt.first}`)
}
const previousText = normalize(fs.readFileSync(path.join(__dirname, `${previousStem}.md`), 'utf8'))
const start = previousText.indexOf('## 05 ')
const end = previousText.indexOf('## 19 ')
if (start < 0 || end < start) throw new Error('Requirement appendix bounds missing')
let appendixNumber = 0
const appendix = previousText.slice(start, end).replace(/^## \d\d (.+)$/gm,
  (_, title) => `## 附录 A${String(++appendixNumber).padStart(2, '0')} ${title}`)
if (appendixNumber !== 14) throw new Error('Requirement appendix count changed')
markdown += '\n' + appendix
excerpts.push(...previous.excerpts)

// Keep beginner setup instructions and the complete tree in the same reading artifact.
const openingEnd = previousText.indexOf('## 05 ')
const openingStart = previousText.indexOf('## 01 ')
const demote = text => text.replace(/^(#{2,5}) /gm, '$1# ')
markdown += '\n## 附录 B 怎样打开工程、运行页面、认识代码符号\n\n'
markdown += demote(previousText.slice(openingStart, openingEnd))
const structure = normalize(fs.readFileSync(path.join(__dirname, 'java-backend-structure-2026-11-18.md'), 'utf8'))
markdown += '\n## 附录 C Java 后端完整文件结构与每个文件的用途\n\n'
markdown += demote(structure.slice(structure.indexOf('## 1. ')))

const productionJava = walk('backend/src/main/java').filter(file => file.endsWith('.java'))
const testJava = walk('backend/src/test/java').filter(file => file.endsWith('.java'))
const resources = [...walk('backend/src/main/resources'), ...walk('backend/src/test/resources')]
const backendFiles = [...productionJava, ...testJava, ...resources]
for (const file of backendFiles) {
  if (!structure.includes(path.basename(file))) throw new Error(`Structure appendix omits: ${file}`)
}
const migrations = walk('backend/src/main/resources/db/migration')
const tableNames = migrations.flatMap(file => [...source(file).matchAll(/^CREATE TABLE (\w+)/gm)].map(match => match[1]))
if (tableNames.length !== 14 || tableNames.some(name => !markdown.includes(`| ${name} |`))) {
  throw new Error('Database table index does not match migration files')
}
const requirements = [...markdown.matchAll(/^### (R\d\d) (.+)$/gm)].map(match => ({ id: match[1], title: match[2] }))
if (requirements.length !== 66 || new Set(requirements.map(entry => entry.id)).size !== 66) {
  throw new Error('Must cover exactly R01 through R66')
}
for (const entry of previous.requirements) {
  if (!requirements.some(current => current.id === entry.id && current.title === entry.title)) {
    throw new Error(`Missing requirement: ${entry.id}`)
  }
}
const sourceFiles = [...new Set([...sources.keys(), ...backendFiles, 'backend/pom.xml', 'frontend/package.json'])].sort()
const manifest = {
  generatedAt: '2026-11-18',
  chapters: 0,
  narrativeChapters: 31,
  requirements,
  excerpts,
  tableNames,
  inventory: { productionJava, testJava, resources },
  inputs: [
    `${stem}.source.md`, `${previousStem}.md`, `${previousStem}.sources.json`,
    'java-backend-structure-2026-11-18.md',
  ].map(file => ({ file, sha256: digest(normalize(fs.readFileSync(path.join(__dirname, file), 'utf8'))) })),
  files: sourceFiles.map(file => ({ file, sha256: digest(source(file)) })),
}
markdown += `
## 附录 D 这份文档如何对应到当前源码与历史证据

本版包含 31 章设计主线、66 项实现需求、${excerpts.length} 段自动提取并核对的连续源码。需求部分保留原编号与解释，已在生成时重新核对当前文件；这不是把 66 项需求理解成只有 66 个方法。

完整后端结构覆盖 ${productionJava.length} 个正式 Java 文件、${testJava.length} 个 Java 测试文件和 ${resources.length} 个正式/测试资源文件。14 张业务与协议表依据 8 个 Flyway 迁移中的 CREATE TABLE 清单核对；后续 ALTER TABLE 的最终变化仍要一起阅读。

源码对应关系、每段起止行与 SHA-256 保存在 ${link(`docs/learning/${stem}.sources.json`, '本版源码核对清单')}。摘要统一把 CRLF 转成 LF，用来识别文档对应版本，不是新的业务运行结果。

历史可靠性与性能结论请查看 ${link('docs/round7-capacity-2026-11-16.md', '第七轮记录')}；单独的启动部署背景见 ${link('docs/round5-docker-2026-11-16.md', '完整 Docker 部署记录')}。原始阶段说明继续保留，最终行为以当前源码和对应后续记录为准。

复习时可以沿着“一个动作 → 一个入口 → 一个 Service 判断 → 一条 SQL → 一个成功/失败结果 → 一个验证入口”阅读。如果仍不能说明某一步，直接用本文的方法名在 IDEA 搜索，查看完整方法前后的调用，不把节选当作整个文件。
`
manifest.chapters = [...markdown.matchAll(/^## /gm)].length
fs.writeFileSync(path.join(__dirname, `${stem}.md`), markdown, 'utf8')
fs.writeFileSync(path.join(__dirname, `${stem}.sources.json`), JSON.stringify(manifest, null, 2) + '\n', 'utf8')
console.log(JSON.stringify({
  stem, chapters: manifest.chapters, requirements: requirements.length, excerpts: excerpts.length,
  checkedSourceFiles: sourceFiles.length, characters: markdown.length,
  productionJava: productionJava.length, testJava: testJava.length, resources: resources.length,
}))
