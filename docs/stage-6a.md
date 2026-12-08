# 第 6A 阶段：设备管理与基础多端同步

日期：2026-11-10，Asia/Shanghai。读取根 AGENTS.md、软件分析设计书、第 0～5 阶段记录及当前实现，复用现有登录、好友、单聊/群聊、成员范围、消息事务、幂等发送、历史分页和逐会话补齐。

## 范围与验收标准

同账号 A1/A2 两个隔离浏览器设备与账号 B 实时收发；本人设备列表及指定退出；旧凭证/票据/连接撤权；A2 独立补齐超过 100 条。消息 ID、页面去重和数据库记录逐项核对。保留现有全部业务数据，测试仅清理自己的临时数据。

本轮没有新增设备数量限制、注册、已读、文件、用户级收件箱、持久设备游标、设备 ACK、Redis、RocketMQ、Outbox 或完整多端同步。无新增待决定产品规则，沿用用户给定边界。

## 新数据关系与旧登录态

新增 Flyway V5，V1～V4 未修改。

| 关系 | 字段/约束 | 用途 |
| --- | --- | --- |
| users → devices | devices.user_id；(user_id,client_device_key) 唯一 | 同账号可关联多个随机设备；设备编号不授权 |
| devices → login_sessions | device_id；session.revoked_at；browser_state_id | 每份登录会话属于设备，可撤销；每次登录产生独立页面缓存范围 |
| login_sessions → websocket_tickets/连接 | 复用 session_hash | 短时票据和实时连接继续检查原登录会话 |
| 账号 → 多个连接 | 同 username 不同 connectionId | 用户消息投递给各个仍有效的订阅连接 |

V5 为每个旧会话补一条“既有登录（迁移）”设备，不改变 Cookie 凭证摘要及到期时间，不清空全部登录会话。不推测合并旧浏览器。旧浏览器以后重新登录可能出现新设备记录；被轮换的原迁移设备显示已过期。

设备 ACTIVE 表示存在未过期且未撤销会话，不代表实时在线；REVOKED 为已退出；EXPIRED 为已无有效登录会话。最近活动约每 60 秒更新，页面每 5 秒刷新列表。名字相同可用设备编号和当前标记区分。

## 已实现

- `auth/DeviceMapper.java`、`DeviceController.java`：本人设备列表、当前标记、活动时间、有效状态、指定退出；`POST /api/devices/{id}/revoke`，跨用户 404。
- `AuthService.java`、`SessionMapper.java`：登录绑定设备、同设备轮换、单设备撤销、活动更新节流、公开 loginId。设备查询/退出的身份从 Cookie 取得。
- 设备相关事务采用 READ COMMITTED 和设备行锁，避免并发首次登录空索引范围的间隙锁死锁；消息事务仍保持原会话序号锁。
- `ChatSocketAuthorization.java`、`ChatWebSocketConfig.java`：提交撤销后关闭该设备所有原连接；入站执行前/出站发送前再次检查登录及成员权限。
- `ChatService.sendAuthenticated()`：消息事务内锁会话凭证并复查，撤销已提交后排队的旧发送不能保存；复用原消息事务和唯一约束。
- `DevicesPanel.vue`：中文设备页、刷新、退出此设备/当前设备、失败提示。
- `App.vue`、`api/sessionScope.ts`、`api/chat.ts`：401 返回登录，按账号和本次 loginId 隔离草稿、待确认和操作暂存；忽略身份变化后的迟到结果。相同登录刷新可恢复，重新登录不复用旧登录范围。
- 可选 X-Chat-Login 防止共享 Cookie 的旧标签页借另一份新登录态操作；登录凭证仍为 HttpOnly Cookie。
- 原 Spring 用户目的地投递和 `ConversationSync` 合并复用；A1/A2 各自保持独立会话缓存与连续游标。

## 已实际验证与证据

Java 测试 54 项全部通过，含新增 DeviceIntegrationTest 8 项；Maven verify 和前端 vue-tsc/Vite 构建通过，见 `.tools/stage6a-build-final.log` 和 `backend/target/surefire-reports`。

