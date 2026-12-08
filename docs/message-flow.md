# 第 2 阶段：跟踪一条聊天消息

历史学习记录：第7A起，控制器直接广播已替换为事务Outbox，现行流程见[outbox-flow.md](outbox-flow.md)。本文保留第2阶段的实现说明。

先按 README 用两个独立浏览器会话登录 alice、bob。两者密码都是 `ChatDemo!2026`。本阶段没有好友申请，local 配置启动时会为两人准备唯一的单聊。

## 先认识三种“会话”

| 名词 | 本项目中是什么 | 对应位置 |
| --- | --- | --- |
| 登录会话 | 证明你是 alice/bob 的身份，有有效期，可退出撤销 | login_sessions、AuthService |
| 聊天会话 | 一组能互相交流的成员，本阶段恰好两人 | conversations、conversation_members |
| WebSocket 连接 | 浏览器与 Java 之间持续存在的实时通道 | ChatWebSocketConfig、ChatSocketAuthorization |

它们不是同一个东西。知道某个聊天会话 ID，不代表你有权读取它；打开一条 WebSocket，也不代表已经完成业务身份验证。

## 1. 登录后怎样打开聊天

`frontend/src/App.vue` 保存当前登录用户，有身份时渲染 `views/ChatView.vue`。

ChatView 调用 `api/chat.ts` 的 listConversations：

```text
GET /api/conversations
  → Vite 代理到 Java 8080
  → ChatController 从 HttpOnly Cookie 读取登录凭证
  → AuthService 查询数据库中的未过期登录会话
  → ChatService / ChatMapper 只返回当前用户参加的聊天
```

这里不能让浏览器传一个 `userId=alice` 就信任它，身份必须由服务端确认。

## 2. HTTP 和 WebSocket 分别负责什么

HTTP 用于“发一次请求，拿一次结果”，包括登录、会话列表、历史和申请连接票据。WebSocket 保持连接，让服务端在消息保存后立即向另一端推送，bob 无需定时刷新页面。

`api/chat.ts` 使用 STOMP.js。STOMP 是 WebSocket 上的消息协议；你可以把 destination 类比为 HTTP 路径，把 SEND、SUBSCRIBE 类比为“提交业务消息”和“订阅推送”。STOMP.js 负责协议帧、订阅与连接生命周期，Vue 负责界面。

本轮在设计书的 JSON 协议草案上使用 STOMP destination 区分消息种类，clientMessageId 关联一次发送，不再维护另一套自定义 WebSocket 帧协议。

连接步骤：

1. 已登录浏览器 POST `/api/ws-tickets`。
2. WebSocketTicketService 生成 60 秒有效的一次性随机票据，数据库只保存摘要，并绑定当前登录会话。
3. 浏览器连接 `/ws`，在 STOMP CONNECT 的 `x-chat-ticket` 头发送票据，不将长期登录凭证放进连接 URL。
4. ChatWebSocketConfig 限制 Origin；ChatSocketAuthorization 消费票据并把用户名绑定为 Principal。
5. 客户端只能订阅自己的 `/user/queue/messages`、receipts、errors、ready。不能指定另一个用户名，也不能直接订阅底层公共队列。
6. 订阅后发送 `/app/chat/ready`，服务器回复 READY，再将页面状态变为“实时在线”。这表示当前实时连接可用，不是对方在线或已读。

HTTP 升级阶段检查 Origin，STOMP CONNECT 阶段校验票据；凭证无效时不建立可收发聊天数据的业务会话。票据重复使用、过期、关联登录会话已撤销均无效。

## 3. 从“发送”按钮到数据库

入口：`frontend/src/views/ChatView.vue` 的 sendMessage。

```text
读取 draft，生成 clientMessageId（UUID）
  → api/chat.ts publish
  → STOMP SEND /app/chat/send
  → ChatSocketAuthorization 检查 Principal 的登录会话仍有效
  → ChatSocketController.process()
  → ChatService.send(senderId, conversationId, request)
  → ChatMapper 的 SQL → MySQL
```

请求类似：

```json
{
  "conversationId": "1",
  "clientMessageId": "35ec605b-3b8f-426d-a61d-4ee77679be8b",
  "content": "你好，小博"
}
```

发送人由服务端 Principal 确定。即使在 JSON 中额外写 `senderId`，也不能改变实际发送人。

## 4. ChatService 的事务里做什么

你已有 Java 基础，可以从 `backend/src/main/java/com/example/chat/chat/ChatService.java` 的 `@Transactional send()` 开始读：

