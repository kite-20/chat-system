# 第7A阶段：事务Outbox与可靠推送

日期：2026-11-10，Asia/Shanghai。开始前读取根AGENTS.md、outputs软件分析设计书、第0～6C阶段记录及现有代码。沿用登录、设备、好友、群成员权限、消息唯一请求编号、历史分页、补齐、IndexedDB缓存和设备ACK。

## 范围与验收标准

本轮增加“消息事务提交以后，持久投递任务仍能恢复”。消息与Outbox同事务；后台短事务领取、提交后推送、租约恢复、有界退避、失败查看及重放；实际故障下允许重复推送但不重复消息/气泡。延迟事件继续检查设备与本次成员权限。原直接广播替换为Outbox，SAVED保存回执保留。

不加入Redis、RocketMQ、用户收件箱事件流、已读、多节点或注册。无新增需要用户决定的产品规则。既有设计中的收件箱/MQ属于后续阶段，本轮按用户明确边界拆开实施；消息序号和逐设备ACK协议不变。

数据新增只有Flyway V7的`outbox_events`。message_id唯一外键引用messages；状态、次数、可执行时间、租约令牌、错误、重放次数与完成时间见[outbox-flow.md](outbox-flow.md)。V1～V6未改；旧消息不回填事件，旧有效Cookie、缓存和ACK代次无需迁移/清空。

## 已实现

- `backend/src/main/java/com/example/chat/outbox/`：Mapper、Queue、Worker、Publisher、Config、默认关闭的精确范围故障注入。
- `ChatService.java`：新消息与事件同事务写入；原编号重试返回原消息，换内容仍拒绝；失败事件不因用户重试而重置。
- `ChatSocketController.java`：移除消息直接广播，只在事务成功后返回SAVED；后台向发送者其他设备和其他成员投递消息。
- `ChatSocketAuthorization.java`：投递前从有效连接和数据库筛选授权用户名；保留原出站处理前复查，旧连接不能绕过设备/成员撤销。
- 默认200ms轮询，一轮最多20条；租约15秒，最多5次尝试，异常后1/2/4/8秒退避，算法间隔上限30秒。领取与队列调用分开，不持行锁做网络操作。
- 领取使用READ_COMMITTED与SKIP LOCKED；完成/失败更新要求当前令牌和未到期租约。旧任务不能覆盖新领取结果；网络副作用仍可能重复。
- `scripts/outbox.mjs`：本机查看/指定FAILED事件重放；定向故障规则管理。无新增HTTP管理接口，不把事件编号当授权。
- `scripts/start-backend.ps1 -EnableOutboxFaults`：显式启用本机注入，采用项目根绝对规则路径。普通start.ps1和start-backend.ps1默认不注入。
- `scripts/send-demo-messages.mjs --request UUID --count 1`：可保留原请求编号进行手工故障/幂等演示；重试时label也必须相同。
- 好友回归发现并修复原异步导航问题：后台初始化/成员版本更新不再把已选择的好友、群聊或设备面板拉回消息。stage4a增加真实延迟响应验收。
- MySQL死锁记录定位ACK初始化的“会话锁→用户外键锁”与打开已有单聊的“用户锁→会话锁”成环；已有单聊摘要改为普通读取last_seq，保留新建唯一关系和业务写锁。新增持有会话写锁期间打开单聊、再完成ACK初始化的并发测试，旧浏览器脚本同时补HTTP200断言。
- 原编号建群重试同样会与ACK初始化形成“用户锁→会话锁”的锁环；创建者用户行已经串行化相同请求，因此请求查询改为普通读取，保留新建群的事务和唯一约束。新增持有会话锁时重复建群仍返回原群的并发回归。
- 重复Outbox帧不再触发无意义的重绘和滚动；未加载的旧范围消息不会因迟到推送插入孤立片段，仍可主动加载历史。首次基线建立也会过滤这种旧片段。历史分页在锚点校正完成前保持加载状态，避免实时回调抢走阅读位置。

## 已实际验证

Java最终72项测试及Maven verify通过，0失败/错误/跳过，2026-11-10北京时间13:48:16；其中新增OutboxIntegrationTest 9项、好友/ACK与建群重试/ACK锁顺序回归各1项，使用真实独立MySQL测试库。证据`.tools/stage7a-verify-final.log`及`backend/target/surefire-reports`；前端vue-tsc/Vite构建成功`.tools/stage7a-frontend-final.log`。最初打包被此前仍运行的Java锁住JAR，停止项目自身服务后重新打包成功，没有修改工具版本。

