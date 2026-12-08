const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')

const root = path.resolve(__dirname, '../..')
const stem = 'open-and-read-code-2026-11-17'
const java = 'backend/src/main/java/com/example/chat/'
const test = 'backend/src/test/java/com/example/chat/'
const sources = new Map()
const excerpts = []
const sections = []
const requirements = []
const fileLink = (file, label = file) => `[${label}](${path.join(root, file).replaceAll('\\', '/')})`
function source(file) {
  if (!sources.has(file)) sources.set(file, fs.readFileSync(path.join(root, file), 'utf8').replaceAll('\r\n', '\n'))
  return sources.get(file)
}
// Exact contiguous excerpts, with source positions checked again after generation.
function code(file, start, end) {
  if (typeof start === 'string') start = start.replaceAll('\\n', '\n')
  if (typeof end === 'string') end = end.replaceAll('\\n', '\n')
  const text = source(file)
  const begin = start == null ? 0 : text.indexOf(start)
  if (begin < 0) throw new Error(`Missing start: ${file}: ${start}`)
  const finish = end == null ? text.length : text.indexOf(end, begin + (start?.length || 0))
  if (finish < 0) throw new Error(`Missing end: ${file}: ${end}`)
  const raw = text.slice(begin, finish).trimEnd()
  const first = text.slice(0, begin).split('\n').length
  const last = first + raw.split('\n').length - 1
  const language = file.endsWith('.java') ? 'java' : file.endsWith('.vue') ? 'vue' :
    file.endsWith('.ts') ? 'typescript' : file.endsWith('.sql') ? 'sql' :
      file.endsWith('.lua') ? 'lua' : file.endsWith('.yaml') ? 'yaml' :
        file.endsWith('.ps1') ? 'powershell' : file.endsWith('.conf') ? 'nginx' : 'text'
  excerpts.push({ file, first, last, raw })
  return `\n源码：${fileLink(file)}，第 ${first}–${last} 行。以下是原文件连续节选，未改写为示意代码。\n\n\`\`\`${language}\n${raw}\n\`\`\`\n`
}
function line(file, marker) {
  const text = source(file)
  const at = text.indexOf(marker)
  if (at < 0) throw new Error(`Missing line: ${file}: ${marker}`)
  const begin = text.lastIndexOf('\n', at) + 1
  const finish = text.indexOf('\n', at)
  return code(file, text.slice(begin, finish < 0 ? text.length : finish), '\n')
}
const j = (file, start, end) => code(java + file, start, end)
const jl = (file, marker) => line(java + file, marker)
const t = (file, start, end) => code(test + file, start, end)
function chapter(title, text) { sections.push(`## ${title}\n\n${text.trim()}\n`) }
function requirement(id, title, scenario, excerptsText, explanation, check, evidence) {
  requirements.push({ id, title })
  return `### ${id} ${title}\n\n**具体需求：** ${scenario}\n\n${excerptsText}\n**代码怎样完成：** ${explanation}\n\n**怎样核对：** ${check}${evidence ? `\n\n**现有验证入口：** ${evidence}。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。` : ''}\n`
}
const authTest = fileLink(test + 'auth/AuthIntegrationTest.java')
const deviceTest = fileLink(test + 'auth/DeviceIntegrationTest.java')
const friendTest = fileLink(test + 'friend/FriendIntegrationTest.java')
const groupTest = fileLink(test + 'group/GroupIntegrationTest.java')
const chatTest = fileLink(test + 'chat/ChatIntegrationTest.java')
const syncTest = fileLink(test + 'chat/SyncIntegrationTest.java')
const ackTest = fileLink(test + 'chat/DeviceAckIntegrationTest.java')
const outboxTest = fileLink(test + 'outbox/OutboxIntegrationTest.java')

chapter('01 先用 IDEA 打开 Java 后端', `
先给你明确结论：**你现在先用 IntelliJ IDEA 看 Java 后端；VS Code 可以用来查看整个项目和 Vue 页面。两者都能看代码，但第一步只操作 IDEA，减少同时学习的软件。**

这台电脑已经安装 IDEA：\`D:\\soft\\IntelliJ IDEA 2025.1.1.1\\bin\\idea64.exe\`，也安装了 VS Code。无需为了看这个项目重新安装或升级。

### 1.1 第一次打开，逐步照做

1. 在 Windows 开始菜单搜索 **IntelliJ IDEA** 并打开；也可以在资源管理器进入上面的安装目录，双击 \`idea64.exe\`。
2. 如果出现欢迎页，点 **Open / 打开**。如果已经打开其他项目，点左上角 **File / 文件 → Open / 打开**。
3. 在选择窗口的地址栏输入下面这一行，回车：

\`\`\`text
C:\\Users\\HW\\Documents\\Codex\\2026-11-16\\zhe\\outputs\\chat-system\\backend
\`\`\`

4. 选中 \`backend\` 文件夹，点 **OK / 确定**。如果出现打开方式，选择作为项目打开；如果问当前窗口还是新窗口，选新窗口方便保留原项目。若出现信任提示，确认路径是你自己的这份源码后选择信任。
5. 等右下角依赖下载、索引等进度完成。Java 编辑器刚打开时短暂标红，先不要立刻改代码。
6. 左侧应看到 \`pom.xml\` 和 \`src\`。如果左侧没显示，按 **Alt+1** 打开 **Project / 项目** 面板。面板顶部选 \`Project\` 视图，目录与下文更一致。
7. 如果右侧出现 **Load Maven Project / 加载 Maven 项目**，点它。若没有自动识别，在左侧右键 \`pom.xml\`，找 **Add as Maven Project / 添加为 Maven 项目**。菜单措辞可能因语言和插件略有不同。
8. 点击 **File → Project Structure / 项目结构**，或按 **Ctrl+Alt+Shift+S**；在 **Project → SDK** 选择 **JDK 21**。本机脚本当前识别到的 Java 目录是 \`D:\\soft\\jdk21\`。若下拉没有它，选 **Add SDK → JDK** 并选择这个目录，不是选择里面的 \`bin\\java.exe\`。
9. 如果存在 **Language level / 语言级别**，选择 **SDK default / SDK 默认** 或 21。项目的 ${fileLink('backend/pom.xml', 'pom.xml')} 已声明 \`java.version=21\`。
10. 若 Maven 导入报 Java 版本不对，再到 **Settings → Build, Execution, Deployment → Build Tools → Maven** 检查导入和运行使用的 JDK，设为 Project SDK / JDK 21。看不到 Spring 专用面板也不影响按 Java/Maven 方式阅读。

**打开成功的标志：** 展开 \`src → main → java → com.example.chat\`，能看到 \`auth\`、\`friend\`、\`group\`、\`chat\` 等包；点击一个 \`.java\` 文件能看到类，按 Ctrl+B 能跳到项目里的方法定义。

### 1.2 为什么不是打开别的文件夹

完整项目总目录是：

\`\`\`text
C:\\Users\\HW\\Documents\\Codex\\2026-11-16\\zhe\\outputs\\chat-system
\`\`\`

它下面有两个独立 Maven 项目：\`backend/pom.xml\` 是业务后端，\`loadtest/pom.xml\` 是压力测试。**总目录没有 pom.xml，第一次直接打开 backend 最容易让 IDEA 正确识别 Java。** 不要把压缩包、聊天导出文件、\`target\`、\`src\` 或单个 Java 文件当成整个 Maven 项目打开。

如果你希望 IDEA 左侧同时显示前端、脚本和文档：也可以用 **File → Open** 打开总目录，再对 \`backend/pom.xml\` 执行 Add as Maven Project。这个办法同样可行，但比先打开 backend 多一步。

### 1.3 先打开这五个文件

| 顺序 | 在 IDEA 按两次 Shift 搜索 | 你先理解什么 |
| --- | --- | --- |
| 1 | ChatApplication | Java 程序从这里启动 |
| 2 | HealthController | 一个网址如何对应一个 Java 方法 |
| 3 | GroupController | 移除成员请求如何进入后端 |
| 4 | GroupService | 谁能移除、谁不能移除 |
| 5 | GroupMapper | 最终修改哪张数据库表 |

如果搜索出现 \`main\` 和 \`test\` 两份相似结果，先选 \`src/main\` 下的业务代码。Ctrl+B 跳定义，Alt+左箭头返回，Ctrl+F 在当前文件找 \`remove\`。先不要从 Netty 或 RocketMQ 的底层实现开始。

### 1.4 VS Code 怎么打开

打开 VS Code → **File / 文件 → Open Folder / 打开文件夹** → 选择上面的完整 \`chat-system\` 总目录 → 打开。左侧同时能看到 backend、frontend、scripts、docs。

读取 Vue、TypeScript、SQL、Markdown 不需要先安装一套插件。你可以在 VS Code 看 ${fileLink('frontend/src/views/GroupsPanel.vue', 'GroupsPanel.vue')}，在 IDEA 看 Java，相互对照。打开源码和启动聊天网页是两个操作，下一章再讲启动。
`)

chapter('02 打开代码后，怎样看到能用的聊天页面', `
**IDEA 是看和改代码的工具；真正的聊天界面在浏览器。** 你只看源码时，数据库和 Docker 可以不运行。想登录、建群、发消息时，再启动完整环境。

### 2.1 先使用现有 Docker 版本

1. 打开这台电脑已有的 **Docker Desktop**，等它处于可用状态。
2. 打开 PowerShell。也可以在 IDEA 底部 Terminal / 终端里操作。
3. 无论 IDEA 当前打开的是 backend 还是总目录，先执行下面的 \`Set-Location\`，切到完整总目录。
4. 执行启动命令；\`-SkipBuild\` 表示使用已有构建，适合先体验。如果提示缺少镜像或构建产物，再使用本章下一段的不带参数命令。

\`\`\`powershell
Set-Location 'C:\\Users\\HW\\Documents\\Codex\\2026-11-16\\zhe\\outputs\\chat-system'
powershell -NoProfile -ExecutionPolicy Bypass -File .\\scripts\\start-stack.ps1 -SkipBuild
\`\`\`

5. 等脚本显示 Docker chat 地址，在浏览器地址栏输入 \`http://127.0.0.1:5180/\`。请用浏览器，不是在 IDEA 的代码搜索框输入。
6. 本地演示账号有 \`alice\`、\`bob\`、\`carol\`、\`dave\`，演示密码是 \`ChatDemo!2026\`。同一浏览器不同标签共用 Cookie，要模拟两个账号，使用两个不同浏览器或普通窗口与隐私窗口。
7. 浏览器能显示网页但登录报错时，先读脚本输出或执行 \`scripts/inspect-stack.ps1\`。后端健康接口返回 UP 仅能说明该 HTTP 接口可响应，不代表 MQ、Redis 和整条投递链路都通过验收。

### 2.2 改了源代码，怎样让 Docker 版本更新

Docker 运行的是已构建产物。只按保存，5180 页面的 Java 逻辑不会自动变成新代码。要构建并更新这一套环境，在总目录执行：

\`\`\`powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\\scripts\\start-stack.ps1
\`\`\`

脚本会打包 Java、构建前端、构建镜像并启动。它是构建和部署入口，不是“全部测试通过”的证明。

要停止这套环境并保留聊天数据：

\`\`\`powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\\scripts\\stop-stack.ps1
\`\`\`

### 2.3 别把两套入口混在一起

| 入口 | 作用 | 数据库 |
| --- | --- | --- |
| 5180 | 完整 Docker 演示版，本次建议先用它 | chat_stack |
| 5173 | 原来的本机 Java + Vite 开发版 | chat_dev |
| 后端 8080 | 本机开发版 HTTP API | 随开发环境配置 |
| Netty 8081 | 本机开发版 WebSocket 监听 | 与该 Java 进程一致 |

两个网页可能显示不同聊天记录，因为是两套环境。Docker 中的 8080/8081 是容器内部端口，浏览器统一通过 5180 进入。不要为了阅读代码关闭已有开发服务。

### 2.4 为什么不建议现在直接点 ChatApplication 的绿色运行按钮

Java 后端需要数据库地址、账号配置，以及 MQ、Redis 等环境；而本机开发版可能已经占用了 8080/8081。直接 Run 可能报端口占用或数据库配置缺失，这与“源码打不开”是两回事。

需要本机开发运行时，项目已有 ${fileLink('scripts/start.ps1', 'start.ps1')}、${fileLink('scripts/start-backend.ps1', 'start-backend.ps1')} 和 ${fileLink('scripts/start-frontend.ps1', 'start-frontend.ps1')}。其中 start.ps1 会检查三个端口、启动依赖和前后端；start-backend.ps1 会在当前终端持续运行 Java。**先读它们的启动说明和已有进程状态，再决定是否启动第二个进程。** 本手册先带你按现有 Docker 页面理解代码，不要求先手工配置 IDEA 调试环境。

本轮只编写和检查学习文档，没有替你重新启动、替换或压测聊天服务。
`)

