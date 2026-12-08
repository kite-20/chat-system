# 设备登录、多端收发与指定退出

第7A已将控制器消息广播替换为事务Outbox，见[outbox-flow.md](outbox-flow.md)。本文6A阶段的设备授权、连接绑定和撤销规则继续沿用。

本文件对应第 6A 阶段。用已有 Java 基础理解：账号是 User，设备是这个 User 下的一条关联记录；登录会话是服务端签发的、有有效期的凭证记录；WebSocket 是绑定某次登录会话的一次实时连接。

## 先分清三种身份

| 对象 | 保存位置 | 何时改变 | 有什么用 |
| --- | --- | --- | --- |
| 用户 users | MySQL | 切换账号 | 好友、群成员和消息发送者的业务身份 |
| 设备 devices | MySQL；浏览器 localStorage 保存随机 clientDeviceKey | 新隔离浏览器或清理站点存储 | 在同一账号下关联设备名称、活动时间、撤销状态 |
| 登录会话 login_sessions | MySQL 保存 token_hash；浏览器 HttpOnly Cookie 保存原凭证 | 登录会轮换；撤销/到期后无效 | 证明已经通过密码验证 |
| 实时连接 | Java 进程与浏览器内存 | 每次重连 | 双向传输 STOMP 消息，绑定 sessionHash |
| 页面缓存范围 loginId | 登录会话中的随机 browser_state_id，公开给当前页面 | 每次登录轮换 | 区分同账号不同次登录的草稿/待确认数据，不能授权 |

一个设备可以有多个标签页和实时连接，它们可能共享 Cookie。A1/A2 必须使用两个隔离浏览器环境。设备的 ACTIVE 表示至少一个登录会话未过期且未撤销，不等于网络实时在线。

## 登录 → 会话 → 连接 → 多端消息

1. `frontend/src/api/auth.ts` 仅在本浏览器生成随机 UUID，保存在 `chat-device-key`；提交账号、密码、设备 key 和由浏览器类型组成的名称。没有收集硬件指纹或保存完整 User-Agent。
2. `auth/AuthController.java` 校验格式，调用 `AuthService.login()`。先 BCrypt 校验密码，再按 `(user_id,client_device_key)` 建立/复用设备，轮换该设备旧登录会话。另一设备的登录会话保持有效。同浏览器切换账号时，也轮换请求携带的旧 Cookie。
3. `DeviceMapper.upsert()` 的唯一索引保证同账号同设备不重复；不同用户即使提交相同 key，也对应不同设备。登录/设备撤销事务采用 READ COMMITTED，避免并发首次登录在空会话索引范围产生间隙锁死锁；设备行锁仍保护同设备轮换。
4. 登录会话保存 SHA-256 凭证摘要、device_id、12 小时到期时间及随机 browser_state_id。Cookie 仍为 `CHAT_SESSION`，HttpOnly、SameSite=Strict、Path=/api。公开的 deviceId/loginId 与真正的 Cookie 凭证各有用途。
5. `App.vue` 按 loginId 创建 ChatView；`sessionScope.ts` 清掉其他登录范围的暂存。当前页面保留每会话内存消息和连续游标；刷新从最新 50 条重新建立基线。
6. `api/chat.ts` 用 Cookie 申请一次性短时 WebSocket 票据。`ChatSocketAuthorization.preSend()` 消费票据并检查绑定的登录会话，把 `SocketUser(username,userId,sessionHash)` 设为 Principal。
7. A1 发送时，`ChatSocketController.process()` 调用 `ChatService.sendAuthenticated()`。后者在消息事务内锁定并检查登录会话，再复用 `send()` 的成员校验、会话 seq 锁、请求编号去重和消息 INSERT。事务提交后，controller 向每个成员的用户队列推送同一个已保存消息对象。
8. A1、A2 的 Principal 名称都是 A，订阅同一个用户消息目的地。Spring 将其映射到各自连接队列，所以 A1/A2/B 都收到同一条 messageId；数据库只保存一条。`ConversationSync.merge()` 用 messageId 去重、BigInt(seq) 排序。

可在 Java 中依次设置断点：`AuthService.login()` → `ChatSocketAuthorization.preSend()` 的 CONNECT 分支 → `ChatSocketController.process()` → `ChatService.sendAuthenticated()` → `ChatService.send()`。消息落库后再看 `convertAndSendToUser()` 循环。

## 指定设备退出 → 撤销登录态 → 拒绝旧连接

