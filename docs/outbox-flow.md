# 事务 Outbox：消息保存之后，推送任务仍可恢复

> 本文保留第7A阶段实现和COMPLETED的历史语义。当前第7B已将后台出口改为RocketMQ，状态为PUBLISHED，在线推送只由消费者调用。请先阅读[当前MQ流程](rocketmq-flow.md)和[第7B记录](stage-7b.md)；不要用本文旧暂停模式操作7B代码。

本轮沿用 Spring Boot 3.5.16、Java 21、MyBatis 和 MySQL 8.4.13。没有加入消息队列、Redis、收件箱事件流或新的登录方式。原阶段说明描述当时实现；第7A阶段起，消息广播改由本文的Outbox处理。

## 五件独立的事

| 事实 | 可以证明什么 | 不能据此证明什么 |
| --- | --- | --- |
| 消息事务提交 | MySQL中的messages和新消息对应的outbox_events都已提交 | 任何设备已经收到 |
| Outbox COMPLETED | 本次任务已向投递时有权限、在线的用户名队列提交消息；可以是0个 | WebSocket字节已经到达设备、本地已保存、用户已读 |
| IndexedDB complete | 此浏览器的消息和连续位置在本地事务成功提交 | 其他设备已经处理 |
| 设备ACK | Java接受此设备、此登录、此会话及缓存代次的批次确认，并保存到MySQL | 用户已阅读，或绝对证明浏览器物理落盘/诚实 |
| 已读 | 用户阅读后单独上报的产品行为 | 本轮没有实现 |

Outbox的租约令牌与设备ACK的批次编号属于两套协议，互相不能替代。一个设备在线或ACK前进不会推进另一设备。

## 数据关系与兼容

Flyway V7只新增`outbox_events`，V1～V6保持原样：

- `message_id`引用messages，唯一约束保证每条新消息至多一条事件。事件不复制正文，投递时按message_id读取不可变消息。
- `status`为PENDING、PROCESSING、COMPLETED或FAILED。
- `attempts`是本轮重放周期已领取次数；崩溃后重新领取也计一次。`replay_count`累计本机人工重放次数。
- `available_at`为下次可领取时间；`lease_until`为本次租约结束时间；`lease_token`为每次领取重新生成的随机令牌。
- `last_error`保留错误类别/本地注入原因，不写正文、Cookie和密码；重放和最终成功仍保留上次错误供学习排查。
- `dispatched_users`计用户名数量，不是连接/设备数量，更不是送达或已读人数。
- `created_at`、`updated_at`、`completed_at`用于检查处理过程。数据库内部比较统一使用数据库时间，CLI显示容器SQL会话时区（默认UTC）。

老消息不回填事件，老账号、好友、群、设备、有效登录及ACK记录均不重置。旧消息原编号重试仍返回原消息的SAVED回执，但不为它新建事件或再广播；接收依靠已有历史/补齐。新消息的重试不会重置已有事件状态，也不会自动重放FAILED事件。

外键`ON DELETE CASCADE`只在主动删除某条消息时删除其事件，方便精确清理测试自身数据；应用业务没有新增消息删除接口，也没有事件自动清理任务。

## 发送到设备ACK，逐文件跟踪

1. `frontend/src/views/ChatView.vue`保留原文和clientMessageId，再由`api/chat.ts`通过STOMP发送`/app/chat/send`。
2. `chat/ChatSocketController.java`从已鉴权的SocketUser取得身份，调用`ChatService.sendAuthenticated()`，不信任JSON里的senderId。
3. `chat/ChatService.java`在Spring事务中锁有效登录会话、锁会话计数行，复查成员权限和本次加入范围。同编号同内容返回原消息；换内容抛CLIENT_MESSAGE_ID_CONFLICT。
4. 新消息分配seq并插入messages，随后调用`outbox/OutboxMapper.insert()`插入事件。两者使用同一个Spring事务/数据库连接。任一步失败，消息、seq和事件一起回滚。Spring代理提交后才返回控制器。
5. 控制器只返回`/queue/receipts`的SAVED回执；原控制器循环广播已删除。这样不会同时存在“直接广播”和“Outbox广播”两条正常路径。回执丢失仍可原编号重试或由补齐确认。
6. `outbox/OutboxWorker.java`每200ms轮询，每轮最多20条；`OutboxQueue.claim()`以READ_COMMITTED短事务执行`FOR UPDATE SKIP LOCKED`，领取一条待执行/过期事件，增加attempts并换令牌。领取事务提交后才执行推送，不持有数据库行锁等待网络。
7. `OutboxPublisher.java`调用`ChatSocketAuthorization.authorizedOnlineUsers()`，重新检查有效登录、设备、群状态、当前成员及`seq >= joined_seq`，按用户名向在线队列广播。同账号A1/A2由原Spring用户目的地机制分发。
8. `ChatWebSocketConfig.java`中的出站拦截器在入队和实际处理前再次检查登录与成员范围，避免队列等待期间撤权。重新加入后旧消息seq小于本次joined_seq，仍会被拒绝。
9. `OutboxQueue.complete()`使用事件编号、PROCESSING状态、领取令牌及未到期租约做条件更新。更新成功只表示进程内队列提交阶段完成；离线用户数为0也可完成。
10. 浏览器的`api/conversationSync.ts`沿用按messageId去重、会话seq排序和连续推进规则；`api/localCache.ts`同事务保存消息/连续位置；成功complete后`api/deviceAck.ts`发设备ACK，Java的`DeviceSyncService.java`验证批次并保存确认位置。

