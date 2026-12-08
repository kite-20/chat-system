import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'

const study = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const root = path.resolve(study, '../..')
const refresh = process.argv.includes('--refresh')
const slash = value => value.replaceAll('\\', '/')
const link = (label, file) => `[${label}](${slash(path.join(root, file))})`
const round = number => String(number).padStart(2, '0')
const walk = directory => fs.existsSync(directory) ? fs.readdirSync(directory, { withFileTypes: true })
  .filter(item => !['node_modules', 'target', 'dist', '.git'].includes(item.name))
  .sort((a, b) => a.name.localeCompare(b.name, 'en'))
  .flatMap(item => item.isDirectory() ? walk(path.join(directory, item.name)) : [path.join(directory, item.name)]) : []
const read = file => fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')
const sha = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
const relative = file => slash(path.relative(root, file))
const assign = (number, note) => ({ round: number, note })
const chatRounds = {
  ChatController: 6, ChatService: 6, ChatMapper: 2, ChatDtos: 6, ChatException: 6,
  ChatSocketController: 5, ChatSocketAuthorization: 5, ChatWebSocketConfig: 5,
  WebSocketTicketController: 5, WebSocketTicketService: 5, WebSocketTicketMapper: 5,
  DeviceSyncController: 10, DeviceSyncService: 10, DeviceSyncMapper: 10,
  UserDirectory: 9, UserSendLimiter: 11, DeliveryLatencyRecorder: 14,
  ConnectionInboundExecutor: 11, BoundedChatExecutor: 11, MessageCapacityProperties: 11,
  ChannelDiagnostics: 12, DemoConversationInitializer: 0,
}
const testRounds = {
  AuthIntegrationTest: 3, DeviceIntegrationTest: 3, HttpOriginTest: 3,
  ChatIntegrationTest: 6, ChatReplyRoutingTest: 6, ChatSocketRecipientTest: 9,
  DeliveryLatencyRecorderTest: 14, DemoConversationInitializerTest: 0,
  DeviceAckIntegrationTest: 10, MessageCapacityTest: 11, SyncIntegrationTest: 10,
  UserSendLimiterTest: 11, FriendIntegrationTest: 4, GroupIntegrationTest: 4,
  HealthControllerTest: 1, MetricsAccessIntegrationTest: 12, OperationsAccessTest: 12,
  LocalMessageDeliveryTest: 9, OutboxDispatchCapacityTest: 7, OutboxIntegrationTest: 7,
  ConnectionRegistryFallbackTest: 9, CrossGatewayRelayTest: 9, RedisRouteStoreTest: 9,
  NettyAdmissionTest: 11, NettySlowReaderTest: 11, NettyTransportIntegrationTest: 5,
  NettyTransportLimitsTest: 11,
}
const frontendRounds = {
  'App.vue': 10, 'main.ts': 10, 'style.css': 10,
  'api/auth.ts': 3, 'api/chat.ts': 5, 'api/sessionScope.ts': 3,
  'api/friends.ts': 4, 'api/groups.ts': 4, 'api/health.ts': 1,
  'api/conversationSync.ts': 10, 'api/localCache.ts': 10, 'api/deviceAck.ts': 10,
  'views/ChatView.vue': 10, 'views/FriendsPanel.vue': 4, 'views/GroupsPanel.vue': 4,
  'views/DevicesPanel.vue': 3, 'views/HealthView.vue': 1,
}
function classify(file) {
  const name = path.basename(file)
  const base = name.replace(/\.java$/, '')
  if (file.startsWith('backend/src/main/java/')) {
    if (base === 'ChatApplication') return assign(1, '启动与组件扫描')
    if (file.includes('/auth/')) return assign(base === 'DemoAccountInitializer' ? 0 : 3, '身份、设备、凭据与HTTP边界；01轮先看模型和调用')
    if (file.includes('/friend/') || file.includes('/group/')) return assign(4, '业务入口、数据结构、规则与SQL；15轮独立练习')
    if (file.startsWith('backend/src/main/java/com/example/chat/chat/')) {
      if (!(base in chatRounds)) throw Error(`Unassigned Java class: ${file}`)
      return assign(chatRounds[base], '按该轮先读；发送、权限、补齐和容量在后续交叉复习')
    }
    if (file.includes('/outbox/')) return assign(base === 'LocalMessageDelivery' ? 9 : base === 'OutboxPublisher' ? 8 : 7, '保存后的发布与投递；06-11轮串联')
    if (file.includes('/mq/')) return assign(8, '发布、消费与审计确认边界')
    if (file.includes('/routes/')) return assign(9, '进程目录、连接索引、通知及资源池')
    if (file.includes('/transport/')) return assign(['WebSocketWriteGuard', 'NettyGatewayProperties'].includes(base) ? 11 : 5, '05轮理解连接，11轮追容量、写入及资源释放')
    if (file.includes('/health/')) return assign(base === 'HealthController' ? 1 : base === 'PipelineTimings' ? 14 : 12, '健康、受保护运维指标与阶段计时')
    throw Error(`Unassigned Java class: ${file}`)
  }
  if (file.startsWith('backend/src/test/java/')) {
    if (!(base in testRounds)) throw Error(`Unassigned test class: ${file}`)
    return assign(testRounds[base], '13轮再归类真实依赖、模拟范围、断言和覆盖缺口')
  }
  if (file.startsWith('backend/src/main/resources/db/migration/')) return assign(2, '累积读V1-V8；按身份/业务/ACK/Outbox/MQ轮次二读')
  if (file.endsWith('.lua')) return assign(name === 'token-bucket.lua' ? 11 : 9, '原子执行范围、键、参数与所有者检查')
  if (file.startsWith('backend/src/')) return assign(12, '应用/测试配置；测试数据源在13轮复查')
  if (file.startsWith('frontend/src/')) {
    const key = file.slice('frontend/src/'.length)
    if (!(key in frontendRounds)) throw Error(`Unassigned frontend file: ${file}`)
    return assign(frontendRounds[key], '10轮整合页面生命周期与数据流')
  }
  if (file.startsWith('frontend/tests/')) {
    const legacy = /^(stage|round|cache-reset|runtime|load-evidence)/.test(name)
    return assign(name.includes('load') ? 14 : 13, legacy
      ? '历史阶段或证据辅助：按需阅读，不能当当前双网关完整验收入口'
      : '当前集群测试/公共客户端：确认调用链、真实依赖和报告')
  }
  if (file.startsWith('deploy/')) return assign(12, /cluster|source-build/.test(file)
    ? '当前完整环境：逐项核对Dockerfile、Nginx、Broker和Compose'
    : '开发测试依赖或旧单节点部署：只核对实际入口引用，勿混用端口')
  if (file.startsWith('scripts/')) {
    const historical = /round|stack|restoration|restore/.test(name)
    if (/load|profile|progress|stages/.test(name)) return assign(14, historical ? '历史负载辅助；当前优先cluster-load与run-load-matrix' : '负载、采样与阶段证据分析；运行强度见教程')
    if (/check|verify|summarize|record|package/.test(name)) return assign(13, historical ? '阶段/交付辅助；不代替当前完整回归' : '回归、诊断验证或交付；先读副作用再选择执行')
    if (/outbox/.test(name)) return assign(7, name.startsWith('cluster-') ? '当前FAILED重放入口；真实操作留13轮' : '旧环境Outbox工具，当前优先cluster版本')
    return assign(12, historical ? '历史环境工具，按实际入口关系辨识，不照旧启动' : '环境、启动、查询与诊断；不要求逐行背诵')
  }
  if (file.startsWith('loadtest/')) return assign(14, '历史Gatling场景；当前性能结果优先cluster-load，不混用指标')
  if (file === 'README.md') return assign(0, '当前运行与功能入口')
  return assign(file === 'backend/pom.xml' ? 1 : 12, '依赖锁定、构建或运行配置')
}