chapter('03 项目目录到底装了什么', `
先把完整目录理解成“后端源码、前端源码、运行配置、测试与说明”四类。下面只省略依赖和构建产物的内部文件，不把它们误当成开发需求。

\`\`\`text
chat-system/
  backend/                  Java 后端 Maven 项目
    pom.xml                 后端依赖、Java 21、打包方式
    src/main/java/com/example/chat/
      ChatApplication.java  Java 启动入口
      auth/                 登录、Cookie、设备、请求身份
      friend/               查人、好友申请、接受/拒绝、建立单聊
      group/                建群、邀请、移除、退出、解散
      chat/                 消息、历史、补齐、ACK、STOMP 权限
      outbox/               可靠投递事件、领取、重试、发布
      mq/                   RocketMQ 客户端及发布/消费审计
      routes/               本地连接登记与 Redis 索引
      transport/            Netty WebSocket 接入、队列和写入限制
      health/               健康检查接口
    src/main/resources/
      application.properties
      application-local.properties
      db/migration/V1...V8   数据库结构演进 SQL
      routes/*.lua          Redis 原子登记/续期/移除/查询
    src/test/java/...       Java 自动化测试
    src/test/resources/     测试配置
    target/                 编译产物和测试报告，可生成
  frontend/                 浏览器聊天页面
    package.json            Vue、STOMP、Vite 等依赖和命令
    src/main.ts             前端启动
    src/App.vue             登录状态、页面入口
    src/views/              聊天/好友/群聊/设备/健康页面
    src/api/                HTTP、实时连接、同步、缓存、设备 ACK
    src/style.css           样式
    tests/                  浏览器验证及测试辅助程序
    node_modules/           下载的依赖，不是你编写的业务
    dist/                   前端构建结果，可生成
  deploy/                   Docker Compose、镜像构建、Nginx 配置
  scripts/                  启动、停止、检查、验收、压测脚本
  loadtest/                 独立的 Gatling 压测 Maven 项目
  docs/                     设计说明、阶段记录、学习材料
    evidence/               保存的验证证据
    learning/               本文和之前的学习手册
  .tools/                   本地运行状态、构建副本、环境配置
  README.md                 项目使用说明入口
  AGENTS.md                 协作说明，不是聊天业务代码
\`\`\`

### 3.1 Java 文件名该怎么看

| 名称 | 在本项目承担什么 | 群聊例子 |
| --- | --- | --- |
| Controller | 接收请求、取登录身份、调用业务 | GroupController |
| Service | 做业务规则判断、组织事务 | GroupService |
| Mapper | 定义 MyBatis SQL 与 Java 方法的对应关系 | GroupMapper |
| Dtos / record | 描述请求与响应携带哪些字段 | GroupDtos.Create |
| Config / Properties | 配置组件、线程、端口等 | ChatWebSocketConfig / NettyGatewayProperties |
| Exception | 表示可识别的失败 | ChatException |
| IntegrationTest | 组合数据库、业务、HTTP 等检查行为 | GroupIntegrationTest |

**这些是职责分工，不是每个文件一个独立服务器。** auth、friend、group、chat 等包都在同一个后端 Java 程序里；MySQL、Redis、RocketMQ 才是另行运行的服务。

### 3.2 每个 Java 包内具体读什么

| 包 | 主要文件 | 解决的事 |
| --- | --- | --- |
| auth | AuthController / AuthService / UserMapper / SessionMapper / DeviceMapper | 用户密码、登录凭证、设备与撤销 |
| auth | AuthRequestFilter / ApiExceptionHandler / PasswordConfig | 请求检查、统一错误、BCrypt |
| auth | DemoAccountInitializer / UserAccount / UserView / SessionsRevoked | 演示账号、内部与公开用户资料、撤销事件 |
| friend | FriendController / FriendService / FriendMapper / FriendDtos | 好友业务完整四层 |
| group | GroupController / GroupService / GroupMapper / GroupDtos | 群聊业务完整四层 |
| chat | ChatController / ChatService / ChatMapper / ChatDtos | 会话列表、保存、历史、增量查询 |
| chat | ChatSocketController / ChatSocketAuthorization / ChatWebSocketConfig | STOMP 请求、实时权限、Spring 通道 |
| chat | WebSocketTicketController / Service / Mapper | 申请与消费一次性实时连接票据 |
| chat | DeviceSyncController / Service / Mapper | 设备同步代次、批次与 ACK |
| chat | DeliveryLatencyRecorder | 可选的接收至首个接收设备 ACK 计时 |
| chat | UserDirectory / DemoConversationInitializer | 用户名与编号转换、演示会话初始化 |
| chat | BoundedChatExecutor / ConnectionInboundExecutor / ChannelDiagnostics / MessageCapacityProperties | 通道执行、容量、诊断 |
| outbox | OutboxMapper / OutboxQueue / OutboxWorker / OutboxPublisher | 保存任务、领取、发 MQ、向连接推送 |
| outbox | OutboxConfig / OutboxFaults | 定时器与显式测试故障注入 |
| mq | RocketMqTransport / MqAudit | MQ 连接、发布、消费与审计 |
| routes | ConnectionRegistry / RedisRouteStore | 实际连接登记、Redis 调用与回退 |
| transport | NettyWebSocketServer / NettyStompConnection | 接入 WebSocket、按连接处理帧 |
| transport | NettyWebSocketSession / WebSocketWriteGuard / NettyGatewayProperties | 适配 Spring 会话、限制写入、配置 |
| health | HealthController | GET /api/health |

### 3.3 前端文件分别在做什么

| 文件 | 对应用户看到的东西 |
| --- | --- |
| App.vue | 登录框、恢复登录、进入聊天 |
| views/ChatView.vue | 会话列表、消息区、输入框、发送状态、历史与重连 |
| views/FriendsPanel.vue | 搜索账号、申请、处理申请、好友列表 |
| views/GroupsPanel.vue | 建群、群详情、邀请、移除、退出、解散 |
| views/DevicesPanel.vue | 设备列表、撤销登录 |
| views/HealthView.vue | 健康接口展示 |
| api/auth.ts | 请求登录、当前身份、退出；生成浏览器设备标识 |
| api/chat.ts | 通用 HTTP 请求、消息数据类型、STOMP 实时连接 |
| api/friends.ts / groups.ts | 好友/群接口的前端调用 |
| api/conversationSync.ts | 合并消息、去重、连续位置、断线补齐 |
| api/localCache.ts | IndexedDB 持久快照、草稿、待确认消息、权限范围 |
| api/deviceAck.ts | 磁盘快照核对后发送设备 ACK |
| api/sessionScope.ts | 防止旧登录页面继续使用新身份的数据 |
| api/health.ts / style.css / main.ts | 健康请求、样式、挂载应用 |

### 3.4 数据库表与迁移，别只读 V1

Flyway 按 V1 到 V8 顺序执行迁移。V1 是最初形态，后面的 ALTER 会改变前面的表；最终结构要合起来看。

| 迁移 | 引入或扩展什么 |
| --- | --- |
| V1 | users、login_sessions |
| V2 | conversations、conversation_members、messages、websocket_tickets |
| V3 | friend_requests、friendships |
| V4 | 群名称、群主、群状态、成员状态、入群序号、成员版本 |
| V5 | devices、登录会话撤销与设备关联、公开登录实例编号 |
| V6 | device_sync_generations、device_sync_batches |
| V7 | outbox_events |
| V8 | MQ 投递字段、发布与消费审计表 |

### 3.5 哪些东西先别改

\`target\`、\`dist\`、\`node_modules\` 是产物或依赖，业务修改应回到 src。\`.tools/database.env\` 和 \`.tools/stack.env\` 是本机环境文件，学习时只需要知道它们由脚本读取，不要把密码内容放进截图或文档；保留它们有助于继续使用已有数据。docs 中的历史阶段记录用于追溯，README 与本次核对的源码更适合了解当前状态。
`)

chapter('04 先认识一条请求和几个代码符号', `
假设 Alice 是群主，Bob 是成员，Alice 想移除 Bob。你点击按钮后，并不是“按钮自己去删数据库”；实际是：

\`\`\`text
浏览器 GroupsPanel.vue
  -> api/groups.ts 构造 DELETE 请求
  -> api/chat.ts 的 request 发出 /api/... 请求
  -> GroupController.remove 接收
  -> AuthService.currentUser 从登录凭证确认操作者
  -> GroupService.remove 判断群主、目标成员
  -> GroupMapper.leave 执行 UPDATE
  -> MySQL 成员状态变成 REMOVED
  -> 返回 204，页面刷新群详情
\`\`\`

### 4.1 别急着背框架

| 代码 | 先按这句话理解 |
| --- | --- |
| @RestController | 这是处理网页 API 请求的 Java 类 |
| @RequestMapping("/api/groups") | 这个类处理的网址前缀 |
| @DeleteMapping("/{id}/members/{userId}") | DELETE 请求到这里，由下面的方法处理 |
| @PathVariable | 从网址里取群号和目标用户号 |
| @CookieValue | 从浏览器带来的 Cookie 中取登录凭证 |
| @RequestBody | 从请求正文 JSON 里取参数 |
| @Service | Spring 管理的业务对象 |
| @Mapper、@Select、@Update | MyBatis 按注解中的 SQL 读写数据库 |
| @Transactional | 通过 Spring 管理的调用进入事务，失败时相关 SQL 可一起回滚 |
| throw new ChatException(...) | 业务拒绝，带着可识别的原因返回 |
| #{group} | SQL 参数占位符，由 MyBatis 绑定，不是手工拼接 SQL 值 |
| var row = ... | Java 根据右侧值推断变量类型 |
| record | 简洁声明一组数据字段；row.ownerId() 是取字段值 |
| v-if | Vue 条件成立时才显示对应元素 |
| @click | 点击后执行某个前端函数 |
| await | 等异步请求结束后再继续这一段逻辑 |

### 4.2 几种最容易混淆的编号

| 编号 | 谁生成 | 例子和用途 |
| --- | --- | --- |
| conversationId | 数据库创建会话时生成 | 群聊 10；标识在哪聊天 |
| messageId / id | 数据库保存消息时生成 | 全局消息 956；接收合并和关联 |
| seq | 后端在某个会话中分配 | 群 10 的第 8 条；排序、分页、补齐 |
| clientMessageId | 浏览器发送前生成 | UUID；同一次发送重试必须沿用 |
| deviceId | 服务端设备登记 | 区分同一人的不同浏览器设备 |
| loginId | 每次登录实例 | 区分旧页面与新登录、隔离缓存 |
| membershipVersion | 成员身份变更时 | 重新入群后不再使用旧成员缓存和游标 |

两组字段都叫 id，并不代表同一个东西。阅读下面代码时先看方法参数：\`me\` 是操作者，\`group\` 是群号，\`user\` 是要操作的目标用户。**网页可以提交目标群号和目标成员号，但不能通过提交 me 来冒充群主。**
`)

let owner = requirement('R01', '只有群主能移除群成员（完整贯通示例）',
  '假设 Alice 的用户号是 1，Bob 是 2，群号是 10，群主是 Alice。这些数字是教学例子，不是要求你的数据库一定使用这些编号。Alice 可以移除 Bob；普通成员不能移除别人；群主也不能移除自己。',
  '',
  '下面把这一项拆成八步，先顺着读完，再去看后续更短的需求条目。',
  '用群主和普通成员分别进入同一个群的详情页：普通成员没有移除按钮；后端测试还会绕开按钮直接调用业务，验证权限依然被拒绝。')
