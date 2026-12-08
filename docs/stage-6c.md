# 第6C阶段：设备ACK与服务端同步进度

日期：2026-11-10，Asia/Shanghai。开始前读取根AGENTS.md、软件分析设计书、第0～6B阶段记录和现有实现。使用既有JDK21、Maven、Node、Vue、Spring Boot、MySQL与Playwright/Edge；不安装新依赖，不修改Docker、WSL、Git版本。

## 范围与验收

本轮只在逐会话补齐/IndexedDB缓存上增加设备ACK与MySQL进度，保留历史分页、草稿、发送状态、原编号重试及所有已有数据。验收以真实Java/MySQL、本地事务故障、ACK请求/响应丢失、125条离线消息、代次重建、并发和撤权测试为准。产品规则沿用原约定，无新增需用户决定事项。

新增关系、接口、四个概念、三种位置与逐文件代码流程见 [device-ack-flow.md](device-ack-flow.md)。Flyway V6追加两表；旧6B缓存兼容补代次字段，首次实际ACK初始化，不重置既有登录态。

## 已实现

- Java `DeviceSyncController/Service/Mapper`：当前设备范围、服务器最新页基线、比较并交换初始化、批次发放、连续完整范围ACK、重复/迟到/并发不倒退。
- `localCache.ts`：原事务增加strict持久性提示、公开缓存代次、缺失/损坏重建、防旧页面采用新代次、已提交快照读取。
- `deviceAck.ts`：提交后读磁盘核对消息与范围，再ACK；原批次重试、4秒重试、失败/等待/确认中/已确认提示。
- `ChatView.vue`：本地提交后触发ACK，当前会话显示服务端确认位置和“不代表已读”，手动重试入口。
- 新增Java ACK专项集成测试及 `frontend/tests/stage6c.mjs`，沿用既有回归。

## 自动验证结果

Java最终61项测试全部通过（新增DeviceAckIntegrationTest 7项，原54项保留），0失败/错误/跳过，完成时间北京时间12:08:55；`.tools/stage6c-java-final.log`及`backend/target/surefire-reports`。包含真实MySQL隔离测试库、逐设备隔离、原批次重复/6并发、较小/未知/超范围拒绝、旧代次CAS、群重新加入、设备撤销、排在成员移除后的ACK拒绝，以及HTTP未初始化204测试。构建初轮Maven verify已成功，最终打包/启停另见下方证据。

主浏览器最终验收于北京时间 **12:12:59** 完整通过：`evidence/stage6c-result.json`、`.tools/stage6c-browser-final.log`，真实Edge/Java/MySQL，A1/A2/B三身份及C非成员；结果：

| 检查 | 实际结果 |
| --- | --- |
| 单聊与非当前群离线补齐 | A2实际关闭/重开持久配置文件；两会话各125条，从65到190，所有消息ID/顺序与SQL相同；本地和服务器位置一致 |
| A1不能推进A2 | A1在线收到并确认，A2关闭期间仍在65；恢复沿用同一loginId及代次 |
| 提交后ACK | 36次ACK拦截，35次完成发送前磁盘消息/连续位置与批次/SQL逐条核对；未完成检查的导航取消请求中止，不发往Java |
| 本地真实事务中止 | 内存193、磁盘190、MySQL ACK190；恢复后重取3条并提交、确认193 |
| 丢弃ACK请求 | 请求未到Java，本地194、MySQL193；原批次重试后194。本次由自动重试先恢复，手动按钮尚未点击即隐藏，证据manualRequestRetryClicked=false |
| 丢弃已提交响应 | Java已确认195后真实吞响应，页面失败；点击手动重试原batchId，仍195；manualResponseRetryClicked=true |
| 伪造与乱序 | 5次并发重复、较旧有效批次不倒退；伪造较小结束号/超范围/未知批次400，跨用户/设备/会话409或404 |
| Java真实重启 | 原代次及195持久保留，有效Cookie/本地缓存恢复，重新连接可用 |
| 同设备多标签 | 并发发送、共享缓存代次与ACK，无重复消息；退出时旧在途ACK401 |
| 仅清IndexedDB | 原Cookie/loginId保留；真实deleteDatabase后新代次只加载最新50条；旧ACK、旧代次复活、迟到初始化409 |
| 实际损坏缓存 | 删除一条磁盘消息，旧cursor整份拒绝并轮换代次；加载更早到100条、刷新仍100；ACK不倒退 |
| 存储不可用 | 实际禁止IndexedDB，真实发送仍可用，但无该设备ACK代次/进度 |
| 群权限 | 在途ACK遇移除404、旧补齐404；重入只查看加入后2条，旧版本/批次409；解散后ACK404 |
| 迟到成功响应 | 已提交ACK的200响应延迟到跨标签退出后才放行，不恢复界面、位置或缓存 |
| 设备撤销 | 保留旧Cookie、在途ACK和补齐401，页面清理返回登录；A1/B仍可聊天 |
| 页面和清理 | 页面异常0、路由检查错误0；390px无横向溢出，桌面/移动截图已视觉查看；398条测试消息及临时账号全部清理，原业务字段摘要一致 |