const sourceFiles = [
  ...['backend/src', 'frontend/src', 'frontend/tests', 'deploy', 'scripts', 'loadtest']
    .flatMap(folder => walk(path.join(root, folder))),
  ...['README.md', 'backend/pom.xml', 'frontend/package.json', 'frontend/package-lock.json',
    'frontend/tsconfig.json', 'frontend/vite.config.ts', 'frontend/index.html', '.dockerignore']
    .map(file => path.join(root, file)).filter(file => fs.existsSync(file)),
].sort((a, b) => relative(a).localeCompare(relative(b), 'en'))
const entries = sourceFiles.map(file => ({
  file: relative(file), ...classify(relative(file)), sha256: sha(file),
}))
const currentDocs = {
  'README.md': ['00起，随时查', '当前功能、启动、测试和已知边界'],
  'docs/design-baseline.md': ['00、05-12', '当前架构、核心数据流、设计取舍和验证边界'],
  'docs/multi-gateway.md': ['05、07-09、12', '双网关、MQ、跨节点与限制；配置以实际Compose为准'],
  'docs/interview-notes.md': ['各轮后、15', '面试表达与追问提纲，不作为亲历证明'],
  'docs/interview-completion.md': ['13-15', '功能、权限、回归与性能证据的当前结论'],
  'docs/operations.md': ['08、12-13', 'trace、metrics、日志、FAILED处理及其副作用'],
  'docs/case-studies.md': ['06、14-15', '并发、路由和性能的真实问题复盘'],
  'docs/performance-tuning.md': ['14', '优化过程、历史失败和当前长测；500ms仍未达标'],
  'docs/environment-recovery.md': ['00、12', '本机环境恢复、停止与再启动'],
  'docs/manual-deployment.md': ['12选读', '需要手动部署时查，不替代当前完整环境入口'],
  'docs/resume-checkpoint.md': ['恢复工作时', '暂停/续做记录，结合当前状态使用'],
}
const concepts = {
  'request-flow.md': 'HTTP跨层请求',
  'login-flow.md': '登录凭据和会话', 'message-flow.md': '消息发送与保存',
  'friend-flow.md': '好友申请与关系', 'group-flow.md': '群和成员权限',
  'device-flow.md': '多设备与撤销', 'sync-flow.md': '序号补齐',
  'cache-flow.md': '浏览器缓存隔离', 'device-ack-flow.md': '持久设备进度',
  'reliability-flow.md': '可靠性阶段概念', 'outbox-flow.md': '旧直接投递Outbox，当前出口为MQ',
  'rocketmq-flow.md': '早期MQ接入，单Java节点拓扑已过时', 'redis-route-flow.md': '早期路由登记，当前还需进程目录和节点通知',
}
function buildCatalog() {
  const top = fs.readdirSync(path.join(root, 'docs')).filter(name => name.endsWith('.md')).sort()
  const learningRoot = path.join(root, 'docs/learning')
  const learning = fs.readdirSync(learningRoot, { withFileTypes: true })
    .filter(item => item.isFile()).map(item => path.join(learningRoot, item.name)).sort()
  const qaCount = walk(path.join(learningRoot, '.qa')).length
  const out = [
    '# 已有文档清单与阅读顺序', '',
    `**2026-12-07更新：学习主入口为${link('16轮详细源码带读', 'docs/study/guided/START-HERE.md')}。guided下每轮独立成文；原round文档作提纲，题库作学后自测。**`, '',
    '本清单列出当前磁盘上可找到的项目文档，按用途区分。历史阶段说明保留原样，不能与当前双网关运行规则等同。新的学习顺序以START-HERE与round-00至round-15为准。', '',
    `已有docs顶层Markdown共${top.length}份，旧docs/learning顶层共${learning.length}个文件（含HTML、生成器和校验辅助），另有根目录README和当前任务输出材料。本学习包为本次新增。`, '',
    '## 一、当前有效入口', '', '| 文件 | 什么时候读 | 用途 |', '| --- | --- | --- |',
    ...Object.entries(currentDocs).map(([file, [when, use]]) => `| ${link(path.basename(file), file)} | ${when} | ${use} |`), '',
    '## 二、早期概念流程，按需对照', '',
    '下列文件适合补概念；端口、路径、部署拓扑、具体状态/字段和最新测试数量均需与当前代码核对。', '',
    '| 文件 | 内容 | 当前阅读方法 |', '| --- | --- | --- |',
    ...Object.entries(concepts).map(([name, use]) => `| ${link(name, `docs/${name}`)} | ${use} | 先读相应新轮次，再对照概念 |`), '',
    '## 三、开发阶段与恢复历史', '',
    '以下逐项保留，适合追溯当时改了什么，不用按文件名再学一套旧路线。它们的成功只对当时范围/版本成立。', '',
    '| 文件 | 原文标题 | 用途 |', '| --- | --- | --- |',
  ]
  const known = new Set([...Object.keys(currentDocs).map(file => path.basename(file)), ...Object.keys(concepts)])
  for (const name of top.filter(name => !known.has(name))) {
    const file = `docs/${name}`
    const title = read(path.join(root, file)).match(/^#\s+(.+)$/m)?.[1] || name
    out.push(`| ${link(name, file)} | ${title.replaceAll('|', '\\|')} | 历史阶段/恢复记录，非当前操作入口 |`)
  }
  out.push('', `根目录另有${link('README-history.md', 'README-history.md')}，属于旧总说明。`, '',
    '## 四、旧学习手册与HTML', '',
    '这些是此前提供的学习材料。HTML和同名Markdown通常是同一内容的两种阅读方式；出现C盘旧路径、5180端口、单Java节点时，以新教程替换操作步骤。', '',
    '| 文件 | 作用/适用性 |', '| --- | --- |')
  for (const file of learning) {
    const name = path.basename(file)
    const note = /^(build|verify)-/.test(name) ? '旧手册的生成/校验工具，不是必读教程'
      : name.endsWith('.sources.json') ? '旧手册来源与版本清单，不是运行配置'
        : name.endsWith('.source.md') ? '旧HTML生成用源稿，与正式手册重复'
          : name.startsWith('project-handbook') ? '项目全景旧手册；概念参考，拓扑和运行命令需更新'
            : name.startsWith('open-and-read-code') ? '打开IDE和读代码的方法；路径需换为D盘'
              : name.startsWith('java-backend-structure') ? 'Java后端结构补课，适合第01轮选读'
                : '系统设计解释旧手册；用第05-12轮核对当前实现'
    out.push(`| ${link(name, relative(file))} | ${note} |`)
  }
  out.push('', `旧docs/learning/.qa下另有${qaCount}个截图、排版PDF和校验产物，用于核对当时文档展示，不是额外的学习教程；无需逐个学习。`)
  const output = 'C:/Users/HW/Documents/Codex/2026-12-05/x20-zhe/outputs'
  out.push('', '## 五、聊天任务中的交付说明', '',
    '| 文档 | 作用 |', '| --- | --- |',
    ...[
      ['本轮优化验收说明.md', '优化与最终验证简要结论；当前性能详见performance-tuning'],
      ['继续任务说明.md', '继续工作入口与状态'],
      ['d-drive-migration.md', 'C盘到D盘迁移和使用路径'],
      ['简历项目写法调研-64份来源-2026-12-06.md', '64份简历项目写法来源与摘要；用于写简历，非代码教程'],
    ].filter(([name]) => fs.existsSync(path.join(output, name))).map(([name, use]) => `| [${name}](${output}/${name}) | ${use} |`),
    '', 'chat-system-complete.zip、manifest、verification和sha256是原源码交付与核验文件，不是教学文档；本次没有改写。聊天消息中若有未保存的建议，不能把它称为独立文档。', '',
    '## 六、本次新增学习包', '',
    'START-HERE总计划；round-00至15共16份教程；commands命令手册；source-index源码覆盖索引；answers共80题参考答案；references补课入口；notes-template记录模板；progress进度表；work/README证据规则。tools包含定向测试辅助和本学习包静态校验工具。', '',
    `从${link('START-HERE', 'docs/study/START-HERE.md')}进入，无需先通读上面全部旧文件。`, '')
  return out.join('\n')
}
function buildIndex() {
  const out = ['# 源码与测试覆盖索引', '',
    `详细讲解按${link('新版16轮源码带读', 'docs/study/guided/START-HERE.md')}学习；本表继续用于查其余源码对应轮次，不要求从文件列表逐个盲读。`, '',
    '该索引按文件分配主学习轮次，表示“安排了阅读入口”，不表示学习者已掌握或每个分支都经过测试。文件可能在多轮出现，先按主轮次读，再用自己的笔记串联。', '',
    '每次只追一个入口的输入、调用、状态变化、权限和失败分支；配置和脚本按用途阅读，不要求机械逐行背诵。生成产物target/dist、依赖node_modules、凭据和原始巨量证据不纳入阅读清单。', '',
    `当前分配${entries.length}个文件：正式后端Java ${entries.filter(e => e.file.startsWith('backend/src/main/java/')).length}个、后端测试Java ${entries.filter(e => e.file.startsWith('backend/src/test/java/')).length}个、前端src ${entries.filter(e => e.file.startsWith('frontend/src/')).length}个。另含迁移、Lua、测试、构建部署与辅助脚本。全部路径与SHA256见source-snapshot.json。`, '',
    '## 先记住六条完整链路', '',
    '1. 登录：前端auth → AuthController/Service → UserMapper/SessionMapper/DeviceMapper → Cookie。',
    '2. 连接：chat.ts票据 → WebSocketTicket → Netty → STOMP → ChatSocketAuthorization → READY。',
    '3. 发送：ChatSocketController → ChatService → ChatMapper/额度 → messages + Outbox同事务 → 定向SAVED。',
    '4. 实时：OutboxWorker/Queue → RocketMqTransport → OutboxPublisher → LocalMessageDelivery + CrossGatewayRelay → 实际出站检查。',
    '5. 恢复：ChatView → ConversationSync → ChatController/Service/Mapper → 固定上界补齐 → 连续cursor。',
    '6. 设备进度：LocalCache提交 → DeviceAck → DeviceSyncController/Service/Mapper → 有效身份与批次验证。', '',
    '## 文件分配', '']
  for (let number = 0; number < 16; number++) {
    const group = entries.filter(entry => entry.round === number)
    out.push(`### 第${round(number)}轮：${group.length}个入口文件`, '',
      `教程：${link(`round-${round(number)}.md`, `docs/study/round-${round(number)}.md`)}。`, '',
      '| 文件 | 阅读提示 |', '| --- | --- |',
      ...group.map(entry => `| ${link(entry.file, entry.file)} | ${entry.note} |`), '')
  }
  out.push('## 源码后来修改怎么办', '',
    'source-snapshot.json保留本包生成时的源码SHA256。运行`node docs/study/tools/verify-learning-pack.mjs`只核对并报告变动，不自动覆盖基线。独立修改后出现差异是预期现象，先更新受影响教程再用`--refresh`明确刷新清单。当前目录没有Git仓库时也可以通过这份清单核对版本。', '')
  return out.join('\n')
}

if (refresh) {
  fs.writeFileSync(path.join(study, 'document-catalog.md'), buildCatalog())
  fs.writeFileSync(path.join(study, 'source-index.md'), buildIndex())
  fs.writeFileSync(path.join(study, 'source-snapshot.json'), JSON.stringify({
    createdAt: new Date().toISOString(), root: slash(root),
    scope: 'Source, tests, build/deployment and scripts; excludes dependencies, artifacts, credentials and study documents',
    entries,
  }, null, 2) + '\n')
}

const issues = []
let localLinks = 0
let questions = 0
const selectors = new Set()
const testMethods = new Set(sourceFiles.filter(file => relative(file).startsWith('backend/src/test/java/'))
  .flatMap(file => [...read(file).matchAll(/\bvoid\s+([a-zA-Z]\w*)\s*\(/g)].map(match => match[1])))
for (let number = 0; number < 16; number++) {
  const file = path.join(study, `round-${round(number)}.md`)
  if (!fs.existsSync(file)) { issues.push(`Missing round ${number}`); continue }
  const text = read(file)
  for (const heading of ['目标', '本轮材料', '先理解', '操作步骤', '验收标准', '自测题', '卡住时']) {
    if (!text.includes(`## ${heading}`)) issues.push(`Missing section ${heading}: ${file}`)
  }
  const section = text.split('## 自测题')[1]?.split('## 卡住时')[0] || ''
  const count = [...section.matchAll(/^\d+\.\s/gm)].length
  questions += count
  if (count !== 5) issues.push(`Expected five questions: ${file}`)
  if (![...text.matchAll(/^- \[ \]/gm)].length) issues.push(`Missing acceptance checklist: ${file}`)
  for (const match of text.matchAll(/-Tests\s+"([^"]+)"/g)) selectors.add(match[1])
  for (const match of text.matchAll(/`([a-z]\w{24,})`/g)) {
    if (!testMethods.has(match[1])) issues.push(`Named test method not found: ${match[1]}`)
  }
}
for (const match of read(path.join(study, 'commands.md')).matchAll(/-Tests\s+"([^"]+)"/g)) selectors.add(match[1])
const answers = read(path.join(study, 'answers.md'))
for (let number = 0; number < 16; number++) {
  const section = answers.split(`## 第${round(number)}轮`)[1]?.split('\n## ')[0] || ''
  if ([...section.matchAll(/^\d+\.\s/gm)].length !== 5) issues.push(`Missing five answers: ${number}`)
}
for (const file of walk(study).filter(file => file.endsWith('.md') && !file.includes(`${path.sep}work${path.sep}evidence${path.sep}`))) {
  for (const match of read(file).matchAll(/\[[^\]]+\]\(<?([A-Za-z]:\/[^)>]+)>?\)/g)) {
    localLinks++
    const target = match[1].replace(/:\d+$/, '').split('#')[0]
    if (!fs.existsSync(target)) issues.push(`Broken local link in ${relative(file)}: ${target}`)
  }
}
const anchors = {
  'backend/src/main/java/com/example/chat/chat/ChatService.java': ['sendAuthenticated', 'send'],
  'backend/src/main/java/com/example/chat/outbox/OutboxWorker.java': ['poll', 'probe', 'dispatch'],
  'backend/src/main/java/com/example/chat/outbox/OutboxMapper.java': ['lockExpired', 'lockPending', 'complete', 'fail'],
  'backend/src/main/java/com/example/chat/routes/CrossGatewayRelay.java': ['start', 'listen', 'renew', 'forward', 'accept', 'deliver', 'close'],
  'backend/src/main/java/com/example/chat/chat/ChatSocketAuthorization.java': ['preSend'],
  'backend/src/main/java/com/example/chat/transport/NettyStompConnection.java': ['receive', 'run'],
  'backend/src/main/java/com/example/chat/chat/DeviceSyncService.java': ['initialize', 'ack'],
}
let anchorCount = 0
for (const [file, methods] of Object.entries(anchors)) {
  const content = read(path.join(root, file))
  for (const method of methods) {
    anchorCount++
    if (!new RegExp(`\\b${method}\\s*\\(`).test(content)) issues.push(`Source anchor missing: ${file}#${method}`)
  }
}
const previous = JSON.parse(read(path.join(study, 'source-snapshot.json')))
const baseline = new Map(previous.entries.map(entry => [entry.file, entry.sha256]))
const current = new Map(entries.map(entry => [entry.file, entry.sha256]))
const changed = entries.filter(entry => baseline.get(entry.file) !== entry.sha256).map(entry => entry.file)
const removed = previous.entries.filter(entry => !current.has(entry.file)).map(entry => entry.file)
if (changed.length || removed.length) issues.push('Source differs from the learning-pack snapshot; review affected lessons before refreshing')

