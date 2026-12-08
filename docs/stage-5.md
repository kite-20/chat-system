# 第 5 阶段：断线重连与消息补齐

日期：2026-11-10，Asia/Shanghai。开始前读取根目录 AGENTS.md、软件分析设计书、第 0～4B 阶段记录和已有代码。复用登录、好友、单聊/群聊、成员范围、幂等发送和历史分页。

## 范围、验收标准与接口

本轮面向单个浏览器身份：连接状态、自动/手动重连、每会话分批补齐、连续游标、实时交错合并、待确认结果恢复及撤权。验收要求单聊和非当前群聊离线各超过 100 条，实际断线后恢复，与数据库逐条比较，并覆盖请求失败、Java 重启、切换会话和成员变化。

没有新增数据库表或迁移，V1～V4 原样保留；没有重置业务数据库。按设计书的分期建议，本轮使用会话 seq 和本地内存缓存；用户事件收件箱、设备持久游标和 ACK 留到多端阶段，不把当前实现称为完整多端同步。

新增 GET `/api/conversations/{id}/sync?afterSeq=...&membershipVersion=...&throughSeq=...&limit=50`。throughSeq 首次省略，后续固定本轮上界；返回 nextAfterSeq、hasMore、throughSeq、membershipVersion、joinedSeq 和消息。原历史响应增加 snapshotSeq、membershipVersion、joinedSeq。

没有需要新增选择的产品规则：沿用每群 50 人、仅本次加入后可见、群主权限和解散保留记录。

## 已实现

- `ChatService.sync()`：锁同一会话行，每页检查当前权限和成员版本，捕获/限制固定上界；非法游标 400、非成员 404、旧版本 409。
- `ChatMapper.findAfter()`：会话索引、seq 正序、加入范围和 ACTIVE 状态，页大小 1～100；页面每页 50。
- `history()` 返回与该页同事务的快照上界，用于最新一页基线。
- `frontend/src/api/conversationSync.ts`：逐会话内存缓存；按 messageId 去重、BigInt(seq) 排序；只跨过实际存在的连续序号；消息与游标同生共灭，刷新重新取最新 50 条。
- `ChatView.vue`：所有可访问会话都建立基线并在重连时补齐；包括非当前会话；自动用补齐消息匹配本人的待确认编号；连接/补齐分开显示，失败保留数据并提供按钮。
- 生命周期：断线取消本轮请求，恢复重新捕获上界；成员变化销毁旧缓存；旧响应检查缓存身份；退出登录/组件卸载后忽略异步结果。
- 历史分页独立；向上翻页保留锚点；读旧消息时新消息不会强制拉到底。
- 原 STOMP ready 握手、2 秒重连间隔、一次性票据继续复用；增加 10 秒双向心跳及 online/offline 事件处理。
- `scripts/send-demo-messages.mjs`：使用现有 Edge、真实登录和 WebSocket，帮助手动追加一批演示消息；不传会话编号只列出可访问会话，不发送。

## 已实际验证

