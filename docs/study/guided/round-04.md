# 第04轮：好友与群聊为什么不能只做增删改查

前置：第02—03轮。建议2—4小时。本轮用状态、锁与幂等解释业务约束。

## 本轮目标

讲清好友申请、接受、单聊创建；解释建群请求规范化、群主权限、加入起点与重入群版本；能预测并发邀请和重复请求。

## 先补这几个概念

状态机表示允许的状态变更，例如PENDING可以变ACCEPTED或REJECTED；已经ACCEPTED不能再被同一个申请改成REJECTED。接口重复调用不代表应该重复产生数据。

锁顺序用于减少竞争环：两个事务若分别先锁A后锁B、先锁B后锁A，可能相互等待。按编号从小到大锁可以消除这一类相反顺序；它不能保证整个系统没有其他类型死锁。

幂等比较的是一次业务请求。建群不能按群名去重，因为两个群可以同名；同请求编号必须对应相同的规范化载荷。

`TreeSet<Long>`同时去重并按数字排序，所以成员[3,2,2]与[2,3]的规范化结果一致。Java `Set`表达不重复，`List`表达顺序及可重复；这里选择TreeSet有业务意义。

## 源码带读

### 停靠点1：好友申请先锁谁

<!-- source-begin {"file":"java/friend/FriendService.java","start":"    public FriendDtos.RequestView apply(","lines":18} -->
[打开 FriendService.java 第 38 行](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/friend/FriendService.java:38)。以下为当前源码原文节选；看不全的方法请在源文件继续读，摘录不作为独立可编译代码。

```java
    public FriendDtos.RequestView apply(long me, long other, String clientId) {
        if (clientId == null || !clientId.matches("[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}"))
            throw bad("INVALID_REQUEST_ID", "申请编号无效，请刷新后重试");
        lockPair(me, other);
        var previous = friends.byClientId(me, clientId);
        if (previous != null) {
            if (previous.toUserId() != other) throw conflict("REQUEST_ID_CONFLICT", "同一申请编号不能更换目标用户");
            return view(previous);
        }
        if (friends.isFriend(me, other)) throw conflict("ALREADY_FRIENDS", "你们已经是好友，可以直接发消息");
        var pending = friends.pending(pair(me, other));
        if (pending != null) throw conflict("REQUEST_PENDING", pending.fromUserId() == me
                ? "已有待处理申请，请等待对方处理" : "对方已向你申请，请在收到的申请中处理");
        friends.insertRequest(me, other, clientId);
        return view(friends.lockRequest(friends.lastId()));
    }

    @Transactional
```
<!-- source-end -->

按顺序读：校验clientId；lockPair；查当前发起者的旧请求；同编号换目标冲突；已是好友拒绝；同一对用户已有待处理申请则不再插；最后插入并返回。

<!-- source-begin {"file":"java/friend/FriendService.java","start":"    private void lockPair(long a, long b)","lines":7} -->
[打开 FriendService.java 第 93 行](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/friend/FriendService.java:93)。以下为当前源码原文节选；看不全的方法请在源文件继续读，摘录不作为独立可编译代码。

```java
    private void lockPair(long a, long b) {
        if (a == b) throw bad("SELF_FRIENDSHIP", "不能添加自己或与自己创建单聊");
        if (a <= 0 || b <= 0) throw bad("INVALID_USER", "用户编号无效");
        var first = friends.lockUser(Math.min(a, b));
        var second = friends.lockUser(Math.max(a, b));
        if (first == null || second == null) throw new ChatException(HttpStatus.NOT_FOUND, "USER_NOT_FOUND", "用户不存在");
    }
```
<!-- source-end -->

先排除自己与非法id，再按min/max锁用户。不论A申请B还是B申请A，都先锁较小id。`pair`也采用同样顺序，避免“1:2”和“2:1”被当两组关系。

### 停靠点2：接受后要写两行

<!-- source-begin {"file":"java/friend/FriendService.java","start":"    public FriendDtos.RequestView respond(","lines":19} -->
[打开 FriendService.java 第 56 行](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/friend/FriendService.java:56)。以下为当前源码原文节选；看不全的方法请在源文件继续读，摘录不作为独立可编译代码。

```java
    public FriendDtos.RequestView respond(long me, long requestId, boolean accept) {
        var initial = friends.request(requestId);
        if (initial == null || initial.toUserId() != me) throw missingRequest();
        // 所有写操作先按 ID 顺序锁用户，再锁申请，避免双方同时操作时交叉加锁。
        lockPair(initial.fromUserId(), initial.toUserId());
        var request = friends.lockRequest(requestId);
        if (request == null || request.toUserId() != me) throw missingRequest();
        String decision = accept ? "ACCEPTED" : "REJECTED";
        if (request.status().equals(decision)) return view(request);
        if (!request.status().equals("PENDING")) throw conflict("REQUEST_ALREADY_HANDLED", "申请已处理，不能更改原处理结果");
        if (accept) {
            friends.insertFriendship(request.fromUserId(), request.toUserId());
            friends.insertFriendship(request.toUserId(), request.fromUserId());
        }
        friends.decide(requestId, decision);
        return view(friends.lockRequest(requestId));
    }

    @Transactional
```
<!-- source-end -->

