# 第 1 阶段：从登录页面跟到数据库

## 先操作，再读代码

首页：`http://127.0.0.1:5173`。测试账号 `alice`（小艾）和 `bob`（小博），密码均为 `ChatDemo!2026`。

第一次输入错误密码，页面应提示“账号或密码错误”；改成正确密码后显示欢迎页。刷新页面仍保留身份，退出后刷新回到登录页。原第 0 阶段健康页保留在 `/health`。

这两个账号只用于本地学习，只有 local 配置启用初始化。不包含注册功能，也不能发送聊天消息。

## 一条登录请求

```text
App.vue 表单 submit
  → submitLogin() 读取 username、password
  → api/auth.ts 的 login() 发送 POST /api/auth/login
  → Vite 把 /api 转给 Java 的 8080 端口
  → AuthRequestFilter 检查请求头与来源
  → AuthController 接收 JSON 并验证字段
  → AuthService.login() 调用 UserMapper.findByUsername()
  → MyBatis 执行带参数的 SELECT，MySQL 返回账号和密码哈希
  → BCryptPasswordEncoder.matches() 比较输入密码和哈希
     ├─ 不匹配：HTTP 401，中文错误
     └─ 匹配：创建随机登录凭证，将摘要和有效期写入 login_sessions
  → Controller 返回用户基本信息，并设置 HttpOnly Cookie
  → App.vue 保存 user，Vue 显示欢迎页
```

## 1. 页面、HTTP 与 Controller

`frontend/src/App.vue` 的 `v-model` 将输入框内容绑定到变量，类似把表单字段读进 Java 对象。`@submit.prevent` 接管表单提交，不让浏览器跳转到另一页。

`frontend/src/api/auth.ts` 使用 fetch 发送 JSON。`credentials: 'same-origin'` 让浏览器携带同源 Cookie。不会把密码、登录凭证写入 localStorage。

`backend/src/main/java/com/example/chat/auth/AuthController.java` 中，`@RequestBody` 把 JSON 转成 LoginRequest，`@Valid` 验证字段。Controller 负责 HTTP 输入输出；不把数据库查询和密码校验全堆在这里。

## 2. Service 与 Mapper 的分工

`AuthService.java` 表达业务顺序：查账号、验密码、创建登录态。构造器中注入 UserMapper、SessionMapper、PasswordEncoder；你可以把注入理解为 Spring 帮我们创建并传入依赖对象。

`UserMapper.java` 是接口，MyBatis 为它创建实现，负责 SQL 和结果映射：

```java
@Select("SELECT id, username, password_hash, nickname FROM users WHERE username = #{username}")
UserAccount findByUsername(@Param("username") String username);
```

`#{username}` 使用 JDBC 参数绑定，输入内容作为数据传入，不直接拼成 SQL。数据库有 username 唯一约束，一个账号最多匹配一条记录。

UserAccount 是数据库内部对象，包含 passwordHash；UserView 是发给浏览器的数据，只包含 id、username、nickname。二者分开，避免返回哈希。

## 3. 密码为什么不能简单 equals

初始化账号时，`DemoAccountInitializer.java` 调用 `passwords.encode()`。`PasswordConfig.java` 配置 BCrypt，工作因子为 12，并由库生成随机盐。两个账号即使密码相同，保存的哈希也不同。

登录时调用：

```java
passwords.matches(rawPassword, account.passwordHash())
```

BCrypt 验证输入是否符合哈希，不解密原密码；也不能重新 encode 后直接 equals，因为随机盐会使输出不同。应用限制密码最多 72 个 UTF-8 字节，避免 BCrypt 截断边界造成误解。

账号不存在时也执行一次虚拟哈希校验，错误提示统一为“账号或密码错误”。本阶段没有完善的暴力尝试限制，公开部署前还需要限流等工作。

## 4. 登录成功以后如何记住你

AuthService 使用 SecureRandom 生成 32 字节随机数，转成字符串作为凭证。浏览器收到 `CHAT_SESSION` Cookie；数据库 login_sessions 只保存 SHA-256 摘要、user_id 和 expires_at。

这里使用快速 SHA-256 是因为凭证本身是高强度随机数；用户密码通常可猜测，所以用有成本的 BCrypt。两者用途不同。

Cookie 设置 HttpOnly、SameSite=Strict、Path=/api，登录有效期为 12 小时。本地地址用 HTTP，所以当前未设置 Secure；对外部署需要 HTTPS 和 Secure，不能直接把本机配置当成公网部署方案。

刷新页面时，前端请求 `GET /api/auth/me`。Java 从 Cookie 取得凭证，计算摘要，在数据库查未过期的会话，再返回身份。因此后端重启不依赖内存保留登录态。

点击退出会调用 `POST /api/auth/logout`，删除数据库中的对应登录态，并让浏览器清除 Cookie。即使重放旧 Cookie，后端也拒绝。重复登录会替换当前浏览器原登录态；其他浏览器登录态保持独立。

`AuthRequestFilter.java` 要求写请求带自定义 X-Requested-With 头，并检查浏览器 Origin；配合严格 SameSite、未开启跨站 CORS，防止普通跨站表单操作登录接口。后续扩展新业务接口时需要把相应保护纳入统一鉴权层。

## 5. 数据在哪里，为什么重启还在

`deploy/compose.yaml` 定义项目独立的 MySQL 容器。本机 `127.0.0.1:3307` 映射容器的 `3306`。命名卷 `chujian-chat_mysql-data` 挂到 MySQL 的 `/var/lib/mysql`，保存账号、登录态和迁移记录。

建表文件在 `backend/src/main/resources/db/migration/V1__users_and_login_sessions.sql`。Flyway 自动执行尚未应用的版本，并在 flyway_schema_history 记录；后续变更新增 V2、V3，不随意修改已经执行过的 V1。

local 环境第一次启动仅在账号不存在时创建演示账号，重启不会覆盖原有账号 ID、创建时间或密码哈希。

## 6. 查看真实数据库

在 chat-system 目录执行：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\inspect-database.ps1
```

预期看到 alice、bob，以及 hash_algorithm 为 `$2a$12$`、hash_length 为 60。脚本是只读查询，不打印数据库密码或完整登录凭证。

数据库管理密码由启动脚本随机生成，保存在已忽略提交的 `.tools/database.env`。保留此文件以便重复连接现有数据卷，不要把它当作演示登录密码；你在页面输入的仍是 `ChatDemo!2026`。

## 7. 实际 API

| 方法与路径 | 结果 |
| --- | --- |
| POST /api/auth/login | 成功 200 + 用户信息 + Cookie；账号或密码错误 401；输入无效 400 |
| GET /api/auth/me | 有效登录 200；未登录、过期或撤销 401 |
| POST /api/auth/logout | 204，清除当前登录态和 Cookie |
| GET /api/health | 第 0 阶段保留的进程健康接口，不代表数据库健康 |

HTTP 401 是登录失败/失效时的预期状态；数据库不可用时登录接口返回 503 和中文恢复提示。API 不返回密码或哈希。
