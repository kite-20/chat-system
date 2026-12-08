# 聊天系统第 3 阶段验收记录

日期：2026-11-05，Asia/Shanghai。本阶段只完善发送可靠性与历史交互，先读取根 AGENTS.md、软件分析设计书和第 0–2 阶段记录，并检查现有实现。

## 范围与验收标准

1. 每条自己的消息明确显示发送中、已保存、发送失败或结果未知。
2. 断线或确认丢失后保留原文和编号，原编号重试只产生一条数据库记录。
3. 复用同一编号更换内容，返回 CLIENT_MESSAGE_ID_CONFLICT，原记录和序号不变。
4. 超过一页的历史无重复无遗漏；历史请求失败可重试，加载后阅读位置稳定。
5. 用真实 Java/MySQL/浏览器制造故障，区分“未保存”和“已保存但确认没到”。

不引入好友、群聊、Redis、RocketMQ、设备 ACK、Outbox 或完整离线同步。

## 已实现

- `ChatView.vue`：逐消息状态与独立计时器；断线时在途消息标记未知；离线发送保留为失败，恢复连接后手动原编号重试。
- `api/chat.ts`：订阅已有 SAVED 队列，向页面回调结构化错误和请求编号；消息错误不会直接当成连接状态错误处理。
- 发送后原文移到气泡，新草稿可继续输入，迟到的旧确认不会清空新草稿；重试读取气泡的原编号/原文，不读取输入框。
- 草稿和待确认消息按用户 ID 暂存于当前标签页 sessionStorage；刷新恢复；退出清理。浏览器禁止暂存时提示复制原文。
- 服务端拒绝的无效消息保留原文，可“编辑为新消息”；网络或结果未知的消息使用“原编号重试”。
- 历史使用服务器 nextBeforeSeq，成功才推进游标；按 messageId 合并去重、按 BigInt(seq) 排序。
- 加载更早消息后保持旧消息的可见位置；阅读旧消息时实时消息不强制拉到底，提供“回到最新消息”。
- 补充真实故障验收 `frontend/tests/stage3.mjs`；Java 新增 125 条/3 页且翻页期间新增消息的测试，加强内容冲突错误码/序号断言。
- README、reliability-flow.md 和当前阶段记录；更新 message-flow.md 中已被第 3 阶段替换的页面行为。

复用第 2 阶段 ChatService 事务、成员授权、会话计数锁、请求编号唯一约束、payload_hash 校验和原消息返回。业务后端无需重复实现；没有新增表、没有修改已应用的 V1/V2 迁移。

## 已实际验证

| 检查 | 结果 | 证据 |
| --- | --- | --- |
| Java 测试 | 15 项，0 失败/错误/跳过；认证 5、聊天 9、健康 1；真实独立测试数据库 | backend/target/surefire-reports、.tools/stage3-build.log |
| 构建 | Maven verify、vue-tsc、Vite build 成功 | .tools/stage3-build.log、.tools/stage3-frontend-final.log |
| 确认丢失 | 拦截发送者的完整回显与 SAVED 共 2 帧；bob 已收到且数据库一条；alice 超时未知；原编号重试返回原 id/seq，仍一条 | evidence/stage3-result.json |
| 仅收到 SAVED | 阻断完整回显但放行真实 SAVED，页面仍显示已保存 | 同上 |
| 请求丢失 | Java 前丢弃真实请求帧，数据库零条；页面未知，刷新保留原文/编号/新草稿；恢复后原编号重试保存一条 | 同上 |
| 实际断线 | 停止 Java，在途请求变未知；离线提交显示失败、原文保留；Java 恢复后两条均重试成功 | 同上 |
| 拒绝与冲突 | 超长协议内容被拒且零行；同一编号改内容返回 CLIENT_MESSAGE_ID_CONFLICT，原记录不变；页面错误按编号关联 | 同上、ChatIntegrationTest |
| 多页历史 | 每次真实发送 125 条样本；最终一次跨 9 页，全部消息 ID 与数据库按序逐项一致；页面无重复、无重叠布局 | 同上 |
| 分页故障 | 一次真实历史 HTTP 响应拦为 503，已加载 50 条和游标保留，重试后全量一致 | 同上 |
| 滚动位置 | 最终一次各页锚点最大偏移 0.375px；实时消息不打断旧消息阅读，跳至最新有效 | 同上 scrollChecks |
| 窄屏 | Edge 156.0.4314.58，390px 无横向溢出，发送按钮可见；页面异常 0；截图已查看 | stage3-unknown.png、stage3-saved.png、stage3-mobile.png |
| 第 2 阶段回归 | 双向实时、刷新/Java 重启、身份/成员/订阅授权、退出、去重均通过 | .tools/stage3-stage2-regression.log、evidence/stage2-result.json |
| 启停 | 启动→健康→停止→端口释放→重新启动→健康通过，保留运行 | .tools/stage3-lifecycle.log、evidence/lifecycle-result.json |

