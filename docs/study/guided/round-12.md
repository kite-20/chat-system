# 第12轮：用配置和一条消息的编号排查问题

前置：第00—11轮。建议2—4小时。本轮从“能跑”提升到“知道为什么没跑对”。

## 本轮目标

看懂当前Compose与应用配置；区分主机端口和容器端口；会读取运维指标，用messageId定位保存、发布、消费与接收阶段。

## 先补这几个概念

同一配置可能有默认值、application.properties、环境变量和启动参数。当前Compose通过环境变量覆盖项目文件值；查问题时先看实际入口用了哪些配置源，不能只看代码默认注解。

容器内`127.0.0.1`指容器自己，所以网关用mysql:3306、redis:6379、namesrv:9876；主机调试才用3308/6381等映射端口。depends_on/healthcheck协调启动，不等于依赖从此永不故障。

指标分计数、瞬时状态与延迟分布：targetedSessions是累计尝试，queueDepth是瞬时队列，p99RecentMs是最近样本。不同节点、窗口和单位不对齐不能直接相减或相加。

## 源码带读

### 停靠点1：默认配置告诉你什么

<!-- source-begin {"file":"resources/application.properties","start":"app.outbox.enabled=true","lines":19} -->
[打开 application.properties 第 18 行](D:/CodexWork/chat-system/backend/src/main/resources/application.properties:18)。以下为当前源码原文节选；看不全的方法请在源文件继续读，摘录不作为独立可编译代码。

```text
app.outbox.enabled=true
app.outbox.poll-ms=25
app.outbox.publisher-threads=4
app.outbox.lease-ms=15000
app.outbox.max-attempts=5
app.outbox.retry-base-ms=1000
app.outbox.retry-max-ms=30000
app.outbox.faults-enabled=false
app.mq.enabled=true
app.mq.nameserver=127.0.0.1:9876
app.mq.topic=ChujianMessagesV1
app.mq.consumer-group=ChujianLocalPushV1
app.mq.max-reconsume=2
app.mq.retry-delay-level=1
# Redis is an optional, rebuildable routing hint; SQL/WS authorization remains mandatory.
app.routes.enabled=true
app.routes.host=127.0.0.1
app.routes.port=6380
app.routes.node=local-1
```
<!-- source-end -->

outbox默认4线程、25ms轮询、15秒租约、5次尝试；MQ默认本机nameserver；routes默认本机6380。这些适合相应开发入口，不是完整集群最终值。

前面数据库URL也有CHAT_DB_URL覆盖。配置中的密码引用只表明读取来源；不要为了排查把本机环境文件、Cookie或密码贴进报告。

### 停靠点2：Compose怎样把同镜像变成A/B

<!-- source-begin {"file":"deploy/cluster-compose.yaml","start":"      SPRING_DATASOURCE_HIKARI_MAXIMUM_POOL_SIZE:","lines":25} -->
[打开 cluster-compose.yaml 第 75 行](D:/CodexWork/chat-system/deploy/cluster-compose.yaml:75)。以下为当前源码原文节选；看不全的方法请在源文件继续读，摘录不作为独立可编译代码。

