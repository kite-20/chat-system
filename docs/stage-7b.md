# 第7B阶段：RocketMQ异步投递与消费重试

日期：2026-11-10，Asia/Shanghai。先读取根AGENTS.md、软件分析设计书、第0～7A记录及现有实现，保留全部业务数据。本轮只增加单Java进程的MQ投递，不加入Redis、Netty网关、用户收件箱、多节点、已读或文件。

## 范围与验收

正常广播唯一链路改为：消息和Outbox同事务 → Outbox同步发布MQ → 真实消费者查MySQL并复查权限 → 在线连接。保留发送者SAVED回执、原编号重试、逐会话补齐、IndexedDB及设备ACK。验收包括真实队列/帧证据、两处崩溃窗口、Broker停机、消费重试/死信/重放、延迟消费撤权，以及原功能回归。

没有新的产品规则需要决定。设计书包含未来用户收件箱和多节点，本轮按用户边界继续使用逐会话同步、进程内连接；不能把接入组件称为已完成整个分布式架构。

七种确认、数据关系、迁移、代码流程和官方来源见[MQ流程讲解](rocketmq-flow.md)。特别记住：页面“已保存”指MySQL，不是实时送达；Outbox PUBLISHED、消费成功和设备ACK也都不是已读。

## 组件与兼容性

| 项目 | 选择/用途 |
| --- | --- |
| 现有应用 | JDK21.0.13+9、Maven3.9.16、Spring Boot3.5.16、MySQL8.4.13、Vue3.5.44、Vite7.3.5，保持原版本 |
| MQ镜像 | Apache官方`apache/rocketmq:5.3.2`，锁定sha256:4a80ff5cd4b0a3d3ef6dc338ce2028a85bd995648cb3aa5c3e753746d2dbc587；不使用latest |
| Java客户端 | `org.apache.rocketmq:rocketmq-client:5.3.2`，Remoting；不使用gRPC客户端或Boot starter，组件通过现有Spring生命周期管理 |
| Nameserver | 名称/路由服务，127.0.0.1:9876，堆上限128MB，容器上限256MB |
| Broker | 消息、重试、死信及offset；127.0.0.1:10911和10909，堆上限256MB、direct128MB，容器上限768MB |
| 初始化容器 | 只给新增MQ卷根目录设置镜像用户3000的属主，64MB，完成退出 |
| 数据卷 | 独立Compose项目`chujian-chat-mq`的`chujian-chat-mq_broker-store`，保留commitlog、重试及消费位置；不触碰MySQL卷 |

官方MQ镜像自带Temurin JRE8u442，只在容器内运行；没有更换宿主机项目JDK21。官方Remoting SDK有Netty等传递网络依赖，本轮没有新增Netty网关、改写应用网络层或更换既有Spring WebSocket。

现有Docker29.4.2、WSL3.0.3.0、Git2.54.0.windows.1不更换。MQ两项常驻容器内存限额合计1GiB，另需现有Java、MySQL、浏览器及Docker自身空间；初次镜像下载和消息卷另占磁盘，commitlog按64MiB段增长，保留期168小时。不是资源压测结果。Broker地址面向本机Java，不能直接拿此配置给远程客户端用。

官方Docker部署说明提供5.3.2示例；固定版本源码核对Remoting的SEND_OK及消费协议。实际兼容性还通过现有JDK21/Boot3.5.16启动、真实Broker发布、消费、故障恢复、Java集成测试确认；没有以“Maven下载成功”代替验收。5.5.1镜像标签探测不存在，未部署该版本；最终固定5.3.2。

## 启动与停止

在PowerShell执行，所有后续命令都在此目录：

```powershell
# 在项目根目录运行
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\start.ps1
```

Docker Desktop需处于运行状态。启动顺序是项目MySQL → 项目Nameserver/Broker及默认topic → Java → Vite。脚本构建Java、复用本地依赖缓存，后台运行后返回。未改代码的后续启动可加`-SkipBuild`。默认关闭全部故障注入。

访问地址：

- 中文登录和聊天：`http://127.0.0.1:5173/`
- 原健康页：`http://127.0.0.1:5173/health`
- Java健康：`http://127.0.0.1:8080/api/health`

健康UP只证明应用及数据库检查成功，不单独证明MQ可用。MQ故障时应用仍应能保存消息，应另查下方发布/消费证据。后台日志在`.tools/run/backend.log`、`backend-error.log`、`frontend.log`。

只停止Java和前端（保留MySQL和MQ运行）：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\stop.ps1
```

再停止本项目MQ，保留全部卷：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\stop-rocketmq.ps1
```

