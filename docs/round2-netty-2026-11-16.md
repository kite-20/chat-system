# 第二轮：Netty 实时连接入口

日期：2026-11-16，北京时间。本轮已完成：实际聊天连接接入 Netty，同时继续使用已有消息、权限和多端同步链路。自动验收结果见文末；压测等后续范围单独列出。

## 本轮实现

浏览器仍访问 `http://127.0.0.1:5173/`，Vue 的 `/ws` 代理转发到 `127.0.0.1:8081/ws`。8081 由新建的 Netty 服务监听；8080 继续承载 HTTP API，原 Tomcat `/ws` 不再注册。Netty 服务与 Spring Boot 在同一个 Java 进程内启动和停止，并没有增加第二个 Java 节点。

保留 STOMP 协议和 Spring 的消息处理层。`ChatSocketAuthorization` 继续消费一次性票据、检查登录和当前权限；`ChatSocketController` 继续调用原 `ChatService`。没有新增表或修改消息保存、Outbox、RocketMQ、Redis 键结构及客户端缓存/设备 ACK 协议。

直接声明 `netty-codec-http` 依赖，版本仍由 Boot 3.5.16 管理，实际为 4.1.135.Final，与 RocketMQ 原来的 Netty 一致。没有更新或重装 Docker、WSL、Git。

## 一条消息的代码流程

1. `frontend/src/api/chat.ts` 用原票据接口取得 ticket，向 `/ws` 发送 STOMP CONNECT。
2. `transport/NettyWebSocketServer.java` 完成 HTTP Upgrade，检查请求路径与 Origin，交给 Netty WebSocket 编解码器，聚合 WebSocket 分帧。
3. `transport/NettyStompConnection.java` 给每个连接建立独立的有界收件队列，用一条 Java 21 虚拟线程按序调用 Spring STOMP 处理器。虚拟线程可以理解为适合等待数据库的轻量线程，数据库操作不会占住 Netty 的网络收发线程。
4. `chat/ChatWebSocketConfig.java` 把 Spring STOMP 处理器接到新入口。`ChatSocketAuthorization` 校验 CONNECT 后，仍向原 `ConnectionRegistry` 登记用户、设备、连接和进程身份。
5. SEND 进入原 `ChatSocketController` → `ChatService`：同一 MySQL 事务保存消息和 Outbox；后台投递到 RocketMQ，消费者按现有权限逻辑在线推送。
6. `transport/NettyWebSocketSession.java` 把 Spring 的出站 STOMP 文本转换为 Netty WebSocket 帧。浏览器仍按消息 ID 去重，在本地提交后走原设备 ACK。

上述 Java 路径均相对于 `backend/src/main/java/com/example/chat/`。本轮新增的是网络入口及适配层，消息可靠性依然依靠原数据库、Outbox、MQ、补齐和设备确认机制；网络写入完成不代表设备已收到。

## 连接限制

| 项目 | 默认限制 |
| --- | --- |
| 绑定地址 | `127.0.0.1:8081`，仅本机 |
| 升级路径 | 严格 `/ws`，不在 URL 中传票据 |
| 浏览器 Origin | `127.0.0.1:5173`、`localhost:5173`、`127.0.0.1:4173` |
| HTTP 握手空闲及 CONNECT 等待 | 默认 10 秒空闲限制；升级后 10 秒未完成 CONNECT 鉴权会关闭 |
| 单 WebSocket 帧/聚合消息 | 64 KiB |
| 每连接入站待处理队列 | 最多 256 帧、256 KiB |
| 每连接未完成 STOMP 出站写入 | 最多 256 帧、256 KiB；检查 Netty 可写状态 |
| 超限处理 | 关闭该连接，前端重连后通过原同步接口补齐 |
| 关闭回应无法发出 | 无论哪一方发起关闭，最长等待约 1 秒后强制释放通道 |

没有 Origin 的原生客户端仍需有效 ticket；浏览器发送不在白名单内的 Origin 会被拒绝。二进制消息不接受。可通过 `app.netty.*` 或对应 Spring 环境变量修改限制；测试库的普通集成测试关闭监听，Netty 专用测试使用随机端口。

队列计数和可写状态是当前适配层的保护，不等同于整个 Spring/MQ 链路已完成容量治理。Netty 控制帧、Spring 调度队列及整体连接容量仍需下一轮整体测试；单连接队列测试不能替代真实慢客户端压力测试。

## 启动与亲手验收

