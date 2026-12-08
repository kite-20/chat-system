# 初见 · 聊天系统（历史开发记录）

完整学习版先看 [从零理解：功能、设计与实现详解](docs/learning/system-design-explained-2026-11-18.html)（[Markdown](docs/learning/system-design-explained-2026-11-18.md)）：31 章解释全部主要技术如何协作、每个功能为什么这样设计，以及正常流程、并发、重试、异常与验证边界；同一文档内附 66 项需求的实际源码、打开工程步骤和完整后端结构。建议先读 1–8 章建立基础，再读 9–13 章业务，最后学习实时链路、多端、部署与测试。

初学者先看 [打开项目与逐需求读代码手册](docs/learning/open-and-read-code-2026-11-17.html)（[Markdown](docs/learning/open-and-read-code-2026-11-17.md)）：包含 IDEA 打开步骤、项目目录解释、66 项小需求及当前源码节选；第 5 章完整演示“只有群主能移除成员”的页面、接口、权限、SQL 与测试调用链。先读第 1–5 章，再按需求查阅后续章节。

本机迁移恢复说明见 [第一轮：新电脑恢复与验收](docs/restore-2026-11-16.md)。当前项目路径为 `C:\Users\HW\Documents\Codex\2026-11-16\zhe\outputs\chat-system`；下方旧阶段中的 JT 路径属于原电脑。启动脚本现可复用本机 JDK 21、命令路径中的 Maven 或已有 Maven 3.9.16 Wrapper 安装，不必先下载另一份 JDK。

第二轮新增 Netty 实时入口，说明见 [第二轮：Netty 实时连接入口](docs/round2-netty-2026-11-16.md)。前端 `/ws` 现转发到本机 8081，由 Netty 接收连接，再交给原 Spring STOMP 处理层；8080 保留 HTTP API。仍为单 Java 进程，消息、Outbox、RocketMQ、Redis、IndexedDB、设备 ACK 和补齐链路继续使用。第7C及更早记录保留其当时实现，最新测试结果与边界见下方后续轮次。

第三轮加入慢客户端写入保护和设备 ACK 延迟采集，见 [第三轮记录](docs/round3-delivery-2026-11-16.md)。第四轮增加连接准入、有界出站队列、接收用户查询去重及服务端/浏览器分段测量，该轮结果与边界见 [第四轮记录](docs/round4-capacity-2026-11-16.md)。共享出站队列满时由提交者执行任务；实时到达顺序允许变化，客户端继续按序号排序、去重和补齐。

第五轮新增完整 Docker 环境：Nginx、Java/Netty、MySQL、Redis、RocketMQ 由同一 Compose 项目启动，入口 `http://127.0.0.1:5180/`，使用独立演示数据库；旧开发环境和历史记录继续保留在 5173。运行 `scripts/start-stack.ps1` 构建启动，已有镜像用 `-SkipBuild`；`scripts/stop-stack.ps1` 停止并保留数据。详情与验收见 [第五轮记录](docs/round5-docker-2026-11-16.md)，本轮尚未验证 500 连接/100 条每秒/30 分钟性能指标。

第六轮完成前端快照保存调度和长测保活修复，干净编译、20 轮真实 MQ 重复投递、20 轮断线补齐、本地事务中止回归及重启恢复通过。20 连接短测消息与 ACK 完整，P99 仍高于 180ms。500 连接已建立，但开始 100 条/秒发送后连接失败，30 分钟长测未启动，目标性能尚未通过。逐项结果见 [第六轮记录](docs/round6-load-2026-11-16.md)，早先受阻和失败证据继续保留。

第七轮（2026-11-16 至 17 日）定位到容量失败触发发送连接 256 帧上限，补齐连接关闭、队列及 Outbox 观测；入站改用每连接已有的独立虚拟线程保持顺序，Outbox 最多四个任务并行领取及发布。最终构建 58 项相关测试、20 轮重复投递、20 轮断线补齐和本地存储中止回归通过。包含入站排队的新计时短测 P99 为 393.641ms，500 连接/100 条每秒仍失败，30 分钟与专用 4 核 8GB 指标没有通过证据。说明、启动与验收入口见 [第七轮记录](docs/round7-capacity-2026-11-16.md)，测试入口为 `scripts/verify-round7.ps1`。

已鉴权连接继续登记到独立Redis，按连接/进程实例隔离、续期、清理及自动重建。MQ消费者选择Redis候选并补全本地缺失连接，最终继续核实真实连接和MySQL权限；Redis故障时降级本地。没有跨节点转发；登记、推送调用、ACK均不代表用户已读。

