# 第02轮：拿几条具体记录读懂数据库

前置：第01轮。建议2—4小时。先会解释数据含义，再讨论索引和锁。

## 本轮目标

画出用户、会话、成员、消息、Outbox和MQ审计的关系；区分四种消息编号；预测历史分页结果；理解迁移文件需要累积阅读。

## 先补这几个概念

主键唯一定位一行；外键限制关联对象必须存在；唯一约束限制某组列的组合不能重复；普通索引帮助查询但不自动禁止重复。联合索引按多个列组织，阅读时必须连同WHERE、ORDER BY一起看。

一对多例如“一个会话有多条消息”；多对多例如“一个用户加入多个会话，一个会话有多个用户”，由`conversation_members`连接。

数据库迁移像按版本执行的结构变更：V2创建表，V4又增加群字段，V7创建Outbox，V8再扩展其状态。不能只读CREATE TABLE就当作当前完整结构。已有迁移通常保留，新变更另加迁移；不要为学习改旧V2让版本历史失真。

本项目公开给前端的BIGINT编号使用字符串。Java long与JavaScript Number安全整数范围不同；前端比较序号用BigInt，不能把所有编号先转Number。

## 源码带读

### 停靠点1：消息表里每个字段服务什么需求

<!-- source-begin {"file":"resources/db/migration/V2__direct_conversation_messages.sql","start":"CREATE TABLE messages (","lines":17} -->
[打开 V2__direct_conversation_messages.sql 第 20 行](D:/CodexWork/chat-system/backend/src/main/resources/db/migration/V2__direct_conversation_messages.sql:20)。以下为当前源码原文节选；看不全的方法请在源文件继续读，摘录不作为独立可编译代码。

```sql
CREATE TABLE messages (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    conversation_id BIGINT NOT NULL,
    seq BIGINT NOT NULL,
    sender_id BIGINT NOT NULL,
    client_message_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    payload_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    content VARCHAR(2000) NOT NULL,
    created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    CONSTRAINT uk_messages_conversation_seq UNIQUE (conversation_id, seq),
    CONSTRAINT uk_messages_sender_client UNIQUE (sender_id, client_message_id),
    INDEX idx_messages_history (conversation_id, seq DESC),
    CONSTRAINT fk_messages_conversation FOREIGN KEY (conversation_id) REFERENCES conversations(id),
    CONSTRAINT fk_messages_sender FOREIGN KEY (sender_id) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE websocket_tickets (
```
<!-- source-end -->

`id`是整张表的主键，适合trace某一条消息；`conversation_id`说明属于哪个会话；`seq`是在该会话内的顺序；`sender_id`来自已认证用户；`client_message_id`是客户端为一次逻辑发送生成的重试编号；`payload_hash`用来识别同编号是否换内容。

两个UNIQUE要逐字读：

- `(conversation_id, seq)`：不同会话都可以有seq=1，但同一会话不能两条消息占同一序号。
- `(sender_id, client_message_id)`：同一发送者跨会话也不能复用编号创建另一条；不同发送者可以使用同样字符串。

`idx_messages_history`对应按会话倒序取历史。它与唯一索引存在覆盖能力重叠，但这里先解释当前结构，不能未经测量就宣称多建一个一定更快。

### 停靠点2：群聊不是另建一套消息表

<!-- source-begin {"file":"resources/db/migration/V4__groups_and_membership.sql","start":"ALTER TABLE conversations","lines":20} -->
[打开 V4__groups_and_membership.sql 第 1 行](D:/CodexWork/chat-system/backend/src/main/resources/db/migration/V4__groups_and_membership.sql:1)。以下为当前源码原文节选；看不全的方法请在源文件继续读，摘录不作为独立可编译代码。

```sql
ALTER TABLE conversations
    MODIFY direct_pair_key VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
    ADD group_name VARCHAR(60) NULL,
    ADD owner_id BIGINT NULL,
    ADD status VARCHAR(16) NOT NULL DEFAULT 'ACTIVE',
    ADD client_create_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
    ADD create_payload_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
    ADD CONSTRAINT uk_group_create UNIQUE (owner_id, client_create_id),
    ADD CONSTRAINT fk_group_owner FOREIGN KEY (owner_id) REFERENCES users(id),
    ADD CONSTRAINT ck_conversation_type CHECK (type IN ('DIRECT','GROUP')),
    ADD CONSTRAINT ck_conversation_status CHECK (status IN ('ACTIVE','DISSOLVED'));

ALTER TABLE conversation_members
    ADD role VARCHAR(16) NOT NULL DEFAULT 'MEMBER',
    ADD status VARCHAR(16) NOT NULL DEFAULT 'ACTIVE',
    ADD joined_seq BIGINT NOT NULL DEFAULT 0,
    ADD membership_version BIGINT NOT NULL DEFAULT 1,
    ADD CONSTRAINT ck_member_role CHECK (role IN ('OWNER','MEMBER')),
    ADD CONSTRAINT ck_member_status CHECK (status IN ('ACTIVE','LEFT','REMOVED'));

```
<!-- source-end -->