owner += `
#### 第一步：页面知道“当前人是不是群主”
${line('frontend/src/views/GroupsPanel.vue', 'const owner = computed(')}
${line('frontend/src/views/GroupsPanel.vue', '<button v-if="owner && member.id !== userId"')}

\`props.userId\` 是当前人，\`detail.value.ownerId\` 是后端返回的群主号。相等时 owner 为 true。\`member.id !== userId\` 让群主自己的那一行不显示移除按钮。这一层负责页面操作体验；最终权限仍要由 Java 判断。

#### 第二步：点击确认后，前端调用删除成员接口
${line('frontend/src/views/GroupsPanel.vue', "if (kind === 'remove' && memberId)")}
${line('frontend/src/api/groups.ts', 'export const removeMember')}

例子会形成 \`DELETE /api/groups/10/members/2\`。\`DELETE\` 表达移除关系；接口名不意味着数据库一定执行 DELETE。这里的 \`/api/\` 由共用 request 函数补上。

#### 第三步：共用 request 把请求发给后端
${code('frontend/src/api/chat.ts', 'export async function request<T>', 'export const listConversations')}

\`fetch\` 是浏览器发请求；\`credentials: same-origin\` 携带本站 Cookie。\`X-Chat-Login\` 是页面登录实例编号，不是密码或凭证。响应失败时把后端 message 变成页面提示；204 表示成功但没有 JSON 正文。这里请求体可省略，群号和目标号已经在网址里。

#### 第四步：Controller 从 Cookie 确定操作者
${j('group/GroupController.java', '    @DeleteMapping', '    @PostMapping("/{id}/leave")')}
${jl('group/GroupController.java', 'private long me(String token)')}

\`id=10\`，\`userId=2\`；\`me(token)\` 调用 AuthService 确认当前登录者得到 1。Controller 最后等价于调用 \`groups.remove(1, 10, 2)\`。这句带具体数字的是解释，不是原文件里的硬编码。没有有效登录时，取 me 这一步就会失败。

#### 第五步：Service 做真正的群主判断
${j('group/GroupService.java', '    @Transactional\\n    public void remove', '    @Transactional\\n    public void leave')}
${j('group/GroupService.java', '    private GroupMapper.GroupRow requireMember', '    private void requireFriend')}

逐句看：

1. \`requireOwner(me, group)\` 先调用 \`requireMember\`，锁住群记录，确认群存在、群仍 ACTIVE、操作者仍是 ACTIVE 成员。非成员、已退出者、已解散群走“无权访问”。
2. \`row.ownerId() != me\`：数据库里群主号不是当前人，抛出 403 / GROUP_OWNER_REQUIRED。
3. \`user == row.ownerId()\`：即使当前人是群主，也不能移除群主本人，抛 OWNER_CANNOT_LEAVE。
4. \`memberStatus(group,user) != null\`：目标有成员记录才更新；目标从未入过群则不更新。
5. \`groups.leave(...,"REMOVED")\`：给成员关系改状态，保留记录。
6. \`@Transactional\`：从 Controller 经 Spring 管理的 Service 调用进入事务。读锁、权限检查和更新在事务内完成。它不会自动替你写群主判断；上面的 if 才是业务规则。

#### 第六步：Mapper 执行什么 SQL
${j('group/GroupMapper.java', '    @Select("SELECT id,group_name,owner_id,status,last_seq,create_payload_hash FROM conversations WHERE id=', '    // 创建者用户行')}
${j('group/GroupMapper.java', '    @Select("SELECT status FROM conversation_members', '    @Insert("""')}
${j('group/GroupMapper.java', '    @Update("UPDATE conversation_members SET status=', '    @Update("UPDATE conversations')}

\`FOR UPDATE\` 让本事务锁住选中的行；群操作和发送消息还会锁同一个会话行，使它们对当前权限的判断按顺序发生。最后执行的效果是：

| conversation_id | user_id | 原 status | 操作后 status |
| --- | --- | --- | --- |
| 10 | 2 | ACTIVE | REMOVED |

不是删除 Bob 用户，也不是删除所有群消息。后续查询和发送看到成员不再 ACTIVE，就拒绝这个群的访问。

#### 第七步：失败怎样变成用户能读的结果
${j('auth/ApiExceptionHandler.java', '    @ExceptionHandler(ChatException.class)', '    @ExceptionHandler({MethodArgumentNotValidException')}

Service 抛的 ChatException 在这里变成 HTTP 状态和 JSON。前端 request 再读取 message 显示在页面。普通在群成员越权移除返回 403；未登录返回 401；不属于该群或群已解散通常返回 404；群主移除自己是 400。不要把所有失败笼统说成 403。

#### 第八步：代码里怎样测试这条规则
${t('group/GroupIntegrationTest.java', '    @Test void onlyOwnerCanInviteRemoveOrDissolveAndOwnerCannotLeave()', '    @Test void newJoinHasSequenceBoundary')}

\`a\` 是测试群主，\`b/c\` 是成员，\`d\` 未入群。\`code(()->groups.remove(b,g,c),"GROUP_OWNER_REQUIRED")\` 的意思是“让 b 移除 c，必须得到指定错误”，不是网页操作截图。成功移除、移除后再加入、排队发送等情形还在本文件的 \`removedAndRejoinedMemberCannotReadOrReplayOldMessages\`、\`sendWaitingBehindRemovalChecksMembershipAfterAcquiringLock\` 等测试中检查。本轮没有重新跑这些业务测试。

到这里，你可以用自己的话复述：**页面控制谁能看到按钮；后端从凭证确定我是谁；业务层检查我是群主且目标不是群主；数据库把成员状态设为 REMOVED；以后的读写继续检查 ACTIVE 成员状态。**
`
chapter('05 你的例子：群主移除成员，从按钮一直读到 SQL', owner)

chapter('06 登录模块的小需求', [
requirement('R02', '账号密码正确才能登录，错误提示不区分账号是否存在',
 '用户输入 alice 与密码；不存在的账号和错误密码都显示“账号或密码错误”。',
 j('auth/AuthService.java', '        if (rawPassword.getBytes', '        byte[] bytes = new byte[32];') +
 j('auth/PasswordConfig.java', null, null),
 'users.findByUsername 查用户；BCrypt.matches 把输入与存储哈希比较。不存在账号也用 dummyHash 做一次比较，减小耗时差异。BCrypt 不是把数据库中的密码“解密回来”；强度参数是配置中的 12。密码另有 72 个 UTF-8 字节限制，中文或表情可能占多个字节。',
 '找 AuthService.login 的 if 分支，再看 PasswordConfig。网页分别输入不存在账号和错误密码，应得到同类提示。',
 `${authTest} 的 wrongPasswordAndUnknownAccountHaveSameError`),
requirement('R03', '登录后浏览器带凭证，数据库只保存凭证哈希',
 '登录成功后，再请求好友或会话不需要反复输入密码。',
 j('auth/AuthService.java', '        byte[] bytes = new byte[32];', '    public UserView currentUser') +
 j('auth/AuthController.java', '    private String cookie(', '    public record LoginRequest'),
 'SecureRandom 生成 32 字节，编码成 token；sessions.insert 收到的是 hashToken(token)。原 token 通过 HttpOnly、SameSite Strict、Path=/api 的 Cookie 交给浏览器，TTL 是 12 小时。当前本地 HTTP Cookie 没设 Secure；这不是公网 HTTPS 配置已经完成的证明。返回的 user 公开资料与 Cookie 凭证不是一回事。',
 '从 AuthController.login 的 Set-Cookie 看起；不要把 token 贴进文档或日志。',
 `${authTest} 的 loginMeLogoutRevokesServerSession`),
requirement('R04', '刷新页面时先向后端确认登录，过期或撤销的凭证不能继续用',
 '刷新后继续进入自己的聊天；过期后回到登录，不仅凭前端记住一个用户号就放行。',
 j('auth/AuthService.java', '    public UserView currentUser', '    private UserView view') +
 j('auth/SessionMapper.java', '    @Select("""', '    @Select("SELECT device_id'),
 'findUser 同时检查 token 哈希、过期时间、会话撤销和设备撤销，任何一项无效就查不到用户。currentUser 查不到就抛 NOT_LOGGED_IN。前端 App 恢复时调用 /api/auth/me；用户号和 loginId 无法代替 Cookie。',
 '对照前端 api/auth.ts 的 getCurrentUser 和 App.vue 的恢复登录逻辑。',
 `${authTest} 的 missingAndExpiredSessionsAreRejected`),
requirement('R05', '退出登录真正撤销服务端状态',
 '点击退出后，旧请求和该设备旧连接应不能继续聊天。',
 j('auth/AuthService.java', '    @Transactional(isolation=org.springframework.transaction.annotation.Isolation.READ_COMMITTED)\\n    public void logout', '    public java.util.List<DeviceView> listDevices') +
 j('auth/AuthController.java', '    @PostMapping("/logout")', '    private String cookie'),
 'auth.logout 先找到当前设备，再撤销该设备登录会话；Controller 同时把 Cookie 的存活时间改为 0。不是只在页面隐藏聊天框。其他设备单独保留，设备撤销细节在后文。',
 '退出后再访问 /api/auth/me 应未登录；无需手动删除数据库记录。',
 `${authTest} 的 loginMeLogoutRevokesServerSession；${deviceTest} 的 revocationInvalidatesCookieTicketsSendAndSyncButLeavesOtherDevice`),
requirement('R06', '输入不合法时给出可识别错误',
 '空账号、超长输入、非预期 JSON 不应直接变成数据库驱动报错。',
 j('auth/AuthController.java', '    public record LoginRequest', null) +
 j('auth/ApiExceptionHandler.java', '    @ExceptionHandler({MethodArgumentNotValidException', '    @ExceptionHandler({DataAccessException'),
 '@Valid 触发 DTO 上的 NotBlank、Pattern、Size。异常处理器把校验或 JSON 解析失败转为 400 / INVALID_INPUT。长度、格式校验与“你是否有权限做这件事”是两层，后者仍要查登录与成员身份。',
 '找 Controller 方法参数前的 @Valid；仅在 DTO 写注解而没有触发校验并不等于接口已经校验。',
 `${authTest} 的 validatesInputAndRejectsCrossSiteMutations`),
requirement('R07', '旧标签页不能无声借用同浏览器的新登录身份',
 '标签 A 登录 Alice，后来同一浏览器切换登录 Bob；旧 A 页的聊天请求应失效。',
 j('auth/AuthRequestFilter.java', '            String pageLogin=', '            if ("POST".equals') +
 code('frontend/src/api/sessionScope.ts', 'export function setLoginScope', null),
 '前端给 API 带公开 X-Chat-Login，过滤器把它与 Cookie 对应的 browser_state_id 比较；不一致返回 401。invalidateLogin 也核对预期 loginId，避免迟到的旧请求把新身份清掉。公开 loginId 是防混用范围编号，不能认证身份。',
 '看 DeviceIntegrationTest 中 stalePageCannotUseNewCookieAndDeviceNumberCannotReplaceCredential。',
 deviceTest),
requirement('R08', '项目的 POST API 拒绝不符合规则的来源',
 '聊天页面发出的 POST 带约定头；不被允许的 Origin 或缺少 fetch 头的 POST 被拒绝。',
 j('auth/AuthRequestFilter.java', '            if ("POST".equals', '        chain.doFilter'),
 '此分支只匹配 POST，检查 X-Requested-With 和允许 Origin；没有提供跨站 CORS 放行。不要把这段描述为所有 HTTP 方法都经过相同 POST 来源规则，DELETE 移除成员仍依靠登录、SameSite Cookie 和业务权限等机制。',
 '读 HttpOriginTest；本项说明当前明确存在的检查范围，不声称完成了全部安全审计。',
 fileLink(test + 'auth/HttpOriginTest.java')),
].join('\n'))

