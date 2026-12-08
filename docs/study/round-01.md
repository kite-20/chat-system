# 第01轮：Java结构与一条HTTP请求

**先读[本轮详细源码带读](D:/CodexWork/chat-system/docs/study/guided/round-01.md)。本文保留作提纲。**

前置：第00轮。建议2-3小时。

## 目标

理解依赖注入、Controller/Service/Mapper、DTO和测试的分工，亲自完成第一个小范围测试。先用普通HTTP请求建立阅读方法。

## 本轮材料

- 源码：[启动类](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/ChatApplication.java)、[HealthController](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/health/HealthController.java)。
- 源码：[AuthController](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/auth/AuthController.java)、[AuthService](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/auth/AuthService.java)、[UserMapper](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/auth/UserMapper.java)、[UserView](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/auth/UserView.java)。
- 测试：[HealthControllerTest](D:/CodexWork/chat-system/backend/src/test/java/com/example/chat/health/HealthControllerTest.java)。
- 工具：[命令手册](D:/CodexWork/chat-system/docs/study/commands.md)第3节。

## 先理解

普通Java通常在main里new对象；Spring把需要的组件创建并注入。构造器参数表示依赖关系，例如Controller需要Service，Service再需要Mapper。注解不是另一种编程语言：先把它理解为框架读取的配置，随后观察它对应的实际行为。

Controller把URL、JSON、Cookie等转换成Java参数；Service做规则判断；Mapper把Java参数带入SQL。DTO或record描述交互数据。并非每个接口都必须绕过三层：健康接口可以直接返回结构，不必为了整齐发SQL。

测试包含准备、执行、断言三个部分。`HealthControllerTest`通过真实HTTP访问测试启动的服务，不等于验证MySQL、MQ、Redis及完整收发全部健康。

## 操作步骤

1. IDEA打开backend Maven项目，选择JDK21，确认依赖导入；先看pom中的父版本、java.version、dependencies和build。
2. 找启动类上的注解，追到health方法；写出浏览器URL与Java方法的对应关系。
3. 在已运行页面打开开发者工具Network，查看登录请求的URL、方法、请求字段、响应状态和响应字段。只记录字段名，不记录Cookie值。
4. 跟读 `AuthController.login → AuthService.login → UserMapper.findByUsername`；本轮只画调用关系，密码和会话细节下轮再讲。
5. 查看UserAccount与UserView，解释内部数据为什么不全部返回前端。
6. 先执行定向入口Preview，确认定位到HealthControllerTest；再执行实际测试：

```powershell
Set-Location 'D:\CodexWork\chat-system'
powershell -NoProfile -ExecutionPolicy Bypass -File .\docs\study\tools\run-focused-tests.ps1 -Tests "HealthControllerTest"
```

7. 打开本次run.json与XML，找到用例数、失败、错误、跳过；保存报告路径。
8. 在笔记中写出“输入HTTP→Controller→Java返回对象→JSON”的流程，标注Spring/MyBatis分别在哪一步工作。

## 验收标准

- [ ] 能定位启动、正式源码、资源、测试和构建产物，不在target里修改业务。
- [ ] 能解释构造器注入与普通new对象的关系。
- [ ] 能从一个HTTP地址找到方法，再找到它调用的Service和Mapper。
- [ ] HealthControllerTest本轮实际运行成功，报告中的测试数量非零。
- [ ] 能解释该测试验证的范围及没有验证的范围。
- [ ] 独立画出登录请求的跨层调用关系，分清HTTP状态与业务错误码。

## 自测题

1. `@RestController`类和普通Service在职责上有什么区别？
2. 为什么Mapper接口没有你手写的实现类也能执行SQL？
3. `record LoginRequest`是执行请求的对象还是描述请求数据的结构？
4. HealthControllerTest通过，是否代表跨节点投递正常？
5. 为什么密码哈希不应出现在返回给浏览器的UserView？

## 卡住时

Java标红先检查Maven导入与JDK21。测试无法运行时保留run.json，核对本机JDK/Maven与3307测试MySQL，不要将测试改到3308业务库。不了解注解时先通过调用和结果理解，再查[官方资料](D:/CodexWork/chat-system/docs/study/references.md)O1/O2。

通过后进入[第02轮](D:/CodexWork/chat-system/docs/study/round-02.md)。