```yaml
      SPRING_DATASOURCE_HIKARI_MAXIMUM_POOL_SIZE: '32'
      APP_DEMO_ENABLED: 'true'
      APP_NETTY_HOST: 0.0.0.0
      APP_NETTY_ALLOWED_ORIGINS: 'http://127.0.0.1:${CHAT_FRONTEND_PORT:-5190},http://localhost:${CHAT_FRONTEND_PORT:-5190}'
      APP_HTTP_ALLOWED_ORIGINS: 'http://127.0.0.1:${CHAT_FRONTEND_PORT:-5190},http://localhost:${CHAT_FRONTEND_PORT:-5190}'
      APP_OPERATIONS_TOKEN: ${CHAT_CLUSTER_OPS_TOKEN:?Run scripts/init-local.mjs}
      LOGGING_LEVEL_COM_EXAMPLE_CHAT_OUTBOX: ${CHAT_TRACE_LOG_LEVEL:-INFO}
      LOGGING_LEVEL_COM_EXAMPLE_CHAT_ROUTES: ${CHAT_TRACE_LOG_LEVEL:-INFO}
      APP_MQ_NAMESERVER: namesrv:9876
      APP_MQ_TOPIC: ChujianCompleteMessagesV1
      APP_MQ_CONSUMER_GROUP: ChujianCompletePushV1
      APP_ROUTES_HOST: redis
      APP_ROUTES_PORT: '6379'
      APP_ROUTES_NODE: gateway-a
      APP_ROUTES_STATUS_FILE: /app/run/route-status.json
      APP_DELIVERY_METRICS_ENABLED: 'true'
      APP_OUTBOX_PUBLISHER_THREADS: '12'
      APP_MQ_CONSUME_THREADS: '8'
      APP_RATE_LIMIT_CAPACITY: ${CHAT_RATE_CAPACITY:-200}
      APP_RATE_LIMIT_REFILL_PER_SECOND: ${CHAT_RATE_REFILL:-120}
      JAVA_TOOL_OPTIONS: '-Xms128m -Xmx768m -XX:MaxDirectMemorySize=256m -XX:ActiveProcessorCount=2 -Duser.home=/tmp'
    ports: ['127.0.0.1:${CHAT_A_HTTP_PORT:-8180}:8080', '127.0.0.1:${CHAT_A_WS_PORT:-8181}:8081']
    tmpfs:
      - /tmp:size=128m,mode=1777
      - /app/run:size=16m,uid=10001,gid=10001,mode=0700
```
<!-- source-end -->

这里覆盖数据库池32、MQ名、Redis地址、节点名，发布线程12、消费线程8。`${...}`由Compose读取本机配置替换；APP_OUTBOX_PUBLISHER_THREADS映射到Spring属性。YAML的`&gateway`与`<<: *gateway`是锚点复用：B复用A镜像与公共配置，覆盖自己的node和主机端口。

结合[nginx.conf](D:/CodexWork/chat-system/deploy/cluster/nginx.conf)画部署图：主机5190→前端Nginx8080→A/B HTTP8080或WS8081。主机8180/8280是直接诊断端口，不是容器互访必经的地址。

### 停靠点3：metrics为什么普通页面打不开

<!-- source-begin {"file":"java/health/MetricsController.java","start":"    public Map<String, Object> snapshot(HttpServletRequest request)","lines":24} -->
[打开 MetricsController.java 第 51 行](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/health/MetricsController.java:51)。以下为当前源码原文节选；看不全的方法请在源文件继续读，摘录不作为独立可编译代码。

```java
    public Map<String, Object> snapshot(HttpServletRequest request) {
        String token = null;
        if (request.getCookies() != null)
            for (var cookie : request.getCookies())
                if (AuthController.COOKIE_NAME.equals(cookie.getName())) token = cookie.getValue();
        auth.currentUser(token);
        operations.require(request.getHeader(OperationsAccess.HEADER));
        var result = new LinkedHashMap<String, Object>();
        result.put("checkedAt", Instant.now().toString());
        result.put("gateway", relay.stats());
        result.put("rateLimit", limiter.stats());
        result.put("authenticatedConnections", sockets.authenticatedConnections());
        var server = netty.getIfAvailable();
        result.put("transportConnections", server == null ? 0 : server.connections());
        result.put("admissionRejected", server == null ? 0 : server.rejectedConnections());
        result.put("mqReady", mq.ready());
        result.put("publishers", Map.of("active", worker.activePublishers(), "limit", worker.publisherLimit()));
        result.put("polling", worker.pollingStats());
        result.put("pipelineTimings", timings.snapshot());
        result.put("localDelivery", localDelivery.stats());
        if (datasource instanceof com.zaxxer.hikari.HikariDataSource pool && pool.getHikariPoolMXBean()!=null) {
            var state=pool.getHikariPoolMXBean();
            result.put("databasePool",Map.of("active",state.getActiveConnections(),"idle",state.getIdleConnections(),
                    "total",state.getTotalConnections(),"waiting",state.getThreadsAwaitingConnection()));
```
<!-- source-end -->

