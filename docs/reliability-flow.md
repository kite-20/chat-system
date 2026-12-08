# 第 3 阶段：确认丢失与原编号重试

第3阶段学习记录。原编号重试和SAVED回执继续沿用；第7A已把消息广播移至事务Outbox，现行发送/重投流程见[outbox-flow.md](outbox-flow.md)。

本轮沿用原来的 Java 事务、唯一约束和 beforeSeq 查询，不增加数据库表、不修改已执行的 V1/V2 迁移，也不升级依赖版本。新增部分主要在 Vue 页面与真实故障验收。

## 先理解两个不同的问题

“数据库有没有保存”和“浏览器有没有收到证明”是两件事。Java 先提交事务，再发送确认；提交与确认之间可能断网或进程退出。页面等 8 秒没收到响应，只能说明“没有收到确认”，无法推出“数据库没写入”。

| 页面状态 | 依据 | 下一步 |
| --- | --- | --- |
| 发送中 | 已尝试发送，仍在等待服务端结果 | 等待确认 |
| 已保存 | 收到服务端 SAVED，或服务端提交后的完整消息/数据库历史 | 可以继续聊天；不等于送达或已读 |
| 发送失败 | 本地连接未就绪，或 Java 明确拒绝无效/冲突请求 | 网络失败恢复后原编号重试；无效内容须修正为新请求 |
| 结果未知 | 确认超时、在途断线，或数据库/事务结果无法确认 | 保留原文，原编号重试 |

同一内容也可以被用户故意发送两次。因此，去重依据不是“文字是否相同”，而是发送人和 clientMessageId。新消息生成新编号；同一消息的重试沿用旧编号和原始内容。

## 跟踪一次完整流程

1. `frontend/src/views/ChatView.vue` 的 `sendMessage()` 生成 UUID，把会话编号、原文、创建时间存入 outgoing；草稿移到消息气泡，输入框可以继续写下一条。`transmit()` 只读取这个对象，不从输入框重新取重试内容。
2. `frontend/src/api/chat.ts` 的 `publish()` 将 JSON 发到 STOMP `/app/chat/send`。这里是长连接上的应用请求，不是 Java 方法的本地调用；“publish 返回”只表示客户端完成了发送动作。
3. `ChatSocketAuthorization.java` 从已验证的登录会话绑定 Principal。`ChatSocketController.java` 的 `process()` 根据 Principal 确定真正发送人，再调用 Spring 管理的 `ChatService.send()`。
4. `ChatService.java` 的 `@Transactional send()` 校验成员和内容，计算会话+原文的 SHA-256，锁定会话计数行，再查询发送人+clientMessageId。如果没有旧消息，就分配 seq 并插入消息。任一步失败，更新计数与插入一起回滚。
5. `ChatMapper.java` 用 `FOR UPDATE` 完成锁定查询；V2 中 `(sender_id, client_message_id)` 唯一约束和 `(conversation_id, seq)` 唯一约束提供数据库兜底。不是无锁地执行 `MAX(seq)+1`。
6. 事务方法通过 Spring 代理正常返回给 Controller 时，事务已提交。Controller 才推送 `/user/queue/messages` 和 `/user/queue/receipts`，其中包含原请求编号、已保存消息 ID 和 seq。
7. 如果这两个返回帧都丢失，数据库已有记录，页面 8 秒后变为“结果未知”；原消息与编号仍在气泡和当前标签页的暂存中。
8. 点击“原编号重试”调用同一 `transmit(item)`。Java 查询到旧记录，比较 payload_hash：相同就直接返回旧 MessageView，不递增 seq、不插入新行；如果改了内容或会话，则返回 `CLIENT_MESSAGE_ID_CONFLICT`。
9. 页面按 clientMessageId 处理 SAVED/错误，按 messageId 合并完整消息并去重。与旧消息无关的新草稿不会被清空。重试可能使对方再次收到旧消息，但界面按 messageId 只展示一条。

可以把这个机制理解为 Java 中的“带操作编号的命令”：重试同一命令拿到同一结果，不能把编号当成可随意复用的参数。

## 暂存和刷新

`ChatView.vue` 的 `watch()` 将草稿和待确认列表保存在 `sessionStorage`，键含当前用户 ID，内容不包含密码或会话凭证。刷新后，原来的 sending 转成 unknown；从 MySQL 加载到匹配的完整消息后，会消除对应的本地待确认气泡。退出登录会清理当前账号的暂存。

这是当前标签页的恢复能力。关闭标签页或隐私窗口后不承诺恢复，关闭前请处理或复制未确认文字；浏览器禁止暂存时显示提示。数据库中已经保存的消息仍能通过历史查询获取。

## 历史分页为什么不会重复

`ChatService.history()` 每次多查一条用于判断 hasMore，把本页最小 seq 作为 nextBeforeSeq。下一页严格查询 `seq < beforeSeq`，所以当前页边界不会再次出现。新消息的序号更大，不会挤动这个向上分页边界。

`ChatView.vue` 保存服务器返回的 nextBeforeSeq；请求成功才推进游标，失败保留旧值。合并记录时使用 Map(messageId → message)，然后按 BigInt(seq) 排序，避免实时回显与历史交接出现重复气泡。

`loadOlder()` 在响应到达时记录第一条可见旧消息的屏幕位置，合并历史并清除旧错误提示，`await nextTick()` 等 Vue 完成 DOM 更新，再按同一消息的位置差修正 scrollTop。关闭浏览器自动滚动锚定，避免浏览器和代码同时补偿。接收新消息时，仅在用户原本接近底部才自动跟随。

官方依据：Vue `nextTick()` <https://vuejs.org/api/general#nexttick>。项目沿用 Vue 3.5.44。

## 实际故障验收如何运行

停止开发服务后，在 frontend 中执行 `npm.cmd run test:stage3`。脚本启动真实 Java、Vite 和 Edge，复用现有 MySQL；Playwright 的 WebSocketRoute.connectToServer() 接真实服务，仅按场景拦截指定方向的帧，不伪造成功响应。API 语义已核对项目现有 Playwright 包内官方类型文档；公开说明为 <https://playwright.dev/docs/api/class-websocketroute>。

- 丢弃请求：Java 未收到，数据库零条，前端等候超时。
- 丢弃保存后的发送者回显和 SAVED：bob 已收到，数据库一条，但 alice 等候超时。
- 两种情况恢复转发并原编号重试：分别新增第一条或返回原记录。
- 实际停止 Java：在途请求转未知；离线发送保留为失败；Java 恢复后人工原编号重试。
- 超长协议内容、同编号改内容：真实 Java 返回拒绝，数据库不增加记录。
- 125 条真实接口生成的历史：多页结果与 MySQL 全量 ID 逐项比较，测量加载前后锚点偏移；HTTP 503 后重试不跳页。

最终证据见 `stage-3.md` 和 `evidence/stage3-result.json`。这证明本机小负载下的客户端恢复和幂等性；未实现设备 ACK、完整离线补齐、Outbox 或消息队列自动投递。

## 一个小练习

找到 `ChatService.send()` 中返回 previous 的分支，回答：为什么这次没有执行 updateLastSeq？然后找到 `transmit()`，确认为什么更改输入框不会改变已经排队的那条消息。可先只读代码，不需要改数据库或工具版本。