当前启动、四窗口和Redis停机/重建见[第7C阶段记录](docs/stage-7c.md)，代码讲解见[Redis连接流程](docs/redis-route-flow.md)。[第7B阶段记录](docs/stage-7b.md)和[MQ投递流程](docs/rocketmq-flow.md)继续有效；[第7A阶段记录](docs/stage-7a.md)与[原Outbox流程](docs/outbox-flow.md)保留当时语义，旧COMPLETED不等于MQ已发布。普通启动默认关闭故障注入。下面保留既有缓存/设备操作，仍可使用。

需求基线：[原始软件分析设计书](docs/design-baseline.md)，实际范围以各阶段已确认任务为准。阶段记录：[第 0 阶段](docs/stage-0.md)、[第 1 阶段](docs/stage-1.md)、[第 2 阶段](docs/stage-2.md)、[第 3 阶段](docs/stage-3.md)、[第 4A 阶段](docs/stage-4a.md)、[第 4B 阶段](docs/stage-4b.md)、[第 5 阶段](docs/stage-5.md)、[第 6A 阶段](docs/stage-6a.md)、[第 6B 阶段](docs/stage-6b.md)、[第 6C 阶段](docs/stage-6c.md)。代码流程：[设备ACK与缓存代次](docs/device-ack-flow.md)、[本地事务与刷新恢复](docs/cache-flow.md)、[设备、多端与撤销](docs/device-flow.md)、[断线补齐与游标](docs/sync-flow.md)、[群聊与成员权限](docs/group-flow.md)、[好友申请与单聊](docs/friend-flow.md)、[发送一条消息](docs/message-flow.md)、[确认丢失与重试](docs/reliability-flow.md)。

## 先运行，再学习

打开 Windows PowerShell，进入项目目录：

```powershell
Set-Location 'C:\Users\HW\Documents\Codex\2026-11-16\zhe\outputs\chat-system'
```

如果已有项目服务运行，先停止（不会删除数据库数据）：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\stop.ps1
```

启动：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\start.ps1
```

脚本使用现有 Docker Desktop，依次启动本项目MySQL、独立RocketMQ Nameserver/Broker、独立Redis，再构建启动Java和前端。首次下载依赖较慢，之后使用缓存。脚本不会更新Docker、WSL、Git，也不修改它们的版本。等待输出：

```text
MySQL ready: 127.0.0.1:3307 / chat_dev
RocketMQ ready: nameserver 127.0.0.1:9876, broker 127.0.0.1:10911
Project Redis ready: 127.0.0.1:6380
Frontend: http://127.0.0.1:5173
Backend:  http://127.0.0.1:8080/api/health
Netty:    ws://127.0.0.1:8081/ws (frontend /ws proxy)
```

浏览器打开：

- 登录首页：<http://127.0.0.1:5173>
- 原健康检查页：<http://127.0.0.1:5173/health>
- Java 健康接口：<http://127.0.0.1:8080/api/health>

只停止Java/前端使用stop.ps1；需要停止项目MQ时再执行 `powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\stop-rocketmq.ps1`，保留全部卷和MySQL。后续start.ps1会按顺序恢复。查看发布与消费可执行 `node .\scripts\outbox.mjs list` 和 `node .\scripts\mq.mjs progress`；故障/重放详见第7B记录。

后台启动完成后命令会返回；关闭当前终端或网页不会自动停止后台服务。端口被占用时脚本报错，不自动换地址；只停止本项目自己的进程。

Redis只读检查：`node .\scripts\inspect-routes.mjs`，显示公开连接字段、实际TTL及带checkedAt的本地状态；没有管理HTTP接口或登录凭证。另停Redis用`powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\stop-redis.ps1`，恢复用start-redis.ps1。登记可丢弃重建，消息与权限仍在MySQL，MQ数据卷保持独立。

## 测试账号与操作

| 账号 | 密码 | 登录后的昵称 |
| --- | --- | --- |
| alice | ChatDemo!2026 | 小艾 |
| bob | ChatDemo!2026 | 小博 |
| carol | ChatDemo!2026 | 小可 |
| dave | ChatDemo!2026 | 小戴 |

请注意大小写和半角英文感叹号 `!`。账号首次在 local 环境启动时写入数据库，重复启动不会重置账号。alice/bob 保留原聊天记录并兼容为已有好友；carol/dave 初次创建时没有好友，适合完整体验本轮流程。

先观察消息的“已保存”、缓存条的“本地事务已保存至N”和设备条的“服务器已确认至N”，三者各自代表不同系统的提交。三窗口、关闭125条补齐、ACK响应丢失的复现步骤见[第6C阶段记录](docs/stage-6c.md)。下面保留缓存操作说明：

