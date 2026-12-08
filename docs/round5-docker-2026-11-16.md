# 第五轮：完整 Docker 部署

日期：2026-11-16，北京时间。

## 使用入口

Docker 环境入口：`http://127.0.0.1:5180/`。普通窗口登录 `alice`，Edge InPrivate 窗口登录 `bob`，密码均为 `ChatDemo!2026`。两个窗口打开单聊后发送消息，预期双方实时显示；刷新后消息仍在。`carol`、`dave` 也可登录。

这是一套独立的本地演示环境。其数据库从 V1～V8 建表并初始化四个演示账号，不自动复制旧聊天记录。原开发环境入口仍为 `http://127.0.0.1:5173/`，原数据库仍在 3307，两套环境的数据互不影响。

## 启动、停止与检查

在项目根目录执行：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\start-stack.ps1
```

首次构建使用本机现有 JDK 21、Maven、Node 和已安装前端依赖，生成 Java JAR 与 Vue 静态文件后构建运行镜像。后端使用独立 Maven 构建目录 `.tools/stack-artifacts/backend`，不会覆盖或锁住开发环境正在运行的 JAR。构建成功不代表测试成功，启动脚本明确跳过测试；本轮另有完整测试记录。

镜像已有且代码未改动时：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\start-stack.ps1 -SkipBuild
```

停止整套 Docker 环境并保留容器、凭证与数据：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\stop-stack.ps1
```

检查健康状态、镜像、资源上限和端口，不输出数据库凭证：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\inspect-stack.ps1
```

运行浏览器验收会临时创建三个账号和两个会话，实际替换后端容器、停止再启动本套服务；请避开正在使用 5180 的时段：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\verify-stack.ps1
```

脚本正常结束后清理本次临时账号及所属消息，保留验收前的数据。测试中间终止时应先读证据，不能清空数据库来恢复。

数据库密码随机生成并保存在 `.tools/stack.env`，不要打印或提交这个文件。已有本套数据卷而凭证文件缺失时，脚本拒绝重新生成密码，要求恢复原凭证。迁移电脑时应一并备份凭证、MySQL 数据和 Broker 数据；不能只带镜像。

## 关键流程

`deploy/stack-compose.yaml` 将以下服务放进同一个独立 Docker 网络，项目名为 `chujian-chat-stack`：

1. 浏览器访问 Nginx 的 5180 入口，Nginx 返回 `frontend/dist` 生产构建，不运行 Vite 开发服务器。
2. `deploy/stack/nginx.conf` 将 `/api/` 转给 `backend:8080`，将 `/ws` 以 WebSocket Upgrade 转给 `backend:8081`。这两个端口属于同一个 Java 容器。Origin 原样转发，不伪造来源绕过白名单。
3. Java 使用 `mysql:3306` 保存消息和 Outbox；后台通过 `namesrv:9876` 找 Broker。`deploy/stack/broker.conf` 将 Broker 地址声明为内部服务名 `broker`，避免把容器自己的 `127.0.0.1` 发给其他容器。
4. MQ 消费后仍走原有权限检查与 Netty 推送。Redis 位于 `redis:6379`，只保存可重建连接路由；历史消息与设备 ACK 保存在 MySQL。
5. 后端容器替换后 IP 可能变化，Nginx 使用 Docker DNS 和可动态解析的 upstream。WebSocket 重连后仍从设备的本地连续位置补齐。

HTTP 来源校验从固定开发端口改为 `auth/HttpOriginProperties.java` 配置，`AuthRequestFilter.java` 保留原来源检查和 `X-Requested-With: fetch` 要求。开发默认白名单不变；容器明确设置 `APP_HTTP_ALLOWED_ORIGINS` 与 `APP_NETTY_ALLOWED_ORIGINS`，只允许 `http://127.0.0.1:5180`、`http://localhost:5180`。没有开放通配符或 CORS。

## 数据、网络与资源

- 只有前端的 `127.0.0.1:5180` 发布到宿主机；MySQL、Redis、MQ、Java HTTP 和 Netty 均只通过本套网络访问。
- MySQL 卷为 `chujian-chat-stack_mysql-data`；Broker 卷为 `chujian-chat-stack_broker-store`，均与原开发卷分开。
- Redis 不持久化，设置 64MiB 数据上限；重启后由实际有效连接重建，不能以 Redis 数据丢失推断消息丢失。
- 应用和前端使用非 root 用户、只读根文件系统，临时文件分别写入受限 tmpfs。Java 的 `user.home` 指向 `/tmp`，供 MQ 客户端写临时日志。
- 镜像固定内容摘要：MySQL 8.4、Redis 7.4.7、RocketMQ 5.3.2、Temurin Java 21 JRE、Nginx 1.28 系列。本轮实际运行的 JRE 为 21.0.13，Nginx 为 1.28.3；镜像摘要写在 Compose / Dockerfile。
- 持续运行服务的 CPU 配额合计 4、内存上限合计 4608MiB；初始化容器另外受 0.25 CPU / 64MiB 上限约束。这是每服务配额之和，不能等同于专用 4 核 8GB 压测机器。本机 Docker 仍为 18 个逻辑 CPU、约 15.4GiB 可见内存，且有其他项目运行。
- 各服务设置启动健康检查和 `restart: unless-stopped`。启动脚本等待依赖健康与初始化任务成功后继续；运行中的健康状态变差不会单靠 healthcheck 自动重启容器，重启策略主要响应进程退出。

