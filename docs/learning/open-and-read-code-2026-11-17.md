# 从打开 IDEA 到读懂每个小需求

多端即时通信系统 · 初学者源码对照手册 · 2026 年 11 月 17 日

这份文档回答三个问题：怎么打开项目、目录各装什么、当前代码具体完成了哪些小需求以及怎么完成。先看第 1–5 章，再按兴趣逐项查 R01–R66；不需要一次读完。HTML 左侧可以按“移除成员”“好友”“ACK”等词搜索章节，浏览器 Ctrl+F 可以找具体语句。

**代码真实性：** 下文代码块中凡标明“源码”的内容，均从当前文件按连续区间直接提取，标有绝对路径与行号。教学数字与流程图单独说明，不冒充原实现。节选省略了文件的其他部分，完整上下文请打开所链接的文件。

**阅读目标：** 你看完后应能自己定位、解释、操作和核对这些需求；不是把读过文档直接当作已经独立写过所有代码。

## 01 先用 IDEA 打开 Java 后端

先给你明确结论：**你现在先用 IntelliJ IDEA 看 Java 后端；VS Code 可以用来查看整个项目和 Vue 页面。两者都能看代码，但第一步只操作 IDEA，减少同时学习的软件。**

这台电脑已经安装 IDEA：`D:\soft\IntelliJ IDEA 2025.1.1.1\bin\idea64.exe`，也安装了 VS Code。无需为了看这个项目重新安装或升级。

### 1.1 第一次打开，逐步照做

1. 在 Windows 开始菜单搜索 **IntelliJ IDEA** 并打开；也可以在资源管理器进入上面的安装目录，双击 `idea64.exe`。
2. 如果出现欢迎页，点 **Open / 打开**。如果已经打开其他项目，点左上角 **File / 文件 → Open / 打开**。
3. 在选择窗口的地址栏输入下面这一行，回车：

```text
C:\Users\HW\Documents\Codex\2026-11-16\zhe\outputs\chat-system\backend
```

4. 选中 `backend` 文件夹，点 **OK / 确定**。如果出现打开方式，选择作为项目打开；如果问当前窗口还是新窗口，选新窗口方便保留原项目。若出现信任提示，确认路径是你自己的这份源码后选择信任。
5. 等右下角依赖下载、索引等进度完成。Java 编辑器刚打开时短暂标红，先不要立刻改代码。
6. 左侧应看到 `pom.xml` 和 `src`。如果左侧没显示，按 **Alt+1** 打开 **Project / 项目** 面板。面板顶部选 `Project` 视图，目录与下文更一致。
7. 如果右侧出现 **Load Maven Project / 加载 Maven 项目**，点它。若没有自动识别，在左侧右键 `pom.xml`，找 **Add as Maven Project / 添加为 Maven 项目**。菜单措辞可能因语言和插件略有不同。
8. 点击 **File → Project Structure / 项目结构**，或按 **Ctrl+Alt+Shift+S**；在 **Project → SDK** 选择 **JDK 21**。本机脚本当前识别到的 Java 目录是 `D:\soft\jdk21`。若下拉没有它，选 **Add SDK → JDK** 并选择这个目录，不是选择里面的 `bin\java.exe`。
9. 如果存在 **Language level / 语言级别**，选择 **SDK default / SDK 默认** 或 21。项目的 [pom.xml](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/pom.xml) 已声明 `java.version=21`。
10. 若 Maven 导入报 Java 版本不对，再到 **Settings → Build, Execution, Deployment → Build Tools → Maven** 检查导入和运行使用的 JDK，设为 Project SDK / JDK 21。看不到 Spring 专用面板也不影响按 Java/Maven 方式阅读。

**打开成功的标志：** 展开 `src → main → java → com.example.chat`，能看到 `auth`、`friend`、`group`、`chat` 等包；点击一个 `.java` 文件能看到类，按 Ctrl+B 能跳到项目里的方法定义。

### 1.2 为什么不是打开别的文件夹

完整项目总目录是：

```text
C:\Users\HW\Documents\Codex\2026-11-16\zhe\outputs\chat-system
```

它下面有两个独立 Maven 项目：`backend/pom.xml` 是业务后端，`loadtest/pom.xml` 是压力测试。**总目录没有 pom.xml，第一次直接打开 backend 最容易让 IDEA 正确识别 Java。** 不要把压缩包、聊天导出文件、`target`、`src` 或单个 Java 文件当成整个 Maven 项目打开。

如果你希望 IDEA 左侧同时显示前端、脚本和文档：也可以用 **File → Open** 打开总目录，再对 `backend/pom.xml` 执行 Add as Maven Project。这个办法同样可行，但比先打开 backend 多一步。

### 1.3 先打开这五个文件

| 顺序 | 在 IDEA 按两次 Shift 搜索 | 你先理解什么 |
| --- | --- | --- |
| 1 | ChatApplication | Java 程序从这里启动 |
| 2 | HealthController | 一个网址如何对应一个 Java 方法 |
| 3 | GroupController | 移除成员请求如何进入后端 |
| 4 | GroupService | 谁能移除、谁不能移除 |
| 5 | GroupMapper | 最终修改哪张数据库表 |

如果搜索出现 `main` 和 `test` 两份相似结果，先选 `src/main` 下的业务代码。Ctrl+B 跳定义，Alt+左箭头返回，Ctrl+F 在当前文件找 `remove`。先不要从 Netty 或 RocketMQ 的底层实现开始。

### 1.4 VS Code 怎么打开

打开 VS Code → **File / 文件 → Open Folder / 打开文件夹** → 选择上面的完整 `chat-system` 总目录 → 打开。左侧同时能看到 backend、frontend、scripts、docs。

读取 Vue、TypeScript、SQL、Markdown 不需要先安装一套插件。你可以在 VS Code 看 [GroupsPanel.vue](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/frontend/src/views/GroupsPanel.vue)，在 IDEA 看 Java，相互对照。打开源码和启动聊天网页是两个操作，下一章再讲启动。

## 02 打开代码后，怎样看到能用的聊天页面

**IDEA 是看和改代码的工具；真正的聊天界面在浏览器。** 你只看源码时，数据库和 Docker 可以不运行。想登录、建群、发消息时，再启动完整环境。

### 2.1 先使用现有 Docker 版本

1. 打开这台电脑已有的 **Docker Desktop**，等它处于可用状态。
2. 打开 PowerShell。也可以在 IDEA 底部 Terminal / 终端里操作。
3. 无论 IDEA 当前打开的是 backend 还是总目录，先执行下面的 `Set-Location`，切到完整总目录。
4. 执行启动命令；`-SkipBuild` 表示使用已有构建，适合先体验。如果提示缺少镜像或构建产物，再使用本章下一段的不带参数命令。

```powershell
Set-Location 'C:\Users\HW\Documents\Codex\2026-11-16\zhe\outputs\chat-system'
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\start-stack.ps1 -SkipBuild
```

5. 等脚本显示 Docker chat 地址，在浏览器地址栏输入 `http://127.0.0.1:5180/`。请用浏览器，不是在 IDEA 的代码搜索框输入。
6. 本地演示账号有 `alice`、`bob`、`carol`、`dave`，演示密码是 `ChatDemo!2026`。同一浏览器不同标签共用 Cookie，要模拟两个账号，使用两个不同浏览器或普通窗口与隐私窗口。
7. 浏览器能显示网页但登录报错时，先读脚本输出或执行 `scripts/inspect-stack.ps1`。后端健康接口返回 UP 仅能说明该 HTTP 接口可响应，不代表 MQ、Redis 和整条投递链路都通过验收。

### 2.2 改了源代码，怎样让 Docker 版本更新

Docker 运行的是已构建产物。只按保存，5180 页面的 Java 逻辑不会自动变成新代码。要构建并更新这一套环境，在总目录执行：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\start-stack.ps1
```

脚本会打包 Java、构建前端、构建镜像并启动。它是构建和部署入口，不是“全部测试通过”的证明。

要停止这套环境并保留聊天数据：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\stop-stack.ps1
```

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

需要本机开发运行时，项目已有 [start.ps1](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/scripts/start.ps1)、[start-backend.ps1](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/scripts/start-backend.ps1) 和 [start-frontend.ps1](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/scripts/start-frontend.ps1)。其中 start.ps1 会检查三个端口、启动依赖和前后端；start-backend.ps1 会在当前终端持续运行 Java。**先读它们的启动说明和已有进程状态，再决定是否启动第二个进程。** 本手册先带你按现有 Docker 页面理解代码，不要求先手工配置 IDEA 调试环境。

本轮只编写和检查学习文档，没有替你重新启动、替换或压测聊天服务。

## 03 项目目录到底装了什么

先把完整目录理解成“后端源码、前端源码、运行配置、测试与说明”四类。下面只省略依赖和构建产物的内部文件，不把它们误当成开发需求。

```text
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
```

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

`target`、`dist`、`node_modules` 是产物或依赖，业务修改应回到 src。`.tools/database.env` 和 `.tools/stack.env` 是本机环境文件，学习时只需要知道它们由脚本读取，不要把密码内容放进截图或文档；保留它们有助于继续使用已有数据。docs 中的历史阶段记录用于追溯，README 与本次核对的源码更适合了解当前状态。

## 04 先认识一条请求和几个代码符号

假设 Alice 是群主，Bob 是成员，Alice 想移除 Bob。你点击按钮后，并不是“按钮自己去删数据库”；实际是：

```text
浏览器 GroupsPanel.vue
  -> api/groups.ts 构造 DELETE 请求
  -> api/chat.ts 的 request 发出 /api/... 请求
  -> GroupController.remove 接收
  -> AuthService.currentUser 从登录凭证确认操作者
  -> GroupService.remove 判断群主、目标成员
  -> GroupMapper.leave 执行 UPDATE
  -> MySQL 成员状态变成 REMOVED
  -> 返回 204，页面刷新群详情
```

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

两组字段都叫 id，并不代表同一个东西。阅读下面代码时先看方法参数：`me` 是操作者，`group` 是群号，`user` 是要操作的目标用户。**网页可以提交目标群号和目标成员号，但不能通过提交 me 来冒充群主。**

## 05 你的例子：群主移除成员，从按钮一直读到 SQL

### R01 只有群主能移除群成员（完整贯通示例）

**具体需求：** 假设 Alice 的用户号是 1，Bob 是 2，群号是 10，群主是 Alice。这些数字是教学例子，不是要求你的数据库一定使用这些编号。Alice 可以移除 Bob；普通成员不能移除别人；群主也不能移除自己。


**代码怎样完成：** 下面把这一项拆成八步，先顺着读完，再去看后续更短的需求条目。

**怎样核对：** 用群主和普通成员分别进入同一个群的详情页：普通成员没有移除按钮；后端测试还会绕开按钮直接调用业务，验证权限依然被拒绝。

#### 第一步：页面知道“当前人是不是群主”

源码：[frontend/src/views/GroupsPanel.vue](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/frontend/src/views/GroupsPanel.vue)，第 18–18 行。以下是原文件连续节选，未改写为示意代码。

```vue
const owner = computed(() => detail.value?.ownerId === props.userId)
```


源码：[frontend/src/views/GroupsPanel.vue](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/frontend/src/views/GroupsPanel.vue)，第 94–94 行。以下是原文件连续节选，未改写为示意代码。

```vue
          <button v-if="owner && member.id !== userId" class="secondary-button" :disabled="busy" @click="confirmation = member.id">移除</button>
```


`props.userId` 是当前人，`detail.value.ownerId` 是后端返回的群主号。相等时 owner 为 true。`member.id !== userId` 让群主自己的那一行不显示移除按钮。这一层负责页面操作体验；最终权限仍要由 Java 判断。

#### 第二步：点击确认后，前端调用删除成员接口

源码：[frontend/src/views/GroupsPanel.vue](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/frontend/src/views/GroupsPanel.vue)，第 50–50 行。以下是原文件连续节选，未改写为示意代码。

```vue
    if (kind === 'remove' && memberId) await removeMember(props.selectedId, memberId)
```


源码：[frontend/src/api/groups.ts](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/frontend/src/api/groups.ts)，第 8–8 行。以下是原文件连续节选，未改写为示意代码。

```typescript
export const removeMember = (id: string, userId: string) => request<void>(`groups/${encodeURIComponent(id)}/members/${encodeURIComponent(userId)}`, { method: 'DELETE' })
```


例子会形成 `DELETE /api/groups/10/members/2`。`DELETE` 表达移除关系；接口名不意味着数据库一定执行 DELETE。这里的 `/api/` 由共用 request 函数补上。

#### 第三步：共用 request 把请求发给后端

源码：[frontend/src/api/chat.ts](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/frontend/src/api/chat.ts)，第 63–85 行。以下是原文件连续节选，未改写为示意代码。

```typescript
export async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const scope = currentLoginId()
  let response: Response
  try { response = await fetch(`/api/${path}`, {
    ...options,
    credentials: 'same-origin',
    cache: 'no-store',
    signal: options.signal ? AbortSignal.any([options.signal, AbortSignal.timeout(10000)]) : AbortSignal.timeout(10000),
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'fetch', ...(scope ? { 'X-Chat-Login': scope } : {}), ...options.headers },
  }) } catch (error) {
    throw new Error(error instanceof DOMException && (error.name === 'TimeoutError' || error.name === 'AbortError')
      ? '请求超时，操作结果尚未确认，请重试'
      : '网络连接失败，操作结果尚未确认，请检查连接后重试')
  }
  if (!response.ok) {
    if (response.status === 401) invalidateLogin(scope)
    const body = await response.json().catch(() => null)
    throw new ApiRequestError(typeof body?.message === 'string' ? body.message : '请求失败，请重试', response.status, body?.code || 'REQUEST_FAILED')
  }
  const body = response.status === 204 ? undefined as T : await response.json() as T
  if (scope !== currentLoginId()) throw new Error('登录身份已变化，已忽略旧请求结果')
  return body
}
```


`fetch` 是浏览器发请求；`credentials: same-origin` 携带本站 Cookie。`X-Chat-Login` 是页面登录实例编号，不是密码或凭证。响应失败时把后端 message 变成页面提示；204 表示成功但没有 JSON 正文。这里请求体可省略，群号和目标号已经在网址里。

#### 第四步：Controller 从 Cookie 确定操作者

源码：[backend/src/main/java/com/example/chat/group/GroupController.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/group/GroupController.java)，第 24–27 行。以下是原文件连续节选，未改写为示意代码。

```java
    @DeleteMapping("/{id}/members/{userId}")
    @ResponseStatus(org.springframework.http.HttpStatus.NO_CONTENT)
    public void remove(@CookieValue(name=AuthController.COOKIE_NAME,required=false) String token,
            @PathVariable long id,@PathVariable long userId) { groups.remove(me(token),id,userId); }
```


源码：[backend/src/main/java/com/example/chat/group/GroupController.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/group/GroupController.java)，第 34–34 行。以下是原文件连续节选，未改写为示意代码。

```java
    private long me(String token) { return Long.parseLong(auth.currentUser(token).id()); }
```


`id=10`，`userId=2`；`me(token)` 调用 AuthService 确认当前登录者得到 1。Controller 最后等价于调用 `groups.remove(1, 10, 2)`。这句带具体数字的是解释，不是原文件里的硬编码。没有有效登录时，取 me 这一步就会失败。

#### 第五步：Service 做真正的群主判断

源码：[backend/src/main/java/com/example/chat/group/GroupService.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/group/GroupService.java)，第 69–74 行。以下是原文件连续节选，未改写为示意代码。

```java
    @Transactional
    public void remove(long me,long group,long user) {
        var row=requireOwner(me,group);
        if(user==row.ownerId()) throw bad("OWNER_CANNOT_LEAVE","不能移除群主，请使用解散群");
        if(groups.memberStatus(group,user)!=null) groups.leave(group,user,"REMOVED");
    }
```


源码：[backend/src/main/java/com/example/chat/group/GroupService.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/group/GroupService.java)，第 93–102 行。以下是原文件连续节选，未改写为示意代码。

```java
    private GroupMapper.GroupRow requireMember(long me,long group) {
        var row=groups.lock(group);
        if(row==null || !row.status().equals("ACTIVE") || !"ACTIVE".equals(groups.memberStatus(group,me))) throw missing();
        return row;
    }
    private GroupMapper.GroupRow requireOwner(long me,long group) {
        var row=requireMember(me,group);
        if(row.ownerId()!=me) throw new ChatException(HttpStatus.FORBIDDEN,"GROUP_OWNER_REQUIRED","只有群主可以执行此操作");
        return row;
    }
```


逐句看：

1. `requireOwner(me, group)` 先调用 `requireMember`，锁住群记录，确认群存在、群仍 ACTIVE、操作者仍是 ACTIVE 成员。非成员、已退出者、已解散群走“无权访问”。
2. `row.ownerId() != me`：数据库里群主号不是当前人，抛出 403 / GROUP_OWNER_REQUIRED。
3. `user == row.ownerId()`：即使当前人是群主，也不能移除群主本人，抛 OWNER_CANNOT_LEAVE。
4. `memberStatus(group,user) != null`：目标有成员记录才更新；目标从未入过群则不更新。
5. `groups.leave(...,"REMOVED")`：给成员关系改状态，保留记录。
6. `@Transactional`：从 Controller 经 Spring 管理的 Service 调用进入事务。读锁、权限检查和更新在事务内完成。它不会自动替你写群主判断；上面的 if 才是业务规则。

#### 第六步：Mapper 执行什么 SQL

源码：[backend/src/main/java/com/example/chat/group/GroupMapper.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/group/GroupMapper.java)，第 8–9 行。以下是原文件连续节选，未改写为示意代码。

```java
    @Select("SELECT id,group_name,owner_id,status,last_seq,create_payload_hash FROM conversations WHERE id=#{id} AND type='GROUP' FOR UPDATE")
    GroupRow lock(@Param("id") long id);
```


源码：[backend/src/main/java/com/example/chat/group/GroupMapper.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/group/GroupMapper.java)，第 18–19 行。以下是原文件连续节选，未改写为示意代码。

```java
    @Select("SELECT status FROM conversation_members WHERE conversation_id=#{group} AND user_id=#{user} FOR UPDATE")
    String memberStatus(@Param("group") long group, @Param("user") long user);
```


源码：[backend/src/main/java/com/example/chat/group/GroupMapper.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/group/GroupMapper.java)，第 35–36 行。以下是原文件连续节选，未改写为示意代码。

```java
    @Update("UPDATE conversation_members SET status=#{status} WHERE conversation_id=#{group} AND user_id=#{user}")
    int leave(@Param("group") long group, @Param("user") long user, @Param("status") String status);
```


`FOR UPDATE` 让本事务锁住选中的行；群操作和发送消息还会锁同一个会话行，使它们对当前权限的判断按顺序发生。最后执行的效果是：

| conversation_id | user_id | 原 status | 操作后 status |
| --- | --- | --- | --- |
| 10 | 2 | ACTIVE | REMOVED |

不是删除 Bob 用户，也不是删除所有群消息。后续查询和发送看到成员不再 ACTIVE，就拒绝这个群的访问。

#### 第七步：失败怎样变成用户能读的结果

源码：[backend/src/main/java/com/example/chat/auth/ApiExceptionHandler.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/auth/ApiExceptionHandler.java)，第 21–24 行。以下是原文件连续节选，未改写为示意代码。

```java
    @ExceptionHandler(ChatException.class)
    ResponseEntity<ApiError> chat(ChatException exception) {
        return ResponseEntity.status(exception.status()).body(error(exception.code(), exception.getMessage()));
    }
```


Service 抛的 ChatException 在这里变成 HTTP 状态和 JSON。前端 request 再读取 message 显示在页面。普通在群成员越权移除返回 403；未登录返回 401；不属于该群或群已解散通常返回 404；群主移除自己是 400。不要把所有失败笼统说成 403。

#### 第八步：代码里怎样测试这条规则