主浏览器验收`frontend/tests/stage7a.mjs`使用真实Java/MySQL、本机Edge、A1/A2同账号、B另一账号及非成员C。第一次完整成功为13:24:21，首次V6→V7前后原数据摘要一致，保存在`evidence/stage7a-first-migration-result.json`；最终加入延迟旧事件、主动退出登录/退群与锁顺序修复后的完整验收于13:54:07通过，13:54:12完成清理，见`evidence/stage7a-result.json`、`.tools/stage7a-stage7a-regression.log`。最终还实际执行了原编号助手两次，并证明群故障注入期间另一单聊仍正常推送。

| 检查 | 实际证据 |
| --- | --- |
| 正常事务与真正回滚 | 事务内看到消息/事件各1，主动抛异常后各0且seq回滚；测试库临时CHECK约束真实拒绝事件INSERT，已经插入的消息和seq仍回滚；约束结束删除 |
| 请求去重/冲突 | Java6并发同请求与浏览器5次原编号重复，各只1消息/1事件；换正文拒绝且原数据不变 |
| 并发领取/租约 | 8个实际并发领取只有1个获得任务；实际等待租约到期重新领取；旧完成/失败更新均返回false；到期但未重领也不能更新 |
| 异常与退避 | 真实投递路径抛定向异常，数据库保存重试时间；Java精确核对40ms及封顶80ms测试参数；浏览器500/800ms参数到3次上限FAILED，保留原因 |
| 失败查看/重放 | 浏览器验收实际执行outbox.mjs show/replay；原事件重新处理成功，replay_count=1，消息不重复 |
| 提交后推送前退出 | 单聊、群聊分别实际终止Java，重启后由过期租约恢复；浏览器HTTP历史和补齐被阻断，页面未刷新，三端仍收到后台WebSocket帧 |
| 推送后完成前退出 | 实际终止Java后恢复，同一ID向A1/A2/B各到至少2帧，每端/SQL各仅1条；未用补齐冒充 |
| 权限 | 延迟事件期间主动退出登录、撤销设备、退群、移除后重入、解散；旧连接不能收到对应事件，历史/补齐继续401/404，本次加入范围过滤旧事件 |
| 无在线成员 | 真正关闭所有成员连接，COMPLETED且dispatched_users=0；A2后来上线通过HTTP补齐，本地提交后ACK |
| 迟到旧事件与历史范围 | 先使seq5事件FAILED，再发送65条，重建最新50条基线20；重放真实旧帧不插入孤立消息、不跳动，缓存及ACK正常；主动加载历史后70条ID与SQL一致、旧消息仅一条 |
| 原数据与页面 | 各次主测试结束只清理自身临时账号/会话/事件，原账号/好友/历史/设备/登录/ACK摘要一致；主测试最终80条临时消息已清理，无新增原演示消息；页面异常0，390px无横向溢出；最新桌面及手机视口截图已人工查看 |

回归的最新实际执行结果与时间见`evidence/stage7a-regressions.json`；总体验收、启停和当前服务状态见`evidence/stage7a-validation-summary.json`。证据文件存在前不把相应检查称为通过。最终数据变更和已知问题见本文末尾。

最终9组浏览器验收/回归全部通过，以下为2026-11-10北京时间；各脚本使用真实Java/MySQL，串行占用8080/5173，结束清理各自临时数据：

| 阶段 | 完成时间 | 本轮实际结果 |
| --- | --- | --- |
| 4B 群聊与权限 | 13:51:07 | 原编号建群、邀请/移除/重入/退出/解散、三人实时、历史逐项比对；两次锚点偏移0.15625/0.234375px |
| 7A Outbox | 13:54:12 | 上表故障、重启、重放、权限和旧事件全部通过；80条临时消息清理 |
| 4A 好友 | 13:54:51 | 申请、拒绝后重申、事务接受、唯一单聊、越权及延迟初始化导航 |
| 3 发送可靠性 | 13:55:57 | 丢请求/丢确认、原编号去重冲突；125条分页样本；最终28页全部ID与SQL一致 |
| 2 单聊 | 13:56:24 | 双向实时、身份防伪、第三人越权、重启、旧登录连接拒绝 |
| 5 补齐 | 13:58:13 | 单聊/非当前群各125条、缺口不跨越、503重试、Java重启、心跳吞包后约30.8秒检测恢复 |
| 6A 设备 | 13:59:40 | A1/A2/B三端、A2独立补齐125条、撤销后旧Cookie/票据/保留OPEN连接拒绝，A1/B不受影响 |
| 6B 缓存 | 14:01:52 | 同一配置文件关闭重开、事务中止、缓存失败降级、多标签并发、迟到响应与群/设备撤销；397条临时消息清理 |
| 6C ACK | 14:03:47 | 本地提交后ACK、请求及响应真实丢失后的自动原批次重试、跨设备/代次/范围伪造拒绝、Java重启、清缓存新代次；398条临时消息清理 |