1. 使用三个隔离且持久的浏览器个人资料：A1/A2 登录 alice、B 登录 bob。A2 使用另一个 Edge 个人资料，完全结束 InPrivate 可能清站点数据，不能拿它证明跨关闭恢复。
2. A2 打开单聊，加载几页更早消息并输入草稿，等“本地事务已保存至 N”。随后关闭 A2 的全部窗口，保留 A1/B 与服务运行。
3. 在 chat-system 目录执行 `node .\scripts\send-demo-messages.mjs --user bob` 列出会话；再执行 `node .\scripts\send-demo-messages.mjs --user bob --conversation 1 --count 125 --label '亲手缓存恢复'`，将1替换为实际编号，真实追加125条演示消息。
4. 重开原 A2 个人资料访问首页。登录仍有效时，先核验权限，再提示从 IndexedDB 恢复，并从原位置分批补齐；原历史范围和草稿保留，新增消息无重复。群聊可用同样步骤，A2 关闭前留在单聊，测试非当前群补齐。
5. 刷新前后观察缓存状态；首次无缓存才取最新50条。重新打开时网络不可用，不直接展示缓存；本地写失败会告警并提供“重试本地保存”。消息“已保存”指MySQL，和本地落盘提示不同。

第 6A 阶段设备操作（完整说明见 [设备阶段记录](docs/stage-6a.md)）：

1. 准备三个隔离浏览器身份：A1 用 Edge 普通窗口登录 alice，A2 用 Edge InPrivate 登录 alice，B 用另一个独立浏览器配置文件登录 bob。两个普通标签页和多个同一 InPrivate 会话窗口可能共享 Cookie，不能算两个设备。
2. A1/A2/B 打开同一单聊，等“实时在线”。A1 发送一句，三端各显示同一个已保存消息；B 回复，A1/A2 都收到。
3. A1 点击“设备”，能找到 A1/A2 对应的两条设备，有“当前设备”、最近活动、有效状态及设备编号。A2 也可打开设备页，核对自己的当前编号；旧登录和回归演示记录也可能出现在列表中，按编号选择。
4. A1 在 A2 对应行点“退出此设备”；A2 应返回登录页，A1/B 继续聊天。重新登录 A2，原设备恢复有效并取得新登录会话；原草稿不会被带入。
5. A2 点“退出当前设备”，应回到登录页；A1 保持可用。设备编号只是关联标识，不能代替密码和 Cookie。

继续体验第 5 阶段的独立补齐：

1. 保持上述 A1/A2/B 登录，打开原单聊并等“实时在线”和“消息已补齐”。
2. 只将 A2 窗口 F12 → Network（网络）→ No throttling 下拉切 Offline，保持页面不刷新；A1、B 和服务保持运行。
3. 在 chat-system 目录执行 `node .\scripts\send-demo-messages.mjs --user bob`，列出 bob 的会话编号，不发送消息。
4. 执行 `node .\scripts\send-demo-messages.mjs --user bob --conversation 1 --count 125 --label '亲手断线补齐'`。把 1 换成上一步实际单聊或群聊编号；此命令会真实追加并保留 125 条演示消息。
5. A1 应保持收到新消息；A2 恢复 No throttling，应从自己的进度自动重连、分批补齐；失败时点“重试补齐”，连接未恢复时点“重新连接”。本机速度快，中间状态可能短暂；Network 过滤 sync 可观察分页。
6. 检查 125 条各一条，切换会话不串历史/草稿，阅读旧消息不强制滚到底。第6B阶段刷新会恢复已有范围；没有缓存时才读取最新50条，更多历史仍使用“加载更早消息”。第5阶段记录中“刷新仅50条”属于当时版本。

第 4B 阶段操作：

1. 普通 Edge 窗口登录 alice，InPrivate 窗口登录 bob。第三个身份 carol 使用另一个浏览器配置文件或另一个已安装浏览器；两个 InPrivate 窗口仍可能共享身份，不能当成第三份隔离。
2. alice/bob 已是好友。alice 到“好友”搜索 carol、申请，carol 接受；已有关系可跳过。
3. alice 点击“群聊”，群名称填“Java 学习小组”，勾选 bob，点击“创建群聊”。alice 为群主；双方的“消息”列表会出现群聊，通常最多约 5 秒，也可以刷新网页。
4. alice 先在群里发一句“邀请 carol 前”。然后点聊天标题旁“群详情”，选择好友 carol，点“邀请加入”。carol 进入群后，看不到这句旧消息。
5. alice/bob/carol 各在群里发一句，三端无需刷新即可接收；发送者显示“已保存”。刷新、重启 Java 后历史仍在，各人只读自己本次加入后的范围。
6. 进入群详情，alice 可以移除 bob/carol；普通成员只能退出群。移除/退出后，该成员的接口和旧实时连接都不能继续获取或发送群消息。页面列表/资料约每 5 秒更新。
7. alice 重新邀请被移除者，对方只能看到本次重新加入后的消息；上次成员身份的草稿和待确认消息不会混入当前聊天。失效的待确认原文在左侧“失效会话待确认原文”保留供复制，不自动重发。
8. alice 在群详情点击“解散群”并确认。所有人都不能再访问该群，数据库仍保留群、成员和消息记录。解散不能通过原建群编号重建；要新建群需再次提交新的建群操作。
9. 切回 alice/bob 单聊，检查原记录、独立草稿、发送重试和“加载更早消息”仍可使用。

