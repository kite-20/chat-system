# 第7C阶段：Redis连接登记与路由基础

日期2026-11-10，Asia/Shanghai。实施前读取根AGENTS、软件分析设计书、第0～7B记录与当前代码。用户有Java基础，本轮不需要新增产品规则决策；连接TTL、客户端与索引结构属于技术选择。

## 范围、数据与兼容

为已鉴权连接增加可重建Redis索引、独立连接/进程所有权、续期/清理/降级/重建、只读检查。保留原Outbox→MQ→消费者→WebSocket唯一广播链路和所有权限、缓存、ACK。无新增MySQL表或迁移，Flyway仍V1～V8，不生成旧历史事件，不清空登录、设备或同步记录。

完整字段、键结构、默认配置和逐文件教学见 [redis-route-flow.md](redis-route-flow.md)。MySQL保存设备和有效登录，不表示此刻在线；本地transport才是实际连接，Redis只是它的可重建索引。登记存在、连接isOpen、设备ACK与用户已读是不同的事实。

新增服务：独立Compose项目chujian-chat-redis，固定官方Redis7.4.7-alpine及摘要，127.0.0.1:6380→6379，128MB/0.5CPU，Redis数据上限64MB。关闭RDB/AOF，/data使用tmpfs。丢失的是连接索引，后台根据有效连接重建，不是永久数据。MySQL/MQ项目和卷独立保留。

Java 仅新增 Boot3.5.16 管理的 Jedis6.0.0 依赖；JDK21、MQ5.3.2 及既有 Netty 传递版本保持。兼容性参考固定版本官方源码，并通过实际运行测试验证，不能只看依赖下载成功。

## 启动与停止

在PowerShell：

```powershell
# 在项目根目录运行
# 如果本项目已经运行，先停止Java和Vite
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\stop.ps1
# 依次MySQL → MQ Nameserver/Broker → Redis → Java → Vite
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\start.ps1
```

首页 http://127.0.0.1:5173/ ，健康接口 http://127.0.0.1:8080/api/health 。正常启动默认关闭所有Outbox故障注入。已有运行服务可直接打开，不需重复启动。

```powershell
# 停止Java/Vite；数据服务保留
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\stop.ps1
# 分别停止本项目独立Redis、MQ、MySQL，按需选择；不删卷
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\stop-redis.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\stop-rocketmq.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\stop-database.ps1
# 未修改Java时可跳过构建重新启动
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\start.ps1 -SkipBuild
```

没有执行Docker/WSL/Git版本更新、降级或重装；新增的是项目服务镜像，不是Docker引擎更新。不要使用FLUSHALL/FLUSHDB；检查脚本只读，测试清理仅限本次节点命名空间与精确临时SQL归属。

## 四窗口亲手操作

演示账号alice、bob、carol、dave，初始密码均为`ChatDemo!2026`；已有修改过的密码不会重设。alice/bob原好友和单聊继续保留。

1. A1、A2分别用两个隔离且持久的浏览器个人资料登录alice，B用第三个资料登录bob；三端打开原单聊并等待实时在线。
2. 在A1同一个个人资料再开普通标签A1-tab，也访问首页。这个标签与A1共设备/登录，但WebSocket连接编号不同。两个普通标签不能冒充两台设备。
3. A1和B分别发一句；A1/A2/B/A1-tab应各显示同一条已保存消息。观察本地事务和设备确认进度，不能把它们称为已读。
4. 在项目PowerShell执行只读检查：

```powershell
node .\scripts\inspect-routes.mjs
```

输出local.nodeId、processInstance、state、checkedAt、localConnections，以及Redis实际records和ttlMs。同deviceId/loginId的A1两个标签应有不同connectionId。连接有效时TTL周期刷新；关闭A1-tab后，只减少该连接，A1仍在。诊断文件是快照，先看checkedAt，不用Java停止后的旧HEALTHY判断在线。