const helper = path.join(study, 'tools/run-focused-tests.ps1')
const ps = `
$ErrorActionPreference='Stop'
$studyTokens=$null; $studyErrors=$null
[System.Management.Automation.Language.Parser]::ParseFile($env:CHAT_STUDY_HELPER,[ref]$studyTokens,[ref]$studyErrors) | Out-Null
if ($studyErrors.Count -gt 0) { throw ($studyErrors.Message -join '; ') }
$studyPreviews=@()
foreach ($studySelection in (ConvertFrom-Json $env:CHAT_STUDY_SELECTIONS)) {
  $studyResult=(& $env:CHAT_STUDY_HELPER -Tests $studySelection -Preview | Out-String | ConvertFrom-Json)
  if ($studyResult.mode -ne 'PREVIEW_ONLY' -or $studyResult.servicesStarted -or $studyResult.testsExecuted) { throw 'Unexpected preview behavior' }
  $studyPreviews += $studyResult.tests
}
$studyRejected=0
foreach ($studyInvalid in @('NoSuchStudyTest','HealthControllerTest#noSuchStudyMethod','HealthControllerTest,*')) {
  try { & $env:CHAT_STUDY_HELPER -Tests $studyInvalid -Preview | Out-Null }
  catch { $studyRejected++; continue }
  throw 'Invalid selector was accepted'
}
@{parser='PASS'; previewCount=$studyPreviews.Count; previews=$studyPreviews; invalidSelectorsRejected=$studyRejected; servicesStarted=$false; testsExecuted=$false} | ConvertTo-Json -Depth 4
`
const preview = spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', ps], {
  encoding: 'utf8', timeout: 60000, windowsHide: true,
  env: { ...process.env, CHAT_STUDY_HELPER: helper, CHAT_STUDY_SELECTIONS: JSON.stringify([...selectors].sort()) },
})
let previewResult = null
if (preview.status !== 0) issues.push(`PowerShell parse/preview failed: ${preview.error?.message || preview.stderr}`)
else {
  try { previewResult = JSON.parse(preview.stdout.replace(/^\uFEFF/, '')) }
  catch (error) { issues.push(`Invalid preview result: ${error.message}`) }
}
const report = {
  checkedAt: new Date().toISOString(), status: issues.length ? 'FAIL' : 'PASS',
  roundCount: 16, questionCount: questions, answerCount: 80, localLinksChecked: localLinks,
  sourceAnchorsChecked: anchorCount, sourceFilesAssigned: entries.length,
  backendMainJava: entries.filter(entry => entry.file.startsWith('backend/src/main/java/')).length,
  backendTestJava: entries.filter(entry => entry.file.startsWith('backend/src/test/java/')).length,
  frontendSource: entries.filter(entry => entry.file.startsWith('frontend/src/')).length,
  selectedTestPreviews: previewResult, sourceChanged: changed, sourceRemoved: removed,
  scope: 'Static document, source and PowerShell preview validation only',
  dockerStarted: false, businessTestsExecuted: false, loadTestsExecuted: false, issues,
}
fs.writeFileSync(path.join(study, 'pack-verification.json'), JSON.stringify(report, null, 2) + '\n')
console.log(JSON.stringify(report, null, 2))
process.exitCode = issues.length ? 1 : 0
