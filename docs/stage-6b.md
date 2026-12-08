# 第 6B 阶段：本地消息缓存持久化与刷新恢复

日期：2026-11-10，Asia/Shanghai。开始前读取根 AGENTS.md、软件分析设计书、第 0～6A 阶段记录和当前实现。复用 Java 登录/设备/成员鉴权、MySQL 消息、好友/单聊/群聊、幂等发送、历史分页和补齐。

## 范围与验收标准

仅增加本设备 IndexedDB 缓存及恢复：已有范围/连续位置/历史位置/草稿/待确认请求跨刷新和配置文件关闭保留；先验证登录及会话权限再展示；多标签写入合并、撤销清理、防迟到恢复；本地写失败明确降级。

主验收需要真实 Java/MySQL、同账号 A1/A2 和 B，实际关闭 A2 浏览器配置文件；B 为单聊和非当前群分别发送 125 条，A1 保持在线，A2 重开从原位置补齐，与 MySQL 每个 ID 和顺序比对。故障覆盖确认丢失、未到服务端请求、本地事务回滚、权限、旧写及多标签。

不修改 Java 业务接口/迁移，Flyway 仍为 V1～V5；不重置数据库。不增加服务端设备游标、ACK、用户事件流、已读、文件、Redis、RocketMQ、Outbox。产品规则沿用既定约定，无新增需要用户决定的事项。

存储职责、4 个 object store、身份隔离与核心代码流程见 [cache-flow.md](cache-flow.md)。

## 已实现

- `frontend/src/api/localCache.ts`：原生 IndexedDB；scopes/grants 失效标记、会话快照、草稿和逐请求待确认/完成标记；同事务读并集、消息与游标整体提交；等 complete 才通知成功。
- `api/conversationSync.ts`：baselineSeq、restored、durableCursor；权限核验后恢复，延续现有按 ID 去重与连续 seq 补齐；加载更早扩大本地覆盖范围。
- `ChatView.vue`：先确认会话权限、再恢复缓存，所有会话继续补齐；本地保存提示/失败重试，持久待确认请求、草稿；滚动任务在 Vue 绘制后复查用户位置。
- `api/sessionScope.ts`、`App.vue`：登录核验失败不显示缓存；当前登录清理、跨标签撤销通知；旧标签清理只影响旧登录范围。
- 新测试 `frontend/tests/stage6b.mjs`；现有历史回归用 `tests/cache-reset.mjs` 显式创建测试自己的冷缓存，保留最新50条和分页断言；Stage5 更新为刷新保留范围。

## 已实际验证

构建：`.tools/stage6b-build.log`，54 项 Java 测试全通过；Maven verify、vue-tsc、Vite build 成功。最终前端构建也通过，见 `.tools/stage6b-frontend-final.log`。

主浏览器第一轮完整通过：北京时间 **11:00:30**，证据 `.tools/stage6b-browser-fourth.log`。包括单聊/群各 125 条、65→190条恢复、真实事务 abort 后从旧位置恢复、存储禁用、确认丢失、并行标签、实时缺口、群撤权、退出标签、设备退出；页面异常 0、阅读锚点偏移 0px。此轮临时消息 396 条全部随自身临时数据清理，原业务摘要一致。

最终主验收于北京时间 **11:14:00** 完整通过（JSON `2026-11-10T03:14:00.408Z`），证据 `evidence/stage6b-result.json`、`.tools/stage6b-browser-final.log`。共59次补齐请求，阅读锚点偏移0px，页面异常0。补充覆盖：

- 本地存储恢复后点击按钮，真实事务保存51条；注入 `QuotaExceededError` 后事务回滚、旧位置保留、告警可重试。没有填满物理磁盘，不把配额异常注入描述成磁盘耗尽实测。
- 真正吞掉发往Java的请求，数据库零条；关闭整个浏览器配置文件，重新打开从IndexedDB恢复原文/原编号/未知状态，再原编号重试保存一条。
- 同设备新旧登录竞争，以及旧页面刷新时真实Java 401响应延迟至新缓存建立后返回：清理只针对旧范围，新登录和缓存保持有效。
- 397条临时消息全部随本次临时账号/会话清理；原账号、好友、成员、消息、设备和登录字段摘要一致。没有向原演示会话追加消息。
- 桌面恢复截图 `stage6b-restored.png` 显示恢复2个会话、群补齐至190；`stage6b-mobile.png` 的390px视口无横向溢出，截图已视觉查看。

原有各阶段回归均已实际通过，均使用本轮最终前端代码：

