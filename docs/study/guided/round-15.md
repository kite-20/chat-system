# 第15轮：自己完成一次群名规则变更

前置：第00—14轮。建议4—6小时。这一轮给你需求、定位方法、测试模板和验收；**教材制作没有替你修改业务代码**，独立完成才算结业。

## 本轮目标

独立把新建群名上限从60改为40，覆盖前后端、边界与旧数据；完成测试、重建、演示与回归说明；脱离讲义讲清一次完整改动。

## 先补这几个概念

需求不只是把一个数字替换掉。已有数据、重试请求、前端约束和数据库容量都有兼容性；“代码能编译”也不等于行为符合新规则。

边界值测试紧贴39/40/41；等价类区分有效、空白、控制字符、同编号同载荷、同编号不同载荷。回归验证旧功能没被新规则破坏。

本轮采用明确策略：**新建请求trim后1—40个Java String长度单位；旧群41—60仍能展示；已经成功的旧长群名按原编号原载荷重试仍返回原群；同编号换载荷仍冲突。**长度沿用项目既有String.length语义，不声称按视觉字符或emoji个数计数。

数据库VARCHAR(60)保留以兼容旧数据；不改已执行V4、不删旧群。本轮不增加改群名功能，避免扩大范围。

## 源码带读

### 停靠点1：目前校验比幂等查询更早

<!-- source-begin {"file":"java/group/GroupService.java","start":"        String name=body.name()==null?\"\":body.name().trim();","lines":24} -->
[打开 GroupService.java 第 23 行](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/group/GroupService.java:23)。以下为当前源码原文节选；看不全的方法请在源文件继续读，摘录不作为独立可编译代码。

```java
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
```
<!-- source-end -->

现在一开始校验60，之后才规范化成员、hash、锁创建者和查旧请求。如果只把60改40，旧的41—60成功请求重试会在查到原群前被拒，违背本轮兼容策略。

你的实现方向：保留必要请求编号与成员形状检查；规范化载荷并锁创建者；先处理旧编号（相同返回、不同冲突）；确认是新请求后，再执行新群名40规则、验证好友并插入。检查所有调用路径，不能只改错误文案。

### 停靠点2：前端表单不是后端验证替代

<!-- source-begin {"file":"frontend/src/views/GroupsPanel.vue","start":"        <label for=\"group-name\">","lines":9} -->
[打开 GroupsPanel.vue 第 74 行](D:/CodexWork/chat-system/frontend/src/views/GroupsPanel.vue:74)。以下为当前源码原文节选；看不全的方法请在源文件继续读，摘录不作为独立可编译代码。

```vue
        <label for="group-name">群名称</label><input id="group-name" v-model="name" maxlength="60" :disabled="!!pending" placeholder="例如：Java 学习小组">
        <fieldset :disabled="!!pending || busy"><legend>选择初始好友（1–49 人）</legend>
          <label v-for="person in friends" :key="person.id" class="group-choice"><input v-model="selected" type="checkbox" :value="person.id">{{ person.nickname }} · {{ person.username }}</label>
          <p v-if="!friends.length" class="friends-hint">先到“好友”页添加并接受好友，再来创建群聊。</p>
        </fieldset>
        <button v-if="pending" :disabled="busy" type="submit">原编号重试建群</button>
        <button v-else :disabled="busy || !name.trim() || !selected.length || selected.length > 49" type="submit">创建群聊</button>
      </form>
      <section class="friends-section"><h2>我的群聊</h2>
```
<!-- source-end -->

maxlength目前60，要改40并保留pending重试。已有pending表单可能含旧长群名，不能在重试时偷偷截断内容或生成新clientRequestId，否则会变成载荷冲突或重复建群。

回到create函数：pending第一次创建才生成编号，网络结果未知时保留；成功才清除。这段重试语义应保留。前端maxlength只辅助输入，直接API/Service调用仍必须拒绝新的41长度群名。

### 停靠点3：数据库为什么保持60

