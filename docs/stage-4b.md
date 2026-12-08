# 聊天系统第 4B 阶段验收记录

日期：2026-11-10，Asia/Shanghai。开始前读取根目录 AGENTS.md、outputs 软件分析设计书、第 0～4A 阶段记录和当前代码。沿用原登录、好友、会话成员、消息持久化、发送重试与历史分页。

## 本轮范围和验收标准

交付创建群 → 邀请自己的好友 → 群内实时聊天 → 查看/移除成员 → 普通成员退出 → 重新加入 → 群主解散。最多 50 人，创建至少选择一名好友；新成员只看本次加入后的消息；群主不能直接退出或移除自己，不做转让。

权限验收同时覆盖历史查询、消息发送、实时推送和保留的旧连接；群聊/单聊切换不能串历史、草稿或待确认消息。解散保留数据库记录，所有人不能继续访问。保留原账号、好友、单聊和消息，不重置数据库。

不加入注册、群申请、管理员角色、公告、已读、文件、Redis、RocketMQ 或完整多端同步。用户给出的规则与设计书一致，无需额外产品决策。

## 新增数据关系

采用 Flyway V4，复用 `conversations`、`conversation_members`、`messages`，无需重复建群消息表：

| 关系 | 新增内容 |
| --- | --- |
| 一条 GROUP 会话 | 群名、群主、ACTIVE/DISSOLVED、建群客户端编号、创建内容摘要 |
| 一个群与多名成员 | role=OWNER/MEMBER；status=ACTIVE/LEFT/REMOVED；joined_seq 本次可见第一序号；membership_version 本次成员身份版本 |
| 一条消息属于一条会话 | 原消息表不变；群和单聊共用序号、幂等和历史索引 |

`direct_pair_key` 改为可空，群不占用单聊唯一配对键；原值、会话 ID、消息 ID 均保留。单聊成员默认 ACTIVE、joined_seq=0、version=1，原历史继续可见。V1～V3 未修改；V4 已应用到测试库和开发库，不再修改已应用迁移。

## 已实现

- `group/GroupController`：POST /api/groups；GET /api/groups/{id}；POST /members；DELETE /members/{userId}；POST /leave、/dissolve。
- `GroupService`：身份来自 Cookie；群主权限、双向好友校验、人数限制；同建群编号重试返回原群，换内容 409；规范化成员集合；群和成员同事务创建。
- `GroupMapper`：锁同一会话行，原子串行化人数检查、邀请/退出/移除/解散；重复邀请不会推进加入范围，重新加入递增版本。
- `ChatService/ChatMapper`：发送先取得会话锁再校验当前成员；历史 SQL 限制 ACTIVE 与 joined_seq；旧消息原编号重试也不能绕过本次加入范围。
- `ChatSocketAuthorization/ChatWebSocketConfig`：保持本人私有队列白名单；出站 preSend 与实际处理线程 beforeHandle 再查登录态、群状态、当前成员和消息范围，连 SAVED 确认也过滤。
- `GroupsPanel.vue/api/groups.ts`：中文建群、原编号重试、成员列表、邀请、移除/退出/解散确认；会话和资料每 5 秒刷新。
- `ChatView.vue`：群/单聊共用消息区；按会话和本次成员版本隔离草稿/待确认消息；失效原文单独保留供复制，不自动重发；迟到历史不覆盖新会话。
- 请求网络错误提供中文提示；窄屏导航使用纵向按钮；数据库只读脚本显示群状态、成员角色/加入范围/版本。
- 修复已有数据库启动脚本在 Docker 尚未运行时的 Windows PowerShell stderr 探测问题。仅启动现有 Docker Desktop 和本项目数据库，无版本修改。

## 已实际验证

