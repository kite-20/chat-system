# 第03轮：从登录Cookie跟到撤销设备

前置：第01—02轮。建议3—4小时。要把“谁在操作”与“允许操作什么”分开思考。

## 本轮目标

完整追踪登录、当前身份校验、设备撤销和在途请求；讲清会话token、设备id、loginId、WebSocket票据的用途；知道权限必须在实际处理时重查。

## 先补这几个概念

认证回答“你是谁”，授权回答“你现在能做什么”。有效登录用户可能并非群成员，群成员也可能刚被移除。因此不能只在登录时校验一次就永久放行。

Cookie是浏览器保存并按规则附带的数据。这里存的是随机、不透明token，服务器用摘要查SQL会话，并非JWT。HttpOnly限制页面JavaScript直接读取，SameSite参与限制跨站发送；这些属性不是所有攻击的通用免疫开关。

设备id、loginId是公开范围编号。设备用于多端管理，loginId用于识别一次浏览器登录，旧页面不能借新Cookie冒用新身份。知道这些id不能替代持有有效凭据。

密码摘要用于验证密码；token摘要用于避免数据库直接存登录凭据原文。两者目的不同，不能把随机token再当成用户密码。

## 源码带读

### 停靠点1：登录生成了什么

<!-- source-begin {"file":"java/auth/AuthService.java","start":"    public LoginResult login(String username, String rawPassword, String oldToken, String clientDeviceKey","lines":27} -->
[打开 AuthService.java 第 45 行](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/auth/AuthService.java:45)。以下为当前源码原文节选；看不全的方法请在源文件继续读，摘录不作为独立可编译代码。

```java
    public LoginResult login(String username, String rawPassword, String oldToken, String clientDeviceKey, String deviceName) {
        if (rawPassword.getBytes(StandardCharsets.UTF_8).length > 72) {
            throw new AuthException(HttpStatus.BAD_REQUEST, "INVALID_INPUT", "密码不能超过 72 个 UTF-8 字节");
        }
        UserAccount account = users.findByUsername(username);
        boolean matches = passwords.matches(rawPassword, account == null ? dummyHash : account.passwordHash());
        if (account == null || !matches) {
            throw new AuthException(HttpStatus.UNAUTHORIZED, "INVALID_CREDENTIALS", "账号或密码错误");
        }
        byte[] bytes = new byte[32];
        random.nextBytes(bytes);
        String token = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
        String key = clientDeviceKey == null ? java.util.UUID.randomUUID().toString() : clientDeviceKey;
        devices.upsert(java.util.UUID.randomUUID().toString(), account.id(), key,
                deviceName == null || deviceName.isBlank() ? "浏览器设备" : deviceName.strip());
        String deviceId = devices.findId(account.id(), key);
        revokeSessions(deviceId);
        if (validToken(oldToken)) {
            String oldHash=hashToken(oldToken);
            sessions.delete(oldHash);
            events.publishEvent(new SessionsRevoked(java.util.List.of(oldHash)));
        }
        sessions.insert(hashToken(token), account.id(), Instant.now().plus(SESSION_TTL), deviceId);
        return new LoginResult(view(account,hashToken(token)), token);
    }

    public UserView currentUser(String token) {
```
<!-- source-end -->

先看输入限制：密码按UTF-8字节数≤72，不能只按Java String.length数。再查账号，账号不存在也用dummyHash做一次密码校验，统一错误并缩小明显耗时差异；这不代表达到恒定时间的整个登录服务。

32字节SecureRandom生成token，URL安全Base64编码后得到43字符。随后按用户和clientDeviceKey创建/找到设备，撤销该设备旧会话；必要时撤销传入的旧token；新会话存的是hashToken(token)并设置12小时到期。返回LoginResult给Controller，由它写Cookie。

读`AuthController.cookie`：path是`/api`，HttpOnly和SameSite Strict。当前本机HTTP演示代码没有设置Secure；若谈公网部署，HTTPS与Secure Cookie属于要单独落实的部署配置，不能口头说已经具备。

### 停靠点2：服务端如何判断Cookie有效