chapter('07 好友模块的小需求', [
requirement('R09', '按账号前缀搜索用户，排除自己，最多返回 20 个',
 '输入 bo 能找 bob；输入自己不会把自己列成可加好友对象。',
 j('friend/FriendService.java', '    public List<FriendDtos.SearchResult> search', '    public List<FriendDtos.RequestView> requests') +
 j('friend/FriendMapper.java', '    @Select("SELECT id, username, nickname FROM users WHERE id <>', '    @Select("SELECT u.id,'),
 '先限制前缀只能是 1–32 位字母数字下划线，再把 _ 转为 !_，因为 SQL LIKE 中 _ 原本表示任意单字符。SQL 用 LIKE prefix% 做前缀匹配、排除 me、LIMIT 20；不是全站昵称全文搜索。返回时补 FRIEND/OUTGOING/INCOMING/NONE 状态。',
 '搜索下划线账号时应按字面下划线匹配；结果里能看到已是好友或已有申请。',
 `${friendTest} 的 searchIsBoundAndSelfIsExcluded`),
requirement('R10', '不能加自己，也不能向不存在的人申请',
 '即使绕过页面直接调用后端，也必须验证两个用户号。',
 j('friend/FriendService.java', '    private void lockPair', '    private FriendDtos.RequestView view'),
 '相同号报 SELF_FRIENDSHIP，非正数报 INVALID_USER。按小号再大号锁用户，检查两人都存在；大家沿用同一加锁顺序，减少双方同时操作时交叉等待。apply 和 openDirect 都复用它。',
 '页面通常不会展示自己；测试和 lockPair 才展示绕过页面后的保护。',
 `${friendTest} 的 onlyRecipientMayDecideAndNonFriendsCannotCreateConversation`),
requirement('R11', '申请结果未知时用原编号重试，不重复创建',
 '点击申请网络超时，重试同一次申请应回到同一条记录；不能用同编号改成另一目标。',
 j('friend/FriendService.java', '    @Transactional\\n    public FriendDtos.RequestView apply', '    @Transactional\\n    public FriendDtos.RequestView respond'),
 'clientId 是这一申请的身份证。先锁住双方，再查 (me,clientId)；存在且目标相同返回原结果，目标不同报 REQUEST_ID_CONFLICT。数据库还有唯一约束兜底，前端会保留待确认申请的原编号。换新编号代表新操作，不是原操作重试。',
 '看 FriendMapper.byClientId 和 V3 的 uk_friend_requests_client。',
 `${friendTest} 的 originalRequestIdRetriesAndDifferentTargetConflicts、concurrentSameApplicationWritesOneRow`),
requirement('R12', '双方同一时间互相申请，只保留一条待处理申请',
 'Alice 申请 Bob，Bob 同时申请 Alice；系统不应直接自动成为好友，也不能堆两条相反待处理记录。',
 code('backend/src/main/resources/db/migration/V3__friends_and_requests.sql', '    pending_pair_key', '    INDEX idx_friend_requests_inbox'),
 '生成列把两人排序后变成 1:2；反向仍是 1:2。只有 PENDING 才生成该键，唯一约束使同一对人只能有一个待处理申请。接受或拒绝后键变 NULL，之后允许新的申请；Service 还会提前查 pending 并给出可读错误。',
 '阅读测试 simultaneousCrossApplicationsKeepOnePendingAndRequireExplicitAccept；不能把“互相申请”说成“自动同意”。',
 friendTest),
requirement('R13', '只有收到申请的人可以接受或拒绝，最终决定不能反复改',
 'Bob 收到 Alice 的申请，只能 Bob 决定；已经接受后不能再改为拒绝。',
 j('friend/FriendService.java', '    @Transactional\\n    public FriendDtos.RequestView respond', '    @Transactional\\n    public ChatDtos.ConversationView openDirect'),
 '先比较 toUserId 和 me，再按双方顺序锁用户，重新锁申请和核对接收者。相同决定重试直接返回；已非 PENDING 且决定不同就报冲突。初次接受会写两条方向相反的 friendship，和申请改 ACCEPTED 在一个事务内完成；拒绝则不写好友关系。',
 '画出 PENDING→ACCEPTED 或 PENDING→REJECTED 两条分支；没有 ACCEPTED→REJECTED。',
 `${friendTest} 的 acceptCreatesBothDirectionsOnceAndDecisionCannotChange、secondFriendshipInsertFailureRollsBackBothRelationsAndDecision`),
requirement('R14', '好友列表查询双向关系；只有互为好友才能发起单聊',
 '接受申请后双方好友页都有对方；陌生人不能只猜用户号就建立单聊。',
 j('friend/FriendMapper.java', '    @Select("SELECT u.id,', '    @Select("SELECT COUNT(*)') +
 j('friend/FriendService.java', '    @Transactional\\n    public ChatDtos.ConversationView openDirect', '        String pairKey'),
 'friendships 每一行描述“我列表中的一个好友”，接受时写 A→B 与 B→A。openDirect 同时验证两个方向，缺任一方向报 FRIENDSHIP_REQUIRED。申请记录和好友关系是两张表，PENDING 还不是好友。',
 'alice/bob 演示环境可能已有好友关系；要体验申请，选尚未建立关系的演示用户。已有数据并不保证初始为空。',
 `${friendTest} 的 onlyRecipientMayDecideAndNonFriendsCannotCreateConversation`),
requirement('R15', '同一对好友重复进入聊天，复用一个单聊会话',
 'Alice 先打开与 Bob 的聊天；Bob 再打开与 Alice 的聊天，两者应进入同一个 conversationId。',
 j('friend/FriendService.java', '        String pairKey', '        var partner') +
 jl('friend/FriendService.java', 'private static String pair'),
 'pair 排序为 min:max，先找 direct_pair_key，找不到才插会话及两条成员关系。lockPair 让这对人的创建串行，数据库唯一约束进一步保护。消息是挂在会话上的，重复点“发消息”不会生成许多相同对象的会话。',
 '对照 V2 的 uk_conversations_direct_pair 和 FriendIntegrationTest 的并发打开检查。',
 `${friendTest} 的 concurrentRepeatedAcceptAndConversationOpenAreUnique`),
].join('\n'))

chapter('08 群聊模块的其他小需求', [
requirement('R16', '创建有名称的群，自动加入群主和所选好友',
 '选择 1–49 名好友建群；群主自己自动加入，总人数最多 50。',
 j('group/GroupService.java', '        String name=', '        String hash=') +
 j('group/GroupService.java', '        for(long user:members) requireFriend', '    @Transactional\\n    public GroupDtos.Detail detail'),
 '群名 trim 后不能为空、最多 60 个 Java 字符单位、不能含控制字符。原始选择列表最多 49，TreeSet 去重并排序，不允许把自己放入选择列表。逐个验证互为好友，写 GROUP 会话、OWNER 成员、MEMBER 成员；事务失败时一起回滚。',
 '创建成功后到群详情看角色和人数。Java length 对部分表情按两个 UTF-16 单元计数，不应说成所有可见字符都只算一个。',
 `${groupTest} 的 validatesNameInitialMembersFriendshipAndRequestId、createFailureRollsBackConversationAndAllMemberships`),
requirement('R17', '建群原编号重试返回原群，不能偷偷修改群名或成员',
 '网络结果未知时点“原编号重试建群”；同请求号不生成第二个群。',
 j('group/GroupService.java', '        String hash=', '        for(long user:members) requireFriend'),
 '创建者用户行锁使同一人的并发请求串行；把规范化群名与去重排序后的成员做哈希。旧编号的哈希相同返回旧群，不同报 CREATE_REQUEST_CONFLICT。相同群名本身不表示重复，不同编号可以创建同名群。',
 '看页面 pending 和 sessionStorage 保存建群参数，失败后保留原编号；GroupIntegrationTest 会换成员顺序验证仍复用。',
 `${groupTest} 的 createsOwnerAndMembersWithIdempotentCanonicalPayload、concurrentCreateRetriesHaveOneGroup`),
requirement('R18', '只有当前群成员能看群详情和成员列表',
 '外人知道群号，也不能查看群名称、成员和群主资料。',
 j('group/GroupService.java', '    @Transactional\\n    public GroupDtos.Detail detail', '    @Transactional\\n    public GroupDtos.Detail invite') +
 j('group/GroupMapper.java', '    @Select("SELECT u.id,u.username', '    @Update("UPDATE conversation_members'),
 'detail 先 requireMember，再 detailOf 查询成员。members SQL 只列 ACTIVE 成员；已被移除的人不在当前列表。前面 requireMember 同时限制 ACTIVE 群和 ACTIVE 操作者。',
 '用未入群用户请求该群详情应 404；群成员看到的是有效成员而不是完整离退群档案。',
 `${groupTest} 的 createsOwnerAndMembersWithIdempotentCanonicalPayload、httpAuthenticationAndOwnershipAreEnforced`),
requirement('R19', '只有群主能邀请自己的好友，群满 50 人不能继续加',
 '群主可以加自己的好友；成员不能邀请；群主不能随意添加陌生人。',
 j('group/GroupService.java', '    @Transactional\\n    public GroupDtos.Detail invite', '    @Transactional\\n    public void remove') +
 j('group/GroupService.java', '    private void requireFriend', '    private ChatDtos.ConversationView conversation'),
 '先 requireOwner，再拒绝邀请自己，再 requireFriend 验证双方关系。目标非 ACTIVE 时才检查人数和执行 join；对已经在群的成员重复邀请不会重置其入群边界。人数判断在锁住群行的同一事务，避免多人同时检查都小于 50 后一起加入超员。',
 '前端禁用不是唯一保护，直接调用 Service 也检查上限。',
 `${groupTest} 的 onlyOwnerCanInviteRemoveOrDissolveAndOwnerCannotLeave、concurrentInvitesRespectFiftyPersonLimitAndDuplicateAtLimitWorks`),
requirement('R20', '新入群或重新入群只能看本次加入后的消息',
 '群已有 100 条时邀请 Bob；Bob 从第 101 条开始可见，退群再加入也不能用旧身份读取更早消息。',
 j('group/GroupMapper.java', '    @Insert("""', '    @Select("SELECT COUNT(*)') +
 jl('chat/ChatMapper.java', '@Select("SELECT COUNT(*) > 0 FROM conversations c JOIN conversation_members'),
 'invite 传 row.lastSeq()+1 作为 joined_seq。首次插入使用这个边界；原成员重入时 upsert 设 ACTIVE、更新 joined_seq 并把 membership_version 加一。历史/补齐 SQL 以及 canRead 都比较消息 seq 与 joined_seq。SQL 的 #{seq} >= m.joined_seq 就是这条业务边界。',
 '如果入群前一条“旧消息”、入群后一条“新消息”，该新成员历史里只能得到新消息。该规则是项目选择的产品行为，不是所有聊天软件都必须这样。',
 `${groupTest} 的 newJoinHasSequenceBoundaryAndRepeatedInviteDoesNotResetIt、removedAndRejoinedMemberCannotReadOrReplayOldMessages`),
requirement('R21', '普通成员可退出；群主不能直接退出或移除自己',
 '普通成员主动退出后失去群访问；群主需解散群，当前没有转让群主流程。',
 j('group/GroupService.java', '    @Transactional\\n    public void leave', '    @Transactional\\n    public void dissolve'),
 '先锁群且确认 ACTIVE；ownerId==me 报 OWNER_CANNOT_LEAVE。存在成员记录且 ACTIVE 时改 LEFT。已有非 ACTIVE 成员重复退出不会再次改状态，未知成员报找不到。退出保留关系行和原消息。',
 '区分 LEFT（自己退出）与 REMOVED（群主移除），两者都会使 ACTIVE 权限检查失败。',
 `${groupTest} 的 exitRejoinAndDissolvePreserveRowsButRevokeAccess`),
requirement('R22', '只有群主能解散群，解散后所有人不能继续访问',
 '群主确认解散；不需要逐条物理删除消息才能阻止后续读写。',
 j('group/GroupService.java', '    @Transactional\\n    public void dissolve', '    private GroupMapper.GroupRow requireMember') +
 j('group/GroupMapper.java', '    @Update("UPDATE conversations', '    record GroupRow'),
 '检查 ownerId，非群主走不存在/无权访问的 404；ACTIVE 改 DISSOLVED，重复群主解散不会重复修改。所有会话读写查询都检查会话 ACTIVE，所以一处状态改变就撤销群入口。保留旧行不代表用户仍可通过接口读到。',
 '普通成员看不到解散按钮，绕过按钮也过不了后端；看测试中 dissolve 的错误码与 remove 不同。',
 `${groupTest} 的 onlyOwnerCanInviteRemoveOrDissolveAndOwnerCannotLeave、exitRejoinAndDissolvePreserveRowsButRevokeAccess`),
].join('\n'))