| 回归/检查 | 本轮实际结果 | 北京时间/证据 |
| --- | --- | --- |
| 好友 Stage4A | 申请故障重试、拒绝再申请、接受、唯一会话、会话隔离、Java重启 | 11:14:38；.tools/stage6b-stage4a-regression.log |
| 群 Stage4B | 三人实时、创建/邀请/上限、成员退出/移除/重入/解散、旧连接、历史 | 11:18:10；.tools/stage6b-stage4b-regression.log |
| 可靠性/历史 Stage3 | 确认/请求丢失、真实Java断线、离线失败、原编号重试、内容冲突；22页全部ID与SQL一致，滚动锚点≤3px | 11:19:02；.tools/stage6b-stage3-regression.log |
| 双人聊天 Stage2 | 双向实时、刷新/Java重启、票据/归属/订阅、退出后旧连接拒绝 | 11:19:27；.tools/stage6b-stage2-regression.log |
| 补齐 Stage5 | 单聊/非当前群各125条、实时缺口、503、撤权、切换/刷新、Java重启；静默失联检测30862ms | 11:21:09；.tools/stage6b-stage5-regression.log |
| 设备 Stage6A | A1/A2/B同ID、A2独立125条、旧Cookie/票据/保留OPEN旧连接、指定退出/当前退出、切账号、Java重启 | 11:22:38；.tools/stage6b-stage6a-regression.log |
| 启停脚本 | 启动UP→停止→8080/5173释放→重启UP，交付保留服务运行 | 11:23:49；.tools/stage6b-lifecycle.log、evidence/lifecycle-result.json |

对应 `evidence/stage*-result.json` 已更新为此次运行的真实结果。最后只读数据库检查见 `.tools/stage6b-database-final.log`：原4账号、原好友/申请、单聊1和原群14（名称“11”）保留；单聊last_seq从951到1086，新增135条来自原Stage2/3回归的“验收…”演示消息并保留；原群仍last_seq=2，成员与加入范围未改。Flyway仍V1～V5全部成功，无验收临时账号遗留。原设备/登录记录保留，回归在原演示账号上新增的演示设备/登录也保留，不批量退出已有设备。

汇总证据 `evidence/stage6b-validation-summary.json`。11:24:55经前端代理与Java直连再次返回UP和“后端连接成功”，证据 `evidence/stage6b-health-result.json`；此时保留服务运行。最终只读版本核验与开始一致。服务状态会随你手动停止或重启电脑变化。

## 本轮定位并处理的问题

1. 缓存损坏测试发现，向上加载历史后也必须扩大连续覆盖边界。现已同步调整 baselineSeq，损坏已加载范围会丢弃整份快照，不能保留孤立cursor。
2. Vue等待绘制的旧滚动任务可能晚于用户向上滚动。现在跟随任务复查原scrollTop/阅读状态，切换会话只在开始时滚至底部，补齐完成不强制拉回；故障测试锚点偏移0px。
3. 跨标签失效处理若清理全部缓存，会影响另一个标签的新登录。当前按旧loginId定向清理；刷新开始时只读取旧范围编号，401到达后只清这批范围，不展示聊天缓存。
4. 浏览器测试第一次在两条并发消息尚未提交完时捕获了固定SQL列表，后来页面多出已提交的第二条。修正为等待当前MySQL/页面ID一致。未通过时未生成成功证据，临时数据均按自身编号清理。
5. Stage4B原测试有两处在气泡出现后立刻取“上一次请求”。第6B阶段先异步持久化再发送，气泡出现时帧可能还没发出；测试现在明确等待实际请求帧，原未知状态、零行/单行和内容冲突断言保留。其他旧分页用测试自己的冷缓存继续验证50条首屏；刷新保留范围由Stage6B/5验证。

## 启动、停止、账号

PowerShell：

```powershell
# 在项目根目录运行
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\start.ps1
```

已有服务运行时直接访问；需要重启先停止，不要重复启动。

- 登录/聊天：`http://127.0.0.1:5173`
- 健康页：`http://127.0.0.1:5173/health`
- Java 健康：`http://127.0.0.1:8080/api/health`
- MySQL：`127.0.0.1:3307/chat_dev`
- 演示账号 alice（小艾）、bob（小博）、carol（小可）、dave（小戴）；初始密码 `ChatDemo!2026`，已有密码不会被重置。

```powershell
# 停止本项目 Java/前端，保留 MySQL
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\stop.ps1
# Java 未改时重启
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\start.ps1 -SkipBuild
# 可选：另外停止项目数据库，不删数据
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\stop-database.ps1
```

## 亲手复现关闭后补齐