<!-- source-begin {"file":"resources/db/migration/V4__groups_and_membership.sql","start":"    ADD group_name VARCHAR(60) NULL,","lines":7} -->
[打开 V4__groups_and_membership.sql 第 3 行](D:/CodexWork/chat-system/backend/src/main/resources/db/migration/V4__groups_and_membership.sql:3)。以下为当前源码原文节选；看不全的方法请在源文件继续读，摘录不作为独立可编译代码。

```sql
    ADD group_name VARCHAR(60) NULL,
    ADD owner_id BIGINT NULL,
    ADD status VARCHAR(16) NOT NULL DEFAULT 'ACTIVE',
    ADD client_create_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
    ADD create_payload_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
    ADD CONSTRAINT uk_group_create UNIQUE (owner_id, client_create_id),
    ADD CONSTRAINT fk_group_owner FOREIGN KEY (owner_id) REFERENCES users(id),
```
<!-- source-end -->

列容量是数据兼容边界，不必与新的输入规则同步缩小。已有60长度群名仍可读。修改旧迁移会影响校验和与新旧环境一致性，删除旧数据只是掩盖兼容问题。

### 停靠点4：现有测试已经覆盖哪些，缺哪些

<!-- source-begin {"file":"test/group/GroupIntegrationTest.java","start":"    @Test void validatesNameInitialMembersFriendshipAndRequestId()","lines":12} -->
[打开 GroupIntegrationTest.java 第 100 行](D:/CodexWork/chat-system/backend/src/test/java/com/example/chat/group/GroupIntegrationTest.java:100)。以下为当前源码原文节选；看不全的方法请在源文件继续读，摘录不作为独立可编译代码。

```java
    @Test void validatesNameInitialMembersFriendshipAndRequestId() {
        code(()->groups.create(a,body(key())),"GROUP_SIZE_LIMIT");
        code(()->groups.create(a,body(key(),a)),"INVALID_GROUP_MEMBER");
        code(()->groups.create(a,body(key(),d)),"FRIENDSHIP_REQUIRED");
        code(()->groups.create(a,body("invalid",b)),"INVALID_REQUEST_ID");
        code(()->groups.create(a,new GroupDtos.Create(" ",List.of(Long.toString(b)),key())),"INVALID_GROUP_NAME");
        code(()->groups.create(a,new GroupDtos.Create("中".repeat(61),List.of(Long.toString(b)),key())),"INVALID_GROUP_NAME");
        code(()->groups.create(a,new GroupDtos.Create("群\n名",List.of(Long.toString(b)),key())),"INVALID_GROUP_NAME");
        code(()->groups.create(a,new GroupDtos.Create("群",List.of("x"),key())),"INVALID_USER");
        code(()->groups.create(a,new GroupDtos.Create("群",Collections.nCopies(50,Long.toString(b)),key())),"GROUP_SIZE_LIMIT");
    }
    @Test void createFailureRollsBackConversationAndAllMemberships() {
```
<!-- source-end -->

已有空白、61长度、控制字符、成员及编号错误；只保留这些测试，40与41的错误边界仍可能漏掉。另读`createsOwnerAndMembersWithIdempotentCanonicalPayload`，保留成员顺序/重复规范化与冲突验证。

### 停靠点5：完整检查的最后一步在哪里

<!-- source-begin {"file":"scripts/check.ps1","start":"Push-Location (Join-Path $projectRoot 'frontend')","lines":6} -->
[打开 check.ps1 第 33 行](D:/CodexWork/chat-system/scripts/check.ps1:33)。以下为当前源码原文节选；看不全的方法请在源文件继续读，摘录不作为独立可编译代码。

```powershell
Push-Location (Join-Path $projectRoot 'frontend')
try {
    & npm.cmd run build
    if ($LASTEXITCODE -ne 0) { throw 'Frontend type check or build failed.' }
} finally { Pop-Location }

```
<!-- source-end -->

前面先跑后端verify，再到此执行前端build。整个命令退出0才代表两个部分完成；只有Java结果JSON为PASS不足以交付。随后从源码重建容器，再演示新行为；SkipBuild不会部署新源文件。

## 手算一遍

在写代码前填写验收表：