群主只能邀请自己的好友；每群最多 50 人，创建时至少选择一名好友。群主不能直接退出或移除自己，本轮没有转让群主。群名允许 1–60 个 UTF-16 单元，空白/控制字符拒绝。重复点击重试同一建群操作只产生一群；你主动填写新表单创建新群时会得到新编号，允许不同群同名。

如果网络中断导致建群结果未知，使用“原编号重试建群”，同标签页刷新会恢复这份待确认操作。不要重新填表把未知操作当成另一份新建群请求。群聊的确认丢失/超时和消息重试原理与第 3 阶段相同，自动测试会精确丢弃真实网络响应来验证。

第 4A 阶段好友功能继续这样操作：

1. 普通浏览器窗口登录 `carol`，点击左侧“好友”，搜索 `dave`，点击“申请好友”。预期显示待处理申请。搜索按账号前缀匹配，最多 20 人，不显示自己。
2. 用 Edge InPrivate 窗口（Ctrl+Shift+N）登录 `dave`，打开“好友”。收到的申请中点击“拒绝”，双方能看到已拒绝；页面每 5 秒自动更新，也可手动刷新。
3. carol 再搜索 dave，重新申请。dave 此次点击“接受”，双方“我的好友”出现对方。拒绝后新申请使用新编号，旧申请和旧操作保持原结果。双方同时申请不会自动成为好友，要由收件人明确接受。
4. 两边从“我的好友”点击“发消息”，进入同一单聊。双向发送并观察实时收到和“已保存”，刷新后记录保留。反复点击“发消息”只会打开原会话。
5. 可让 carol 再添加 alice，在左侧两个会话间切换，观察各自历史和草稿独立。alice/bob 的原演示会话仍可直接使用。
6. 按下方停止、重新启动命令操作，登录后检查好友、申请及消息仍在。

如果 carol/dave 已在之前体验时成为好友，直接进入步骤 4；要再次体验拒绝流程，可使用尚未成为好友的一对演示账号，例如 carol/bob。本轮不提供删除好友或清空演示数据。不要删除数据卷来重置。

申请遇到网络故障时，页面保留申请编号并显示“原编号重试申请”；在当前标签页重试即可，刷新也会恢复该待确认操作。重复申请/接受的后端幂等和权限规则由接口与真实 MySQL 测试覆盖，详细证据见 stage-4a.md。

已有 alice/bob 的消息功能可继续这样体验：

1. 在普通浏览器窗口打开首页，账号填 `alice`，先用错误密码确认“账号或密码错误”；改为 `ChatDemo!2026` 登录。
2. 预期右上角为“小艾 · alice”，聊天对象为“小博”，连接提示为“实时在线”（表示当前实时连接正常，不表示对方已读或在线）。
3. 打开 Edge 的 InPrivate 窗口（Ctrl+Shift+N），访问相同地址，使用 `bob` 登录。预期右上角为“小博 · bob”，对象为“小艾”。也可以用两个不同浏览器。
4. 小艾输入“你好，小博”并点击“发送”。预期两个窗口都出现消息，bob 不需要刷新。bob 回复后，alice 同样实时收到。
5. 刷新两个窗口，原消息仍在。超过 50 条时可用“加载更早消息”查看历史。
6. 保持登录，按下面方法停止并重启前后端，再刷新。Cookie 未清除且未超过 12 小时时，应恢复身份和聊天记录。
7. 点击“退出登录”，回到登录表单；刷新保持退出。退出后旧实时连接也不能继续收发。

两个普通标签页通常共享 Cookie，不能分别保持 alice 和 bob 身份；请用“普通窗口 + InPrivate 窗口”。Enter 发送，Shift+Enter 换行；最多 2000 个 UTF-16 单元。发送后原文移到消息气泡，输入框可继续写下一条；旧消息的确认不会清空新草稿。超时或断线时，点击该气泡的“原编号重试”，不要把原文重新输入作为新消息发送。

第 3 阶段操作：