14:04:52，`verify-lifecycle.ps1 -LeaveRunning`实际完成正常构建启动→健康UP→停止→8080/5173释放→跳过构建重启→健康UP，最终保留服务运行。14:05:25再次核对Java直连与Vite代理健康均HTTP200/UP，首页HTTP200；见`evidence/stage7a-health-result.json`和`.tools/stage7a-lifecycle.log`。普通启动没有启用故障注入。

## 最终数据变更与环境

- V7成功，仅新增Outbox表；V1～V6校验成功，旧消息没有回填事件。
- 原账号仍为alice(id1)、bob(id2)、carol(id9)、dave(id10)；原单聊id1、群id14“11”均ACTIVE，群历史仍2条。
- 旧Stage2/3回归按原约定在单聊1追加并保留135条演示消息：seq1222～1356；原seq1～1221没有删除。对应135个Outbox事件均COMPLETED，无PENDING/PROCESSING/FAILED或孤立事件。
- 每条追加消息的id、seq、sender_id和client_message_id逐项记录在`evidence/stage7a-data-result.json`的`addedDemoMessageRows`，列名见`addedDemoMessageColumns`。可以定位这些样本，不需要删除原历史。
- 本轮Outbox主测试及好友/群/补齐/设备/缓存/ACK回归只精确清理各自临时账号与会话。最终业务库只剩原四账号、原两会话，主测试s7a临时账号0。原登录、设备和ACK记录保留；回归会为自己的演示登录新增正常设备/会话记录，不批量清空。
- 最终只读核对Docker29.4.2、WSL3.0.3.0、Git2.54.0.windows.1、Node24.16.0、MySQL8.4.13，与开始时一致；没有升级、降级、重装、修改这些版本，没有安装新依赖。

## 正常启动、停止与三窗口验收

PowerShell进入：

```powershell
# 在项目根目录运行
# 已有服务时先停止，再启动
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\stop.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\start.ps1
```

首页`http://127.0.0.1:5173`；健康`http://127.0.0.1:8080/api/health`。已有alice、bob、carol、dave首次演示密码均为`ChatDemo!2026`；已改密码不会被重置。

1. 三个隔离Edge个人资料：A1/A2登录alice，B登录bob。两个普通标签页共享Cookie，不能算两个设备；完全关闭InPrivate会清站点数据，不适合证明跨关闭缓存恢复。
2. 三端进入原单聊，等实时在线。A1发送一句，A1/A2/B各显示一条；B回复，A1/A2收到。发送者“已保存”来自消息事务，设备条“服务器已确认至N”来自本地提交后ACK。
3. alice创建包含bob的群，三端打开群重复收发；群名不是去重键，建群仍沿用原请求编号规则。不要解散想保留的原群。
4. 运行`node .\scripts\outbox.mjs list --conversation 1`，将1换实际会话编号。新消息对应COMPLETED事件；旧历史可能没有事件，这是兼容规则。
5. 仍可加载更早、刷新恢复缓存、关闭A2后发送125条再重开补齐。Outbox不改变这些操作。

```powershell
# 停止前后端，保留MySQL
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\stop.ps1
# 没改Java时重启可跳过构建
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\start.ps1 -SkipBuild
# 另需停止本项目数据库时，不删除数据卷
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\stop-database.ps1
```

## 亲手复现：事务提交 → Java退出 → 重启恢复推送

以下会真实追加1条演示消息并保留。选可正常聊天的会话，确保有权限，不使用别人的编号。先stop.ps1，再用两个终端分别运行，两个终端都先进入上述chat-system目录：

终端A（Java，显式启用本地定向注入）：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\start-backend.ps1 -SkipBuild -EnableOutboxFaults
```

终端B（前端）：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\start-frontend.ps1
```

打开A1/A2/B。为单独证明Outbox而非HTTP补齐恢复，在接收端A2的F12 Console执行下面的可撤销拦截，只影响此页面：