这里只提供本机 HTTP 演示部署，未开放公网；没有把它作为 HTTPS、备份恢复、监控告警或高可用生产部署的证明。没有修改 Docker、WSL、Git 版本，也没有清理其他项目或数据卷。

## 本轮验收结果

2026-11-16 19:31（北京时间）最终检查：5180 的 Docker 页面及后端健康接口均返回 200，5173 的开发页面和 8080 后端健康接口也均返回 200。Docker 六个持续运行服务全部健康，无 OOM；一次性目录初始化任务正常退出。

- 后端完整 Maven verify：19 个测试类、105 项测试，失败、错误、跳过均为 0；前端生产构建通过。重复运行不累计为更多测试。
- 真实 Edge 浏览器验收通过：Nginx 登录与 Netty WebSocket、同账号双设备收取相同消息 ID、同一消息 ID 提交五次仅保存一条、来源校验，以及非会话成员不能读取历史或收到群消息。
- 群聊经过真实 RocketMQ 消费后推送到两个设备。接收端实际断网期间发送 125 条消息，重连分页补齐后，MySQL、IndexedDB 和界面中的消息 ID 及顺序一致，另一设备的 ACK 没有提前推进离线设备的进度。
- 实际替换后端容器后，Nginx 自动解析新容器地址，原登录状态和缓存保留，重新连接后能继续发消息。
- 实际停止再启动整套服务，保留数据卷；消息摘要及设备同步进度一致，原登录仍可使用，发送及 MQ 消费恢复。
- 浏览器没有页面异常；桌面和 390px 手机截图均已检查，手机页面没有横向溢出。临时防休眠请求已释放。
- 验收创建的三个临时账号及其消息已清理，验收前 Docker 数据指纹保持一致。清理后独立 Docker 库为 4 个演示账号、0 条消息、0 条未完成 Outbox；MQ 消费位点为 131/131，积压和处理中消息均为 0。这些位点是本次功能验收数据，不代表吞吐性能。
- 原开发库仍为 4 个账号、286 条消息，内容及表结构检查通过。两套环境均已保留运行，可以直接打开页面体验。

证据目录：`docs/evidence/round5-docker-2026-11-16/`。

| 证据 | 内容 |
| --- | --- |
| `validation-summary.json` | 验收汇总与尚未验证的性能目标 |
| `java-reports/` | 19 个测试类的原始 XML 报告 |
| `browser-20261116-192101/result.json` | 实际浏览器步骤、容器替换及重启记录 |
| `browser-20261116-192101/desktop.png`、`mobile.png` | 桌面与手机截图 |
| `data-before.json`、`data-result.json` | 原开发库的前后校验结果 |
| `runtime-health.json`、`stack-state.json` | 两套入口健康状态、容器资源与镜像 ID |
| `stack-data-counts.txt`、`redis-route-status.json`、`mq-consumer-progress.txt` | 数据清理、连接路由及 MQ 最终状态 |
| `artifact-hashes.json` | 本次源码、构建产物及前端静态文件的 SHA-256 |
| `logs/` | 构建、测试、启动及失败修复日志 |

## 遇到的问题与修复

本轮保留了失败记录，最终通过的结果以 `round5-java-verify-final.log`、`round5-stack-start-final.log` 和浏览器 `result.json` 为准。

1. Docker Desktop 曾处于停止状态，首次启动检查拒绝继续，初次 Java 测试也因数据库、Redis 不可用出现失败。恢复已有 Docker Desktop 后继续，没有升级或重装 Docker、WSL、Git。相关记录为 `round5-stack-first-build.log` 和 `round5-java-verify.log`。
2. 新增的来源配置测试发现，传入非法来源 `*` 时，空协议会触发异常。改为安全的协议比较，使无效配置明确被拒绝；最终完整测试通过。
3. Compose 的 tmpfs 参数包含逗号，未加引号时被 YAML 拆分。已将对应参数写成完整字符串。首次构建与启动失败保留在 `round5-stack-build.log`。
4. Nginx 在只读文件系统下尝试创建默认 FastCGI 临时目录，导致启动失败。已将 FastCGI、uWSGI、SCGI 等临时目录统一放到 `/tmp`，重新构建后健康启动。相关记录为 `round5-stack-start-second.log`、`round5-nginx-readonly-failure.log`、`round5-nginx-build.log`。
5. Docker 功能验收完成后检查发现，旧开发环境的宿主机 Java 和前端进程未运行。已恢复并复核 5173/8080 健康，记录为 `round5-development-restore.log`。

## 官方资料

实现时核对了以下官方资料，并以实际构建和容器验收验证配置：

- Docker Compose 启动依赖与健康检查：`https://docs.docker.com/compose/how-tos/startup-order/`
- Nginx WebSocket 代理：`https://nginx.org/en/docs/http/websocket.html`
- Nginx upstream 动态解析：`https://nginx.org/en/docs/http/ngx_http_upstream_module.html#resolve`
- RocketMQ Docker Compose：`https://rocketmq.apache.org/docs/quickStart/03quickstartWithDockercompose/`

## 后续范围

本轮完成部署链路的功能验收，不报告性能达标。尚需固定资源环境中的 500 连接、100 条消息/秒、30 分钟负载，服务端接收到设备 ACK 的 P99 180ms，以及重复投递/断线补齐各 20 轮矩阵。上一轮 60 条消息的延迟数字也不能套用于本轮 Docker 环境。
