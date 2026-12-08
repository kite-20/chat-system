# 第13轮：把“测过了”拆成可复核的证据

前置：第00—12轮。建议3—5小时。故障实验会真实停止本项目组件，先完成阅读与预测再执行。

## 本轮目标

认识单元、集成、端到端、并发与故障测试的不同维度；读懂Arrange/Act/Assert；自己执行一次合适范围的验证并保存报告。

## 先补这几个概念

测试层次与测试方法不是一回事。“集成测试”说明真实组合的范围，“边界值/等价类/故障注入/并发”说明怎么设计输入或条件。“132项Java测试”不能统称132个纯单元测试。

Arrange准备数据/替身/并发门闩；Act触发动作；Assert验证结果。Mockito的verify检查调用交互，SQL断言检查实际数据库状态，真实浏览器断言检查页面行为。任何一种都不能自动覆盖另外两种。

超时是避免测试无限等待的上限，不是性能SLA。CountDownLatch制造确定的并发窗口；纯Thread.sleep赌时序通常更容易波动，租约过期测试则确实需要跨越时间边界。

## 源码带读

### 停靠点1：真正让Outbox插入失败

<!-- source-begin {"file":"test/outbox/OutboxIntegrationTest.java","start":"    @Test void eventInsertFailureRollsBackAlreadyInsertedMessageAndSequence()","lines":10} -->
[打开 OutboxIntegrationTest.java 第 66 行](D:/CodexWork/chat-system/backend/src/test/java/com/example/chat/outbox/OutboxIntegrationTest.java:66)。以下为当前源码原文节选；看不全的方法请在源文件继续读，摘录不作为独立可编译代码。

```java
    @Test void eventInsertFailureRollsBackAlreadyInsertedMessageAndSequence(){
        // 真正使MySQL事件插入失败，不伪造保存成功。
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM outbox_events",Integer.class)).isZero();
        jdbc.execute("ALTER TABLE outbox_events ADD CONSTRAINT ck_outbox_test_reject CHECK (message_id=0)");
        try { assertThatThrownBy(()->send(key(),"事件表写入失败")).isInstanceOf(org.springframework.dao.DataAccessException.class); }
        finally { jdbc.execute("ALTER TABLE outbox_events DROP CHECK ck_outbox_test_reject"); }
        assertThat(count("messages")).isZero();assertThat(count("outbox_events")).isZero();
        assertThat(jdbc.queryForObject("SELECT last_seq FROM conversations WHERE id=?",Long.class,g)).isZero();
    }
    @Test void concurrentOriginalRequestHasExactlyOneMessageAndEventAndConflictIsRejected() throws Exception {
```
<!-- source-end -->

Arrange给事件表加拒绝插入的CHECK；Act调用真实send；Assert异常且message/outbox/last_seq都未留下变化；finally移除约束。它验证真实MySQL失败与回滚，不是假设send抛异常就肯定回滚。

这里修改测试库DDL，所以必须用定向入口的随机隔离数据库，串行执行，不向3308业务库照抄。测试里的RocketMqTransport为mock，不影响“SQL回滚是真的”，但不能据此说真实Broker崩溃已验证。

### 停靠点2：并发测试怎样稳定卡住探测

<!-- source-begin {"file":"test/outbox/OutboxDispatchCapacityTest.java","start":"    @Test void concurrentPollsShareOneInFlightProbe()","lines":20} -->
[打开 OutboxDispatchCapacityTest.java 第 27 行](D:/CodexWork/chat-system/backend/src/test/java/com/example/chat/outbox/OutboxDispatchCapacityTest.java:27)。以下为当前源码原文节选；看不全的方法请在源文件继续读，摘录不作为独立可编译代码。

