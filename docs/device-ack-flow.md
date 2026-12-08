# 设备 ACK：从本地提交到服务端确认

第6C阶段记录。第7A已增加事务Outbox后台推送，见[outbox-flow.md](outbox-flow.md)；本文的本地提交/设备ACK协议继续沿用，文中“未新增推送队列”描述的是6C当时边界。

本阶段沿用逐会话消息序号，不使用用户收件箱事件流。阅读本文时可把浏览器 object store 类比成表，把 IndexedDB complete 类比成事务成功通知；它与 Java/MySQL 事务属于两个独立系统。

## 四个不同事实

| 名称 | 代表什么 | 对应位置 |
| --- | --- | --- |
| 消息已保存 | Java 消息事务已写入 MySQL | messages，一条消息一行 |
| 本地缓存已提交 | 当前浏览器消息和连续位置在同一本地事务中成功提交 | IndexedDB conversations 快照 |
| 设备 ACK | 当前登录设备声明已持久处理指定连续批次，Java 已接受该声明 | device_sync_generations.ack_seq |
| 已读 | 用户阅读后单独上报的产品行为 | 本阶段不实现 |

服务器消息已保存不说明收件端已在线；一个设备的 ACK 不说明另一个设备已处理，更不说明人已经阅读。

## 新增关系与兼容

Flyway V6 只新增两张表，不改原表，不删除旧登录、设备或消息。

- `device_sync_generations`：随机 generation 为主键，绑定 user_id、device_id、公开 login_id、conversation_id、membership_version，保存 baseline_seq、ack_seq、active 及时间。不同设备、不同登录、不同成员版本互相隔离。替换时将旧代次标为 inactive 并保留记录。
- `device_sync_batches`：随机 id 为批次编号，绑定 generation、from_seq、to_seq，范围唯一。同一范围反复领取返回同一批次编号，便于响应丢失后重试。批次编号不包含凭证，也不授予权限。
- IndexedDB 的 grants 增加 generation、hasSnapshot；conversations 快照增加 cacheGeneration。原有6B有效快照直接补公开代次字段，保留已加载消息、历史位置、草稿和待确认请求；不升级 IndexedDB 结构版本、不要求退出旧登录。

同设备多标签共享 grants 的代次。本地事务在 scopes/grants/conversations/ui 范围串行；旧页面保留自己见过的成员代次，发现磁盘已换代便不再写入或确认。缺少已建立的快照、校验损坏或整库删除会在下次初始化产生新代次。

## 接口

统一前缀 `/api/conversations/{id}/device-sync`：

| 方法/路径 | 作用 |
| --- | --- |
| GET `?membershipVersion=...` | 查询本登录设备当前代次；未初始化返回204 |
| POST `/initialize` | generation、expectedGeneration、membershipVersion；按比较并交换建立新代次并发放最新一页批次 |
| GET `/batch?generation=...&membershipVersion=...` | 从服务端当前ACK领取下一批，最多50条，返回 batchId/fromSeq/toSeq/messages |
| POST `/ack` | generation、batchId、membershipVersion、throughSeq；只确认指定批次的完整结束位置 |

用户和设备从有效 Cookie 对应会话取得，不从 JSON 的 userId/deviceId 取得。`X-Chat-Login` 防止旧页面借用后来轮换的新 Cookie；公开代次不能替代 Cookie。

## 接收 → 本地提交 → ACK

1. `ChatView.vue` 收到消息，交给 `conversationSync.ts` 按 ID 合并、BigInt(seq) 排序，连续位置只跨过实际存在的序号。
2. `localCache.ts/saveSnapshot()` 在同一事务内检查登录范围和成员代次，合并旧消息，重算连续位置，写入包含 messages/cursor/cacheGeneration 的完整快照。
3. 本地写使用 `{durability:'strict'}` 提示浏览器优先持久性；等整个事务 `complete` 才返回成功。abort/配额错误返回失败，不推进 durableCursor。
4. `ChatView.vue/saveCache()` 在成功后调用 `deviceAck.ts/DeviceAck.confirm()`；另每4秒重试未完成确认，可手动点击“重试设备确认”。
5. ACK 协调器重新通过 `LocalCache.committed()` 读已提交快照，查询服务端代次，必要时初始化，或领取50条批次。它不以页面内存 cursor 作为持久依据。
6. 确认前再次读已提交快照，要求相同代次、本地连续位置达到批次结束，且批次中每条 seq 对应的 messageId 都与磁盘一致。尚未落盘时保留批次等待下一次尝试；内存降级不初始化/提交 ACK。
7. `DeviceSyncController.java` 接受请求，`DeviceSyncService.java/context()` 在事务中先锁有效登录会话，再锁会话序号行，复查设备有效性、会话归属、群有效状态、当前成员版本。
8. `ack()` 要求当前有效代次与请求一致、批次属于该代次、throughSeq 等于批次结束、批次起点不在当前确认位置之后。`DeviceSyncMapper.advance()` 用 GREATEST 更新；事务成功后才返回。