1. 正常发送，自己的气泡显示“发送中”，收到事务提交后的确认或消息回显后显示“已保存”。响应快时“发送中”可能一闪而过；“已保存”不代表对方已读。
2. 只停止 Java（使用下方前台终端方式时按终端 A 的 Ctrl+C），保持前端运行。连接中断后仍可输入并点击发送，消息显示“发送失败”并保留。重新启动 Java，等“实时在线”后，点击该消息的“原编号重试”，应变成“已保存”。
3. 没收到确认满 8 秒，消息显示“结果未知”；实际断线时在途消息立即转为未知。连接恢复后可用原编号重试。自动测试还会精确丢弃确认以复现“数据库已保存、页面未知”。
4. 第6B阶段，未确认消息和草稿同时保存在 IndexedDB，按账号、设备、本次登录和成员版本隔离；同次有效登录重开持久配置文件可恢复。sessionStorage继续辅助当前标签刷新。退出登录会清理范围，完全结束隐私会话可能清站点数据；本地写失败时请处理或复制原文。
5. 向上滚动并点击“加载更早消息”，每页最多 50 条；加载后原先可见的消息保持原位置。历史请求失败会显示原因，按钮可重试；到底显示“已显示全部历史消息”。阅读旧消息时新消息不会自动把页面拉到底，可点“回到最新消息”。

若看到“验收…”开头的消息，那是本机自动测试留下的演示记录，不是其他用户发送。聊天消息按会话序号排序，时间按浏览器本地时区显示。

这四个账号是本地演示账号。数据库里保存的是各自的 BCrypt 哈希，返回给前端的用户信息不包含密码或哈希。

## 停止与重启

停止 Java 和前端，MySQL 保持运行：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\stop.ps1
```

需要连本项目数据库一起停止时，再运行：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\stop-database.ps1
```

以上命令不会删除账号或数据卷。重新启动仍执行 `scripts/start.ps1`，它会自动启动数据库。没有改 Java 代码时，可跳过重新构建：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\start.ps1 -SkipBuild
```

不要删除 `.tools/database.env` 或 Docker 的 `chujian-chat_mysql-data` 卷；前者保存随机生成的数据库连接密码，后者保存实际数据。数据库密码与页面上的演示登录密码不是同一件事。

## 两个终端观察日志

先用 `stop.ps1` 停止后台服务，再开两个 PowerShell 窗口，各自进入上述 chat-system 目录。

终端 A：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\start-backend.ps1
```

终端 B：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\start-frontend.ps1
```

这两个命令持续占用窗口，按各自窗口的 Ctrl+C 停止对应程序；若询问是否终止批处理，输入 Y。`stop.ps1` 管理后台启动脚本记录的进程，不管理这两个窗口的前台进程。MySQL 需要另用 stop-database.ps1 停止。

## 看数据库里的账号与消息

在 chat-system 目录执行：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\inspect-database.ps1
```

只读输出账号、昵称、密码哈希算法标识和长度、群/单聊会话、成员角色/状态/加入序号/身份版本、最近 10 条消息、好友关系、最近 20 条申请，以及 Flyway 迁移记录。预期演示账号的算法标识均为 `$2a$12$`，哈希长度为 60；迁移版本包含 1、2、3、4。完整请求链路见 [登录流程讲解](docs/login-flow.md)、[群聊流程讲解](docs/group-flow.md)、[好友流程讲解](docs/friend-flow.md) 和 [消息流程讲解](docs/message-flow.md)。

## 实际使用的环境

| 项目 | 版本或位置 |
| --- | --- |
| JDK / Maven | 项目内 Temurin 21.0.13+9 / Maven 3.9.16 |
| Node / npm | 复用本机 24.16.0 / 11.13.0 |
| Spring Boot / MyBatis Starter | 3.5.16 / 3.0.5 |
| MySQL | 容器内 8.4.13，官方镜像固定摘要；本机端口 3307 |
| RocketMQ服务/Java客户端 | 5.3.2 / 5.3.2，独立项目卷；Nameserver9876、Broker10911/10909 |
| Redis / Jedis | 7.4.7-alpine固定摘要 / Boot管理6.0.0；本机6380，仅可重建索引 |
| Connector/J / Flyway | 9.7.0 / 11.20.3 |
| Spring Security Crypto | 6.5.11，仅使用密码哈希模块 |
| Vue / TypeScript / Vite | 3.5.44 / 5.9.3 / 7.3.5 |
| Spring WebSocket / STOMP 客户端 | 沿用 Spring Boot 3.5.16 管理的服务端版本 / @stomp/stompjs 7.5.0 |
| 复用的 Docker Engine、Git、WSL | 29.4.2 / 2.54.0.windows.1 / 3.0.3.0；未更改版本 |
| 浏览器验收 | 复用本机 Microsoft Edge，项目已有 Playwright |

