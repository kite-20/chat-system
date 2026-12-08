# 第14轮：从代码和样本读懂P99，再决定怎样优化

前置：第07—13轮。建议3—5小时。阅读历史报告无需启动Docker；轻量实验与长测分开安排。

## 本轮目标

能手算项目实际使用的分位数算法；说明计时起止、去重与每设备口径；正确解读当前长测；写一个有回报评估的对照实验方案。

## 先补这几个概念

P50/P95/P99是样本分布位置，不是三种独立测速方式。先定义测的是哪一段、哪些样本，再谈分位数；单说“8.09秒”无法判断是平均、最大值、P50还是P99。

本脚本用nearest-rank：升序排序后取第ceil(n×p)个，代码数组从0计数所以减1。P99不是“99%的请求平均耗时”，也不是绝对最大值。不同工具算法可能略有不同，比较时写明口径。

成功样本的漂亮分位数不能掩盖未送达；需要同时检查保存完整、每设备实时完整、连接稳定、实际发送速率和延迟目标。HTTP补齐得到的数据不能补进实时到达统计。

## 源码带读

### 停靠点1：一条延迟样本怎样形成

<!-- source-begin {"file":"frontend/tests/cluster-load.mjs","start":"const quantile =","lines":17} -->
[打开 cluster-load.mjs 第 34 行](D:/CodexWork/chat-system/frontend/tests/cluster-load.mjs:34)。以下为当前源码原文节选；看不全的方法请在源文件继续读，摘录不作为独立可编译代码。

```javascript
const quantile = (data, p) => data.length ? [...data].sort((a, b) => a - b)[Math.min(data.length - 1, Math.ceil(data.length * p) - 1)] : null
const onMessage = index => message => {
  const sent = starts.get(message.clientMessageId)
  if (sent === undefined || byReceiver[index].has(message.clientMessageId)) return
  byReceiver[index].add(message.clientMessageId)
  receivedIds.add(message.clientMessageId)
  const elapsed = performance.now() - sent
  deliveryMs.push(elapsed)
  receiverLatency[index].push(elapsed)
}
const onReceipt = receipt => {
  if (receiptIds.has(receipt.clientMessageId)) return
  receiptIds.add(receipt.clientMessageId)
  const sent = starts.get(receipt.clientMessageId)
  if (sent !== undefined) receiptMs.push(performance.now() - sent)
}
async function open(user, node, options) {
```
<!-- source-end -->

starts按clientMessageId记发送时间。onMessage先排除本次负载以外消息，再用每设备Set过滤重复；elapsed=performance.now−sent，同时加入总体与该设备样本。receipt则是另一组保存回执延迟。

所以五个接收设备得到同一条业务消息，会形成五个“消息×设备”的实时延迟样本。总体P99按这些样本合并，不能替代最慢设备P99。

### 停靠点2：发送时间在什么时候记

<!-- source-begin {"file":"frontend/tests/cluster-load.mjs","start":"  for (let i = 0; i < total; i++)","lines":19} -->
[打开 cluster-load.mjs 第 101 行](D:/CodexWork/chat-system/frontend/tests/cluster-load.mjs:101)。以下为当前源码原文节选；看不全的方法请在源文件继续读，摘录不作为独立可编译代码。

```javascript
  for (let i = 0; i < total; i++) {
    const wait = start + i * 1000 / rate - performance.now()
    if (wait > 0) await sleep(wait)
    const id = randomUUID()
    starts.set(id, performance.now())
    const index = i % senderCount
    senders[index].send(conversations[index].id, `${run} ${i}`, id)
    generated++
    peakPending = Math.max(peakPending, generated - receiptCount())
    if (performance.now() - start >= nextSample) {
      nextSample += Math.min(30000, Math.max(5000, seconds * 200))
      const pair = await Promise.all([sender.api('metrics'), receiver.api('metrics')])
      const sample = { elapsedSeconds: (performance.now() - start) / 1000, generated,
        receipts: receiptCount(), realTimeUnique: receivedIds.size,
        receiverCounts: byReceiver.map(ids => ids.size), metrics: pair }
      samples.push(sample)
      console.log(JSON.stringify({ elapsedSeconds: Math.floor(sample.elapsedSeconds), generated,
        receipts: sample.receipts, received: sample.realTimeUnique, p99Ms: quantile(deliveryMs, 0.99) }))
    }
```
<!-- source-end -->

按目标时刻等待，创建编号，在调用send前记时间，轮流分给发送设备。它不是每个发送者都各自100条/秒，而是所有发送者合计rate。Node事件循环阻塞或同步采样可能影响实际速率，所以后面还校验actualSendRate。

计时从本机Node客户端SEND到该接收设备的WebSocket帧回调，涵盖中间链路；不含浏览器渲染、IndexedDB提交与设备持久化ACK，不应改名为“用户看到消息P99”。

### 停靠点3：先统计实时，再做SQL补齐

