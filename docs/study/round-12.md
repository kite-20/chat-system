# 第12轮：部署、配置、日志与单消息诊断

**先读[本轮详细源码带读](D:/CodexWork/chat-system/docs/study/guided/round-12.md)。本文保留作提纲。**

前置：第11轮。建议2-4小时。

## 目标

能解释本机完整环境，知道当前运行配置从哪来，并沿着一条消息的编号排查保存、发布、消费与转发。

## 本轮材料

- 必读：[README](D:/CodexWork/chat-system/README.md)、[multi-gateway](D:/CodexWork/chat-system/docs/multi-gateway.md)、[operations](D:/CodexWork/chat-system/docs/operations.md)、[environment-recovery](D:/CodexWork/chat-system/docs/environment-recovery.md)。
- 部署：[cluster-compose.yaml](D:/CodexWork/chat-system/deploy/cluster-compose.yaml)、[source-build.yaml](D:/CodexWork/chat-system/deploy/source-build.yaml)、[Nginx配置](D:/CodexWork/chat-system/deploy/cluster/nginx.conf)、[broker.conf](D:/CodexWork/chat-system/deploy/cluster/broker.conf)。
- 配置：[application.properties](D:/CodexWork/chat-system/backend/src/main/resources/application.properties)、[application-local.properties](D:/CodexWork/chat-system/backend/src/main/resources/application-local.properties)、[start-local.mjs](D:/CodexWork/chat-system/scripts/start-local.mjs)、[cluster-env.ps1](D:/CodexWork/chat-system/scripts/cluster-env.ps1)。
- 诊断：[diagnose.mjs](D:/CodexWork/chat-system/scripts/diagnose.mjs)、[MetricsController](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/health/MetricsController.java)、[OperationsAccess](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/health/OperationsAccess.java)、[PipelineTimings](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/health/PipelineTimings.java)、[ChannelDiagnostics](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/chat/ChannelDiagnostics.java)。
- 官方O10；非容器手动启动只在需要时读manual-deployment。

## 先理解

容器不是新业务模块。gateway-a/b是同一Java应用的两个进程，共享MySQL/Redis/MQ，连接和本地队列各自独立。Compose里的mysql:3306是容器内地址；Windows观察业务库用3308，Java回归库用3307，不能混用。

列出当前默认端口：页面5190；A为HTTP8180/WS8181；B为8280/8281；业务Redis6381。端口可被配置覆盖，要检查脚本实际输出。MySQL数据与MQ store在卷里，普通stop不删卷；Redis配置未开启持久化，不承载唯一历史。

配置不能只搜Java中的默认值。以发布线程为例：Java/properties普通默认4，当前集群环境变量APP_OUTBOX_PUBLISHER_THREADS=12。把实际Compose值、应用默认、运行指标三者核对；旧文档中出现8不代表当前运行值。

运维metrics同时需要有效登录会话和独立运维令牌。只有普通登录、或者只有令牌都不够；当前没有额外的管理员角色判定。diagnose会临时登录，读两个节点后退出；trace通过消息主键关联事件和审计，不需要读取正文。

指标是计数或采样，日志是离散事件，SQL审计是持久链路证据。单次队列长度为0不能证明全程没有积压；近期2048样本的阶段P99不能替代完整压测P99。INFO日常运行，DEBUG适合短时追踪；切日志脚本会重建网关，并非纯读取。

## 操作步骤

1. 画浏览器→Nginx→两个Java进程→MySQL/Redis/MQ的部署图，写主机端口、容器端口、卷、本地数据结构。
2. 从Nginx找到API和WS转发，解释HTTP请求分到不同节点为何仍能识别登录，WS连接建立后归属哪个进程。
3. 做配置表至少8行：数据库地址、路由节点、发布线程、消费线程、连接池、连接上限、限流容量、允许Origin。标明默认来源、Compose覆盖和可观察指标。
4. 按命令手册启动，发送一条带唯一标记的消息，在WebSocket帧取得messages.id。执行`node scripts/diagnose.mjs trace 消息ID`，记录保存、发布尝试、发布确认、消费处理，区分数据缺失与正常异步延迟。
5. 执行`node scripts/diagnose.mjs metrics`，挑出连接数、Outbox积压、relay队列、SQL池、限流计数各一项，解释单位与局限。笔记不保存令牌或Cookie。
6. 运行 `-Tests "MetricsAccessIntegrationTest,OperationsAccessTest"`，指出仅登录、错令牌、仅令牌、有效登录配正确令牌的断言。
7. 假设收到投诉“已保存但对方没出现”，写排查顺序：是否提交→Outbox→MQ审计→网关与订阅→权限→客户端补齐。不先重启所有服务。
8. 阅读故障恢复文档的正常停止与恢复步骤。本轮不必执行verify-diagnostics；它会改变日志级别并重启网关，留第13轮选做。

## 验收标准

- [ ] 部署图与端口准确，能分清业务库、测试库、主机与容器地址。
- [ ] 配置表能解释实际发布线程为何是12，而不是默认4或历史8。
- [ ] 有一条自己发送消息的trace记录和双节点metrics观察。
- [ ] 运维权限定向测试通过，能解释双重条件和临时登录生命周期。
- [ ] 知道卷、环境文件和源码镜像的关系，能正确停止与恢复。
- [ ] 排查顺序可执行，不把日志、审计、采样或设备ACK混为一类证据。

## 自测题

1. Docker里的mysql:3306与Windows的127.0.0.1:3308是什么关系？
2. 为什么看见Java默认4个发布线程不能断言当前集群也是4个？
3. 普通用户Cookie加一个错误运维令牌，能否读取metrics？
4. trace应输入seq还是messages.id，为什么？
5. 一次metrics显示队列为0，能否证明过去30分钟没有排队？

## 卡住时

先用status确认服务，再看相关一个服务的日志。不要把`.tools/cluster.env`内容贴进笔记或问题；只记录变量名、脱敏错误与端口。可观测性不能替代真实收发，第13轮会把证据连起来。

通过后进入[第13轮](D:/CodexWork/chat-system/docs/study/round-13.md)。