源码：[backend/src/test/java/com/example/chat/group/GroupIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/group/GroupIntegrationTest.java)，第 126–136 行。以下是原文件连续节选，未改写为示意代码。

```java
    @Test void onlyOwnerCanInviteRemoveOrDissolveAndOwnerCannotLeave() {
        long g=group();
        code(()->groups.invite(b,g,d),"GROUP_OWNER_REQUIRED");
        code(()->groups.remove(b,g,c),"GROUP_OWNER_REQUIRED");
        code(()->groups.dissolve(b,g),"CONVERSATION_NOT_FOUND");
        code(()->groups.leave(a,g),"OWNER_CANNOT_LEAVE");
        code(()->groups.remove(a,g,a),"OWNER_CANNOT_LEAVE");
        code(()->groups.invite(a,g,d),"FRIENDSHIP_REQUIRED");
        code(()->groups.invite(a,g,a),"INVALID_GROUP_MEMBER");
        code(()->groups.leave(d,g),"CONVERSATION_NOT_FOUND");
    }
```


`a` 是测试群主，`b/c` 是成员，`d` 未入群。`code(()->groups.remove(b,g,c),"GROUP_OWNER_REQUIRED")` 的意思是“让 b 移除 c，必须得到指定错误”，不是网页操作截图。成功移除、移除后再加入、排队发送等情形还在本文件的 `removedAndRejoinedMemberCannotReadOrReplayOldMessages`、`sendWaitingBehindRemovalChecksMembershipAfterAcquiringLock` 等测试中检查。本轮没有重新跑这些业务测试。

到这里，你可以用自己的话复述：**页面控制谁能看到按钮；后端从凭证确定我是谁；业务层检查我是群主且目标不是群主；数据库把成员状态设为 REMOVED；以后的读写继续检查 ACTIVE 成员状态。**

## 06 登录模块的小需求

### R02 账号密码正确才能登录，错误提示不区分账号是否存在

**具体需求：** 用户输入 alice 与密码；不存在的账号和错误密码都显示“账号或密码错误”。


源码：[backend/src/main/java/com/example/chat/auth/AuthService.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/auth/AuthService.java)，第 46–53 行。以下是原文件连续节选，未改写为示意代码。

```java
        if (rawPassword.getBytes(StandardCharsets.UTF_8).length > 72) {
            throw new AuthException(HttpStatus.BAD_REQUEST, "INVALID_INPUT", "密码不能超过 72 个 UTF-8 字节");
        }
        UserAccount account = users.findByUsername(username);
        boolean matches = passwords.matches(rawPassword, account == null ? dummyHash : account.passwordHash());
        if (account == null || !matches) {
            throw new AuthException(HttpStatus.UNAUTHORIZED, "INVALID_CREDENTIALS", "账号或密码错误");
        }
```

源码：[backend/src/main/java/com/example/chat/auth/PasswordConfig.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/auth/PasswordConfig.java)，第 1–14 行。以下是原文件连续节选，未改写为示意代码。

```java
package com.example.chat.auth;

import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;

@Configuration
public class PasswordConfig {
    @Bean
    PasswordEncoder passwordEncoder() {
        return new BCryptPasswordEncoder(12);
    }
}
```

**代码怎样完成：** users.findByUsername 查用户；BCrypt.matches 把输入与存储哈希比较。不存在账号也用 dummyHash 做一次比较，减小耗时差异。BCrypt 不是把数据库中的密码“解密回来”；强度参数是配置中的 12。密码另有 72 个 UTF-8 字节限制，中文或表情可能占多个字节。

**怎样核对：** 找 AuthService.login 的 if 分支，再看 PasswordConfig。网页分别输入不存在账号和错误密码，应得到同类提示。

**现有验证入口：** [backend/src/test/java/com/example/chat/auth/AuthIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/auth/AuthIntegrationTest.java) 的 wrongPasswordAndUnknownAccountHaveSameError。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R03 登录后浏览器带凭证，数据库只保存凭证哈希

**具体需求：** 登录成功后，再请求好友或会话不需要反复输入密码。


源码：[backend/src/main/java/com/example/chat/auth/AuthService.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/auth/AuthService.java)，第 54–69 行。以下是原文件连续节选，未改写为示意代码。

```java
        byte[] bytes = new byte[32];
        random.nextBytes(bytes);
        String token = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
        String key = clientDeviceKey == null ? java.util.UUID.randomUUID().toString() : clientDeviceKey;
        devices.upsert(java.util.UUID.randomUUID().toString(), account.id(), key,
                deviceName == null || deviceName.isBlank() ? "浏览器设备" : deviceName.strip());
        String deviceId = devices.findId(account.id(), key);
        revokeSessions(deviceId);
        if (validToken(oldToken)) {
            String oldHash=hashToken(oldToken);
            sessions.delete(oldHash);
            events.publishEvent(new SessionsRevoked(java.util.List.of(oldHash)));
        }
        sessions.insert(hashToken(token), account.id(), Instant.now().plus(SESSION_TTL), deviceId);
        return new LoginResult(view(account,hashToken(token)), token);
    }
```

源码：[backend/src/main/java/com/example/chat/auth/AuthController.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/auth/AuthController.java)，第 43–46 行。以下是原文件连续节选，未改写为示意代码。

```java
    private String cookie(String value, long seconds) {
        return ResponseCookie.from(COOKIE_NAME, value).httpOnly(true).sameSite("Strict")
                .path("/api").maxAge(seconds).build().toString();
    }
```

**代码怎样完成：** SecureRandom 生成 32 字节，编码成 token；sessions.insert 收到的是 hashToken(token)。原 token 通过 HttpOnly、SameSite Strict、Path=/api 的 Cookie 交给浏览器，TTL 是 12 小时。当前本地 HTTP Cookie 没设 Secure；这不是公网 HTTPS 配置已经完成的证明。返回的 user 公开资料与 Cookie 凭证不是一回事。

**怎样核对：** 从 AuthController.login 的 Set-Cookie 看起；不要把 token 贴进文档或日志。

**现有验证入口：** [backend/src/test/java/com/example/chat/auth/AuthIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/auth/AuthIntegrationTest.java) 的 loginMeLogoutRevokesServerSession。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R04 刷新页面时先向后端确认登录，过期或撤销的凭证不能继续用

**具体需求：** 刷新后继续进入自己的聊天；过期后回到登录，不仅凭前端记住一个用户号就放行。


源码：[backend/src/main/java/com/example/chat/auth/AuthService.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/auth/AuthService.java)，第 71–81 行。以下是原文件连续节选，未改写为示意代码。

```java
    public UserView currentUser(String token) {
        UserAccount account = validToken(token) ? sessions.findUser(hashToken(token)) : null;
        if (account == null) throw new AuthException(HttpStatus.UNAUTHORIZED, "NOT_LOGGED_IN", "请先登录，或重新登录后继续");
        String hash=hashToken(token);
        long now=System.currentTimeMillis();
        lastTouches.compute(hash,(key,last)-> {
            if(last==null || now-last>=60000) { devices.touch(hash); return now; }
            return last;
        });
        return view(account,hash);
    }
```

源码：[backend/src/main/java/com/example/chat/auth/SessionMapper.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/auth/SessionMapper.java)，第 15–22 行。以下是原文件连续节选，未改写为示意代码。

```java
    @Select("""
        SELECT u.id, u.username, u.password_hash, u.nickname FROM users u
        JOIN login_sessions s ON s.user_id = u.id
        JOIN devices d ON d.id=s.device_id AND d.user_id=s.user_id
        WHERE s.token_hash = #{hash} AND s.expires_at > CURRENT_TIMESTAMP(6)
          AND s.revoked_at IS NULL AND d.revoked_at IS NULL
        """)
    UserAccount findUser(@Param("hash") String hash);
```

**代码怎样完成：** findUser 同时检查 token 哈希、过期时间、会话撤销和设备撤销，任何一项无效就查不到用户。currentUser 查不到就抛 NOT_LOGGED_IN。前端 App 恢复时调用 /api/auth/me；用户号和 loginId 无法代替 Cookie。

**怎样核对：** 对照前端 api/auth.ts 的 getCurrentUser 和 App.vue 的恢复登录逻辑。

**现有验证入口：** [backend/src/test/java/com/example/chat/auth/AuthIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/auth/AuthIntegrationTest.java) 的 missingAndExpiredSessionsAreRejected。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R05 退出登录真正撤销服务端状态

**具体需求：** 点击退出后，旧请求和该设备旧连接应不能继续聊天。


源码：[backend/src/main/java/com/example/chat/auth/AuthService.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/auth/AuthService.java)，第 87–93 行。以下是原文件连续节选，未改写为示意代码。

```java
    @Transactional(isolation=org.springframework.transaction.annotation.Isolation.READ_COMMITTED)
    public void logout(String token) {
        if (!validToken(token)) return;
        String hash=hashToken(token);
        var account=sessions.findUser(hash);
        if(account!=null) revokeDevice(token, sessions.deviceId(hash));
    }
```

源码：[backend/src/main/java/com/example/chat/auth/AuthController.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/auth/AuthController.java)，第 37–41 行。以下是原文件连续节选，未改写为示意代码。

```java
    @PostMapping("/logout")
    public ResponseEntity<Void> logout(@CookieValue(name = COOKIE_NAME, required = false) String token) {
        auth.logout(token);
        return ResponseEntity.noContent().header(HttpHeaders.SET_COOKIE, cookie("", 0)).build();
    }
```

**代码怎样完成：** auth.logout 先找到当前设备，再撤销该设备登录会话；Controller 同时把 Cookie 的存活时间改为 0。不是只在页面隐藏聊天框。其他设备单独保留，设备撤销细节在后文。

**怎样核对：** 退出后再访问 /api/auth/me 应未登录；无需手动删除数据库记录。

**现有验证入口：** [backend/src/test/java/com/example/chat/auth/AuthIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/auth/AuthIntegrationTest.java) 的 loginMeLogoutRevokesServerSession；[backend/src/test/java/com/example/chat/auth/DeviceIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/auth/DeviceIntegrationTest.java) 的 revocationInvalidatesCookieTicketsSendAndSyncButLeavesOtherDevice。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R06 输入不合法时给出可识别错误

**具体需求：** 空账号、超长输入、非预期 JSON 不应直接变成数据库驱动报错。


源码：[backend/src/main/java/com/example/chat/auth/AuthController.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/auth/AuthController.java)，第 48–54 行。以下是原文件连续节选，未改写为示意代码。

```java
    public record LoginRequest(
        @NotBlank @Pattern(regexp = "[a-zA-Z0-9_]{1,32}") String username,
        @NotBlank @Size(max = 72) String password,
        @Pattern(regexp = "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}") String clientDeviceKey,
        @Size(max = 80) String deviceName
    ) {}
}
```

源码：[backend/src/main/java/com/example/chat/auth/ApiExceptionHandler.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/auth/ApiExceptionHandler.java)，第 26–29 行。以下是原文件连续节选，未改写为示意代码。

```java
    @ExceptionHandler({MethodArgumentNotValidException.class, HttpMessageNotReadableException.class})
    ResponseEntity<ApiError> invalidInput(Exception exception) {
        return ResponseEntity.badRequest().body(error("INVALID_INPUT", "请求内容无效，请检查必填字段、数据类型和长度"));
    }
```

**代码怎样完成：** @Valid 触发 DTO 上的 NotBlank、Pattern、Size。异常处理器把校验或 JSON 解析失败转为 400 / INVALID_INPUT。长度、格式校验与“你是否有权限做这件事”是两层，后者仍要查登录与成员身份。

**怎样核对：** 找 Controller 方法参数前的 @Valid；仅在 DTO 写注解而没有触发校验并不等于接口已经校验。

**现有验证入口：** [backend/src/test/java/com/example/chat/auth/AuthIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/auth/AuthIntegrationTest.java) 的 validatesInputAndRejectsCrossSiteMutations。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R07 旧标签页不能无声借用同浏览器的新登录身份

**具体需求：** 标签 A 登录 Alice，后来同一浏览器切换登录 Bob；旧 A 页的聊天请求应失效。


源码：[backend/src/main/java/com/example/chat/auth/AuthRequestFilter.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/auth/AuthRequestFilter.java)，第 26–37 行。以下是原文件连续节选，未改写为示意代码。

```java
            String pageLogin=request.getHeader("X-Chat-Login");
            if(pageLogin!=null && !request.getRequestURI().equals("/api/auth/login")) {
                String token=null;
                if(request.getCookies()!=null) for(var cookie:request.getCookies())
                    if(AuthController.COOKIE_NAME.equals(cookie.getName())) token=cookie.getValue();
                String hash=token==null?"":AuthService.hashToken(token);
                if(sessions.findUser(hash)==null || !pageLogin.equals(sessions.browserStateId(hash))) {
                    response.setStatus(401); response.setContentType("application/json;charset=UTF-8");
                    response.getWriter().write("{\"code\":\"SESSION_CHANGED\",\"message\":\"本设备登录已失效或身份已变化，请重新登录\"}");
                    return;
                }
            }
```

源码：[frontend/src/api/sessionScope.ts](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/frontend/src/api/sessionScope.ts)，第 18–24 行。以下是原文件连续节选，未改写为示意代码。

```typescript
export function setLoginScope(next: string) { clearChatStorage(next); loginId = next }
export function invalidateLogin(expected: string) {
  if (expected && expected === loginId) {
    clearChatStorage(); loginId = ''
    window.dispatchEvent(new Event('chat-session-invalid'))
  }
}
```

**代码怎样完成：** 前端给 API 带公开 X-Chat-Login，过滤器把它与 Cookie 对应的 browser_state_id 比较；不一致返回 401。invalidateLogin 也核对预期 loginId，避免迟到的旧请求把新身份清掉。公开 loginId 是防混用范围编号，不能认证身份。

**怎样核对：** 看 DeviceIntegrationTest 中 stalePageCannotUseNewCookieAndDeviceNumberCannotReplaceCredential。

**现有验证入口：** [backend/src/test/java/com/example/chat/auth/DeviceIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/auth/DeviceIntegrationTest.java)。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R08 项目的 POST API 拒绝不符合规则的来源

**具体需求：** 聊天页面发出的 POST 带约定头；不被允许的 Origin 或缺少 fetch 头的 POST 被拒绝。


源码：[backend/src/main/java/com/example/chat/auth/AuthRequestFilter.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/auth/AuthRequestFilter.java)，第 38–49 行。以下是原文件连续节选，未改写为示意代码。

```java
            if ("POST".equals(request.getMethod())) {
                String origin = request.getHeader("Origin");
                // 自定义请求头不能由跨站表单提交；不提供 CORS 放行。
                if (!"fetch".equals(request.getHeader("X-Requested-With")) ||
                    (origin != null && !origins.allowedOrigins().contains(origin))) {
                    response.setStatus(403);
                    response.setContentType("application/json;charset=UTF-8");
                    response.getWriter().write("{\"code\":\"FORBIDDEN_ORIGIN\",\"message\":\"请求来源不被允许，请从本项目页面操作\"}");
                    return;
                }
            }
        }
```

**代码怎样完成：** 此分支只匹配 POST，检查 X-Requested-With 和允许 Origin；没有提供跨站 CORS 放行。不要把这段描述为所有 HTTP 方法都经过相同 POST 来源规则，DELETE 移除成员仍依靠登录、SameSite Cookie 和业务权限等机制。

**怎样核对：** 读 HttpOriginTest；本项说明当前明确存在的检查范围，不声称完成了全部安全审计。

**现有验证入口：** [backend/src/test/java/com/example/chat/auth/HttpOriginTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/auth/HttpOriginTest.java)。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

## 07 好友模块的小需求

### R09 按账号前缀搜索用户，排除自己，最多返回 20 个

**具体需求：** 输入 bo 能找 bob；输入自己不会把自己列成可加好友对象。


源码：[backend/src/main/java/com/example/chat/friend/FriendService.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/friend/FriendService.java)，第 21–33 行。以下是原文件连续节选，未改写为示意代码。

```java
    public List<FriendDtos.SearchResult> search(long me, String prefix) {
        String value = prefix == null ? "" : prefix.trim();
        if (!value.matches("[a-zA-Z0-9_]{1,32}")) throw bad("INVALID_SEARCH", "请输入 1–32 位字母、数字或下划线账号前缀");
        return friends.search(me, value.replace("_", "!_")).stream().map(p -> {
            String relation = "NONE";
            if (friends.isFriend(me, p.id())) relation = "FRIEND";
            else {
                var pending = friends.pendingForDisplay(pair(me, p.id()));
                if (pending != null) relation = pending.fromUserId() == me ? "OUTGOING" : "INCOMING";
            }
            return new FriendDtos.SearchResult(Long.toString(p.id()), p.username(), p.nickname(), relation);
        }).toList();
    }
```

源码：[backend/src/main/java/com/example/chat/friend/FriendMapper.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/friend/FriendMapper.java)，第 19–20 行。以下是原文件连续节选，未改写为示意代码。

```java
    @Select("SELECT id, username, nickname FROM users WHERE id <> #{me} AND username LIKE CONCAT(#{prefix}, '%') ESCAPE '!' ORDER BY username LIMIT 20")
    List<PersonRow> search(@Param("me") long me, @Param("prefix") String prefix);
```

**代码怎样完成：** 先限制前缀只能是 1–32 位字母数字下划线，再把 _ 转为 !_，因为 SQL LIKE 中 _ 原本表示任意单字符。SQL 用 LIKE prefix% 做前缀匹配、排除 me、LIMIT 20；不是全站昵称全文搜索。返回时补 FRIEND/OUTGOING/INCOMING/NONE 状态。

**怎样核对：** 搜索下划线账号时应按字面下划线匹配；结果里能看到已是好友或已有申请。

**现有验证入口：** [backend/src/test/java/com/example/chat/friend/FriendIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/friend/FriendIntegrationTest.java) 的 searchIsBoundAndSelfIsExcluded。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R10 不能加自己，也不能向不存在的人申请

**具体需求：** 即使绕过页面直接调用后端，也必须验证两个用户号。


源码：[backend/src/main/java/com/example/chat/friend/FriendService.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/friend/FriendService.java)，第 93–99 行。以下是原文件连续节选，未改写为示意代码。

```java
    private void lockPair(long a, long b) {
        if (a == b) throw bad("SELF_FRIENDSHIP", "不能添加自己或与自己创建单聊");
        if (a <= 0 || b <= 0) throw bad("INVALID_USER", "用户编号无效");
        var first = friends.lockUser(Math.min(a, b));
        var second = friends.lockUser(Math.max(a, b));
        if (first == null || second == null) throw new ChatException(HttpStatus.NOT_FOUND, "USER_NOT_FOUND", "用户不存在");
    }
```

**代码怎样完成：** 相同号报 SELF_FRIENDSHIP，非正数报 INVALID_USER。按小号再大号锁用户，检查两人都存在；大家沿用同一加锁顺序，减少双方同时操作时交叉等待。apply 和 openDirect 都复用它。

**怎样核对：** 页面通常不会展示自己；测试和 lockPair 才展示绕过页面后的保护。

**现有验证入口：** [backend/src/test/java/com/example/chat/friend/FriendIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/friend/FriendIntegrationTest.java) 的 onlyRecipientMayDecideAndNonFriendsCannotCreateConversation。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R11 申请结果未知时用原编号重试，不重复创建

**具体需求：** 点击申请网络超时，重试同一次申请应回到同一条记录；不能用同编号改成另一目标。


源码：[backend/src/main/java/com/example/chat/friend/FriendService.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/friend/FriendService.java)，第 37–53 行。以下是原文件连续节选，未改写为示意代码。

