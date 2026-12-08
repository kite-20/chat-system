# 已有文档清单与阅读顺序

**2026-12-07更新：学习主入口为[16轮详细源码带读](D:/CodexWork/chat-system/docs/study/guided/START-HERE.md)。guided下每轮独立成文；原round文档作提纲，题库作学后自测。**

本清单列出当前磁盘上可找到的项目文档，按用途区分。历史阶段说明保留原样，不能与当前双网关运行规则等同。新的学习顺序以START-HERE与round-00至round-15为准。

已有docs顶层Markdown共46份，旧docs/learning顶层共16个文件（含HTML、生成器和校验辅助），另有根目录README和当前任务输出材料。本学习包为本次新增。

## 一、当前有效入口

| 文件 | 什么时候读 | 用途 |
| --- | --- | --- |
| [README.md](D:/CodexWork/chat-system/README.md) | 00起，随时查 | 当前功能、启动、测试和已知边界 |
| [design-baseline.md](D:/CodexWork/chat-system/docs/design-baseline.md) | 00、05-12 | 当前架构、核心数据流、设计取舍和验证边界 |
| [multi-gateway.md](D:/CodexWork/chat-system/docs/multi-gateway.md) | 05、07-09、12 | 双网关、MQ、跨节点与限制；配置以实际Compose为准 |
| [interview-notes.md](D:/CodexWork/chat-system/docs/interview-notes.md) | 各轮后、15 | 面试表达与追问提纲，不作为亲历证明 |
| [interview-completion.md](D:/CodexWork/chat-system/docs/interview-completion.md) | 13-15 | 功能、权限、回归与性能证据的当前结论 |
| [operations.md](D:/CodexWork/chat-system/docs/operations.md) | 08、12-13 | trace、metrics、日志、FAILED处理及其副作用 |
| [case-studies.md](D:/CodexWork/chat-system/docs/case-studies.md) | 06、14-15 | 并发、路由和性能的真实问题复盘 |
| [performance-tuning.md](D:/CodexWork/chat-system/docs/performance-tuning.md) | 14 | 优化过程、历史失败和当前长测；500ms仍未达标 |
| [environment-recovery.md](D:/CodexWork/chat-system/docs/environment-recovery.md) | 00、12 | 本机环境恢复、停止与再启动 |
| [manual-deployment.md](D:/CodexWork/chat-system/docs/manual-deployment.md) | 12选读 | 需要手动部署时查，不替代当前完整环境入口 |
| [resume-checkpoint.md](D:/CodexWork/chat-system/docs/resume-checkpoint.md) | 恢复工作时 | 暂停/续做记录，结合当前状态使用 |

## 二、早期概念流程，按需对照

下列文件适合补概念；端口、路径、部署拓扑、具体状态/字段和最新测试数量均需与当前代码核对。

| 文件 | 内容 | 当前阅读方法 |
| --- | --- | --- |
| [request-flow.md](D:/CodexWork/chat-system/docs/request-flow.md) | HTTP跨层请求 | 先读相应新轮次，再对照概念 |
| [login-flow.md](D:/CodexWork/chat-system/docs/login-flow.md) | 登录凭据和会话 | 先读相应新轮次，再对照概念 |
| [message-flow.md](D:/CodexWork/chat-system/docs/message-flow.md) | 消息发送与保存 | 先读相应新轮次，再对照概念 |
| [friend-flow.md](D:/CodexWork/chat-system/docs/friend-flow.md) | 好友申请与关系 | 先读相应新轮次，再对照概念 |
| [group-flow.md](D:/CodexWork/chat-system/docs/group-flow.md) | 群和成员权限 | 先读相应新轮次，再对照概念 |
| [device-flow.md](D:/CodexWork/chat-system/docs/device-flow.md) | 多设备与撤销 | 先读相应新轮次，再对照概念 |
| [sync-flow.md](D:/CodexWork/chat-system/docs/sync-flow.md) | 序号补齐 | 先读相应新轮次，再对照概念 |
| [cache-flow.md](D:/CodexWork/chat-system/docs/cache-flow.md) | 浏览器缓存隔离 | 先读相应新轮次，再对照概念 |
| [device-ack-flow.md](D:/CodexWork/chat-system/docs/device-ack-flow.md) | 持久设备进度 | 先读相应新轮次，再对照概念 |
| [reliability-flow.md](D:/CodexWork/chat-system/docs/reliability-flow.md) | 可靠性阶段概念 | 先读相应新轮次，再对照概念 |
| [outbox-flow.md](D:/CodexWork/chat-system/docs/outbox-flow.md) | 旧直接投递Outbox，当前出口为MQ | 先读相应新轮次，再对照概念 |
| [rocketmq-flow.md](D:/CodexWork/chat-system/docs/rocketmq-flow.md) | 早期MQ接入，单Java节点拓扑已过时 | 先读相应新轮次，再对照概念 |
| [redis-route-flow.md](D:/CodexWork/chat-system/docs/redis-route-flow.md) | 早期路由登记，当前还需进程目录和节点通知 | 先读相应新轮次，再对照概念 |

