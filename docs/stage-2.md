# 聊天系统第 2 阶段验收记录

日期：2026-11-05，Asia/Shanghai。目标是 alice/bob 实时单聊、MySQL 消息持久化与历史、未登录拒绝与成员授权。读取了根 AGENTS.md、outputs 的设计书、stage-0.md 和 stage-1.md 后实施。

## 本轮范围和环境

沿用 backend/frontend/deploy/scripts/docs；后端新增 chat 包，前端新增 ChatView.vue 与 api/chat.ts，Flyway 新增 V2；保留 V1 与已有账号。

复用 JDK 21.0.13+9、Maven 3.9.16、Node 24.16.0/npm 11.13.0、Spring Boot 3.5.16、Vue 3.5.44、MySQL 8.4.13、现有 Playwright 与 Edge。新增项目依赖 spring-boot-starter-websocket（由 Boot 管理版本）、@stomp/stompjs 7.5.0（精确锁定）。未升级、降级、重装或修改 Docker、WSL、Git 的版本；初始检查仍为 Docker 29.4.2、WSL 3.0.3.0、Git 2.54.0.windows.1。

Maven 在全局没有 JAVA_HOME 时直接运行会报错；项目脚本会使用 `.tools` 的 JDK 并设置当前进程环境。已用该 JDK 实测 Maven -version，无需修改系统 PATH 或安装新 JDK。

## 已实现

- local 启动仅为 alice/bob 准备唯一单聊，不重置账号和消息。
- 中文会话、消息气泡、发送输入框、实时连接提示、退出与移动窄屏布局。
- conversations、conversation_members、messages、websocket_tickets，Flyway V2 自动迁移。
- HTTP 查询本人会话和 beforeSeq 历史分页；没有登录为 401，非成员查询统一 404。
- Spring WebSocket/STOMP 实时收发；Origin 限制；60 秒一次性票据绑定当前登录会话并在 CONNECT 消费。
- 私有用户订阅白名单；不允许订阅公共队列/其他用户名，不允许绕过业务服务直接向队列发布。
- 从 Principal 取得发送人；校验成员；事务内分配会话序号并落库；提交后才推送和返回 SAVED。
- 相同 sender/clientMessageId 幂等，内容冲突拒绝；消息 ID/seq 字符串传输；前端去重排序。
- 发送确认前保留原文；8 秒未知结果允许原样重试；刷新前草稿需要自己复制。
- 刷新恢复登录与消息；重连更新最近 50 条；退出后旧连接不能继续收发。
- 查看数据库脚本、浏览器验收与逐文件学习说明。

## 已实际验证

| 检查 | 结果 | 证据 |
| --- | --- | --- |
| Java 集成测试 | 14 项通过、0 失败、0 错误、0 跳过：登录 5、聊天 8、健康 1；真实独立 MySQL 测试库 | backend/target/surefire-reports、.tools/stage2-build.log |
| 编译/构建 | Maven verify、vue-tsc 与 Vite build 成功 | 同上、frontend/dist |
| 双人实时收发 | 两个隔离 Cookie 的 Edge 会话，alice→bob、bob→alice 均不刷新收到；数据库实际存在消息 | evidence/stage2-result.json、stage2-alice.png、stage2-bob.png |
| 历史与重启 | 两端刷新后历史保留；重启 Java 后身份、消息和实时连接可恢复 | stage2-result.json |
| 未登录 | 页面为登录表单；会话、历史、票据接口 401；无票据 CONNECT 拒绝 | stage2-result.json |
| 非成员 | 临时第三账号列表为空，篡改会话 ID 的历史查询 404；WebSocket 越权发送被拒绝，数据库没有那条消息 | stage2-result.json |
| 订阅与来源 | 公共队列、伪造其他用户名的订阅均拒绝；非允许 Origin 的连接拒绝 | 浏览器测试脚本与 stage2-result.json |
| 身份、去重、票据 | 伪造 senderId 不生效；相同请求重复发送只写一行；一次性票据重用失败，Java 测试还验证过期 | stage2-result.json、ChatIntegrationTest |
| 并发 | 6 个并发相同发送请求只生成一条消息/序号；8 个并发票据请求全部成功且互不重复 | ChatIntegrationTest |
| 分页和输入 | beforeSeq 翻页无重叠；空白/超长消息拒绝且不推进序号；内容冲突拒绝 | ChatIntegrationTest |
| 撤销登录 | 退出后保留的旧连接收不到新消息，也无法再发送；重新登录可继续 | stage2-result.json |
| 页面 | Edge 156.0.4314.58，390 像素视口无横向溢出，发送按钮在视口内；未捕获页面异常 0 | stage2-mobile.png、stage2-result.json |
| 登录回归 | 正/错密码、刷新、Java/MySQL 重启、数据库故障恢复、退出重放拒绝均通过 | evidence/stage1-result.json |
| 健康页回归 | 直连/代理、后端停止与恢复、前端重启全部通过 | evidence/stage0-result.json，2026-11-05 16:23 北京时间 |
| 启停脚本 | 启动→停止→8080/5173 释放→重启→健康通过；交付时三项服务保留运行 | evidence/lifecycle-result.json，2026-11-05 16:29 北京时间，LeftRunning=true |

