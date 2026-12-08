# 初见 · 聊天系统

当前为第 1 阶段：中文登录页、MySQL 账号持久化、BCrypt 密码校验、刷新恢复登录态和退出。尚未实现注册和聊天。

本文件保留登录功能阶段的实现与启动记录，当前系统设计见[设计说明](design-baseline.md)。阶段记录：[第 0 阶段](stage-0.md)、[第 1 阶段](stage-1.md)。

## 先运行，再学习

在项目根目录打开 Windows PowerShell。

如果已有项目服务运行，先停止（不会删除数据库数据）：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\stop.ps1
```

启动：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\start.ps1
```

脚本使用现有 Docker Desktop 启动本项目 MySQL，再构建并启动 Java 和前端。首次下载依赖较慢，之后使用缓存。脚本不会更新 Docker、WSL、Git，也不修改它们的版本。等待输出：

```text
MySQL ready: 127.0.0.1:3307 / chat_dev
Frontend: http://127.0.0.1:5173
Backend:  http://127.0.0.1:8080/api/health
```

浏览器打开：

- 登录首页：<http://127.0.0.1:5173>
- 原健康检查页：<http://127.0.0.1:5173/health>
- Java 健康接口：<http://127.0.0.1:8080/api/health>

后台启动完成后命令会返回；关闭当前终端或网页不会自动停止后台服务。端口被占用时脚本报错，不自动换地址；只停止本项目自己的进程。

## 测试账号与操作

| 账号 | 密码 | 登录后的昵称 |
| --- | --- | --- |
| alice | ChatDemo!2026 | 小艾 |
| bob | ChatDemo!2026 | 小博 |

请注意大小写和半角英文感叹号 `!`。账号首次在 local 环境启动时写入数据库，重复启动不会重置账号。

1. 打开首页，账号填 `alice`，密码先填 `wrong-password`，点击“登录”。预期显示“账号或密码错误”，仍留在登录页。
2. 密码改为 `ChatDemo!2026`，点击“登录”。预期显示“登录成功”和“欢迎，小艾”，账号为 alice。
3. 刷新页面。预期仍显示小艾；浏览器携带 Cookie，服务端重新查数据库确认身份。
4. 点击“退出登录”。预期回到登录表单，刷新仍保持退出。
5. 使用 bob 和相同演示密码登录。预期显示“欢迎，小博”。
6. 保持登录，按下面的方法停止并重启前后端，再刷新。只要同一浏览器 Cookie 未清除且未超过 12 小时，应恢复身份。

这两个账号是本地演示账号。数据库里保存的是各自的 BCrypt 哈希，返回给前端的用户信息不包含密码或哈希。

## 停止与重启

停止 Java 和前端，MySQL 保持运行：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\stop.ps1
```

需要连本项目数据库一起停止时，再运行：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\stop-database.ps1
```

以上命令不会删除账号或数据卷。重新启动仍执行 `scripts/start.ps1`，它会自动启动数据库。没有改 Java 代码时，可跳过重新构建：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\start.ps1 -SkipBuild
```

不要删除 `.tools/database.env` 或 Docker 的 `chujian-chat_mysql-data` 卷；前者保存随机生成的数据库连接密码，后者保存实际数据。数据库密码与页面上的演示登录密码不是同一件事。

## 两个终端观察日志

先用 `stop.ps1` 停止后台服务，再开两个 PowerShell 窗口，各自进入上述 chat-system 目录。

终端 A：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\start-backend.ps1
```

终端 B：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\start-frontend.ps1
```

这两个命令持续占用窗口，按各自窗口的 Ctrl+C 停止对应程序；若询问是否终止批处理，输入 Y。`stop.ps1` 管理后台启动脚本记录的进程，不管理这两个窗口的前台进程。MySQL 需要另用 stop-database.ps1 停止。

## 看数据库里的账号

在 chat-system 目录执行：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\inspect-database.ps1
```

只读输出账号、昵称、密码哈希算法标识和长度，以及 Flyway 迁移记录。预期 alice、bob 的算法标识均为 `$2a$12$`，哈希长度为 60。完整请求链路见 [登录流程讲解](docs/login-flow.md)。

## 实际使用的环境

| 项目 | 版本或位置 |
| --- | --- |
| JDK / Maven | 项目内 Temurin 21.0.13+9 / Maven 3.9.16 |
| Node / npm | 复用本机 24.16.0 / 11.13.0 |
| Spring Boot / MyBatis Starter | 3.5.16 / 3.0.5 |
| MySQL | 容器内 8.4.13，官方镜像固定摘要；本机端口 3307 |
| Connector/J / Flyway | 9.7.0 / 11.20.3 |
| Spring Security Crypto | 6.5.11，仅使用密码哈希模块 |
| Vue / TypeScript / Vite | 3.5.44 / 5.9.3 / 7.3.5 |
| 复用的 Docker Engine、Git、WSL | 29.4.2 / 2.54.0.windows.1 / 3.0.3.0；未更改版本 |
| 浏览器验收 | 复用本机 Microsoft Edge，项目已有 Playwright |

