# 从好友申请到唯一单聊：结合 Java 阅读

这是第 4A 阶段的学习说明。先启动项目，用 carol/dave 双窗口完成申请、接受和发消息，再逐步跟踪下面的文件。启动、停止和完整操作见 ../README.md。

## 先认识新增的两种数据

`friend_requests` 表保存一次申请及其处理结果；`friendships` 表保存当前好友关系。申请不是好友：PENDING 只代表等待，ACCEPTED 才建立关系；REJECTED 保留历史。

假设 carol 的 ID 为 3、dave 为 4（实际 ID 以数据库为准），一次接受会写：

```text
friend_requests: from=3, to=4, status=ACCEPTED
friendships:    user=3, friend=4
friendships:    user=4, friend=3
```

两条关系便于查询“我的好友”。`PRIMARY KEY(user_id, friend_id)` 阻止同方向重复行，但不能单独保证两条关系一起成功，所以还需要 Java 事务。

建表位置：`backend/src/main/resources/db/migration/V3__friends_and_requests.sql`。Flyway 启动时运行新版本迁移并记录校验值；V1/V2 保持原样，已经应用的 V3 也不要随手修改，要继续新增迁移文件。

## 1. 页面生成申请编号并提交

`frontend/src/views/FriendsPanel.vue` 的 `apply()` 用 `crypto.randomUUID()` 生成 `clientRequestId`，与 `targetUserId` 一起交给 `frontend/src/api/friends.ts` 的 `applyFriend()`。

```http
POST /api/friend-requests
Content-Type: application/json

{"targetUserId":"4","clientRequestId":"一次申请的 UUID"}
```

前端通过 `api/chat.ts` 中共用的 `request<T>()` 发 HTTP，再经 `vite.config.ts` 的 `/api` 代理到 Java 8080。浏览器携带 HttpOnly 登录 Cookie，Java 从 Cookie 找出操作者；请求正文不需要、也不能指定可信的申请人。

UUID 是客户端重试用的编号，数据库 `friend_requests.id` 是服务端申请记录的主键，两者用途不同。网络失败时页面保留同一个 UUID；换新 UUID 表示新申请。

## 2. Java 校验身份和业务规则

`backend/src/main/java/com/example/chat/friend/FriendController.java` 的 `apply()` 调用 `me(token)`，由已有 `AuthService.currentUser()` 核对持久登录态。未登录返回 401。

随后调用 `FriendService.apply(me, other, clientId)`。Service 是业务规则入口，Mapper 是 SQL 入口，与你熟悉的 Controller → Service → DAO 分层相同。

Service 做以下判断：

1. UUID 合法；不能添加自己；两名用户确实存在。
2. 按用户 ID 从小到大用 `SELECT ... FOR UPDATE` 锁定两条用户行。
3. 先查 `(from_user_id, client_request_id)`：同目标重试返回原记录，目标变化返回 409。
4. 已是好友时拒绝新申请；两人已有任一方向 PENDING 时拒绝生成第二份。
5. 插入 PENDING 并返回公开的申请资料。

SQL 在 `FriendMapper.java`，用 `#{...}` 绑定参数，搜索只查 id/username/nickname。搜索输入为账号前缀，下划线会转义成字面字符，不作为 LIKE 通配符。

为什么锁用户行？申请尚不存在时，不能只锁那条尚不存在的申请。两边写操作统一先锁这两名用户，就能把同一用户对的操作排队。双方都按小 ID → 大 ID 加锁，可减少反向操作的死锁机会；这是本机学习版的简单方案，会串行化共享用户的好友写操作，未做高吞吐验证。

数据库再提供最后一道约束：生成列 `pending_pair_key` 在 PENDING 时是 `minID:maxID`，已处理时为 NULL；唯一索引使同一对用户至多一份待处理申请。原编号唯一约束则保护重试。

## 3. 收件人接受：三次写入在一个事务中

dave 在页面点击接受，调用：

```http
POST /api/friend-requests/{申请数据库ID}/accept
```