1. `DevicesPanel.vue` 请求 `GET /api/devices`，只得到当前账号的设备；点击某一行发送 `POST /api/devices/{id}/revoke`。
2. `DeviceController` 从 Cookie 取得当前用户，不能从正文或 query 参数指定操作者。`AuthService.revokeDevice()` 使用 `DeviceMapper.lockOwned(id,userId)` 检查归属并加锁，不属于本人返回 404。
3. 同一事务将设备的 revoked_at 和该设备所有登录会话的 revoked_at 写入数据库。重复退出保留已退出结果。其他设备的会话不变。
4. `SessionsRevoked` 是进程内事件。`ChatSocketAuthorization.revoked()` 只在事务提交后关闭这些登录会话对应的全部 WebSocket。回滚不触发关闭；数据库是权限依据。
5. 旧 Cookie：`SessionMapper.findUser()` 联合检查 session 到期、session 撤销、device 撤销，之后返回 401。历史、补齐、设备和其他业务接口继续通过这条登录检查。旧票据即使没使用，也无法通过 CONNECT 后的同一检查。
6. 旧连接：入站 preSend 与实际执行前 beforeHandle 检查登录；发送事务再次锁定会话检查。出站 preSend 与 beforeHandle 也检查登录和群成员/本次加入范围。物理关闭即使尚未被浏览器观察到，也不能继续绕过数据库授权。
7. `api/chat.ts` 收到当前登录范围的 401，触发 `chat-session-invalid`；`App.vue` 卸载 ChatView，清草稿/待确认暂存并返回中文登录页。关闭连接后的票据请求或每 5 秒会话轮询会发现失效。网络不通时无法保证立即出现登录页。
8. API 的可选 `X-Chat-Login` 是页面身份一致性检查：旧标签页不能借用同浏览器中另一次登录的新 Cookie 操作新账号。它只加一道一致性检查，不能代替 Cookie，也不是必须保密的令牌。

SQL 授权来自登录 Cookie → login_sessions → devices.user_id，并检查设备属于该用户。知道一个设备 UUID 不能获得登录凭证，也不能退出其他用户的设备。退出接口使用 POST，继续要求来源检查和 X-Requested-With。

## 为什么 A1 在线不能推进 A2 的进度

A1 收到 seq=130，只能证明 A1 页面有这条消息。A2 离线时可能仍连续到 seq=3；若用 A1 的 130 覆盖 A2 的进度，A2 就会跳过 4～130。

本轮 A1/A2 各有独立的 `ConversationSync` 对象，每个会话的消息、成员版本和连续游标一起保存在该页面内存里。恢复时 A2 用自己的 afterSeq，固定 throughSeq，逐页补齐；实时收到更大 seq 不能跨越缺口。没有新增设备游标表、设备 ACK 或用户收件箱事件流。

历史 beforeSeq 向前翻旧记录；补齐 afterSeq 向后补新记录。刷新不读取孤立持久游标，先取最新一页；相同登录的草稿与待确认消息可由 sessionStorage 恢复，重新登录使用新 loginId。消息缓存仍不是永久离线存储。

## 兼容与边界

- V1～V4 不修改。新增 V5 先为每份既有登录会话分配设备和页面状态编号，保留 token_hash、expires_at。旧 Cookie 无需重新登录；设备名称为“既有登录（迁移）”。以前没有 key，无法可靠识别这些记录属于哪个浏览器，所以不把它们猜测合并。
- 旧浏览器之后主动重新登录时会使用自己的随机 key，可能出现一条新设备；原旧会话被轮换后，迁移设备会显示已过期。不会删除原账号、好友、会话或消息。
- 同设备重新登录使旧凭证失效；已退出设备登录时复用本人对应设备记录、恢复有效并换新凭证和 loginId。设备名可以相同，页面用编号和当前标记区分。
- 最近活动按约 60 秒节流更新；鉴权每次仍查数据库，不缓存“有效”授权结论。设备状态在 Java 重启后由 MySQL 恢复；实时连接需要重新建立。
- 单 Java 实例，进程内关闭通知和 Spring simple broker。没有 Redis、MQ、Outbox、持久设备游标、ACK、已读、慢连接或公网负载验收。
- 已合法收到的历史副本和已经发到网络的数据不能收回；撤销阻止后续授权和投递。页面收到失效通知后销毁缓存及进行中的补齐，迟到结果不会恢复聊天界面。