## 亲手复现Redis停机与重建

1. 保持四窗口在线。接收端A2按F12→Network→WS，选择/ws查看Messages。在Console临时阻断该页HTTP历史/补齐，只让实时帧证明收发：

```javascript
window.routeSavedFetch = window.fetch;
window.fetch = function(input, options) {
  if (/\/api\/conversations\/\d+\/(sync|messages)(\?|$)/.test(String(input))) {
    return Promise.reject(new TypeError('验收：暂时阻断补齐，只观察WS帧'));
  }
  return window.routeSavedFetch.call(this, input, options);
};
```

2. PowerShell执行`stop-redis.ps1`。A1/B发“Redis停止期间”，不刷新A2。应保存成功，并在A2看到真实`MESSAGE`帧与单个气泡。补齐失败提示属于刚才的测试拦截，不代表消息保存失败。
3. 执行`node scripts/inspect-routes.mjs`，Redis查询提示不可用；本地快照仍显示连接和DEGRADED。后台默认10秒刷新状态，失败后2秒内跳过Redis。消息与MQ状态还可分别用outbox/mq原脚本查看。
4. 启动Redis：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\start-redis.ps1
node .\scripts\inspect-routes.mjs
```

5. 等最多约一个续期间隔再检查；原连接自动重新登记，状态HEALTHY，不用重新登录。A2 Console执行`window.fetch = window.routeSavedFetch`，再点重试补齐/设备确认；或刷新去掉本页拦截。
6. 手动发送的演示消息会保留，不自动删除。要停止整个项目，先stop.ps1，再按需停各独立服务。

## 故障注入、观察与恢复

自动验收只在本项目无人使用时运行，会管理自己的Java/Vite和项目Redis。先stop.ps1，保持MySQL/MQ可用，执行：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\check.ps1
npm.cmd run test:stage7c --prefix frontend
# MQ实际故障和旧功能回归，串行执行
npm.cmd run test:stage7b --prefix frontend
# 全部完成后恢复正常应用
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\start.ps1 -SkipBuild
```

| 故障 | 注入与观察 | 恢复 |
| --- | --- | --- |
| 正常单标签关闭 | 页面离开聊天；核对该连接GET/EXISTS及其他标签 | 原资料重开，生成新连接 |
| 浏览器异常退出 | 实际kill独立Edge进程，检查对应登记消失 | 重开，其他设备不受影响 |
| Java崩溃 | 实际终止Java；旧键按TTL过期，新进程UUID变化 | 重启，保留Cookie/SQL/缓存/ACK |
| 旧清理/续期 | 将旧完整数据实际执行在新键上，返回0且原值/TTL不变 | 无需重置，新所有者继续续期 |
| 单项缺失 | 仅条件删除测试连接及其索引成员，检查补集计数与真实帧 | 后台自动重建 |
| Redis停机 | 实际compose stop，SQL/发布/消费/WS继续成功 | compose up，原连接重建 |
| Redis真实超时 | 实际compose pause redis，TCP读无响应，记录Jedis失败耗时与WS到达 | compose unpause redis，等待重建 |
| 延迟投递撤权 | 仅对临时消息启用原7B暂停消费，再撤权并故意保留旧Redis键 | 清原定向规则，检查无越权帧；结束仅清本次键 |

停止/暂停Redis只针对chujian-chat-redis；不影响其他项目Redis。Redis停机状态的只读检查设置2500ms命令超时。正式运行不启用定向MQ故障注入。加速TTL只在测试Java参数指定，不修改默认45秒/10秒。

## 当前实现与边界

实现文件：`routes/ConnectionRegistry.java`、`RedisRouteStore.java`、`resources/routes/*.lua`，`ChatSocketAuthorization`接入鉴权连接与候选；独立Compose、Redis启停/只读脚本；`RedisRouteStoreTest`、`frontend/tests/stage7c.mjs`。原Outbox/MQ业务路径没有复制，前端消息协议和缓存/ACK未变。