最终第 3 阶段浏览器验收时间为 2026-11-05 17:03:48（北京时间），证据 checkedAt 为 `2026-11-05T09:03:48.247Z`。第 2 阶段回归为本日 17:01:59。各证据记录自己实际的时间，生命周期文件以其中 CheckedAt 为准。

测试故障通过现有 Playwright 的 WebSocketRoute 连接真实 Java 再选择性丢帧，不伪造成功；数据库用只读 SQL 核对。Java 测试只在 chat_stage1_test 中准备和清理自己的数据。浏览器验收在 chat_dev 留下“验收stage3…”消息；调试过程跑过多次，因此演示记录累计多于 125 条，最终一轮历史达到 9 页。未删除用户原消息。

## 本轮发现并修复

首次分页故障恢复测试发现，过早清除历史错误提示让可见消息跳动约 33px。改为在响应到达后捕获锚点，并把清除提示、插入历史、恢复位置放在同一次 DOM 更新中，重测最大偏移小于 0.4px。

截图检查发现超时后新增提示/按钮会超出原底部；现已在原本处于底部时跟随气泡高度更新，测试明确验证重试按钮位于视口内。用户阅读旧历史时不做这个跟随。

## 启动、停止与亲手验收

PowerShell：

```powershell
# 在项目根目录运行
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\start.ps1
```

若 8080/5173 已运行本项目，无需重复启动；需要重新开始时先执行 stop.ps1。打开 <http://127.0.0.1:5173>，普通窗口登录 alice，InPrivate 窗口登录 bob，密码均为 `ChatDemo!2026`。

1. 双向发送并观察自己的“已保存”，刷新后原消息仍在。
2. 向上点击加载更早消息，连续跨至少 3 页，观察阅读位置；阅读旧消息时让对方发送，再点回到最新。
3. 手动断线体验：先 stop.ps1，按 README 的“两终端”方法分别执行 start-backend.ps1 和 start-frontend.ps1；仅在 Java 的终端 Ctrl+C，保留前端。等连接中断后发送一句，看到失败气泡；重新执行 start-backend.ps1，等实时在线后原编号重试。
4. 在未确认消息旁写下一条草稿，确认旧消息的结果不清空新草稿；同一标签页刷新可保留未确认消息及草稿。
5. 精确确认丢失和协议冲突由下面自动验收复现，无需手工构造 STOMP 帧。

停止后台 Java/前端：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\stop.ps1
```

前台两终端方式各按 Ctrl+C；后台 stop.ps1 只管理它记录的后台进程。需要停止数据库时另运行 `scripts/stop-database.ps1`，不删除卷。再次启动使用 start.ps1。

复现本轮自动验收（仅在本项目无人操作时，测试会启停自己的 Java）：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\stop.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\check.ps1
Set-Location .\frontend
npm.cmd run test:stage3
Set-Location ..
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\start.ps1 -SkipBuild
```

## 仍需用户亲手验证

你自己在浏览器运行上面的双窗口操作、断线重试、历史翻页和启停步骤，并对照 reliability-flow.md 阅读关键代码。自动测试已通过，不代表你已经亲自验收或掌握。

## 环境、工具与边界

验证环境为 Docker Client/Engine 29.4.2、WSL 3.0.3.0、Git 2.54.0.windows.1。沿用项目 JDK/Maven、Node、Vue/STOMP/Spring/MySQL 依赖，没有新增项目依赖。

滚动恢复参考 Vue 官方 `nextTick()` 文档。使用 Playwright 和 Edge 完成真实故障验收。

当前解决客户端重试与业务幂等，不宣称网络端到端 exactly-once。对方可能收到重推，页面去重；“已保存”不等于已送达/已读。sessionStorage 暂存限当前标签页，关闭、退出或浏览器限制后不保证恢复。普通重连只合并最近 50 条，完整离线补齐、多端游标、Outbox 和投递恢复仍未实现。工程组件留待后续阶段。
