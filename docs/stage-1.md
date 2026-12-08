# 聊天系统第 1 阶段验收记录

日期：2026-11-05，Asia/Shanghai。本阶段成果：中文登录页连接 Java 与真实 MySQL；正确密码成功、错误密码失败，账号和登录态可持久化。当前没有注册和聊天功能。

## 环境与范围

已读取根目录 AGENTS.md、outputs 中的软件分析设计书和第 0 阶段记录。沿用 backend、frontend、scripts、docs，新增 deploy 存放数据库配置。

复用项目 JDK 21.0.13+9、Maven 3.9.16、本机 Node 24.16.0/npm 11.13.0、Docker Desktop、Edge 与项目已有 Playwright。Windows 服务、PATH 和 3306 监听检查未发现可直接复用的 MySQL；这不代表磁盘上绝对没有其他安装。本项目使用独立 MySQL 8.4.13 容器，绑定 127.0.0.1:3307，不安装 Windows MySQL 服务。

用户明确要求保留 Docker、WSL、Git 版本。本轮未升级、降级或重新安装它们，最后只读检查仍为 Docker Client/Engine 29.4.2、WSL 3.0.3.0、Git 2.54.0.windows.1。使用现有 Docker 创建和启停本项目 MySQL 容器、数据卷，与升级 Docker 软件是不同操作。

依赖为 Spring Boot 3.5.16、MyBatis Starter 3.0.5、Connector/J 9.7.0、Flyway 11.20.3、Spring Security Crypto 6.5.11；Vue/TypeScript/Vite 沿用 3.5.44/5.9.3/7.3.5。MyBatis 官方兼容表支持 Boot 3.2–3.5 和 Java 17+。Flyway 固定到支持当前数据库的版本。官方来源和版本表见 README。

## 已实现

- 中文登录、欢迎和退出页面；保留 /health 健康页。
- POST /api/auth/login、GET /api/auth/me、POST /api/auth/logout。
- MyBatis 参数绑定查询 users；Flyway 自动创建 users、login_sessions。
- 本地演示账号 alice（小艾）、bob（小博），密码均为 `ChatDemo!2026`；仅 local 配置初始化缺失账号，重启不覆盖已有数据。
- BCrypt 工作因子 12；数据库没有明文用户密码，接口不返回密码哈希。
- HttpOnly、SameSite=Strict Cookie；12 小时登录态，数据库保存随机凭证的 SHA-256 摘要；退出后撤销旧凭证。
- 独立数据库账号、随机数据库密码文件、命名数据卷；测试使用 chat_stage1_test，与 chat_dev 分开。
- 数据库失败返回中文 503；连接池、驱动和代理设置有限超时，让 Java 错误可返回页面。
- 启动、停止、只读查看数据库、自动验收与学习说明。

## 已实际验证

| 项目 | 结果与证据 |
| --- | --- |
| Java 集成测试 | 6 项通过、0 失败、0 错误；5 项登录测试连接真实 MySQL，加 1 项健康测试；backend/target/surefire-reports |
| Java 与前端构建 | scripts/check.ps1 成功；Maven verify、vue-tsc、Vite build；.tools/stage1-build.log |
| 真实浏览器登录 | Edge 156.0.4314.58，错密码与未知账号统一失败、alice/bob 正确登录；evidence/stage1-result.json |
| 密码保存 | 真实 users 表两账号均为 $2a$12$ 前缀、60 字符；同密码的两条哈希不同；只读 inspect-database.ps1 已实际输出 |
| Cookie 与刷新 | HttpOnly、Strict；页面 JavaScript 读不到登录 Cookie；刷新可恢复身份 |
| Java/MySQL 重启 | 账号 ID、创建时间、密码哈希保持；原登录态仍可恢复 |
| 退出与过期 | 退出删除会话，重放 Cookie 为 401；集成测试验证过期会话为 401 |
| 数据库故障 | 停止本项目 MySQL 后正确密码登录显示中文数据库不可用提示；重启 MySQL 后可重新登录 |
| 输入与来源检查 | 空密码、无效账号、超过 BCrypt UTF-8 字节限制、跨站来源、自定义头缺失均被拒绝 |
| 界面 | 桌面及 390 像素视口无横向溢出，截图已查看，未捕获页面异常 0；evidence/stage1-*.png |
| 第 0 阶段回归 | /health 直连/代理、后端停止与恢复、前端重启全部通过；evidence/stage0-result.json |
| 启停脚本 | 2026-11-05 15:06（北京时间）启动→停止→8080/5173 端口释放→重启→代理健康成功；evidence/lifecycle-result.json，LeftRunning=true |

项目脚本的启动→停止→端口释放→重启结果另见 evidence/lifecycle-result.json；该文件的 CheckedAt 与 LeftRunning 反映最近一次实际检查。服务运行状态会随电脑重启或手动停止改变。

## 启动与验收

完整说明见[项目说明](../README.md)。在项目根目录打开 PowerShell 后：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\start.ps1
```

浏览器打开 http://127.0.0.1:5173。先用 alice / wrong-password 检查失败，再用 alice / ChatDemo!2026 检查欢迎小艾。刷新保持身份，退出后刷新仍为登录页；bob 对应小博。

停止前后端：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\stop.ps1
```

另需停止本项目数据库时：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\stop-database.ps1
```

重新执行 start.ps1 即可启动；代码未改时可加 -SkipBuild。命令不会删除数据卷。不要删除 `.tools/database.env` 或 `chujian-chat_mysql-data` 卷。

## 仍需用户亲手验证

1. 用自己的浏览器完成错误密码、正确密码、刷新、退出、切换 bob。
2. 自己执行停止和重新启动，确认能复现且数据保留。
3. 按 login-flow.md 跟踪一次请求，在浏览器 Network 看到 login 的 200/401，并在 Java 文件中找到查账号和 matches 的位置。

自动测试已通过不代表用户已亲自验收或掌握操作，等待用户反馈。

## 本阶段学习重点

App.vue 的表单调用 api/auth.ts；fetch 发 JSON 经 vite.config.ts 转到 8080；AuthController 接收 Java record；AuthService 查询 UserMapper，再使用 BCrypt.matches 验证数据库哈希。成功后写 login_sessions，返回 UserView 和 Cookie；失败返回 401 中文错误。详细流程和对应文件见 login-flow.md。

## 取舍与已知限制

- 仅本机学习版；HTTP Cookie 当前不设置 Secure；对外部署前需要 HTTPS、限流和配置收紧。
- 演示账号密码公开，用于本地验收；不包含注册、找回密码、聊天、好友、群聊和多端设备管理。
- 健康接口只证明 Java HTTP 服务可响应，不代表数据库正常；登录异常会单独报告数据库状态。
- 还没有后续业务接口，扩展时需要统一鉴权与会话成员校验。
- 第 0 阶段历史说明中的首页和依赖范围属于历史状态，当前运行遵循 README。
- 当前目录不是 Git 仓库；已提供 .gitignore，没有创建提交，也没有更改 Git 安装。

## 参考资料与验证

实现参考 MyBatis、密码哈希、Flyway 及连接池超时资料；连接池部分参考 HikariCP 官方 GitHub README 与 Rapid-Recovery 文档。使用项目已有 Playwright 和本机 Edge 完成自动浏览器测试。

后续计划：在本阶段验收后，实现两个账号的第一条聊天消息与消息落库；该部分尚未实现。