在项目目录打开 PowerShell。已有旧 Java/前端运行时先停，再构建启动：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\stop.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\start.ps1
```

启动脚本检查 8080、8081、5173 均空闲，并确认 8081 的监听者确实是本项目 Java。停止脚本仍只停止记录中属于本项目的 Java/前端。MySQL、MQ、Redis 数据服务保持原脚本和数据卷。

1. 打开首页，普通窗口登录 `alice`，隐私窗口登录 `bob`，密码均为 `ChatDemo!2026`。
2. 等双方“实时在线”，分别发一句。预期双方无需刷新即可看到同一条消息，发送者收到“已保存”。
3. F12 → Network → WS 查看 `/ws`：浏览器地址仍是 5173，后台日志应出现 `Netty STOMP WebSocket listening on 127.0.0.1:8081/ws`；也可用 PowerShell 查看 8081 与 8080 属于同一个 Java 进程。
4. 关闭一个窗口，再从另一端发消息；重新打开原窗口，应走原补齐流程。多设备验证需使用隔离的浏览器身份。
5. 退出一个设备的登录，旧连接应关闭；另一台设备仍可收发。停止 Java 后 8080/8081 都应释放，重新启动后消息保留。

## 复验命令

Java 测试使用独立测试库，浏览器验收使用演示库，会保留正常回归追加的演示消息。先停止项目 Java/前端，保持 Docker 及项目数据服务运行。

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\check.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\verify-restoration.ps1 -EvidenceRoot 'docs\evidence\round2-netty-2026-11-16'
$env:CHAT_EVIDENCE_DIR = Join-Path (Get-Location) 'docs\evidence\round2-netty-2026-11-16\lifecycle'
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\verify-lifecycle.ps1 -LeaveRunning
Remove-Item Env:CHAT_EVIDENCE_DIR
```

本轮的 `data-before.json` 保存回归前已有账号和消息的逐行 SHA256，`data-result.json` 验证这些行保留且字段未改。`verify-round2-data.mjs capture` 拒绝覆盖已有基线；使用 `verify` 只读核验，不清理数据。

## 技术核对

实现前阅读了 Netty 4.1.135.Final 的 `WebSocketServerProtocolHandler`、`WebSocketFrameAggregator`，以及 Spring Framework 6.2.19 的 `WebSocketMessageBrokerConfigurationSupport`、`WebMvcStompEndpointRegistry`、`SubProtocolWebSocketHandler` 官方源码，确认握手完成事件、帧聚合、STOMP 注册和连接生命周期接口。

本轮使用 Maven/JDK 和 Playwright/Edge 完成验证。实现参考官方源码，实际兼容性以本轮运行结果为准。

## 后续边界

仍是本机单 Java 进程。尚未完成跨节点转发、真实慢客户端压力与整体容量验证、Docker 应用一体化部署，以及 Gatling 的 500 连接、100 条/秒、30 分钟和 P99 指标。简历里的 P99 180ms、两类故障各 20 轮仍不能作为本项目已验证结果。

下一轮适合完成真实慢客户端隔离验收、端到端 ACK 延迟采集和可重复的压测准备，再运行固定环境的负载与故障矩阵。是否能达到目标指标，必须以实测决定。

## 实际验收结果

本轮 Java 验证累计 88 项、13 个测试类，失败、错误、跳过均为 0。其中最终生产代码完成 87 项整套测试，之后仅新增受控 Redis 补集测试，单独执行的 1 项也通过。没有把两次完整运行累加成更多测试。报告与原始 XML 在 `evidence/round2-netty-2026-11-16/java-result.json` 和 `java-reports/`；最终整套日志为 `.tools/run/round2-java-final.log`，补集日志为 `.tools/run/round2-registry-fallback.log`。

新增测试涵盖真实 Netty 协议协商、一次性票据/重放、来源和路径校验、中文分帧、重复请求单行入库及单个 Outbox、二进制/超大帧拒绝、CONNECT 超时、设备撤销与另一设备保持可用；受控队列测试涵盖出站堵塞、入站溢出、对端关闭的释放期限及清理。补集测试连接真实 Redis，删除登记后保持无周期重建，直接核验本地连接仍在候选中且无重复。

前端 TypeScript 检查及 Vite 构建通过，日志 `.tools/run/round2-frontend-final.log`。浏览器 10 类回归均通过；结果分布如下，目录均相对于 `docs/evidence/round2-netty-2026-11-16/`：