```java
    @Transactional
    public FriendDtos.RequestView apply(long me, long other, String clientId) {
        if (clientId == null || !clientId.matches("[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}"))
            throw bad("INVALID_REQUEST_ID", "申请编号无效，请刷新后重试");
        lockPair(me, other);
        var previous = friends.byClientId(me, clientId);
        if (previous != null) {
            if (previous.toUserId() != other) throw conflict("REQUEST_ID_CONFLICT", "同一申请编号不能更换目标用户");
            return view(previous);
        }
        if (friends.isFriend(me, other)) throw conflict("ALREADY_FRIENDS", "你们已经是好友，可以直接发消息");
        var pending = friends.pending(pair(me, other));
        if (pending != null) throw conflict("REQUEST_PENDING", pending.fromUserId() == me
                ? "已有待处理申请，请等待对方处理" : "对方已向你申请，请在收到的申请中处理");
        friends.insertRequest(me, other, clientId);
        return view(friends.lockRequest(friends.lastId()));
    }
```

**代码怎样完成：** clientId 是这一申请的身份证。先锁住双方，再查 (me,clientId)；存在且目标相同返回原结果，目标不同报 REQUEST_ID_CONFLICT。数据库还有唯一约束兜底，前端会保留待确认申请的原编号。换新编号代表新操作，不是原操作重试。

**怎样核对：** 看 FriendMapper.byClientId 和 V3 的 uk_friend_requests_client。

**现有验证入口：** [backend/src/test/java/com/example/chat/friend/FriendIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/friend/FriendIntegrationTest.java) 的 originalRequestIdRetriesAndDifferentTargetConflicts、concurrentSameApplicationWritesOneRow。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R12 双方同一时间互相申请，只保留一条待处理申请

**具体需求：** Alice 申请 Bob，Bob 同时申请 Alice；系统不应直接自动成为好友，也不能堆两条相反待处理记录。


源码：[backend/src/main/resources/db/migration/V3__friends_and_requests.sql](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/resources/db/migration/V3__friends_and_requests.sql)，第 7–14 行。以下是原文件连续节选，未改写为示意代码。

```sql
    pending_pair_key VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin
        GENERATED ALWAYS AS (CASE WHEN status = 'PENDING'
            THEN CONCAT(LEAST(from_user_id, to_user_id), ':', GREATEST(from_user_id, to_user_id))
            ELSE NULL END) STORED,
    created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    decided_at TIMESTAMP(6) NULL,
    CONSTRAINT uk_friend_requests_client UNIQUE (from_user_id, client_request_id),
    CONSTRAINT uk_friend_requests_pending_pair UNIQUE (pending_pair_key),
```

**代码怎样完成：** 生成列把两人排序后变成 1:2；反向仍是 1:2。只有 PENDING 才生成该键，唯一约束使同一对人只能有一个待处理申请。接受或拒绝后键变 NULL，之后允许新的申请；Service 还会提前查 pending 并给出可读错误。

**怎样核对：** 阅读测试 simultaneousCrossApplicationsKeepOnePendingAndRequireExplicitAccept；不能把“互相申请”说成“自动同意”。

**现有验证入口：** [backend/src/test/java/com/example/chat/friend/FriendIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/friend/FriendIntegrationTest.java)。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R13 只有收到申请的人可以接受或拒绝，最终决定不能反复改

**具体需求：** Bob 收到 Alice 的申请，只能 Bob 决定；已经接受后不能再改为拒绝。


源码：[backend/src/main/java/com/example/chat/friend/FriendService.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/friend/FriendService.java)，第 55–72 行。以下是原文件连续节选，未改写为示意代码。

```java
    @Transactional
    public FriendDtos.RequestView respond(long me, long requestId, boolean accept) {
        var initial = friends.request(requestId);
        if (initial == null || initial.toUserId() != me) throw missingRequest();
        // 所有写操作先按 ID 顺序锁用户，再锁申请，避免双方同时操作时交叉加锁。
        lockPair(initial.fromUserId(), initial.toUserId());
        var request = friends.lockRequest(requestId);
        if (request == null || request.toUserId() != me) throw missingRequest();
        String decision = accept ? "ACCEPTED" : "REJECTED";
        if (request.status().equals(decision)) return view(request);
        if (!request.status().equals("PENDING")) throw conflict("REQUEST_ALREADY_HANDLED", "申请已处理，不能更改原处理结果");
        if (accept) {
            friends.insertFriendship(request.fromUserId(), request.toUserId());
            friends.insertFriendship(request.toUserId(), request.fromUserId());
        }
        friends.decide(requestId, decision);
        return view(friends.lockRequest(requestId));
    }
```

**代码怎样完成：** 先比较 toUserId 和 me，再按双方顺序锁用户，重新锁申请和核对接收者。相同决定重试直接返回；已非 PENDING 且决定不同就报冲突。初次接受会写两条方向相反的 friendship，和申请改 ACCEPTED 在一个事务内完成；拒绝则不写好友关系。

**怎样核对：** 画出 PENDING→ACCEPTED 或 PENDING→REJECTED 两条分支；没有 ACCEPTED→REJECTED。

**现有验证入口：** [backend/src/test/java/com/example/chat/friend/FriendIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/friend/FriendIntegrationTest.java) 的 acceptCreatesBothDirectionsOnceAndDecisionCannotChange、secondFriendshipInsertFailureRollsBackBothRelationsAndDecision。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R14 好友列表查询双向关系；只有互为好友才能发起单聊

**具体需求：** 接受申请后双方好友页都有对方；陌生人不能只猜用户号就建立单聊。


源码：[backend/src/main/java/com/example/chat/friend/FriendMapper.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/friend/FriendMapper.java)，第 22–23 行。以下是原文件连续节选，未改写为示意代码。

```java
    @Select("SELECT u.id, u.username, u.nickname FROM friendships f JOIN users u ON u.id=f.friend_id WHERE f.user_id=#{me} ORDER BY u.username")
    List<PersonRow> friends(@Param("me") long me);
```

源码：[backend/src/main/java/com/example/chat/friend/FriendService.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/friend/FriendService.java)，第 74–78 行。以下是原文件连续节选，未改写为示意代码。

```java
    @Transactional
    public ChatDtos.ConversationView openDirect(long me, long other) {
        lockPair(me, other);
        if (!friends.isFriend(me, other) || !friends.isFriend(other, me))
            throw new ChatException(HttpStatus.FORBIDDEN, "FRIENDSHIP_REQUIRED", "请先成为好友，再发起单聊");
```

**代码怎样完成：** friendships 每一行描述“我列表中的一个好友”，接受时写 A→B 与 B→A。openDirect 同时验证两个方向，缺任一方向报 FRIENDSHIP_REQUIRED。申请记录和好友关系是两张表，PENDING 还不是好友。

**怎样核对：** alice/bob 演示环境可能已有好友关系；要体验申请，选尚未建立关系的演示用户。已有数据并不保证初始为空。

**现有验证入口：** [backend/src/test/java/com/example/chat/friend/FriendIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/friend/FriendIntegrationTest.java) 的 onlyRecipientMayDecideAndNonFriendsCannotCreateConversation。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R15 同一对好友重复进入聊天，复用一个单聊会话

**具体需求：** Alice 先打开与 Bob 的聊天；Bob 再打开与 Alice 的聊天，两者应进入同一个 conversationId。


源码：[backend/src/main/java/com/example/chat/friend/FriendService.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/friend/FriendService.java)，第 79–86 行。以下是原文件连续节选，未改写为示意代码。

```java
        String pairKey = pair(me, other);
        Long id = chats.findDirectId(pairKey);
        if (id == null) {
            chats.insertDirect(pairKey);
            id = chats.lastInsertedConversationId();
            chats.insertMember(id, me);
            chats.insertMember(id, other);
        }
```

源码：[backend/src/main/java/com/example/chat/friend/FriendService.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/friend/FriendService.java)，第 105–105 行。以下是原文件连续节选，未改写为示意代码。

```java
    private static String pair(long a, long b) { return Math.min(a, b) + ":" + Math.max(a, b); }
```

**代码怎样完成：** pair 排序为 min:max，先找 direct_pair_key，找不到才插会话及两条成员关系。lockPair 让这对人的创建串行，数据库唯一约束进一步保护。消息是挂在会话上的，重复点“发消息”不会生成许多相同对象的会话。

**怎样核对：** 对照 V2 的 uk_conversations_direct_pair 和 FriendIntegrationTest 的并发打开检查。

**现有验证入口：** [backend/src/test/java/com/example/chat/friend/FriendIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/friend/FriendIntegrationTest.java) 的 concurrentRepeatedAcceptAndConversationOpenAreUnique。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

## 08 群聊模块的其他小需求

### R16 创建有名称的群，自动加入群主和所选好友

**具体需求：** 选择 1–49 名好友建群；群主自己自动加入，总人数最多 50。


源码：[backend/src/main/java/com/example/chat/group/GroupService.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/group/GroupService.java)，第 23–35 行。以下是原文件连续节选，未改写为示意代码。

```java
        String name=body.name()==null?"":body.name().trim();
        if(name.isBlank() || name.length()>60 || name.chars().anyMatch(Character::isISOControl))
            throw bad("INVALID_GROUP_NAME","群名称需要 1–60 个字符，不能包含控制字符");
        if(body.clientRequestId()==null || !body.clientRequestId().matches("[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}"))
            throw bad("INVALID_REQUEST_ID","建群请求编号无效");
        if(body.memberIds()==null || body.memberIds().isEmpty() || body.memberIds().size()>49)
            throw bad("GROUP_SIZE_LIMIT","创建时请选择 1–49 名好友，每群最多 50 人");
        var members=new TreeSet<Long>();
        for(String id:body.memberIds()) {
            long user=id(id);
            if(user==me) throw bad("INVALID_GROUP_MEMBER","不需要选择自己，群主会自动加入");
            members.add(user);
        }
```

源码：[backend/src/main/java/com/example/chat/group/GroupService.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/group/GroupService.java)，第 45–51 行。以下是原文件连续节选，未改写为示意代码。

```java
        for(long user:members) requireFriend(me,user);
        groups.insert(name,me,body.clientRequestId(),hash);
        long group=chats.lastInsertedConversationId();
        groups.join(group,me,"OWNER",1);
        for(long user:members) groups.join(group,user,"MEMBER",1);
        return conversation(me,group);
    }
```

**代码怎样完成：** 群名 trim 后不能为空、最多 60 个 Java 字符单位、不能含控制字符。原始选择列表最多 49，TreeSet 去重并排序，不允许把自己放入选择列表。逐个验证互为好友，写 GROUP 会话、OWNER 成员、MEMBER 成员；事务失败时一起回滚。

**怎样核对：** 创建成功后到群详情看角色和人数。Java length 对部分表情按两个 UTF-16 单元计数，不应说成所有可见字符都只算一个。

**现有验证入口：** [backend/src/test/java/com/example/chat/group/GroupIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/group/GroupIntegrationTest.java) 的 validatesNameInitialMembersFriendshipAndRequestId、createFailureRollsBackConversationAndAllMemberships。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R17 建群原编号重试返回原群，不能偷偷修改群名或成员

**具体需求：** 网络结果未知时点“原编号重试建群”；同请求号不生成第二个群。


源码：[backend/src/main/java/com/example/chat/group/GroupService.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/group/GroupService.java)，第 36–44 行。以下是原文件连续节选，未改写为示意代码。

```java
        String hash=hash(name+"\n"+members);
        // 同一创建者的请求先串行化；不以群名判断是否重复。
        if(friends.lockUser(me)==null) throw missing();
        var previous=groups.byRequest(me,body.clientRequestId());
        if(previous!=null) {
            if(!previous.createPayloadHash().equals(hash)) throw conflict("CREATE_REQUEST_CONFLICT","同一建群编号不能更换群名称或成员");
            if(!previous.status().equals("ACTIVE")) throw missing();
            return conversation(me,previous.id());
        }
```

**代码怎样完成：** 创建者用户行锁使同一人的并发请求串行；把规范化群名与去重排序后的成员做哈希。旧编号的哈希相同返回旧群，不同报 CREATE_REQUEST_CONFLICT。相同群名本身不表示重复，不同编号可以创建同名群。

**怎样核对：** 看页面 pending 和 sessionStorage 保存建群参数，失败后保留原编号；GroupIntegrationTest 会换成员顺序验证仍复用。

**现有验证入口：** [backend/src/test/java/com/example/chat/group/GroupIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/group/GroupIntegrationTest.java) 的 createsOwnerAndMembersWithIdempotentCanonicalPayload、concurrentCreateRetriesHaveOneGroup。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R18 只有当前群成员能看群详情和成员列表

**具体需求：** 外人知道群号，也不能查看群名称、成员和群主资料。


源码：[backend/src/main/java/com/example/chat/group/GroupService.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/group/GroupService.java)，第 53–54 行。以下是原文件连续节选，未改写为示意代码。

```java
    @Transactional
    public GroupDtos.Detail detail(long me,long group) { return detailOf(requireMember(me,group)); }
```

源码：[backend/src/main/java/com/example/chat/group/GroupMapper.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/group/GroupMapper.java)，第 32–33 行。以下是原文件连续节选，未改写为示意代码。

```java
    @Select("SELECT u.id,u.username,u.nickname,m.role,m.joined_seq FROM conversation_members m JOIN users u ON u.id=m.user_id WHERE m.conversation_id=#{group} AND m.status='ACTIVE' ORDER BY m.role DESC,u.id")
    List<MemberRow> members(@Param("group") long group);
```

**代码怎样完成：** detail 先 requireMember，再 detailOf 查询成员。members SQL 只列 ACTIVE 成员；已被移除的人不在当前列表。前面 requireMember 同时限制 ACTIVE 群和 ACTIVE 操作者。

**怎样核对：** 用未入群用户请求该群详情应 404；群成员看到的是有效成员而不是完整离退群档案。

**现有验证入口：** [backend/src/test/java/com/example/chat/group/GroupIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/group/GroupIntegrationTest.java) 的 createsOwnerAndMembersWithIdempotentCanonicalPayload、httpAuthenticationAndOwnershipAreEnforced。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R19 只有群主能邀请自己的好友，群满 50 人不能继续加

**具体需求：** 群主可以加自己的好友；成员不能邀请；群主不能随意添加陌生人。


源码：[backend/src/main/java/com/example/chat/group/GroupService.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/group/GroupService.java)，第 56–67 行。以下是原文件连续节选，未改写为示意代码。

```java
    @Transactional
    public GroupDtos.Detail invite(long me,long group,long user) {
        var row=requireOwner(me,group);
        if(user==me) throw bad("INVALID_GROUP_MEMBER","群主已经在群内");
        requireFriend(me,user);
        if(!"ACTIVE".equals(groups.memberStatus(group,user))) {
            if(groups.size(group)>=50) throw conflict("GROUP_FULL","群人数已达 50 人上限");
            // 与发送锁同一个会话行；下一条 seq 才是新成员可见的第一条。
            groups.join(group,user,"MEMBER",row.lastSeq()+1);
        }
        return detailOf(row);
    }
```

源码：[backend/src/main/java/com/example/chat/group/GroupService.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/group/GroupService.java)，第 103–106 行。以下是原文件连续节选，未改写为示意代码。

```java
    private void requireFriend(long me,long user) {
        if(!friends.isFriend(me,user) || !friends.isFriend(user,me))
            throw new ChatException(HttpStatus.FORBIDDEN,"FRIENDSHIP_REQUIRED","只能邀请自己的好友加入群聊");
    }
```

**代码怎样完成：** 先 requireOwner，再拒绝邀请自己，再 requireFriend 验证双方关系。目标非 ACTIVE 时才检查人数和执行 join；对已经在群的成员重复邀请不会重置其入群边界。人数判断在锁住群行的同一事务，避免多人同时检查都小于 50 后一起加入超员。

**怎样核对：** 前端禁用不是唯一保护，直接调用 Service 也检查上限。

**现有验证入口：** [backend/src/test/java/com/example/chat/group/GroupIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/group/GroupIntegrationTest.java) 的 onlyOwnerCanInviteRemoveOrDissolveAndOwnerCannotLeave、concurrentInvitesRespectFiftyPersonLimitAndDuplicateAtLimitWorks。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R20 新入群或重新入群只能看本次加入后的消息

**具体需求：** 群已有 100 条时邀请 Bob；Bob 从第 101 条开始可见，退群再加入也不能用旧身份读取更早消息。


源码：[backend/src/main/java/com/example/chat/group/GroupMapper.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/group/GroupMapper.java)，第 21–27 行。以下是原文件连续节选，未改写为示意代码。

```java
    @Insert("""
        INSERT INTO conversation_members(conversation_id,user_id,role,joined_seq)
        VALUES(#{group},#{user},#{role},#{seq})
        ON DUPLICATE KEY UPDATE role=VALUES(role),status='ACTIVE',joined_seq=VALUES(joined_seq),
            joined_at=CURRENT_TIMESTAMP(6),membership_version=membership_version+1
        """)
    int join(@Param("group") long group, @Param("user") long user, @Param("role") String role, @Param("seq") long seq);
```

源码：[backend/src/main/java/com/example/chat/chat/ChatMapper.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/chat/ChatMapper.java)，第 63–63 行。以下是原文件连续节选，未改写为示意代码。

```java
    @Select("SELECT COUNT(*) > 0 FROM conversations c JOIN conversation_members m ON m.conversation_id=c.id WHERE c.id=#{conversationId} AND c.status='ACTIVE' AND m.user_id=#{userId} AND m.status='ACTIVE' AND #{seq} >= m.joined_seq")
```

**代码怎样完成：** invite 传 row.lastSeq()+1 作为 joined_seq。首次插入使用这个边界；原成员重入时 upsert 设 ACTIVE、更新 joined_seq 并把 membership_version 加一。历史/补齐 SQL 以及 canRead 都比较消息 seq 与 joined_seq。SQL 的 #{seq} >= m.joined_seq 就是这条业务边界。

**怎样核对：** 如果入群前一条“旧消息”、入群后一条“新消息”，该新成员历史里只能得到新消息。该规则是项目选择的产品行为，不是所有聊天软件都必须这样。

**现有验证入口：** [backend/src/test/java/com/example/chat/group/GroupIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/group/GroupIntegrationTest.java) 的 newJoinHasSequenceBoundaryAndRepeatedInviteDoesNotResetIt、removedAndRejoinedMemberCannotReadOrReplayOldMessages。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R21 普通成员可退出；群主不能直接退出或移除自己

**具体需求：** 普通成员主动退出后失去群访问；群主需解散群，当前没有转让群主流程。


源码：[backend/src/main/java/com/example/chat/group/GroupService.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/group/GroupService.java)，第 76–84 行。以下是原文件连续节选，未改写为示意代码。

```java
    @Transactional
    public void leave(long me,long group) {
        var row=groups.lock(group);
        if(row==null || !row.status().equals("ACTIVE")) throw missing();
        if(row.ownerId()==me) throw bad("OWNER_CANNOT_LEAVE","群主不能直接退出，请使用解散群");
        String status=groups.memberStatus(group,me);
        if(status==null) throw missing();
        if(status.equals("ACTIVE")) groups.leave(group,me,"LEFT");
    }
```

**代码怎样完成：** 先锁群且确认 ACTIVE；ownerId==me 报 OWNER_CANNOT_LEAVE。存在成员记录且 ACTIVE 时改 LEFT。已有非 ACTIVE 成员重复退出不会再次改状态，未知成员报找不到。退出保留关系行和原消息。

**怎样核对：** 区分 LEFT（自己退出）与 REMOVED（群主移除），两者都会使 ACTIVE 权限检查失败。

**现有验证入口：** [backend/src/test/java/com/example/chat/group/GroupIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/group/GroupIntegrationTest.java) 的 exitRejoinAndDissolvePreserveRowsButRevokeAccess。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R22 只有群主能解散群，解散后所有人不能继续访问

**具体需求：** 群主确认解散；不需要逐条物理删除消息才能阻止后续读写。


源码：[backend/src/main/java/com/example/chat/group/GroupService.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/group/GroupService.java)，第 86–91 行。以下是原文件连续节选，未改写为示意代码。

