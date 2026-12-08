# 初见 · 聊天系统

第 0 阶段：启动 Java 后端和中文首页，用一次真实健康请求贯通前后端。本文件保留该阶段的环境与启动记录，当前系统设计见[设计说明](design-baseline.md)。

## 环境与目录

| 环境 | 本轮选择 | 本机处理 |
| --- | --- | --- |
| JDK | Eclipse Temurin 21.0.13+9 | 项目内 `.tools/jdk-21.0.13+9`，编译和运行 Java |
| Maven | 3.9.16 | 项目内 `.tools/apache-maven-3.9.16`，管理依赖、测试、打包 |
| Node / npm | 24.16.0 / 11.13.0 | 复用 `D:/node.js`，运行前端开发工具 |
| Git | 2.54.0.windows.1 | 复用现有安装；工作目录尚未初始化 Git 仓库 |
| 后端 | Spring Boot 3.5.16 | `backend/pom.xml` 锁定版本 |
| 前端 | Vue 3.5.44 / TypeScript 5.9.3 / Vite 7.3.5 | `frontend/package.json` 和 lock 文件锁定依赖 |

检查时另外发现 PyCharm 自带 JDK 25.0.3。为与设计书的 JDK 21 保持一致，本项目选用独立的 Temurin 21。Docker 客户端存在，本轮不依赖 Docker；MySQL、Redis、RocketMQ 随对应业务阶段再核实和引入。

```text
chat-system/
  backend/            Spring Boot 项目（Java）
  frontend/           Vue 项目（TypeScript）
  scripts/            环境准备、启动、停止与检查
  docs/               学习说明、阶段验收与证据
  .tools/             本机 JDK、Maven、依赖缓存和运行日志（忽略提交）
```

目录预留按实际需要创建；第 0 阶段无需 gateway、数据库迁移或部署组件。

## 启动、停止和重启

在项目根目录打开 PowerShell。

本机工具和依赖已准备好后，一条命令启动两个服务：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\start.ps1
```

等待命令显示 `Frontend: http://127.0.0.1:5173` 后打开：

- 中文首页：<http://127.0.0.1:5173>
- 后端健康接口：<http://127.0.0.1:8080/api/health>

启动脚本会先构建 Java，再在后台启动两个服务；成功后命令返回是正常现象。端口被占用时脚本报错，不自动更换地址。日志在 `.tools/run/backend.log`、`backend-error.log`、`frontend.log`、`frontend-error.log`。

停止两个后台服务：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\stop.ps1
```

重启：先执行停止命令，再执行启动命令。只要没有改 Java 代码，可以跳过重新构建：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\start.ps1 -SkipBuild
```

`stop.ps1` 仅停止启动脚本记录的本项目进程，停止前核对命令行，避免 PID 被复用后误停其他程序。它不会停止下面“两个终端”方式启动的进程。

## 用两个终端观察日志（学习方式）

如果后台服务仍在运行，先用上面的 `stop.ps1` 停止。然后开两个 PowerShell 窗口，每个窗口都先进入上述 `chat-system` 目录。

终端 A：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\start-backend.ps1
```

终端 B：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\start-frontend.ps1
```

这两个命令持续占用各自窗口。对应窗口按 `Ctrl+C` 停止；若 Windows 提示是否终止批处理，输入 `Y`。再次执行同一条命令即可重启对应服务。

这种方式可以只停止后端而保留前端页面，观察“连接成功 → 连接失败 → 恢复成功”。

## 亲手验收

1. 启动前后端，打开首页。预期显示“后端连接成功”、服务名 `chat-backend`、健康状态 `UP` 和最近检查时间。
2. 点击“重新检查”。预期重新发出请求，最终仍成功；时间随请求更新。
3. 直接打开健康接口。预期得到 `status`、`service`、`message`、`timestamp` 四个字段的 JSON。
4. 用两个终端启动时，在后端窗口按 `Ctrl+C`，前端保持运行；点击页面“重新检查”。预期显示“暂时无法连接后端”和重启提示，旧健康数据清空。
5. 再启动后端，点击“重新检查”。预期恢复“后端连接成功”。
6. 停止前后端，再按照命令重新启动，重新打开首页。预期再次显示成功。