```java
    @Test void concurrentPollsShareOneInFlightProbe() throws Exception {
        var queue = mock(OutboxQueue.class);
        var entered = new CountDownLatch(1);
        var release = new CountDownLatch(1);
        when(queue.claim()).thenAnswer(call -> {
            entered.countDown();
            if(!release.await(3,TimeUnit.SECONDS)) throw new IllegalStateException("Test gate expired");
            return null;
        });
        var worker = new OutboxWorker(queue, mock(ChatMapper.class), mock(RocketMqTransport.class),
                mock(MqAudit.class), mock(OutboxFaults.class), true, mock(DeliveryLatencyRecorder.class), 8,
                new com.example.chat.health.PipelineTimings());
        try {
            worker.poll();
            assertThat(entered.await(3,TimeUnit.SECONDS)).isTrue();
            for(int i=0;i<30;i++) worker.poll();
            verify(queue,times(1)).claim();
            release.countDown();
        } finally { release.countDown();worker.stop(); }
    }
```
<!-- source-end -->

两个门闩：entered保证第一个claim已进入，release让它保持执行中。此时连续poll30次，verify只有一次claim；finally总是释放并停Worker。这个测试针对CAS探测协议，不验证SQL锁与MQ吞吐。

### 停靠点3：双网关故障是否真的杀进程

<!-- source-begin {"file":"frontend/tests/cluster-faults.mjs","start":"  await docker('kill', '-s', 'SIGKILL', 'gateway-b')","lines":17} -->
[打开 cluster-faults.mjs 第 32 行](D:/CodexWork/chat-system/frontend/tests/cluster-faults.mjs:32)。以下为当前源码原文节选；看不全的方法请在源文件继续读，摘录不作为独立可编译代码。

```javascript
  await docker('kill', '-s', 'SIGKILL', 'gateway-b')
  await until(() => !b.client.connected)
  const id = (await a.saved(conversation.id, 'gateway B was killed')).clientMessageId
  await docker('up', '-d', '--no-deps', '--wait', '--wait-timeout', '50', 'gateway-b')
  await b.connect()
  const recovered = await b.sync(conversation, before)
  assert(recovered.messages.some(m => m.clientMessageId === id))
  recoveries.push({ dependency: 'gateway-b', recoveryMs: performance.now() - gatewayStarted,
    measurement: 'SIGKILL request through restart, reconnect and SQL sequence recovery', recoveredMessages: 1 })
  const current = (await b.api('metrics')).gateway
  assert.notEqual(current.processInstance, previousProcess)
  const stale = JSON.stringify({ version: 1, targetProcess: previousProcess,
    messageId: Number(recovered.messages[0].id), conversationId: Number(conversation.id), seq: Number(recovered.messages[0].seq) })
  await docker('exec', '-T', 'redis', 'redis-cli', 'PUBLISH',
    `chujian:chat:gateway:v1:node:gateway-b:${current.processInstance}`, stale)
  await until(async () => (await b.api('metrics')).gateway.invalid > current.invalid)
  check('killed gateway recovers with a new process ID; offline message sync succeeds; stale process notification is rejected')
```
<!-- source-end -->

脚本确实对本套B发送SIGKILL，等连接断开，从A保存一条消息，再启动B、重连并SQL补齐；检查新process与旧process不同，向新频道发旧目标通知并验证拒绝。这里测的是停止/重启后的恢复流程，不是集群自动无感切换。

### 停靠点4：MQ停机后的恢复有人工步骤

<!-- source-begin {"file":"frontend/tests/cluster-faults.mjs","start":"  await docker('stop', '-t', '1', 'broker')","lines":17} -->
[打开 cluster-faults.mjs 第 68 行](D:/CodexWork/chat-system/frontend/tests/cluster-faults.mjs:68)。以下为当前源码原文节选；看不全的方法请在源文件继续读，摘录不作为独立可编译代码。