<!-- source-begin {"file":"frontend/tests/cluster-load.mjs","start":"  // Measure realtime before sync;","lines":20} -->
[打开 cluster-load.mjs 第 125 行](D:/CodexWork/chat-system/frontend/tests/cluster-load.mjs:125)。以下为当前源码原文节选；看不全的方法请在源文件继续读，摘录不作为独立可编译代码。

```javascript
  // Measure realtime before sync; a recovered missing notification must not be labelled realtime.
  const drainStarted = performance.now()
  await until(() => byReceiver.every(ids => ids.size === total), 60000, 'realtime drain for every receiver').catch(() => {})
  const realtimeDrainSeconds = (performance.now() - drainStarted) / 1000
  const realtimeBeforeSync = receivedIds.size
  const receiverCountsBeforeSync = byReceiver.map(ids => ids.size)
  const deviceDeliveries = receiverCountsBeforeSync.reduce((sum, count) => sum + count, 0)
  const recovered = { messages: [], pages: 0 }
  for (const conversation of conversations) {
    const page = await receiver.sync(conversation, '0')
    recovered.messages.push(...page.messages)
    recovered.pages += page.pages
  }
  const expected = new Set(starts.keys())
  const saved = recovered.messages.filter(m => expected.has(m.clientMessageId))
  const savedUnique = new Set(saved.map(m => m.clientMessageId)).size
  disconnected = clients.filter(client => !client.client.connected).length
  const final = await Promise.all([sender.api('metrics'), receiver.api('metrics')])
  const actualSendRate = generated / sendDurationSeconds
  const receiverP99Ms = receiverLatency.map(values => quantile(values, 0.99))
```
<!-- source-end -->

等待实时排空后立即记录每设备数量，再HTTP sync查实际保存。这样能区分“保存了但实时漏通知”“实时完整”“后续补齐才恢复”。若先同步再统计，可能把恢复伪装成实时送达。

### 停靠点4：为什么总体样本好看还可能FAIL

<!-- source-begin {"file":"frontend/tests/cluster-load.mjs","start":"  const criteria = {","lines":12} -->
[打开 cluster-load.mjs 第 145 行](D:/CodexWork/chat-system/frontend/tests/cluster-load.mjs:145)。以下为当前源码原文节选；看不全的方法请在源文件继续读，摘录不作为独立可编译代码。

```javascript
  const criteria = {
    allSendsSaved: savedUnique === total && receiptCount() === total && errorCount() === 0,
    allRealtimeDelivered: receiverCountsBeforeSync.every(count => count === total),
    connectionsSustained: disconnected === 0
      && final.reduce((sum, m) => sum + m.authenticatedConnections, 0) === connections
      && samples.every(s => s.metrics.reduce((sum, m) => sum + m.authenticatedConnections, 0) === connections),
    rateWithinFivePercent: Math.abs(actualSendRate - rate) / rate <= 0.05,
    ...(latencyTargetMs ? { realtimeLatencyTarget: receiverP99Ms.every(value => value !== null && value <= latencyTargetMs) } : {}),
  }
  result = {
    status: Object.values(criteria).every(Boolean) ? 'PASS' : 'FAIL', criteria,
    startedWith: connections, activeConnectionsAtEnd: clients.length - disconnected, connectionsByGateway: initial.map(m => m.authenticatedConnections),
```
<!-- source-end -->

保存、实时、连接、速率都要满足；若设置latencyTargetMs，则每一个接收设备P99都必须≤目标。status取所有criteria的合取。失败时脚本设非零退出并保留result.json，不用人为把FAIL改成PASS。

### 停靠点5：阶段P99能不能直接相加

<!-- source-begin {"file":"java/health/PipelineTimings.java","start":"        private final long[] recent = new long[2048];","lines":21} -->
[打开 PipelineTimings.java 第 29 行](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/health/PipelineTimings.java:29)。以下为当前源码原文节选；看不全的方法请在源文件继续读，摘录不作为独立可编译代码。

```java
        private final long[] recent = new long[2048];
        private long count, max;
        synchronized void record(long nanos) {
            recent[(int)(count % recent.length)] = nanos;
            count++;
            max = Math.max(max, nanos);
        }
        synchronized Map<String, Object> snapshot() {
            int size = (int)Math.min(count, recent.length);
            long[] sorted = Arrays.copyOf(recent, size);
            Arrays.sort(sorted);
            return Map.of("count", count, "recentSamples", size, "recentCapacity", recent.length,
                    "p50RecentMs", percentile(sorted, .50), "p95RecentMs", percentile(sorted, .95),
                    "p99RecentMs", percentile(sorted, .99), "maxMs", max / 1_000_000.0);
        }
        private double percentile(long[] sorted, double p) {
            return sorted.length == 0 ? 0 : sorted[(int)Math.ceil(sorted.length * p) - 1] / 1_000_000.0;
        }
    }
}

```
<!-- source-end -->

每进程保留最近2048样本的环形数组，count是累计，max是累计最大，pXXRecent是最近窗口。与负载客户端全程样本不同。MQ_CONSUME还包含本地投递/relay等子阶段，存在嵌套；把各阶段P99相加既混窗口也混样本与重复计时，不能得到端到端P99。

