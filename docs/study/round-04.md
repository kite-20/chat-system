# 第04轮：好友、单聊、群聊与成员边界

**先读[本轮详细源码带读](D:/CodexWork/chat-system/docs/study/guided/round-04.md)。本文保留作提纲。**

前置：第03轮。建议2-4小时。

## 目标

理解消息属于哪个业务会话、谁能加入和操作；能够解释群成员变更为什么会影响历史、投递和设备同步。

## 本轮材料

- 源码：[FriendController](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/friend/FriendController.java)、[FriendService](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/friend/FriendService.java)、[FriendMapper](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/friend/FriendMapper.java)。
- 源码：[GroupController](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/group/GroupController.java)、[GroupService](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/group/GroupService.java)、[GroupMapper](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/group/GroupMapper.java)。
- 页面：[FriendsPanel](D:/CodexWork/chat-system/frontend/src/views/FriendsPanel.vue)、[GroupsPanel](D:/CodexWork/chat-system/frontend/src/views/GroupsPanel.vue)。
- 测试：[FriendIntegrationTest](D:/CodexWork/chat-system/backend/src/test/java/com/example/chat/friend/FriendIntegrationTest.java)、[GroupIntegrationTest](D:/CodexWork/chat-system/backend/src/test/java/com/example/chat/group/GroupIntegrationTest.java)。
- 旧背景：[好友说明](D:/CodexWork/chat-system/docs/friend-flow.md)、[群聊说明](D:/CodexWork/chat-system/docs/group-flow.md)。

## 先理解

好友申请是一个状态机：PENDING经接收方明确决定为ACCEPTED或REJECTED。接受需要创建双向好友关系，这些相关写入处于同一事务。请求幂等键、待处理用户对的唯一约束和有序锁分别处理不同竞争。

单聊通过规范化的用户对复用，不是每次点击好友都新建会话。群聊增加owner、状态和成员记录。只有当前有权限的人能操作，前端隐藏按钮不能替代后端检查。

成员的 `joined_seq` 是本次加入的消息可见起点；`membership_version` 标识成员身份变更，旧游标和缓存必须重新核验。例如移除时已有seq100，重加时last_seq=110，新加入起点为111，就不能用旧游标取101-110。撤权能阻止后续访问，不能让对方忘掉过去已经看过的内容。

## 操作步骤

1. 画申请的状态机，读apply/respond，定位双向关系写入及回滚点。
2. 用alice向尚未成为好友的演示账号申请，接收并打开单聊；若之前已成好友，保留现状，使用测试中的独立数据验证申请。
3. 创建一个学习群，至少包含alice和bob；重复点击已有好友打开单聊，确认复用逻辑。
4. 群主移除bob，随后发送新消息；验证bob不能继续访问群的有效业务入口。重新邀请后记录本次可见起点。
5. 写操作权限表：建群、邀请、移除、退群、解散分别由谁执行；从Service找判断。
6. 运行 `-Tests "FriendIntegrationTest,GroupIntegrationTest"`，命令格式见命令手册。
7. 精读一个回滚测试、一个并发测试和 `removedAndRejoinedMemberCannotReadOrReplayOldMessages`；逐项解释准备、动作、断言。
8. 对照DTO和前端API，找到群创建请求的幂等编号，不把它与消息clientMessageId混为一谈。

本轮关键流程：群成员操作与消息发送/历史查询锁定同一会话行，配合当前成员状态和加入起点，防止延迟操作使用旧权限。

## 验收标准

- [ ] 申请状态机、双向好友事务、单聊复用能讲清。
- [ ] 群操作权限表正确，能从源码定位。
- [ ] 用具体序号演算移除和重新加入后的可见范围。
- [ ] 理解membership_version为什么影响游标、缓存及ACK。
- [ ] 两个业务测试类实际通过，至少讲清一个竞争反例。
- [ ] 业务与通信职责边界明确：业务维护成员事实，网关投递时检查事实。

## 自测题

1. 接收方未同意，双向发送好友申请是否应直接成为好友？
2. 接受申请只成功插入一条方向关系，为什么需要回滚？
3. 重复打开同一好友是否应新建不同单聊？
4. 加入起点111的成员能否靠伪造afterSeq=0读取seq105？
5. 仅在页面隐藏“解散群”按钮能否保证普通成员无权解散？

## 卡住时

把Service的每个权限分支写成一句业务规则。手工页面缺少某个边界操作时，用已有测试的真实接口和断言验证，不直接改库跳过规则。群成员并发和锁在第06轮继续衔接。

通过后进入[第05轮](D:/CodexWork/chat-system/docs/study/round-05.md)。