| 检查 | 结果 | 证据 |
| --- | --- | --- |
| Java + 构建 | 46 项 Java 测试，0 失败/错误/跳过；新增 SyncIntegrationTest 7 项；Maven verify、vue-tsc、Vite build 成功，最后前端关闭连接调整后再次构建通过 | .tools/stage5-build.log；.tools/stage5-frontend-final.log；backend/target/surefire-reports |
| 固定上界 | 125 条分页期间再写 5 条，原轮只到 125，下轮取得 126～130；全部顺序/ID 唯一 | SyncIntegrationTest |
| 基线/历史 | 最新 50 条和 snapshotSeq 同事务；历史游标向前查、同步向后查，彼此不覆盖 | SyncIntegrationTest；stage5 浏览器测试 |
| 权限 | 非成员/退出/移除/解散拒绝；旧版本 409；伪造零游标不能取得旧加入范围；排队补齐在移除提交后拒绝 | SyncIntegrationTest；stage5 浏览器测试 |
| 真实浏览器主流程 | 实际断开 WebSocket，单聊和非当前群聊各 125 条；实时 126 先到但连续游标仍为 0；补齐后 ID 全量等于数据库；最后前端调整后完整重跑通过 | .tools/stage5-browser-final.log；evidence/stage5-result.json，09:53:41 |
| 故障和恢复 | 实际丢确认、补齐 HTTP 503、重试、会话切换、Java 重启、撤权中旧响应、重新加入和退出登录均通过；阅读锚点偏移 0px | evidence/stage5-result.json |
| 静默失联 | 吞掉真实服务端帧/心跳、不主动发送 CLOSE，约 30703ms 后观察到新连接；放行后在线及补齐恢复 | evidence/stage5-result.json 的 heartbeatDetectMs |
| 手动助手与页面 | 助手以临时账号真实发送 3 条，每条收到保存确认；接收页面可见；Edge156.0.4314.58、390px 无横向溢出，页面异常 0；截图已查看 | stage5-result.json；stage5-syncing.png、stage5-failed.png、stage5-mobile.png |
| 好友回归 | 申请/拒绝再申请/接受、唯一单聊、迟到列表/补齐响应、草稿隔离、Java 重启通过 | .tools/stage5-stage4a-regression.log；evidence/stage4a-result.json，09:45:57 |
| 群聊回归 | 创建与消息故障、三人实时、成员范围、退出/移除/重新加入/解散、旧连接与分页通过 | .tools/stage5-stage4b-regression.log；evidence/stage4b-result.json，09:47:40 |
| 可靠性/历史回归 | 丢确认/请求、原编号重试、内容冲突、Java 故障恢复、历史 503、17 页 ID 全量一致；最大锚点偏移 0.34375px | .tools/stage5-stage3-regression.log；evidence/stage3-result.json，09:48:46 |
| 双人聊天回归 | 实时、刷新/Java 重启、登录/票据/订阅权限、退出后的旧连接、唯一发送通过 | .tools/stage5-stage2-regression.log；evidence/stage2-result.json，09:51:21 |
| 启动/停止/重启 | 首次启动 UP；停止后 8080/5173 释放；再次启动 UP；交付时保留运行 | .tools/stage5-lifecycle.log；evidence/lifecycle-result.json，09:54:51 |

最终第 5 阶段浏览器测试完成时间：北京时间 2026-11-10 09:53:41（JSON 为 `2026-11-10T01:53:41.918Z`）。共观察到 34 次补齐请求。10 秒心跳设置不代表故障恰好 10 秒被发现，实测检测与重连约 30.7 秒。

最终交付只读核对：09:56:28 经前端代理的 `/api/health` 返回 UP 和“后端连接成功”；业务库保留原四个演示账号、单聊 1、原群 14（群名“11”）、原好友/申请及历史。单聊当前 last_seq=816，群 last_seq=2；新增的是 Stage2/3 回归的演示消息，原群记录未改。临时验收账号/会话均已清理，Flyway 仍只有 V1～V4 且成功。手动助手不指定会话的列举模式也实际验证，只列出会话 1、14，没有发送消息。

测试只创建并清理自身临时账号、好友、单聊和群、消息；开始/初始化/清理后对全部原账号、会话、成员、消息、好友和申请比对摘要。原 Stage2/3 回归会追加自己的“验收…”演示消息，不删除原消息。

Stage4A 原回归测试等待切回会话时重新请求 `/messages`，在新缓存方案下应等待 `/sync`。首次运行停在旧等待点，已停止确认属于该次测试的进程树，核对账号编号/名称后仅清理该次 3 个临时账号和会话，修正接口与等待超时，再重跑。Stage3/4B 的人工原编号重试场景同时阻断补齐，以单独验证人工入口；补齐自动恢复由 Stage5 覆盖。

## 启动、停止、账号

```powershell
# 在项目根目录运行
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\start.ps1
```

页面 <http://127.0.0.1:5173>，健康 <http://127.0.0.1:8080/api/health>。已有服务先 stop，不要重复占用端口。

alice（小艾）、bob（小博）、carol（小可）、dave（小戴），首次初始化演示密码均为 `ChatDemo!2026`；不会重置已有密码。alice/bob 原好友和单聊保留；建群及添加 carol 继续按 README 的第 4B 阶段步骤。

```powershell
# 停止 Java 和前端，保留数据库
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\stop.ps1
# 重启，Java 没改时跳过构建
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\start.ps1 -SkipBuild
# 另外停止本项目数据库（不删除数据）
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\stop-database.ps1
```

## 手动复现超过一页的补齐

1. 普通窗口登录 alice，InPrivate 登录 bob；群聊第三身份用独立浏览器配置文件/另一个已安装浏览器。普通标签共享 Cookie，多个 InPrivate 窗口也可能共享身份。
2. alice 打开原单聊，等实时在线、消息已补齐。此时消息和游标在内存；接下来保持该页面，不刷新。
3. 在 alice 窗口按 F12，打开 Network（网络），把限速下拉框的 No throttling（无限制）切为 Offline（离线）。页面显示中断/重新连接入口。仅让这个页面离线，bob 窗口和本机服务继续运行。
4. PowerShell 在 chat-system 目录列出 bob 可访问会话：