先从Cookie找登录token，auth.currentUser核对身份，再校验独立运维头。这里是**有效登录+运维令牌**，没有基于管理员角色的RBAC判断，不能说“只有管理员角色能看”。

结果拼gateway、rateLimit、认证/传输连接、MQ就绪、发布并发、轮询统计与阶段计时。向下继续看数据库池和Outbox最老积压。空运维令牌会禁用访问；令牌属于服务端本机配置，不放到前端变量。

### 停靠点4：trace为什么必须传messageId

<!-- source-begin {"file":"scripts/diagnose.mjs","start":"if (operation === 'trace')","lines":19} -->
[打开 diagnose.mjs 第 7 行](D:/CodexWork/chat-system/scripts/diagnose.mjs:7)。以下为当前源码原文节选；看不全的方法请在源文件继续读，摘录不作为独立可编译代码。

```javascript
if (operation === 'trace') {
  if (!/^[1-9]\d{0,17}$/.test(value || '')) throw new Error('Usage: node scripts/diagnose.mjs trace MESSAGE_ID')
  const sql = `
    SELECT id,conversation_id,seq,client_message_id,created_at FROM messages WHERE id=${value};
    SELECT id,message_id,status,attempts,replay_count,available_at,lease_until,last_error,published_at,last_mq_message_id
      FROM outbox_events WHERE message_id=${value};
    SELECT p.event_id,p.status,p.mq_message_id,p.error_code,p.started_at,p.finished_at
      FROM mq_publication_attempts p JOIN outbox_events e ON e.id=p.event_id
      WHERE e.message_id=${value} ORDER BY p.id DESC LIMIT 20;
    SELECT c.event_id,c.status,c.reconsume_times,c.dispatched_users,c.error_code,c.started_at,c.finished_at
      FROM mq_consumption_attempts c JOIN outbox_events e ON e.id=c.event_id
      WHERE e.message_id=${value} ORDER BY c.id DESC LIMIT 20;`
  const output = execFileSync('docker', [...composeArgs(), 'exec', '-T', 'mysql', 'sh', '-c',
    'MYSQL_PWD="$MYSQL_PASSWORD" exec mysql --default-character-set=utf8mb4 -h 127.0.0.1 -u chat_app -D chat_complete --batch --raw -e "$1"',
    'sh', sql], { encoding: 'utf8', windowsHide: true, timeout: 20000 })
  process.stdout.write(output)
} else if (operation === 'metrics') {
  const base = `http://127.0.0.1:${settings.CHAT_A_HTTP_PORT || 8180}/api`
  const response = await fetch(`${base}/auth/login`, {
```
<!-- source-end -->

脚本先限制正整数形态，再按messages.id查定位元数据，继而关联Outbox、发布尝试和消费尝试。它不查正文。传seq=7可能碰巧查到另一条全局id7，所以必须从SAVED.messageId或正文id取值。

metrics分支会临时登录并在finally退出，再查A/B；因此它不是“纯无状态读HTTP”，但只涉及这次临时运维会话，不需要手动把登录Cookie复制进终端。

## 手算一遍

假设trace消息901：

```text
messages有901
outbox事件501=PUBLISHED
publication=SEND_OK
consumption=RETURN_SUCCESS
Bob说页面没有
```

这时不能再断言“数据库没保存”。下一步看Bob是否在线、在什么节点、是否订阅、relay dropped/noSubscriber、权限是否变化、前端是否存在缺口；最后通过HTTP sync核对。RETURN_SUCCESS不证明Bob设备已收到。

另一个场景：PENDING很多、oldestPendingSeconds持续增长、publishers.active顶满；先看MQ发布耗时与Broker可用性，再看SQL领取/池等待。一次queueDepth=0不表示之前从没积压，需要连续采样。

## 动手练习

1. 抄一张“文件默认→Compose覆盖→最终解释”表，至少含发布线程、数据库地址、Redis端口、node、运维令牌来源；不抄秘密值。
2. 在已启动环境执行：

```powershell
Set-Location 'D:\CodexWork\chat-system'
node scripts/diagnose.mjs metrics
node scripts/diagnose.mjs trace 901
```

第二条先把901替换成你自己的messageId。保存输出时只留定位元数据，说明时间与当前节点。
3. 按[命令手册第6节](D:/CodexWork/chat-system/docs/study/commands.md)查看本项目日志；搜索messageId或eventId。默认INFO下不一定有DEBUG阶段日志，找不到不能推断没执行；本轮先用SQL审计。
4. 定向选择`MetricsAccessIntegrationTest,OperationsAccessTest`，先Preview后执行；完整环境可再跑`test:cluster-operations`验证部署后的权限边界。
5. 写一份“Bob没收到”的排查记录：事实、已排除、下一项检查、支持的源码、最后结果。不要先凭猜测改线程数。

预期：能看到两节点指标和自己消息的审计。metrics403优先检查独立凭据配置与容器是否更新；trace空结果先核对编号和目标数据库，不新增假消息行。

<!-- tests-begin {"tests":"MetricsAccessIntegrationTest,OperationsAccessTest"} -->
### 本轮定向测试命令

先预览，再实际执行；两个命令按顺序分别运行。Preview不会启动服务或执行测试，实际命令会使用隔离测试库并留下报告。范围与断言按上文解释。

```powershell
Set-Location 'D:\CodexWork\chat-system'
powershell -NoProfile -ExecutionPolicy Bypass -File .\docs\study\tools\run-focused-tests.ps1 -Tests "MetricsAccessIntegrationTest,OperationsAccessTest" -Preview
```

预览路径与选择正确后运行：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\docs\study\tools\run-focused-tests.ps1 -Tests "MetricsAccessIntegrationTest,OperationsAccessTest"
```

本次结果查看命令最后打印的Evidence目录，读取其中run.json与Surefire报告。没有实际运行成功时，在进度中写“待实操”。
<!-- tests-end -->

## 闭卷检查

给出配置源或证据来源。

1. 默认发布线程4，运行指标12，是否一定是代码出错？
2. 网关容器为什么不用127.0.0.1:3308连接MySQL？
3. metrics要求管理员角色吗？实际检查的两种凭据是什么？
4. diagnose trace接受哪种编号？传会话seq有什么问题？
5. 发布/消费审计齐全但页面没消息，调查应进入哪几层？

## 参考答案

1. Java默认4与运行12不矛盾，Compose覆盖了发布线程配置。
2. 网关容器连主机127.0.0.1:3308通常找错网络位置，应使用部署中数据库服务地址。
3. metrics没有角色判断，凭据为有效会话+独立运维令牌。
4. trace按messages.id；clientMessageId、seq和eventId都不是它的入参。
5. 发布/消费审计齐全只能把调查推进到投递和前端，不能替代设备到达证明。

## 验收标准

- [ ] 部署图端口与服务名正确。
- [ ] 能解释至少五个运行配置的来源。
- [ ] 独立完成一条消息trace和两节点metrics，标清计数/瞬时/分布。
- [ ] 能按证据缩小“没收到”的范围。
- [ ] 不公开本机环境凭据，不把健康或运维审计扩大为全链成功。

## 面试表达

“部署由Compose覆盖默认配置，同镜像运行两个节点。排查以messageId关联SQL消息、Outbox与MQ尝试，再结合连接、背压和relay指标定位；明确每层证据只证明到自己的边界。”

下一轮：[第13轮：测试与故障](D:/CodexWork/chat-system/docs/study/guided/round-13.md)。