```javascript
  await docker('stop', '-t', '1', 'broker')
  const pending = await a.saved(conversation.id, 'persisted while MQ broker is down')
  const eventId = await sql(`SELECT e.id FROM outbox_events e JOIN messages m ON m.id=e.message_id WHERE m.client_message_id='${pending.clientMessageId}'`)
  await until(async () => await sql(`SELECT status FROM outbox_events WHERE id=${eventId}`) === 'FAILED', 90000, 'outbox reaches max attempts')
  assert.equal(await sql(`SELECT COUNT(*) FROM messages WHERE client_message_id='${pending.clientMessageId}'`), '1')
  const mqStarted = performance.now()
  await docker('up', '-d', '--no-deps', '--wait', '--wait-timeout', '50', 'broker')
  execFileSync(process.execPath, [path.join(root, 'scripts/cluster-outbox.mjs'), 'replay', eventId],
    { encoding: 'utf8', windowsHide: true, timeout: 30000 })
  await until(async () => await sql(`SELECT status FROM outbox_events WHERE id=${eventId}`) === 'PUBLISHED', 60000, 'failed event replay')
  await until(() => b.messages.has(pending.clientMessageId), 60000, 'MQ recovers and delivers')
  assert.equal(await sql(`SELECT replay_count FROM outbox_events WHERE id=${eventId}`), '1')
  recoveries.push({ dependency: 'rocketmq', recoveryMs: performance.now() - mqStarted,
    measurement: 'Broker restart request through manual FAILED replay, PUBLISHED and receiver real-time frame',
    manualReplayRequired: true, replayCount: 1 })
  check('MQ outage preserves committed message; exhausted outbox event replays and reaches the other gateway after recovery')
  result = { status: 'PASS', checks, recoveries, checkedAt: new Date().toISOString() }
```
<!-- source-end -->

Broker停掉后消息仍SAVED，等待事件耗尽到FAILED；重启后执行cluster-outbox replay，再等PUBLISHED与接收帧。报告明确manualReplayRequired。别把脚本替你执行的人工重放步骤说成业务自己自动恢复。

最后finally会尝试恢复Redis/Broker/B；若脚本被强制关闭，finally可能没完成，需要重新启动项目并验功能。

### 停靠点5：定向入口为何不读旧报告充数

<!-- source-begin {"file":"docs/study/tools/run-focused-tests.ps1","start":"$learningRunName =","lines":13} -->
[打开 run-focused-tests.ps1 第 51 行](D:/CodexWork/chat-system/docs/study/tools/run-focused-tests.ps1:51)。以下为当前源码原文节选；看不全的方法请在源文件继续读，摘录不作为独立可编译代码。

```powershell
$learningRunName = 'java-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '-' + [Guid]::NewGuid().ToString('N').Substring(0,8)
$learningEvidence = Join-Path $studyDirectory ("work\evidence\" + $learningRunName)
$learningBuild = Join-Path $learningProjectRoot ("backend\target\study\" + $learningRunName)
New-Item -ItemType Directory -Path $learningEvidence -Force | Out-Null
$learningRecord = [ordered]@{
    startedAt=(Get-Date).ToUniversalTime().ToString('o'); tests=($learningSelections -join ',')
    status='RUNNING'; database=$null; buildDirectory=$learningBuild; exitCode=$null; testCount=0
    failures=0; errors=0; skipped=0; reports=@()
}
$learningPreviousDatasource = $env:SPRING_DATASOURCE_URL
$learningPreviousLocation = Get-Location
$learningFailure = $null
try {
```
<!-- source-end -->

每次唯一evidence/build目录，随机验证库，保存退出码与非零测试统计。Preview在这段之前返回，只核对选择和路径；输出PREVIEW_ONLY不是测试执行成功。

完整check先后执行Maven verify和前端build；Java PASS写入last-verification时前端可能尚未开始，所以必须等整个命令退出成功。

## 手算一遍

填覆盖矩阵，不要用一项测试代替所有：

| 风险 | 适合证据 | 仍缺什么 |
| --- | --- | --- |
| 幂等重复写 | SQL集成+并发唯一数 | 不自动证明真实跨节点UI |
| 同时poll过多空探测 | mock+门闩交互断言 | 不证明数据库性能 |
| 出站控制帧积压 | EmbeddedChannel/引用释放 | 需真实TCP慢读补证 |
| Redis真实不可用 | 停服务后发送拒绝+恢复 | 不代表所有网络分区 |
| 页面限流提示 | 浏览器协议注入错误 | 真实桶另由Redis测试证明 |
| 长期投递完整与尾延迟 | 定义负载、设备样本与分位 | 不代表互联网规模 |

UI测试注入RATE_LIMITED验证按钮、原编号重试；实际限流Lua由UserSendLimiterTest验证。这是分工，不应把UI模拟当成真实服务压到上限。

## 动手练习