```java
    @Transactional
    public void dissolve(long me,long group) {
        var row=groups.lock(group);
        if(row==null || row.ownerId()!=me) throw missing();
        if(row.status().equals("ACTIVE")) groups.dissolve(group);
    }
```

源码：[backend/src/main/java/com/example/chat/group/GroupMapper.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/group/GroupMapper.java)，第 38–39 行。以下是原文件连续节选，未改写为示意代码。

```java
    @Update("UPDATE conversations SET status='DISSOLVED' WHERE id=#{group}")
    int dissolve(@Param("group") long group);
```

**代码怎样完成：** 检查 ownerId，非群主走不存在/无权访问的 404；ACTIVE 改 DISSOLVED，重复群主解散不会重复修改。所有会话读写查询都检查会话 ACTIVE，所以一处状态改变就撤销群入口。保留旧行不代表用户仍可通过接口读到。

**怎样核对：** 普通成员看不到解散按钮，绕过按钮也过不了后端；看测试中 dissolve 的错误码与 remove 不同。

**现有验证入口：** [backend/src/test/java/com/example/chat/group/GroupIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/group/GroupIntegrationTest.java) 的 onlyOwnerCanInviteRemoveOrDissolveAndOwnerCannotLeave、exitRejoinAndDissolvePreserveRowsButRevokeAccess。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

## 09 单聊群聊共用的消息小需求

### R23 列表只展示当前有权限的单聊和群聊

**具体需求：** 一个用户不能把别人的会话加入自己的列表；已退出群不继续列出。


源码：[backend/src/main/java/com/example/chat/chat/ChatMapper.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/chat/ChatMapper.java)，第 13–26 行。以下是原文件连续节选，未改写为示意代码。

```java
    @Select("""
        SELECT c.id, c.last_seq, COALESCE(other.id,0) AS partner_id,
               COALESCE(other.username,'') AS partner_username,
               COALESCE(other.nickname,c.group_name) AS partner_nickname,
               c.type, COALESCE(c.group_name,other.nickname) AS title, c.owner_id,
               me.membership_version, me.joined_seq
        FROM conversations c
        JOIN conversation_members me ON me.conversation_id = c.id AND me.user_id = #{userId}
        LEFT JOIN conversation_members them ON c.type='DIRECT' AND them.conversation_id = c.id AND them.user_id <> #{userId}
        LEFT JOIN users other ON other.id = them.user_id
        WHERE c.status='ACTIVE' AND me.status='ACTIVE'
        ORDER BY c.id
        """)
    List<ConversationRow> findConversations(@Param("userId") long userId);
```

**代码怎样完成：** 从 conversations 连接当前人的 conversation_members；WHERE 要求群/会话及成员都 ACTIVE。DIRECT 才连接另一方用户取得昵称，GROUP 使用群名和 ownerId。同一套列表模型支持两种会话。

**怎样核对：** 顺着 ChatController→ChatService.conversations→findConversations 看返回结构。

**现有验证入口：** [backend/src/test/java/com/example/chat/chat/ChatIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/chat/ChatIntegrationTest.java) 的 membersOnlyAndUnauthenticatedHttpRejected；[backend/src/test/java/com/example/chat/group/GroupIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/group/GroupIntegrationTest.java) 的 exitRejoinAndDissolvePreserveRowsButRevokeAccess。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R24 真正发送者来自已认证连接，撤销后的排队发送不能再保存

**具体需求：** 用户不能在消息 JSON 里随意填一个 senderId 冒充他人；设备被撤销后旧连接也不能继续写。


源码：[backend/src/main/java/com/example/chat/chat/ChatSocketController.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/chat/ChatSocketController.java)，第 41–55 行。以下是原文件连续节选，未改写为示意代码。

```java
    private void process(ChatDtos.SendMessageRequest request, Principal sender) {
        Long senderId = users.idForUsername(sender.getName());
        if (senderId == null) throw new ChatException(org.springframework.http.HttpStatus.UNAUTHORIZED,
                "NOT_AUTHENTICATED", "请重新登录后发送消息");
        long conversationId;
        try { conversationId = Long.parseLong(request.conversationId()); }
        catch (RuntimeException exception) { throw new ChatException(org.springframework.http.HttpStatus.BAD_REQUEST,
                "INVALID_CONVERSATION", "会话编号无效"); }
        if(!(sender instanceof ChatSocketAuthorization.SocketUser socketUser))
            throw new ChatException(org.springframework.http.HttpStatus.UNAUTHORIZED,"NOT_AUTHENTICATED","请重新登录");
        ChatService.StoredMessage saved = chats.sendAuthenticated(socketUser, conversationId, request);
        // 消息广播由持久Outbox负责；这里只返回事务已保存回执。
        messaging.convertAndSendToUser(sender.getName(), "/queue/receipts",
                new ChatDtos.SendReceipt(request.clientMessageId(), saved.message().id(), saved.message().seq(), "SAVED"));
    }
```

源码：[backend/src/main/java/com/example/chat/chat/ChatService.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/chat/ChatService.java)，第 24–31 行。以下是原文件连续节选，未改写为示意代码。

```java
    @Transactional
    public StoredMessage sendAuthenticated(ChatSocketAuthorization.SocketUser sender,long conversationId,ChatDtos.SendMessageRequest request) {
        // 与设备撤销串行化：撤销提交后，排队的旧连接发送不能再写消息。
        Long userId=sessions.lockActiveUser(sender.sessionHash());
        if(userId==null || userId!=sender.userId() || sessions.findUser(sender.sessionHash())==null)
            throw new ChatException(HttpStatus.UNAUTHORIZED,"SESSION_EXPIRED","登录已失效，请重新登录");
        return send(userId,conversationId,request);
    }
```

**代码怎样完成：** 发送入口使用 STOMP Principal；再核对 SocketUser 中的登录会话哈希和 userId。锁会话登录行后检查数据库有效性，使撤销与排队发送按顺序处理。服务端不采纳前端声称的发送者号。

**怎样核对：** 对照 ChatDtos.SendMessageRequest 的字段，它携带会话号、clientMessageId 和正文，不携带决定身份的 senderId。

**现有验证入口：** [backend/src/test/java/com/example/chat/chat/ChatIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/chat/ChatIntegrationTest.java) 的 savesActualSenderAndLoadsHistoryInSequence；[backend/src/test/java/com/example/chat/auth/DeviceIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/auth/DeviceIntegrationTest.java) 的 sendQueuedBehindRevocationCannotSave。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R25 空白消息、超长消息、无效请求号不入库

**具体需求：** 直接发空格或超过 2000 个 Java 字符单位的正文应失败，消息序号不消耗。


源码：[backend/src/main/java/com/example/chat/chat/ChatService.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/chat/ChatService.java)，第 84–87 行。以下是原文件连续节选，未改写为示意代码。

```java
        if (request.clientMessageId() == null || !request.clientMessageId().matches("[0-9a-fA-F-]{36}") ||
                request.content() == null || request.content().isBlank() || request.content().length() > 2000) {
            throw new ChatException(HttpStatus.BAD_REQUEST, "INVALID_MESSAGE", "消息不能为空且最多 2000 个字符");
        }
```

**代码怎样完成：** Service 在更新 seq 前先检查。clientMessageId 当前是 36 位十六进制字符/连字符的宽松格式校验，不能夸大成严格解析 UUID。浏览器输入框也有限制，但后端校验才限制绕过页面的请求。

**怎样核对：** 测试 invalidMessagesDoNotAdvanceSequence 检查拒绝后 last_seq 未增加。

**现有验证入口：** [backend/src/test/java/com/example/chat/chat/ChatIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/chat/ChatIntegrationTest.java)。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R26 同一会话消息按 seq 排序，不同人同时发也不撞号

**具体需求：** 同一个群的下一条消息序号只能是 last_seq+1。


源码：[backend/src/main/java/com/example/chat/chat/ChatMapper.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/chat/ChatMapper.java)，第 77–77 行。以下是原文件连续节选，未改写为示意代码。

```java
    @Select("SELECT last_seq FROM conversations WHERE id=#{conversationId} FOR UPDATE")
```

源码：[backend/src/main/java/com/example/chat/chat/ChatService.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/chat/ChatService.java)，第 101–103 行。以下是原文件连续节选，未改写为示意代码。

```java
        long seq = lastSeq + 1;
        chats.updateLastSeq(conversationId, seq);
        chats.insertMessage(conversationId, seq, senderId, request.clientMessageId(), payloadHash, request.content());
```

**代码怎样完成：** send 前面已拿 lockLastSeq 的 FOR UPDATE 锁；在同一事务里读旧值、加一、更新、插消息。另一条发送等前一事务结束再取号。数据库还有 (conversation_id,seq) 唯一约束。热点会话会因此串行，这一设计并不证明高吞吐目标已达成。

**怎样核对：** 在同一群发送多条，看 seq 连续；不能拿全局 messageId 的差值判断此群有无缺消息。

**现有验证入口：** [backend/src/test/java/com/example/chat/chat/ChatIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/chat/ChatIntegrationTest.java) 的 savesActualSenderAndLoadsHistoryInSequence、concurrentRetriesStillWriteOneMessage。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R27 原编号重复发送只保存一条；改正文或改会话必须冲突

**具体需求：** Alice 的消息保存后回执丢了，用原 clientMessageId 和原内容重试应得到原 messageId。


源码：[backend/src/main/java/com/example/chat/chat/ChatService.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/chat/ChatService.java)，第 92–99 行。以下是原文件连续节选，未改写为示意代码。

```java
        ChatMapper.MessageRow previous = chats.findByClientId(senderId, request.clientMessageId());
        if (previous != null) {
            if (previous.conversationId() != conversationId || !previous.payloadHash().equals(payloadHash)) {
                throw new ChatException(HttpStatus.CONFLICT, "CLIENT_MESSAGE_ID_CONFLICT", "消息重试内容与原请求不一致");
            }
            if (!chats.canRead(senderId, conversationId, previous.seq())) throw notFound();
            return new StoredMessage(view(previous), chats.findMemberIds(conversationId));
        }
```

源码：[backend/src/main/resources/db/migration/V2__direct_conversation_messages.sql](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/resources/db/migration/V2__direct_conversation_messages.sql)，第 29–31 行。以下是原文件连续节选，未改写为示意代码。

```sql
    CONSTRAINT uk_messages_conversation_seq UNIQUE (conversation_id, seq),
    CONSTRAINT uk_messages_sender_client UNIQUE (sender_id, client_message_id),
    INDEX idx_messages_history (conversation_id, seq DESC),
```

**代码怎样完成：** 以 (senderId,clientMessageId) 查旧行；比较 conversationId 和正文哈希，不一致报 CLIENT_MESSAGE_ID_CONFLICT；一致且仍可读就返回旧消息，不再分配 seq，不再插 Outbox。唯一约束兜住并发。messageId 防接收重复，clientMessageId 防发送重复，两者用途不同。

**怎样核对：** 同编号同内容重试得到同条；改任一内容或目标会话得到冲突。

**现有验证入口：** [backend/src/test/java/com/example/chat/chat/ChatIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/chat/ChatIntegrationTest.java) 的 repeatedClientIdReturnsSameRowAndConflictingContentFails、concurrentRetriesStillWriteOneMessage。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R28 历史按游标向前翻页，页面内从旧到新显示

**具体需求：** 先看最新 50 条，点击加载更早消息时只取当前最早 seq 以前的消息。


源码：[backend/src/main/java/com/example/chat/chat/ChatService.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/chat/ChatService.java)，第 40–56 行。以下是原文件连续节选，未改写为示意代码。

```java
    @Transactional
    public ChatDtos.MessagePage history(long userId, long conversationId, Long beforeSeq, int requestedLimit) {
        // 与成员变更/发送锁同一行，确保可见范围和本次查询处于同一个权限时点。
        Long snapshot = chats.lockLastSeq(conversationId);
        if (snapshot == null) throw notFound();
        requireMember(userId, conversationId);
        var member = chats.membership(conversationId, userId);
        int limit = Math.max(1, Math.min(requestedLimit, 100));
        long cursor = beforeSeq == null ? Long.MAX_VALUE : beforeSeq;
        List<ChatMapper.MessageRow> rows = chats.findMessages(conversationId, cursor, limit + 1, userId);
        boolean hasMore = rows.size() > limit;
        List<ChatDtos.MessageView> messages = rows.stream().limit(limit).map(ChatDtos::view)
                .sorted(java.util.Comparator.comparingLong(message -> Long.parseLong(message.seq()))).toList();
        String next = messages.isEmpty() ? null : messages.getFirst().seq();
        return new ChatDtos.MessagePage(messages, hasMore, hasMore ? next : null,
                snapshot.toString(), Long.toString(member.membershipVersion()), Long.toString(member.joinedSeq()));
    }
```

源码：[backend/src/main/java/com/example/chat/chat/ChatMapper.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/chat/ChatMapper.java)，第 50–61 行。以下是原文件连续节选，未改写为示意代码。

```java
    @Select("""
        SELECT m.id, m.conversation_id, m.seq, m.sender_id, u.username AS sender_username,
               u.nickname AS sender_nickname, m.client_message_id, m.payload_hash, m.content, m.created_at
        FROM messages m JOIN users u ON u.id=m.sender_id
        JOIN conversation_members cm ON cm.conversation_id=m.conversation_id AND cm.user_id=#{userId}
        JOIN conversations c ON c.id=m.conversation_id
        WHERE m.conversation_id=#{conversationId} AND m.seq < #{beforeSeq}
          AND c.status='ACTIVE' AND cm.status='ACTIVE' AND m.seq >= cm.joined_seq
        ORDER BY m.seq DESC LIMIT #{limit}
        """)
    List<MessageRow> findMessages(@Param("conversationId") long conversationId,
            @Param("beforeSeq") long beforeSeq, @Param("limit") int limit, @Param("userId") long userId);
```

**代码怎样完成：** SQL 按 seq DESC 找更早记录，用 limit+1 判断是否还有下一页，响应前把本页排成 ASC；返回最早 seq 作下一次 beforeSeq。limit 会夹到 1–100。不是 OFFSET 页码分页，后来新消息到达不改变旧游标界限。SQL 同时限制 ACTIVE 与 joined_seq。

**怎样核对：** 打开超过 50 条的会话加载两页；核对边界无重复。消息较少时看不到加载入口是正常情况。

**现有验证入口：** [backend/src/test/java/com/example/chat/chat/ChatIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/chat/ChatIntegrationTest.java) 的 historyPagesHaveNoOverlap、threeHistoryPagesAreCompleteEvenWhenNewMessagesArrive。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R29 非成员不能读取或发送群消息；入群边界继续约束读操作

**具体需求：** 猜到 conversationId 或旧 messageId，也不能绕过成员检查。


源码：[backend/src/main/java/com/example/chat/chat/ChatMapper.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/chat/ChatMapper.java)，第 28–28 行。以下是原文件连续节选，未改写为示意代码。

```java
    @Select("SELECT COUNT(*) > 0 FROM conversation_members m JOIN conversations c ON c.id=m.conversation_id WHERE c.id=#{conversationId} AND m.user_id=#{userId} AND c.status='ACTIVE' AND m.status='ACTIVE'")
```

源码：[backend/src/main/java/com/example/chat/chat/ChatMapper.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/chat/ChatMapper.java)，第 63–63 行。以下是原文件连续节选，未改写为示意代码。

```java
    @Select("SELECT COUNT(*) > 0 FROM conversations c JOIN conversation_members m ON m.conversation_id=c.id WHERE c.id=#{conversationId} AND c.status='ACTIVE' AND m.user_id=#{userId} AND m.status='ACTIVE' AND #{seq} >= m.joined_seq")
```

源码：[backend/src/main/java/com/example/chat/chat/ChatService.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/chat/ChatService.java)，第 111–117 行。以下是原文件连续节选，未改写为示意代码。

```java
    private void requireMember(long userId, long conversationId) {
        if (!chats.isMember(conversationId, userId)) throw notFound();
    }

    private ChatException notFound() {
        return new ChatException(HttpStatus.NOT_FOUND, "CONVERSATION_NOT_FOUND", "会话不存在或你无权访问");
    }
```

**代码怎样完成：** isMember 要求会话与成员都 ACTIVE，canRead 在此基础上要求目标 seq≥joined_seq。send、history、sync 都先检查，实际 SQL 又限制可见范围。群移除、退出、解散后，下一次校验不再通过。不能只靠网页把按钮隐藏。

**怎样核对：** 将本项与 R01 的状态更新一起看：改 REMOVED 之后，isMember 的 ACTIVE 条件就不成立。

**现有验证入口：** [backend/src/test/java/com/example/chat/chat/ChatIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/chat/ChatIntegrationTest.java) 的 membersOnlyAndUnauthenticatedHttpRejected；[backend/src/test/java/com/example/chat/group/GroupIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/group/GroupIntegrationTest.java) 的 removedAndRejoinedMemberCannotReadOrReplayOldMessages。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R30 “已保存”回执与“设备收到”是不同的状态

**具体需求：** 发送方收到 SAVED，只能说明服务端数据库事务已保存，不能当作对方已读。


源码：[backend/src/main/java/com/example/chat/chat/ChatSocketController.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/chat/ChatSocketController.java)，第 51–55 行。以下是原文件连续节选，未改写为示意代码。

```java
        ChatService.StoredMessage saved = chats.sendAuthenticated(socketUser, conversationId, request);
        // 消息广播由持久Outbox负责；这里只返回事务已保存回执。
        messaging.convertAndSendToUser(sender.getName(), "/queue/receipts",
                new ChatDtos.SendReceipt(request.clientMessageId(), saved.message().id(), saved.message().seq(), "SAVED"));
    }
```

**代码怎样完成：** 调用 chats.sendAuthenticated 正常返回后，Spring 事务边界已完成，Controller 才发 SendReceipt。实时消息广播由 Outbox 后台负责，不在这里直接对所有成员发。对方设备的 ACK 是后面另一套协议，用户已读功能尚未实现。

**怎样核对：** 在 ChatView.receiptReceived 看发送状态如何改变，别把 SAVED 文案改成“对方已读”。

**现有验证入口：** [backend/src/test/java/com/example/chat/outbox/OutboxIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/outbox/OutboxIntegrationTest.java) 的 confirmedPublicationDoesNotPretendConsumptionOrDeviceAck。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

## 10 发送界面中的三个小需求

### R31 发送前保留正文与原请求号，超时后提示结果未知

**具体需求：** 点击发送后连接可能断开，页面保留原文，不能直接断言“肯定没保存”。


源码：[frontend/src/views/ChatView.vue](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/frontend/src/views/ChatView.vue)，第 410–426 行。以下是原文件连续节选，未改写为示意代码。

```vue
async function sendMessage() {
  const content = draft.value.trim()
  if (!active.value || loading.value || !content || content.length > 2000) return
  const item: Outgoing = { conversationId: active.value.id, clientMessageId: crypto.randomUUID(), content,
    membershipVersion: active.value.type === 'GROUP' ? active.value.membershipVersion : undefined,
    createdAt: new Date().toISOString(), state: status.value === 'connected' ? 'unknown' : 'failed',
    reason: status.value === 'connected' ? '消息已暂存，尚未确认保存' : '实时连接尚未就绪，请连接恢复后重试', retryable: true }
  outgoing.value.push(item)
  draft.value = ''
  // 原文和原请求号先尝试落盘，再发送；失败明确降级，仍允许当前页面聊天。
  await persist()
  if (disposed) return
  // 使用响应式数组中的对象，确保计时器里的状态变化会更新 Vue 页面。
  const pending = outgoing.value.find(p => p.clientMessageId === item.clientMessageId)
  if (pending) transmit(pending)
  void scrollBottom()
}
```

源码：[frontend/src/views/ChatView.vue](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/frontend/src/views/ChatView.vue)，第 386–409 行。以下是原文件连续节选，未改写为示意代码。