初始化基线由 Java 在会话锁内查询最新50条决定。baseline 以前的历史是有意没有要求下载的范围，不能把 baseline 称为已逐条收取的历史。新代次初始 ack_seq 等于 baseline，只有实际确认最新页后才到页末；空会话没有消息时两者相等。前端不向 Java 任意指定 baseline。

普通 `/sync` 继续负责补齐并把消息交给本地事务；`device-sync/batch` 是 ACK 范围的服务器发放记录，也返回消息供客户端逐条核对。当前会有重复读取，这是学习版为明确可验证边界作出的取舍；未新增推送队列或后台补发服务。

## 确认丢失与进度不一致

**本地领先，服务端落后**：保持本地消息和连续位置；领取从服务端 ACK 开始的批次，与已有磁盘消息核对后确认。ACK 请求尚未到 Java 时数据库位置不变。Java 已提交但响应丢失时，内存保留原 batchId，再次提交；若期间别的标签已确认更远，响应返回当前较大进度，绝不倒退。刷新丢掉在途对象也安全：服务端查询得到已提交位置，或再次领取同一范围的稳定批次编号。

**服务端有位置，但浏览器没有对应缓存**：不把服务端 ack_seq 写进本地 cursor。先校验登录和会话权限，缺失/损坏快照建立新本地代次，初始化时带服务器旧代次作为 expectedGeneration；Java 原子地停用旧代次并发放最新50条基线。旧代次/旧批次随后409，旧初始化的比较并交换失败也409。当前会话首次新基线允许仅最新一页，更早仍手动分页。

若本地仍有完整但较旧的连续快照，接收补齐器仍从该本地位置重取；ACK 领先时页面等待本地追上，不把服务端位置用于跳过本地缺失范围。MySQL 进度是某个缓存实例的声明，不能无条件作为任意新浏览器的续传起点。

## 三种位置

| 位置 | 方向与用途 | 是否代表持久处理 |
| --- | --- | --- |
| nextBeforeSeq | 向前查询更早历史；分页后变小 | 否 |
| cursor / durableCursor | 本会话从基线起连续收到的位置 / 已完成本地事务的位置；向新消息推进 | 内存cursor否；durableCursor对应本地提交 |
| ack_seq | 服务器已接受本设备本代次的连续确认位置 | 设备声明且服务端校验通过；不是已读 |

加载更早消息可以扩展本地 baselineSeq，不倒退 ACK 的初始化基线和确认位置。先收到较大seq只能显示这条消息，不能跨过缺口确认。

## 权限、并发和能力边界

- 每次查进度、初始化、领取批次和ACK都重新鉴权。群退出/移除后404；重新加入旧成员版本409；解散404；设备撤销或登录失效401。已排队ACK与成员变更锁同一会话行，撤权提交后排队请求不能再推进。
- 同代次两个标签可重复领取、重复确认；MySQL事务串行且只取较大位置。旧登录响应被前端忽略，范围清理与迟到写入由本地墓碑保护。
- 缓存清理与ACK是浏览器和服务器两个独立事务，无法组成跨网络原子提交。清理同时旧ACK可能先在Java提交；新代次初始化会停用旧代次，旧位置不会被用于新缓存。反过来，新代次已初始化后迟到旧ACK一定拒绝。不会宣称能远程撤销已合法取得的消息副本。
- 服务端能证明当前凭证有效、设备归属正确、成员与代次匹配、批次曾发放且范围连续。不能证明浏览器没有篡改代码、用户实际阅读、物理磁盘永不损坏，或存储以后不会被系统清除。strict仍是浏览器持久性提示，ACK是协议声明。
- 批次与旧代次保留在MySQL；本轮没有过期清理策略，长期运行会增长，后续另做保留策略。本轮没有逐条已送达标记、已读、用户事件流、Redis、MQ、Outbox、多节点或端到端恰好一次承诺。

## 文档核对

设备确认设计参考 MDN 的 IDBTransaction complete/abort、strict/relaxed durability 与 transaction options，以及 MySQL 的 `FOR UPDATE` 与 `READ COMMITTED`。数据库版本适用性以项目实际 MySQL 8.4 的集成测试为准。

资料标题：MDN IDBTransaction complete event、durability property、IDBDatabase.transaction()；MySQL InnoDB Locking Reads、Transaction Isolation Levels。