数据库绑定 `127.0.0.1:3307`，避免占用常用的本机 3306；业务数据库为 chat_dev，后端集成测试使用独立的 chat_stage1_test。应用使用 chat_app 数据库账号，不使用 root。

```text
chat-system/
  backend/src/main/java/com/example/chat/
    auth/                         登录 Controller、Service、Mapper 与哈希配置
    health/                       第 0 阶段健康接口
  backend/src/main/resources/
    db/migration/                 版本化建表 SQL
  frontend/src/
    App.vue                       登录与登录后页面
    api/auth.ts                   登录 HTTP 请求
    views/HealthView.vue          保留的健康检查页
  deploy/                         MySQL Compose 与独立测试库初始化
  scripts/                        启动、停止、验证、数据库查看
  docs/                           阶段记录、学习说明、截图与验收结果
  .tools/                         JDK、Maven、缓存、随机数据库密码和日志（不提交）
```

## 复现自动验收

先停止开发服务，避免 JAR 被占用和测试端口冲突。数据库可保持运行。

```powershell
# chat-system 目录
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\stop.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\check.ps1
Set-Location .\frontend
npm.cmd run test:stage1
npm.cmd run test:stage0
Set-Location ..
```

check.ps1 启动数据库，运行真实 MySQL/HTTP 集成测试、Java 打包、TypeScript 检查与前端构建。浏览器测试使用现有 Edge 的独立临时环境，不读取你的日常浏览器账号。

stage1 测试会启停本项目 MySQL 和 Java，检查数据持久化；仅在本机开发环境、没有其他人使用本项目时运行。不会修改 Docker、WSL、Git 的版本或停止其他项目容器。测试结束关闭自己启动的 Java/Vite，数据库保持运行。再次体验需运行 start.ps1。

验收证据位于 `docs/evidence/stage1-result.json`、截图和 `backend/target/surefire-reports/`。项目启动脚本的停启回归为 `scripts/verify-lifecycle.ps1`。

## 常见问题

| 现象 | 处理 |
| --- | --- |
| Port 8080/5173 is in use | 先确认是否已有本项目服务；后台服务用 stop.ps1，前台服务到对应窗口 Ctrl+C |
| Docker Engine 未就绪 | 打开已安装的 Docker Desktop，等待运行后重试；不要为本项目更新 Docker 或 WSL |
| 数据库暂时不可用 | 执行 start-database.ps1，待 Healthy 后再次登录 |
| 暂时无法读取登录状态 | 检查 Java 是否启动，点击“重新连接” |
| 账号或密码错误 | 使用表中演示账号，检查大小写和半角符号；已有账号不会因重启恢复默认密码 |
| java 或 mvn 命令找不到 | 使用项目脚本，它们会定位 `.tools` 内的安装，不需要全局 PATH |
| 打包无法重命名 JAR | 先停止运行中的本项目 Java，再构建 |

日志：`.tools/run/backend.log`、`backend-error.log`、`frontend.log`、`frontend-error.log`。不要把 `.tools/database.env` 的数据库密码贴到聊天或公开仓库。

## 新电脑准备与官方资料

本机环境已经可用，日常运行不需要重复安装。源码迁移到新的 Windows x64 电脑时，保留现有 Docker/WSL/Git 的版本选择，由使用者准备可用的 Docker Desktop；本项目不负责更新它们。

```powershell
# chat-system 目录
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\setup-tools.ps1
Set-Location .\frontend
npm.cmd ci
Set-Location ..
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\start.ps1
```

- JDK 官方：<https://adoptium.net/temurin/releases/?version=21>；Maven 官方：<https://maven.apache.org/download.cgi>。setup-tools 下载后验证哈希；运行输出确认 Java/Maven 版本。
- MyBatis 兼容与参数绑定：<https://mybatis.org/spring-boot-starter/mybatis-spring-boot-autoconfigure/>，3.0 系列支持 Spring Boot 3.2–3.5、Java 17 以上。
- 密码哈希：<https://docs.spring.io/spring-security/reference/6.5/features/authentication/password-storage.html>。
- Flyway：<https://github.com/flyway/flyway/tree/flyway-11.20.3>；本轮固定支持 MySQL 8.4 的项目依赖，启动自动建表并核验历史迁移。
- MySQL 持久化：<https://dev.mysql.com/doc/refman/8.4/en/docker-mysql-more-topics.html>。

实现参考 MyBatis 兼容与 Mapper、密码哈希、Flyway 迁移资料，浏览器验收使用 Playwright 和 Edge。

## 当前边界

本机学习版，仅监听本机；演示账号公开显示、尚未加入登录限流；本地 HTTP Cookie 未设置 Secure，对外部署前需要 HTTPS 与对应配置。当前只有登录相关接口，后续业务接口仍需统一鉴权和会话成员校验。没有注册、找回密码、实时消息或好友功能。

第 0 阶段原始启动说明归档在 `docs/stage-0-startup.md`，其中首页地址和依赖范围反映历史状态；当前运行以本 README 为准。