第一次查询只用来知道双方是谁及初步归属；获得统一用户锁后再次锁申请并重查，避免拿旧结果决定。相同决定重复返回；相反决定报已处理。接受要插A→B与B→A两个方向，和申请状态一起提交，不能第一行成功就向前端宣告成为好友。

继续看openDirect：必须双向好友成立；direct_pair_key按用户对唯一；会话不存在才建，否则返回原会话。群聊与单聊都进入同一消息可靠链路。

### 停靠点3：建群如何判断重复

<!-- source-begin {"file":"java/group/GroupService.java","start":"    public ChatDtos.ConversationView create(","lines":32} -->
[打开 GroupService.java 第 22 行](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/group/GroupService.java:22)。以下为当前源码原文节选；看不全的方法请在源文件继续读，摘录不作为独立可编译代码。

```java
    public ChatDtos.ConversationView create(long me, GroupDtos.Create body) {
        String name=body.name()==null?"":body.name().trim();
        if(name.isBlank() || name.length()>60 || name.chars().anyMatch(Character::isISOControl))
            throw bad("INVALID_GROUP_NAME","群名称需要 1–60 个字符，不能包含控制字符");
        if(body.clientRequestId()==null || !body.clientRequestId().matches("[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}"))
            throw bad("INVALID_REQUEST_ID","建群请求编号无效");
        if(body.memberIds()==null || body.memberIds().isEmpty() || body.memberIds().size()>49)
            throw bad("GROUP_SIZE_LIMIT","创建时请选择 1–49 名好友，每群最多 50 人");
        var members=new TreeSet<Long>();
        for(String id:body.memberIds()) {
            long user=id(id);
            if(user==me) throw bad("INVALID_GROUP_MEMBER","不需要选择自己，群主会自动加入");
            members.add(user);
        }
        String hash=hash(name+"\n"+members);
        // 同一创建者的请求先串行化；不以群名判断是否重复。
        if(friends.lockUser(me)==null) throw missing();
        var previous=groups.byRequest(me,body.clientRequestId());
        if(previous!=null) {
            if(!previous.createPayloadHash().equals(hash)) throw conflict("CREATE_REQUEST_CONFLICT","同一建群编号不能更换群名称或成员");
            if(!previous.status().equals("ACTIVE")) throw missing();
            return conversation(me,previous.id());
        }
        for(long user:members) requireFriend(me,user);
        groups.insert(name,me,body.clientRequestId(),hash);
        long group=chats.lastInsertedConversationId();
        groups.join(group,me,"OWNER",1);
        for(long user:members) groups.join(group,user,"MEMBER",1);
        return conversation(me,group);
    }

    @Transactional
```
<!-- source-end -->

先trim群名，检查长度/控制字符、请求编号和初始成员数量；把成员放TreeSet；`hash(name+"\n"+members)`得到规范载荷摘要。锁创建者后按(owner,clientRequestId)找旧群，相同摘要返回原群，改变名称或成员冲突。

新建时验证每个成员都是创建者好友，插conversations，再插群主和成员。默认最多群主+49人。原始输入列表size校验在去重之前，因此50个重复编号也不会因为最后只剩一个成员就被接受。

### 停靠点4：新成员为何看不到旧消息

<!-- source-begin {"file":"java/group/GroupService.java","start":"    public GroupDtos.Detail invite(","lines":11} -->
[打开 GroupService.java 第 57 行](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/group/GroupService.java:57)。以下为当前源码原文节选；看不全的方法请在源文件继续读，摘录不作为独立可编译代码。

```java
    public GroupDtos.Detail invite(long me,long group,long user) {
        var row=requireOwner(me,group);
        if(user==me) throw bad("INVALID_GROUP_MEMBER","群主已经在群内");
        requireFriend(me,user);
        if(!"ACTIVE".equals(groups.memberStatus(group,user))) {
            if(groups.size(group)>=50) throw conflict("GROUP_FULL","群人数已达 50 人上限");
            // 与发送锁同一个会话行；下一条 seq 才是新成员可见的第一条。
            groups.join(group,user,"MEMBER",row.lastSeq()+1);
        }
        return detailOf(row);
    }
```
<!-- source-end -->

requireOwner先锁会话并核对当前成员、群状态和owner；好友关系有效，且不在ACTIVE状态时才检查容量和join。joined_seq取lastSeq+1；发送也锁同一会话行，因此邀请与发送有可确定的先后。

<!-- source-begin {"file":"java/group/GroupMapper.java","start":"        INSERT INTO conversation_members(conversation_id,user_id,role,joined_seq)","lines":6} -->
[打开 GroupMapper.java 第 22 行](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/group/GroupMapper.java:22)。以下为当前源码原文节选；看不全的方法请在源文件继续读，摘录不作为独立可编译代码。

```java
        INSERT INTO conversation_members(conversation_id,user_id,role,joined_seq)
        VALUES(#{group},#{user},#{role},#{seq})
        ON DUPLICATE KEY UPDATE role=VALUES(role),status='ACTIVE',joined_seq=VALUES(joined_seq),
            joined_at=CURRENT_TIMESTAMP(6),membership_version=membership_version+1
        """)
    int join(@Param("group") long group, @Param("user") long user, @Param("role") String role, @Param("seq") long seq);
```
<!-- source-end -->