| 输入/已有数据 | 预期 |
| --- | --- |
| 新编号，trim后39/40 | 建群成功 |
| 新编号，trim后41 | INVALID_GROUP_NAME，无新群 |
| 前后空格+40个字 | 按trim后40保存 |
| 空白或内部控制字符 | 拒绝 |
| 新规则成功请求，同编号同载荷 | 返回原群 |
| 同编号改变名称/成员 | CREATE_REQUEST_CONFLICT |
| 历史41—60群 | 仍显示原名 |
| 历史长请求，同编号原载荷 | 返回原群 |
| 相同旧长名但换新编号 | 按新建规则拒绝 |

由此可判断：全局替换60会误改数据库和不相关配置；只改maxlength会漏API；只改Service首行会破坏旧请求重试。

## 动手练习

### 第一步：先写你的方案与预期

在work写计划，只列你将改的文件、方法、规则和证据。备份自己将触碰的文件，或使用本地Git差异；本轮不要求推GitHub。保留用户原有改动，不做整仓重置。

### 第二步：补测试，让当前代码先暴露41的问题

下面是**供你新增到现有GroupIntegrationTest的测试模板，不是已经存在或本次已运行的测试**。复用本类a/b、key、code和清理逻辑，仅在隔离测试库使用：

```java
@Test void newGroupNameLimitAndNormalization() {
    for (int length : new int[]{39, 40}) {
        String name = "群".repeat(length);
        var saved = groups.create(a, new GroupDtos.Create(name, List.of(Long.toString(b)), key()));
        assertThat(saved.title()).isEqualTo(name);
    }
    code(() -> groups.create(a, new GroupDtos.Create(
            "群".repeat(41), List.of(Long.toString(b)), key())), "INVALID_GROUP_NAME");
    String name = "群".repeat(40);
    String requestId = key();
    var request = new GroupDtos.Create("  " + name + "  ", List.of(Long.toString(b)), requestId);
    var saved = groups.create(a, request);
    assertThat(saved.title()).isEqualTo(name);
    assertThat(groups.create(a, request).id()).isEqualTo(saved.id());
    code(() -> groups.create(a, new GroupDtos.Create(
            "另一名称", List.of(Long.toString(b)), requestId)), "CREATE_REQUEST_CONFLICT");
}
```

新增旧数据兼容用例。通过fixture模拟旧版本已成功保存，不把这种SQL用于业务数据修补：

```java
@Test void legacyLongNameRetryKeepsItsOriginalGroup() {
    String requestId = key();
    long group = Long.parseLong(groups.create(a, body(requestId, b)).id());
    String legacyName = "旧".repeat(41);
    String canonicalPayload = legacyName + "\n" + new TreeSet<>(List.of(b));
    jdbc.update("UPDATE conversations SET group_name=?,create_payload_hash=SHA2(?,256) WHERE id=?",
            legacyName, canonicalPayload, group);
    assertThat(groups.detail(a, group).name()).isEqualTo(legacyName);
    var retry = new GroupDtos.Create(legacyName, List.of(Long.toString(b)), requestId);
    assertThat(groups.create(a, retry).id()).isEqualTo(Long.toString(group));
    code(() -> groups.create(a, new GroupDtos.Create(
            legacyName, List.of(Long.toString(b)), key())), "INVALID_GROUP_NAME");
    code(() -> groups.create(a, new GroupDtos.Create(
            "不同载荷", List.of(Long.toString(b)), requestId)), "CREATE_REQUEST_CONFLICT");
}
```

先按定向入口跑GroupIntegrationTest：当前代码应在“新41必须拒绝”处暴露差异；这个失败是驱动改动的证据，不要修改断言迁就旧实现。

### 第三步：按需求修改，再缩小范围验证

调整GroupService的校验位置、40边界和错误提示；调整GroupsPanel的maxlength；保留原编号重试。搜索本项目群名相关的60，逐处判断用途，不做全局替换。

保留原空白/控制字符测试，补一个trim后空、一个trim后40、一个内部换行；旧长名兼容用例通过后，再定向跑完整GroupIntegrationTest及相关好友/聊天回归。