第 0 阶段健康页回归与启动/停止/重启脚本结果分别见 evidence/stage0-result.json 和 evidence/lifecycle-result.json；其 CheckedAt 记录实际检查时间。本阶段交付时是否保留运行，以生命周期结果的 LeftRunning 为准。

浏览器测试会留下“验收…”开头的 alice/bob 演示消息，以便观察持久化；临时第三账号已清理。Java 测试在 chat_stage1_test 中创建自己的数据并清理，不删除 chat_dev 的用户消息。

## 已定位和修复的问题

并发申请票据时，在同一事务“清理过期票据 + 新增票据”会产生锁冲突。通过 MySQL InnoDB 死锁记录确认 websocket_tickets 后，将清理移至独立定时任务，登录会话清理采用同样方式；并发测试和浏览器重连回归已通过。票据申请失败也不再产生未捕获 Promise。

截图检查发现窄屏输入区可能挤出发送按钮，已修正聊天容器高度和网格行约束，并加入按钮位于视口的浏览器断言。

## 仍需用户亲手验收

1. 运行 README 的 start.ps1，访问 http://127.0.0.1:5173。
2. 普通窗口登录 alice，InPrivate 窗口登录 bob，密码均为 `ChatDemo!2026`；普通标签页共享 Cookie，不能用两个普通标签页隔离身份。
3. 双向发送，观察无需刷新即收到；刷新检查历史；退出检查回到登录页。
4. 按 README 执行 stop.ps1、start.ps1，再打开两个窗口检查历史。需要停止数据库时另用 stop-database.ps1，不删除数据卷。
5. 对照 message-flow.md 找到页面、WebSocket Controller、Service 事务、Mapper SQL 和 messages 数据行。

自动测试已通过，不把用户是否已亲自操作或理解写为完成。无需你现在选择新环境或升级任何工具。

## 边界与后续计划

只实现一个预置双人单聊，暂不包含注册、好友、群聊、已读、设备管理。当前进程内 broker 与连接表适用于本机学习；没有分布式路由、压测和公网部署验收。

重连合并最近 50 条并不等于完整离线补齐；长时间离线请刷新并加载更早历史。草稿未跨刷新持久化。事务提交与推送之间仍有崩溃窗口，数据库消息保留，可靠自动重投留待 Outbox 阶段。下一阶段可以继续完善发送状态、结果未知重试与历史交互，再进入好友/群聊。

## 工具与资料

实现参考 Spring Framework 6.2.19 的 STOMP Principal、用户目标与 STOMP.js 配置，使用 Playwright 与本机 Edge 完成验收。新增依赖通过项目 Maven/npm 管理。

官方来源、用途和代码链路见 message-flow.md；依赖安装由现有 Maven/npm 管理，验证命令 `scripts/check.ps1` 与 `npm.cmd run test:stage2`。前两阶段启动说明归档在 stage-0-startup.md、stage-1-startup.md；当前启动以 README 为准。