<!-- source-begin {"file":"java/auth/SessionMapper.java","start":"        SELECT u.id, u.username, u.password_hash, u.nickname FROM users u","lines":7} -->
[打开 SessionMapper.java 第 16 行](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/auth/SessionMapper.java:16)。以下为当前源码原文节选；看不全的方法请在源文件继续读，摘录不作为独立可编译代码。

```java
        SELECT u.id, u.username, u.password_hash, u.nickname FROM users u
        JOIN login_sessions s ON s.user_id = u.id
        JOIN devices d ON d.id=s.device_id AND d.user_id=s.user_id
        WHERE s.token_hash = #{hash} AND s.expires_at > CURRENT_TIMESTAMP(6)
          AND s.revoked_at IS NULL AND d.revoked_at IS NULL
        """)
    UserAccount findUser(@Param("hash") String hash);
```
<!-- source-end -->

按表读：session必须对应真实用户；device也必须属于同一用户；摘要匹配、未过期、session未撤销、device未撤销。SQL返回null就没有有效身份。只检查字符串格式并不能判断登录有效。

继续看currentUser：

<!-- source-begin {"file":"java/auth/AuthService.java","start":"    public UserView currentUser(String token)","lines":12} -->
[打开 AuthService.java 第 71 行](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/auth/AuthService.java:71)。以下为当前源码原文节选；看不全的方法请在源文件继续读，摘录不作为独立可编译代码。

```java
    public UserView currentUser(String token) {
        UserAccount account = validToken(token) ? sessions.findUser(hashToken(token)) : null;
        if (account == null) throw new AuthException(HttpStatus.UNAUTHORIZED, "NOT_LOGGED_IN", "请先登录，或重新登录后继续");
        String hash=hashToken(token);
        long now=System.currentTimeMillis();
        lastTouches.compute(hash,(key,last)-> {
            if(last==null || now-last>=60000) { devices.touch(hash); return now; }
            return last;
        });
        return view(account,hash);
    }

```
<!-- source-end -->

`lastTouches.compute`针对同一个hash协调更新时间，60秒内避免反复写设备活跃时间。本实现compute回调里确实可能执行`devices.touch`的SQL；不能讲成“所有回调都不阻塞”。ConcurrentHashMap保障相应集合操作的并发语义，不会把回调里的数据库调用变快，也不是业务事务。

### 停靠点3：旧页面为什么不能直接使用新的Cookie

<!-- source-begin {"file":"java/auth/AuthRequestFilter.java","start":"            String pageLogin=request.getHeader(\"X-Chat-Login\");","lines":22} -->
[打开 AuthRequestFilter.java 第 26 行](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/auth/AuthRequestFilter.java:26)。以下为当前源码原文节选；看不全的方法请在源文件继续读，摘录不作为独立可编译代码。

```java
            String pageLogin=request.getHeader("X-Chat-Login");
            if(pageLogin!=null && !request.getRequestURI().equals("/api/auth/login")) {
                String token=null;
                if(request.getCookies()!=null) for(var cookie:request.getCookies())
                    if(AuthController.COOKIE_NAME.equals(cookie.getName())) token=cookie.getValue();
                String hash=token==null?"":AuthService.hashToken(token);
                if(sessions.findUser(hash)==null || !pageLogin.equals(sessions.browserStateId(hash))) {
                    response.setStatus(401); response.setContentType("application/json;charset=UTF-8");
                    response.getWriter().write("{\"code\":\"SESSION_CHANGED\",\"message\":\"本设备登录已失效或身份已变化，请重新登录\"}");
                    return;
                }
            }
            if ("POST".equals(request.getMethod())) {
                String origin = request.getHeader("Origin");
                // 自定义请求头不能由跨站表单提交；不提供 CORS 放行。
                if (!"fetch".equals(request.getHeader("X-Requested-With")) ||
                    (origin != null && !origins.allowedOrigins().contains(origin))) {
                    response.setStatus(403);
                    response.setContentType("application/json;charset=UTF-8");
                    response.getWriter().write("{\"code\":\"FORBIDDEN_ORIGIN\",\"message\":\"请求来源不被允许，请从本项目页面操作\"}");
                    return;
                }
```
<!-- source-end -->