### 第四步：完整验证、部署、人工操作

运行check.ps1；成功后`node scripts/start-local.mjs`从源码重建。浏览器输入40成功、41受输入限制；服务测试已证明绕过前端仍拒绝新41。确认旧群仍显示、原编号不重复建群、其他成员权限/发送正常。

所有命令见[命令手册第3、4、10节](D:/CodexWork/chat-system/docs/study/commands.md)。保存本次测试和演示结果；若出现失败定位后修复，不同时跑故障/压测。

<!-- tests-begin {"tests":"GroupIntegrationTest"} -->
### 本轮定向测试命令

先预览，再实际执行；两个命令按顺序分别运行。Preview不会启动服务或执行测试，实际命令会使用隔离测试库并留下报告。范围与断言按上文解释。

```powershell
Set-Location 'D:\CodexWork\chat-system'
powershell -NoProfile -ExecutionPolicy Bypass -File .\docs\study\tools\run-focused-tests.ps1 -Tests "GroupIntegrationTest" -Preview
```

预览路径与选择正确后运行：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\docs\study\tools\run-focused-tests.ps1 -Tests "GroupIntegrationTest"
```

本次结果查看命令最后打印的Evidence目录，读取其中run.json与Surefire报告。没有实际运行成功时，在进度中写“待实操”。
<!-- tests-end -->

## 闭卷检查

独立改动完成后再答。

1. 这项需求最小需要改哪些文件？为什么不改消息协议？
2. 为什么只把校验数字60改40会破坏历史请求重试？
3. fixture证明什么，为什么仍要重新部署并手工演示？
4. 本轮40的长度单位是什么？是否等于40个视觉字符？
5. 测试模板存在、GitHub未上传、测试已通过，三者之间有什么关系？

## 参考答案

1. 最小有意义范围是GroupService、GroupsPanel和群测试；不需要改消息协议与旧迁移。
2. 新名校验必须与旧请求兼容策略协调；先幂等再校验新规则能保留成功旧请求的重试。
3. 历史fixture只模拟旧状态，不证明浏览器也正确；需要重建后展示旧群和新建边界。
4. String.length是既有UTF-16长度单位，emoji视觉长度可能不同；若要改成用户感知字符，需要另定义需求与前后端一致算法。
5. GitHub是否上传不影响本地验证，但不能把新测试模板称为已通过；你真正运行后才记录通过。

## 验收标准

结业按100分评估，80分且关键项全部通过才在进度表标结业：

| 项目 | 分值 | 可检查成果 |
| --- | --- | --- |
| 全链串讲 | 20 | 从CONNECT到SQL、Outbox、MQ、relay、补齐、ACK，10分钟内讲清 |
| 源码定位 | 15 | 随机选5个行为，能找到方法及关键分支 |
| 独立改动 | 25 | 新40边界、原编号、旧长名兼容正确，关键必过 |
| 验证与报告 | 20 | 定向/完整构建/重建/手工结果真实可查，关键必过 |
| 异常推演 | 10 | 回执丢失、旧租约、丢提示、撤权、缓存失败各说明恢复 |
| 表达边界 | 10 | SAVED/ACK/已读、单Broker、同机负载口径正确，关键必过 |

再由自己闭卷抽答：Map去重为何不够；为什么会话锁在数据库；同对象事务调用；为什么p99不能相加；为什么历史41重试会被只改数字破坏。错题回到对应轮次重做一个反例，不直接抄答案。

## 面试表达

先讲原需求和兼容问题，再讲改动与验证：“我把新建群名限制到40，同时保留历史群和成功旧请求的幂等重试。发现校验先于幂等查询会拒绝旧请求，于是调整分支并补39/40/41、空白/控制字符与历史fixture测试，再完成构建和部署验证。”只有亲自完成后，才能用这段话描述自己的工作。

复习入口：[16轮目录](D:/CodexWork/chat-system/docs/study/guided/START-HERE.md)。结业后用题库抽查，遇到解释不清的代码回对应轮次，而不是继续增加背诵数量。