主测试未向原演示会话添加消息。旧票据及浏览器保留OPEN但服务器已关闭的连接，由第6A回归验证，不把主测试仅取得一张票据写成已验证旧票据拒绝。

原功能回归全部通过，使用本轮最终生产代码。阶段JSON按实际运行更新；表中时间为北京时间：

| 回归 | 实际覆盖与结果 | 完成时间/日志 |
| --- | --- | --- |
| 好友4A | 申请丢响应/重试、拒绝重申、接受、唯一单聊、权限/会话隔离、Java重启 | 12:13:48；`.tools/stage6c-stage4a-regression.log` |
| 群聊4B | 三人实时、原编号重试/冲突、历史/滚动、移除/退出/重入/解散、旧连接拒绝 | 12:15:21；`.tools/stage6c-stage4b-regression.log` |
| 发送和历史3 | 丢确认/丢请求、错误状态、Java断线、原编号重试/冲突、25页SQL逐项一致、锚点≤3px | 12:16:19；`.tools/stage6c-stage3-regression.log` |
| 基础单聊2 | 登录/票据/订阅/会话授权、实时双向、刷新/Java重启、退出后旧连接拒绝 | 12:16:44；`.tools/stage6c-stage2-regression.log` |
| 断线补齐5 | 单聊/非当前群各125条、较大序号不越缺口、503重试、迟到响应/撤权、Java重启；静默心跳故障30729ms发现 | 12:18:26；`.tools/stage6c-stage5-regression.log` |
| 设备6A | A1/A2/B同ID、A2独立125条、旧Cookie/票据拒绝、保留浏览器OPEN的旧连接无权收发、切换/退出/Java重启 | 12:19:47；`.tools/stage6c-stage6a-regression.log` |
| 缓存6B | 持久配置文件关闭重开、权限先核验、消息/位置原子提交、访问禁止/配额异常、待确认恢复、多标签/迟到401、群版本/设备撤销；锚点0px、页面异常0 | 12:21:59；`.tools/stage6c-stage6b-regression.log` |
| 启动/停止/再启动 | UP→停止→8080/5173释放→再启动UP，交付保留服务运行 | 12:23:08；`.tools/stage6c-lifecycle.log`、`evidence/lifecycle-result.json` |

最终前端类型检查/构建成功：`.tools/stage6c-frontend-final.log`；最后后端打包成功由生命周期脚本完成（测试不重复执行，61项结果见前述日志）。12:24:59经前端代理及Java直连再次返回UP、“后端连接成功”，`evidence/stage6c-health-result.json`。总证据 `evidence/stage6c-validation-summary.json`。服务状态会随手动停止/电脑重启改变。

## 数据变更与清理

- V6追加两张协议表；V1～V6均成功。原alice/bob/carol/dave及好友/申请/成员保留；没有重置数据库或密码。
- 原单聊1从1086到1221，本次旧Stage2/3回归追加135条“验收…”演示消息并保留；原群14（名称“11”）仍last_seq=2，成员加入范围未变。
- 第6C成功主测试398条及其临时账号/会话按自身编号正常清理；6B回归397条、6A回归132条也均属于自身临时数据。
- 最终核对发现第3轮测试路由未处理异常曾使Node直接退出，残留自身3账号、2会话、388条消息。按**精确账号名/ID116～118、成员归属、会话59/60**核验后清理；清理前后其余账号、历史、成员、好友、设备、登录及ACK数据的摘要一致，原演示消息删除0。测试自己的浏览器目录也按精确绝对路径清理；证据 `evidence/stage6c-crash-cleanup.json`。测试路由已修复为显式捕获取消，最终完整运行无需该补救。
- 最后只读检查 `.tools/stage6c-database-final.log`：仅原4账号、原单聊及原群，无临时账号遗留。原设备/登录记录和旧ACK保留；回归在演示账号上新增的设备/登录/ACK记录也保留，不批量退出设备或清除旧同步数据。
- 验证环境为 Docker29.4.2、WSL3.0.3.0、Git2.54.0.windows.1，与原环境一致，没有新增项目依赖；技术参考见流程说明。

## 本轮修复与已知边界

1. 未初始化进度原先空200导致JSON解析错误，现为明确204，并增加HTTP测试。
2. 兼容旧缓存时Vue代理不能直接写IndexedDB，现仅对缺代次字段的普通数据副本执行迁移，已有代次不反复写入。
3. 外部故障注入已经abort事务时，后续失败处理不再重复中止已结束事务抛出未捕获异常；原回滚和告警仍保留。
4. 测试路由在页面导航期间读取磁盘可能失去执行上下文；此类请求中止，不发往Java。真实断言异常单独记录并要求为0。
5. ACK自动重试可能在测试点击按钮前已完成，测试改为核对原batchId、数据库单调性并明确记录是否实际点击，未削弱请求/响应真实丢失验证。

