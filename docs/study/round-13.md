# 第13轮：测试体系、真实故障与证据归档

**先读[本轮详细源码带读](D:/CodexWork/chat-system/docs/study/guided/round-13.md)。本文保留作提纲。**

前置：第12轮。建议3-5小时；本轮会主动停止部分项目服务，应留完整连续时间。

## 目标

能说明各类测试证明了什么、没有证明什么，独立执行全量回归和真实故障恢复，保留可追溯证据。

## 本轮材料

- 必读：[interview-completion](D:/CodexWork/chat-system/docs/interview-completion.md)、[operations](D:/CodexWork/chat-system/docs/operations.md)、[命令手册](D:/CodexWork/chat-system/docs/study/commands.md)第4、5、8节。
- 入口：[check.ps1](D:/CodexWork/chat-system/scripts/check.ps1)、[cluster.mjs](D:/CodexWork/chat-system/frontend/tests/cluster.mjs)、[cluster-ui.mjs](D:/CodexWork/chat-system/frontend/tests/cluster-ui.mjs)、[cluster-operations.mjs](D:/CodexWork/chat-system/frontend/tests/cluster-operations.mjs)、[cluster-faults.mjs](D:/CodexWork/chat-system/frontend/tests/cluster-faults.mjs)。
- 故障恢复：[cluster-outbox.mjs](D:/CodexWork/chat-system/scripts/cluster-outbox.mjs)、[verify-diagnostics.mjs](D:/CodexWork/chat-system/scripts/verify-diagnostics.mjs)。
- 证据目录：[work说明](D:/CodexWork/chat-system/docs/study/work/README.md)。官方O1。

## 先理解

测试名称带Integration不自动说明覆盖范围，应看启动了哪些真实依赖、替代了哪些对象和最终断言。

| 类别 | 本项目例子 | 能证明的范围与缺口 |
| --- | --- | --- |
| 窄范围逻辑/解析测试 | ChatReplyRoutingTest、LocalMessageDeliveryTest | 真实Spring目的地址解析，部分业务被模拟；不证明数据库提交或跨节点网络 |
| 数据库集成 | ChatIntegrationTest、OutboxIntegrationTest | 真实MySQL约束、事务与并发；不等于真实Broker发布 |
| Redis集成 | UserSendLimiterTest、RedisRouteStoreTest | 共享真实Redis的脚本/额度；不等于完整双网关 |
| 实际TCP传输 | NettyTransportIntegrationTest、NettySlowReaderTest | 真端口、升级、帧、慢读隔离；不等于整个浏览器链路 |
| 双网关功能 | test:cluster | 真实服务间收发、定向回复与补齐；不测极限容量 |
| 浏览器 | test:cluster-ui | 页面重试、重载、窄屏等；不穷尽缓存存储失败 |
| 运维权限 | test:cluster-operations | 登录和令牌组合、响应脱敏；不是全面安全审计 |
| 故障注入 | test:cluster-faults | 真实网关终止、Redis/Broker故障与恢复；不是多机自动高可用 |
| 负载 | test:cluster-load | 给定设备/速率/时长下的完整性与延迟；不是最大吞吐 |
| 静态检查/构建 | 前端build、本学习包校验 | 类型、编译、文档路径与选择存在；不证明功能运行 |

用故障预测表避免“看到输出才解释”：写故障发生在何阶段、已提交消息是否存在、实时是否可能缺、重试保留什么、服务恢复后谁来推进。Broker重试耗尽可进入FAILED，需要人工重放，不能称所有路径自动恢复。Pub/Sub丢通知的恢复依靠SQL补齐。

## 操作步骤

1. 为鉴权、消息事务、幂等、Outbox、跨网关、补齐、ACK、限流、慢连接各填一行覆盖矩阵：正常例、反例、真实依赖、断言、仍有缺口。至少9行，不只抄类名。
2. 运行`scripts/check.ps1`，保存命令退出结果、Surefire报告、独立数据库名和前端构建结果。原始132项是既有记录；本轮实际数量按报告填写。
3. 从当前源码重建完整环境，顺序执行`test:cluster`、`test:cluster-operations`、`test:cluster-ui`。每次结束后立即复制结果，避免固定文件名覆盖。
4. 执行前填三行故障预测：网关B进程终止、Redis停机、Broker停机。不要自行扩展成删除卷或破坏数据库。
5. 阅读cluster-faults脚本的停止、观察、恢复、FAILED重放和finally。再按手册运行`test:cluster-faults`；这是真实故障，不要同时演示或压测。
6. 核对故障期间返回码、SQL消息是否存在、实时与补齐分开计数。指出Broker恢复后哪些事件自动重试、哪些执行人工FAILED replay；记录实际结果，不按预测改写。
7. 再运行`test:cluster`确认环境恢复，保留恢复后的第二份报告。故障脚本意外中断时先启动本项目再验收，不只看容器处于running。
8. 每次使用新证据目录，例如`study/work/evidence/round-13-自己的时间/`。复制报告并写manifest：相对文件名、运行日期、入口、退出码、配置、源码版本/哈希。不要将整个含凭据的.tools目录打包。
9. 选做：执行verify-diagnostics，观察DEBUG追踪与恢复INFO；它会重建网关。将该报告与纯只读trace区分，不作为每次学习的必做项。

## 验收标准

- [ ] 覆盖矩阵不少于9行，至少明确3类“测试通过仍不能说明”的边界。
- [ ] 本轮全量Java回归与前端构建成功，报告来自本次运行。
- [ ] 双网关功能、运维和UI检查留有独立归档，解释真实与模拟范围。
- [ ] 故障预测先于实验；真实故障报告与恢复后功能检查成功。
- [ ] 正确说明FAILED人工重放、Pub/Sub丢失与幂等去重。
- [ ] 能展示一条失败断言时如何定位预期/实际/依赖/清理，而非单纯重跑碰成功。

本轮若依赖不可用，保留“待实操/失败”，先解决环境后再过关；读历史成功报告不能代替自己的故障实验。

## 自测题

1. 用mock替换了MQ发布器的数据库测试，能否证明真实Broker恢复正常？
2. `check.ps1`的Java结果JSON为PASS，前端构建是否必然通过？
3. Broker故障后所有Outbox都会无限自动重试吗？
4. SQL补齐收齐，是否能将实时设备缺帧的负载报告改为成功？
5. 故障后容器都running，为什么还要再次做功能检查？

## 卡住时

按失败的最小层排查：编译错误先修编译；连不上测试库先看3307；断言失败保留本次XML与库名；集群失败保存对应JSON和相关节点日志。不要用业务库清空数据，也不要把旧成功文件复制成新结果。

通过后进入[第14轮](D:/CodexWork/chat-system/docs/study/round-14.md)。
