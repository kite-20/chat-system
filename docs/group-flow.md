# 群聊与成员权限：从页面到 Java 和 MySQL

先按 README 用 alice/bob/carol 三个隔离身份完成一次群聊，再沿下面文件阅读。你已有 Java 基础，可以继续按 Controller → Service → Mapper 理解；本轮难点是权限变化发生在消息保存和网络推送之间时，怎样保持规则一致。

## 数据关系

一条群聊对应 `conversations` 的一行，type=GROUP。群名、群主、ACTIVE/DISSOLVED 状态直接放在这行，不再建立一个只做一对一重复映射的 groups 表。成员仍放 `conversation_members`，消息仍放 `messages`。单聊数据不迁移到新表。

新迁移 `backend/src/main/resources/db/migration/V4__groups_and_membership.sql` 为会话增加 group_name、owner_id、status、client_create_id、create_payload_hash；direct_pair_key 改为允许 NULL，群不使用单聊配对键，原有单聊值保持不变。

成员增加：

| 字段 | 含义 |
| --- | --- |
| role | OWNER 群主，MEMBER 普通成员 |
| status | ACTIVE 在群，LEFT 已退出，REMOVED 已移除 |
| joined_seq | 本次加入后可见的第一条消息序号 |
| membership_version | 初次为 1，每次重新加入递增；用于前端隔离不同次成员身份的草稿/待确认消息 |

已有单聊成员的默认 status=ACTIVE、joined_seq=0、version=1，原消息均可见。V1～V3 不修改，已应用的 V4 也应保留；后续表结构改变要新增迁移。

## 1. 建群：一个请求编号对应一次操作

`frontend/src/views/GroupsPanel.vue` 的 `create()` 固定群名、初始好友 ID 和一个 UUID，交给 `frontend/src/api/groups.ts`：

```http
POST /api/groups
Content-Type: application/json

{"name":"Java 学习小组","memberIds":["2","9"],"clientRequestId":"一个 UUID"}
```

真实 ID 以数据库为准。`api/chat.ts` 的共用 HTTP 函数携带登录 Cookie，Vite 把 /api 转发给 Java 8080。结果未知时表单保留原数据/编号；同标签页刷新也能恢复，不能用换编号的方式盲目重建。

`group/GroupController.java` 从 Cookie 调 `AuthService.currentUser()` 得到真实创建人，随后调用 `GroupService.create()`。客户端不能通过正文把群主指定为别人。

`create()` 的事务依次做：

1. 群名校验；初始列表 1～49 个好友；排除自己，规范化去重并排序。
2. 锁创建者的用户行，让同一创建者的重试排队。
3. 用 owner_id + client_create_id 查已有群。规范化群名/成员的 SHA-256 摘要不同就返回 409；相同则返回原群。
4. 核实每个目标都是自己的双向好友。
5. 插入群会话、群主和初始成员，joined_seq=1；事务提交后响应。

唯一约束是最后一道去重保护，群名不是唯一键。两个独立新操作可以创建同名群。创建事务中途失败时，不能留下“有群没有成员”的半成品；集成测试故意使成员写入失败，验证整组回滚。

## 2. 邀请、退出、移除和解散

群详情调用 GET /api/groups/{id}，只返回当前在群成员。群主邀请：POST /api/groups/{id}/members，正文 `{ "userId": "9" }`。移除：DELETE /api/groups/{id}/members/{userId}。普通成员退出、群主解散分别是 POST /leave、/dissolve。

这些操作都通过 `GroupService` 并锁定同一条群会话 `FOR UPDATE`：

- 成员列表/历史检查群仍有效、当前用户仍为 ACTIVE。
- 邀请/移除再检查群主身份，邀请对象必须是群主自己的好友。
- 邀请已在群成员直接返回，不修改加入起点或版本；满 50 人时重复邀请已有成员也不报超员。
- 邀请新成员或已退出者，检查当前人数后写成员；重新加入更新 joined_seq、递增版本。
- 退出/移除只改成员状态；重复执行不创建数据。
- 解散只改会话 DISSOLVED，保留所有成员和消息；相同群主重复解散可以成功。

群主不能直接退出/移除自己，也没有转让功能。普通成员不能替其他人退出；退出接口只使用当前 Cookie 身份。

## 3. 为何使用消息序号确定入群范围

假设群内最后序号是 20。邀请事务锁住会话行，写入 `joined_seq=21`。发送事务也锁这行，所以两者有明确先后：

```text
先保存消息 21，再邀请：新成员从 22 起可见
先完成邀请，再保存消息 21：新成员从 21 起可见
```