当前只在本机Edge与现有版本组合验证；不宣称所有浏览器或断电场景均验证。ACK批次与旧代次尚无过期回收策略；服务端不能绝对证明物理落盘，也不能证明已读。旧页面遇别的标签重建缓存代次后应刷新核验，不能把原内存进度写入新代次。

## 启动和停止

PowerShell：

```powershell
# 在项目根目录运行
# 如果已有项目Java/前端运行，先停止
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\stop.ps1
# 自动应用追加迁移V6、构建并启动
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\start.ps1
```

访问 `http://127.0.0.1:5173`，Java健康 `http://127.0.0.1:8080/api/health`，MySQL `127.0.0.1:3307/chat_dev`。默认演示账号 alice、bob、carol、dave，初始密码 `ChatDemo!2026`；不覆盖之前修改的密码。

```powershell
# 停止Java/前端，保留数据库和数据
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\stop.ps1
# 已构建且没有Java修改时重启
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\start.ps1 -SkipBuild
# 另需停止本项目数据库时，不删卷
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\stop-database.ps1
```

## 亲手验收：提交和ACK

1. 准备三个隔离且持久的浏览器个人资料，A1/A2都登录alice，B登录bob。两个普通标签会共享Cookie/设备/IndexedDB，不算两个设备。完全关闭隐私窗口可能清缓存，不用于验证关闭持久恢复。
2. 打开alice/bob单聊，B发送文字。A2先看到消息，随后看到“本地事务已保存至N”和“服务器已确认至N”；等候时间取决于网络和批次，失败可点击“重试设备确认”。
3. A2按F12，在Network筛选 `device-sync`，查看initialize/batch/ack；ACK的generation、batchId、throughSeq为公开协议编号，不是凭证。不要复制Cookie给他人。
4. 在Application → IndexedDB → chujian-cache-v1 → conversations观察同一会话的messages、cursor和cacheGeneration；注意开发工具视图可能需要手动刷新。
5. PowerShell运行 `node .\scripts\inspect-database.mjs`，查看相同设备/会话代次的baseline_seq和ack_seq。消息发送状态“已保存”与该设备ACK分开显示。

## 亲手验收：关闭A2与125条补齐

1. A2加载更早消息并等待本地/设备确认；写下当前N及代次，关闭该个人资料全部窗口，不退出登录。
2. 保持A1/B在线，列出B可发送会话：

```powershell
node .\scripts\send-demo-messages.mjs --user bob
# 将1替换为实际单聊编号；真实追加125条演示消息并保留
node .\scripts\send-demo-messages.mjs --user bob --conversation 1 --count 125 --label '亲手设备ACK'
```

3. A1继续在线，其确认推进；A2位置应不变。重开原A2个人资料，权限核验后恢复缓存，从本地N逐页补齐，最终本地位置和服务器确认都到新位置。切换群聊可按实际群编号重复。

## 亲手验收：丢掉已提交ACK的响应

这是本机可撤销的故障注入，只影响本页fetch，不修改数据库或凭证。A2先开启Network的Preserve log并筛选`/ack`，在Console运行：

```javascript
window.ackOriginalFetch = window.fetch;
window.ackDrop = 'response';
window.fetch = async function(input, options) {
  const isAck = String(input).endsWith('/device-sync/ack');
  if (isAck && window.ackDrop === 'pause') throw new TypeError('验收：暂停ACK重试');
  const response = await window.ackOriginalFetch.call(this, input, options);
  if (isAck && window.ackDrop === 'response' && response.ok) {
    window.ackDroppedBatch = JSON.parse(options.body);
    window.ackDrop = 'pause';
    throw new TypeError('验收：Java已成功，故意丢弃ACK响应');
  }
  return response;
};
```

由B发一条新消息。A2本地已提交但设备确认显示失败；检查数据库，该设备ACK已经前进。Console执行 `window.ackDrop = 'off'`，点击“重试设备确认”；在Network对照失败前后的batchId，与 `window.ackDroppedBatch.batchId` 相同。进度保持原值，没有重复消息。结束执行 `window.fetch = window.ackOriginalFetch`，或刷新移除注入。自动测试也执行此类真实网络故障，未伪造Java成功响应。

## 缓存缺失与风险边界

保留Cookie仅清IndexedDB时，新代次从最新50条基线开始；旧服务端ACK属于旧代次，不能据此跳过当前缓存缺少的消息。开发工具直接删除站点全部数据还会退出登录，不等于“仅清IndexedDB”。如自行清缓存，请先复制未发送草稿/原文，自动化测试只清它自己的浏览器资料。

已确认不代表已读或端到端恰好一次。服务器无法绝对证明物理落盘或浏览器诚实；本地严格持久性是浏览器提示。原批次/旧代次保留在MySQL，尚无过期回收策略。用户亲手完成三窗口、停启、故障复现及理解流程仍需用户实际操作反馈，不能用自动测试代替。