## 三、开发阶段与恢复历史

以下逐项保留，适合追溯当时改了什么，不用按文件名再学一套旧路线。它们的成功只对当时范围/版本成立。

| 文件 | 原文标题 | 用途 |
| --- | --- | --- |
| [completion.md](D:/CodexWork/chat-system/docs/completion.md) | 交付与验证记录 | 历史阶段/恢复记录，非当前操作入口 |
| [restore-2026-11-16.md](D:/CodexWork/chat-system/docs/restore-2026-11-16.md) | 第一轮：新电脑恢复与验收 | 历史阶段/恢复记录，非当前操作入口 |
| [round2-netty-2026-11-16.md](D:/CodexWork/chat-system/docs/round2-netty-2026-11-16.md) | 第二轮：Netty 实时连接入口 | 历史阶段/恢复记录，非当前操作入口 |
| [round3-delivery-2026-11-16.md](D:/CodexWork/chat-system/docs/round3-delivery-2026-11-16.md) | 第三轮：慢客户端隔离与 ACK 延迟采集 | 历史阶段/恢复记录，非当前操作入口 |
| [round4-capacity-2026-11-16.md](D:/CodexWork/chat-system/docs/round4-capacity-2026-11-16.md) | 第四轮：整体容量保护与分段延迟 | 历史阶段/恢复记录，非当前操作入口 |
| [round5-docker-2026-11-16.md](D:/CodexWork/chat-system/docs/round5-docker-2026-11-16.md) | 第五轮：完整 Docker 部署 | 历史阶段/恢复记录，非当前操作入口 |
| [round6-load-2026-11-16.md](D:/CodexWork/chat-system/docs/round6-load-2026-11-16.md) | 第六轮：可靠性复验与容量实测 | 历史阶段/恢复记录，非当前操作入口 |
| [round7-capacity-2026-11-16.md](D:/CodexWork/chat-system/docs/round7-capacity-2026-11-16.md) | 第七轮：连接关闭定位与容量复验 | 历史阶段/恢复记录，非当前操作入口 |
| [stage-0-startup.md](D:/CodexWork/chat-system/docs/stage-0-startup.md) | 初见 · 聊天系统 | 历史阶段/恢复记录，非当前操作入口 |
| [stage-0.md](D:/CodexWork/chat-system/docs/stage-0.md) | 聊天系统第 0 阶段验收记录 | 历史阶段/恢复记录，非当前操作入口 |
| [stage-1-startup.md](D:/CodexWork/chat-system/docs/stage-1-startup.md) | 初见 · 聊天系统 | 历史阶段/恢复记录，非当前操作入口 |
| [stage-1.md](D:/CodexWork/chat-system/docs/stage-1.md) | 聊天系统第 1 阶段验收记录 | 历史阶段/恢复记录，非当前操作入口 |
| [stage-2.md](D:/CodexWork/chat-system/docs/stage-2.md) | 聊天系统第 2 阶段验收记录 | 历史阶段/恢复记录，非当前操作入口 |
| [stage-3.md](D:/CodexWork/chat-system/docs/stage-3.md) | 聊天系统第 3 阶段验收记录 | 历史阶段/恢复记录，非当前操作入口 |
| [stage-4a.md](D:/CodexWork/chat-system/docs/stage-4a.md) | 聊天系统第 4A 阶段验收记录 | 历史阶段/恢复记录，非当前操作入口 |
| [stage-4b.md](D:/CodexWork/chat-system/docs/stage-4b.md) | 聊天系统第 4B 阶段验收记录 | 历史阶段/恢复记录，非当前操作入口 |
| [stage-5.md](D:/CodexWork/chat-system/docs/stage-5.md) | 第 5 阶段：断线重连与消息补齐 | 历史阶段/恢复记录，非当前操作入口 |
| [stage-6a.md](D:/CodexWork/chat-system/docs/stage-6a.md) | 第 6A 阶段：设备管理与基础多端同步 | 历史阶段/恢复记录，非当前操作入口 |
| [stage-6b.md](D:/CodexWork/chat-system/docs/stage-6b.md) | 第 6B 阶段：本地消息缓存持久化与刷新恢复 | 历史阶段/恢复记录，非当前操作入口 |
| [stage-6c.md](D:/CodexWork/chat-system/docs/stage-6c.md) | 第6C阶段：设备ACK与服务端同步进度 | 历史阶段/恢复记录，非当前操作入口 |
| [stage-7a.md](D:/CodexWork/chat-system/docs/stage-7a.md) | 第7A阶段：事务Outbox与可靠推送 | 历史阶段/恢复记录，非当前操作入口 |
| [stage-7b.md](D:/CodexWork/chat-system/docs/stage-7b.md) | 第7B阶段：RocketMQ异步投递与消费重试 | 历史阶段/恢复记录，非当前操作入口 |
| [stage-7c.md](D:/CodexWork/chat-system/docs/stage-7c.md) | 第7C阶段：Redis连接登记与路由基础 | 历史阶段/恢复记录，非当前操作入口 |

根目录另有[README-history.md](D:/CodexWork/chat-system/README-history.md)，属于旧总说明。