```vue
function transmit(item: Outgoing) {
  if (item.state === 'sending' || item.state === 'saved') return
  clearTimer(item.clientMessageId)
  if (!currentMembership(item)) { item.state = 'failed'; item.retryable = false; item.reason = '会话或本次成员身份已失效，原文保留'; return }
  if (status.value !== 'connected' || !socket) {
    item.reason = item.state === 'unknown' ? '连接未恢复，原消息仍待确认' : '实时连接尚未就绪，请连接恢复后重试'
    return
  }
  item.state = 'sending'
  item.reason = ''
  try {
    // publish 抛错也保守视为结果未知，只有匹配的确认才能证明保存成功。
    socket.publish(item.conversationId, item.clientMessageId, item.content)
    timers.set(item.clientMessageId, setTimeout(() => {
      timers.delete(item.clientMessageId)
      if (item.state !== 'sending') return
      item.state = 'unknown'
      item.reason = '等待确认超时，可能已保存；请原编号重试'
    }, 8000))
  } catch (error) {
    item.state = 'unknown'
    item.reason = error instanceof Error ? error.message : '尚未确认保存，请原编号重试'
  }
}
```

**代码怎样完成：** sendMessage 创建 UUID，先把待发送对象加入 outgoing，并尝试 persist，再 transmit。8 秒没确认标 unknown；publish 抛错也保守标 unknown。同一待确认对象重试继续使用原 clientMessageId。存储失败时明确降级为内存，不假装已落盘。

**怎样核对：** 读 transmit 与模板“原编号重试”的绑定；在测试环境模拟断线，观察原文仍在待确认列表。

**现有验证入口：** [frontend/tests/stage2.mjs](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/frontend/tests/stage2.mjs)、[frontend/tests/stage7a.mjs](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/frontend/tests/stage7a.mjs)。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R32 切换会话分别保存草稿，重新入群不复用旧成员草稿

**具体需求：** 给 Bob 的半句话切到 Carol 后不能串过去；同一个群重新加入后不用旧身份草稿。


源码：[frontend/src/views/ChatView.vue](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/frontend/src/views/ChatView.vue)，第 145–152 行。以下是原文件连续节选，未改写为示意代码。

```vue
function draftKey(conversation: Conversation) { return conversation.type === 'GROUP' ? `${conversation.id}:${conversation.membershipVersion}` : conversation.id }
watch(draft, value => { if (active.value) drafts.value[draftKey(active.value)] = value; persist() }, { flush: 'sync' })
// 超时提示和重试按钮会增加气泡高度；原本在底部时继续保持按钮可见。
watch(outgoing, () => { if (atBottom.value && !loadingOlder.value) void scrollBottom() }, { deep: true })
const statusText = computed(() => ({
  connecting: '正在连接', connected: '实时在线', disconnected: '连接中断，正在重连', error: detail.value || '连接异常',
}[status.value]))
const stateText: Record<SendState, string> = { sending: '发送中', saved: '已保存', unknown: '结果未知', failed: '发送失败' }
```

**代码怎样完成：** 普通单聊按会话号分草稿，群聊用 conversationId:membershipVersion。监听输入更新对应草稿；持久保存由 persist 和 LocalCache.saveUI 处理。切会话 selectConversation 恢复对应值；成员版本变化时 reconcileMemberships 清旧版本。

**怎样核对：** 写两份未发送草稿，来回切换；对照 selectConversation 的 draft.value 赋值。

**现有验证入口：** [frontend/tests/stage6a.mjs](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/frontend/tests/stage6a.mjs)、[frontend/tests/stage7a.mjs](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/frontend/tests/stage7a.mjs)。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R33 加载旧消息时尽量保留阅读位置，迟到响应不覆盖新会话

**具体需求：** 读到一半加载更早历史，页面不应突然跳到底；用户切去另一个会话时旧请求不能盖过新内容。


源码：[frontend/src/views/ChatView.vue](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/frontend/src/views/ChatView.vue)，第 358–385 行。以下是原文件连续节选，未改写为示意代码。

```vue
async function loadOlder() {
  if (!active.value || !nextBeforeSeq.value || loadingOlder.value || !hasMore.value) return
  loadingOlder.value = true
  const version = selectionVersion
  const conversationId = active.value.id
  const cache = synchronizer.caches.get(conversationId)
  if (!cache) { loadingOlder.value = false; return }
  try {
    const page = await listMessages(conversationId, nextBeforeSeq.value)
    if (version !== selectionVersion || !synchronizer.current(cache)) return
    if (page.membershipVersion !== cache.conversation.membershipVersion) { synchronizer.remove(conversationId); clearActive(); void refreshConversations(); return }
    // 在响应到达时捕获位置，允许用户在等待期间继续滚动。
    const list = messageList.value
    const anchor = list ? [...list.querySelectorAll<HTMLElement>('[data-message-id]')]
      .find(row => row.getBoundingClientRect().bottom > list.getBoundingClientRect().top) : undefined
    const top = anchor?.getBoundingClientRect().top ?? 0
    historyError.value = ''
    cache.hasMore = page.hasMore; cache.nextBeforeSeq = page.nextBeforeSeq
    synchronizer.merge(cache, page.messages)
    hasMore.value = page.hasMore
    nextBeforeSeq.value = page.nextBeforeSeq
    // 历史布局和锚点校正完成前继续保持加载状态，迟到实时回调不能抢先跟随到底部。
    await nextTick()
    if (list && anchor?.isConnected) list.scrollTop += anchor.getBoundingClientRect().top - top
    onScroll()
  } catch (error) { if (version === selectionVersion) historyError.value = error instanceof Error ? error.message : '历史消息加载失败，请重试' }
  finally { if (version === selectionVersion) loadingOlder.value = false }
}
```

**代码怎样完成：** 先记录 selectionVersion 和会话，响应后核对仍是当前选择与缓存。找当前可见消息元素作为 anchor；合并历史、等待 DOM 更新后，按锚点 top 的变化修正 scrollTop。该功能是前端布局与异步响应管理，不是 SQL 排序自动完成的。

**怎样核对：** 在足够长的历史里滚动、加载，核对当前阅读消息位置；再快速切换会话。

**现有验证入口：** [frontend/tests/stage2.mjs](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/frontend/tests/stage2.mjs)。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

## 11 断线补齐的小需求

### R34 重连后按连续位置分页补齐，固定本轮上界

**具体需求：** 本地已有到 100，断线期间产生 101–180；重连后分页取回这些消息。


源码：[backend/src/main/java/com/example/chat/chat/ChatService.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/chat/ChatService.java)，第 58–80 行。以下是原文件连续节选，未改写为示意代码。

```java
    @Transactional
    public ChatDtos.SyncPage sync(long userId, long conversationId, long afterSeq, Long throughSeq,
            long membershipVersion, int limit) {
        // 与发送和成员操作使用相同的行锁。每一页都重新鉴权，不信任旧游标。
        Long last = chats.lockLastSeq(conversationId);
        if (last == null) throw notFound();
        requireMember(userId, conversationId);
        var member = chats.membership(conversationId, userId);
        if (member.membershipVersion() != membershipVersion)
            throw new ChatException(HttpStatus.CONFLICT, "MEMBERSHIP_CHANGED", "成员身份已变化，请重新打开会话");
        if (limit < 1 || limit > 100 || afterSeq < 0 || afterSeq > last ||
                (throughSeq != null && (throughSeq < afterSeq || throughSeq > last)))
            throw new ChatException(HttpStatus.BAD_REQUEST, "INVALID_SYNC_CURSOR", "补齐游标或每页数量无效，请重新加载会话");
        long upper = throughSeq == null ? last : throughSeq;
        long start = Math.max(afterSeq, Math.max(0, member.joinedSeq() - 1));
        // 固定本轮上界，避免新消息不断到来使补齐永远无法结束。
        List<ChatMapper.MessageRow> rows = chats.findAfter(conversationId, userId, start, upper, limit + 1);
        boolean more = rows.size() > limit;
        var messages = rows.stream().limit(limit).map(ChatDtos::view).toList();
        long next = more ? Long.parseLong(messages.getLast().seq()) : upper;
        return new ChatDtos.SyncPage(messages, more, Long.toString(next), Long.toString(upper),
                Long.toString(member.membershipVersion()), Long.toString(member.joinedSeq()));
    }
```

**代码怎样完成：** afterSeq 是已连续持有的位置，throughSeq 是本轮终点，首轮不传时捕获当前 last。后续页沿用上界，否则群里一直有人说话就可能永远追不上。每页重新验成员和版本，SQL 用 (after,through]。最多 100 条/页，前端请求 50。

**怎样核对：** 用 100→180 的例子推导：第一批 101–150，第二批 151–180；若此时又有 181，下一轮再补。

**现有验证入口：** [backend/src/test/java/com/example/chat/chat/SyncIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/chat/SyncIntegrationTest.java) 的 fixedUpperBoundPagesMatchDatabaseEvenWithConcurrentNewMessages。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R35 乱序或重复收到实时消息时合并去重，不能跳过缺口

**具体需求：** 当前连续到 100，实时先收到 105；不能直接把游标改成 105，漏掉 101–104。


源码：[frontend/src/api/conversationSync.ts](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/frontend/src/api/conversationSync.ts)，第 66–84 行。以下是原文件连续节选，未改写为示意代码。

```typescript
  merge(cache: ConversationCache, incoming: ChatMessage[]) {
    if (!this.current(cache)) return
    const merged = new Map(cache.messages.map(m => [m.id, m]))
    for (const message of incoming) if (message.conversationId === cache.conversation.id &&
      BigInt(message.seq) >= BigInt(cache.conversation.joinedSeq)) merged.set(message.id, message)
    cache.messages = [...merged.values()].sort((a,b) => BigInt(a.seq) < BigInt(b.seq) ? -1 : 1)
    // 向上加载历史后扩大本地连续覆盖范围；同步位置本身不倒退。
    if (cache.baselineSeq !== null && cache.messages[0] && BigInt(cache.messages[0].seq) - 1n < BigInt(cache.baselineSeq)) {
      cache.baselineSeq = (BigInt(cache.messages[0].seq) - 1n).toString()
    }
    if (cache.cursor !== null) {
      const present = new Set(cache.messages.map(m => m.seq))
      let next = BigInt(cache.cursor)
      // 实时收到 105 不能跨过尚未补齐的 101～104。
      while (present.has((next + 1n).toString())) next++
      cache.cursor = next.toString()
    }
    this.changed(cache)
  }
```

**代码怎样完成：** Map 以数据库 message.id 合并，再按 seq 的 BigInt 排序。cursor 只在 next+1 存在时一步步前进。收到 105 可以展示到集合中，但连续位置仍 100，后续 sync 从 100 补。BigInt 与字符串避免 Java BIGINT 在普通 JS Number 中丢精度。

**怎样核对：** 把重复 messageId 和有缺口的 seq 带入代码手工推演；不要直接在真实数据库删消息练习。

**现有验证入口：** [frontend/tests/stage6a.mjs](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/frontend/tests/stage6a.mjs)。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R36 第一次打开只取最新一页作为基线，旧历史按需加载

**具体需求：** 一个群有一万条消息，新设备不必先下载一万条才能显示最近聊天。


源码：[frontend/src/api/conversationSync.ts](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/frontend/src/api/conversationSync.ts)，第 91–105 行。以下是原文件连续节选，未改写为示意代码。

```typescript
      if (cache.cursor === null) {
        const page = await listMessages(cache.conversation.id, undefined, run.signal)
        if (!valid()) return
        if (page.membershipVersion !== cache.conversation.membershipVersion) { this.remove(cache.conversation.id); this.membershipChanged(); return }
        cache.conversation = { ...cache.conversation, joinedSeq: page.joinedSeq }
        cache.nextBeforeSeq = page.nextBeforeSeq; cache.hasMore = page.hasMore
        const baseline = page.messages[0] ? (BigInt(page.messages[0].seq) - 1n).toString() : page.snapshotSeq
        // 基线HTTP返回前可能先到旧Outbox帧；丢弃有意未下载范围的孤立片段，保留新实时消息。
        cache.messages = cache.messages.filter(message => BigInt(message.seq) > BigInt(baseline))
        this.merge(cache, page.messages)
        // 首屏之前是有意未下载的旧历史；snapshotSeq 来自与首屏相同的事务。
        cache.cursor = page.snapshotSeq
        cache.baselineSeq = baseline
        this.merge(cache, [])
      }
```

**代码怎样完成：** listMessages 返回最新页及同一事务快照的 snapshotSeq。最新页第一条前一位是 baseline，cursor 先建立到 snapshotSeq，再处理更晚的实时数据。首屏之前是有意没下载的旧历史；加载旧历史使用另一套 beforeSeq，不要求首次把全部历史存到浏览器。

**怎样核对：** 找 cache.baselineSeq 与 cache.cursor 的不同用途；“没缓存远古历史”不等于“断线补齐丢消息”。

**现有验证入口：** [backend/src/test/java/com/example/chat/chat/SyncIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/chat/SyncIntegrationTest.java) 的 latestPageSnapshotIsBaselineAndOlderHistoryIsIndependent。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R37 成员版本改变或失去权限时，停止旧同步并移除旧缓存入口

**具体需求：** 被移除后重新加入同一群，旧请求响应和旧游标不能沿用为新成员身份。


源码：[frontend/src/api/conversationSync.ts](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/frontend/src/api/conversationSync.ts)，第 29–39 行。以下是原文件连续节选，未改写为示意代码。

```typescript
  ensure(conversation: Conversation) {
    let cache = this.caches.get(conversation.id)
    if (cache && cache.conversation.membershipVersion !== conversation.membershipVersion) {
      this.remove(conversation.id); cache = undefined
    }
    if (!cache) {
      cache = { conversation, messages: [], cursor: null, baselineSeq: null, restored: false, durableCursor: null, nextBeforeSeq: null, hasMore: false, phase: 'idle', error: '' }
      this.caches.set(conversation.id, cache)
    } else cache.conversation = conversation
    return cache
  }
```

源码：[frontend/src/api/conversationSync.ts](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/frontend/src/api/conversationSync.ts)，第 52–64 行。以下是原文件连续节选，未改写为示意代码。

```typescript
  remove(id: string) {
    const cache = this.caches.get(id)
    cache?.run?.abort()
    this.caches.delete(id)
    if (cache) this.retired(id, cache.conversation.membershipVersion)
  }
  pause() {
    for (const cache of this.caches.values()) {
      cache.run?.abort(); cache.run = undefined
      if (cache.phase === 'syncing') cache.phase = 'idle'
      this.changed(cache)
    }
  }
```

**代码怎样完成：** ensure 发现版本变化就 remove；remove 中 abort 在途请求并调用 retired 清理该版本。sync 响应也比对 membershipVersion，401/404 或 MEMBERSHIP_CHANGED 会停止旧路径。后端仍有 R34 的版本核验，前端不能通过不更新页面保留旧权限。

**怎样核对：** 看 SyncIntegrationTest 的重入版本测试和前端 catch 分支。

**现有验证入口：** [backend/src/test/java/com/example/chat/chat/SyncIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/chat/SyncIntegrationTest.java) 的 rejoiningRejectsOldVersionAndCannotReadOldMessagesWithForgedCursor、syncWaitingBehindRemovalChecksNewPermissions。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

## 12 本地缓存的小需求

### R38 消息、草稿和待确认内容可以在浏览器重新打开后恢复

**具体需求：** 同一次有效登录重新打开页面，恢复已经保存的会话快照、草稿和待确认消息。


源码：[frontend/src/api/localCache.ts](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/frontend/src/api/localCache.ts)，第 4–18 行。以下是原文件连续节选，未改写为示意代码。

```typescript
// 不存凭证。所有公开编号只划分缓存；权限仍由 Java/MySQL 判断。
export const CACHE_DB = 'chujian-cache-v1'
const stores = ['scopes', 'grants', 'conversations', 'ui'] as const
type StoreName = typeof stores[number]
type Scope = { key: string; loginId: string; closed: boolean }
type Grant = { key: string; scope: string; id: string; version: string; active: boolean; generation?: string; hasSnapshot?: boolean }
export interface Snapshot {
  cacheGeneration?: string
  conversation: Conversation
  messages: ChatMessage[]
  baselineSeq: string | null
  cursor: string | null
  nextBeforeSeq: string | null
  hasMore: boolean
}
```

源码：[frontend/src/api/localCache.ts](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/frontend/src/api/localCache.ts)，第 28–29 行。以下是原文件连续节选，未改写为示意代码。

```typescript
export const identityKey = (user: CurrentUser) => `${user.id}:${user.deviceId}:${user.loginId}`
export const conversationDraftKey = (c: Conversation) => c.type === 'GROUP' ? `${c.id}:${c.membershipVersion}` : c.id
```

**代码怎样完成：** IndexedDB 有 scopes/grants/conversations/ui 四类存储。scope 含 userId、deviceId、loginId，会话再带成员版本，不把所有账号缓存混在一个固定数组。保存的是业务数据和公开编号；登录凭证仍是 HttpOnly Cookie，不写进 IndexedDB。

**怎样核对：** 看 LocalCache.reconcile 恢复 snapshots/drafts/outgoing 的分支；浏览器删除站点数据后旧缓存自然不在，需重新取。

**现有验证入口：** [frontend/tests/stage7a.mjs](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/frontend/tests/stage7a.mjs)。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R39 恢复缓存之前先向服务器确认当前身份和会话权限

**具体需求：** 缓存里有某个群的旧消息，若已被踢出，不应登录恢复时先闪出旧群内容。


源码：[frontend/src/views/ChatView.vue](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/frontend/src/views/ChatView.vue)，第 218–251 行。以下是原文件连续节选，未改写为示意代码。

```vue
async function loadConversation() {
  if (booting || disposed) return
  booting = true
  loading.value = true
  detail.value = ''
  try {
    conversations.value = await listConversations()
    if (disposed) return
    // /auth/me 已完成；/conversations 再确认本次成员版本，之后才读取并展示持久内容。
    restoringCache = true
    const restored = await localCache.reconcile(conversations.value)
    if (disposed) return
    drafts.value = { ...restored.drafts, ...tabStored?.drafts, ...drafts.value }
    if (tabStored?.groupVersions) groupVersions.value = tabStored.groupVersions
    const restoredOutgoing = new Map(restored.outgoing.map(item => [item.clientMessageId, item]))
    for (const item of tabStored?.outgoing || []) if (conversations.value.some(c => c.id === item.conversationId &&
      (c.type !== 'GROUP' || c.membershipVersion === item.membershipVersion))) restoredOutgoing.set(item.clientMessageId, item)
    tabStored = null
    for (const item of outgoing.value) restoredOutgoing.set(item.clientMessageId, item)
    outgoing.value = [...restoredOutgoing.values()].map(item => item.state === 'sending'
      ? { ...item, state: 'unknown', reason: '页面重新打开，保存结果尚未确认，请补齐或原编号重试' } : item)
    restoringCache = false; cacheReady = true
    reconcileMemberships(conversations.value)
    synchronizer.reconcile(conversations.value)
    synchronizer.restore(restored.snapshots)
    cacheNotice.value = restored.snapshots.length ? `已从 IndexedDB 恢复 ${restored.snapshots.length} 个会话；继续补齐新消息` : '首次打开会话，从最新一页建立缓存'
    if (conversations.value[0]) void selectConversation(conversations.value[0], false)
    syncAll()
    await reconnect()
  } catch (error) {
    detail.value = `无法完成会话权限确认，暂不展示持久缓存。${error instanceof Error ? error.message : '加载聊天失败'}`
    status.value = 'error'
  } finally { loading.value = false; booting = false }
}
```

**代码怎样完成：** App 已完成 /auth/me；ChatView 再取当前 conversations 和成员版本，成功后才 reconcile、restore 持久数据。服务器权限确认失败时暂不展示持久缓存。因此当前不是完全离线冷启动也能浏览全部旧聊天的产品。

**怎样核对：** 把加载顺序读成“先登录确认→会话确认→缓存恢复”，不能调换成先展示再检查。