不按浏览器时间比较，也不使用容易受时区/并发影响的“看起来同一秒”。用户退出后重新加入同样计算新起点；上次自己发送的消息也在旧范围内，不能通过原编号重试把旧记录取回。

## 4. 发消息：复用原事务，再检查本次成员范围

`ChatView.vue` 的 `sendMessage()` → `api/chat.ts` STOMP publish → `chat/ChatSocketController.process()` → `ChatService.send()`。

`ChatService.send()` 现在先锁会话计数行，再检查会话 ACTIVE 与成员 ACTIVE。这个顺序非常重要：若成员移除已经提交，之前排队的发送在取得锁后必须按新权限拒绝，不能沿用排队前的判断。

随后复用已有 clientMessageId / payload_hash 去重；相同编号和正文返回原消息，但还要确认原消息的 seq 在本次 joined_seq 范围内。新消息更新会话序号、写 messages，同一事务提交后才发出 SAVED 和实时回显。

历史调用 `ChatService.history()`，也在同一会话锁下检查权限；`ChatMapper.findMessages()` 的 SQL 还直接加入：

```sql
c.status = 'ACTIVE'
AND cm.status = 'ACTIVE'
AND m.seq >= cm.joined_seq
AND m.seq < :beforeSeq
```

因此修改 beforeSeq、limit 或会话 ID 都不能绕过入群范围。游标分页和消息去重排序继续复用前面阶段。

## 5. 为何推送出口还要再检查

只在保存时检查不够：消息事务已经提交，代码拿到收件人列表，但对方可能随后退出，网络推送尚在队列中。

`ChatSocketController` 仍按用户私有队列推送，不开放公共群主题。客户端只能订阅自己的 `/user/queue/messages` 等允许地址；伪造公共群地址或其他用户地址会被拒绝。

`ChatSocketAuthorization.outbound()` 在出站时重新检查登录态，再用 `ChatMapper.canRead()` 检查当前群/成员状态和消息序号；SAVED 确认也根据 messageId 重新检查可见范围。

`ChatWebSocketConfig` 除了出站 `preSend`，还用 `ExecutorChannelInterceptor.beforeHandle` 在实际处理线程再检查一次。因为“排进出站队列时仍有权限”不能保证“处理队列时还有权限”。查库失败时阻止投递，不默认放行。

三道检查各有用途：历史控制主动读取，发送控制写入，出站控制被动收到新消息。前端藏按钮或删会话只是交互，不能替代服务端权限。

这里沿用单进程 broker。权限检查后已经合法发送到网络中的数据，无法远程撤回；已读到的旧内容、截图和外部副本也不能擦除。测试承诺的是撤权提交后，新请求和待处理出站消息按新权限过滤。

## 6. 前端怎样防止串会话和串成员身份

`ChatView.vue` 的会话类型区分 DIRECT/GROUP，共用消息区域；每个请求使用选择版本，忽略切换后的迟到历史响应。消息按 conversationId 合并，非当前会话的新消息不会显示到当前聊天。

单聊草稿按会话 ID 保存；群聊按“会话 ID + membershipVersion”保存。群待确认消息也携带本地成员版本。重新加入后，旧版本不能进入当前消息列表或从当前群自动重发；原文仍在侧栏“失效会话待确认原文”，供本人复制处理。

会话列表、群成员详情每 5 秒刷新。退出/移除/解散后页面清除活动历史并隐藏发送区；服务端权限在事务提交后生效，不依赖这 5 秒刷新。页面刷新和版本检查不是服务端鉴权证据，旧连接伪造请求由自动测试另外验证。

## 亲手跟踪

1. 开发者工具 Network 查看建群请求、响应 id/type；再看 GET conversations 中的 GROUP。
2. 群主邀请 carol，查看群详情成员的 joinedSeq；在 `scripts/inspect-database.ps1` 输出中找到同一值。
3. carol 打开历史，确认 seq 都不小于本次 joined_seq。群主看到的旧消息不一定对 carol 可见。
4. 对照 `GroupService.invite()`、`ChatService.send()`、`ChatMapper.findMessages()` 的锁和条件，说明它们怎样决定消息先后。
5. 找到 `ChatSocketAuthorization.outbound()`，解释为什么退出者即使保留自己的消息队列订阅，也不会继续收到这个群的新消息。

完整自动验证、当前边界和手动验收见 stage-4b.md。发送确认丢失的原理仍见 reliability-flow.md：超时只能证明没等到确认，不能证明 MySQL 未保存。