`FriendController.accept()` → `FriendService.respond(me, requestId, true)`。Service 先检查收件人，再按相同顺序锁用户行并锁申请，重新判断状态。申请人自己或第三人处理均返回 404，不能替别人操作。

`respond()` 上的 `@Transactional` 由 Spring 代理开启事务，三个写操作使用同一个数据库事务：

```java
friends.insertFriendship(request.fromUserId(), request.toUserId());
friends.insertFriendship(request.toUserId(), request.fromUserId());
friends.decide(requestId, "ACCEPTED");
```

正常返回后事务提交，Controller 才能发成功响应。数据库运行时异常会让事务回滚；不能把异常吞掉后继续返回成功。`FriendIntegrationTest` 故意令第二条好友 INSERT 抛异常，验证第一条 INSERT 和申请状态均未提交，然后恢复后重新接受成功。

重复接受返回原 ACCEPTED，不重复创建关系；已拒绝的旧申请不能再接受。相反决定返回 409。按用户选择的规则，拒绝后可用新 UUID 创建新申请，原请求重试仍返回旧 REJECTED。

好友页每 5 秒 HTTP 刷新，读取本人相关最近 100 条申请及好友列表。双方打开好友页时都会更新，也能手动刷新；此处没有使用实时好友事件推送。

## 4. 发消息：获取或创建同一个会话

点击好友旁“发消息”：`FriendsPanel.vue` 发出 `open` 事件，`ChatView.vue` 的 `openFriend()` 调 `openDirect()`：

```http
POST /api/friends/{好友ID}/conversation
```

`FriendService.openDirect()` 再次核对双方好友关系，非好友返回 403。前端按钮隐藏不能替代服务端校验。

按排序后的用户 ID 组成 `direct_pair_key`，如 `3:4`。先查已有会话；存在就返回，不存在才在事务内插入 `conversations` 和两行 `conversation_members`。用户锁与已有唯一索引一起保证双方同时打开仍只有一条单聊。

前端切换到返回的会话、加载历史，并保留每个会话独立草稿。历史响应带页面内部的选择版本检查：用户已切到另一个会话时，旧响应会被忽略。创建前发出的旧会话列表也不能覆盖刚打开的新会话。浏览器测试实际延迟这两类 HTTP 响应验证隔离。

真正发送文字继续走前几阶段的链路：`ChatView.sendMessage()` → `api/chat.ts` 的 STOMP publish → Java 聊天入口 → `ChatService` 校验会话成员 → MySQL 消息事务 → 提交后推送/确认。详见 message-flow.md、reliability-flow.md。本轮复用原编号重试和历史分页。

## 5. 保留 alice/bob 原聊天

V3 只为存在原单聊的 alice/bob 补两条好友关系，不重建会话、不修改消息。local 的 `DemoConversationInitializer` 对新数据库兼容初始化同一规则；`DemoAccountInitializer` 仅补缺失的四个演示账号，不重置已有密码。carol/dave 没有预置好友。

本轮测试在启动前后对原会话 ID、last_seq 及全部消息行的 SHA-256 摘要进行比对，Java 重启后再比对，确认没有改动。随后第 2/3 阶段回归会正常追加“验收…”演示消息，这些新增测试消息会保留。

## 亲手跟踪一次

1. 打开浏览器开发者工具 Network，carol 申请 dave，找到 POST friend-requests 的 JSON、200 响应中的数据库 id 和 PENDING。
2. 在 dave 窗口接受，观察 accept 请求成功，后续 GET friends 出现 carol。
3. 在项目根目录执行 `scripts/inspect-database.ps1`，查看一条 ACCEPTED 申请、两条双向好友关系。
4. 双方反复点发消息，查看 conversation 响应的 id 一致，数据库只有一条配对会话和两个成员。
5. 对照上述三个 Java 方法的判断顺序，尝试解释：身份来自哪里、事务包住哪些写入、唯一键阻止哪种重复。

程序已通过自动测试；你是否能自己复现和解释，需要完成这些操作后再确认。