**现有验证入口：** [frontend/tests/stage7b.mjs](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/frontend/tests/stage7b.mjs)。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R40 本地事务真正完成后，才把消息算作持久保存

**具体需求：** IndexedDB 的一次 put 成功，后续事务仍可能中止；不能提前 ACK。


源码：[frontend/src/api/localCache.ts](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/frontend/src/api/localCache.ts)，第 57–69 行。以下是原文件连续节选，未改写为示意代码。

```typescript
// 所有写事务都包含 scopes/grants，因此撤销、成员变化与在途写入串行化。
async function transaction<T>(body: (s: Record<StoreName, IDBObjectStore>, result: (value: T) => void) => void): Promise<T> {
  const db = await database()
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction([...stores], 'readwrite', { durability: 'strict' })
    const s = Object.fromEntries(stores.map(name => [name, tx.objectStore(name)])) as Record<StoreName, IDBObjectStore>
    let value: T
    tx.oncomplete = () => resolve(value)
    tx.onabort = () => reject(writeErrors.get(tx) || tx.error || new Error('本地事务已中止，未持久化'))
    tx.onerror = () => { /* 由 abort 统一报告；不阻止浏览器回滚。 */ }
    try { body(s, next => { value = next }) } catch (error) { abort(tx); reject(error) }
  })
}
```

**代码怎样完成：** transaction 创建 readwrite 严格持久偏好的事务；tx.oncomplete 才 resolve，tx.onabort reject。put 的 request success 不等于整个事务成功。saveSnapshot 把消息与连续游标放同一记录提交，返回成功游标后 ChatView 才更新 durableCursor 并触发设备确认。

**怎样核对：** 看 saveSnapshot 的 put 和 ChatView.saveCache 的 await；不要只看一个 onsuccess。

**现有验证入口：** [frontend/tests/stage7b.mjs](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/frontend/tests/stage7b.mjs)、[frontend/tests/stage7c.mjs](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/frontend/tests/stage7c.mjs)。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R41 存储失败时提示降级，不推进持久游标

**具体需求：** 磁盘空间不足、浏览器不支持或事务中止时，当前页面仍可用内存聊天，但需明确提示。


源码：[frontend/src/api/localCache.ts](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/frontend/src/api/localCache.ts)，第 129–131 行。以下是原文件连续节选，未改写为示意代码。

```typescript
  private failure(error: unknown) {
    this.failed(`本地缓存未保存：${error instanceof Error ? error.message : '存储不可用或空间不足'}。当前使用内存；关闭前请复制未确认原文，可重试本地保存。`)
  }
```

源码：[frontend/src/api/localCache.ts](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/frontend/src/api/localCache.ts)，第 268–279 行。以下是原文件连续节选，未改写为示意代码。

```typescript
    } catch (error) { this.failure(error); return null }
  }
  // 仅从已提交事务读取；ACK 调用者不得使用内存 cursor 代替这份快照。
  async committed(c: Conversation): Promise<Snapshot | null> {
    if (this.closed) return null
    return transaction<Snapshot | null>((s,done) => {
      this.guard(s,c,() => {
        const q=s.conversations.get(key(this.scope,c.id,c.membershipVersion))
        q.onsuccess=()=>done(q.result && validSnapshot(q.result,c) && q.result.cacheGeneration ? q.result : null)
      },()=>done(null))
    })
  }
```

**代码怎样完成：** failure 显示“本地缓存未保存”与内存降级；saveSnapshot 失败返回 null，durableCursor 不提前。committed 只读取已提交并通过有效性核对的快照。保存失败后的内容不能宣传为刷新一定不会丢失，页面提供重试本地保存。

**怎样核对：** 看 stage7c 的事务中止场景，核对消息存在于内存但没有提交就不发推进 ACK。

**现有验证入口：** [frontend/tests/stage7c.mjs](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/frontend/tests/stage7c.mjs)。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R42 退出、撤权后，迟到写入和其他标签页不能把旧缓存复活

**具体需求：** 页面旧请求还没结束时退出，不能在清理后又把旧消息写回来。


源码：[frontend/src/api/localCache.ts](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/frontend/src/api/localCache.ts)，第 89–105 行。以下是原文件连续节选，未改写为示意代码。

```typescript
export async function clearPersistentCache(keepLoginId?: string, removeLoginId?: string) {
  // 已排队的事务会先提交，随后本事务清理；更晚的写被墓碑拒绝。
  await transaction<void>((s, done) => {
    const request = s.scopes.getAll()
    request.onsuccess = () => {
      for (const scope of request.result as Scope[]) if (scope.loginId !== keepLoginId && (!removeLoginId || scope.loginId === removeLoginId)) {
        s.scopes.put({ ...scope, closed: true })
        if (!scope.closed) request.transaction!.addEventListener('complete', () => broadcast({ type: 'logout', loginId: scope.loginId }))
        for (const name of ['grants', 'conversations', 'ui'] as const) {
          const rows = s[name].getAll()
          rows.onsuccess = () => { for (const row of rows.result) if (row.scope === scope.key) s[name].delete(row.key) }
        }
      }
      done()
    }
  })
}
```

源码：[frontend/src/api/localCache.ts](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/frontend/src/api/localCache.ts)，第 221–232 行。以下是原文件连续节选，未改写为示意代码。

```typescript
  private guard(s: Record<StoreName, IDBObjectStore>, c: Conversation, action: () => void, denied: () => void) {
    const scope = s.scopes.get(this.scope)
    scope.onsuccess = () => {
      if (this.closed || !scope.result || scope.result.closed) { denied(); return }
      const grant = s.grants.get(key(this.scope, c.id))
      grant.onsuccess = () => {
        if (!grant.result?.active || grant.result.version !== c.membershipVersion ||
          (this.generations.has(key(c.id,c.membershipVersion)) && this.generations.get(key(c.id,c.membershipVersion)) !== grant.result.generation)) { denied(); return }
        action()
      }
    }
  }
```

**代码怎样完成：** 清理先在 scopes 写 closed 墓碑，再删内容；所有写事务都包含 scopes/grants，guard 检查 closed、active、成员版本、缓存代次。旧写即使随后到达也不能重新授权。BroadcastChannel 通知其他页复查或退出，广播本身不授予权限。

**怎样核对：** 查 retire 对旧成员版本设 inactive；墓碑不是物理文件，而是保留的“这个范围已失效”状态。

**现有验证入口：** [frontend/tests/stage7b.mjs](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/frontend/tests/stage7b.mjs)。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

## 13 多设备与设备 ACK 的小需求

### R43 同一账号的不同浏览器设备可以并存，同一设备重登使旧登录失效

**具体需求：** Alice 在 Edge 和 Chrome 登录时各有设备；Edge 重登不能覆盖 Chrome 的路由。


源码：[frontend/src/api/auth.ts](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/frontend/src/api/auth.ts)，第 39–48 行。以下是原文件连续节选，未改写为示意代码。

```typescript
export async function login(username: string, password: string): Promise<CurrentUser> {
  let clientDeviceKey: string
  try {
    clientDeviceKey = localStorage.getItem('chat-device-key') || crypto.randomUUID()
    localStorage.setItem('chat-device-key', clientDeviceKey)
  } catch { clientDeviceKey = crypto.randomUUID() }
  const browser = /Edg\//.test(navigator.userAgent) ? 'Edge' : /Firefox\//.test(navigator.userAgent) ? 'Firefox' : /Chrome\//.test(navigator.userAgent) ? 'Chrome' : '浏览器'
  const response = await request('login', { method: 'POST', body: JSON.stringify({ username, password, clientDeviceKey, deviceName: `${browser} · 浏览器设备` }) })
  return parseUser(await response.json())
}
```

源码：[backend/src/main/java/com/example/chat/auth/DeviceMapper.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/auth/DeviceMapper.java)，第 9–13 行。以下是原文件连续节选，未改写为示意代码。

```java
    @Insert("""
        INSERT INTO devices(id,user_id,client_device_key,name) VALUES(#{id},#{userId},#{key},#{name})
        ON DUPLICATE KEY UPDATE name=VALUES(name),revoked_at=NULL,last_seen_at=CURRENT_TIMESTAMP(6)
        """)
    void upsert(@Param("id") String id, @Param("userId") long userId, @Param("key") String key, @Param("name") String name);
```

**代码怎样完成：** 浏览器 localStorage 保留 clientDeviceKey，服务端按 (userId,clientDeviceKey) 登记设备；同设备重登复用设备并撤销该设备旧 sessions，再创建新的 loginId。不同浏览器存储独立，设备不同。两个同源普通标签通常共享设备号和 Cookie，不算两个独立设备；不能把它当硬件不可伪造身份证。

**怎样核对：** 分别用 Edge、Chrome 登录同一账号看设备页；本轮没有替你执行登录操作。

**现有验证入口：** [backend/src/test/java/com/example/chat/auth/DeviceIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/auth/DeviceIntegrationTest.java) 的 isolatedLoginsAndDeviceListingAreOwned、reloginReusesOnlyOwnedDeviceAndRotatesBrowserState。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R44 可以查看自己的设备，并撤销其中一个设备

**具体需求：** Alice 能让自己另一台设备退出，不能撤销 Bob 的设备。


源码：[backend/src/main/java/com/example/chat/auth/AuthService.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/auth/AuthService.java)，第 95–116 行。以下是原文件连续节选，未改写为示意代码。

```java
    public java.util.List<DeviceView> listDevices(String token) {
        var user=currentUser(token);
        String current=sessions.deviceId(hashToken(token));
        return devices.list(Long.parseLong(user.id())).stream().map(d -> new DeviceView(
                d.id(),d.name(),d.id().equals(current),d.lastSeenAt(),d.state())).toList();
    }

    @Transactional(isolation=org.springframework.transaction.annotation.Isolation.READ_COMMITTED)
    public void revokeDevice(String token, String deviceId) {
        var user=currentUser(token);
        long userId=Long.parseLong(user.id());
        if(devices.lockOwned(deviceId,userId)==null)
            throw new AuthException(HttpStatus.NOT_FOUND,"DEVICE_NOT_FOUND","设备不存在或不属于你");
        devices.revoke(deviceId,userId);
        revokeSessions(deviceId);
    }

    private void revokeSessions(String deviceId) {
        var hashes=sessions.activeHashes(deviceId);
        sessions.revokeDevice(deviceId);
        events.publishEvent(new SessionsRevoked(hashes));
    }
```

**代码怎样完成：** listDevices 只查当前 user；revokeDevice 先 lockOwned(deviceId,userId)，不属于自己返回 404；标撤销并撤销该设备 sessions，事务提交后连接监听事件关闭旧连接。ACTIVE/REVOKED/EXPIRED 是登录授权状态，不是毫秒级 socket 在线状态。

**怎样核对：** 对照 ChatSocketAuthorization.revoked 的 @TransactionalEventListener：事务回滚时不应误踢设备。

**现有验证入口：** [backend/src/test/java/com/example/chat/auth/DeviceIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/auth/DeviceIntegrationTest.java) 的 revocationInvalidatesCookieTicketsSendAndSyncButLeavesOtherDevice、rolledBackRevocationKeepsCredentialsValid。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R45 设备 ACK 只能确认服务器发过的完整批次，进度不能倒退

**具体需求：** 不能让客户端随口报“我已经收到第 10000 条”就被服务端相信。


源码：[backend/src/main/java/com/example/chat/chat/DeviceSyncService.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/chat/DeviceSyncService.java)，第 72–81 行。以下是原文件连续节选，未改写为示意代码。

```java
    public Progress ack(String token,long id,Ack request) {
        var c=context(token,id,request.membershipVersion());
        var row=require(c,id,request.membershipVersion(),request.generation());
        var batch=sync.batchById(request.batchId());
        if(batch==null || !batch.generation().equals(row.generation()) || request.throughSeq()!=batch.toSeq() || batch.fromSeq()>row.ackSeq())
            throw error(HttpStatus.BAD_REQUEST,"INVALID_ACK_RANGE","只能确认本代次已发放且可连续衔接的完整批次");
        sync.advance(row.generation(),batch.toSeq());
        latency.ackAfterCommit(c.user,c.device,id,row.ackSeq(),batch.toSeq());
        return progress(sync.generation(row.generation()));
    }
```

源码：[backend/src/main/java/com/example/chat/chat/DeviceSyncMapper.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/chat/DeviceSyncMapper.java)，第 15–15 行。以下是原文件连续节选，未改写为示意代码。

```java
    @Update("UPDATE device_sync_generations SET ack_seq=GREATEST(ack_seq,#{seq}),updated_at=CURRENT_TIMESTAMP(6) WHERE generation=#{id}")
```

**代码怎样完成：** context 重查登录、设备关联、群成员和版本；require 重查 generation；batch 必须属于本代次，throughSeq 必须等于批次终点，fromSeq 不得跨过已确认位置。SQL 用 GREATEST 防重试或迟到 ACK 把进度往回写。设备 ACK 是持久处理声明，不是用户阅读证明。

**怎样核对：** 看盗用 generation、batchId 仍被拒绝的测试；公开编号不是凭证。

**现有验证入口：** [backend/src/test/java/com/example/chat/chat/DeviceAckIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/chat/DeviceAckIntegrationTest.java) 的 repeatedDelayedAndConcurrentAcksNeverRegressOrSkipUnissuedRanges、stolenGenerationBatchAndConversationAreNotCredentials。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R46 ACK 前逐条对照已提交本地快照，缺一条就先等待补齐

**具体需求：** 本地最大 seq 看起来很大但中间缺了消息，不应确认整个批次。


源码：[frontend/src/api/deviceAck.ts](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/frontend/src/api/deviceAck.ts)，第 49–66 行。以下是原文件连续节选，未改写为示意代码。

```typescript
      for (;;) {
        snapshot=await this.cache.committed(c)
        if (this.abort.signal.aborted || !snapshot || snapshot.cacheGeneration !== generation) return
        // 用已提交的连续位置和逐条消息编号核验批次，不能只比较最大序号。
        const present=new Map(snapshot.messages.map(m=>[m.seq,m.id]))
        if (snapshot.cursor===null || BigInt(batch.toSeq)>BigInt(snapshot.cursor) ||
          batch.messages.some(m=>present.get(m.seq)!==m.id)) { state.phase='waiting'; return }
        const progress=await request<Progress>(`${path}/ack`,{...options,method:'POST',body:JSON.stringify({
          generation,batchId:batch.batchId,membershipVersion:c.membershipVersion,throughSeq:batch.toSeq,
        })})
        // 响应失败时保留原批次，下一次仍提交同一个编号。
        if (this.abort.signal.aborted || (await this.cache.committed(c))?.cacheGeneration!==generation) return
        this.pending.delete(key); state.cursor=progress.ackSeq; this.changed()
        if (BigInt(progress.ackSeq)>=BigInt(snapshot.cursor!)) { state.phase='confirmed'; return }
        batch=await request<Delivery>(`${path}/batch?generation=${generation}&membershipVersion=${c.membershipVersion}`,options)
        this.pending.set(key,batch)
        if (batch.fromSeq===batch.toSeq) { state.phase='waiting'; return }
      }
```

**代码怎样完成：** 每次 await cache.committed；用 seq→messageId 映射核对 batch.messages 的每一条。要求 batch.toSeq 不超过本地连续 cursor。请求失败保留同一个 pending 批次供重试，成功才删除。内存里收到或显示过不足以调用推进 ACK。

**怎样核对：** 用本地有 101、103、缺 102 的例子推演 present 检查和连续 cursor。

**现有验证入口：** [frontend/tests/stage7c.mjs](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/frontend/tests/stage7c.mjs)；[backend/src/test/java/com/example/chat/chat/DeviceAckIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/chat/DeviceAckIntegrationTest.java)。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R47 本地缓存丢失时建立新代次，不能直接采用旧服务端进度

**具体需求：** 清浏览器缓存后服务器还记着 ACK 到 500，新页面不能假装本地也有 1–500。


源码：[backend/src/main/java/com/example/chat/chat/DeviceSyncService.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/chat/DeviceSyncService.java)，第 43–60 行。以下是原文件连续节选，未改写为示意代码。

```java
    public Delivery initialize(String token,long id,Init request) {
        var c=context(token,id,request.membershipVersion());
        if(request.generation()==null || !request.generation().matches("[0-9a-fA-F-]{36}")) throw error(HttpStatus.BAD_REQUEST,"INVALID_GENERATION","缓存代次编号无效");
        var current=active(c,id,request.membershipVersion());
        if(current!=null && current.generation().equals(request.generation())) {
            var initial=sync.initial(current.generation(),current.baselineSeq());
            return delivery(c,current,current.baselineSeq(),initial.toSeq());
        }
        if(sync.generation(request.generation())!=null || !Objects.equals(current==null?null:current.generation(),request.expectedGeneration()))
            throw error(HttpStatus.CONFLICT,"CACHE_GENERATION_CHANGED","缓存代次已变化，旧初始化不能覆盖新代次");
        if(current!=null) sync.retire(current.generation());
        // 初始基线由服务端最新50条决定；客户端不能任意声明已处理到较大序号。
        var rows=chats.findMessages(id,Long.MAX_VALUE,50,c.user);
        long baseline=rows.isEmpty()?c.last:rows.getLast().seq()-1;
        var row=new DeviceSyncMapper.Generation(request.generation(),c.user,c.device,c.login,id,request.membershipVersion(),baseline,baseline,true);
        sync.insert(row);
        return delivery(c,row,baseline,c.last);
    }
```

**代码怎样完成：** generation 绑定用户、设备、login、会话、成员版本。初始化用 expectedGeneration 比较并交换，防旧请求覆盖新代次；最新 50 条决定服务端初始 baseline，不让客户端任意指定很大的起点。前端即便发现服务端 ACK 更靠后，也不推进缺数据的本地 cursor。

**怎样核对：** 读 DeviceAck.confirm 中“服务端领先也不用于推进本地 cursor”的分支。

**现有验证入口：** [backend/src/test/java/com/example/chat/chat/DeviceAckIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/chat/DeviceAckIntegrationTest.java) 的 newGenerationRetiresOldAndCompareAndSwapRejectsLateInitialization。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

## 14 可靠投递 Outbox 的小需求

### R48 消息和待投递事件在同一个 MySQL 事务写入

**具体需求：** 不能消息已经入库却完全没有投递任务，也不能有任务却没有消息。


源码：[backend/src/main/java/com/example/chat/chat/ChatService.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/chat/ChatService.java)，第 104–109 行。以下是原文件连续节选，未改写为示意代码。

```java
        ChatMapper.MessageRow saved = chats.findMessage(chats.lastInsertedId());
        // 与消息使用同一个事务/连接。失败一起回滚，原编号重试走上面的既有消息分支。
        outbox.insert(saved.id());
        latency.saved(senderId, request.clientMessageId(), conversationId, seq, saved.id());
        return new StoredMessage(view(saved), chats.findMemberIds(conversationId));
    }
```

**代码怎样完成：** send 上有 @Transactional，insertMessage 和 outbox.insert 使用同一个数据库事务。事件插入失败使前面的消息及 seq 更新回滚；原编号重试走旧消息分支不会再插事件。这是 MySQL 本地事务，尚未把 MQ 发送纳入同一个原子事务。

**怎样核对：** 看 OutboxIntegrationTest 注入事件插入异常后检查消息数和 last_seq 都回滚。

**现有验证入口：** [backend/src/test/java/com/example/chat/outbox/OutboxIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/outbox/OutboxIntegrationTest.java) 的 messageAndEventCommitTogetherAndActuallyRollbackTogether、eventInsertFailureRollsBackAlreadyInsertedMessageAndSequence。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R49 后台领取任务时有租约，多线程不能同时拥有同一个任务

**具体需求：** 4 个发布线程并行扫描，已经被一个线程锁住的任务让别人先跳过。


源码：[backend/src/main/java/com/example/chat/outbox/OutboxMapper.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/outbox/OutboxMapper.java)，第 11–24 行。以下是原文件连续节选，未改写为示意代码。