chapter('09 单聊群聊共用的消息小需求', [
requirement('R23', '列表只展示当前有权限的单聊和群聊',
 '一个用户不能把别人的会话加入自己的列表；已退出群不继续列出。',
 j('chat/ChatMapper.java', '    @Select("""', '    @Select("SELECT COUNT(*) > 0 FROM conversation_members'),
 '从 conversations 连接当前人的 conversation_members；WHERE 要求群/会话及成员都 ACTIVE。DIRECT 才连接另一方用户取得昵称，GROUP 使用群名和 ownerId。同一套列表模型支持两种会话。',
 '顺着 ChatController→ChatService.conversations→findConversations 看返回结构。',
 `${chatTest} 的 membersOnlyAndUnauthenticatedHttpRejected；${groupTest} 的 exitRejoinAndDissolvePreserveRowsButRevokeAccess`),
requirement('R24', '真正发送者来自已认证连接，撤销后的排队发送不能再保存',
 '用户不能在消息 JSON 里随意填一个 senderId 冒充他人；设备被撤销后旧连接也不能继续写。',
 j('chat/ChatSocketController.java', '    private void process', '    @MessageExceptionHandler') +
 j('chat/ChatService.java', '    @Transactional\\n    public StoredMessage sendAuthenticated', '    public List<ChatDtos.ConversationView> conversations'),
 '发送入口使用 STOMP Principal；再核对 SocketUser 中的登录会话哈希和 userId。锁会话登录行后检查数据库有效性，使撤销与排队发送按顺序处理。服务端不采纳前端声称的发送者号。',
 '对照 ChatDtos.SendMessageRequest 的字段，它携带会话号、clientMessageId 和正文，不携带决定身份的 senderId。',
 `${chatTest} 的 savesActualSenderAndLoadsHistoryInSequence；${deviceTest} 的 sendQueuedBehindRevocationCannotSave`),
requirement('R25', '空白消息、超长消息、无效请求号不入库',
 '直接发空格或超过 2000 个 Java 字符单位的正文应失败，消息序号不消耗。',
 j('chat/ChatService.java', '        if (request.clientMessageId()', '        String payloadHash'),
 'Service 在更新 seq 前先检查。clientMessageId 当前是 36 位十六进制字符/连字符的宽松格式校验，不能夸大成严格解析 UUID。浏览器输入框也有限制，但后端校验才限制绕过页面的请求。',
 '测试 invalidMessagesDoNotAdvanceSequence 检查拒绝后 last_seq 未增加。',
 chatTest),
requirement('R26', '同一会话消息按 seq 排序，不同人同时发也不撞号',
 '同一个群的下一条消息序号只能是 last_seq+1。',
 jl('chat/ChatMapper.java', '@Select("SELECT last_seq FROM conversations WHERE id=#{conversationId} FOR UPDATE")') +
 j('chat/ChatService.java', '        long seq = lastSeq + 1;', '        ChatMapper.MessageRow saved'),
 'send 前面已拿 lockLastSeq 的 FOR UPDATE 锁；在同一事务里读旧值、加一、更新、插消息。另一条发送等前一事务结束再取号。数据库还有 (conversation_id,seq) 唯一约束。热点会话会因此串行，这一设计并不证明高吞吐目标已达成。',
 '在同一群发送多条，看 seq 连续；不能拿全局 messageId 的差值判断此群有无缺消息。',
 `${chatTest} 的 savesActualSenderAndLoadsHistoryInSequence、concurrentRetriesStillWriteOneMessage`),
requirement('R27', '原编号重复发送只保存一条；改正文或改会话必须冲突',
 'Alice 的消息保存后回执丢了，用原 clientMessageId 和原内容重试应得到原 messageId。',
 j('chat/ChatService.java', '        ChatMapper.MessageRow previous', '        long seq = lastSeq + 1;') +
 code('backend/src/main/resources/db/migration/V2__direct_conversation_messages.sql', '    CONSTRAINT uk_messages_conversation_seq', '    CONSTRAINT fk_messages_conversation'),
 '以 (senderId,clientMessageId) 查旧行；比较 conversationId 和正文哈希，不一致报 CLIENT_MESSAGE_ID_CONFLICT；一致且仍可读就返回旧消息，不再分配 seq，不再插 Outbox。唯一约束兜住并发。messageId 防接收重复，clientMessageId 防发送重复，两者用途不同。',
 '同编号同内容重试得到同条；改任一内容或目标会话得到冲突。',
 `${chatTest} 的 repeatedClientIdReturnsSameRowAndConflictingContentFails、concurrentRetriesStillWriteOneMessage`),
requirement('R28', '历史按游标向前翻页，页面内从旧到新显示',
 '先看最新 50 条，点击加载更早消息时只取当前最早 seq 以前的消息。',
 j('chat/ChatService.java', '    @Transactional\\n    public ChatDtos.MessagePage history', '    @Transactional\\n    public ChatDtos.SyncPage sync') +
 j('chat/ChatMapper.java', '    @Select("""\\n        SELECT m.id, m.conversation_id, m.seq, m.sender_id, u.username AS sender_username,\\n               u.nickname AS sender_nickname, m.client_message_id, m.payload_hash, m.content, m.created_at\\n        FROM messages m JOIN users u ON u.id=m.sender_id\\n        JOIN conversation_members cm ON cm.conversation_id=m.conversation_id AND cm.user_id=#{userId}\\n        JOIN conversations c ON c.id=m.conversation_id\\n        WHERE m.conversation_id=#{conversationId} AND m.seq <', '    @Select("SELECT COUNT(*) > 0 FROM conversations c'),
 'SQL 按 seq DESC 找更早记录，用 limit+1 判断是否还有下一页，响应前把本页排成 ASC；返回最早 seq 作下一次 beforeSeq。limit 会夹到 1–100。不是 OFFSET 页码分页，后来新消息到达不改变旧游标界限。SQL 同时限制 ACTIVE 与 joined_seq。',
 '打开超过 50 条的会话加载两页；核对边界无重复。消息较少时看不到加载入口是正常情况。',
 `${chatTest} 的 historyPagesHaveNoOverlap、threeHistoryPagesAreCompleteEvenWhenNewMessagesArrive`),
requirement('R29', '非成员不能读取或发送群消息；入群边界继续约束读操作',
 '猜到 conversationId 或旧 messageId，也不能绕过成员检查。',
 jl('chat/ChatMapper.java', '@Select("SELECT COUNT(*) > 0 FROM conversation_members m') +
 jl('chat/ChatMapper.java', '@Select("SELECT COUNT(*) > 0 FROM conversations c JOIN conversation_members') +
 j('chat/ChatService.java', '    private void requireMember', '    private String payloadHash'),
 'isMember 要求会话与成员都 ACTIVE，canRead 在此基础上要求目标 seq≥joined_seq。send、history、sync 都先检查，实际 SQL 又限制可见范围。群移除、退出、解散后，下一次校验不再通过。不能只靠网页把按钮隐藏。',
 '将本项与 R01 的状态更新一起看：改 REMOVED 之后，isMember 的 ACTIVE 条件就不成立。',
 `${chatTest} 的 membersOnlyAndUnauthenticatedHttpRejected；${groupTest} 的 removedAndRejoinedMemberCannotReadOrReplayOldMessages`),
requirement('R30', '“已保存”回执与“设备收到”是不同的状态',
 '发送方收到 SAVED，只能说明服务端数据库事务已保存，不能当作对方已读。',
 j('chat/ChatSocketController.java', '        ChatService.StoredMessage saved', '    @MessageExceptionHandler'),
 '调用 chats.sendAuthenticated 正常返回后，Spring 事务边界已完成，Controller 才发 SendReceipt。实时消息广播由 Outbox 后台负责，不在这里直接对所有成员发。对方设备的 ACK 是后面另一套协议，用户已读功能尚未实现。',
 '在 ChatView.receiptReceived 看发送状态如何改变，别把 SAVED 文案改成“对方已读”。',
 `${outboxTest} 的 confirmedPublicationDoesNotPretendConsumptionOrDeviceAck`),
].join('\n'))

chapter('10 发送界面中的三个小需求', [
requirement('R31', '发送前保留正文与原请求号，超时后提示结果未知',
 '点击发送后连接可能断开，页面保留原文，不能直接断言“肯定没保存”。',
 code('frontend/src/views/ChatView.vue', 'async function sendMessage()', 'async function signOut()') +
 code('frontend/src/views/ChatView.vue', 'function transmit(', 'async function sendMessage()'),
 'sendMessage 创建 UUID，先把待发送对象加入 outgoing，并尝试 persist，再 transmit。8 秒没确认标 unknown；publish 抛错也保守标 unknown。同一待确认对象重试继续使用原 clientMessageId。存储失败时明确降级为内存，不假装已落盘。',
 '读 transmit 与模板“原编号重试”的绑定；在测试环境模拟断线，观察原文仍在待确认列表。',
 fileLink('frontend/tests/stage2.mjs') + '、' + fileLink('frontend/tests/stage7a.mjs')),
requirement('R32', '切换会话分别保存草稿，重新入群不复用旧成员草稿',
 '给 Bob 的半句话切到 Carol 后不能串过去；同一个群重新加入后不用旧身份草稿。',
 code('frontend/src/views/ChatView.vue', 'function draftKey(', 'function currentMembership('),
 '普通单聊按会话号分草稿，群聊用 conversationId:membershipVersion。监听输入更新对应草稿；持久保存由 persist 和 LocalCache.saveUI 处理。切会话 selectConversation 恢复对应值；成员版本变化时 reconcileMemberships 清旧版本。',
 '写两份未发送草稿，来回切换；对照 selectConversation 的 draft.value 赋值。',
 fileLink('frontend/tests/stage6a.mjs') + '、' + fileLink('frontend/tests/stage7a.mjs')),
requirement('R33', '加载旧消息时尽量保留阅读位置，迟到响应不覆盖新会话',
 '读到一半加载更早历史，页面不应突然跳到底；用户切去另一个会话时旧请求不能盖过新内容。',
 code('frontend/src/views/ChatView.vue', 'async function loadOlder()', 'function transmit('),
 '先记录 selectionVersion 和会话，响应后核对仍是当前选择与缓存。找当前可见消息元素作为 anchor；合并历史、等待 DOM 更新后，按锚点 top 的变化修正 scrollTop。该功能是前端布局与异步响应管理，不是 SQL 排序自动完成的。',
 '在足够长的历史里滚动、加载，核对当前阅读消息位置；再快速切换会话。',
 fileLink('frontend/tests/stage2.mjs')),
].join('\n'))

chapter('11 断线补齐的小需求', [
requirement('R34', '重连后按连续位置分页补齐，固定本轮上界',
 '本地已有到 100，断线期间产生 101–180；重连后分页取回这些消息。',
 j('chat/ChatService.java', '    @Transactional\\n    public ChatDtos.SyncPage sync', '    @Transactional\\n    public StoredMessage send'),
 'afterSeq 是已连续持有的位置，throughSeq 是本轮终点，首轮不传时捕获当前 last。后续页沿用上界，否则群里一直有人说话就可能永远追不上。每页重新验成员和版本，SQL 用 (after,through]。最多 100 条/页，前端请求 50。',
 '用 100→180 的例子推导：第一批 101–150，第二批 151–180；若此时又有 181，下一轮再补。',
 `${syncTest} 的 fixedUpperBoundPagesMatchDatabaseEvenWithConcurrentNewMessages`),
requirement('R35', '乱序或重复收到实时消息时合并去重，不能跳过缺口',
 '当前连续到 100，实时先收到 105；不能直接把游标改成 105，漏掉 101–104。',
 code('frontend/src/api/conversationSync.ts', '  merge(cache:', '  async sync('),
 'Map 以数据库 message.id 合并，再按 seq 的 BigInt 排序。cursor 只在 next+1 存在时一步步前进。收到 105 可以展示到集合中，但连续位置仍 100，后续 sync 从 100 补。BigInt 与字符串避免 Java BIGINT 在普通 JS Number 中丢精度。',
 '把重复 messageId 和有缺口的 seq 带入代码手工推演；不要直接在真实数据库删消息练习。',
 fileLink('frontend/tests/stage6a.mjs')),
requirement('R36', '第一次打开只取最新一页作为基线，旧历史按需加载',
 '一个群有一万条消息，新设备不必先下载一万条才能显示最近聊天。',
 code('frontend/src/api/conversationSync.ts', '      if (cache.cursor === null)', '      let upper:'),
 'listMessages 返回最新页及同一事务快照的 snapshotSeq。最新页第一条前一位是 baseline，cursor 先建立到 snapshotSeq，再处理更晚的实时数据。首屏之前是有意没下载的旧历史；加载旧历史使用另一套 beforeSeq，不要求首次把全部历史存到浏览器。',
 '找 cache.baselineSeq 与 cache.cursor 的不同用途；“没缓存远古历史”不等于“断线补齐丢消息”。',
 `${syncTest} 的 latestPageSnapshotIsBaselineAndOlderHistoryIsIndependent`),
requirement('R37', '成员版本改变或失去权限时，停止旧同步并移除旧缓存入口',
 '被移除后重新加入同一群，旧请求响应和旧游标不能沿用为新成员身份。',
 code('frontend/src/api/conversationSync.ts', '  ensure(conversation:', '  restore(snapshots:') +
 code('frontend/src/api/conversationSync.ts', '  remove(id:', '  dispose()'),
 'ensure 发现版本变化就 remove；remove 中 abort 在途请求并调用 retired 清理该版本。sync 响应也比对 membershipVersion，401/404 或 MEMBERSHIP_CHANGED 会停止旧路径。后端仍有 R34 的版本核验，前端不能通过不更新页面保留旧权限。',
 '看 SyncIntegrationTest 的重入版本测试和前端 catch 分支。',
 `${syncTest} 的 rejoiningRejectsOldVersionAndCannotReadOldMessagesWithForgedCursor、syncWaitingBehindRemovalChecksNewPermissions`),
].join('\n'))