Redis记录不授权；即使恶意重建旧登记，最终推送仍核实本地transport、登录和MySQL当前消息范围。退出、移除、重入、解散后原消息不能跨越本次加入范围。Redis恢复也不等于远程删除设备曾合法取得的副本。

本轮不做第二Java节点、跨节点转发、Netty网关、收件箱事件流、已读、文件或压测。当前仍遍历本地候选并查MySQL，不承诺引入Redis提高吞吐。真正多节点还需节点发现、转发和确认、失败恢复、消费组扇出策略、目标节点重新鉴权与双节点实测。

已实现不等于已测试。实际完成的检查、执行时间、数据变更及已知问题追加在后面；用户仍需亲手完成本记录四窗口和启停、停Redis/恢复，并对照流程文件理解一条调用链。

## 本轮实际验证记录

- 最终Maven verify于北京时间16:41:09通过：79项，0失败/错误/跳过，包含原74项和新增5项真实Redis测试。日志`.tools/stage7c-verify-final.log`，结果在`backend/target/surefire-reports`。原Outbox事务/租约/旧任务隔离等继续由真实MySQL测试验证。
- vue-tsc和Vite build通过，日志`.tools/stage7c-frontend.log`。本轮没有改前端消息/缓存/ACK协议。
- Redis主浏览器验收于16:45:22完整通过，随后精确清理结束；`evidence/stage7c-result.json`、`.tools/stage7c-browser-final.log`。真实Java/MySQL/MQ/Redis/Edge，A1/A2/B、A1普通标签及非成员C；9条临时消息结束清理，原SQL各类数据摘要相同，演示消息新增0。
- 实测登记、续期、单标签关闭、kill独立Edge、精确删除记录修复、迟到Lua操作、Redis实际停止/恢复及暂停造成的真实网络读超时、Java实际终止/重启、旧记录过期，以及故意保留旧Redis记录的撤权检查。HTTP补齐在实时证明期间阻断，观测的是实际WS消息帧。
- Redis停止期间从测试发送到所有帧观测完成约1420ms；实际读超时151ms，该场景全部帧观测约757ms。包含测试脚本/轮询开销，只是本次故障观察，不作为吞吐、P99或延迟保证。
- 桌面及390px截图已打开查看，页面异常0，无横向溢出；`evidence/stage7c-desktop.png`、`stage7c-mobile.png`。
- 固定源、实际JAR库、Docker/Git/WSL核对在`evidence/stage7c-components.json`；MQ与Netty相关库和第7B完全相同。Redis实际INFO显示7.4.7，CONFIG读取确认save空、appendonly=no、maxmemory=67108864、noeviction。
- 键结构保存为`evidence/stage7c-key-schema.json`。浏览器验证使用 Playwright/Edge，新增组件为项目 Redis 服务与 Jedis 依赖。

本轮发现并修正两处测试问题，以及一处实现竞争窗口：

1. 首次Redis浏览器测试在“退出新登录”时按整个设备数断言0，但前一步正故意保留该设备的旧登录登记。改为精确断言当前loginId/connectionId那条记录被删除，再保留旧记录验证不能越权。失败日志`.tools/stage7c-browser-first-failure.log`保留；最终主验收完整通过，未把首次失败写成通过。
2. 第3阶段旧测试固定30页上限，原历史保留并累计后超过1500条，触发测试上限。修改`tests/stage3.mjs`按SQL总数计算精确页数，并增加总页数相等断言；逐条ID、唯一性、顺序、503重试及滚动锚点断言均保留。重跑36页全部通过；首次失败日志`.tools/stage7c-regression-3-first-failure.log`保留，矩阵记录失败历史。失败轮已保存的演示消息继续保留，不删除历史来减少页数。
3. 实现检查发现关闭与后台有效性检查可能交错，改为失效标记只向false变化，不能被较早检查重置为true。最终79项Java与主浏览器使用修正后JAR。最终候选脚本还限制每次检查1000项，余下用本地完整补集覆盖。