V4把DIRECT与GROUP放在conversations中，消息链复用。`status`控制解散后的可访问性；成员status控制退出/被移除；`joined_seq`是本次入群能看到的第一条；`membership_version`区分离开再加入后的新身份。

例如成员B的joined_seq=81，查询必须排除seq≤80。权限不只是“这张表存在B一行”，还要检查ACTIVE及序号边界。旧行保留能表达历史状态，并不意味着旧成员仍有权限。

### 停靠点3：历史查询为什么这样写

<!-- source-begin {"file":"java/chat/ChatMapper.java","start":"        WHERE m.conversation_id=#{conversationId} AND m.seq < #{beforeSeq}","lines":7} -->
[打开 ChatMapper.java 第 56 行](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/chat/ChatMapper.java:56)。以下为当前源码原文节选；看不全的方法请在源文件继续读，摘录不作为独立可编译代码。

```java
        WHERE m.conversation_id=#{conversationId} AND m.seq < #{beforeSeq}
          AND c.status='ACTIVE' AND cm.status='ACTIVE' AND m.seq >= cm.joined_seq
        ORDER BY m.seq DESC LIMIT #{limit}
        """)
    List<MessageRow> findMessages(@Param("conversationId") long conversationId,
            @Param("beforeSeq") long beforeSeq, @Param("limit") int limit, @Param("userId") long userId);

```
<!-- source-end -->

向上看SELECT与JOIN：messages关联用户昵称，同时关联当前成员与会话。WHERE限定会话、向前游标、有效会话/成员和加入起点；ORDER BY DESC优先取最近历史；LIMIT限定数量。

`beforeSeq`是排他上界。第一页最新50条，下一页传上一页最小seq，不要再传最后最大seq。Service把本页重新按seq升序返回，方便页面从旧到新展示；SQL取数方向与页面显示方向可以不同。

### 停靠点4：一条消息为什么对应一个Outbox事件

<!-- source-begin {"file":"resources/db/migration/V7__transactional_outbox.sql","start":"CREATE TABLE outbox_events (","lines":21} -->
[打开 V7__transactional_outbox.sql 第 2 行](D:/CodexWork/chat-system/backend/src/main/resources/db/migration/V7__transactional_outbox.sql:2)。以下为当前源码原文节选；看不全的方法请在源文件继续读，摘录不作为独立可编译代码。

```sql
CREATE TABLE outbox_events (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    message_id BIGINT NOT NULL,
    status VARCHAR(16) NOT NULL DEFAULT 'PENDING',
    attempts INT NOT NULL DEFAULT 0,
    replay_count INT NOT NULL DEFAULT 0,
    available_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    lease_until TIMESTAMP(6) NULL,
    lease_token CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
    last_error VARCHAR(1000) NULL,
    dispatched_users INT NULL,
    completed_at TIMESTAMP(6) NULL,
    created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    updated_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
    CONSTRAINT uk_outbox_message UNIQUE (message_id),
    CONSTRAINT fk_outbox_message FOREIGN KEY (message_id) REFERENCES messages(id) ON DELETE CASCADE,
    CONSTRAINT ck_outbox_status CHECK (status IN ('PENDING','PROCESSING','COMPLETED','FAILED')),
    INDEX idx_outbox_available (status, available_at, id),
    INDEX idx_outbox_lease (status, lease_until, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

```
<!-- source-end -->

事件有自己的id，通过message_id指向消息，UNIQUE(message_id)限制同条消息一个事件。attempts记录尝试，available_at决定何时可再次领取，lease_token/lease_until描述当前领取者及有效期。别把事件id当成消息id。

status在V7中只有旧状态集合；继续读V8：

<!-- source-begin {"file":"resources/db/migration/V8__rocketmq_publication_and_consumption.sql","start":"ALTER TABLE outbox_events","lines":9} -->
[打开 V8__rocketmq_publication_and_consumption.sql 第 2 行](D:/CodexWork/chat-system/backend/src/main/resources/db/migration/V8__rocketmq_publication_and_consumption.sql:2)。以下为当前源码原文节选；看不全的方法请在源文件继续读，摘录不作为独立可编译代码。

```sql
ALTER TABLE outbox_events
  ADD COLUMN delivery_mode VARCHAR(20) NOT NULL DEFAULT 'ROCKETMQ',
  ADD COLUMN published_at TIMESTAMP(6) NULL,
  ADD COLUMN last_mq_message_id VARCHAR(160) NULL,
  DROP CHECK ck_outbox_status,
  ADD CONSTRAINT ck_outbox_status CHECK (status IN ('PENDING','PROCESSING','COMPLETED','FAILED','PUBLISHED'));
UPDATE outbox_events SET delivery_mode='LEGACY_SOCKET' WHERE status='COMPLETED';
-- 只释放旧进程租约，保留次数及错误；FAILED保留待人工重放。
UPDATE outbox_events SET status='PENDING',lease_token=NULL,lease_until=NULL WHERE status='PROCESSING';
```
<!-- source-end -->