新增设备集成测试覆盖隔离设备归属、跨用户设备操作、12 次并发首次登录、同设备轮换/重新启用、旧页面借新 Cookie 拒绝、编号不能登录、活动节流、过期状态、撤销回滚及排队发送拒绝。

首次业务库 V4→V5 迁移实际验收在 2026-11-10 10:15:07（北京时间）通过；使用测试自己的旧版会话，原 Cookie 继续有效，并显示迁移设备。证据 `evidence/stage6a-migration-result.json`。10:26:30 又在本测试独立临时 schema 执行原始 V1～V5 SQL，逐字段摘要比对原凭证、到期时间和创建时间完全相同；有效会话仍有效、过期仍过期，两条旧会话均有设备关联，结束删除自己的临时 schema，业务库不回退。证据 `evidence/stage6a-migration-exact-result.json`、`.tools/stage6a-migration-exact.log`；命令 `npm.cmd run test:stage6a-migration`。测试不伪造已有用户的登录态。

`frontend/tests/stage6a.mjs` 使用现有 Playwright 和真实 Edge、Java/MySQL，包含：

- A1/A2/B 三个隔离上下文，双向实时，三端同 ID，数据库一条。
- 丢 A1 回显和保存确认，A2/B 已收到；A1 等到结果未知后原编号重试仍一条。
- 仅 A2 实际断开 WebSocket，A1 保持在线；其他成员发送 125 条，A2 原进度不变，恢复多页补齐，全部 ID/顺序逐项等于数据库。
- 本人设备列表、当前标记、活动状态，B 不能列出或退出 A 的设备；设备编号不能登录；轮换 Cookie 后旧页面身份头 401。
- 退出 A2 后 A1/B 继续双向聊天；旧 Cookie 的历史/补齐/票据签发均 401，未用旧票据不能建立有效实时连接。
- 旧原始连接实际被服务端关闭；故意吞掉 CLOSE，让浏览器端保留 OPEN，服务端传输仍已断开，不能继续收发；事务集成测试另外验证伪造旧会话发送被拒绝。
- 补齐响应延迟到退出后，旧响应不能恢复聊天界面；A2 检测失效返回登录。
- 退出当前设备、同设备重新登录、切换账号、刷新及 Java 真实重启；旧登录仍无效，有效设备/会话保留，三端恢复收发。
- 390px 无横向溢出，页面脚本异常 0。`stage6a-devices.png`、`stage6a-mobile.png` 已视觉查看。

主验收详情见 `evidence/stage6a-result.json`；首次日志 `.tools/stage6a-browser.log`，最终日志 `.tools/stage6a-browser-final.log`。首次完整成功为北京时间 10:19:00，补强待确认消息跨登录隔离及设备状态重启检查后，于 **10:28:09** 完整重跑通过。最终本轮 132 条消息均属于临时账号会话，结束已清理；本轮主验收未向原演示会话追加消息。

| 回归 | 本轮实际结果 | 北京时间/证据 |
| --- | --- | --- |
| 好友 Stage4A | 申请重试、拒绝再申请、接受、唯一单聊、草稿隔离、Java 重启全部通过 | 10:20:48；.tools/stage6a-stage4a-regression.log |
| 群 Stage4B | 三人收发、群发送故障、分页、退出/移除/重新加入/解散、旧连接权限全部通过 | 10:22:16；.tools/stage6a-stage4b-regression.log |
| 发送/历史 Stage3 | 丢确认/请求、原编号重试、冲突拒绝；19页全部ID与数据库一致，锚点偏移≤3px | 10:23:08；.tools/stage6a-stage3-regression.log |
| 单聊 Stage2 | 双向收发、刷新/Java重启、票据/订阅/成员授权、退出后旧连接拒绝全部通过 | 10:23:40；.tools/stage6a-stage2-regression.log |
| 补齐 Stage5 | 单聊及非当前群各125条，实时126先到不跨缺口；503/确认丢失/切换/成员撤权/Java重启全部通过；静默失联约30806ms后重连 | 10:25:27；.tools/stage6a-stage5-regression.log |
| 启动/停止/再启动 | 首次UP、停止后端口释放、再次UP，交付保留运行 | 10:29:04；.tools/stage6a-lifecycle.log；evidence/lifecycle-result.json |

