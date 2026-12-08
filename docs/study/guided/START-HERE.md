# 从这里开始：16轮详细源码带读

2026-12-07。正式工程：`D:\CodexWork\chat-system`。这一套是逐轮教材，原来的轮次文档保留作提纲。你不用先通读代码，也不用拿题库反推知识点。

## 怎样使用这套教材

把讲义和编辑器并排打开。每到一个“停靠点”，点击源码行号链接，只看该段和文中指定的后续方法。先读讲义中的解释，再回源码说出每个变量的意思；不要一开始就追进Spring、Netty和MyBatis依赖源码。

一轮可以分成三次：第一次读概念和源码，第二次做手算与实操，第三次闭卷验收。原计划的46—72小时只能作为基础估计；需要补Java/SQL时，允许每轮多用几次。重点在能独立解释和操作。

每轮都有：目标、先修概念、至少三个带真实源码摘录的停靠点、具体数据演算、分步骤练习、测试方法与证明边界、5道闭卷检查及对应答案、可检查的验收标准和面试表达。**文中的“参考答案”用于做完后核对，不算你的学习记录。**

现在只阅读，无需启动Docker。到标为“实操”的步骤再启动；启动、测试、故障和压测不要同时运行。本次交付只检查教材和源码对应关系，没有替你运行实操、修改业务或勾选进度。

## 逐轮教材

| 轮次 | 详细讲义 | 本轮产出 |
| --- | --- | --- |
| 00 | [运行体验：浏览器到两个网关](D:/CodexWork/chat-system/docs/study/guided/round-00.md) | 亲自演示、部署草图、启停记录 |
| 01 | [Java结构：跟完第一条HTTP请求](D:/CodexWork/chat-system/docs/study/guided/round-01.md) | 方法调用图、真实HTTP测试解释 |
| 02 | [数据模型：用具体记录读懂SQL](D:/CodexWork/chat-system/docs/study/guided/round-02.md) | 编号表、表关系、索引与查询推演 |
| 03 | [身份：从登录到撤销设备](D:/CodexWork/chat-system/docs/study/guided/round-03.md) | 身份生命周期、权限矩阵、撤销验证 |
| 04 | [业务：好友、建群和成员边界](D:/CodexWork/chat-system/docs/study/guided/round-04.md) | 好友状态机、入群/重入群演算 |
| 05 | [连接：WebSocket、STOMP和Netty线程](D:/CodexWork/chat-system/docs/study/guided/round-05.md) | 建连时序、线程图、票据验证 |
| 06 | [保存：事务、幂等和会话序号](D:/CodexWork/chat-system/docs/study/guided/round-06.md) | 事务框、并发与重试预测 |
| 07 | [Outbox：租约、抢占、失败和重试](D:/CodexWork/chat-system/docs/study/guided/round-07.md) | 状态机、崩溃窗口、退避演算 |
| 08 | [MQ：发布与消费各确认了什么](D:/CodexWork/chat-system/docs/study/guided/round-08.md) | 确认对照表、重复投递解释 |
| 09 | [路由：另一网关怎样收到消息](D:/CodexWork/chat-system/docs/study/guided/round-09.md) | 双节点投递图、权限与订阅反例 |
| 10 | [恢复：缺口、IndexedDB和设备ACK](D:/CodexWork/chat-system/docs/study/guided/round-10.md) | 三种游标、代次和持久化时序 |
| 11 | [过载：令牌桶、有界队列和慢连接](D:/CodexWork/chat-system/docs/study/guided/round-11.md) | 容量表、手算与资源边界 |
| 12 | [运维：配置、指标和单消息排查](D:/CodexWork/chat-system/docs/study/guided/round-12.md) | 部署图、trace记录、排查树 |
| 13 | [测试：从断言到真实故障](D:/CodexWork/chat-system/docs/study/guided/round-13.md) | 覆盖矩阵、故障预测、自己的报告 |
| 14 | [性能：读懂P99和当前长测](D:/CodexWork/chat-system/docs/study/guided/round-14.md) | 分位数计算、结论边界、对照方案 |
| 15 | [独立改动：带着验收完成一个需求](D:/CodexWork/chat-system/docs/study/guided/round-15.md) | 改动方案、测试证据、结业答辩 |

## 全程共用的材料

- [命令手册](D:/CodexWork/chat-system/docs/study/commands.md)：Docker启停、PowerShell、定向测试、SQL、诊断、故障和轻量压测。讲义不会要求你猜省略的命令。
- [代码覆盖索引](D:/CodexWork/chat-system/docs/study/source-index.md)：正文精讲核心链路；其余Controller、DTO、配置和历史工具在这里找到对应轮次。核心链路学会后再扩读，不能把精讲等同于逐行覆盖整个仓库。
- [学习记录模板](D:/CodexWork/chat-system/docs/study/notes-template.md)和[work目录](D:/CodexWork/chat-system/docs/study/work/README.md)：每轮记录自己的输入、预测、实际、证据和解释。
- [进度表](D:/CodexWork/chat-system/docs/study/progress.md)：仍由你填写。每轮区分“读过”“做过”“验收通过”。
- [技术依据](D:/CodexWork/chat-system/docs/study/guided/REFERENCES.md)：版本相关机制的官方入口，只在对应轮次有疑问时查。
- 学完对应轮次再用[项目100题](D:/CodexWork/chat-system/docs/interview-practice/100-questions-and-answers.md)和[Java100题](D:/CodexWork/chat-system/docs/interview-practice/java-100-questions-and-answers.md)自测；题库不替代这套教材，也不必先背完才能学习。
- [教材静态校验](D:/CodexWork/chat-system/docs/study/guided/verification.json)与[源码摘录清单](D:/CodexWork/chat-system/docs/study/guided/source-snapshot.json)：证明链接、摘录和当前文件对应，不能证明你的学习或系统运行通过。

## 卡住后怎样继续

先看本轮“先补这几个概念”，再用手算数据走一遍。若仍卡住，写“第几轮/哪个停靠点/哪一句不懂/我的理解是什么”，然后直接发到这个聊天。例如：“第06轮停靠点2，我不明白为什么T2必须等T1提交；我以为@Transactional会自动排队。”

验收至少满足：能找到源码、能预测正常/失败/重试三种结果、做过要求的实操、关键边界回答正确。测试因环境失败时记录“待实操”，继续做独立的阅读与手算，之后补测。每四轮做一次串讲，最后一轮按100分量表考核，80分及关键项通过是本学习包的内部目标，不是对面试结果的保证。

**现在打开[第00轮](D:/CodexWork/chat-system/docs/study/guided/round-00.md)，按讲义逐步做。不要先背后面的面试表达。**