| 检查 | 结果 | 证据 |
| --- | --- | --- |
| Java 集成测试 | 39 项，0 失败/错误/跳过；新增群 13 项，原认证/聊天/好友/健康 26 项；真实 MySQL 独立测试库 | backend/target/surefire-reports、.tools/stage4b-build.log |
| 编译构建 | Maven verify、TypeScript 检查和 Vite build 成功，最终前端调整后再次构建成功 | .tools/stage4b-build.log、.tools/stage4b-frontend-final.log |
| 建群幂等 | 真实创建成功后丢 HTTP 响应，页面未知、刷新原编号重试仍一个群；换群名/成员返回 409；6 份并发相同请求只一群 | GroupIntegrationTest、evidence/stage4b-result.json |
| 事务回滚 | 故意使初始成员写入失败，群和其他成员均回滚，原编号恢复后可创建 | GroupIntegrationTest |
| 好友与角色 | 自己/非法编号/空成员/非法群名拒绝；群主只能邀请自己的好友；普通成员不能邀请/移除/解散，群主不能直接退出/移除自己 | Java 与浏览器测试 |
| 人数 | 准备 49 人群，并发邀请两个不同好友，仅一个成功、一个 GROUP_FULL，最终 50 人；满员重复邀请已有成员仍 50 人 | GroupIntegrationTest |
| 三人实时 | 四个隔离 Edge 身份，其中三个先后入群；三人各发送一次，三端无需刷新收到，真实数据库有消息 | stage4b-result.json、stage4b-chat.png |
| 发送可靠性 | 群消息真实丢确认/丢请求，8 秒未知；刷新保留原文和编号，重试只一条、原 id/seq 不变；同编号改内容拒绝 | stage4b-result.json |
| 会话隔离 | 群/单聊历史、草稿及待确认消息不串屏；群待确认时切到单聊再切回，原编号重试成功 | stage4b-result.json |
| 历史分页 | 真实发送 105 条样本加其他群消息，跨 3 页；全部 ID 与数据库逐项一致，无重复无遗漏；锚点最大偏移 0.234375px | stage4b-result.json 的 scrollChecks |
| 初次加入 | 邀请前消息不可见；即使篡改 beforeSeq 也读不到；重复邀请不改变起点/版本 | Java 与浏览器测试 |
| 移除/退出 | 保留原 WebSocket，伪造发送收到拒绝且数据库零条；继续订阅本人的私有队列仍收不到该群后续消息；历史/详情 404 | stage4b-result.json |
| 重新加入 | 只读本次加入后消息；上次自己发过的旧消息也不能经原编号取回；旧草稿/待确认消息不进入当前聊天，原文单独保留 | GroupIntegrationTest、stage4b-result.json |
| 排队消息 | 移除事务先取得锁，排队的发送取得锁后拒绝；出站原 payload/receipt 在移除、重新加入或解散后重新过滤 | GroupIntegrationTest |
| 非成员/订阅 | 未登录 401；非成员历史/详情 404、伪造发送零条；公共群主题拒绝；来源检查继续生效 | Java 与浏览器测试 |
| 持久化与解散 | 实际重启 Java 后群、成员状态、消息保留；解散后所有人历史/详情 404，旧连接发消息失败；原群/成员/消息行仍在 | stage4b-result.json |
| 原数据兼容 | 迁移/初始化前后原账号、会话、成员、消息、好友、申请摘要相同；临时测试数据清理后再次比对通过 | stage4b-result.json 的 legacyDataUnchanged |
| 页面 | Edge 156.0.4314.58；390px 无横向溢出，脚本异常 0；群聊与成员截图已查看 | stage4b-chat.png、stage4b-members.png、stage4b-mobile.png |
| 好友回归 | 申请故障/拒绝再申请/接受、事务幂等、越权、新单聊、两个好友会话隔离和 Java 重启均通过 | .tools/stage4b-stage4a-regression.log、evidence/stage4a-result.json，09:11:28 |
| 双人聊天回归 | 实时双向、历史/Java 重启、身份/订阅权限、退出后旧连接阻止收发均通过 | .tools/stage4b-stage2-regression.log、evidence/stage2-result.json，09:11:54 |
| 可靠性/分页回归 | 实际丢请求/确认、Java 停止/恢复、原编号重试、内容冲突、历史 503 均通过；14 页与数据库逐项一致，锚点最大偏移 0.34375px | .tools/stage4b-stage3-regression.log、evidence/stage3-result.json，09:12:37 |
| 启动/停止/重启 | 首次启动健康 UP；停止后 8080/5173 释放；再次启动健康 UP，交付时保留服务运行 | evidence/lifecycle-result.json、.tools/stage4b-lifecycle.log，09:14:20 |

最终交付核对：北京时间 2026-11-10 09:20:09，经前端 `http://127.0.0.1:5173/api/health` 请求 Java，返回 UP 和“后端连接成功”。09:18 的只读数据库检查确认 V1～V4 均成功，保留 alice、bob、carol、dave 和原单聊/好友/消息，群验收的临时账号及群已清理；用户可从创建自己的演示群开始验收。

最终群浏览器检查时间为北京时间 2026-11-10 09:09:44（JSON checkedAt 为 `2026-11-10T01:09:44.542Z`）。群测试只准备/清理临时账号及其群、单聊和消息，不改变演示账号好友关系；原有数据摘要检查不包含会自然新增/过期的登录会话和短时票据。

首次群浏览器运行实际将业务库从 V3 升到 V4，原数据摘要检查通过；最终通过的重复运行已是 V4，验证的是再次初始化及完整流程。后面的双人/可靠性回归会追加自己的“验收…”消息，原记录没有删除或重写。

测试首次检查解散时在 click 事件后立即查权限，读到了事务提交前状态；已让测试等待成功返回群列表并核对 DISSOLVED，再检查撤权。没有把点击事件等同于服务端提交。

## 启动、停止与三人操作

PowerShell 进入项目：

```powershell
# 在项目根目录运行
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\start.ps1
```

前端 <http://127.0.0.1:5173>；Java 健康 <http://127.0.0.1:8080/api/health>。现有服务已运行时直接访问，重复启动报端口占用；要重新开始先 stop.ps1。

| 账号 | 昵称 | 密码 | 建议用途 |
| --- | --- | --- | --- |
| alice | 小艾 | ChatDemo!2026 | 群主，已有好友 bob |
| bob | 小博 | ChatDemo!2026 | 初始成员 |
| carol | 小可 | ChatDemo!2026 | 后邀请成员 |
| dave | 小戴 | ChatDemo!2026 | 非成员对照 |