浏览器标签A可能仍保留旧页面对象，标签B已重新登录，Cookie已经共享更新。过滤器比较请求头X-Chat-Login与SQL中的browser_state_id；不匹配时返回SESSION_CHANGED。不是信任头自报身份，而是核对它与有效Cookie对应的当前登录一致。

POST还检查X-Requested-With和允许的Origin，不提供跨域放行。仅修改前端按钮不构成服务端安全限制；测试需要直接构造越权请求。

### 停靠点4：撤销先落库，事件何时关闭连接

<!-- source-begin {"file":"java/auth/AuthService.java","start":"    public void revokeDevice(String token, String deviceId)","lines":14} -->
[打开 AuthService.java 第 103 行](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/auth/AuthService.java:103)。以下为当前源码原文节选；看不全的方法请在源文件继续读，摘录不作为独立可编译代码。

```java
    public void revokeDevice(String token, String deviceId) {
        var user=currentUser(token);
        long userId=Long.parseLong(user.id());
        if(devices.lockOwned(deviceId,userId)==null)
            throw new AuthException(HttpStatus.NOT_FOUND,"DEVICE_NOT_FOUND","设备不存在或不属于你");
        devices.revoke(deviceId,userId);
        revokeSessions(deviceId);
    }

    private void revokeSessions(String deviceId) {
        var hashes=sessions.activeHashes(deviceId);
        sessions.revokeDevice(deviceId);
        events.publishEvent(new SessionsRevoked(hashes));
    }
```
<!-- source-end -->

currentUser找当前用户；lockOwned限制只能撤销自己的设备；devices.revoke和sessions.revokeDevice在事务内更新；发布SessionsRevoked事件。

<!-- source-begin {"file":"java/chat/ChatSocketAuthorization.java","start":"    @org.springframework.transaction.event.TransactionalEventListener","lines":11} -->
[打开 ChatSocketAuthorization.java 第 65 行](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/chat/ChatSocketAuthorization.java:65)。以下为当前源码原文节选；看不全的方法请在源文件继续读，摘录不作为独立可编译代码。

```java
    @org.springframework.transaction.event.TransactionalEventListener
    public void revoked(com.example.chat.auth.SessionsRevoked event) {
        connections.forEach((id,user)-> {
            if(event.hashes().contains(user.sessionHash())) {
                var transport=transports.get(id);
                try { if(transport!=null) transport.close(org.springframework.web.socket.CloseStatus.POLICY_VIOLATION); }
                catch(java.io.IOException ignored) { /* 数据库校验仍会拒绝后续收发。 */ }
            }
        });
    }

```
<!-- source-end -->

这个监听器默认在事务成功提交后执行。回滚时不能提前把有效连接踢掉。监听当前进程的连接并尝试关闭；其他节点的可靠拒绝仍依赖后续收发重查SQL。不能只凭本地事件宣称跨节点每一条连接都被瞬间物理关闭。

## 手算一遍

用户1有手机设备D1、电脑D2，各有会话S1/S2。撤销D1后：

| 行为 | 预测 |
| --- | --- |
| S1请求me | 无效身份 |
| S1排队发送 | 实际处理时拒绝 |
| S1之前取到的连接票据再次使用 | 无法凭它绕过有效登录检查 |
| S2继续聊天 | 不因D1撤销而全部退出 |
| 只拿着D2编号调用受保护接口 | 不能替代Cookie |

再推演撤销事务最终回滚：会话仍有效，提交后事件不执行。把这一行与“事件一发布就立即永久踢人”的错误方案比较，指出提前产生外部副作用的问题。

## 动手练习