```java
    @Select("""
        SELECT * FROM outbox_events
        WHERE delivery_mode='ROCKETMQ' AND ((status='PENDING' AND available_at<=CURRENT_TIMESTAMP(6))
           OR (status='PROCESSING' AND lease_until<=CURRENT_TIMESTAMP(6)))
        ORDER BY id LIMIT 1 FOR UPDATE SKIP LOCKED
        """)
    Event lockNext();

    @Update("""
        UPDATE outbox_events SET status='PROCESSING', attempts=attempts+1,
          lease_token=#{token}, lease_until=TIMESTAMPADD(MICROSECOND,#{micros},CURRENT_TIMESTAMP(6))
        WHERE id=#{id}
        """)
    void claim(@Param("id") long id,@Param("token") String token,@Param("micros") long micros);
```

源码：[backend/src/main/java/com/example/chat/outbox/OutboxQueue.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/outbox/OutboxQueue.java)，第 23–31 行。以下是原文件连续节选，未改写为示意代码。

```java
    // 此短事务只领取任务；网络调用不占用数据库行锁。
    @Transactional(isolation=Isolation.READ_COMMITTED)
    public OutboxMapper.Event claim() {
        var event=events.lockNext();
        if(event==null) return null;
        if(event.attempts()>=maxAttempts) { events.exhausted(event.id());return null; }
        events.claim(event.id(),UUID.randomUUID().toString(),leaseMs*1000);
        return events.find(event.id());
    }
```

**代码怎样完成：** FOR UPDATE SKIP LOCKED 在短事务中挑任务；状态改 PROCESSING、attempts+1、保存随机 lease_token 和到期时间，事务结束后才做网络调用。默认租约 15 秒。过期 PROCESSING 可重新领取，避免进程退出后永久挂住。

**怎样核对：** 读 claim 与 dispatch 是不同方法，SQL 行锁不会一直跨着 MQ 网络调用。

**现有验证入口：** [backend/src/test/java/com/example/chat/outbox/OutboxIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/outbox/OutboxIntegrationTest.java) 的 concurrentClaimsHaveOneOwnerAndExpiredLeaseFencesBothOldSuccessAndFailure。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R50 旧任务持有者不能覆盖新领取者的成功或失败状态

**具体需求：** A 卡住后租约过期，B 重新领取；A 恢复时不能把 B 的任务乱改。


源码：[backend/src/main/java/com/example/chat/outbox/OutboxMapper.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/outbox/OutboxMapper.java)，第 36–52 行。以下是原文件连续节选，未改写为示意代码。

```java
    @Update("""
        UPDATE outbox_events SET status='PUBLISHED', published_at=CURRENT_TIMESTAMP(6),
          last_mq_message_id=#{mqId}, lease_until=NULL, lease_token=NULL
        WHERE id=#{id} AND status='PROCESSING' AND lease_token=#{token}
          AND lease_until>CURRENT_TIMESTAMP(6)
        """)
    int complete(@Param("id") long id,@Param("token") String token,@Param("mqId") String mqId);

    @Update("""
        UPDATE outbox_events SET status=#{status}, last_error=#{error},
          available_at=TIMESTAMPADD(MICROSECOND,#{delayMicros},CURRENT_TIMESTAMP(6)),
          lease_until=NULL, lease_token=NULL
        WHERE id=#{id} AND status='PROCESSING' AND lease_token=#{token}
          AND lease_until>CURRENT_TIMESTAMP(6)
        """)
    int fail(@Param("id") long id,@Param("token") String token,@Param("status") String status,
             @Param("error") String error,@Param("delayMicros") long delayMicros);
```

**代码怎样完成：** UPDATE 的 WHERE 同时检查 id、PROCESSING、lease_token 相同、租约未到期；任一不符更新 0 行。令牌限制旧线程回写，不保证网络中的旧 MQ 发送永远不会发生，系统仍需允许重复传播并去重。

**怎样核对：** 测试让租约实际到期后再回写旧 success/fail，两者都应被拒绝。

**现有验证入口：** [backend/src/test/java/com/example/chat/outbox/OutboxIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/outbox/OutboxIntegrationTest.java)。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R51 投递失败退避重试，达到上限保留 FAILED

**具体需求：** MQ 暂时不可用时别丢任务，也别无限密集重试。


源码：[backend/src/main/java/com/example/chat/outbox/OutboxQueue.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/outbox/OutboxQueue.java)，第 34–41 行。以下是原文件连续节选，未改写为示意代码。

```java
    public boolean fail(OutboxMapper.Event e,Exception cause) {
        // 不把消息正文、凭证或驱动异常原文写进运维状态。
        String reason=cause instanceof OutboxFaults.InjectedFailure ? "LOCAL_INJECTED_FAILURE" :
            cause.getClass().getSimpleName()+": 投递调用失败；请按事件编号检查服务日志";
        long delay=Math.min(maxMs,baseMs*(1L<<Math.min(19,e.attempts()-1)));
        return events.fail(e.id(),e.leaseToken(),e.attempts()>=maxAttempts?"FAILED":"PENDING",reason,delay*1000)==1;
    }
}
```

**代码怎样完成：** 失败后按 attempts 计算指数退避：默认基数 1 秒，延迟上限 30 秒，最大 5 次尝试。达到上限变 FAILED 并保留可排查原因，后续需要显式运维重放。错误原因不直接复制消息正文、凭证或驱动异常内容。

**怎样核对：** 查看默认参数在构造方法；不要把 FAILED 误读成消息从数据库被删除。

**现有验证入口：** [backend/src/test/java/com/example/chat/outbox/OutboxIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/outbox/OutboxIntegrationTest.java) 的 retryUsesRealDatabaseScheduleCapsDelayAndRetainsTerminalFailure、legacyCompletedIsNotRepublishedAndFailedRequiresExplicitReplay。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R52 发布线程忙时不提前领取并堆积一批租约任务

**具体需求：** 工作线程都忙时，不应继续领取许多任务排本地队列，让租约还没发送就过期。


源码：[backend/src/main/java/com/example/chat/outbox/OutboxWorker.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/outbox/OutboxWorker.java)，第 31–49 行。以下是原文件连续节选，未改写为示意代码。

```java
        this.publishers=new ThreadPoolExecutor(parallelism,parallelism,0,TimeUnit.MILLISECONDS,
            new SynchronousQueue<>(),task->new Thread(task,"chat-outbox-publish-"+names.incrementAndGet()),
            new ThreadPoolExecutor.AbortPolicy());
    }
    @Scheduled(fixedDelayString="${app.outbox.poll-ms:25}",scheduler="outboxScheduler")
    public void poll() {
        if(!enabled) return;
        for(int i=0;i<publishers.getMaximumPoolSize();i++) {
            try { publishers.execute(this::drain); }
            catch(RejectedExecutionException busy) { break; }
        }
    }
    private void drain() {
        // Claim only on an available worker: no lease ages while waiting in a local executor queue.
        try { for(int i=0;i<20&&!Thread.currentThread().isInterrupted();i++) {
            var e=queue.claim();if(e==null) break;dispatch(e);
        } }
        catch(Exception e) { log.warn("Outbox polling failed ({})",e.getClass().getSimpleName()); }
    }
```

**代码怎样完成：** 固定线程数加 SynchronousQueue 不缓存额外任务；poll 提交失败就结束本轮。有可用 worker 才在 drain 内 claim，每个 drain 最多处理 20 个。默认 poll 25ms、发布线程 4 个，参数不是已达到某个吞吐数字的证明。

**怎样核对：** 看 OutboxDispatchCapacityTest 在发布器忙时核对没有额外 claim。

**现有验证入口：** [backend/src/test/java/com/example/chat/outbox/OutboxDispatchCapacityTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/outbox/OutboxDispatchCapacityTest.java)。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

## 15 RocketMQ 与实时接收的小需求

### R53 MQ 只传事件身份，SEND_OK 才算已发布

**具体需求：** Outbox 向 MQ 发通知，不能未收到正确确认就标 PUBLISHED。


源码：[backend/src/main/java/com/example/chat/mq/RocketMqTransport.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/mq/RocketMqTransport.java)，第 74–83 行。以下是原文件连续节选，未改写为示意代码。

```java
    public String publish(OutboxMapper.Event event) throws Exception {
        var p=producer;if(p==null)throw new IllegalStateException("MQ producer not ready");
        byte[] body=json.writeValueAsBytes(new Envelope(1,Long.toString(event.id()),Long.toString(event.messageId())));
        var message=new Message(topic,"MESSAGE_SAVED","outbox:"+event.id(),body);
        message.setWaitStoreMsgOK(true);
        SendResult result=p.send(message);
        if(result==null||result.getSendStatus()!=SendStatus.SEND_OK)
            throw new IllegalStateException("MQ confirmation is not SEND_OK");
        return result.getMsgId();
    }
```

**代码怎样完成：** Envelope 携带版本、eventId、messageId；正文仍以 MySQL 为准。同步 send 仅接受 SEND_OK，然后由 Worker 回写发布状态。消息 key 中有 outbox 编号便于关联，但 RocketMQ 的 key 本身不是通用自动去重承诺。PUBLISHED 只证明发布确认，不代表设备收到。

**怎样核对：** 对照 OutboxWorker.dispatch 中 publish→audit→queue.complete 的顺序。

**现有验证入口：** [backend/src/test/java/com/example/chat/outbox/OutboxIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/outbox/OutboxIntegrationTest.java) 的 unknownPublicationConfirmationRetainsPendingAndAuditWithoutMarkingPublished。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R54 消费者重查真实消息和当前接收权限，失败要求重投

**具体需求：** MQ 通知可能重复或迟到；被移除的人不能因为旧通知仍被推送群消息。


源码：[backend/src/main/java/com/example/chat/mq/RocketMqTransport.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/mq/RocketMqTransport.java)，第 88–97 行。以下是原文件连续节选，未改写为示意代码。

```java
            var body=json.readValue(received.getBody(),Envelope.class);
            if(body.version()!=1)throw new IllegalArgumentException("Unsupported event version");
            var event=events.find(Long.parseLong(body.eventId()));
            // 测试清理后可能有旧MQ副本；真实数据以MySQL为准，未知/不匹配事件绝不推送。
            if(event==null)return ConsumeConcurrentlyStatus.CONSUME_SUCCESS;
            if(event.messageId()!=Long.parseLong(body.messageId())||!"ROCKETMQ".equals(event.deliveryMode()))
                throw new IllegalArgumentException("MQ event mapping mismatch");
            var message=chats.findMessage(event.messageId());if(message==null)throw new IllegalStateException("Message missing");
            latency.consumed(message.id(),receivedNanos);
            attempt=audit.consumption(event.id(),received.getMsgId(),group,received.getReconsumeTimes());
```

源码：[backend/src/main/java/com/example/chat/mq/RocketMqTransport.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/mq/RocketMqTransport.java)，第 104–118 行。以下是原文件连续节选，未改写为示意代码。

```java
            int users=publisher.publish(message);
            if("pause-after-consume-push".equals(fault)) {
                audit.consumptionResult(attempt,"PUSHED_UNACKED",users,"LOCAL_PAUSE_AFTER_PUSH");
                awaitFaultCleared(message,fault);
            }
            // 仅记录“即将返回消费成功”；Broker的offset/重投才是消费确认的证据。
            audit.consumptionResult(attempt,"RETURN_SUCCESS",users,null);
            return ConsumeConcurrentlyStatus.CONSUME_SUCCESS;
        }catch(Exception cause) {
            if(attempt!=0)try {audit.consumptionResult(attempt,"RETRY_REQUESTED",null,cause instanceof OutboxFaults.InjectedFailure?"LOCAL_INJECTED_FAILURE":cause.getClass().getSimpleName());}catch(Exception ignored){}
            log.warn("MQ consume failed: id={}, reconsume={}, type={}",received.getMsgId(),received.getReconsumeTimes(),cause.getClass().getSimpleName());
            context.setDelayLevelWhenNextConsume(delayLevel);
            return ConsumeConcurrentlyStatus.RECONSUME_LATER;
        }
    }
```

源码：[backend/src/main/java/com/example/chat/outbox/OutboxPublisher.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/outbox/OutboxPublisher.java)，第 16–23 行。以下是原文件连续节选，未改写为示意代码。

```java
    public int publish(ChatMapper.MessageRow message) {
        var users=sockets.authorizedOnlineUsers(message.conversationId(),message.seq());
        latency.pushed(message.id());
        for(String username:users) messaging.convertAndSendToUser(username,"/queue/messages",ChatDtos.view(message));
        // 返回只说明已向进程内队列提交；出站拦截器在实际发送前继续重新鉴权。
        return users.size();
    }
}
```

**代码怎样完成：** 检查版本、Outbox 与 messageId 映射，查询 MySQL 消息；publisher 找当前授权在线用户并去重用户名，再向个人消息队列提交。异常返回 RECONSUME_LATER。消费成功可能发生多次推送，客户端 R35 按 messageId 合并；没有再次往 messages 插消息。RETURN_SUCCESS 审计只说明即将返回成功，Broker offset/重投记录才是 MQ 消费确认的进一步证据。

**怎样核对：** 看实际出站前的 R55，候选收件人通过不等于之后每个设备都一定有权限。当前只有一个 Java 节点、一个 CLUSTERING 消费组，没有跨网关转发。

**现有验证入口：** [backend/src/test/java/com/example/chat/outbox/OutboxIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/outbox/OutboxIntegrationTest.java) 的 delayedPublisherRechecksDeviceMemberRejoinAndDissolution；[docs/round3-delivery-2026-11-16.md](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/docs/round3-delivery-2026-11-16.md) 中真实 MQ 验证记录。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R55 实际发送到每个设备之前再次检查登录和消息可见性

**具体需求：** 一个用户有两个设备，其中一个刚被撤销；另一个仍有效，不能因为用户名相同就一起放行。


源码：[backend/src/main/java/com/example/chat/chat/ChatSocketAuthorization.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/chat/ChatSocketAuthorization.java)，第 128–147 行。以下是原文件连续节选，未改写为示意代码。

```java
    public Message<?> outbound(Message<?> message, MessageChannel channel) {
        var headers = org.springframework.messaging.simp.SimpMessageHeaderAccessor.wrap(message);
        if (headers.getMessageType() != org.springframework.messaging.simp.SimpMessageType.MESSAGE) return message;
        SocketUser user = connections.get(headers.getSessionId());
        if (user == null) return null;
        try {
            requireActive(user);
            String destination=headers.getDestination();
            // 每人仍只订阅自己的队列；实际投递时再检查群状态、当前成员和本次加入起点。
            if(destination!=null && (destination.startsWith("/queue/messages") || destination.startsWith("/queue/receipts"))) {
                var payload=message.getPayload();
                var body=payload instanceof byte[] bytes ? json.readTree(bytes) : json.valueToTree(payload);
                if(destination.startsWith("/queue/messages")) {
                    if(!chats.canRead(user.userId(),Long.parseLong(body.path("conversationId").asText()),Long.parseLong(body.path("seq").asText()))) return null;
                } else if(!chats.canReadMessage(user.userId(),Long.parseLong(body.path("messageId").asText()))) return null;
            }
            return message;
        }
        catch (Exception exception) { return null; }
    }
```

**代码怎样完成：** 根据目标 sessionId 找到具体 SocketUser；requireActive 查数据库；消息再 canRead，保存回执再 canReadMessage。不通过返回 null 丢弃该出站内容。通道配置还会在交给具体处理器前调用这项检查，防排队期间身份变化。不能仅检查广播开始时的一次名单。

**怎样核对：** 结合 GroupIntegrationTest 的 delayed payload/receipt 与 ChatSocketRecipientTest 看两层过滤。

**现有验证入口：** [backend/src/test/java/com/example/chat/group/GroupIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/group/GroupIntegrationTest.java) 的 outboundRechecksCurrentMembershipForDelayedPayloadAndReceipt；[backend/src/test/java/com/example/chat/chat/ChatSocketRecipientTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/chat/ChatSocketRecipientTest.java)。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

## 16 WebSocket、STOMP、Netty 的小需求

### R56 实时连接使用 60 秒一次性票据，不能重放

**具体需求：** 网页先用正常登录申请票据，再以该票据发 STOMP CONNECT。


源码：[backend/src/main/java/com/example/chat/chat/WebSocketTicketService.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/chat/WebSocketTicketService.java)，第 17–37 行。以下是原文件连续节选，未改写为示意代码。

```java
    @Transactional
    public IssuedTicket issue(long userId, String sessionHash) {
        byte[] bytes = new byte[32];
        random.nextBytes(bytes);
        String token = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
        Instant expiresAt = Instant.now().plusSeconds(TTL_SECONDS);
        tickets.insert(AuthTokenHash.of(token), userId, sessionHash, expiresAt);
        return new IssuedTicket(token, expiresAt);
    }

    @org.springframework.scheduling.annotation.Scheduled(fixedDelay = 60000)
    public void cleanExpiredTickets() { tickets.deleteExpired(); }

    @Transactional
    public WebSocketTicketMapper.TicketRow consume(String token) {
        if (token == null || !token.matches("[A-Za-z0-9_-]{43}")) throw unauthorized();
        String hash = AuthTokenHash.of(token);
        var ticket = tickets.lockUser(hash);
        if (ticket == null || tickets.delete(hash) != 1) throw unauthorized();
        return ticket;
    }
```

**代码怎样完成：** issue 生成随机票据，把哈希、用户、会话哈希、过期时间存 MySQL。consume 锁查询未过期票据再删除；随后 ChatSocketAuthorization.requireActive 继续检查关联登录有效性。一次性消费失败就拒绝 CONNECT。60 秒 TTL 在本类常量，不把 Cookie 放进 WebSocket URL。

**怎样核对：** 在 WebSocketTicketMapper.lockUser 看过期条件，再到 ChatSocketAuthorization 的 CONNECT 分支看 requireActive。

**现有验证入口：** [backend/src/test/java/com/example/chat/chat/ChatIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/chat/ChatIntegrationTest.java) 的 ticketsAreSingleUseAndExpire；[backend/src/test/java/com/example/chat/transport/NettyTransportIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/transport/NettyTransportIntegrationTest.java)。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R57 只允许约定的个人队列和发送地址，订阅完成后才显示已连接

**具体需求：** 客户端不能自己订阅一个公共 topic 窥听所有人消息；连接成功还要等自己的订阅就绪。


源码：[backend/src/main/java/com/example/chat/chat/ChatSocketAuthorization.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/chat/ChatSocketAuthorization.java)，第 115–126 行。以下是原文件连续节选，未改写为示意代码。

```java
        boolean allowed = switch (command) {
            case SEND -> "/app/chat/send".equals(destination) || "/app/chat/ready".equals(destination);
            case SUBSCRIBE -> "/user/queue/messages".equals(destination)
                    || "/user/queue/receipts".equals(destination)
                    || "/user/queue/ready".equals(destination)
                    || "/user/queue/errors".equals(destination);
            default -> false;
        };
        if (!allowed) throw new ChatException(org.springframework.http.HttpStatus.FORBIDDEN,
                "DESTINATION_FORBIDDEN", "不允许访问该实时消息地址");
        return message;
    }
```

源码：[frontend/src/api/chat.ts](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/frontend/src/api/chat.ts)，第 120–135 行。以下是原文件连续节选，未改写为示意代码。

```typescript
    onConnect: () => {
      client.subscribe('/user/queue/ready', () => onState('connected'))
      client.subscribe('/user/queue/messages', (frame: IMessage) => {
        try { onMessage(JSON.parse(frame.body) as ChatMessage) }
        catch { onState('error', '收到无法识别的消息') }
      })
      client.subscribe('/user/queue/errors', (frame: IMessage) => {
        try { onSendError(JSON.parse(frame.body) as ChatError) }
        catch { onState('error', '收到无法识别的发送结果') }
      })
      client.subscribe('/user/queue/receipts', (frame: IMessage) => {
        try { onReceipt(JSON.parse(frame.body) as SendReceipt) }
        catch { onState('error', '收到无法识别的保存确认') }
      })
      client.publish({ destination: '/app/chat/ready', body: '{}' })
    },
```