上述各阶段 `evidence/stage*-result.json` 已按此次实际运行更新。第6A主验收在全部回归之后再次通过。最终数据库只读核对 `.tools/stage6a-database-final.log`：原四个账号保留；单聊1的 last_seq 从816到951，新增135条来自本次 Stage2/3 的“验收…”演示消息并保留；原群14（名称“11”）仍 last_seq=2，成员/好友/申请及旧消息保留。没有重置数据库，V1～V5全成功，无临时验收账号遗留。

交付前经前端代理再次实测健康状态 UP、“后端连接成功”，保留服务运行；最近时间见 `evidence/stage6a-health-result.json`。Docker/Git 末次只读版本核对与开始时相同；本轮未修改 Docker、WSL、Git 的版本。

旧回归使用 alice/bob，会产生演示设备/登录记录；这些记录和已有迁移登录态一起保留，避免批量退出原登录。你的设备页可能超过两行，始终通过 A2 自己显示的“当前设备”编号找到目标，不靠行数或名字猜测。

## 开始前遇到并已处理的问题

1. 上阶段已登记的 Java 进程占用 JAR，第一次 Maven 的原有 46 项测试通过但打包失败；使用项目 stop.ps1 停止登记进程后构建成功。没有停止或更新 Docker/WSL/Git。
2. 第一次三个浏览器并发登录暴露默认隔离级别下的空索引范围死锁；改为设备事务 READ COMMITTED，并加并发测试。故障测试自己的账号已清理，原业务摘要一致；迁移成功证据单独保留。
3. 旧 Stage2 测试原先仅等待 ERROR 帧。设备主动退出现在会先关闭连接，更新为接受“关闭或协议拒绝”，同时继续核对数据库零条、旧连接收不到后续消息。保留旧连接 OPEN 的更强故障场景由 Stage6A 单独测试。

## 启动、停止、测试账号

打开 PowerShell：

```powershell
# 在项目根目录运行
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\start.ps1
```

已有服务运行则直接访问；需要重启先 stop，不要重复占用端口。页面 `http://127.0.0.1:5173`；健康 `http://127.0.0.1:8080/api/health`；数据库 `127.0.0.1:3307/chat_dev`。

alice（小艾）、bob（小博）、carol（小可）、dave（小戴），首次初始化密码均为 `ChatDemo!2026`；重启不重置已改过的密码。alice/bob 原好友及会话继续使用，原群聊保留。

```powershell
# 停止 Java 和前端，保留数据库
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\stop.ps1
# Java 没改时再次启动
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\start.ps1 -SkipBuild
# 另行停止本项目数据库，不删除卷
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\stop-database.ps1
```

不要删除 `.tools/database.env` 或 MySQL 数据卷。后台服务关闭终端不会自动停止，须执行 stop。

## 亲手验收：三窗口

1. A1：Edge 普通窗口登录 alice；A2：Edge InPrivate 登录 alice；B：另一个独立浏览器配置文件登录 bob。不要用两个普通标签代替隔离设备；同一组 InPrivate 窗口也可能共享身份。第三环境可在已安装浏览器里新建独立个人资料，使用本地资料即可。
2. 三处打开同一单聊，等实时在线、消息已补齐。A1 发送“从 A1 发出”，三端各一条；B 回复，A1/A2 都收到。自己的已保存只表示数据库已确认。
3. A2 点“设备”，记下当前设备编号；A1 设备页应看到它，自己的那行标为当前设备。名字可能相同，通过编号区分。
4. A2 回到消息页，只在 A2 的 F12 → Network 把 No throttling 切为 Offline。保持页面不刷新；A1/B 继续在线。A2 写一条草稿。等页面显示连接中断后再发送样本；若浏览器的 Offline 没有切断既有 WebSocket，可在该页 F12 的 Console 输入 `window.dispatchEvent(new Event('offline'))`，触发本页的关闭连接处理。不能把仍然在线收消息当作断线验收。
5. 在 chat-system 的 PowerShell 先列举会话，再发125条：