数据库绑定 `127.0.0.1:3307`，避免占用常用的本机 3306；业务数据库为 chat_dev，后端集成测试使用独立的 chat_stage1_test。应用使用 chat_app 数据库账号，不使用 root。

```text
chat-system/
  backend/src/main/java/com/example/chat/
    auth/                         登录 Controller、Service、Mapper 与哈希配置
    chat/                         会话授权、消息事务、WebSocket 与短时票据
    friend/                       用户搜索、好友申请/处理、唯一单聊
    group/                        建群幂等、群主操作、成员加入范围与事务
    outbox/                       消息同事务待发布事件、租约与发布重试
    mq/                           RocketMQ发布确认、消费、真实重试与审计
    routes/                       Redis登记、续期、条件更新与本地候选补集
    health/                       第 0 阶段健康接口
  backend/src/main/resources/
    db/migration/                 版本化建表 SQL
    routes/                       登记/续期/清理/候选Lua脚本
  frontend/src/
    App.vue                       登录与聊天页切换
    api/auth.ts                   登录 HTTP 请求
    views/HealthView.vue          保留的健康检查页
    views/ChatView.vue            中文单聊页面
    views/FriendsPanel.vue        好友、申请、搜索与重试界面
    views/GroupsPanel.vue         建群、邀请、移除、退出与解散界面
    views/DevicesPanel.vue        本人设备、活动时间与指定退出
    api/sessionScope.ts           登录实例范围与暂存隔离
    api/groups.ts                 群聊 HTTP 接口
    api/friends.ts                好友 HTTP 接口
    api/chat.ts                   会话/历史 HTTP 与 STOMP 实时请求
    api/conversationSync.ts       逐会话缓存、连续游标、分批补齐与取消
  deploy/                         MySQL、隔离RocketMQ/Redis Compose及独立测试库初始化
  scripts/                        启动、停止、验证、数据库查看
  docs/                           阶段记录、学习说明、截图与验收结果
  .tools/                         JDK、Maven、缓存、随机数据库密码和日志（不提交）
```

## 复现自动验收

先停止开发服务，避免JAR被占用和测试端口冲突。MySQL、项目RocketMQ和Redis保持可用；浏览器测试需要真实服务，第7C会实际停启/暂停项目Redis。

```powershell
# chat-system 目录
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\stop.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\start-rocketmq.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\check.ps1
Set-Location .\frontend
npm.cmd run test:stage1
npm.cmd run test:stage0
npm.cmd run test:stage2
npm.cmd run test:stage3
npm.cmd run test:stage4a
npm.cmd run test:stage4b
npm.cmd run test:stage5
npm.cmd run test:stage6a
npm.cmd run test:stage6b
npm.cmd run test:stage6c
npm.cmd run test:stage7b
npm.cmd run test:stage7c
Set-Location ..
```

check.ps1启动数据库及项目Redis，运行真实MySQL/HTTP和Redis脚本测试、Java打包、TypeScript检查与前端构建。浏览器测试使用现有Edge独立临时环境，不读取日常浏览器账号。

stage1 测试会启停本项目 MySQL 和 Java，检查数据持久化；仅在本机开发环境、没有其他人使用本项目时运行。不会修改 Docker、WSL、Git 的版本或停止其他项目容器。测试结束关闭自己启动的 Java/Vite，数据库保持运行。再次体验需运行 start.ps1。

第 2 阶段浏览器验收会临时创建一个非成员账号，验证 HTTP/WebSocket 越权，结束后只清理该账号；alice/bob 的验收消息会保留。Java 集成测试使用独立测试库，包含并发消息去重、票据、分页与成员权限。

第 3 阶段测试连接真实 Java/MySQL，通过 Playwright 的 WebSocket 转发选择性丢弃请求或确认，实际停止并重启 Java，验证原编号重试、冲突拒绝和多页历史。每次运行通过真实发送接口生成 125 条“验收stage3…”历史样本，并保留这些演示消息；不删除已有聊天记录。详细结果见 `docs/evidence/stage3-result.json`，测试命令同样要求 8080/5173 空闲。

第 4A 阶段测试创建三个临时账号，实际完成丢申请响应、拒绝/再申请/接受、实时聊天、两个会话切换和 Java 重启；结束仅清理这些临时账号及其数据，保留 alice/bob/carol/dave 的用户数据。Java 集成测试还包含并发申请/处理、唯一会话和事务中途失败回滚。

第 4B 阶段测试使用四个隔离浏览器身份（至少三人为群成员，一个非成员），实际丢建群响应/消息请求/确认，验证入群范围、退出、移除、重新加入、解散及旧连接权限；还会真实重启 Java。Java 集成测试用独立库验证 50 人上限、并发与事务回滚。测试仅清理自身临时账号与群/消息，不删除已有数据；Stage2/3 旧测试仍会追加“验收…”演示消息。