当前新增PUBLISHED，表示已经得到MQ发布确认；COMPLETED保留旧版本直接推送语义。V8后面两张attempts表是一对多审计，一次业务事件可能有多次发布/消费尝试，所以不能用审计行数推算唯一业务消息数。

## 手算一遍

抄下面的假设数据，解释四个编号。它们只是演算数据，不写入业务库。

| message.id | conversation_id | seq | sender_id | client_message_id | outbox.id |
| --- | --- | --- | --- | --- | --- |
| 901 | 10 | 7 | 1 | req-A | 501 |
| 904 | 20 | 3 | 1 | req-B | 502 |
| 905 | 10 | 8 | 2 | req-C | 503 |

消息主键901→904不连续，不代表会话10缺了seq。若会话10有seq1—8，`beforeSeq=9, limit=3`会从SQL得到8、7、6，Service给页面6、7、8；下一页beforeSeq=6得到3、4、5。若成员joined_seq=7，本人只可读7、8，早期数据仍留在表中。

补三种插入预测：会话10再插seq8会撞第一个唯一键；发送者1再用req-A会撞第二个；发送者3使用req-A不因该组合约束冲突。数据库不会根据内容“你好”自动去重。

## 动手练习

1. 按顺序浏览V1—V8的表名和ALTER目标，列一张“哪个版本增加什么”的表；V6的设备确认协议到第10轮展开。
2. 画关系：users→login_sessions/devices；users↔conversations经members；conversations→messages→outbox_events→两张MQ审计。标出实际外键和仅有代码逻辑的关联，不凭图补造外键。
3. 按[命令手册第7节](D:/CodexWork/chat-system/docs/study/commands.md)运行只读查询：`SHOW CREATE TABLE messages`、`SHOW INDEX FROM messages`、`SHOW CREATE TABLE outbox_events`。当前结构应包含V8字段与PUBLISHED。
4. 选自己第00轮发的一条消息，只记录id、会话、seq、clientMessageId、事件id；不要把凭据和正文批量导出。
5. 读`ChatIntegrationTest#historyPagesHaveNoOverlap`。需要实测时，运行定向入口并选择这个方法；先Preview，再实际执行。它验证真实数据库分页，未验证浏览器向上滚动控件。

交付一张编号说明表和手算分页表。如果SHOW CREATE里没有V8字段，先检查连的是3308完整环境还是3307测试库、迁移是否成功，不要直接手工加列制造一致。

<!-- tests-begin {"tests":"ChatIntegrationTest#historyPagesHaveNoOverlap"} -->
### 本轮定向测试命令

先预览，再实际执行；两个命令按顺序分别运行。Preview不会启动服务或执行测试，实际命令会使用隔离测试库并留下报告。范围与断言按上文解释。

```powershell
Set-Location 'D:\CodexWork\chat-system'
powershell -NoProfile -ExecutionPolicy Bypass -File .\docs\study\tools\run-focused-tests.ps1 -Tests "ChatIntegrationTest#historyPagesHaveNoOverlap" -Preview
```

预览路径与选择正确后运行：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\docs\study\tools\run-focused-tests.ps1 -Tests "ChatIntegrationTest#historyPagesHaveNoOverlap"
```

本次结果查看命令最后打印的Evidence目录，读取其中run.json与Surefire报告。没有实际运行成功时，在进度中写“待实操”。
<!-- tests-end -->

## 闭卷检查

把编号例子与SQL约束一起回答。

1. id、seq、clientMessageId、eventId分别标识什么？
2. 主键901之后直接904，能否证明会话缺三条消息？
3. 普通索引与唯一约束作用有何不同？只做Java先查再插够吗？
4. 为什么分页用`seq < beforeSeq`？joined_seq又限制什么？
5. PUBLISHED与MQ审计多行分别能证明什么？

## 参考答案

1. id是全表身份，seq是会话内位置，clientMessageId是发送幂等键的一部分，eventId是投递任务身份。
2. 自增id可能因并发或失败留下空洞，不能用相邻主键差值判断会话丢消息。
3. 普通索引优化读取，唯一约束还承担并发最后裁决；只在Java里先查再插不足以替代数据库约束。
4. `seq < beforeSeq`避免上一页边界消息重复；joined_seq额外限制该成员可见范围。
5. PUBLISHED不等于用户收到，attempts表多行也不等于消息表多行。

## 验收标准

- [ ] 能凭表关系解释一条消息从用户到事件的关联。
- [ ] 四种编号不混用；三种唯一冲突和两页查询预测正确。
- [ ] 找到V4/V8对早期结构的更改，核对真实表结构。
- [ ] 能解释联合索引用途，并明确没有在本轮做EXPLAIN性能结论。
- [ ] 留存只读SQL结果或标待实操；没有修改历史迁移与业务数据。

## 面试表达

“消息使用全局主键定位、会话seq排序、发送者与客户端编号做业务幂等；数据库唯一约束兜住并发冲突。群聊复用消息表，通过成员状态、加入起点和身份版本控制读取范围。”

下一轮：[第03轮：登录与权限](D:/CodexWork/chat-system/docs/study/guided/round-03.md)。