chapter('12 本地缓存的小需求', [
requirement('R38', '消息、草稿和待确认内容可以在浏览器重新打开后恢复',
 '同一次有效登录重新打开页面，恢复已经保存的会话快照、草稿和待确认消息。',
 code('frontend/src/api/localCache.ts', '// 不存凭证。', 'type Saved =') +
 code('frontend/src/api/localCache.ts', 'export const identityKey', 'let opening:'),
 'IndexedDB 有 scopes/grants/conversations/ui 四类存储。scope 含 userId、deviceId、loginId，会话再带成员版本，不把所有账号缓存混在一个固定数组。保存的是业务数据和公开编号；登录凭证仍是 HttpOnly Cookie，不写进 IndexedDB。',
 '看 LocalCache.reconcile 恢复 snapshots/drafts/outgoing 的分支；浏览器删除站点数据后旧缓存自然不在，需重新取。',
 fileLink('frontend/tests/stage7a.mjs')),
requirement('R39', '恢复缓存之前先向服务器确认当前身份和会话权限',
 '缓存里有某个群的旧消息，若已被踢出，不应登录恢复时先闪出旧群内容。',
 code('frontend/src/views/ChatView.vue', 'async function loadConversation()', 'async function reconnect()'),
 'App 已完成 /auth/me；ChatView 再取当前 conversations 和成员版本，成功后才 reconcile、restore 持久数据。服务器权限确认失败时暂不展示持久缓存。因此当前不是完全离线冷启动也能浏览全部旧聊天的产品。',
 '把加载顺序读成“先登录确认→会话确认→缓存恢复”，不能调换成先展示再检查。',
 fileLink('frontend/tests/stage7b.mjs')),
requirement('R40', '本地事务真正完成后，才把消息算作持久保存',
 'IndexedDB 的一次 put 成功，后续事务仍可能中止；不能提前 ACK。',
 code('frontend/src/api/localCache.ts', '// 所有写事务都包含', 'type CacheEvent'),
 'transaction 创建 readwrite 严格持久偏好的事务；tx.oncomplete 才 resolve，tx.onabort reject。put 的 request success 不等于整个事务成功。saveSnapshot 把消息与连续游标放同一记录提交，返回成功游标后 ChatView 才更新 durableCursor 并触发设备确认。',
 '看 saveSnapshot 的 put 和 ChatView.saveCache 的 await；不要只看一个 onsuccess。',
 fileLink('frontend/tests/stage7b.mjs') + '、' + fileLink('frontend/tests/stage7c.mjs')),
requirement('R41', '存储失败时提示降级，不推进持久游标',
 '磁盘空间不足、浏览器不支持或事务中止时，当前页面仍可用内存聊天，但需明确提示。',
 code('frontend/src/api/localCache.ts', '  private failure(', '  dispose()') +
 code('frontend/src/api/localCache.ts', '    } catch (error) { this.failure(error); return null }', '  async saveUI('),
 'failure 显示“本地缓存未保存”与内存降级；saveSnapshot 失败返回 null，durableCursor 不提前。committed 只读取已提交并通过有效性核对的快照。保存失败后的内容不能宣传为刷新一定不会丢失，页面提供重试本地保存。',
 '看 stage7c 的事务中止场景，核对消息存在于内存但没有提交就不发推进 ACK。',
 fileLink('frontend/tests/stage7c.mjs')),
requirement('R42', '退出、撤权后，迟到写入和其他标签页不能把旧缓存复活',
 '页面旧请求还没结束时退出，不能在清理后又把旧消息写回来。',
 code('frontend/src/api/localCache.ts', 'export async function clearPersistentCache', 'export function continuous') +
 code('frontend/src/api/localCache.ts', '  private guard(', '  async saveSnapshot'),
 '清理先在 scopes 写 closed 墓碑，再删内容；所有写事务都包含 scopes/grants，guard 检查 closed、active、成员版本、缓存代次。旧写即使随后到达也不能重新授权。BroadcastChannel 通知其他页复查或退出，广播本身不授予权限。',
 '查 retire 对旧成员版本设 inactive；墓碑不是物理文件，而是保留的“这个范围已失效”状态。',
 fileLink('frontend/tests/stage7b.mjs')),
].join('\n'))

chapter('13 多设备与设备 ACK 的小需求', [
requirement('R43', '同一账号的不同浏览器设备可以并存，同一设备重登使旧登录失效',
 'Alice 在 Edge 和 Chrome 登录时各有设备；Edge 重登不能覆盖 Chrome 的路由。',
 code('frontend/src/api/auth.ts', 'export async function login(', 'export async function logout') +
 j('auth/DeviceMapper.java', '    @Insert("""', '    @Select("SELECT id FROM devices WHERE user_id='),
 '浏览器 localStorage 保留 clientDeviceKey，服务端按 (userId,clientDeviceKey) 登记设备；同设备重登复用设备并撤销该设备旧 sessions，再创建新的 loginId。不同浏览器存储独立，设备不同。两个同源普通标签通常共享设备号和 Cookie，不算两个独立设备；不能把它当硬件不可伪造身份证。',
 '分别用 Edge、Chrome 登录同一账号看设备页；本轮没有替你执行登录操作。',
 `${deviceTest} 的 isolatedLoginsAndDeviceListingAreOwned、reloginReusesOnlyOwnedDeviceAndRotatesBrowserState`),
requirement('R44', '可以查看自己的设备，并撤销其中一个设备',
 'Alice 能让自己另一台设备退出，不能撤销 Bob 的设备。',
 j('auth/AuthService.java', '    public java.util.List<DeviceView> listDevices', '    public record DeviceView'),
 'listDevices 只查当前 user；revokeDevice 先 lockOwned(deviceId,userId)，不属于自己返回 404；标撤销并撤销该设备 sessions，事务提交后连接监听事件关闭旧连接。ACTIVE/REVOKED/EXPIRED 是登录授权状态，不是毫秒级 socket 在线状态。',
 '对照 ChatSocketAuthorization.revoked 的 @TransactionalEventListener：事务回滚时不应误踢设备。',
 `${deviceTest} 的 revocationInvalidatesCookieTicketsSendAndSyncButLeavesOtherDevice、rolledBackRevocationKeepsCredentialsValid`),
requirement('R45', '设备 ACK 只能确认服务器发过的完整批次，进度不能倒退',
 '不能让客户端随口报“我已经收到第 10000 条”就被服务端相信。',
 j('chat/DeviceSyncService.java', '    public Progress ack(', '    private ChatException error') +
 jl('chat/DeviceSyncMapper.java', '@Update("UPDATE device_sync_generations SET ack_seq=GREATEST'),
 'context 重查登录、设备关联、群成员和版本；require 重查 generation；batch 必须属于本代次，throughSeq 必须等于批次终点，fromSeq 不得跨过已确认位置。SQL 用 GREATEST 防重试或迟到 ACK 把进度往回写。设备 ACK 是持久处理声明，不是用户阅读证明。',
 '看盗用 generation、batchId 仍被拒绝的测试；公开编号不是凭证。',
 `${ackTest} 的 repeatedDelayedAndConcurrentAcksNeverRegressOrSkipUnissuedRanges、stolenGenerationBatchAndConversationAreNotCredentials`),
requirement('R46', 'ACK 前逐条对照已提交本地快照，缺一条就先等待补齐',
 '本地最大 seq 看起来很大但中间缺了消息，不应确认整个批次。',
 code('frontend/src/api/deviceAck.ts', '      for (;;) {', '    } catch (error)'),
 '每次 await cache.committed；用 seq→messageId 映射核对 batch.messages 的每一条。要求 batch.toSeq 不超过本地连续 cursor。请求失败保留同一个 pending 批次供重试，成功才删除。内存里收到或显示过不足以调用推进 ACK。',
 '用本地有 101、103、缺 102 的例子推演 present 检查和连续 cursor。',
 fileLink('frontend/tests/stage7c.mjs') + '；' + ackTest),
requirement('R47', '本地缓存丢失时建立新代次，不能直接采用旧服务端进度',
 '清浏览器缓存后服务器还记着 ACK 到 500，新页面不能假装本地也有 1–500。',
 j('chat/DeviceSyncService.java', '    public Delivery initialize(', '    private Delivery delivery'),
 'generation 绑定用户、设备、login、会话、成员版本。初始化用 expectedGeneration 比较并交换，防旧请求覆盖新代次；最新 50 条决定服务端初始 baseline，不让客户端任意指定很大的起点。前端即便发现服务端 ACK 更靠后，也不推进缺数据的本地 cursor。',
 '读 DeviceAck.confirm 中“服务端领先也不用于推进本地 cursor”的分支。',
 `${ackTest} 的 newGenerationRetiresOldAndCompareAndSwapRejectsLateInitialization`),
].join('\n'))

chapter('14 可靠投递 Outbox 的小需求', [
requirement('R48', '消息和待投递事件在同一个 MySQL 事务写入',
 '不能消息已经入库却完全没有投递任务，也不能有任务却没有消息。',
 j('chat/ChatService.java', '        ChatMapper.MessageRow saved', '    private void requireMember'),
 'send 上有 @Transactional，insertMessage 和 outbox.insert 使用同一个数据库事务。事件插入失败使前面的消息及 seq 更新回滚；原编号重试走旧消息分支不会再插事件。这是 MySQL 本地事务，尚未把 MQ 发送纳入同一个原子事务。',
 '看 OutboxIntegrationTest 注入事件插入异常后检查消息数和 last_seq 都回滚。',
 `${outboxTest} 的 messageAndEventCommitTogetherAndActuallyRollbackTogether、eventInsertFailureRollsBackAlreadyInsertedMessageAndSequence`),
requirement('R49', '后台领取任务时有租约，多线程不能同时拥有同一个任务',
 '4 个发布线程并行扫描，已经被一个线程锁住的任务让别人先跳过。',
 j('outbox/OutboxMapper.java', '    @Select("""', `    @Update("""\n        UPDATE outbox_events SET status='FAILED'`) +
 j('outbox/OutboxQueue.java', '    // 此短事务', '    public boolean owns('),
 'FOR UPDATE SKIP LOCKED 在短事务中挑任务；状态改 PROCESSING、attempts+1、保存随机 lease_token 和到期时间，事务结束后才做网络调用。默认租约 15 秒。过期 PROCESSING 可重新领取，避免进程退出后永久挂住。',
 '读 claim 与 dispatch 是不同方法，SQL 行锁不会一直跨着 MQ 网络调用。',
 `${outboxTest} 的 concurrentClaimsHaveOneOwnerAndExpiredLeaseFencesBothOldSuccessAndFailure`),
requirement('R50', '旧任务持有者不能覆盖新领取者的成功或失败状态',
 'A 卡住后租约过期，B 重新领取；A 恢复时不能把 B 的任务乱改。',
 j('outbox/OutboxMapper.java', `    @Update("""\n        UPDATE outbox_events SET status='PUBLISHED'`, '    @Select("""\\n        SELECT COUNT(*)>0'),
 'UPDATE 的 WHERE 同时检查 id、PROCESSING、lease_token 相同、租约未到期；任一不符更新 0 行。令牌限制旧线程回写，不保证网络中的旧 MQ 发送永远不会发生，系统仍需允许重复传播并去重。',
 '测试让租约实际到期后再回写旧 success/fail，两者都应被拒绝。',
 outboxTest),
requirement('R51', '投递失败退避重试，达到上限保留 FAILED',
 'MQ 暂时不可用时别丢任务，也别无限密集重试。',
 j('outbox/OutboxQueue.java', '    public boolean fail(', null),
 '失败后按 attempts 计算指数退避：默认基数 1 秒，延迟上限 30 秒，最大 5 次尝试。达到上限变 FAILED 并保留可排查原因，后续需要显式运维重放。错误原因不直接复制消息正文、凭证或驱动异常内容。',
 '查看默认参数在构造方法；不要把 FAILED 误读成消息从数据库被删除。',
 `${outboxTest} 的 retryUsesRealDatabaseScheduleCapsDelayAndRetainsTerminalFailure、legacyCompletedIsNotRepublishedAndFailedRequiresExplicitReplay`),
requirement('R52', '发布线程忙时不提前领取并堆积一批租约任务',
 '工作线程都忙时，不应继续领取许多任务排本地队列，让租约还没发送就过期。',
 j('outbox/OutboxWorker.java', '        this.publishers=new ThreadPoolExecutor', '    public int activePublishers()'),
 '固定线程数加 SynchronousQueue 不缓存额外任务；poll 提交失败就结束本轮。有可用 worker 才在 drain 内 claim，每个 drain 最多处理 20 个。默认 poll 25ms、发布线程 4 个，参数不是已达到某个吞吐数字的证明。',
 '看 OutboxDispatchCapacityTest 在发布器忙时核对没有额外 claim。',
 fileLink(test + 'outbox/OutboxDispatchCapacityTest.java')),
].join('\n'))