首页不会持续轮询；页面初次打开和点击“重新检查”时才检查连接。后端刚停时，页面仍保留上次检查结果，点击后才更新。

## 自动检查

后端真实 HTTP 集成测试 + 前端 TypeScript 检查 + 生产构建：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\check.ps1
```

真实浏览器验收必须先停掉已有开发服务，以便测试自己启动、停止和重启两个进程：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\stop.ps1
Set-Location .\frontend
npm.cmd run test:stage0
```

测试默认复用本机 Microsoft Edge，使用单独的临时浏览器环境，不读取日常浏览器账号。测试结束会停止自己启动的服务；需要继续体验时回到 `chat-system` 执行 `scripts/start.ps1`。证据保存在 `docs/evidence/`。阶段报告见 `docs/stage-0.md`，请求流程解释见 `docs/request-flow.md`。

## 换一台电脑时准备工具

本机已安装好的工具无需重复安装。项目内便携工具不进入版本管理；复制源码到其他 Windows x64 电脑时：

```powershell
# 在 chat-system 目录
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\setup-tools.ps1
Set-Location .\frontend
npm.cmd ci
Set-Location ..
```

脚本从 Adoptium 官方发行和 Maven Central 下载 ZIP 并校验哈希，解压到项目 `.tools`。不写系统全局 PATH。网络下载可能需要你允许访问；首次 Maven 构建需要下载依赖，耗时取决于网络。普通使用只需 JDK、Maven 和 Node。自动浏览器验收默认要求已有 Microsoft Edge；本机已发现 Edge，可直接复用。

官方下载与验证：

| 缺少什么 | 用途 | 官方来源 | 验证 |
| --- | --- | --- | --- |
| JDK 21 | 编译、运行 Java | <https://adoptium.net/temurin/releases/?version=21> | `.tools\jdk-21.0.13+9\bin\java.exe -version`；同目录 `javac.exe -version` |
| Maven | 下载 Java 依赖、测试和打包 | <https://maven.apache.org/download.cgi> | 先 `. .\scripts\java-env.ps1`，再 `& $mavenExe -version` |
| Node（本机已有） | 运行 npm、Vite | <https://nodejs.org/en/download> | `node --version` 和 `npm.cmd --version` |
| Git（本机已有） | 记录源码版本 | <https://git-scm.com/downloads/win> | `git --version` |

版本兼容依据：Spring Boot 3.5 系列要求 Java 17 以上、Maven 3.6.3 以上，本机的 JDK 21、Maven 3.9.16 满足要求；Vite 7 和所选 Vue 插件支持 Node 20.19 或 22.12 以上，本机 Node 24.16.0 满足要求。

- Spring Boot 官方要求：<https://docs.spring.io/spring-boot/3.5/system-requirements.html>
- Vite 官方指南：<https://vite.dev/guide/>
- Vite 7.3.5 代理文档：<https://github.com/vitejs/vite/blob/v7.3.5/docs/config/server-options.md>
- Vue 官方响应式基础：<https://vuejs.org/guide/essentials/reactivity-fundamentals.html>
- MyBatis 后续选型参考：<https://mybatis.org/spring-boot-starter/mybatis-spring-boot-autoconfigure/>。本阶段未添加 MyBatis，进入持久化阶段会再次核实版本。

配置参考 Vite 7.3.5 代理、Vue 3 响应式请求流程和 Spring Boot 3.5.16 的 Java/Maven 版本要求。浏览器验收使用项目本地 Playwright 和 Edge。

## 当前边界

健康接口只证明 Java HTTP 服务可响应；不检查数据库、登录态或消息投递。注册登录、数据库、实时聊天、好友和群聊均是后续阶段任务。两个服务仅监听本机 `127.0.0.1`，暂未配置局域网或公网访问。