Java知识：synchronized保护写入及复制窗口；取快照排序副本，避免把正在记录的数组直接排序打乱环形语义。这个轻量诊断不是完整分布式追踪系统。

## 手算一遍

样本为10、20、30、40、50、60、70、80、90、900ms，n=10：

- P50第ceil(10×0.5)=5个，为50ms。
- P95第10个，为900ms；P99同样第10个，也是900ms。
- 平均值135ms；最大900ms。四个数字不能混称。

小样本P99接近最大值，无法据此稳定描述大负载。再算20个样本时P95是第19个，P99是第20个。

读当前[长测result.json](D:/CodexWork/chat-system/docs/evidence/complete/load-2026-12-06T00-31-20-918Z/result.json)，这是**2026-12-06既有证据，本次教材制作没有重测**：

| 条件或结果 | 数据 |
| --- | --- |
| 环境 | 同一台电脑Docker Desktop，双网关，单MySQL/Redis/Broker |
| 连接 | 500个认证设备连接；50发送、5接收，其余空闲 |
| 接收账号 | 3个账号分布在5个接收设备 |
| 负载 | 合计100条逻辑消息/秒，1800秒 |
| 完整性 | 保存180000条，5设备合计900000次实时投递 |
| 全部设备样本P50/P95/P99 | 205.46 / 348.60 / 571.10ms |
| 最慢设备P99 | 572.00ms |
| 整体status | FAIL：配置的500ms延迟目标未过，其余四项过 |

若用1秒作阶段目标，这份数据的各设备P99都低于1秒；但不能因此改原报告状态。1秒/500ms是本项目的学习与优化目标，不是行业统一SLA。

## 动手练习

1. 不开服务先运行只读报告工具：

```powershell
Set-Location 'D:\CodexWork\chat-system'
node docs/study/guided/tools/inspect-load.mjs
```

它只读取现有JSON并输出少量关键字段，不启动负载。用结果核对上表。

2. 写出500连接、50发送、100条/秒、5接收的含义，算180000×5=900000；解释为何不是500个活跃发言用户。
3. 定位报告中criteria失败项，写“完整性通过，500ms延迟门槛未通过”，而不是“全部通过”或“系统不可用”。
4. 读[复盘](D:/CodexWork/chat-system/docs/case-studies.md)和[性能记录](D:/CodexWork/chat-system/docs/performance-tuning.md)，每个优化都填“瓶颈证据→改动→副作用→相同负载结果”。找不到依据的比例不要背。
5. 想做自己的实验时，按[命令手册第9节](D:/CodexWork/chat-system/docs/study/commands.md)运行20连接、2发送、1接收、10条/秒、30秒轻量场景，目标300条/300次投递。只有真实运行后才写自己的数值。
6. 再提出一次对照：保持同硬件、数据规模、部署、发送/接收分布与窗口，只改一个瓶颈参数；比较完整性、各设备P99、CPU/池等待/队列与callerRuns。没有新证据不连续堆参数。

优化决策例：如果OUTBOX_CLAIM与数据库池等待高，先研究领取频率/查询与连接争用；如果本地投递随无订阅连接暴涨，检查目标筛选；如果出站callerRuns高，研究消费与出站压力。每项都要用指标确认，不凭“线程越多越快”。

## 闭卷检查

先说测量定义，再说数值。

1. 只有“8.09秒”能否判断它是P50？还缺哪些信息？
2. 总体P99不错，为何还要逐设备判定？
3. 当前报告为何FAIL？能否为“1秒阶段目标”修改原状态？
4. 近期阶段P99为什么不能相加得到全程端到端P99？
5. 是否越花时间把P99降得越低，面试回报就一定越高？

## 参考答案

1. P99以定义好的样本集合算；只有8.09一个数无法识别统计量。
2. 总体P99不能掩盖慢设备，脚本每设备都判目标。
3. 这份报告FAIL由500ms目标造成，完整性和连接/速率通过，原status应保留。
4. 阶段P99不能相加；最近窗口、全程窗口、嵌套阶段口径不同。
5. 优化不是无限追低：先保正确与可恢复，再看目标、瓶颈和成本。为了几十毫秒引入无法解释的新架构，对面试未必有收益。

## 验收标准

- [ ] 两组nearest-rank手算正确，能区分均值/最大/P99。
- [ ] 能准确说明当前计时端点、样本单位和未测部分。
- [ ] 当前长测条件、完整性与FAIL原因表述正确。
- [ ] 有一份可执行的单变量对照方案；轻量运行有自己的报告或标待实操。
- [ ] 不把同机实验推广为生产容量，不承诺无限优化必然有回报。

## 面试表达

“同机双网关500连接、50发送、5接收设备，以合计100条/秒持续30分钟，18万条保存与90万次实时投递完整，Node SEND到设备帧的P99为571ms；500ms目标未达标。定位时结合阶段窗口与资源等待，不用单个总体P99掩盖完整性或慢设备。”

下一轮：[第15轮：独立改动与结业](D:/CodexWork/chat-system/docs/study/guided/round-15.md)。