第 5 阶段测试实际断开 WebSocket，单聊和非当前群聊各发送 125 条，拦住补齐页时让实时 126 先到，验证连续游标没有跳过缺口；再覆盖补齐 503、丢保存确认、切换会话、Java 重启、群成员撤权与迟到响应。只清理自身临时数据，前后校验原数据摘要。证据见 `docs/evidence/stage5-result.json`。人工原编号重试回归会同时阻断补齐，自动恢复保存结果由 Stage5 单独验证。

第 6A 阶段测试使用 A1/A2/B 三个隔离浏览器上下文：多端同 ID、确认丢失/原编号重试、仅 A2 断线125条、指定退出、保留旧连接和凭证、账号切换以及 Java 重启。只清理自己的临时数据；首次 V5 迁移另外验证自建旧 Cookie 保留。设备、登录会话、连接的区别及手动步骤见 `docs/stage-6a.md`。

第6B阶段测试实际关闭并重开同一Edge持久配置文件，单聊和非当前群各125条补齐；覆盖缓存损坏、权限确认、IndexedDB真实事务abort/访问禁止、配额异常注入、待确认原编号恢复、多标签写入和退出清理、群版本/设备撤销。仅清理自己的临时账号和测试个人资料；实际结果及明确边界见 `docs/stage-6b.md` 与 `docs/evidence/stage6b-result.json`。

当前7B主验收使用独立MQ topic/消费组，实际暂停消费、Broker停机、发布及消费窗口杀Java、真实重试/DLQ/重放和撤权。详情见 `docs/stage-7b.md`，最终汇总为 `docs/evidence/stage7b-validation-summary.json`；7A旧直接推送测试只保留历史，当前使用test:stage7b。最新9组执行结果见 `stage7b-regressions.json`，首次失败及修订原因也保留。

最新设备验收证据为 `docs/evidence/stage6a-result.json`、`stage6a-migration-result.json`、截图和 `backend/target/surefire-reports/`。前几阶段记录保留，JSON 证据以各自最近运行时间为准。项目启动脚本的停启回归为 `scripts/verify-lifecycle.ps1`。

## 常见问题

| 现象 | 处理 |
| --- | --- |
| Port 8080/5173 is in use | 先确认是否已有本项目服务；后台服务用 stop.ps1，前台服务到对应窗口 Ctrl+C |
| Docker Engine 未就绪 | 打开已安装的 Docker Desktop，等待运行后重试；不要为本项目更新 Docker 或 WSL |
| 数据库暂时不可用 | 执行 start-database.ps1，待 Healthy 后再次登录 |
| 暂时无法读取登录状态 | 检查 Java 是否启动，点击“重新连接” |
| 一直显示正在连接 | 确认 Java 与 MySQL 运行；刷新页面；检查 .tools/run/backend.log；不要更新 Docker/WSL |
| 气泡显示结果未知 | 可能已经保存，等待实时在线后点击该气泡“原编号重试”；不要重新输入生成新编号 |
| 补齐失败 | 检查服务后点“重试补齐”；刷新会恢复已成功落盘的范围，本地写失败时先保留原文 |
| 本地缓存未保存 | 看缓存告警，恢复浏览器存储后点“重试本地保存”；这是本地落盘状态，和MySQL保存确认不同 |
| 离线发送失败 | 原文保留在气泡中，恢复连接后用原编号重试 |
| 两个窗口都变成同一账号 | 使用普通窗口加 InPrivate 窗口；普通标签页共享 Cookie |
| 账号或密码错误 | 使用表中演示账号，检查大小写和半角符号；已有账号不会因重启恢复默认密码 |
| java 或 mvn 命令找不到 | 使用项目脚本，它们会定位 `.tools` 内的安装，不需要全局 PATH |
| 打包无法重命名 JAR | 先停止运行中的本项目 Java，再构建 |

日志：`.tools/run/backend.log`、`backend-error.log`、`frontend.log`、`frontend-error.log`。不要把 `.tools/database.env` 的数据库密码贴到聊天或公开仓库。

## 新电脑准备与官方资料

本机环境已经可用，日常运行不需要重复安装。源码迁移到新的 Windows x64 电脑时，保留现有 Docker/WSL/Git 的版本选择，由使用者准备可用的 Docker Desktop；本项目不负责更新它们。

```powershell
# chat-system 目录
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\setup-tools.ps1
Set-Location .\frontend
npm.cmd ci
Set-Location ..
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\start.ps1
```