## 四、旧学习手册与HTML

这些是此前提供的学习材料。HTML和同名Markdown通常是同一内容的两种阅读方式；出现C盘旧路径、5180端口、单Java节点时，以新教程替换操作步骤。

| 文件 | 作用/适用性 |
| --- | --- |
| [build-code-guide.cjs](D:/CodexWork/chat-system/docs/learning/build-code-guide.cjs) | 旧手册的生成/校验工具，不是必读教程 |
| [build-handbook.cjs](D:/CodexWork/chat-system/docs/learning/build-handbook.cjs) | 旧手册的生成/校验工具，不是必读教程 |
| [build-system-design.cjs](D:/CodexWork/chat-system/docs/learning/build-system-design.cjs) | 旧手册的生成/校验工具，不是必读教程 |
| [java-backend-structure-2026-11-18.md](D:/CodexWork/chat-system/docs/learning/java-backend-structure-2026-11-18.md) | Java后端结构补课，适合第01轮选读 |
| [open-and-read-code-2026-11-17.html](D:/CodexWork/chat-system/docs/learning/open-and-read-code-2026-11-17.html) | 打开IDE和读代码的方法；路径需换为D盘 |
| [open-and-read-code-2026-11-17.md](D:/CodexWork/chat-system/docs/learning/open-and-read-code-2026-11-17.md) | 打开IDE和读代码的方法；路径需换为D盘 |
| [open-and-read-code-2026-11-17.sources.json](D:/CodexWork/chat-system/docs/learning/open-and-read-code-2026-11-17.sources.json) | 旧手册来源与版本清单，不是运行配置 |
| [project-handbook-2026-11-17.html](D:/CodexWork/chat-system/docs/learning/project-handbook-2026-11-17.html) | 项目全景旧手册；概念参考，拓扑和运行命令需更新 |
| [project-handbook-2026-11-17.md](D:/CodexWork/chat-system/docs/learning/project-handbook-2026-11-17.md) | 项目全景旧手册；概念参考，拓扑和运行命令需更新 |
| [system-design-explained-2026-11-18.html](D:/CodexWork/chat-system/docs/learning/system-design-explained-2026-11-18.html) | 系统设计解释旧手册；用第05-12轮核对当前实现 |
| [system-design-explained-2026-11-18.md](D:/CodexWork/chat-system/docs/learning/system-design-explained-2026-11-18.md) | 系统设计解释旧手册；用第05-12轮核对当前实现 |
| [system-design-explained-2026-11-18.source.md](D:/CodexWork/chat-system/docs/learning/system-design-explained-2026-11-18.source.md) | 旧HTML生成用源稿，与正式手册重复 |
| [system-design-explained-2026-11-18.sources.json](D:/CodexWork/chat-system/docs/learning/system-design-explained-2026-11-18.sources.json) | 旧手册来源与版本清单，不是运行配置 |
| [verify-code-guide.cjs](D:/CodexWork/chat-system/docs/learning/verify-code-guide.cjs) | 旧手册的生成/校验工具，不是必读教程 |
| [verify-handbook.cjs](D:/CodexWork/chat-system/docs/learning/verify-handbook.cjs) | 旧手册的生成/校验工具，不是必读教程 |
| [verify-system-design.cjs](D:/CodexWork/chat-system/docs/learning/verify-system-design.cjs) | 旧手册的生成/校验工具，不是必读教程 |

旧docs/learning/.qa下另有49个截图、排版PDF和校验产物，用于核对当时文档展示，不是额外的学习教程；无需逐个学习。

## 五、聊天任务中的交付说明

| 文档 | 作用 |
| --- | --- |
| [本轮优化验收说明.md](C:/Users/HW/Documents/Codex/2026-12-05/x20-zhe/outputs/本轮优化验收说明.md) | 优化与最终验证简要结论；当前性能详见performance-tuning |
| [继续任务说明.md](C:/Users/HW/Documents/Codex/2026-12-05/x20-zhe/outputs/继续任务说明.md) | 继续工作入口与状态 |
| [d-drive-migration.md](C:/Users/HW/Documents/Codex/2026-12-05/x20-zhe/outputs/d-drive-migration.md) | C盘到D盘迁移和使用路径 |
| [简历项目写法调研-64份来源-2026-12-06.md](C:/Users/HW/Documents/Codex/2026-12-05/x20-zhe/outputs/简历项目写法调研-64份来源-2026-12-06.md) | 64份简历项目写法来源与摘要；用于写简历，非代码教程 |

chat-system-complete.zip、manifest、verification和sha256是原源码交付与核验文件，不是教学文档；本次没有改写。聊天消息中若有未保存的建议，不能把它称为独立文档。

## 六、本次新增学习包

START-HERE总计划；round-00至15共16份教程；commands命令手册；source-index源码覆盖索引；answers共80题参考答案；references补课入口；notes-template记录模板；progress进度表；work/README证据规则。tools包含定向测试辅助和本学习包静态校验工具。

从[START-HERE](D:/CodexWork/chat-system/docs/study/START-HERE.md)进入，无需先通读上面全部旧文件。