chapter('15 RocketMQ 与实时接收的小需求', [
requirement('R53', 'MQ 只传事件身份，SEND_OK 才算已发布',
 'Outbox 向 MQ 发通知，不能未收到正确确认就标 PUBLISHED。',
 j('mq/RocketMqTransport.java', '    public String publish(', '    private ConsumeConcurrentlyStatus consume'),
 'Envelope 携带版本、eventId、messageId；正文仍以 MySQL 为准。同步 send 仅接受 SEND_OK，然后由 Worker 回写发布状态。消息 key 中有 outbox 编号便于关联，但 RocketMQ 的 key 本身不是通用自动去重承诺。PUBLISHED 只证明发布确认，不代表设备收到。',
 '对照 OutboxWorker.dispatch 中 publish→audit→queue.complete 的顺序。',
 `${outboxTest} 的 unknownPublicationConfirmationRetainsPendingAndAuditWithoutMarkingPublished`),
requirement('R54', '消费者重查真实消息和当前接收权限，失败要求重投',
 'MQ 通知可能重复或迟到；被移除的人不能因为旧通知仍被推送群消息。',
 j('mq/RocketMqTransport.java', '            var body=json.readValue', '            String fault=') +
 j('mq/RocketMqTransport.java', '            int users=publisher.publish', '    private void awaitFaultCleared') +
 j('outbox/OutboxPublisher.java', '    public int publish(', null),
 '检查版本、Outbox 与 messageId 映射，查询 MySQL 消息；publisher 找当前授权在线用户并去重用户名，再向个人消息队列提交。异常返回 RECONSUME_LATER。消费成功可能发生多次推送，客户端 R35 按 messageId 合并；没有再次往 messages 插消息。RETURN_SUCCESS 审计只说明即将返回成功，Broker offset/重投记录才是 MQ 消费确认的进一步证据。',
 '看实际出站前的 R55，候选收件人通过不等于之后每个设备都一定有权限。当前只有一个 Java 节点、一个 CLUSTERING 消费组，没有跨网关转发。',
 `${outboxTest} 的 delayedPublisherRechecksDeviceMemberRejoinAndDissolution；${fileLink('docs/round3-delivery-2026-11-16.md')} 中真实 MQ 验证记录`),
requirement('R55', '实际发送到每个设备之前再次检查登录和消息可见性',
 '一个用户有两个设备，其中一个刚被撤销；另一个仍有效，不能因为用户名相同就一起放行。',
 j('chat/ChatSocketAuthorization.java', '    public Message<?> outbound(', '    private void requireActive'),
 '根据目标 sessionId 找到具体 SocketUser；requireActive 查数据库；消息再 canRead，保存回执再 canReadMessage。不通过返回 null 丢弃该出站内容。通道配置还会在交给具体处理器前调用这项检查，防排队期间身份变化。不能仅检查广播开始时的一次名单。',
 '结合 GroupIntegrationTest 的 delayed payload/receipt 与 ChatSocketRecipientTest 看两层过滤。',
 `${groupTest} 的 outboundRechecksCurrentMembershipForDelayedPayloadAndReceipt；${fileLink(test + 'chat/ChatSocketRecipientTest.java')}`),
].join('\n'))

chapter('16 WebSocket、STOMP、Netty 的小需求', [
requirement('R56', '实时连接使用 60 秒一次性票据，不能重放',
 '网页先用正常登录申请票据，再以该票据发 STOMP CONNECT。',
 j('chat/WebSocketTicketService.java', '    @Transactional\\n    public IssuedTicket issue', '    private ChatException unauthorized'),
 'issue 生成随机票据，把哈希、用户、会话哈希、过期时间存 MySQL。consume 锁查询未过期票据再删除；随后 ChatSocketAuthorization.requireActive 继续检查关联登录有效性。一次性消费失败就拒绝 CONNECT。60 秒 TTL 在本类常量，不把 Cookie 放进 WebSocket URL。',
 '在 WebSocketTicketMapper.lockUser 看过期条件，再到 ChatSocketAuthorization 的 CONNECT 分支看 requireActive。',
 `${chatTest} 的 ticketsAreSingleUseAndExpire；${fileLink(test + 'transport/NettyTransportIntegrationTest.java')}`),
requirement('R57', '只允许约定的个人队列和发送地址，订阅完成后才显示已连接',
 '客户端不能自己订阅一个公共 topic 窥听所有人消息；连接成功还要等自己的订阅就绪。',
 j('chat/ChatSocketAuthorization.java', '        boolean allowed = switch', '    public Message<?> outbound') +
 code('frontend/src/api/chat.ts', '    onConnect: () => {', '    onWebSocketClose:'),
 '服务端只放行 /app/chat/send、/app/chat/ready 以及四个 /user/queue 地址。前端先订 ready/messages/errors/receipts，再 publish ready，收到 READY 才 onState connected。WebSocket 只是双向通道，STOMP 在它上面约定 CONNECT/SUBSCRIBE/SEND 这些帧。',
 '看 NettyTransportIntegrationTest 的 foreign destination 和缺失/重放票据测试。',
 fileLink(test + 'transport/NettyTransportIntegrationTest.java')),
requirement('R58', 'Netty 接入真实 WebSocket，数据库工作不阻塞共享 I/O 线程',
 '多个连接共用少量网络事件线程，但一个连接的 SQL 等待不应直接堵住所有网络接入。',
 j('transport/NettyWebSocketServer.java', '                connection = new NettyStompConnection', '                var authenticationDeadline') +
 j('transport/NettyStompConnection.java', '    @Override\\n    public void run()', '        } catch (Exception error)'),
 'Netty 处理网络帧，把每连接帧放进有界 inbox；该连接一个 Java 21 虚拟线程顺序 take 并交给 Spring WebSocket/STOMP。这里不是“每条消息都新建一个普通线程”，也不是“用了虚拟线程所有瓶颈都消失”。MySQL 操作仍可能等待锁与连接。',
 '看 receive 如何入队，run 如何串行处理，结合配置里 1 个接入线程、2 个 I/O 线程。',
 fileLink(test + 'transport/NettyTransportIntegrationTest.java') + ' 的 blockedSendDoesNotHoldAnotherConnectionReadyAndItsOwnFramesStayOrdered'),
requirement('R59', '输入积压与慢客户端输出积压都有上限，异常连接单独关闭',
 '某端发太快或一直不读，不能让缓冲无限增长。',
 j('transport/NettyStompConnection.java', '    void receive(', '    void stop()') +
 j('transport/WebSocketWriteGuard.java', '    @Override', null),
 '输入按帧数和字节数限制，超出关闭该连接并清队列；输出限制待写帧数、待写字节和 writable 状态，完成后释放计数。配置默认 256 帧、256KiB 队列、64KiB 单帧、10 秒握手/写超时、512 连接上限。512 是接入限制，500 连接维持成功也不等于 100 条/秒性能达标。',
 '看 NettySlowReaderTest 的真实 TCP 不读客户端场景与 NettyTransportLimitsTest。',
 fileLink(test + 'transport/NettySlowReaderTest.java') + '、' + fileLink(test + 'transport/NettyTransportLimitsTest.java')),
].join('\n'))

chapter('17 Redis 连接登记的小需求', [
requirement('R60', '按设备与连接区分路由，新连接不覆盖其他设备',
 'Alice 两台设备在线，登记第二台后第一台不能从路由中消失。',
 j('routes/ConnectionRegistry.java', '        this.prefix=', '    public void disconnected(') +
 jl('routes/ConnectionRegistry.java', 'public record Descriptor('),
 'key 前缀含 node 与随机进程实例，再按 connectionId 建独立记录；JSON 含 userId/deviceId/loginId/connectionId。不是一个 userId 只能存一个 socket 的 Map。记录只含公开路由字段，不把登录 token 写进去。当前 Redis 索引服务于本节点候选筛选，没有完成跨节点消息转发。',
 '看 RedisRouteStoreTest 的 twoConnectionsDoNotOverwriteAndDeletingOneKeepsTheOther。',
 fileLink(test + 'routes/RedisRouteStoreTest.java')),
requirement('R61', '登记有 TTL，续期和删除先确认所有者，过期记录可重建',
 '旧连接的迟到操作不能删除或续期别人后来登记的新连接。',
 code('backend/src/main/resources/routes/register.lua', null, null) +
 code('backend/src/main/resources/routes/renew.lua', null, null),
 'Lua 在一次原子脚本里先 GET 比较不可变 JSON，再 SET PX、维护 ZSET 到期分数。renew 对缺失记录不会自行复活；只有 reconcile 核对真实有效连接后才能重新 register。默认 TTL45 秒、每10秒核验/续期，异常退出后旧记录会过期。',
 '继续看 remove.lua、select.lua；它们分别防误删、过滤过期索引。',
 fileLink(test + 'routes/RedisRouteStoreTest.java')),
requirement('R62', 'Redis 不可用或漏索引时补上本地真实连接，不丢掉本地在线接收者',
 'Redis 重启清空，但本 Java 程序中用户连接还活着，应继续尝试投递并重建登记。',
 j('routes/ConnectionRegistry.java', '    /** Indexed candidates first', '    private boolean available()'),
 '先取索引候选，再把所有 localIds 补到 LinkedHashSet，避免重复；Redis 调用失败走短暂退避，本地仍补齐。后续发送仍查 MySQL 权限与真实 socket，所以 Redis 是可重建提示，不是登录与群权限的最终来源。Redis 没有存正文或持久 ACK。',
 '看 ConnectionRegistryFallbackTest 的 missingRedisCandidateStillReturnsTheLocalConnectionWithoutWaitingForRebuild。',
 fileLink(test + 'routes/ConnectionRegistryFallbackTest.java')),
].join('\n'))

chapter('18 部署、错误与测量的小需求', [
requirement('R63', '浏览器用一个入口访问静态页面、HTTP API 和实时连接',
 '5180 展示前端；/api 转 Java HTTP；/ws 转 Netty，不要求用户输入三个地址。',
 code('deploy/stack/nginx.conf', '        location /api/', '        location /assets/'),
 'Nginx 按路径代理，/api 到 backend:8080，/ws 到 backend:8081 并转发 Upgrade/Connection。浏览器看到同一个站点，内部后端端口不直接暴露给用户。端口配置见 stack-compose，部署不是另写一套群业务逻辑。',
 '在浏览器开发者工具 Network 看 /api 与 /ws 都属于 5180 同一站点。',
 fileLink('frontend/tests/round5-stack.mjs') + '、' + fileLink('docs/round5-docker-2026-11-16.md')),
requirement('R64', '重启部署保留业务数据，Redis 路由允许重建',
 '停止并再次启动容器，账号、群、消息、设备 ACK 和 Outbox 不应仅因容器替换而消失。',
 code('deploy/stack-compose.yaml', '    volumes:\\n      - mysql-data:/var/lib/mysql', '    mem_limit: 1536m') +
 code('deploy/stack-compose.yaml', '      - broker-store:/home/rocketmq/store', '    mem_limit: 1024m') +
 code('scripts/stop-stack.ps1', null, null),
 'MySQL 与 Broker 用命名数据卷，stop-stack 执行 stop 保留容器和卷。Redis 用 tmpfs、不启用持久化，因为路由可重建；丢 Redis 数据与丢 MySQL 数据后果不同。保留环境文件配套凭据，才能继续连接旧数据卷。',
 '读 lifecycle 与 round5 的替换/重启记录；本轮不执行重启，不改变现有数据。',
 fileLink('scripts/verify-lifecycle.ps1') + '、' + fileLink('docs/round5-docker-2026-11-16.md')),
requirement('R65', '数据库异常返回可读提示和追踪编号，不把原始驱动异常发给用户',
 '数据库不可用时，页面看到 DATABASE_UNAVAILABLE，而不是整段 SQL 和数据库连接细节。',
 j('auth/ApiExceptionHandler.java', '    @ExceptionHandler({DataAccessException', '    private ApiError error'),
 'HTTP 503 携带受控 code/message/traceId；日志只记录异常类别和 SQLState 等排查信息。STOMP 发送异常在 ChatSocketController 中有对应 ChatError 分支，前端把结果保守视为未确认后重试。',
 '看 request 的 error.message 展示，追踪号用于匹配日志，不是数据库主键。',
 authTest + '；' + chatTest),
requirement('R66', '记录接收至首个接收设备 ACK 的延迟，测试保留容量失败证据',
 '需要知道延迟从哪里起算、到哪里结束，不能拿保存回执或网络往返冒充全链路 ACK。',
 j('chat/DeliveryLatencyRecorder.java', '    public void ackAfterCommit(', '    private synchronized void discard'),
 '使用同一服务端单调时钟；收到消息帧时起计时（包括连接 inbox 等待），在接收者设备 ACK 事务提交后结束，忽略发送者自己的 ACK，每条只采首个接收设备。记录还有容量与保留期限，必须同时看缺样与失败率。Gatling 脚本能产生负载，但存在脚本不等于满足简历指标。',
 '读 loadtest/src/test/java/... 中两个 Simulation，再对照 round7 记录：500连接/100条每秒/30分钟/P99 180ms 尚未通过；最终小规模短测 P99 393.641ms，不能用它替代目标成绩。',
 fileLink(test + 'chat/DeliveryLatencyRecorderTest.java') + '、' + fileLink('docs/round7-capacity-2026-11-16.md')),
].join('\n'))