按需要单独停止本项目MySQL：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\stop-database.ps1
```

重新运行start.ps1即按依赖顺序恢复；无需删除容器或卷。不要执行down -v、清库或重置其他项目。只有本项目服务占用的端口由这些脚本处理。

## 三窗口体验

本机演示账号alice、bob、carol、dave，密码均为`ChatDemo!2026`。原账号密码哈希、好友、单聊及群历史保留。

1. 建立三个真正隔离的浏览器个人资料：A1、A2登录alice，B登录bob。两个普通标签可能共用Cookie/设备，不算两个独立身份。
2. 三端打开alice/bob的原单聊。A1发一句，B回一句；三端每条各一个气泡，发送状态“已保存”，本地事务/设备ACK状态继续推进。A1和A2的进度分别保存。
3. 创建群时从自己的好友选择另一人，让三个设备进入同群，再双向发言。若使用原群，先在群详情确认alice/bob都有成员权限。
4. 切到好友、设备、群列表再回来，草稿、历史和待确认消息仍按原规则隔离；向上加载旧消息不受接入MQ影响。
5. 手工操作会真实追加消息/登录记录，不属于自动测试清理范围。页面本轮不新增“已送达/已读”标识。

查看本机MQ和事件：

```powershell
node .\scripts\outbox.mjs list --conversation 1
node .\scripts\mq.mjs progress
```

事件详情把123替换为list中实际事件号（不是消息号）：

```powershell
node .\scripts\outbox.mjs show --event 123
```

检查delivery_mode=ROCKETMQ、PUBLISHED、发布尝试SEND_OK、消费RETURN_SUCCESS，再结合consumerProgress的Broker/Consumer offset。进程退出留下的STARTED/PROCESSING/PUSHED_UNACKED不会被伪装为已确认。旧LEGACY_SOCKET/COMPLETED保持历史语义。

## 亲手复现MQ停机恢复

保持Java和三个页面在线，先只停止Broker（此命令只影响项目MQ）：

```powershell
docker compose -f .\deploy\rocketmq-compose.yaml stop -t 1 broker
```

1. B发一句“MQ暂时停机”。发送者仍可收到SAVED；A1/A2暂时没有实时帧。用outbox list/show确认MySQL消息和事件存在、未PUBLISHED，发布尝试可能为UNKNOWN。
2. 尽快恢复Broker：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\start-rocketmq.ps1
```

3. 在发布次数尚未用尽时自动恢复。若手工查看较慢，默认5次已到FAILED，恢复Broker后按实际事件号执行`node .\scripts\outbox.mjs replay --event 123`，再观察PUBLISHED、消费及真实WS帧。FAILED是发布上限，不是MySQL消息保存失败。
4. F12 → Network → WS → `/ws` → Messages观察同clientMessageId/messageId。自动验收额外阻断HTTP历史/补齐，并暂停真实消费者，证明没有用HTTP或旧直接推送冒充MQ。手工保持页面在线，不通过刷新来证明实时推送。

## 确认丢失、消费失败及恢复

完整可重复验收（约几分钟，先stop.ps1，MQ/MySQL保持启动）：

```powershell
npm.cmd run test:stage7b --prefix frontend
```

脚本自己启动并终止测试Java/Vite，使用A1/A2/B及非成员C、独立topic/组、随机临时账号。故障仅命中本次会话+请求；结束精确清理自己的SQL数据，不删除现有业务历史；测试topic和DLQ保留用于复核。结果及截图写入docs/evidence/stage7b-*。

