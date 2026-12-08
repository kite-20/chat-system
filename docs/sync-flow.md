# 第 5 阶段：断线后怎样追上消息

面向已有 Java 基础的阅读顺序：`ChatView.vue` → `api/conversationSync.ts` → `api/chat.ts` → `ChatController.sync()` → `ChatService.sync()` → `ChatMapper.findAfter()`。

## 范围与数据

本轮完成单个浏览器身份中，各单聊/群聊的断线补齐。不新建表，不修改 V1～V4，不重置数据库。消息排序与查询继续使用 `(conversation_id, seq)` 索引。设计书中的用户收件箱事件流和设备持久游标是后续多端方案；本轮按会话实现，不把它当作已完成设备 ACK 或多端同步。

缓存由 `ConversationSync` 按 conversationId 保存；群缓存还绑定 membershipVersion。消息数组、连续游标、历史游标一起保存在内存。浏览器刷新后这些缓存一起消失，重新读取最新一页；sessionStorage 仍只保存原有草稿、待确认原文和请求编号，不单独保存补齐游标。

这保证不会出现“本地游标已经 100，但对应消息丢了，直接从 101 开始”的恢复错误。刷新后的更早历史依然可向上分页，不要求每次登录都下载全部消息。

## 两个游标各回答什么

| 名称 | 问题 | 方向 | 例子 |
| --- | --- | --- | --- |
| nextBeforeSeq | 这条之前还有什么旧消息？ | 向更小序号查询 | seq < 71 |
| 连续 cursor / nextAfterSeq | 上次同步位置之后有什么新消息？ | 向更大序号查询 | seq > 120 |

加载更早历史不会让补齐游标倒退。实时收到最大序号也不能直接当作补齐进度。

## 1. 首屏建立一致的基线

`GET /api/conversations/{id}/messages?limit=50` 除原字段外，增加 snapshotSeq、membershipVersion、joinedSeq。

Java 的 `ChatService.history()` 锁住会话行，检查当前成员，在同一个事务里取得最新序号、成员版本和历史。假设会话已有 120 条，首屏拿到 71～120，snapshotSeq=120。1～70 是有意保留给“加载更早”的旧历史，不属于断线缺口。

前端先合并首屏，再设置基线 120。若首屏返回前实时已经收到 122，则暂存 122，仍要补 121 才能推进到 122。连接 ready 后再次补齐，覆盖读取首屏和建立实时订阅之间的窗口。

## 2. 重连与分批补齐

`api/chat.ts` 复用 STOMP.js 的自动重连。每次重连重新申请一次性票据，重新订阅本人队列；收到应用层 READY 后，对所有可访问会话再次执行补齐，覆盖首屏读取和订阅建立之间的窗口。手动“重新连接”及浏览器 online 事件也走同一路径；重复点击串行处理，旧连接强制关闭，避免等待失联连接的正常关闭握手。配置 10 秒心跳帮助发现没有正常关闭的连接；真实检测时间受调度和浏览器后台限制，不保证恰好 10 秒。

```http
GET /api/conversations/{id}/sync?afterSeq=120&membershipVersion=1&limit=50
```

首次请求捕获服务端当前 last_seq，作为本轮 throughSeq，例如 245。后续请求固定这个上界：

```http
GET /api/conversations/{id}/sync?afterSeq=170&throughSeq=245&membershipVersion=1&limit=50
```

响应包含 messages、nextAfterSeq、throughSeq、hasMore、membershipVersion 和 joinedSeq。limit 为 1～100，页面使用 50；负数、超前游标、无效上界返回 400。

SQL 核心条件：

```sql
m.conversation_id = :conversationId
AND m.seq > :afterSeq AND m.seq <= :throughSeq
AND c.status = 'ACTIVE' AND cm.status = 'ACTIVE'
AND m.seq >= cm.joined_seq
ORDER BY m.seq ASC
LIMIT :pageSizePlusOne
```

固定上界让一轮可以完成；若实时消息又暴露更远的缺口，再启动下一轮。当前无消息删除/过期，事务分配的会话 seq 连续，因此能够按连续序号验证缺口；未来引入删除或保留期限必须调整协议。

## 3. 合并不等于推进

`ConversationSync.merge()` 按 messageId 去重、按 BigInt(seq) 排序，然后检查当前游标的下一个序号是否存在。

```text
cursor=100，实时先收到 105
显示/暂存 105，但 cursor 仍为 100
补齐 101、102：cursor=102
补齐 103、104：连续接上已缓存的 105，cursor=105
```

补齐响应宣称的 nextAfterSeq 超过本地已连续合并位置时，页面报错并保留原进度。请求失败不清空已经收到的消息；“重试补齐”从实际成功位置继续，不从最大序号跳跃。

当前实现还利用每 5 秒会话列表中的 lastSeq 发现静默漏帧。它是对实时通道的补充，不是数据库 Outbox 或可靠主动投递。

## 4. 待确认消息怎样恢复

发送重试解决“这次发送到底有没有保存”，用同一个 clientMessageId 再提交，服务端返回原消息或保存一次。

接收补齐解决“我漏收了哪些已经保存的消息”，只读取数据库，不重新发送。

补齐拿到自己发送的消息时，ChatView 用会话、clientMessageId 和本次成员版本匹配待确认记录，再移除本地待确认气泡，让数据库记录显示“已保存”。没有借此生成新编号或自动重发。

刷新后初始只取最近 50 条；若某条更旧的待确认消息未落在这页，仍保留原文，可加载对应历史或原编号重试确认。未保存的失败消息不会因为“补齐结束”被错误标记已保存。

## 5. 权限和迟到响应

每页 Java 都锁与发送/成员变更相同的会话行，重新检查会话 ACTIVE、成员 ACTIVE、membershipVersion，并在 SQL 再限制 joined_seq。非成员 404；旧成员版本 409。不能仅凭旧游标继续读取。

前端移除缓存时取消该缓存的 AbortController；异步响应还必须确认“缓存对象仍是当前那一个”。退出、移除或解散后，已失效缓存的响应不会重新灌入页面；重新加入创建新版本缓存。切换会话不会取消其他有效会话的补齐，但只更新对应缓存，不能覆盖当前会话。

退出登录/组件销毁时取消全部请求、关闭实时连接并忽略迟到回调。发送和 WebSocket 出站仍执行第 4B 阶段权限检查。

合法查询在撤权前已经生成并发向网络的内容无法远程收回。前端识别到撤权后取消/忽略旧响应；服务端保证后续页请求按当前权限检查，不宣称能撤回用户已得到的副本。

## 6. 页面状态与滚动

连接状态与补齐状态分开：实时在线表示连接可用；“正在补齐”表示历史缺口仍在恢复；“补齐失败”保留错误及手动重试按钮。补齐完成不代表已读。

阅读旧消息时，不在底部就不自动滚到底；向前追加新消息不改变旧锚点。向上加载更早历史继续使用原锚点恢复逻辑。每个会话自己的缓存还保留历史分页进度；切换后默认滚到该会话最新消息。

亲手观察：开发者工具 Network 的 WS 和 sync 请求；检查 afterSeq 逐页推进、throughSeq 在同一轮固定，再对照 Java 的行锁及 Mapper SQL。