测试不重置已有账号密码；上表是首次初始化的本地演示密码。

1. alice 使用普通 Edge 窗口，bob 使用 InPrivate，carol 使用另一个已安装浏览器或独立浏览器配置文件。两个普通标签页共享 Cookie；多个同配置的 InPrivate 窗口也不能当成多个隔离账号。第三身份不需要安装新浏览器或绑定微软账号，可使用独立本地配置文件。
2. alice 在好友页申请 carol，carol 接受。若已是好友跳过；alice/bob 原好友和原单聊保持。
3. alice 到“群聊”，填“Java 学习小组”，勾选 bob，创建。双方消息列表最多约 5 秒出现该群，也可刷新。
4. alice 先发送“邀请小可前”；再在群详情邀请 carol。carol 进群后看不到这条消息。
5. 三人各发送一句，观察实时收到和已保存；刷新检查各自历史。群主在详情可看成员和操作按钮，普通成员只能退出。
6. alice 移除 carol，carol 页面会清除活动会话；alice/bob 继续发送。重新邀请 carol 后，对方只看重新加入后的新消息。
7. carol 在群详情退出；alice 不能直接退出，可在群详情解散并确认。解散后所有人不能读/发/打开该群，数据库保留记录。
8. 切回单聊检查原历史/草稿/重试/分页。用停止、重启命令确认你自己能复现持久化。

```powershell
# 停止前后端，保留 MySQL 运行
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\stop.ps1
# 如需停止本项目数据库，再执行
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\stop-database.ps1
# 重新启动；Java 未改时可以跳过构建
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\start.ps1 -SkipBuild
```

不删除 `.tools/database.env` 和 MySQL 数据卷。前台双终端/日志方法继续见 README；自动验收只管理自己启动的进程，不应在其他人使用本项目时运行。

## 仍需你亲手验证

使用自己的三份隔离身份完成上面的建群、邀请、实时聊天、移除/重新加入、退出和解散；自己停止/重新启动；对照 group-flow.md 找出权限、事务、SQL 范围和出站检查。自动测试通过不能代表你已亲自操作或掌握。

## 重跑自动测试

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\stop.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\check.ps1
Set-Location .\frontend
npm.cmd run test:stage4b
npm.cmd run test:stage4a
npm.cmd run test:stage2
npm.cmd run test:stage3
Set-Location ..
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\start.ps1 -SkipBuild
```

check.ps1 使用真实独立测试库 chat_stage1_test，业务库仍为 chat_dev。群/好友浏览器测试只清理临时数据；旧 Stage2/3 测试会保留追加的“验收…”演示消息，不能把它们当成新用户消息或为清理它们删除原历史。

## 环境与工具

复用 JDK 21.0.13+9、Maven 3.9.16、Node 24.16.0、Boot 3.5.16、MyBatis 3.0.5、MySQL 8.4.13、Vue 3.5.44、TS 5.9.3、Vite 7.3.5、现有 STOMP/Playwright/Edge；没有新增依赖或安装工具。

Docker Client/Engine 29.4.2、Git 2.54.0.windows.1、WSL 3.0.3.0（内核 6.18.54.1-1）只读核验；没有升级、降级、重装或修改版本。启动现有 Docker Desktop 和项目 MySQL 与升级软件不同。

根据 Spring Framework 6.2.19 的 `ChannelInterceptor` 与 `ExecutorChannelInterceptor` 处理线程差异，采用 `beforeHandle` 补充队列延迟后的权限复查。参考 Spring 官方源码文档：<https://github.com/spring-projects/spring-framework/blob/v6.2.19/framework-docs/modules/ROOT/pages/web/websocket/stomp/interceptors.adoc>。

使用 Playwright（微软项目 <https://playwright.dev/>）和 Edge 完成真实四身份/故障测试，命令为 `npm.cmd run test:stage4b`。

## 已知边界与后续计划

- 会话与群资料每 5 秒轮询，消息实时；没有群事件通知协议。服务端撤权不等待前端轮询。
- 已合法收到的历史无法从用户截图/记忆/外部副本撤回。已发送到网络的数据无法远程收回；当前检查涵盖新请求与待处理出站消息。
- 失效成员身份的待确认原文只在当前标签页 sessionStorage 保存供复制，不自动带入新身份；关闭标签页或退出登录后不保证恢复。
- 成员行保留最近一次状态/加入范围，不是完整成员变更审计流水；没有转让、管理员、群申请、改群名或群公告。
- 只有 50 人学习版规则测试，未做负载/公网部署验收。历史、发送和成员管理锁同一会话行，安全边界清晰但会串行化同群操作。
- 仍为单 Java 进程 broker，普通重连只更新最近 50 条；完整断线补齐、多设备游标、设备 ACK、Outbox、Redis、RocketMQ 尚未实现。已保存不表示送达或已读。

下一阶段可围绕完整断线补齐确定验收范围，本轮未提前实现。