- JDK 官方：<https://adoptium.net/temurin/releases/?version=21>；Maven 官方：<https://maven.apache.org/download.cgi>。setup-tools 下载后验证哈希；运行输出确认 Java/Maven 版本。
- MyBatis 兼容与参数绑定：<https://mybatis.org/spring-boot-starter/mybatis-spring-boot-autoconfigure/>，3.0 系列支持 Spring Boot 3.2–3.5、Java 17 以上。
- 密码哈希：<https://docs.spring.io/spring-security/reference/6.5/features/authentication/password-storage.html>。
- Flyway：<https://github.com/flyway/flyway/tree/flyway-11.20.3>；本轮固定支持 MySQL 8.4 的项目依赖，启动自动建表并核验历史迁移。
- MySQL 持久化：<https://dev.mysql.com/doc/refman/8.4/en/docker-mysql-more-topics.html>。

持久化阶段参考 MyBatis 兼容与 Mapper、密码哈希、Flyway 迁移资料，并使用 Playwright 和 Edge 验证实际页面流程。

第 2 阶段参考 Spring Framework 6.2 的 WebSocket/STOMP 身份绑定与用户队列，以及 STOMP.js 的客户端配置。新增项目依赖为 Spring Boot WebSocket starter 与 @stomp/stompjs 7.5.0，通过 Maven/npm 管理。官方资料：<https://docs.spring.io/spring-framework/reference/6.2/web/websocket/stomp/authentication-token-based.html>、<https://stomp-js.github.io/guide/stompjs/using-stompjs-v5.html>。

第 3 阶段使用 Vue `nextTick()` 在历史加载后恢复滚动位置，没有新增依赖。使用 Playwright/Edge 完成实际丢帧与 Java 断线验收。详情见 docs/stage-3.md。

第 4A 阶段涉及 Spring 6.2.19 事务代理、回滚及 MySQL 锁定读取。数据库版本适用性以实际 MySQL 8.4.13 的迁移与并发集成测试为依据；沿用现有依赖及 Playwright/Edge。详情见 docs/stage-4a.md。

第 4B 阶段使用 Spring Framework 6.2.19 的 `ExecutorChannelInterceptor`，在出站处理线程重新检查权限。沿用既有依赖与 Playwright/Edge。详情见 docs/stage-4b.md。

第 5 阶段涉及 STOMP.js 重连与关闭、Spring 6.2.19 心跳与调度。配置是否生效以实际集成测试和浏览器握手、故障测试为依据。接口、实际结果和边界见 docs/stage-5.md。

第 6A 阶段涉及 Spring 6.2.19 用户队列默认向多个连接投递，以及 Playwright 1.64.1 的真实连接转发和关闭事件拦截。复用既有依赖完成浏览器测试。见 docs/stage-6a.md。

## 当前边界

本机学习版，仅监听本机；演示账号公开显示、尚未加入登录限流；本地 HTTP Cookie 未设置 Secure。当前会话列表、历史、WebSocket发送与推送已校验身份/成员归属，群历史还检查本次加入起点；本人设备可以查看及退出。好友申请只能由收件人处理，新建/打开单聊要求双方为好友。没有注册、找回密码、删除好友、群申请、群管理员、群主转让或已读。

好友与申请只在“好友”页打开时每 5 秒轮询，申请只显示本人相关的最近 100 条，不含更多分页。会话列表和群成员资料也使用每 5 秒刷新；文字聊天使用 WebSocket。服务端在成员变更事务提交后按新权限处理请求和出站消息，不能靠前端隐藏按钮作为授权。已经合法收到的内容无法从用户记忆、截图或外部副本撤回；本轮不做远程数据擦除。

长连接和订阅在单个Java进程中维护；消息在MySQL持久化。每会话连续位置和对应消息一起保存在IndexedDB；刷新/重开先核验身份与会话权限，再恢复范围并分批补齐。无缓存时取最新50条建立新代次基线，更早内容通过历史分页。浏览器存储可能被清除/写满；失败会告警且不为未提交内容上报ACK。设备ACK和批次保存在MySQL，旧代次保留但不能影响新代次；尚未做过期回收。Outbox和RocketMQ已接入：事务提交后的发布任务由MySQL保留，消费失败由Broker重试，达到上限保留FAILED或死信供逐事件重放。若服务在事务提交后、推送前退出，可以恢复主动投递；设备离线或实时帧丢失仍由补齐找回。“已保存”和“设备ACK”均不等于“对方已读”，也不证明浏览器物理磁盘永久可靠。没有长期后台离线发送任务，也没有负载或公网部署验收。

第 0 阶段原始启动说明归档在 `docs/stage-0-startup.md`，其中首页地址和依赖范围反映历史状态；当前运行以本 README 为准。

第 1 阶段原始启动说明归档在 `docs/stage-1-startup.md`；其中“欢迎页”和“不包含聊天”属于历史状态。
