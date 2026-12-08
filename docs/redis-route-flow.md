# Redis 连接登记：从 Java 基础理解

本轮仍只有一个 Java 进程和 Spring WebSocket。Redis 参与选择候选连接，不承担登录验证、消息存储、设备 ACK 或跨节点转发。

## 四种不同的事实

| 数据 | 负责什么 | 存在不代表什么 |
| --- | --- | --- |
| MySQL devices | 用户关联的随机浏览器设备、撤销状态 | 不代表浏览器此刻在线 |
| MySQL login_sessions | 设备本次登录的有效期、撤销及缓存范围 | 不代表已有 WebSocket |
| Java WebSocketSession | 本进程实际建立的传输连接；一个设备可有多个标签连接 | isOpen 也不能证明下一帧会到达浏览器 |
| Redis connection record | 连接所在节点/进程、设备和公开登录实例的可重建索引 | 不授权，不代表已送达或已读 |

Cookie/票据只用于原鉴权流程；Redis 中不写密码、Cookie、票据，也不写 sessionHash。loginId 是已有的公开 browser_state_id，不是认证凭证。MySQL 继续验证本次登录与设备是否有效。

消息已保存是 MySQL 事务提交；MQ 消费完成是本轮处理完成；WebSocket 入队只是准备发送；设备 ACK 是客户端报告已持久处理的连续范围；用户已读是另一个尚未实现的产品行为。

## 一次连接与一次消息

1. 页面登录仍走 `AuthController → AuthService → devices/login_sessions`。同设备的新登录轮换仍沿用原规则，多设备相互独立。
2. 页面申请一次性票据，建立 `/ws`。`ChatSocketAuthorization.preSend(CONNECT)` 消费票据、从服务器取得身份并执行 `requireActive`，然后将 Principal 放入本地连接表。
3. `ConnectionRegistry.connected` 仅接收公开字段，以及一个留在 Java 内存的有效性检查函数。Redis 网络操作在独立单线程执行，连接握手不等待 Redis。字段与完整 JSON 在本次连接存续期不变。
4. 后台约每 10 秒重新核验本地传输和 MySQL 登录。`renew.lua` 比较原完整记录后续期；记录缺失时，只有实际仍有效的本地连接才能通过 `register.lua` 重建。没有为每条消息写设备活动时间或续期。
5. 页面发送沿原 `ChatSocketController → ChatService`，同一个 MySQL 事务保存消息与 Outbox，提交后回复 SAVED。Redis 操作不进入消息保存事务。
6. 原 Outbox 任务发布 MQ，只有 SEND_OK 才标 PUBLISHED；原消费者查回 MySQL 的真实消息，再调用 `OutboxPublisher.publish`。没有新增第二条正常广播路径。
7. `authorizedOnlineUsers` 调用 `ConnectionRegistry.candidates`，用 `select.lua` 读取本进程尚未到期且实际有记录的索引项，再补入所有本地连接编号。LinkedHashSet 合并，每个编号一次，索引缺失不能漏掉真实连接。
8. 将候选编号取回本地 Principal 和实际 transport，检查 isOpen，再用 MySQL 检查当前登录/设备/群状态/成员/本次 joined_seq。最终按用户名去重，通过原 Spring 私有队列向其有效连接投递。
9. 原出站拦截器在入队和真正处理之前再次检查登录和消息可见范围。这保留了排队期间撤权的防线。浏览器继续按消息 ID 去重，IndexedDB 提交后才发设备 ACK。

Redis 的参与点是第 7 步；本轮故意保留本地完整补集，因此不宣称减少了授权 SQL、提高了吞吐，或完成了多节点路由。索引只给候选，本地连接与权限核实不能省。

## 键与所有权

```text
chujian:chat:route:v1:<nodeId>:<processInstance>:conn:<connectionId>
  STRING，公开字段 JSON，TTL 45000ms

chujian:chat:route:v1:<nodeId>:<processInstance>:connections
  ZSET，member=完整连接键，score=Redis服务器时间+TTL
  TTL 90000ms
```

公开字段为 userId、deviceId、loginId、connectionId、nodeId、processInstance、connectedAt。节点默认 local-1；进程每次启动随机 UUID；连接编号来自 Spring 的独立 WebSocket session ID。