**代码怎样完成：** 服务端只放行 /app/chat/send、/app/chat/ready 以及四个 /user/queue 地址。前端先订 ready/messages/errors/receipts，再 publish ready，收到 READY 才 onState connected。WebSocket 只是双向通道，STOMP 在它上面约定 CONNECT/SUBSCRIBE/SEND 这些帧。

**怎样核对：** 看 NettyTransportIntegrationTest 的 foreign destination 和缺失/重放票据测试。

**现有验证入口：** [backend/src/test/java/com/example/chat/transport/NettyTransportIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/transport/NettyTransportIntegrationTest.java)。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R58 Netty 接入真实 WebSocket，数据库工作不阻塞共享 I/O 线程

**具体需求：** 多个连接共用少量网络事件线程，但一个连接的 SQL 等待不应直接堵住所有网络接入。


源码：[backend/src/main/java/com/example/chat/transport/NettyWebSocketServer.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/transport/NettyWebSocketServer.java)，第 155–161 行。以下是原文件连续节选，未改写为示意代码。

```java
                connection = new NettyStompConnection(session, stomp, authorization, properties);
                var worker = Thread.ofVirtual().name("chat-stomp-" + session.getId()).unstarted(() -> {
                    try { connection.run(); }
                    finally { workers.remove(session.getId()); }
                });
                workers.put(session.getId(), worker);
                worker.start();
```

源码：[backend/src/main/java/com/example/chat/transport/NettyStompConnection.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/transport/NettyStompConnection.java)，第 55–69 行。以下是原文件连续节选，未改写为示意代码。

```java
    @Override
    public void run() {
        try {
            authorization.opened(session);
            handler.afterConnectionEstablished(session);
            while (!stopped && session.isOpen()) {
                InboundFrame frame = inbox.take();
                synchronized (inbox) {
                    if (stopped || frame == STOP) break;
                    queuedBytes -= frame.message().getPayloadLength();
                }
                authorization.frameStarted(frame.receivedNanos());
                try { handler.handleMessage(session, frame.message()); }
                finally { authorization.frameFinished(); }
            }
```

**代码怎样完成：** Netty 处理网络帧，把每连接帧放进有界 inbox；该连接一个 Java 21 虚拟线程顺序 take 并交给 Spring WebSocket/STOMP。这里不是“每条消息都新建一个普通线程”，也不是“用了虚拟线程所有瓶颈都消失”。MySQL 操作仍可能等待锁与连接。

**怎样核对：** 看 receive 如何入队，run 如何串行处理，结合配置里 1 个接入线程、2 个 I/O 线程。

**现有验证入口：** [backend/src/test/java/com/example/chat/transport/NettyTransportIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/transport/NettyTransportIntegrationTest.java) 的 blockedSendDoesNotHoldAnotherConnectionReadyAndItsOwnFramesStayOrdered。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R59 输入积压与慢客户端输出积压都有上限，异常连接单独关闭

**具体需求：** 某端发太快或一直不读，不能让缓冲无限增长。


源码：[backend/src/main/java/com/example/chat/transport/NettyStompConnection.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/transport/NettyStompConnection.java)，第 29–44 行。以下是原文件连续节选，未改写为示意代码。

```java
    void receive(TextMessage message) {
        long receivedNanos = System.nanoTime();
        synchronized (inbox) {
            if (stopped || !session.isOpen()) return;
            int bytes = message.getPayloadLength();
            if (queuedBytes + bytes > maxBytes || !inbox.offer(new InboundFrame(message, receivedNanos))) {
                LoggerFactory.getLogger(NettyStompConnection.class).warn(
                        "CHAT_INBOX_LIMIT session={} frames={} bytes={} incomingBytes={}",
                        session.getId(), inbox.size(), queuedBytes, bytes);
                session.close(CloseStatus.POLICY_VIOLATION.withReason("inbound_queue_limit"));
                stop();
                return;
            }
            queuedBytes += bytes;
        }
    }
```

源码：[backend/src/main/java/com/example/chat/transport/WebSocketWriteGuard.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/transport/WebSocketWriteGuard.java)，第 16–41 行。以下是原文件连续节选，未改写为示意代码。

```java
    @Override
    public void write(ChannelHandlerContext context, Object message, ChannelPromise promise) {
        if (!(message instanceof WebSocketFrame frame)) {
            context.write(message, promise);
            return;
        }
        int size = frame.content().readableBytes() + 14;
        if (frames >= 256 || size > maxBytes - bytes || !context.channel().isWritable()) {
            org.slf4j.LoggerFactory.getLogger(WebSocketWriteGuard.class).warn(
                    "CHAT_WRITE_LIMIT channel={} frames={} bytes={} incomingBytes={} writable={}",
                    context.channel().id().asShortText(), frames, bytes, size, context.channel().isWritable());
            ReferenceCountUtil.release(message);
            promise.tryFailure(new IOException("WebSocket pending writes exceeded limit"));
            context.close();
            return;
        }
        frames++;
        bytes += size;
        ChannelPromise tracked = promise.unvoid();
        tracked.addListener(future -> {
            frames--;
            bytes -= size;
        });
        context.write(message, tracked);
    }
}
```

**代码怎样完成：** 输入按帧数和字节数限制，超出关闭该连接并清队列；输出限制待写帧数、待写字节和 writable 状态，完成后释放计数。配置默认 256 帧、256KiB 队列、64KiB 单帧、10 秒握手/写超时、512 连接上限。512 是接入限制，500 连接维持成功也不等于 100 条/秒性能达标。

**怎样核对：** 看 NettySlowReaderTest 的真实 TCP 不读客户端场景与 NettyTransportLimitsTest。

**现有验证入口：** [backend/src/test/java/com/example/chat/transport/NettySlowReaderTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/transport/NettySlowReaderTest.java)、[backend/src/test/java/com/example/chat/transport/NettyTransportLimitsTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/transport/NettyTransportLimitsTest.java)。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

## 17 Redis 连接登记的小需求

### R60 按设备与连接区分路由，新连接不覆盖其他设备

**具体需求：** Alice 两台设备在线，登记第二台后第一台不能从路由中消失。


源码：[backend/src/main/java/com/example/chat/routes/ConnectionRegistry.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/routes/ConnectionRegistry.java)，第 47–56 行。以下是原文件连续节选，未改写为示意代码。

```java
        this.prefix="chujian:chat:route:v1:"+node+":"+process+":";this.index=prefix+"connections";
    }
    @PostConstruct public void start() { if(enabled) worker.scheduleWithFixedDelay(this::reconcile,0,interval,TimeUnit.MILLISECONDS); }

    public void connected(String id,long userId,String device,String login,BooleanSupplier valid) {
        if(!enabled||closed)return;
        var descriptor=new Descriptor(Long.toString(userId),device,login,id,node,process,Instant.now().toString());
        try { entries.put(id,new Entry(prefix+"conn:"+id,json.writeValueAsString(descriptor),descriptor,valid)); requestReconcile(); }
        catch(Exception e){log.warn("Cannot create connection descriptor: {}",e.getClass().getSimpleName());}
    }
```

源码：[backend/src/main/java/com/example/chat/routes/ConnectionRegistry.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/routes/ConnectionRegistry.java)，第 141–141 行。以下是原文件连续节选，未改写为示意代码。

```java
    public record Descriptor(String userId,String deviceId,String loginId,String connectionId,String nodeId,String processInstance,String connectedAt) {}
```

**代码怎样完成：** key 前缀含 node 与随机进程实例，再按 connectionId 建独立记录；JSON 含 userId/deviceId/loginId/connectionId。不是一个 userId 只能存一个 socket 的 Map。记录只含公开路由字段，不把登录 token 写进去。当前 Redis 索引服务于本节点候选筛选，没有完成跨节点消息转发。

**怎样核对：** 看 RedisRouteStoreTest 的 twoConnectionsDoNotOverwriteAndDeletingOneKeepsTheOther。

**现有验证入口：** [backend/src/test/java/com/example/chat/routes/RedisRouteStoreTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/routes/RedisRouteStoreTest.java)。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R61 登记有 TTL，续期和删除先确认所有者，过期记录可重建

**具体需求：** 旧连接的迟到操作不能删除或续期别人后来登记的新连接。


源码：[backend/src/main/resources/routes/register.lua](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/resources/routes/register.lua)，第 1–9 行。以下是原文件连续节选，未改写为示意代码。

```lua
-- KEYS: unique connection key, this process index. ARGV: immutable public JSON, TTL.
local value = redis.call('GET', KEYS[1])
if value and value ~= ARGV[1] then return 0 end
local clock = redis.call('TIME')
local now = clock[1] * 1000 + math.floor(clock[2] / 1000)
redis.call('SET', KEYS[1], ARGV[1], 'PX', ARGV[2])
redis.call('ZADD', KEYS[2], now + ARGV[2], KEYS[1])
redis.call('PEXPIRE', KEYS[2], ARGV[2] * 2)
return 1
```

源码：[backend/src/main/resources/routes/renew.lua](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/resources/routes/renew.lua)，第 1–8 行。以下是原文件连续节选，未改写为示意代码。

```lua
-- Renewal never creates an absent record and cannot renew another owner.
if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end
local clock = redis.call('TIME')
local now = clock[1] * 1000 + math.floor(clock[2] / 1000)
redis.call('PEXPIRE', KEYS[1], ARGV[2])
redis.call('ZADD', KEYS[2], now + ARGV[2], KEYS[1])
redis.call('PEXPIRE', KEYS[2], ARGV[2] * 2)
return 1
```

**代码怎样完成：** Lua 在一次原子脚本里先 GET 比较不可变 JSON，再 SET PX、维护 ZSET 到期分数。renew 对缺失记录不会自行复活；只有 reconcile 核对真实有效连接后才能重新 register。默认 TTL45 秒、每10秒核验/续期，异常退出后旧记录会过期。

**怎样核对：** 继续看 remove.lua、select.lua；它们分别防误删、过滤过期索引。

**现有验证入口：** [backend/src/test/java/com/example/chat/routes/RedisRouteStoreTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/routes/RedisRouteStoreTest.java)。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R62 Redis 不可用或漏索引时补上本地真实连接，不丢掉本地在线接收者

**具体需求：** Redis 重启清空，但本 Java 程序中用户连接还活着，应继续尝试投递并重建登记。


源码：[backend/src/main/java/com/example/chat/routes/ConnectionRegistry.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/routes/ConnectionRegistry.java)，第 64–80 行。以下是原文件连续节选，未改写为示意代码。

```java
    /** Indexed candidates first, then ALL locally known missing candidates, exactly once. */
    public List<String> candidates(Set<String> localIds) {
        var result=new LinkedHashSet<String>();
        if(enabled&&available()) {
            long started=System.nanoTime();
            try {
                for(String key:store.candidates(index)) {
                    if(!key.startsWith(prefix+"conn:")){stale.incrementAndGet();continue;}
                    String id=key.substring((prefix+"conn:").length());
                    if(localIds.contains(id)){result.add(id);indexed.incrementAndGet();}else stale.incrementAndGet();
                }
                success(started);
            }catch(Exception e){failure(e,started);}
        }
        for(String id:localIds) if(result.add(id)&&enabled)supplemented.incrementAndGet();
        return List.copyOf(result);
    }
```

**代码怎样完成：** 先取索引候选，再把所有 localIds 补到 LinkedHashSet，避免重复；Redis 调用失败走短暂退避，本地仍补齐。后续发送仍查 MySQL 权限与真实 socket，所以 Redis 是可重建提示，不是登录与群权限的最终来源。Redis 没有存正文或持久 ACK。

**怎样核对：** 看 ConnectionRegistryFallbackTest 的 missingRedisCandidateStillReturnsTheLocalConnectionWithoutWaitingForRebuild。

**现有验证入口：** [backend/src/test/java/com/example/chat/routes/ConnectionRegistryFallbackTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/routes/ConnectionRegistryFallbackTest.java)。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

## 18 部署、错误与测量的小需求

### R63 浏览器用一个入口访问静态页面、HTTP API 和实时连接

**具体需求：** 5180 展示前端；/api 转 Java HTTP；/ws 转 Netty，不要求用户输入三个地址。


源码：[deploy/stack/nginx.conf](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/deploy/stack/nginx.conf)，第 31–51 行。以下是原文件连续节选，未改写为示意代码。

```nginx
        location /api/ {
            proxy_pass http://chat_http;
            proxy_http_version 1.1;
            proxy_set_header Host $http_host;
            proxy_set_header Connection "";
            proxy_connect_timeout 3s;
            proxy_read_timeout 15s;
            proxy_send_timeout 15s;
            proxy_buffering off;
        }
        location = /ws {
            proxy_pass http://chat_ws;
            proxy_http_version 1.1;
            proxy_set_header Host $http_host;
            proxy_set_header Upgrade $http_upgrade;
            proxy_set_header Connection $connection_upgrade;
            proxy_connect_timeout 3s;
            proxy_read_timeout 45s;
            proxy_send_timeout 15s;
            proxy_buffering off;
        }
```

**代码怎样完成：** Nginx 按路径代理，/api 到 backend:8080，/ws 到 backend:8081 并转发 Upgrade/Connection。浏览器看到同一个站点，内部后端端口不直接暴露给用户。端口配置见 stack-compose，部署不是另写一套群业务逻辑。

**怎样核对：** 在浏览器开发者工具 Network 看 /api 与 /ws 都属于 5180 同一站点。

**现有验证入口：** [frontend/tests/round5-stack.mjs](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/frontend/tests/round5-stack.mjs)、[docs/round5-docker-2026-11-16.md](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/docs/round5-docker-2026-11-16.md)。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R64 重启部署保留业务数据，Redis 路由允许重建

**具体需求：** 停止并再次启动容器，账号、群、消息、设备 ACK 和 Outbox 不应仅因容器替换而消失。


源码：[deploy/stack-compose.yaml](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/deploy/stack-compose.yaml)，第 12–13 行。以下是原文件连续节选，未改写为示意代码。

```yaml
    volumes:
      - mysql-data:/var/lib/mysql
```

源码：[deploy/stack-compose.yaml](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/deploy/stack-compose.yaml)，第 63–63 行。以下是原文件连续节选，未改写为示意代码。

```yaml
      - broker-store:/home/rocketmq/store
```

源码：[scripts/stop-stack.ps1](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/scripts/stop-stack.ps1)，第 1–4 行。以下是原文件连续节选，未改写为示意代码。

```powershell
. (Join-Path $PSScriptRoot 'stack-env.ps1')
& docker @stackComposeArgs stop --timeout 30
if ($LASTEXITCODE -ne 0) { throw 'Stack stop failed.' }
Write-Host 'Docker chat stopped. Containers, images, credentials and data volumes retained.'
```

**代码怎样完成：** MySQL 与 Broker 用命名数据卷，stop-stack 执行 stop 保留容器和卷。Redis 用 tmpfs、不启用持久化，因为路由可重建；丢 Redis 数据与丢 MySQL 数据后果不同。保留环境文件配套凭据，才能继续连接旧数据卷。

**怎样核对：** 读 lifecycle 与 round5 的替换/重启记录；本轮不执行重启，不改变现有数据。

**现有验证入口：** [scripts/verify-lifecycle.ps1](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/scripts/verify-lifecycle.ps1)、[docs/round5-docker-2026-11-16.md](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/docs/round5-docker-2026-11-16.md)。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R65 数据库异常返回可读提示和追踪编号，不把原始驱动异常发给用户

**具体需求：** 数据库不可用时，页面看到 DATABASE_UNAVAILABLE，而不是整段 SQL 和数据库连接细节。


源码：[backend/src/main/java/com/example/chat/auth/ApiExceptionHandler.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/auth/ApiExceptionHandler.java)，第 31–39 行。以下是原文件连续节选，未改写为示意代码。

```java
    @ExceptionHandler({DataAccessException.class, CannotCreateTransactionException.class})
    ResponseEntity<ApiError> database(RuntimeException exception) {
        ApiError error = error("DATABASE_UNAVAILABLE", "数据库暂时不可用，请确认 MySQL 已启动后重试");
        Throwable cause = exception;
        while (cause.getCause() != null) cause = cause.getCause();
        LOG.warn("Database failure traceId={} type={} sqlState={}", error.traceId(), cause.getClass().getSimpleName(),
                cause instanceof java.sql.SQLException sql ? sql.getSQLState() : "n/a");
        return ResponseEntity.status(503).body(error);
    }
```

**代码怎样完成：** HTTP 503 携带受控 code/message/traceId；日志只记录异常类别和 SQLState 等排查信息。STOMP 发送异常在 ChatSocketController 中有对应 ChatError 分支，前端把结果保守视为未确认后重试。

**怎样核对：** 看 request 的 error.message 展示，追踪号用于匹配日志，不是数据库主键。

**现有验证入口：** [backend/src/test/java/com/example/chat/auth/AuthIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/auth/AuthIntegrationTest.java)；[backend/src/test/java/com/example/chat/chat/ChatIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/chat/ChatIntegrationTest.java)。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R66 记录接收至首个接收设备 ACK 的延迟，测试保留容量失败证据

**具体需求：** 需要知道延迟从哪里起算、到哪里结束，不能拿保存回执或网络往返冒充全链路 ACK。


源码：[backend/src/main/java/com/example/chat/chat/DeliveryLatencyRecorder.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/chat/DeliveryLatencyRecorder.java)，第 106–127 行。以下是原文件连续节选，未改写为示意代码。

```java
    public void ackAfterCommit(long user, String device, long conversation, long from, long through) {
        if (!enabled || through <= from || !TransactionSynchronizationManager.isSynchronizationActive()) return;
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override public void afterCommit() { acknowledged(user, device, conversation, from, through); }
        });
    }

    private synchronized void acknowledged(long user, String device, long conversation, long from, long through) {
        prune();
        var messages = sequences.get(conversation);
        if (messages == null) return;
        long now = clock.getAsLong();
        for (var timing : new ArrayList<>(messages.subMap(from, false, through, true).values())) {
            if (timing.request.sender == user) continue;
            remove(timing);
            sampled++;
            output.accept(new Sample(timing.message, conversation, timing.seq, device,
                    Math.max(0, now - timing.received) / 1_000_000.0,
                    elapsed(timing, timing.committed), elapsed(timing, timing.dispatched),
                    elapsed(timing, timing.consumed), elapsed(timing, timing.pushed)));
        }
    }
```

**代码怎样完成：** 使用同一服务端单调时钟；收到消息帧时起计时（包括连接 inbox 等待），在接收者设备 ACK 事务提交后结束，忽略发送者自己的 ACK，每条只采首个接收设备。记录还有容量与保留期限，必须同时看缺样与失败率。Gatling 脚本能产生负载，但存在脚本不等于满足简历指标。

**怎样核对：** 读 loadtest/src/test/java/... 中两个 Simulation，再对照 round7 记录：500连接/100条每秒/30分钟/P99 180ms 尚未通过；最终小规模短测 P99 393.641ms，不能用它替代目标成绩。

**现有验证入口：** [backend/src/test/java/com/example/chat/chat/DeliveryLatencyRecorderTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/chat/DeliveryLatencyRecorderTest.java)、[docs/round7-capacity-2026-11-16.md](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/docs/round7-capacity-2026-11-16.md)。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

## 19 把 66 项需求放回一张项目地图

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

## 20 哪些已实现，哪些还没有，怎么判断“完成”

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

## 21 你可以照着走的学习顺序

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

本手册的代码来自当前本机工程。之后如果修改了源码，行号可能变化；优先用类名、方法名和关键语句搜索。上一份 [技术栈与开发实战手册](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/docs/learning/project-handbook-2026-11-17.html) 可以作为第二阶段阅读，先不要求从第一页通读到最后。