手工故障使用两个前台终端，先stop.ps1，再分别运行：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\start-backend.ps1 -SkipBuild -EnableOutboxFaults
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\start-frontend.ps1
```

两条命令分别占一个终端，Ctrl+C各自停止。Java必须显式EnableOutboxFaults才读取`.tools/outbox-fault.json`；普通启动不读取故障。为自己的测试会话选择UUID：

```powershell
$testConversation = 1
$testRequest = [guid]::NewGuid().ToString()
node .\scripts\outbox.mjs fault --conversation $testConversation --request $testRequest --mode pause-after-publish
node .\scripts\send-demo-messages.mjs --user bob --conversation $testConversation --count 1 --request $testRequest --label '亲手发布确认窗口'
node .\scripts\outbox.mjs list --conversation $testConversation
```

观察SEND_OK但Outbox仍PROCESSING。在Java终端结束进程，清除该定向规则，然后重新启动Java：

```powershell
node .\scripts\outbox.mjs clear-fault --conversation $testConversation --request $testRequest
```

租约到期后同事件再次发布，发布审计可出现两个不同MQ编号；MySQL消息/事件仍各一条，页面按ID去重。实际进程中断的自动验收使用强制终止Java，并阻断HTTP补齐；手工Ctrl+C用于观察，不能代替自动测试中已执行的崩溃证据。

下表每次必须换新UUID，提前配置，再用相同UUID的助手发送：

| 注入方式 | 观察 | 恢复 |
| --- | --- | --- |
| fail | 发布前抛异常，PENDING退避，最终FAILED | clear-fault后outbox replay |
| pause-before-publish | PROCESSING但未发MQ；到期重新领取 | 清规则，必要时FAILED重放 |
| pause-after-publish | SEND_OK后不更新PUBLISHED；允许重复发布 | 实际终止/重启Java，清规则，等待租约 |
| pause-before-consume | Broker有消息、消费PAUSED、在线页面无消息 | 清规则继续；也可终止Java后恢复原消费 |
| pause-after-consume-push | 已有WS帧、PUSHED_UNACKED，回调尚未返回 | 终止/重启Java并清规则，观察重复消费及页面去重 |
| consume-fail | 审计记录为RETRY_REQUESTED，实际RECONSUME_LATER；初次加2次后DLQ | 清规则，确认DLQ后mq replay-consumption |
| Broker stop | 消息已保存、发布UNKNOWN，无PUBLISHED假成功 | start-rocketmq，超发布上限则outbox replay |

暂停消费会占一个消费线程；当前共四条。只对一条自己的消息注入，测试另一会话仍能投递；不要给四条同时暂停制造与学习目标无关的线程耗尽。普通运行全部默认关闭。

消费死信查看及重放（替换事件编号）：

```powershell
node .\scripts\mq.mjs inspect --event 123
node .\scripts\mq.mjs replay-consumption --event 123
```

操作只在真实`%DLQ%ChujianLocalPushV1`查到此稳定key时重放。测试隔离组需显式加`--group 实际测试组 --topic 实际测试topic`，名称见stage7b-result.json。它不会删除死信，不会改全组offset；多次手动重放会产生重复投递。查看失败原因用outbox show的消费尝试及服务日志。发布FAILED用outbox replay；已经PUBLISHED的消费死信不能用发布FAILED重放命令混处理。

## 实现、证据与保留问题

已实现文件：`backend/src/main/java/com/example/chat/mq/`、`outbox/`调整、Flyway V8、`deploy/rocketmq-*`、启停脚本、`scripts/mq.mjs`、`scripts/outbox.mjs`及`frontend/tests/stage7b.mjs`。前端继续使用原消息/缓存/ACK逻辑。

本轮最终测试及时间以以下实际产物为准，不能拿7A旧结果充当7B结果：

- `evidence/stage7b-result.json`：真实MQ主验收，含Broker查询、实际Java中断、消费重试时间、真实死信与重放、offset、原数据不变核对。
- `evidence/stage7b-first-migration-result.json`：首次V7→V8、四种旧状态兼容；重跑不覆盖这份首次证据。
- `evidence/stage7b-regressions.json`：本轮逐组回归执行状态；只有complete=true且各项passed才算全部完成。
- `evidence/stage7b-validation-summary.json`：最终Java/前端构建、生命周期及数据核对汇总。
- `evidence/stage7b-health-result.json`、`stage7b-data-result.json`：最终运行状态、版本及保留数据。
- `.tools/stage7b-verify-final.log`、`.tools/stage7b-frontend-final.log`、`.tools/stage7b-regression-*.log`：对应运行日志。

已验证的精确项目由最终汇总逐项列出；Java的发布协议替身测试只证明状态机，不冒充真实MQ，真实MQ证据来自浏览器脚本及Broker。设备ACK及缓存正确性来自本轮6A/6B/6C回归，不仅看发布日志。

## 本轮实际执行记录

Java最终Maven verify：74项，0失败/错误/跳过，15:29:22完成；前端vue-tsc/Vite构建成功。真实MQ主验收最终15:33:45完成，15:33:49清理结束；使用16条临时消息，结束清理，原业务摘要一致。首次V7→V8证据保留15:23:37的实际四状态迁移，没有被重跑覆盖。

消费失败实际三次：reconsume_times为0、1、2，UTC 07:32:54.152479、07:32:55.241615、07:32:56.342577；两次间隔约1.089秒和1.101秒，随后官方查询查到真实DLQ，手工重放取得SEND_OK且审计保存MQ编号。最终隔离topic的Broker offset及consumer offset均19，Diff=0。发布异常另测10次上限、FAILED及原事件重放；生产默认仍5次。

| 回归组 | 完成时间（北京时间） | 结果 |
| --- | --- | --- |
| 真实MQ及故障 | 15:33:49 | 通过 |
| 好友 | 15:34:27 | 通过 |
| 群聊与成员权限 | 15:36:07 | 通过 |
| 发送可靠性与历史分页 | 15:37:21 | 通过 |
| 单聊 | 15:37:55 | 通过 |
| 断线补齐 | 15:43:09 | 通过 |
| 设备与多端 | 15:44:46 | 通过 |
| IndexedDB缓存 | 15:47:10 | 通过 |
| 设备ACK | 15:49:16 | 通过 |

首次补齐回归在15:38:34失败，日志保留`.tools/stage7b-regression-5-first-failure.log`。旧测试在批量保存后立即恢复接收者，假定旧广播已经结束；真实MQ异步处理尚有积压。修订`frontend/tests/stage5.mjs`，只在刻意构造“126先到、1～125缺口”的场景准备阶段，先查真实发布与消费状态等待离线批次结束；新增mqDrainWaits证据，分别看到45、51条待处理，用约3.94/3.65秒排空。之后才重连并挂起HTTP补齐，仍严格断言126先到时cursor=0，最终全部ID/顺序与MySQL一致，不放宽缺口或数据正确性。15:43:09完整回归通过。最终矩阵保留失败历史，未把首次失败隐去。

桌面及390px截图已打开检查；页面异常0，无横向溢出。7A旧浏览器测试围绕直接投递COMPLETED，不能在7B把旧状态假装成当前通过；其原子性/租约由本轮Java测试回归，真实7B浏览器脚本覆盖相应发布及消费窗口。

## 最终数据及运行状态

15:51:05，已实际完整停止并重启项目Nameserver和Broker，重启后仍可按key查询原事件1851；MQ命名卷、SQL摘要以及MySQL容器ID/启动时间均未变。15:52:11完成应用正常构建启动→健康UP→停止→8080/5173释放→跳过构建重启→健康UP，最后保留Java和Vite运行。15:54:08再次核对Java直连、Vite代理健康及首页均HTTP200，默认消费组Broker/Consumer offset均1707、Diff=0。见MQ生命周期、应用生命周期、health三份证据。

- 仍只有原4个用户alice/bob/carol/dave；密码哈希为原BCrypt，未重设。
- 原单聊id1从1356条增加至1491条，新增135条为本轮Stage2/3保留的演示消息，原1356条及原群id14“11”的2条均保留；所有新增消息的id/seq/正文/时间列在`stage7b-data-result.json`。总消息1493条。
- 4条好友关系、1条申请保留；设备32、登录37、ACK代次36、同步批次106，包含本轮演示登录/缓存活动，未批量清理原记录。
- Outbox共270：原135条LEGACY_SOCKET/COMPLETED，新增保留135条ROCKETMQ/PUBLISHED；无遗留PENDING/PROCESSING/FAILED。发布审计135条、消费审计138条，重投可多于事件数，不是重复写消息。
- 最终主MQ测试的16条临时消息及自己的临时账号/会话/事件已精确清理。早一次完整MQ验收使用14条临时消息，也已清理。MQ测试topic/重试/死信保留于项目卷，可由官方mqadmin查询；SQL测试事件已清理，不能再拿旧事件编号调用需要真实SQL行的重放脚本。最终topic/组名见stage7b-result.json，首次完整运行的日志见`.tools/stage7b-browser.log`。
- 固定MQ镜像/SDK5.3.2；实际Jar里的SDK、Netty传递依赖版本记入`stage7b-components.json`。最终只读核对Docker29.4.2、WSL3.0.3.0、Git2.54.0.windows.1，均未改变；没有执行升级、降级或重装。

仍需用户亲手操作：自己的三个浏览器个人资料、多窗口消息/缓存体验、按说明独立停止和重新启动、对照文件复述流程。这些不能由自动化替代用户验收。

已知边界：单主、单Java、没有副本/跨机路由；同步刷盘不是物理掉电验证；Broker保留期不是永久历史；网络确认仍可能丢失或重复；发布上限及死信仍需本机人工恢复；无在线连接消费完成后继续依赖补齐。MQ客户端带来的Commons Logging提示不影响本轮实际收发，但未声称完成生产级日志依赖治理。磁盘容量、吞吐、长期稳定性和物理掉电未测试。