故障恢复没有调用FLUSHALL/FLUSHDB，没有重置数据库或批量注销原设备。Redis客户端的真实超时来自暂停隔离容器；迟到清理/续期通过把此前保存的旧所有权数据作为真实Lua请求在新键上执行，并非让已经结束的旧Java进程继续运行。Java/Edge崩溃则确实终止对应进程。

以下不作为已验证能力：多节点转发、慢客户端/大规模性能、公网部署、所有浏览器兼容、物理掉电或端到端恰好一次。Redis未做持久化与容灾，因为登记可重建；消息和ACK仍由原持久化机制负责。用户尚需亲手操作本记录步骤，自动化不代表用户已完成验收或理解。

## 最终回归、启停与数据核对

下列时间均为2026-11-10北京时间。9组回归全部通过，矩阵及首次失败历史见`evidence/stage7c-regressions.json`。

| 回归组 | 完成时间 | 结果 |
| --- | --- | --- |
| 7B真实MQ发布、故障、消费重试与死信 | 16:49:44 | 通过 |
| 4A好友 | 16:50:22 | 通过 |
| 4B群聊及成员权限 | 16:52:04 | 通过 |
| 3发送可靠性、原编号重试及历史分页 | 16:56:14 | 通过，36页逐条ID匹配 |
| 2单聊 | 16:56:44 | 通过 |
| 5断线补齐 | 16:58:35 | 通过 |
| 6A设备与独立补齐 | 17:00:09 | 通过，A2独立补齐125条 |
| 6B持久缓存及刷新恢复 | 17:02:31 | 通过 |
| 6C本地提交、设备ACK与缓存代次 | 17:04:34 | 通过 |

正式启停验收于17:06:18完成：启动健康UP，停止后8080/5173端口释放，再启动健康UP；`evidence/stage7c-lifecycle-result.json`中Passed、PortsReleased和LeftRunning均为true。验收后保留正常应用运行，默认TTL45000ms、续期10000ms，Redis状态HEALTHY，正常故障注入关闭。证据是当次快照；之后实际状态以健康接口、检查脚本及checkedAt为准。

最终数据核对见`evidence/stage7c-data-result.json`：原4个账号及密码哈希、原1493条消息的全部字段保留；回归累计追加265条演示消息，最终1758条，逐条追加内容在证据中记录。主7C测试自身9条临时消息已精确清理；回归保存的演示消息（含首次失败轮已经保存的数据）保留，没有通过删除历史来让测试通过。

核对时设备38、登录44、Outbox535、ACK代次54、同步批次162。Outbox含135条LEGACY_SOCKET/COMPLETED与400条ROCKETMQ/PUBLISHED，没有PENDING/PROCESSING/FAILED。这些是本次核对时的数量，不是今后运行必须保持的固定值。没有临时账号遗留；Flyway仍V1～V8，无新增MySQL迁移。MySQL容器及启动时间未变，原MySQL和RocketMQ存储卷保留。Redis运行时`/data`确认是tmpfs；Docker inspect可能仍列出镜像声明产生的匿名卷，不据此声称Redis启用了持久化，也没有清理其他卷。

Docker29.4.2、WSL3.0.3.0、Git2.54.0.windows.1前后相同；MQ/Netty相关最终JAR依赖与7B一致。新增组件仅为固定Redis服务和Jedis依赖，详情见`evidence/stage7c-components.json`。

最终总证据`evidence/stage7c-validation-summary.json`于17:07:21汇总为passed=true，包括79项Java测试、前端构建、主验收、9组回归、启停、健康及版本/原数据保留。该结论不覆盖前述未测能力；userManualAcceptancePending=true，仍待用户亲手执行四窗口、停Redis/恢复及应用启停步骤。