```powershell
node .\scripts\send-demo-messages.mjs --user bob
```

5. 找到与 alice 的单聊编号，代入下面的 `1`。该命令会真实追加 125 条演示消息并保留在所选会话，不是只读检查。

```powershell
node .\scripts\send-demo-messages.mjs --user bob --conversation 1 --count 125 --label '亲手断线补齐'
```

6. alice 的 Network 恢复 No throttling，页面应自动连接 → 补齐 → 完成；没有自动触发时点“重新连接”。可在 Network 过滤 sync 观察多页 afterSeq/throughSeq。局域网本机响应很快，中间状态可能短暂。
7. 查看“亲手断线补齐 第1条”至“第125条”，应各一条。切换群聊，用该群编号再试；让 alice 留在单聊期间为群发送，恢复后切群检查。
8. 保存新草稿并读旧消息，再重复一次，检查没有串会话或强制滚到底。刷新后只取最近 50 条建立新基线，继续用“加载更早消息”查看旧内容。

助手每次是一次新的发送操作，重复运行会增加另一批消息；不自动删除手动验收记录。如果已改 bob 密码，可在当前 PowerShell 设置 `$env:CHAT_DEMO_PASSWORD` 再运行，完成后 `Remove-Item Env:CHAT_DEMO_PASSWORD`；不要把密码贴到聊天里。

自动故障测试使用 Playwright 的真实 WebSocketRoute 断开/吞帧和 HTTP 响应控制，避免手动浏览器离线选项的差异；不把自动测试等同于用户已亲手操作。

## 重跑自动验收

先停止开发服务；以下命令由测试启动和关闭自己使用的 Java/Vite，不适合在别人使用本机项目时运行。

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\stop.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\check.ps1
Set-Location .\frontend
npm.cmd run test:stage5
npm.cmd run test:stage4a
npm.cmd run test:stage4b
npm.cmd run test:stage2
npm.cmd run test:stage3
Set-Location ..
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\start.ps1 -SkipBuild
```

## 工具与兼容性

沿用 JDK21、Maven3.9.16、Boot3.5.16、Spring6.2.19、MyBatis3.0.5、MySQL8.4.13、Vue3.5.44、TS5.9.3、Vite7.3.5、STOMP.js7.5.0、Playwright 和本机 Edge，没有新增依赖或安装插件。

客户端重连、`deactivate` 和强制关闭参考 STOMP.js 文档，客户端心跳及 `TaskScheduler` 参考 Spring 6.2.19 文档。上述客户端资料不作为 simple broker 服务端行为的验证依据，配置是否有效以实际集成测试和浏览器握手/故障测试为依据。来源：<https://stomp-js.github.io/guide/stompjs/using-stompjs-v5.html>、<https://github.com/spring-projects/spring-framework/blob/v6.2.19/framework-docs/modules/ROOT/pages/web/websocket/stomp/client.adoc>。

浏览器测试使用 Playwright/Edge，Docker、WSL、Git 版本保持不变。

最后只读版本核对仍为 Docker Client/Engine29.4.2、Git2.54.0.windows.1、WSL3.0.3.0（内核6.18.54.1-1）、Node24.16.0、Temurin21.0.13+9。

## 已知边界与仍需用户验证

- 首次/刷新只加载最新 50 条，历史通过分页查看；缓存和补齐游标仅本次页面内存，不是永久离线发件箱。已保存但落在首屏之前的待确认消息，可加载历史或原编号重试确认。
- 连接中断及重连不等于网络的即时准确探测；心跳受浏览器后台节流/调度影响。会话和群资料每 5 秒刷新，服务端撤权不依赖前端轮询。
- 缓存在本次页面会话内随消息增长，未做大规模/慢客户端负载验收。不同会话并发补齐，同会话逐页，未实现用户级事件流或设备游标。
- 没有完整多端、设备 ACK、已读、Outbox、Redis、RocketMQ。消息已保存不等于对方已读；合法取得的副本无法撤回。
- 仍需你亲手用自己的窗口完成离线/恢复、125 条补齐、会话切换和启停，再对照 `sync-flow.md` 跟踪一次代码。