1. 准备三个**持久、隔离**的浏览器配置文件：A1、A2 都登录 alice，B 登录 bob。A2 建议用 Edge 的另一个个人资料；完全关闭 InPrivate 通常会清理站点数据，不能拿它证明关闭后 IndexedDB 仍保存。普通标签页不算两个设备。
2. 三个窗口打开原 alice/bob 单聊，等待“实时在线”“消息已补齐”和“本地事务已保存至 N”。A2 点击一两次“加载更早消息”，确认已有范围超过一页，输入一条未发送草稿。
3. A2 按 F12 → Application（应用程序）→ IndexedDB → `chujian-cache-v1` → conversations，观察该会话的 messages、baselineSeq、cursor、nextBeforeSeq。不要自行修改业务数据；开发者工具里的视图可能需要刷新。
4. **关闭 A2 个人资料的全部网页/窗口**，保持 A1、B 和 Java/MySQL 运行。不点击退出登录，不清理浏览器数据。
5. PowerShell 在 chat-system 目录执行下面的列举命令，它不发送消息：

```powershell
node .\scripts\send-demo-messages.mjs --user bob
```

6. 找到单聊编号，把下面的 `1` 换成实际编号。此命令会真实追加并保留125条演示消息：

```powershell
node .\scripts\send-demo-messages.mjs --user bob --conversation 1 --count 125 --label '亲手缓存恢复'
```

7. A1 仍能实时收到。重新打开**原 A2 个人资料**，访问首页；登录仍有效时先核验，再显示“已从 IndexedDB 恢复…”，并从原连续位置分批补齐。旧范围、草稿和新125条都应存在；每个编号只有一个气泡。
8. F12 Network 过滤 sync，能看到 afterSeq/throughSeq/limit=50 的多页请求；本机很快，中间“正在补齐”可能短暂。失败时点“重试补齐”。本地失败另有“重试本地保存”，二者解决不同问题。
9. 建群时让 bob/alice 成为群成员；A2 留在单聊，再关闭 A2，为该群执行同样的125条助手命令。重开后切群核对，证明非当前会话也补齐。
10. 已打开页面时断网可继续阅读内存；重新打开且不能访问后端时，只应显示无法确认权限，不能直接展示持久聊天。恢复网络后使用重试入口。
11. A1 设备页按 A2 显示的“当前设备编号”退出 A2。A2 识别失效后回到登录并清理当前登录缓存；A1/B继续聊天。重新登录属于新登录范围，不恢复旧登录草稿/游标。

助手重复运行会新增另一批消息，不会自动清理手动演示内容。如改过 bob 密码，沿用 README 的 `CHAT_DEMO_PASSWORD` 环境变量方法，不要贴密码到聊天。

## 自动验收重跑

仅在本项目无人使用时运行；测试会管理自己启动的 Java/Vite，端口8080/5173须空闲，MySQL复用现有容器：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\stop.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\check.ps1
Set-Location .\frontend
npm.cmd run test:stage6b
npm.cmd run test:stage6a
npm.cmd run test:stage5
npm.cmd run test:stage4b
npm.cmd run test:stage4a
npm.cmd run test:stage3
npm.cmd run test:stage2
Set-Location ..
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\start.ps1 -SkipBuild
```

主验收只创建和清理 `s6b_…` 临时账号、相应好友/群/会话/消息、测试浏览器配置文件；先后比较原账号、好友、成员、会话、消息、设备和会话凭证字段摘要，不输出凭证或哈希。Stage2/3沿用既有回归，会在演示单聊追加“验收…”消息，交付时记录实际追加数量。

## 工具与已知限制

- 验证环境为 JDK21、Maven、Node24、Vue3.5.44、TS5.9.3、Vite7.3.5、Playwright1.64.1、Edge156；本地缓存使用原生 IndexedDB，没有新增项目依赖。
- IndexedDB 事务及存储限制参考 MDN，具体范围见 cache-flow.md。
- Docker Client/Engine29.4.2、Git2.54.0.windows.1、WSL3.0.3.0（内核6.18.54.1-1）只读检查；未升级、降级、重装或修改版本。
- 本地快照会随已加载消息增长；本阶段未加容量淘汰、消息保留期限、全文检索或大型历史性能验收。事务会合并完整已加载数组，面向本机学习场景。
- IndexedDB 不保证浏览器永不清理数据；站点清理/隐私模式结束后允许重新建立最新一页。本轮不宣称能恢复已经被浏览器删除的缓存。
- 页面发现群/设备撤权后清理；群列表约5秒轮询，服务端鉴权始终实时执行。不承诺撤回用户已合法取得的外部副本。
- 暂存失败继续以内存运行，必须看告警；不能把“已保存到MySQL”当成本地缓存成功，也不能把cursor当成未来的服务端设备ACK。
- 仍需用户用自己的个人资料完成上面11步、亲手启停，并对照 cache-flow.md 跟踪代码。自动测试通过不能代表用户已完成操作或理解。