```javascript
window.outboxSavedFetch = window.fetch;
window.fetch = function(input, options) {
  if (/\/api\/conversations\/\d+\/(sync|messages)(\?|$)/.test(String(input))) {
    return Promise.reject(new TypeError('验收：暂时阻断HTTP补齐，只观察实时推送'));
  }
  return window.outboxSavedFetch.call(this, input, options);
};
```

F12 Network选择WS，查看实时连接Messages；保持页面打开，不刷新。第三个PowerShell终端C进入项目目录，先列可用会话，再准备原请求：

```powershell
node .\scripts\send-demo-messages.mjs --user bob
$conversation = '1' # 替换为上一步实际会话编号
$request = [guid]::NewGuid().ToString()
node .\scripts\outbox.mjs fault --conversation $conversation --request $request --mode pause-before-push
node .\scripts\send-demo-messages.mjs --user bob --conversation $conversation --count 1 --request $request --label '亲手Outbox重启'
node .\scripts\outbox.mjs list --conversation $conversation
```

助手收到真实SAVED，但匹配事件应为PROCESSING；终端A出现`LOCAL_PAUSE_BEFORE_PUSH`，A2还没有这条消息。立即在终端A按Ctrl+C停Java，保留前端和浏览器。然后终端A再次执行同一条`start-backend.ps1 -SkipBuild -EnableOutboxFaults`。等A2恢复“实时在线”（补齐失败提示是刚才人为阻断造成的），终端C清除这一条规则：

```powershell
node .\scripts\outbox.mjs clear-fault --conversation $conversation --request $request
```

默认租约到期后，事件重新领取并完成；A2不刷新也应收到真实`/queue/messages`帧和消息，事件编号与message_id保持原值。若手动暂停超过约75秒用完5次尝试，事件会FAILED；清规则后按下一节的编号重放再观察，不要伪装成自动恢复。

结束在A2 Console运行：

```javascript
window.fetch = window.outboxSavedFetch;
```

点击重试补齐/设备确认，观察本地事务和ACK恢复。终端A/B分别Ctrl+C停止；以后正常用start.ps1，故障注入默认关闭。暂停规则按原请求清除，其他规则保持。

## 查看失败、重放与重复推送

```powershell
node .\scripts\outbox.mjs list --status FAILED
node .\scripts\outbox.mjs show --event 123
node .\scripts\outbox.mjs replay --event 123
```

将123换成实际FAILED事件编号。replayed=1才表示本次成功重置该事件；同一事件重复重放/非FAILED返回0，不修改消息。故意测失败时，为新请求配置`--mode fail`，用助手发1条，默认5次后FAILED；清这条规则再replay。

测试“已推送但尚未完成”时用`--mode pause-after-push`。等真实消息帧到达、事件仍PROCESSING时停止Java，保持原页面，再重启/清规则；Network应看到同一ID重投，页面仍一条。这个窗口天然允许重复，不能把推送方法返回成功叫设备已经收到。

## 自动化命令与证据

先stop.ps1，保持现有MySQL运行；测试会自行占用8080/5173并在结束释放：

```powershell
npm.cmd run test:stage7a --prefix frontend
# 各旧阶段回归也需串行执行，不可同时争用相同端口
npm.cmd run test:stage6c --prefix frontend
```

Java测试使用独立chat_stage1_test，先在PowerShell加载`. .\scripts\java-env.ps1`，进入backend，执行`& $mavenExe "-Dmaven.repo.local=$mavenRepo" -B -ntp test`。测试只清自己的数据；浏览器主测试不改原演示账号，旧Stage2/3回归按既有约定会追加“验收…”演示消息并保留。

本阶段没有新增项目依赖，使用 Playwright/Edge 完成浏览器验证。环境版本在开始和最终检查中核对，Docker、WSL、Git 版本保持不变。

## 边界、已知问题与仍需亲手验收

COMPLETED只针对进程内在线队列提交，不是设备送达。异步队列后续失败/网络丢帧仍依靠补齐。当前单进程轮询，尚无多节点路由、持久订阅、每设备投递队列、Outbox自动归档或压测结论。事件积累需要未来制定保留策略，不在本轮静默删除。

故障注入是实际Java执行路径中的异常或跳过完成，不是破坏物理网络；崩溃测试确实终止了Java进程。MySQL服务未在本轮断电/杀进程，不能由本轮结果声称验证了物理掉电耐久性。自动化使用Edge桌面和390px模拟视口，未验证所有浏览器/手机。

用户仍需自己完成三窗口收发、脚本停止/重启、按本节步骤观察Outbox事件与设备ACK，并反馈不理解的文件/步骤。自动化通过不表示用户已经亲自验收或掌握。