- 连接编号区分同一设备的不同标签和每次重连。按 deviceId 删除全部登记会误删同设备其他标签，因此正常关闭只处理当前连接键。
- 进程实例区分相同 nodeId 的先后两次 Java 启动。旧进程不能操作新进程命名空间。
- 条件更新在 Redis 中原子比较完整 JSON；即使错误地把旧请求送到新键，值不匹配也返回 0。续期只操作已经存在的原记录，不能复活已删除记录。
- 本地连接失效标记只允许从有效变为失效，不用较早的检查结果重新启用。关闭与续期可能短暂交错，但只涉及其自身唯一键；最终清理或 TTL 兜底，最终推送仍重新鉴权。

`register.lua/renew.lua/remove.lua` 为同一次 Lua 执行更新记录和索引。Redis 的原子脚本不等于 MySQL 事务，也不等于客户端设备已收到。`select.lua` 每次最多检查1000个索引候选，余下仍通过本地补集覆盖；不是容量或压测承诺。

## 故障与重建

Jedis 6.0.0 使用普通阻塞 socket，每次短连接，连接与读取分别150ms，无池等待、无限离线队列或隐藏重试。失败后全局跳过 Redis 访问约2秒，使用本地完整候选。不同消费线程可能在同时失败之前各执行一次有界访问；不声称所有请求的总耗时严格等于150ms。

登记/续期/删除与消息事务隔离。Redis 停机、读超时、过期、被精确删除或索引落后，不影响消息事实存储；有权限的当前连接仍由本地补集选择。遗留或伪造登记没有对应本地连接，或者 MySQL 权限已失效，不能获得推送。

Redis 恢复后，下一次后台扫描依据实际连接与登录重新登记。服务重启丢失全部登记是允许的，不能据此重置 MySQL 或要求全员重新登录。正常关闭及时请求清理；Java 崩溃无法执行清理，记录45秒内自然过期，索引90秒内过期。Redis 本机故障检查使用加速TTL6秒/续期1秒，生产默认仍45/10秒。

本地 `.tools/run/route-status.json` 记录节点、进程、公开连接、降级/重建状态、索引/本地补集/过期候选计数及上次失败耗时，无凭证。`node scripts/inspect-routes.mjs` 只读扫描项目前缀，显示实际 PTTL 和记录。诊断文件是带 checkedAt 的快照：Java 停止后它也会变旧，不能把旧 HEALTHY 当作当前服务存活。

## 版本与官方核对

- Spring Boot 保持3.5.16，JDK保持21.0.13+9。Boot BOM 管理 Jedis6.0.0、commons-pool2 2.12.1、SLF4J2.0.18。项目直接使用 Jedis，不引入 Spring Data Redis/Lettuce，不新增 Netty 网关。
- RocketMQ SDK/服务保持5.3.2；依赖树和最终JAR核对原MQ使用的Netty4.1.135.Final未被切换。依赖下载只是准备，实际共存测试另有证据。
- 固定官方镜像 `redis:7.4.7-alpine@sha256:02f2cc4882f8bf87c79a220ac958f58c700bdec0dfb9b9ea61b62fb0e8f1bfcf`，独立Compose项目 chujian-chat-redis、127.0.0.1:6380；Redis数据上限64MB、容器128MB/0.5CPU。Redis不持久化，无消息/ACK数据卷，/data为临时内存目录。
- 版本兼容表、命令与构造参数参考以下固定版本官方资料；版本标签核验和实际运行共同作为兼容依据，滚动分支资料不代替精确版本源码。

官方来源：

- https://github.com/redis/jedis/blob/v6.0.0/README.md
- https://github.com/redis/jedis/blob/v6.0.0/src/main/java/redis/clients/jedis/Jedis.java
- https://github.com/redis/redis/blob/7.4.7/00-RELEASENOTES
- https://github.com/redis/redis/blob/7.4.7/src/version.h
- 项目已缓存的 Spring Boot 3.5.16 dependencies POM 与 `.tools/stage7c-dependencies.log`。

## 距离多节点还缺什么

当前消费者只能访问本进程真实连接。未来还需节点发现/存活、跨节点事件转发、目标节点确认与重试、进程实例 fencing、消费者组与扇出策略、目标节点再次鉴权、慢连接隔离，以及真实双节点故障测试。不能直接启动第二个相同 CLUSTERING 消费者就认为所有节点设备都能收到：同组事件只交给其中一个消费者，另一个节点的本地连接没有收到转发。

MySQL 的账号、好友、设备、登录、群成员版本、消息、Outbox、MQ审计与设备ACK必须保留；MQ持久待消费数据仍按7B配置保留。Redis登记和Java内存索引都能重建，不能拿它们替代上述事实数据。