```powershell
node .\scripts\send-demo-messages.mjs --user bob
node .\scripts\send-demo-messages.mjs --user bob --conversation 1 --count 125 --label '亲手多端补齐'
```

把 `1` 替换为上一步实际会话编号。脚本使用真实登录和连接，会真实追加并保留125条。每次运行都会增加新批次；手动数据不自动删除。A1 应先看到这些消息。

6. A2 恢复 No throttling，观察重连/补齐；如未自动开始，点“重新连接”，或在 Console 输入 `window.dispatchEvent(new Event('online'))`。补齐失败用“重试补齐”。Network 过滤 sync 看每页最多50条，逐步推进 afterSeq，不能从 A1 的最新进度开始。A2 草稿保留。
7. A1 点设备，找到 A2 编号，点“退出此设备”。A2 应回登录页，通常由重连取票或约5秒轮询发现；A1/B 继续双向聊天。A2 重新登录后使用新登录范围，原未发草稿不恢复。
8. A2 点“退出当前设备”，回登录；A1 继续可用。再登录 bob，确认没有 alice 草稿/待确认消息。Java 停止/启动后，重新连接，原账号/消息与有效设备记录保留。

需要你亲手验证的是上述窗口隔离、离线/恢复、指定退出和启停体验；自动测试通过不代表你已经亲手操作或理解代码。

## 跟踪一次代码

完整流程及断点位置见 [device-flow.md](device-flow.md)。先走 `auth.ts` → `AuthController` → `AuthService` → `devices/login_sessions`；连接时走票据 → `ChatSocketAuthorization`；发送时走 `ChatSocketController` → `ChatService.sendAuthenticated/send` → 消息 INSERT → 用户队列多个连接 → `ConversationSync.merge`。

指定退出沿 `DevicesPanel` → `DeviceController` → `AuthService.revokeDevice` → 同事务撤销 → 提交后 `SessionsRevoked` → 关闭该设备连接；接口 `SessionMapper.findUser` 和入站/出站拦截器继续拦旧会话。

设备编号是“哪条设备记录”，Cookie 才证明“你是谁且已经登录”。A1 连续收到130不代表 A2 已收4～130，因此本轮两页各自维护消息与连续游标；没有共享或持久推进设备进度。

## 工具、边界与后续

验证环境为 JDK21、Maven3.9.16、Boot3.5.16/Spring6.2.19、MyBatis3.0.5、MySQL8.4.13、Node24.16.0、Vue3.5.44、TS5.9.3、Vite7.3.5、STOMP.js7.5.0、Playwright1.64.1/Edge156.0.4314.58，没有新增项目依赖。

技术参考包括 Spring 6.2.19 用户目的地默认向多个连接广播，以及 Playwright 1.64.1 的 `onClose` 关闭事件拦截和 `connectToServer` 真实服务连接。来源分别为 Spring、Microsoft 官方版本化文档：

- https://github.com/spring-projects/spring-framework/blob/v6.2.19/framework-docs/modules/ROOT/pages/web/websocket/stomp/user-destination.adoc
- https://github.com/microsoft/playwright/blob/v1.64.1/docs/src/api/class-websocketroute.md

浏览器故障验收使用现有测试工具。环境版本为 Docker29.4.2、Git2.54.0.windows.1、WSL3.0.3.0/内核6.18.54.1-1，未修改版本。

本轮仍是单 Java 实例、进程内连接管理，补齐缓存/游标仅页面内存。首次/刷新只取最新50条；已保存但超出首屏的待确认消息仍可用加载历史或原编号重试确认。未做负载、慢连接、公网部署、持久 ACK、多端共享已读或设备同步事件流；合法已收到的数据不能远程收回。设备记录不自动删，未来需要设备命名编辑、清理策略时另定规则。