## 为什么必须同一个事务

```text
错误窗口：提交messages → Java退出 → 尚未创建Outbox
结果：消息有了，但没有持久投递任务可供重启扫描。

本轮：BEGIN → 写messages → 写Outbox → COMMIT
结果：提交成功时两者都有；事务失败时两者都没有。
```

把两次写库放在同一个Java方法里还不够，必须实际由同一事务管理。本轮集成测试既在两条INSERT后主动抛异常，也让MySQL通过测试库临时CHECK约束拒绝事件INSERT；核对消息、事件和会话序号确实回滚。测试结束移除自己的约束，不修改业务库约束或数据库权限。

## 状态、租约和重试

```text
PENDING ─领取/新令牌→ PROCESSING ─队列提交结束→ COMPLETED
                          ├─异常且未达上限→ PENDING（available_at退避）
                          ├─异常已达上限→ FAILED
                          └─任务中断→ 租约到期→ 重新领取/新令牌
                                                   └─已达上限→ FAILED
FAILED ─本机按事件编号重放→ PENDING（attempts归零，replay_count加一）
```

默认租约15秒，最多5次领取；异常后的等待为1、2、4、8秒，算法上限30秒。可通过Spring配置调整，但参数有范围校验。租约中断恢复等待租约到期；不会因为Java重启而批量重置全部PROCESSING。最后一次尝试也中断时，到期转FAILED，保留`LEASE_EXPIRED`原因。

并发领取会跳过其他事务已锁住的事件。时间判断使用MySQL，避免不同任务依赖各自时钟。结果更新相当于Java里的“带版本号的比较并交换”：旧任务拿令牌T1，新任务已用T2重新领取，则T1的完成、失败更新都返回0；即使尚未重新领取，租约已经到期也不能完成旧更新。

令牌不能撤回已经提交给网络的副作用。旧任务在最后一次检查后失去租约，仍可能造成重复推送，但不能覆盖新任务结果；客户端必须一直去重。当前一个进程、一个轮询线程，数据库领取协议另用并发任务实际测试，未声称已支持多节点路由。

## 为什么仍会重复，为什么仍要补齐

任务已经推送，随后Java退出，尚未更新COMPLETED：数据库只看到PROCESSING。租约到期后必须重试，才能覆盖“实际上没推送”的另一种可能。因此同一消息可能再次推送。接受重复，再用messageId去重，才能恢复这个不确定窗口；本轮不宣称端到端恰好一次。

SimpMessagingTemplate返回成功只证明本次发送调用返回。异步队列后续丢失、连接刚断开、设备不在线、权限变化导致拦截都不等于设备接收失败会反馈给Outbox。没有连接时事件也完成，不把事件永久挂起等待上线。真实设备缺的消息继续通过MySQL历史和逐会话补齐取得，再本地提交/ACK。

| 机制 | 主要处理的问题 |
| --- | --- |
| 原编号发送重试 | 浏览器不知道Java是否已经保存；重试不重复写消息 |
| 事务Outbox | 已保存消息不能因为Java提交后退出而丢掉持久投递任务 |
| 后台重试/重放 | 队列提交调用抛异常、任务中断、租约过期 |
| 接收补齐 | 离线、实时帧丢失/重复/乱序、异步队列调用成功但设备没拿到 |
| 本地事务与设备ACK | 保持此设备缓存和连续确认一致，独立记录进度 |

## 本机运维与故障开关

`scripts/outbox.mjs`使用现有Docker中的MySQL客户端和项目数据库配置，不安装依赖，不暴露管理HTTP接口。查看默认只读；重放只修改指定FAILED事件，不改messages。故障文件按conversationId+clientMessageId精确匹配；普通启动`faults-enabled=false`，文件即使存在也不注入。显式启用还要求绑定127.0.0.1。

暂停模式只让命中的任务留待租约到期，立即释放Java处理线程，其他事件照常处理。暂停持续过久会用完尝试次数，转FAILED，按编号重放即可。测试使用独立故障文件，结束删除自己的文件；用户手动文件按同一会话/请求定向clear-fault，不清别人规则。

完整命令、手动崩溃步骤及本次证据见`stage-7a.md`。

## 官方资料核验

事务设计参考 Spring Framework 关于 `RuntimeException`/`Error` 默认回滚及代理自调用边界的说明；任务认领参考 MySQL 锁定读取与 `SKIP LOCKED` 对队列表的适用性。

- Spring事务资料：https://docs.spring.io/spring-framework/reference/data-access/transaction/declarative/annotations.html
- Spring调度资料：https://docs.spring.io/spring-framework/reference/integration/scheduling.html
- MySQL 8.4锁定读取：https://dev.mysql.com/doc/refman/8.4/en/innodb-locking-reads.html

滚动版本资料不作为本机 MySQL 8.4 已验证的证据；SQL 兼容性以真实 MySQL 8.4.13 的集成测试和浏览器数据库核对为准。本阶段沿用既有依赖与环境版本。
