# 第14轮：性能报告、分位数与优化复盘

**先读[本轮详细源码带读](D:/CodexWork/chat-system/docs/study/guided/round-14.md)。本文保留作提纲。**

前置：第13轮。建议3-5小时。30分钟完整长测为选修。

## 目标

能准确解释现有性能证据，运行一次轻量负载，提出有对照、有指标且保留正确性的优化假设。

## 本轮材料

- 必读：[performance-tuning](D:/CodexWork/chat-system/docs/performance-tuning.md)、[case-studies](D:/CodexWork/chat-system/docs/case-studies.md)、[interview-completion](D:/CodexWork/chat-system/docs/interview-completion.md)。
- 当前长测：[result.json](D:/CodexWork/chat-system/docs/evidence/complete/load-2026-12-06T00-31-20-918Z/result.json)；综合报告：[validation-summary.json](D:/CodexWork/chat-system/docs/evidence/interview/validation-summary.json)。
- 负载：[cluster-load.mjs](D:/CodexWork/chat-system/frontend/tests/cluster-load.mjs)、[cluster-client.mjs](D:/CodexWork/chat-system/frontend/tests/cluster-client.mjs)。
- 诊断：[profile-load.mjs](D:/CodexWork/chat-system/scripts/profile-load.mjs)、[analyze-load-stages.mjs](D:/CodexWork/chat-system/scripts/analyze-load-stages.mjs)、[PipelineTimings](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/health/PipelineTimings.java)。
- 统计练习：[load-evidence.test.mjs](D:/CodexWork/chat-system/frontend/tests/load-evidence.test.mjs)。该文件测试旧证据工具的统计/ACK日志/连接覆盖，不等于覆盖当前cluster-load全部算法。
- 指标回归：[DeliveryLatencyRecorderTest](D:/CodexWork/chat-system/backend/src/test/java/com/example/chat/chat/DeliveryLatencyRecorderTest.java)；先解释它统计的设备ACK区间为何不同于实时帧延迟，再按需定向运行。初始化的并发回归[DemoConversationInitializerTest](D:/CodexWork/chat-system/backend/src/test/java/com/example/chat/chat/DemoConversationInitializerTest.java)与case-studies第四例一起复习，已包含在第13轮全量回归中。

## 先理解

nearest-rank算法：将N个样本从小到大排序，P99取第ceil(0.99N)个，数组索引需再减1。100个样本中99个10ms、1个900ms，P99仍为10ms；因此P99不是最大值，也不保证每条低于门槛。必须同时看完整性、P50/P95/P99、最慢值和样本量。

本项目实时延迟从Node调用SEND到该接收设备收到WebSocket帧，按唯一消息/设备对计算；不含浏览器渲染、IndexedDB或持久设备ACK。多设备不能只看汇总P99，每台必须收齐且各自满足门槛。

当前已有完整长测是同机Docker Desktop：500认证设备连接、50发送设备、5接收设备、3接收账号，总100条逻辑消息/秒、1800秒。18万条消息保存，90万次预期设备投递完整；实时P50/P95/P99=205.46/348.60/571.10ms，最慢设备P99=572.00ms。1秒中间目标通过，500ms目标未通过。500不是独立发送用户数，100条/秒不是每个发送者各100条/秒。这不是生产SLA或最大容量结果。

阶段耗时帮助定位，不可把不同阶段P99直接相加。审计插入时间也不是精确事务提交时刻。一次采样队列为0不证明全程无排队；2048近期样本不等于整个1800秒样本。旧短测与新长测存在时长、热度、主机负载等差异，不能把全部差值算为一个修改的收益。

## 操作步骤

1. 手算10个样本`1,2,3,4,5,6,7,8,9,100`的P50/P95/P99，再算上面100样本例子。写出平均值与P99回答的问题差别。
2. 从当前长测报告记录负载、每台设备期望/实际数、连接持续、实际速率、发送错误、门槛与结果。解释为何综合状态不是全部PASS。
3. 从case-studies选一个案例：同用户死锁、回执广播放大、正文展开到空闲连接。写成“现象→假设→证据→修改→回归→代价→结论边界”；找到代码及测试，而非只背数字。
4. 可先运行无服务统计练习，在根目录执行`node --test frontend/tests/load-evidence.test.mjs`，解释其中3个测试。该命令无需Docker。
5. 按命令手册第9节运行20连接/2发送/1接收、总10条/秒、30秒轻量负载。预期300条逻辑消息、300次设备投递。先关闭其他项目测试客户端和演示页面，顺序运行。
6. 归档本轮result.json，记录实际参数、主机环境、样本量、每台P99、完整性及是否达标。即使失败也分析原因，不改门槛或删慢样本。它只说明轻量场景。
7. 设计一个尚未执行的对照实验：只变一个变量，固定版本/数据量/速率/时长，至少重复3轮，记录热身、CPU、SQL池和各队列，预先确定门槛和失败策略。不要为了作业直接调生产参数。
8. 选修：读README长测流程，理解条件后再安排500连接30分钟实验。电脑散热或时间不合适时不必跑；不能将轻量结果冒充500连接证据。

## 验收标准

- [ ] 两组分位数计算正确，能解释P99与最大值、样本量的关系。
- [ ] 当前长测数字、负载角色、计时边界与失败门槛表述准确。
- [ ] 至少完成一个有源码、测试和取舍的真实案例复盘。
- [ ] 有自己轻量负载的归档与分析；失败能如实定位，不虚标性能通过。
- [ ] 形成一份可执行的单变量对照方案，知道不能牺牲持久性和权限换数字。
- [ ] 不把SQL补齐、阶段P99、短测或历史报告替代当前实时验收。

## 自测题

1. 100个样本中99个10ms、1个900ms，nearest-rank的P99和最大值分别是多少？
2. 当前571.10ms是否意味着原定500ms目标已经通过？
3. 500连接是否代表500个不同用户各自以100条/秒发送？
4. 能否把保存到发布P99与发布到消费P99相加得到端到端P99？
5. 将队列扩大后一次短测变快，是否足以证明稳定优化成功？

## 卡住时

报告字段多时先找“参数、计数、延迟、判定”四块；根据负载脚本里的计算和断言解释。若缺帧先分析完整性，不先讨论那份不完整样本上的漂亮P99。已有失败是材料，不必为了好看重跑到一次成功。

通过后进入[第15轮](D:/CodexWork/chat-system/docs/study/round-15.md)。