1. 给五个源码停靠点标AAA，列真实依赖、mock对象、输入、断言及未覆盖范围。
2. 先定向执行Outbox回滚与容量测试。命令选择可用`OutboxIntegrationTest#eventInsertFailureRollsBackAlreadyInsertedMessageAndSequence,OutboxDispatchCapacityTest`，先Preview。
3. 需要完整回归时执行[命令手册第4节](D:/CodexWork/chat-system/docs/study/commands.md)的check.ps1，等后端与前端都结束。保存自己本次结果，不复用历史132项记录。
4. 完整环境可正常收发后，按手册第8节串行运行test:cluster-faults。它会停止本项目B、Redis和Broker；先结束其他本项目演示/测试客户端，不全局关闭Docker。
5. 实验前写预测：B死、Redis停、Broker停时能否新写、能否实时、如何恢复。实验后核对cluster-faults.json中的checks/recoveries/manualReplayRequired。
6. 若失败，保留错误与服务状态，先恢复本项目启动，再跑功能检查；把“脚本失败但我找到了哪个阶段”写进报告，不把FAIL改成PASS。

报告模板：环境/源码日期、命令、输入、预期、实际、退出码、关键断言、证据路径、证明范围、剩余缺口。每次故障报告单独留存，固定文件名可能被下一次覆盖。

<!-- tests-begin {"tests":"OutboxIntegrationTest#eventInsertFailureRollsBackAlreadyInsertedMessageAndSequence,OutboxDispatchCapacityTest"} -->
### 本轮定向测试命令

先预览，再实际执行；两个命令按顺序分别运行。Preview不会启动服务或执行测试，实际命令会使用隔离测试库并留下报告。范围与断言按上文解释。

```powershell
Set-Location 'D:\CodexWork\chat-system'
powershell -NoProfile -ExecutionPolicy Bypass -File .\docs\study\tools\run-focused-tests.ps1 -Tests "OutboxIntegrationTest#eventInsertFailureRollsBackAlreadyInsertedMessageAndSequence,OutboxDispatchCapacityTest" -Preview
```

预览路径与选择正确后运行：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\docs\study\tools\run-focused-tests.ps1 -Tests "OutboxIntegrationTest#eventInsertFailureRollsBackAlreadyInsertedMessageAndSequence,OutboxDispatchCapacityTest"
```

本次结果查看命令最后打印的Evidence目录，读取其中run.json与Surefire报告。没有实际运行成功时，在进度中写“待实操”。
<!-- tests-end -->

## 闭卷检查

必须说明测试证明与未证明的内容。

1. 使用JUnit就一定是单元测试吗？本项目怎样区分层次？
2. verify(mock).claim一次能否证明真实数据库抢占正确？
3. 模拟注入与停止真实服务各有什么用途？
4. Broker故障脚本恢复是否全自动HA？
5. 只Preview、0 tests或旧Surefire报告能否写成本轮通过？

## 参考答案

1. 测试层次不能由是否使用JUnit判断；真实随机HTTP、SQL、Redis分别有不同范围。
2. verify(mock).claim一次不证明SQL领取互斥，后者要实际数据库竞争断言。
3. 模拟注入能稳定制造特定窗口，真实停服务能补外部恢复证据，两者互补。
4. Broker故障本脚本含FAILED人工重放，不能称自动HA。
5. 0 tests、跳过、旧报告或只Preview都不足以写“本轮通过”。

## 验收标准

- [ ] 覆盖矩阵至少六行，方法与层次不混用。
- [ ] 能独立解释三个测试的AAA和证明边界。
- [ ] 有自己的定向/回归结果与完整退出码。
- [ ] 做过故障预测、实际报告和恢复检查；未执行则保持待实操。
- [ ] 能复述一个失败排查过程，不只展示PASS截图。

## 面试表达

“我按风险组合测试：单元验证并发控制协议，真实SQL/Redis验证约束与原子行为，真实Netty和双网关脚本验证网络链路，浏览器验证交互，再用停止组件的故障实验验证恢复；每份报告明确模拟范围和未覆盖边界。”

下一轮：[第14轮：性能与P99](D:/CodexWork/chat-system/docs/study/guided/round-14.md)。