chapter('19 把 66 项需求放回一张项目地图', `
现在不要求记住每行代码，先记住“某种行为该去哪找”。

| 用户行为 / 故障 | 本文编号 | 从哪个文件进入 |
| --- | --- | --- |
| 登录、刷新恢复、退出、账号输入错误 | R02–R08 | AuthController / AuthService |
| 搜索与申请好友、接受/拒绝、建立单聊 | R09–R15 | FriendController / FriendService |
| 建群、邀请、详情、退出、解散、入群历史边界 | R16–R22 | GroupController / GroupService |
| 群主移除成员 | R01 | GroupsPanel → GroupController → GroupService → GroupMapper |
| 会话、发送校验、顺序、防重复、历史、权限 | R23–R30 | ChatService / ChatMapper |
| 待确认重试、草稿、阅读位置 | R31–R33 | ChatView |
| 重连补齐、乱序合并、首屏基线、身份变化 | R34–R37 | ConversationSync / ChatService.sync |
| 浏览器持久缓存及失败、清理 | R38–R42 | LocalCache / ChatView |
| 设备并存、撤销、批次 ACK、新缓存代次 | R43–R47 | AuthService / DeviceSyncService / DeviceAck |
| 本地事务、任务领取、租约、重试、发布容量 | R48–R52 | OutboxQueue / OutboxMapper / OutboxWorker |
| MQ 发布消费、每设备出站权限 | R53–R55 | RocketMqTransport / ChatSocketAuthorization |
| 实时票据、STOMP 地址、Netty、队列上限 | R56–R59 | WebSocketTicketService / transport 包 |
| Redis 按连接登记、TTL、降级 | R60–R62 | ConnectionRegistry / Lua |
| 部署、重启、错误、测量 | R63–R66 | deploy / ApiExceptionHandler / DeliveryLatencyRecorder |

### 19.1 技术栈在这些需求里怎样连起来

| 技术 | 在本项目的具体落点 | 刚才读过的例子 |
| --- | --- | --- |
| Java 21 | 编写后端类、record、虚拟线程 | GroupService、NettyStompConnection |
| Spring Boot | 启动、组织对象、HTTP 接口、配置 | ChatApplication、Controller |
| Spring 事务 | 让一组 SQL 一起提交/回滚 | 接受好友、保存消息和 Outbox |
| MyBatis | 把 Java 方法参数绑定到 SQL | GroupMapper.leave |
| MySQL | 最终保存业务与权限状态 | messages、conversation_members |
| Flyway | 按版本升级表结构 | V1–V8 SQL |
| BCrypt / SHA-256 | 密码哈希比较 / 随机 token 摘要及请求内容校验 | PasswordConfig、AuthService、payloadHash |
| Netty | 接入 WebSocket、收发帧和限制缓冲 | NettyWebSocketServer |
| WebSocket + STOMP | 实时双向通道与其上的地址/帧约定 | CONNECT、SUBSCRIBE、SEND |
| RocketMQ | Outbox 通知发布与消费重试 | RocketMqTransport |
| Redis + Jedis + Lua | 可重建连接索引、原子登记/续期 | RedisRouteStore、register.lua |
| Vue 3 + TypeScript | 浏览器页面与类型化业务代码 | GroupsPanel.vue、chat.ts |
| IndexedDB | 浏览器本地消息快照、草稿 | LocalCache |
| Vite / npm | 前端开发与构建、依赖管理 | frontend/package.json |
| Maven | Java 依赖和打包 | backend/pom.xml |
| Docker Compose + Nginx | 组合各服务、一个浏览器入口 | stack-compose.yaml、nginx.conf |
| JUnit / Spring Boot Test / Playwright | 后端与浏览器行为检查 | src/test、frontend/tests |
| Gatling | 负载模拟与性能验证 | loadtest |

不要把 Redis 当成数据库里消息的另一份长期副本，也不要把 MQ 当成登录校验服务。每项技术在这条链路里承担不同工作。
`)

chapter('20 哪些已实现，哪些还没有，怎么判断“完成”', `
本文 R01–R66 的含义是：**当前源码中确实存在相应的业务或工程实现，并列出了能够定位的检查入口。** 它不是本轮 66 项人工验收全部通过的报告，也不保证每个可能的边界都已测试。

### 20.1 本轮核对的范围

本轮读取了业务、前端、数据库迁移、部署和测试代码，生成代码原文节选、核对文件路径及节选行号，并检查学习文档能正常显示和搜索。没有修改聊天业务逻辑，没有重新跑后端测试、重启服务或开展新压测。

现有历史记录里有真实 MQ 重复投递、断线补齐各 20 轮以及重启恢复等验证，具体条件和结果应打开对应阶段记录与 evidence 查看。**某一组可靠性场景通过，不代表任意规模、任意故障下无缺失。**

### 20.2 当前不能当成已完成的小需求

| 可能以为有的功能 | 当前情况 |
| --- | --- |
| 新用户注册、找回密码、修改密码 | 当前主要提供演示账号登录，没有完整用户自助流程 |
| 删除好友、拉黑、好友备注 | 当前好友实现重点是申请与接受/拒绝、单聊入口 |
| 转让群主、多个管理员、群公告、改群名 | 当前群管理没有这些完整业务入口 |
| 图片、文件、语音、视频消息 | 当前是文字消息 |
| 消息撤回、编辑、全文搜索 | 没有这些完整产品流程 |
| 对方已读、群成员逐人已读列表 | 设备 ACK 不能替代已读功能 |
| 原生 Android/iOS/桌面客户端 | 当前主要是多个浏览器设备验证，多端协议不等于原生端都做完 |
| 完全离线冷启动查看所有历史 | 当前先联网确认身份与会话权限才恢复持久缓存 |
| 多台 Java 网关间跨节点路由与故障转移 | Redis 有 node/process 字段，当前仍为单 Java 节点，没有完成跨节点转发 |
| 端到端“恰好一次” | 当前是保存幂等、允许重复传播、客户端合并，不作此保证 |
| 500 连接下 100 条/秒持续 30 分钟、P99 180ms | 目标尚未通过；不能写成已经测得的结果 |
| 公网正式上线、HTTPS、完整运营后台 | 当前是本地部署和验证，不能由 Docker 能启动就推断全部完成 |

### 20.3 一个小需求至少看四样东西

1. **入口：** 页面哪个按钮、哪个 API，或后台哪个定时任务触发？
2. **规则：** 谁可以操作，输入限制是什么，失败返回什么？
3. **状态：** 哪些 SQL 改了哪张表？是否一个事务？重试会发生什么？
4. **验证：** 有测试还是只有实现？测试是本轮跑的还是历史记录？还有什么范围没覆盖？

用 R01 自己填一次：群详情移除按钮；只有群主且不能移除自己；conversation_members.status=REMOVED；GroupIntegrationTest 有权限、重入、排队发送场景。本轮核对源码，没有重新运行测试。这就是一段可核对的项目说明。
`)

chapter('21 你可以照着走的学习顺序', `
### 第一遍：只掌握群主移除成员

在 IDEA 同时开 GroupController、GroupService、GroupMapper 三个标签，在 VS Code 开 GroupsPanel.vue。看第五章，逐次 Ctrl+B 跳转。先回答三个问题：me 从哪来？在哪拒绝非群主？为什么 UPDATE REMOVED 后就不能继续发消息？

### 第二遍：照着同一个套路读好友接受

从 FriendController.respond 进入 FriendService.respond，再看 FriendMapper.insertFriendship 和 decide。画三行：收到的人校验→双向好友关系→申请 ACCEPTED。解释为什么第二条好友插入失败时第一条也要回滚。

### 第三遍：只读正常发消息，不看所有异常

ChatView.sendMessage→api/chat.connectChat.publish→ChatSocketController.process→ChatService.sendAuthenticated/send→ChatMapper.insertMessage 与 OutboxMapper.insert→SAVED。再跟 OutboxWorker→RocketMqTransport→OutboxPublisher→接收端 merge。

### 第四遍：给这条发送加上异常

依次问：回执丢了怎么办？同编号改正文怎么办？对方掉线怎么办？群成员被移除时旧消息排队怎么办？浏览器本地事务中止怎么办？每问一个再打开对应 R 编号，不要第一次同时背完。

### 第五遍：再读 Netty、Redis、Docker 与压测

这些组件支撑前面的需求。你先能解释单条业务，再看它们如何处理并发、连接和故障；不必把每个依赖库内部源码都读一遍才算理解项目。

### 一张空白练习表

| 问题 | 你用自己的话填写 |
| --- | --- |
| 我选的小需求 | 例如：只有申请接收者可以同意 |
| 用户在什么场景会用到 | 谁点哪个按钮 |
| Controller 是谁 | 请求路径、参数、身份怎么取 |
| Service 的关键判断 | 哪个 if，成功/失败各如何走 |
| Mapper / 数据库变化 | 表名、条件、状态、事务 |
| 重试与并发 | 是否原编号、是否加锁、是否有唯一约束 |
| 验证证据 | 测试方法名或实际操作记录 |
| 我还不确定什么 | 明确写下来，再沿调用链查 |

本手册的代码来自当前本机工程。之后如果修改了源码，行号可能变化；优先用类名、方法名和关键语句搜索。上一份 ${fileLink('docs/learning/project-handbook-2026-11-17.html', '技术栈与开发实战手册')} 可以作为第二阶段阅读，先不要求从第一页通读到最后。
`)

const intro = `# 从打开 IDEA 到读懂每个小需求\n\n多端即时通信系统 · 初学者源码对照手册 · 2026 年 11 月 17 日\n\n这份文档回答三个问题：怎么打开项目、目录各装什么、当前代码具体完成了哪些小需求以及怎么完成。先看第 1–5 章，再按兴趣逐项查 R01–R66；不需要一次读完。HTML 左侧可以按“移除成员”“好友”“ACK”等词搜索章节，浏览器 Ctrl+F 可以找具体语句。\n\n**代码真实性：** 下文代码块中凡标明“源码”的内容，均从当前文件按连续区间直接提取，标有绝对路径与行号。教学数字与流程图单独说明，不冒充原实现。节选省略了文件的其他部分，完整上下文请打开所链接的文件。\n\n**阅读目标：** 你看完后应能自己定位、解释、操作和核对这些需求；不是把读过文档直接当作已经独立写过所有代码。\n\n`
const output = intro + sections.join('\n')
for (const excerpt of excerpts) {
  const lines = source(excerpt.file).split('\n')
  if (lines.slice(excerpt.first - 1, excerpt.last).join('\n') !== excerpt.raw) {
    throw new Error(`Excerpt is not a complete source-line range: ${excerpt.file}:${excerpt.first}`)
  }
}
if (requirements.length !== 66 || new Set(requirements.map(item => item.id)).size !== 66) {
  throw new Error(`Expected 66 distinct requirements, got ${requirements.length}`)
}
fs.writeFileSync(path.join(__dirname, `${stem}.md`), output, 'utf8')
fs.writeFileSync(path.join(__dirname, `${stem}.sources.json`), JSON.stringify({
  generatedAt: '2026-11-17',
  chapters: sections.length,
  requirements,
  excerpts: excerpts.map(({ raw, ...item }) => ({ ...item, sha256: crypto.createHash('sha256').update(raw).digest('hex') })),
  files: [...sources].map(([file, text]) => ({ file, sha256: crypto.createHash('sha256').update(text).digest('hex') })),
}, null, 2))
console.log(JSON.stringify({ stem, chapters: sections.length, requirements: requirements.length, excerpts: excerpts.length, sourceFiles: sources.size, characters: output.length }))
