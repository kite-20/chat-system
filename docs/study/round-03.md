# 第03轮：登录、设备与权限生命周期

**先读[本轮详细源码带读](D:/CodexWork/chat-system/docs/study/guided/round-03.md)。本文保留作提纲。**

前置：第02轮。建议3-4小时。

## 目标

解释登录身份怎样建立、怎样撤销、怎样传到实时连接；掌握用户、设备、登录实例的隔离边界。

## 本轮材料

- 源码：[AuthController](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/auth/AuthController.java)、[AuthService](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/auth/AuthService.java)、[SessionMapper](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/auth/SessionMapper.java)、[DeviceMapper](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/auth/DeviceMapper.java)。
- 源码：[AuthRequestFilter](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/auth/AuthRequestFilter.java)、[ApiExceptionHandler](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/auth/ApiExceptionHandler.java)、[DevicesPanel](D:/CodexWork/chat-system/frontend/src/views/DevicesPanel.vue)、[sessionScope](D:/CodexWork/chat-system/frontend/src/api/sessionScope.ts)。
- 测试：[AuthIntegrationTest](D:/CodexWork/chat-system/backend/src/test/java/com/example/chat/auth/AuthIntegrationTest.java)、[DeviceIntegrationTest](D:/CodexWork/chat-system/backend/src/test/java/com/example/chat/auth/DeviceIntegrationTest.java)、[HttpOriginTest](D:/CodexWork/chat-system/backend/src/test/java/com/example/chat/auth/HttpOriginTest.java)。
- 旧概念参考：[登录流程](D:/CodexWork/chat-system/docs/login-flow.md)、[设备流程](D:/CodexWork/chat-system/docs/device-flow.md)，运行方法以新手册为准。

## 先理解

本项目使用随机登录令牌和服务端会话，不是JWT。浏览器持有HttpOnly Cookie，数据库保留令牌摘要；用户ID或设备ID是标识，不是凭据。密码通过PasswordEncoder校验，不直接比较明文。

同一用户可以有多个设备。登录实例变化后，旧页面不能借后来更新的Cookie冒充新身份，所以前端还有loginId作用域和请求头检查。设备撤销后，已有实时连接仍需在收发路径重新核对服务端登录状态。

本机进程的会话撤销事件可以尝试关闭它的连接；另一个网关不能仅靠这个内存事件得知撤销，跨节点的持续权限检查仍必要。权限数据在SQL中，连接索引只缩小候选范围。

## 操作步骤

1. 顺着login读：查用户→校验密码→生成随机token→设备登记→撤销旧登录→插入新会话→Set-Cookie。
2. 顺着currentUser读：校验token格式→摘要→查有效登录→构造UserView。记录SESSION_TTL和设备活跃写入节流。
3. 顺着revokeDevice读：当前身份→锁定归属设备→撤销设备与登录→发出事件。
4. alice在两个独立浏览器身份登录，给设备起可识别名称；在设备管理中撤销其中一个，验证其后续发送/接口失败，另一个仍能使用。
5. 读过滤器的Origin、fetch头与X-Chat-Login判断，写清它们分别补充哪种检查；不能宣称这等于完整公网安全体系。
6. 运行定向测试：

```powershell
Set-Location 'D:\CodexWork\chat-system'
powershell -NoProfile -ExecutionPolicy Bypass -File .\docs\study\tools\run-focused-tests.ps1 -Tests "AuthIntegrationTest,DeviceIntegrationTest,HttpOriginTest"
```

7. 重点解释 `sendQueuedBehindRevocationCannotSave` 和 `rolledBackRevocationKeepsCredentialsValid`：先预测竞争时序，再看真实事务与断言。
8. 写权限矩阵：无登录、过期、撤销、别人的设备、有效设备，分别能否查设备/发消息/补齐。

## 验收标准

- [ ] 能讲清Cookie、token摘要、userId、deviceId、loginId的区别。
- [ ] 能定位凭证创建、校验、撤销代码，知道当前不是JWT实现。
- [ ] 两设备撤销实操记录完整，测试本轮通过。
- [ ] 能解释先检查权限再无保护写入的竞争风险，以及锁的作用。
- [ ] 不将设备ID、缓存代次或批次号当作身份凭据。
- [ ] 知道本地撤销事件与跨节点SQL检查的协作边界。

## 自测题

1. 知道bob的deviceId能否以bob身份发送？
2. 为什么数据库不直接保存浏览器token明文？
3. 建立WebSocket时鉴权成功后，为什么还要复查？
4. 撤销登录的事务回滚了，是否应该永久关闭该登录的合法连接？
5. 同账号旧页面为什么还需要loginId隔离？

## 卡住时

先画“浏览器→Cookie→摘要→login_sessions→devices→用户”六个节点。忘记Spring事务事件时查参考O2。不要截图或粘贴真实Cookie/环境文件；只记字段名和代码位置。

通过后进入[第04轮](D:/CodexWork/chat-system/docs/study/round-04.md)。
