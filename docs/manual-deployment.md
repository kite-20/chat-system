# 手动部署

推荐安装 Node.js 22.12+ 和 Docker Compose v2，直接在项目根目录运行：

```bash
node scripts/start-local.mjs
```

后端和前端均在 Linux 构建容器中编译，运行镜像不包含 Maven 或前端开发依赖。停止但保留数据：

```bash
node scripts/start-local.mjs stop
```

已在本 Windows Docker Desktop 的 Linux 容器中执行源码构建；是否通过干净目录和独立空卷启动，以 `docs/interview-completion.md` 记录为准。没有在原生 Linux/macOS 宿主机执行启动脚本，不能将容器构建等同于所有宿主平台都已验证。

旧的本机 Java/Maven 构建路径仍可使用。需要 Java 21、Maven、Node.js 22.12+、npm 和 Docker Compose v2。下面是手动等价步骤。

在项目根目录，首次启动且没有旧数据卷时生成密码：

```bash
mkdir -p .tools/stack-artifacts
umask 077
printf 'CHAT_CLUSTER_DB_PASSWORD=%s\nCHAT_CLUSTER_DB_ROOT_PASSWORD=%s\n' \
  "$(openssl rand -hex 24)" "$(openssl rand -hex 24)" > .tools/cluster.env
```

已有 `chujian-chat-complete` 数据卷时应恢复旧 `.tools/cluster.env`，不能为旧卷生成新密码。

构建：

```bash
node scripts/init-local.mjs
mvn -f backend/pom.xml -B -ntp -DskipTests package
cp backend/target/chat-backend-0.0.1-SNAPSHOT.jar .tools/stack-artifacts/backend.jar
cd frontend
npm ci
npm run build
cd ..
docker compose --env-file .tools/cluster.env -f deploy/cluster-compose.yaml build
docker compose --env-file .tools/cluster.env -f deploy/cluster-compose.yaml up -d --wait --wait-timeout 300
docker compose --env-file .tools/cluster.env -f deploy/cluster-compose.yaml exec -T broker \
  sh mqadmin updateTopic -c ChujianComplete -t ChujianCompleteMessagesV1 -r 4 -w 4 -n namesrv:9876
```

打开 `http://127.0.0.1:5190/`。停止并保留数据：

```bash
docker compose --env-file .tools/cluster.env -f deploy/cluster-compose.yaml stop
```

此 Compose 是本机演示部署，入口绑定回环地址。若要部署到服务器，需要显式配置外部域名、TLS 和两个网关允许的 HTTP/WebSocket Origin，处理演示账号、运维接口与数据库备份；不能直接把演示端口转发到公网。

新运维指标同时要求登录和独立运维令牌，普通用户无权访问。令牌不进入前端；可使用 `node scripts/diagnose.mjs metrics` 查询两节点。

## 独立干净环境验证

根目录执行：

```bash
node scripts/verify-clean-local.mjs
```

脚本把源码复制到新目录，排除依赖、编译产物和本机配置；使用独立 Compose 名称、镜像标签、数据卷和 15190–15196 端口，执行源码构建、健康检查、双网关七项功能回归。结束后停止该临时环境，保留其数据和配置供排查，主环境不停止。Docker 镜像和构建缓存可复用，此检查不等于离线安装或没有任何缓存。

可以提供尚不存在的目标目录：`node scripts/verify-clean-local.mjs /absolute/new/directory`。重复运行使用新项目和目录；不会覆盖或删除已有目录。报告输出到 `docs/evidence/interview/clean-start.json`，请为额外环境预留磁盘空间。

资源方面，本次文件没有声明专用 4 核 8GB 性能保证。宿主机上还有其他容器，实际容量应以对应机器运行的报告为准。