首次插入使用初始版本；旧行重入时状态恢复ACTIVE、起点更新、membership_version+1。重复邀请当前ACTIVE成员不会执行join，因此不会重置起点。旧的前端缓存和游标带旧版本，之后会被拒绝。

## 手算一遍

群G当前last_seq=80，B不在群：

1. 邀请先取得会话锁，加入B，joined_seq=81，提交。
2. 发送者取得同一锁，把新消息保存为81。B可以读81。
3. 若发送先提交81、邀请后执行，则B的joined_seq=82；B看不到81。
4. B后来在100时被移除，120时重新加入，joined_seq=121、版本从1变2；旧版本缓存不能继续作为当前成员数据。

再演算人数：当前49人，群主同时邀请C/D。会话锁让两个邀请串行，一个到50，另一个看到50后GROUP_FULL。此时重复邀请已在群成员不会把人数加到51。

## 动手练习

1. 画好友状态图，给“重复相同决定”“重复相反决定”“拒绝后新编号再申请”各写一行结果。
2. 用TreeSet手算成员[5,3,3]和[3,5]的hash输入；再换群名，说明为什么原编号应冲突。
3. 阅读`FriendIntegrationTest#secondFriendshipInsertFailureRollsBackBothRelationsAndDecision`，指出断言如何证明没有半份好友关系。
4. 定向运行`FriendIntegrationTest,GroupIntegrationTest`，先Preview。重点读群测试中的`createsOwnerAndMembersWithIdempotentCanonicalPayload`、`newJoinHasSequenceBoundaryAndRepeatedInviteDoesNotResetIt`、`concurrentInvitesRespectFiftyPersonLimitAndDuplicateAtLimitWorks`。
5. 手工建立一个学习群，先发旧消息再邀请新成员，确认可见范围；移除/重入后再发新消息。记下每次last_seq、joined_seq和membership_version，只读SQL方法见[命令手册](D:/CodexWork/chat-system/docs/study/commands.md)。

预期：旧消息保留但不向新成员开放；重入是新权限范围。若页面仍见旧缓存，先记录当前版本与网络响应；别仅刷新后“看起来正常”就跳过缓存问题，第10轮有专门处理。

<!-- tests-begin {"tests":"FriendIntegrationTest,GroupIntegrationTest"} -->
### 本轮定向测试命令

先预览，再实际执行；两个命令按顺序分别运行。Preview不会启动服务或执行测试，实际命令会使用隔离测试库并留下报告。范围与断言按上文解释。

```powershell
Set-Location 'D:\CodexWork\chat-system'
powershell -NoProfile -ExecutionPolicy Bypass -File .\docs\study\tools\run-focused-tests.ps1 -Tests "FriendIntegrationTest,GroupIntegrationTest" -Preview
```

预览路径与选择正确后运行：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\docs\study\tools\run-focused-tests.ps1 -Tests "FriendIntegrationTest,GroupIntegrationTest"
```

本次结果查看命令最后打印的Evidence目录，读取其中run.json与Surefire报告。没有实际运行成功时，在进度中写“待实操”。
<!-- tests-end -->

## 闭卷检查

先画两事务/状态图，再回答。

1. 重复接受、接受后改拒绝、拒绝后沿原编号申请，各是什么结果？
2. lockPair为什么按min/max锁？能由此保证全系统绝无死锁吗？
3. 成员[5,3,3]与[3,5]是否相同载荷？换群名后呢？
4. 重复邀请当前成员与移除后重入，对joined_seq/version有什么区别？
5. 当前49人同时邀请两名新成员，为什么不能最终51人？

## 参考答案

1. 接受重复请求返回原状态，相反决定冲突；被拒申请沿用旧编号仍返回旧结果，新申请要用新编号。
2. min/max统一锁序减少双方交叉操作死锁；不能仅凭这一个方法保证系统所有锁都无环。
3. [5,3,3]与[3,5]规范化相同；群名不同导致摘要不同。
4. 邀请当前成员不重置joined_seq；离开重入才创建新的成员版本。
5. 49人同时邀请的容量约束依靠会话锁内检查与更新；仅前端按钮禁用不能挡并发API请求。

## 验收标准

- [ ] 能写完整好友状态与双向关系的事务变化。
- [ ] 能指出规范化、幂等键和payload hash各解决什么。
- [ ] 邀请/发送先后两种情况与重入群演算正确。
- [ ] 有业务测试结果及可见范围操作记录。
- [ ] 能解释保留数据与撤销访问的区别，不声称删除历史实现权限。

## 面试表达

“业务操作用状态机和幂等编号应对重试，好友操作统一用户锁顺序；群成员变更与消息发送锁同一会话，加入起点和成员版本限制当前可见范围，群聊继续复用消息保存与投递链路。”

下一轮：[第05轮：长连接与线程](D:/CodexWork/chat-system/docs/study/guided/round-05.md)。