1. 从AuthController.login→AuthService.login→SessionMapper.insert逐层圈出“原始token”和“摘要”。笔记只写变量名，不记录自己的Cookie。
2. 画设备撤销时序，标BEGIN、锁设备/会话、更新状态、COMMIT、关闭本地连接；再画一个发送正在等待撤销锁的场景。
3. 定向入口选择`AuthIntegrationTest,DeviceIntegrationTest,HttpOriginTest`，先Preview后执行。阅读重点：`revocationInvalidatesCookieTicketsSendAndSyncButLeavesOtherDevice`、`rolledBackRevocationKeepsCredentialsValid`、`stalePageCannotUseNewCookieAndDeviceNumberCannotReplaceCredential`。类路径见[源码索引](D:/CodexWork/chat-system/docs/study/source-index.md)。
4. 用两个独立浏览器登录同一账号，在设备列表撤销其中一个，记录被撤销端与另一端的差异。普通标签共享Cookie不能当两个设备证据。
5. 写权限矩阵：未登录、有效非成员、当前成员、被移除后、重新加入后；分别判断HTTP历史、发送、实时正文、ACK。后面几轮再填源码细节，现在先写预测。

测试方法是带真实SQL的身份集成验证，部分连接对象为模拟对象；真实Netty连接关闭在第05轮对应测试补证。不能把mock返回验证说成已经测试了完整浏览器网络。

<!-- tests-begin {"tests":"AuthIntegrationTest,DeviceIntegrationTest,HttpOriginTest"} -->
### 本轮定向测试命令

先预览，再实际执行；两个命令按顺序分别运行。Preview不会启动服务或执行测试，实际命令会使用隔离测试库并留下报告。范围与断言按上文解释。

```powershell
Set-Location 'D:\CodexWork\chat-system'
powershell -NoProfile -ExecutionPolicy Bypass -File .\docs\study\tools\run-focused-tests.ps1 -Tests "AuthIntegrationTest,DeviceIntegrationTest,HttpOriginTest" -Preview
```

预览路径与选择正确后运行：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\docs\study\tools\run-focused-tests.ps1 -Tests "AuthIntegrationTest,DeviceIntegrationTest,HttpOriginTest"
```

本次结果查看命令最后打印的Evidence目录，读取其中run.json与Surefire报告。没有实际运行成功时，在进度中写“待实操”。
<!-- tests-end -->

## 闭卷检查

要求说出具体字段或方法。

1. 本项目登录为什么不是JWT？有效性从哪里判断？
2. clientDeviceKey、deviceId、loginId能否各自替代Cookie？
3. 撤销回滚时连接和凭据应怎样？另一节点靠什么拒绝后续收发？
4. 同对象内部调用带@Transactional方法，是否自动新增代理事务？
5. lastTouches.compute减少了哪类写？是否免除了所有身份SQL？

## 参考答案

1. JWT与本项目不同：这里每次关键校验以SQL中的会话与设备状态为依据，随机token本身不携带可离线验证的身份声明。
2. clientDeviceKey用于设备归并，deviceId用于管理，loginId用于浏览器状态范围，都不是独立凭据。
3. 撤销事务回滚应保持凭据有效，提交后的监听避免提前关闭；远端后续收发仍有SQL拒绝。
4. Spring代理事务的关键是外部调用经代理进入；同对象内部调用本身不会额外创建代理事务，第06轮具体展开。
5. 降低设备活跃时间写频率是节流写入，并不减少所有身份SQL查询，也不构成登录信息缓存的授权替代。

## 验收标准

- [ ] 能画清Cookie原文→摘要→会话→设备→用户的关联。
- [ ] 能解释过期、撤销、旧页面、非所属设备四种拒绝。
- [ ] 撤销回滚与另一设备继续使用的预测正确。
- [ ] 有定向测试或手工撤销结果，明确模拟对象和真实网络的区别。
- [ ] 不把HttpOnly、ConcurrentHashMap、事务事件扩大为万能安全保证。

## 面试表达

“登录使用随机token和SQL会话，设备与登录状态可撤销。关键请求及消息实际投递时重查当前权限；本地连接在撤销提交后关闭，旧页面通过loginId核对避免误用更新后的Cookie。”

下一轮：[第04轮：好友与群聊](D:/CodexWork/chat-system/docs/study/guided/round-04.md)。