1. 验证消息不为空，长度不超过 2000 个 Java/JavaScript UTF-16 单元。
2. 查询 conversation_members，确认发送人是当前会话成员。非成员与不存在的会话都返回“会话不存在或你无权访问”，避免泄露归属。
3. `SELECT last_seq ... FOR UPDATE` 锁住会话计数行，串行分配该会话的消息序号，不使用 `MAX(seq)+1`。
4. 检查 `(sender_id, client_message_id)`。相同内容重复提交，返回原消息；同一个编号换内容或会话则拒绝。
5. 更新 last_seq，再 INSERT messages，查出数据库生成的 ID、创建时间和完整消息。
6. 方法经 Spring 事务代理返回时提交事务。任一步失败，序号更新与消息写入一起回滚。

数据库 SQL 位于 `ChatMapper.java`。`#{conversationId}` 等是参数绑定，不是字符串拼 SQL。`V2__direct_conversation_messages.sql` 增加表及唯一约束；V1 保留原状。

消息 ID 和 seq 在 JSON 中用字符串传输，前端用 BigInt 比较序号，避免大整数精度丢失。数据库统一 UTC，界面转为浏览器本地时间；排序以 seq 为准。

## 5. 对方怎样看到消息

ChatSocketController 调用的是 Spring 注入的 ChatService，因此 `chats.send()` 成功返回时事务已经提交。之后才会：

```text
遍历数据库中的会话成员
  → messaging.convertAndSendToUser(用户名, "/queue/messages", 消息)
  → 用户私有订阅
  → bob 浏览器 onMessage 回调
  → ChatView.mergeMessages 按 messageId 去重、按 seq 排序
  → Vue 更新消息气泡
```

发送者也收到已保存消息。第 3 阶段会在发送时把原文移到待确认气泡，确认后合并为已保存消息，不清空用户后来写的新草稿。后端另发送 SAVED receipt，前端也已订阅并按请求编号处理。界面没有设备 ACK、已读回执，不把“已保存”显示成“已读”。

如果请求暂时没有确认，8 秒后气泡显示“结果未知”；点击“原编号重试”沿用同一 clientMessageId 和原文。第 3 阶段的草稿与待确认气泡按账号暂存在当前标签页 sessionStorage，同一标签页刷新可恢复；退出或关闭标签页前请处理或复制未确认文字。详细说明见 [确认丢失与重试](reliability-flow.md)。

## 6. 刷新、退出和重启

刷新：先恢复登录身份，再 HTTP 查询最新 50 条。分页采用 beforeSeq，点击“加载更早消息”向前查询；授权规则与最新历史一致。

重连：重新申请票据并订阅，连接就绪后重新合并最近 50 条，按消息 ID 去重。本轮没有完整的离线事件流、设备游标和无限量自动补齐；离线较久可刷新并加载更早消息。

退出：AuthService 删除登录会话。实时入站和出站均检查绑定会话是否有效，因此保留旧 WebSocket 也无法继续收发。前端退出后同时关闭自己的连接。

Java 重启：进程内订阅需要重建，MySQL 中的账号、会话、消息保留。若进程在“数据库提交成功”和“推送”之间退出，消息仍可查历史；可靠自动投递由后续 Outbox 阶段解决。

## 7. 亲手看一次数据

chat-system 目录执行：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\inspect-database.ps1
```

对照你刚发的文字，找到 messages 的 conversation_id、seq、sender 和 content。这个脚本只读，不输出数据库密码、完整用户密码哈希或登录凭证。

浏览器按 F12 打开 Network，观察：HTTP 的 conversations/messages 与 ws-tickets；WS 分类中的 /ws 和发送/接收帧。请不要公开连接票据和 Cookie。

## 8. 自测与小练习

两个独立窗口互发一句话 → 刷新 → 停止/重启 → 检查历史。越权自动测试使用临时第三账号，检查列表为空、篡改会话 ID 的 HTTP 查询为 404、WebSocket 发送失败且不落库、非法订阅拒绝；测试后清理临时账号。

小练习：先找到 `ChatView.vue` 的输入框 placeholder，把提示文字改成你喜欢的一句中文，刷新查看变化。然后回答：只改这个提示，需要修改 Java 或数据库吗？

进一步读代码时请重点解释：为什么 Principal 决定发送人，为什么锁住计数行，为什么推送必须放在事务成功返回之后。

## 官方资料

- Spring Framework 6.2 Token Authentication：<https://docs.spring.io/spring-framework/reference/6.2/web/websocket/stomp/authentication-token-based.html>
- Spring 用户目标：<https://docs.spring.io/spring-framework/reference/6.2/web/websocket/stomp/user-destination.html>
- STOMP.js 客户端：<https://stomp-js.github.io/guide/stompjs/using-stompjs-v5.html>

实现参考 Spring Framework 6.2.19 的身份绑定、`MessageMapping` 和 STOMP.js 客户端配置；实际构建和测试使用项目 Spring Boot 管理的依赖。