| 验收组 | 通过结果 |
| --- | --- |
| 单聊、票据、权限、重试与重启 | `20261116-140412/stage2-result.json` |
| 发送可靠性、分页与历史 | `20261116-132614/stage3-result.json` |
| 好友 | `20261116-132614/stage4a-result.json` |
| 群聊、移除、退群、重入、解散 | `20261116-132614/stage4b-result.json` |
| 断线、心跳与补齐 | `20261116-132614/stage5-result.json` |
| 多设备独立进度与撤销 | `20261116-132614/stage6a-result.json` |
| 持久缓存、浏览器关闭重开与本地事务 | `20261116-132614/stage6b-result.json` |
| 设备 ACK、请求/响应丢失与缓存代次 | `20261116-132614/stage6c-result.json` |
| 真实 MQ 故障、重复投递、重试、死信与重放 | `20261116-132614/stage7b-result.json` |
| Redis 删除、停止、读超时、重建与撤权 | `20261116-141148/stage7c-result.json` |
| 启动、停止、三个端口释放、再次启动 | `lifecycle/lifecycle-result.json` |

完整回归先在初版 Netty 构建执行；检查关闭路径后补充了“对端关闭回应堵塞时也强制释放、唤醒收件队列”。最终构建重新执行整套 Java 测试，并补跑单聊和 Redis 连接回归，覆盖正常关闭、强制结束浏览器、Java 重启、设备撤销及其他设备不受影响。初版与最终构建分别保存于 `build-snapshot.json`、`build-final-snapshot.json`；当前运行 JAR 的 SHA256 与最终浏览器验收使用的 JAR 一致。

心跳失联重连当次观察约 29.7 秒；Redis 暂停造成了真实网络读超时，消息仍经真实 WebSocket 到达。它们是故障测试记录，不能作为吞吐或 P99 指标。桌面和 390px 截图已保存并检查，页面未捕获异常为 0。

启停验收于 14:20:46 完成，`Passed`、`PortsReleased`、`LeftRunning` 均为 true。当前首页仍为 `http://127.0.0.1:5173/`，HTTP 8080 与 Netty 8081 由同一个受管理 Java 进程监听。最终检查 Redis `HEALTHY`、MQ 消费差值 0、Outbox 待处理/失败 0。

数据核对见 `data-before.json`、`data-result.json`：原 4 个账号及其密码摘要、原 135 条消息的所有字段保留，迁移仍为 V1～V8。回归追加并保留 139 条演示消息，当前 274 条；临时测试账号和归属本次测试的临时 SQL 数据均已清理。没有删除数据卷或旧历史来让测试通过。第一轮、原电脑阶段证据和本轮失败记录保留。

自动验收汇总为 [第二轮机器可读报告](evidence/round2-netty-2026-11-16/validation-summary.json)。用户仍需亲手完成前面的双窗口步骤，自动化不代表已经完成个人操作或理解。

## 中断与修正记录

1. 第一次打包未先停止旧 Java，Windows 锁定运行中的 JAR，重新打包失败；停止本项目 Java/前端后构建通过。原日志 `.tools/run/round2-build-first.log` 保留。
2. 首次专用测试把超大消息关闭码固定为 1009，Netty 解码层实际返回 1002。按入口约定检查超大输入必须关闭且其他连接保持可用，断言允许解码/聚合层的 1002、1009；实现对聚合层超限映射为 1009。最终专用及整套测试通过，原日志 `.tools/run/round2-netty-tests-first.log` 保留。
3. 第一组完整回归的 Redis 测试在后半段中断：测试页临时 `window.raw` 对象消失，后台出现数据库读超时。系统事件确认 13:51:45 因空闲进入新型待机，13:51:51 又有待机切换，14:00:45 经电源按钮唤醒。具体页面刷新原因未被首次脚本直接记录；待机与网络中断的时间吻合。失败目录 `20261116-132614` 保存服务日志、截图与 `power-events.json`。后续暂时申请保持系统唤醒，并给发送测试页增加导航记录；不修改电源计划，测试结束已解除申请。
4. 最终构建首次 Redis 重跑在缺失登记场景中，四端消息已收到，后台却先修好了登记，导致“本地补集计数必须增长”的时序假设失败。`20261116-140412` 保留该失败。现在浏览器严格断言条件删除成功、四端真实帧及自动重建；`ConnectionRegistryFallbackTest` 在没有周期重建的受控时序独立验证补集。消息与权限断言保留，最终 Redis 整组通过。保持唤醒解除记录为 `wake-request-released.json`。
