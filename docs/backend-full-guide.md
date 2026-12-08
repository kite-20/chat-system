# 后端完整讲解：从启动到一条消息

> 这份文档面向第一次接触大型项目的读者。它不按文件罗列，而是按“系统怎么运转”组织：先看全局，再按一次真实操作走完认证、建连、发消息、投递、补齐、故障恢复。每个机制都回答四个问题：**它是什么、谁在用、为什么需要、没有它会怎样**。
>
> 代码位置默认从 `backend/src/main/java/com/example/chat/` 开始；SQL 在 `backend/src/main/resources/db/migration/`；部署在 `deploy/`。文中数字来自当前代码和 `deploy/cluster-compose.yaml`，不是行业标准。

---

## 目录

1. 系统定位
2. 运行拓扑与端口
3. 启动顺序
4. 技术栈
5. 代码结构
6. 数据模型
7. 全局约定
8. 认证与会话（auth）
9. WebSocket 传输（transport）
10. 消息发送（chat）
11. Outbox（outbox）
12. 消息队列（mq）
13. 跨网关路由（routes）
14. 同步与设备 ACK
15. 好友（friend）
16. 群聊（group）
17. 设备管理
18. 健康与指标（health）
19. 配置全表
20. 并发、背压与故障矩阵
21. 日志与诊断
22. 测试与验证
23. 一条消息的代码走读
24. 常见问题
25. 学习路线

---

## 1. 系统定位

这是一个**双网关即时通信系统**，重点不是“能聊天”，而是“消息在进程崩溃、依赖故障、多设备、多节点的情况下仍然可靠”。

它解决四类问题：

| 问题 | 机制 |
| --- | --- |
| 消息不能丢 | 消息与 Outbox 同一 MySQL 事务；MQ 重投；序号补齐兜底 |
| 消息不能重 | `(sender_id, client_message_id)` 唯一 + payload hash；前端按 messageId 去重 |
| 两个网关不能各说各话 | Redis 进程目录 + Pub/Sub 通知 + 远端重新查库鉴权 |
| 过载不能拖垮进程 | 连接准入、每连接有界队列、慢连接隔离、令牌桶、有界线程池 |

它**不是**：

- 不是公网可用的生产系统：所有端口绑 `127.0.0.1`，没有 TLS、没有中间件高可用；
- 不是最大吞吐量系统：压测是固定速率承接能力，不是极限压测；
- 不是微服务：两个网关是同一份代码的两个实例，共享 MySQL/Redis/MQ。

对应的规模数字：500 条认证连接、总计 100 条消息/秒、30 分钟长测，18 万条消息保存、90 万次设备投递完整；实时 P99 约 571 ms，未达到 500 ms 目标（见 `docs/evidence/interview/validation-summary.json`）。

---

## 2. 运行拓扑与端口

```text
                         浏览器
                    ┌──────┴──────┐
                 HTTP            WebSocket
                    │                │
                    ▼                ▼
              Nginx :5190（静态文件 + 反向代理）
                    │
        ┌───────────┴───────────┐
        ▼                       ▼
  gateway-a                 gateway-b
  Tomcat :8080              Tomcat :8080
  Netty  :8081              Netty  :8081
        │      │      │           │
        └──────┼──────┼───────────┘
               ▼      ▼
            MySQL   Redis   RocketMQ
```

| 服务 | 本机端口 | 作用 |
| --- | --- | --- |
| Nginx / 页面 | 5190 | 静态文件、`/api` 轮询、`/ws` 负载均衡 |
| gateway-a HTTP / Netty | 8180 / 8181 | 容器内 8080 / 8081 映射 |
| gateway-b HTTP / Netty | 8280 / 8281 | 同上 |
| MySQL | 3308 | 业务数据、Outbox、审计 |
| Redis | 6381 | 限流、进程目录、通知 |
| RocketMQ | 仅 Docker 网络 | 消息投递 |

两条通道：

- **HTTP（Tomcat 8080）**：短请求，登录、会话、历史、补齐、设备、好友、群、指标。一次请求一次响应。
- **WebSocket（Netty 8081）**：长连接，实时收发。服务端主动推。

为什么分开：HTTP 请求的生命周期是“请求-响应”，WebSocket 是“连接一直开着”。分开后可以分别设置超时、队列、线程模型和限额。

---

## 3. 启动顺序

入口是 `scripts/start-cluster.ps1`（本机已装 JDK/Maven）或 `node scripts/start-local.mjs`（用 Linux 容器编译）。

1. **MySQL 启动**，健康检查 `SELECT 1` 通过。
2. **Redis 启动**，不持久化（`--save '' --appendonly no`），因为它只做可重建的提示数据。
3. **RocketMQ nameserver + broker 启动**，broker 健康检查通过。
4. **两个网关启动**：
   - Spring Boot 连接 MySQL；
   - Flyway 自动执行 `V1`–`V8`（两个实例同时启动时用数据库锁串行）；
   - 演示账号初始化（`app.demo.enabled=true`）；
   - Tomcat 监听 8080，Netty 监听 8081；
   - `CrossGatewayRelay` 订阅自己的 Redis 频道，成功后登记进程目录；
   - `ConnectionRegistry` 启动每 10 秒一次的连接目录对账。
5. **Nginx 启动**：Compose 里 `frontend` 依赖两个网关 `service_healthy`，所以它最后启动。
6. **启动脚本等待**：`docker compose up -d --wait --wait-timeout 300`，所有 healthcheck 变 healthy 才返回。

失败连锁：

- MySQL 没起来 → 网关启动失败；
- 网关没 healthy → 前端不启动；
- 300 秒内没全部 healthy → 启动脚本报 `Cluster startup failed`。

演示账号：`alice`、`bob`、`carol`、`dave`，密码 `ChatDemo!2026`。初始化只补缺失账号，不覆盖已有密码。

---

## 4. 技术栈

| 层 | 技术 | 版本 | 用在哪 | 为什么 |
| --- | --- | --- | --- | --- |
| 语言 | Java | 21 | 全部后端 | record、虚拟线程、文本块、模式匹配 |
| 框架 | Spring Boot | 3.5.16 | 全部 | 自动配置、IoC、事务、调度 |
| Web | Spring MVC + 内嵌 Tomcat | Boot 管理 | HTTP 接口 | 成熟、注解路由、异常处理 |
| 实时 | Spring WebSocket + STOMP | Boot 管理 | 消息路由 | 目的地、订阅、用户队列 |
| 传输 | Netty | Boot 管理 | WebSocket 服务器 | 自己控制准入、队列、慢连接 |
| ORM | MyBatis | 3.0.5 | 所有 Mapper | SQL 可控，不隐藏锁和索引 |
| 迁移 | Flyway | 11.20.3 | `db/migration` | 启动自动建表，版本可追溯 |
| 数据库 | MySQL | 8.4 | 业务与 Outbox | 事务、`FOR UPDATE`、`SKIP LOCKED` |
| 连接池 | HikariCP | Boot 管理 | 数据源 | 默认、稳定、有 MXBean |
| 缓存/路由 | Redis + Jedis | 7.4 / 6.0 | 限流、目录、通知 | Lua 原子性、Pub/Sub、TTL |
| 消息队列 | RocketMQ | 5.3.2 | 投递 | 消费组、重投、延迟重试 |
| 测试 | JUnit 5 / Playwright / Gatling / Node | — | `src/test`、`frontend/tests`、`loadtest` | 分层验证 |

没有用的技术（面试别吹）：JPA/Hibernate、Lombok、完整 Spring Security 过滤器链、Actuator/Prometheus、Kafka、分库分表、K8s、外部 STOMP broker relay、MyBatis XML、Vue Router、Pinia。

---

## 5. 代码结构

```text
backend/src/main/java/com/example/chat/
├── ChatApplication.java          启动类：@SpringBootApplication + @EnableScheduling
├── auth/                         登录、会话、设备、HTTP 来源校验
├── chat/                         消息、序号、历史、补齐、票据、STOMP 控制器
├── friend/                       好友申请与单聊开通
├── group/                        群创建、邀请、移除、退群、解散
├── health/                       健康检查、指标、运维令牌、阶段耗时
├── mq/                           RocketMQ 生产/消费、审计
├── outbox/                       Outbox 领取、发布、租约、故障注入
├── routes/                       Redis 目录、跨网关通知、连接登记
└── transport/                    Netty WebSocket 服务器与 STOMP 桥接
```

包与职责：

| 包 | 一句话 | 关键类 |
| --- | --- | --- |
| `auth` | 证明“你是谁”，管理会话和设备 | `AuthService`、`AuthRequestFilter`、`SessionMapper` |
| `chat` | 消息写入、历史、补齐、实时入口 | `ChatService`、`ChatSocketController`、`ChatMapper` |
| `outbox` | 把“已保存”可靠地变成“已发布” | `OutboxWorker`、`OutboxQueue`、`LocalMessageDelivery` |
| `mq` | 把事件送到所有网关 | `RocketMqTransport`、`MqAudit` |
| `routes` | 让两个网关互相唤醒 | `ConnectionRegistry`、`CrossGatewayRelay` |
| `transport` | 接 WebSocket、做背压和准入 | `NettyWebSocketServer`、`NettyStompConnection` |
| `friend/group` | 会话的成员和权限来源 | `FriendService`、`GroupService` |
| `health` | 观察系统 | `HealthController`、`MetricsController` |

---

## 6. 数据模型

数据库共 8 个迁移文件。下面按表说明，字段只列关键项。

### 6.1 `users`（V1）

| 字段 | 说明 |
| --- | --- |
| `id` | 自增主键 |
| `username` | 唯一，`ascii_bin`，1–32 位字母数字下划线 |
| `password_hash` | BCrypt，12 轮 |
| `nickname` | 展示名 |

### 6.2 `login_sessions`（V1，V5 扩展）

| 字段 | 说明 |
| --- | --- |
| `token_hash` | 主键，SHA-256(token) 的十六进制，不存明文 token |
| `user_id` | 所属用户 |
| `expires_at` | 过期时间，12 小时 |
| `device_id` | V5 增加，关联 `devices` |
| `browser_state_id` | V5 增加，每次登录生成 UUID，用于旧标签页隔离 |
| `revoked_at` | V5 增加，撤销时间 |

### 6.3 `devices`（V5）

| 字段 | 说明 |
| --- | --- |
| `id` | UUID 主键 |
| `user_id` | 所属用户 |
| `client_device_key` | 浏览器 `localStorage` 里的设备标识 |
| `name` | 设备名 |
| `last_seen_at` | 最后活跃，最多每分钟更新一次 |
| `revoked_at` | 撤销时间 |

唯一约束 `(user_id, client_device_key)`：同一浏览器重复登录复用同一设备记录。

### 6.4 `conversations`（V2，V4 扩展）

| 字段 | 说明 |
| --- | --- |
| `id` | 自增主键 |
| `type` | `DIRECT` / `GROUP` |
| `direct_pair_key` | 单聊唯一键，`minId:maxId`；群聊为 NULL |
| `last_seq` | 会话当前最大序号，序号分配锁在这一行 |
| `group_name` / `owner_id` | 群名、群主 |
| `status` | `ACTIVE` / `DISSOLVED` |
| `client_create_id` / `create_payload_hash` | 建群幂等键与内容哈希 |

### 6.5 `conversation_members`（V2，V4 扩展）

| 字段 | 说明 |
| --- | --- |
| `(conversation_id, user_id)` | 联合主键 |
| `role` | `OWNER` / `MEMBER` |
| `status` | `ACTIVE` / `LEFT` / `REMOVED` |
| `joined_seq` | 入群时的序号；只能看到 `seq >= joined_seq` 的消息 |
| `membership_version` | 成员状态版本；重新加入时 +1，旧缓存失效 |
| `joined_at` | 入群时间 |

### 6.6 `messages`（V2）

| 字段 | 说明 |
| --- | --- |
| `id` | 自增主键 |
| `conversation_id` | 会话 |
| `seq` | 会话内连续序号，从 1 开始 |
| `sender_id` | 发送人 |
| `client_message_id` | 客户端生成的 UUID，幂等键 |
| `payload_hash` | `SHA-256(conversationId + "\n" + content)` |
| `content` | 正文，最多 2000 字符 |
| `created_at` | 数据库时间，UTC |

唯一约束：

- `(conversation_id, seq)`：同一会话序号唯一；
- `(sender_id, client_message_id)`：同一用户同一请求编号唯一。

### 6.7 `websocket_tickets`（V2）

| 字段 | 说明 |
| --- | --- |
| `token_hash` | 主键，票据哈希 |
| `user_id` | 用户 |
| `session_hash` | 绑定的登录会话哈希 |
| `expires_at` | 60 秒后过期 |

### 6.8 `friend_requests` / `friendships`（V3）

`friend_requests` 关键字段：

- `from_user_id` / `to_user_id`；
- `client_request_id`：同一发送者的幂等键；
- `status`：`PENDING` / `ACCEPTED` / `REJECTED`；
- `pending_pair_key`：**生成列**，仅在 `PENDING` 时等于 `minId:maxId`，配合唯一索引保证“同一对用户只有一条待处理申请”。

`friendships` 是双向两行：`(alice,bob)` 和 `(bob,alice)` 都插入。

### 6.9 `outbox_events`（V7，V8 扩展）

| 字段 | 说明 |
| --- | --- |
| `message_id` | 唯一，一条消息一个事件 |
| `status` | `PENDING` / `PROCESSING` / `COMPLETED` / `FAILED` / `PUBLISHED` |
| `attempts` | 尝试次数 |
| `replay_count` | 人工重放次数 |
| `available_at` | 下次可领取时间（退避） |
| `lease_until` / `lease_token` | 租约到期时间与令牌 |
| `last_error` | 最近错误摘要（不含正文） |
| `delivery_mode` | `ROCKETMQ` / `LEGACY_SOCKET` |
| `published_at` / `last_mq_message_id` | MQ 确认时间与消息 ID |

索引：

- `idx_outbox_available(status, available_at, id)`：领取到期 `PENDING`；
- `idx_outbox_lease(status, lease_until, id)`：领取过期 `PROCESSING`。

### 6.10 `mq_publication_attempts` / `mq_consumption_attempts`（V8）

每次发布/消费尝试一行，记录：

- 事件 ID、租约令牌 / MQ 消息 ID、消费组；
- 状态（`STARTED`、`SEND_OK`、`UNKNOWN`、`RETURN_SUCCESS`、`RETRY_REQUESTED` 等）；
- 错误码、开始/结束时间、投递用户数。

用途：单条消息排查“发布了吗、消费了吗、重投几次”。

### 6.11 `device_sync_generations` / `device_sync_batches`（V6）

- `device_sync_generations`：一台设备在一个会话上的同步代次，记录 `baseline_seq`、`ack_seq`、`membership_version`；
- `device_sync_batches`：服务端发放过的批次 `(from_seq, to_seq)`，ACK 只能确认已发放的连续批次。

### 6.12 关系图

```text
users 1──n login_sessions n──1 devices
  │
  ├──n conversation_members n──1 conversations
  │                                  │
  │                                  └──1 messages 1──1 outbox_events
  │
  ├──n friend_requests / friendships
  │
  └──n device_sync_generations ──n device_sync_batches
```

---

## 7. 全局约定

### 7.1 大整数用字符串传

消息 `id`、`seq`、会话 `id` 在 JSON 里都是字符串：

```json
{"id":"123","seq":"45"}
```

原因：JavaScript 的 `Number` 只能精确表示 2^53，BIGINT 会丢精度。前端用 `BigInt` 比较和排序。

### 7.2 时间统一 UTC

数据库 `TIMESTAMP(6)`，JDBC 连接串 `connectionTimeZone=UTC&forceConnectionTimeZoneToSession=true`。接口返回 ISO-8601（如 `2026-12-07T14:30:00.123456Z`），界面转本地时间。

### 7.3 错误统一 JSON

```json
{"code":"RATE_LIMITED","message":"发送过于频繁...","traceId":"..."}
```

`AuthException` 和 `ChatException` 都带 `HttpStatus + code`，由 `ApiExceptionHandler` 统一转换。`traceId` 用于把响应和日志对应起来。

### 7.4 分页

- 历史：`beforeSeq` 向前翻，每页最多 100，默认 50；
- 补齐：`afterSeq` 向后翻，`throughSeq` 固定本轮上界，每页最多 100。

### 7.5 序号是唯一的排序依据

不按 `created_at` 排序，因为同一毫秒可能有多条；`seq` 由会话行锁串行分配，连续且唯一。

### 7.6 状态码

| 场景 | 状态码 |
| --- | --- |
| 正常 | 200 |
| 参数错 | 400 |
| 未登录/会话失效 | 401 |
| 无权限/成员不足 | 403 / 404 |
| 冲突（幂等键、成员变化） | 409 |
| 限流 | 429 |
| 服务不可用（Redis/数据库） | 503 |

---

## 8. 认证与会话（auth 包）

### 8.1 一次登录的完整时序

```text
浏览器
  │ POST /api/auth/login {username,password,clientDeviceKey,deviceName}
  ▼
AuthRequestFilter
  │ 1. /api/* 设置 Cache-Control: no-store
  │ 2. POST 必须有 X-Requested-With: fetch
  │ 3. 有 Origin 时必须在允许列表
  ▼
AuthController.login
  ▼
AuthService.login
  │ 1. 密码 UTF-8 ≤72 字节
  │ 2. 查用户；不存在用 dummyHash 做一次 BCrypt
  │ 3. BCrypt 校验
  │ 4. 生成 32 字节随机 token（43 字符 Base64URL）
  │ 5. upsert 设备，拿到 device_id
  │ 6. 撤销该设备已有会话
  │ 7. 有旧 Cookie 则删除旧会话
  │ 8. 插入 login_sessions(token_hash,user_id,expires_at,device_id,browser_state_id)
  │ 9. 返回 UserView + token
  ▼
AuthController
  │ Set-Cookie: CHAT_SESSION=<token>; HttpOnly; SameSite=Strict; Path=/api; Max-Age=43200
  ▼
浏览器保存 Cookie，之后 /api/* 自动携带
```

### 8.2 `AuthController`

文件：`auth/AuthController.java`

| 接口 | 作用 |
| --- | --- |
| `POST /api/auth/login` | 登录，写 Cookie |
| `GET /api/auth/me` | 恢复登录态 |
| `POST /api/auth/logout` | 退出，删会话，Cookie 置空 |

Cookie 属性：

```java
ResponseCookie.from("CHAT_SESSION", value)
    .httpOnly(true)     // JS 读不到
    .sameSite("Strict") // 跨站不带
    .path("/api")       // 只发给 API
    .maxAge(43200)      // 12 小时
```

本地 HTTP 没有加 `Secure`；公网部署必须加。

### 8.3 `AuthService`

文件：`auth/AuthService.java`

**`login` 的关键设计**：

| 步骤 | 为什么 |
| --- | --- |
| 密码字节数 ≤72 | BCrypt 只处理前 72 字节，超长会被静默截断 |
| 用户不存在也跑一次 BCrypt | 让“账号不存在”和“密码错”耗时接近，防账号枚举 |
| 随机 32 字节 token | 不可预测，43 字符 Base64URL |
| 只存 SHA-256 | 数据库泄露也不能直接拿来冒充 |
| 撤销同设备旧会话 | 同一浏览器重新登录，旧会话立即失效 |
| 删除旧 Cookie 对应会话 | 换账号/重新登录时清扫 |
| `browser_state_id` | 每次登录生成 UUID，旧标签页请求会被识别 |

**`currentUser`**：

```text
token 为空 / 不是 43 字符 → 401
SHA-256(token) → 查 login_sessions join users join devices
  会话未过期、未撤销、设备未撤销、用户存在 → 返回 UserView
否则 → 401
```

同时最多每 60 秒更新一次 `devices.last_seen_at`，避免每个请求都写库。

**`logout`**：删除当前会话；如果属于某设备，撤销该设备全部会话。

**`revokeDevice`**：先 `lockOwned` 确认设备属于当前用户，再 `devices.revoke` + `revokeSessions`。

### 8.4 `SessionMapper` 的 SQL

文件：`auth/SessionMapper.java`

| 方法 | SQL 要点 |
| --- | --- |
| `insert` | 插入 token_hash、user_id、expires_at、device_id，`browser_state_id=UUID()` |
| `findUser` | join `devices`，要求 `s.revoked_at IS NULL AND d.revoked_at IS NULL AND s.expires_at > NOW` |
| `canDeliver` | 登录有效 + 设备有效 + 会话成员 `ACTIVE` + `seq >= joined_seq` |
| `canDeliverMessage` | 同上，但按 `messageId` 找会话和序号 |
| `activeHashes` | 某设备所有未撤销会话，`FOR UPDATE`，用于撤销前收集 |
| `revokeDevice` | 某设备所有未撤销会话置 `revoked_at` |
| `lockActiveUser` | 按 token_hash 锁未撤销且未过期的会话，发送前用 |
| `deleteExpired` | 定时清理过期会话 |

注意：`findUser` 的 join 条件里带 `d.revoked_at IS NULL`。所以设备撤销后，即使会话还没删，也查不到用户。

### 8.5 `DeviceMapper`

文件：`auth/DeviceMapper.java`

| 方法 | 作用 |
| --- | --- |
| `upsert` | `ON DUPLICATE KEY UPDATE`：同设备复用记录，更新名称、清空撤销、刷新最后活跃 |
| `findId` | 按 `(user_id, client_device_key)` 找设备 |
| `lockOwned` | 撤销前确认设备归属，`FOR UPDATE` |
| `list` | 设备列表，用 `CASE` 算出 `ACTIVE/REVOKED/EXPIRED` |
| `revoke` | `revoked_at=COALESCE(revoked_at,NOW)` |
| `touch` | 只在最后活跃超过 60 秒时更新，减少写放大 |

### 8.6 `AuthRequestFilter`

文件：`auth/AuthRequestFilter.java`

它是所有 `/api/*` 请求的 Servlet 过滤器，在 Controller 之前执行：

```java
if (uri.startsWith("/api/")) {
    response.setHeader("Cache-Control", "no-store");

    // 1. 旧标签页隔离
    String pageLogin = request.getHeader("X-Chat-Login");
    if (pageLogin != null && !uri.equals("/api/auth/login")) {
        token = 从 Cookie 找 CHAT_SESSION
        hash = SHA-256(token)
        if (sessions.findUser(hash) == null
            || !pageLogin.equals(sessions.browserStateId(hash))) {
            return 401 SESSION_CHANGED
        }
    }

    // 2. 跨站请求防护
    if ("POST".equals(method)) {
        if (!"fetch".equals(request.getHeader("X-Requested-With"))
            || (origin != null && !allowedOrigins.contains(origin))) {
            return 403 FORBIDDEN_ORIGIN
        }
    }
}
chain.doFilter(...)
```

两个检查解决两个不同问题：

- `X-Chat-Login`：前端每个请求带当前 `loginId`；服务端比对 `browser_state_id`。换账号后旧标签页的请求会被 401，避免读到新账号数据。
- `X-Requested-With` + `Origin`：普通 HTML 表单不能设置自定义请求头，跨站伪造表单会被 403；跨站 `fetch` 没有 CORS 放行也过不了。

### 8.7 `PasswordConfig` 与 `HttpOriginProperties`

- `PasswordConfig`：`BCryptPasswordEncoder(12)`，12 轮，成本约 2^12 次迭代。
- `HttpOriginProperties`：HTTP 来源白名单，校验必须是精确的 `scheme://host:port`，不能带路径、查询、用户信息。
- `NettyGatewayProperties` 里还有 WS 的 Origin 白名单；两套分开，因为 HTTP 和 WS 端口不同。

### 8.8 统一异常处理

文件：`auth/ApiExceptionHandler.java`

| 异常 | 响应 |
| --- | --- |
| `AuthException` | 用它自带的状态码和 code |
| `ChatException` | 同上 |
| `MethodArgumentNotValidException` / `HttpMessageNotReadableException` | 400 `INVALID_INPUT` |
| `DataAccessException` / `CannotCreateTransactionException` | 503 `DATABASE_UNAVAILABLE`，日志带 `traceId`、SQLState |

响应体：

```json
{"code":"...","message":"...","traceId":"..."}
```

### 8.9 演示数据初始化

- `DemoAccountInitializer`：`app.demo.enabled=true` 时，插入缺失的 alice/bob/carol/dave，不覆盖已有密码。
- `DemoConversationInitializer`：确保 alice 和 bob 是好友，并有一个单聊会话。先按 ID 顺序锁两个用户，避免与好友申请交叉死锁。
- 两个初始化器都实现 `ApplicationRunner`，`@Order(1)` / `@Order(2)`，在 Web 服务就绪前执行。

### 8.10 认证失败矩阵

| 情况 | 结果 |
| --- | --- |
| 账号不存在 / 密码错 | 401 `INVALID_CREDENTIALS` |
| 密码超过 72 字节 | 400 `INVALID_INPUT` |
| 无 Cookie 访问受保护接口 | 401 `NOT_LOGGED_IN` |
| Cookie 对应会话过期/撤销 | 401 |
| 设备被撤销 | 401（`findUser` 的 join 过滤） |
| `X-Chat-Login` 与会话不匹配 | 401 `SESSION_CHANGED` |
| POST 缺 `X-Requested-With` | 403 `FORBIDDEN_ORIGIN` |
| POST 的 Origin 不在白名单 | 403 `FORBIDDEN_ORIGIN` |

### 8.11 为什么这样设计

- **Cookie 而不是 localStorage**：`HttpOnly` 防 XSS 偷 token，浏览器自动携带，服务端可统一过期。
- **token 存哈希**：数据库不是可信边界，泄露也不能直接复用。
- **设备维度撤销**：用户能踢掉丢失的设备，而不只是退出当前标签页。
- **browser_state_id**：解决“同一浏览器多标签页、切换账号”导致的串号。
- **POST 双检查**：Cookie 自动携带带来 CSRF 风险，`SameSite=Strict` + 自定义头 + Origin 三层防护。

---

## 9. WebSocket 传输（transport 包）

### 9.1 为什么自建 Netty

Spring 自带 Tomcat WebSocket，但项目需要：

- 每网关最多 512 个 TCP 连接，超过直接拒绝；
- 每连接独立的有界入站队列，满了关闭该连接，不影响别人；
- 阻塞 SQL 不在 IO 线程上跑；
- 慢连接写超时、写队列上限，防止一个客户端拖垮网关；
- 握手超时、认证超时；
- 精确统计连接数和拒绝数。

这些用容器默认行为很难精细控制，所以自己写传输层，但**复用 Spring 的 STOMP 消息处理**。

### 9.2 启动与生命周期

`NettyWebSocketServer implements SmartLifecycle`：

- `getPhase()=100`：比 Spring 的 broker 晚启动，比它早停止；
- `start()`：创建 1 个 acceptor 线程、2 个 IO 线程，绑定 `app.netty.host:port`；
- `stop()`：关闭监听、关闭所有连接、等待连接工作线程最多 5 秒、优雅关闭 EventLoop。

### 9.3 Pipeline 逐层

```text
SocketChannel
 ├─ WriteTimeoutHandler(10s)            写超时
 ├─ IdleStateHandler(握手 10s)          握手阶段空闲
 ├─ HttpServerCodec                     HTTP 编解码
 ├─ HttpObjectAggregator(8KB)           聚合 Upgrade 请求
 ├─ UpgradeGuard                        只允许 GET /ws + Origin 校验
 ├─ WebSocketWriteGuard                 写侧帧数/字节上限
 ├─ WebSocketServerProtocolHandler      /ws + STOMP 子协议
 ├─ WebSocketFrameAggregator            聚合分片帧
 └─ StompBridge                         把帧交给 Spring
```

关键点：

- `WebSocketServerProtocolHandler` 只接受 `/ws`，子协议 `v12.stomp,v11.stomp,v10.stomp`；
- `maxFramePayloadLength = app.netty.max-message-bytes`（默认 64 KiB）；
- `WebSocketFrameAggregator` 防止分片绕过单帧上限；
- `UpgradeGuard`：非 GET、非 `/ws`、Origin 不在白名单都直接拒绝；原生客户端可以不带 Origin，但仍需要一次性票据。

### 9.4 连接准入

每个新 TCP 连接先 `admission.tryAcquire()`：

- 成功：加入 `ChannelGroup`，连接关闭时 `release()`；
- 失败：`rejected++`，直接 `channel.close()`。

上限 `app.netty.max-connections`（默认 512）。注意它统计的是 **TCP 连接**，包括还没完成 STOMP 认证的连接。

### 9.5 读路径：`NettyStompConnection`

每个连接一个虚拟线程，一个独立的有界队列：

```java
ArrayBlockingQueue<InboundFrame> inbox = new ArrayBlockingQueue<>(inboundQueueFrames);
int maxBytes = queueBytes;
```

`receive`：

- 如果连接已停止/关闭，丢弃；
- 如果加入这一帧后超过字节上限，或队列满：记录 `CHAT_INBOX_LIMIT`，用 `POLICY_VIOLATION` 关闭连接；
- 否则入队，记录收到时间。

`run`：

```text
循环 take()
  → 扣减字节计数
  → frameStarted(receivedNanos)
  → handler.handleMessage(session, frame)
  → frameFinished()
```

这样做的原因：

- **顺序**：同一连接严格按到达顺序处理，STOMP 的 SUBSCRIBE/READY 不会乱；
- **隔离**：慢 SQL 只阻塞这个连接的虚拟线程，不阻塞 Netty IO 线程；
- **有界**：队列满就断开，不无限堆积内存。

### 9.6 写路径：`NettyWebSocketSession` + `WebSocketWriteGuard`

`NettyWebSocketSession` 实现 Spring 的 `WebSocketSession`，把 Spring 的同步 `sendMessage` 适配到 Netty 异步写：

- `pendingFrames` / `pendingBytes` 统计未完成写；
- 超过 256 帧、超过 `queueBytes`、或 `channel.isWritable()==false` → 记录 `CHAT_OUTBOUND_LIMIT`，关闭连接；
- 只支持 Text/Ping/Pong，其他类型拒绝；
- 写失败 → `SERVER_ERROR`；
- 关闭时先写 Close 帧，1 秒后强制 `channel.close()`，防止 Close 帧卡在待写队列后面。

`WebSocketWriteGuard` 是更底层的出站 handler：

- 只统计 `WebSocketFrame`；
- 每帧额外算 14 字节协议头；
- 超过 256 帧、超过字节上限、或不可写 → 释放消息、失败 promise、关闭连接；
- 它也覆盖协议自动生成的 Pong/Close。

两层保护的原因：Spring 可能在 `sendMessage` 之前就生成帧，`WebSocketWriteGuard` 兜住协议层自己产生的写。

### 9.7 Spring STOMP 装配：`ChatWebSocketConfig`

文件：`chat/ChatWebSocketConfig.java`

```java
@EnableWebSocketMessageBroker
public class ChatWebSocketConfig implements WebSocketMessageBrokerConfigurer {
    configureMessageBroker:
        setApplicationDestinationPrefixes("/app")
        setUserDestinationPrefix("/user")
        enableSimpleBroker("/queue")
        heartbeat 10s
        setPreservePublishOrder(false)
    registerStompEndpoints:
        // 故意留空，/ws 归 Netty
}
```

`nettyWebSocketServer` Bean：

1. 从容器拿到 `subProtocolWebSocketHandler`；
2. 手动 `addProtocolHandler(new StompSubProtocolHandler())`；
3. 设置消息大小上限；
4. 交给 `NettyWebSocketServer`。

为什么 `setPreservePublishOrder(false)`：Spring 的“每会话有序队列”是无界的；前端已经按 `seq` 恢复顺序，不需要它，关掉可以减少内存风险。

入站：

- `ConnectionInboundExecutor extends SyncTaskExecutor`：Spring 以为自己在用线程池，实际当前线程直接执行，因为 Netty 已经给了每连接虚拟线程；
- `ChatSocketAuthorization` 作为 `ChannelInterceptor`；
- 额外的 `ExecutorChannelInterceptor.beforeHandle` 在实际处理前再查一次登录态，防止排队期间会话过期。

出站：

- `BoundedChatExecutor`：4 线程、200 队列，满了 `callerRuns`，把压力传回发布者；
- 出站拦截器 `preSend` 和 `beforeHandle` 都调用 `authorization.outbound`，在入队前和真正发送前各校验一次。

### 9.8 `ChatSocketAuthorization`

文件：`chat/ChatSocketAuthorization.java`

它同时是入站拦截器和连接索引。

**CONNECT**：

1. 读 `x-chat-ticket`；
2. `tickets.consume(ticket)`：锁行、删除，保证一次性；
3. 查用户名，构造 `SocketUser(username,userId,sessionHash)`；
4. `requireActive`：登录会话仍有效；
5. 写入 `connections`（sessionId → user）和 `connectionsByUser`（userId → sessionIds）；
6. `registry.connected(...)`：登记到 Redis 目录，附一个 `valid` 回调。

**DISCONNECT**：移除连接、通知 registry。

**其他命令（SEND/SUBSCRIBE）**：

- 必须有 Principal；
- `requireActive` 再查登录态；
- destination 白名单：
  - SEND 只允许 `/app/chat/send`、`/app/chat/ready`；
  - SUBSCRIBE 只允许 `/user/queue/messages`、`receipts`、`ready`、`errors`；
- 对 `/app/chat/send` 记录收到时间，供延迟统计。

**`outbound`**：

- 只处理 `MESSAGE` 类型；
- 连接必须还在索引里；
- `/queue/messages`：解析 payload 的 `conversationId`、`seq`，查 `sessions.canDeliver`；
- `/queue/receipts`：解析 `messageId`，查 `sessions.canDeliverMessage`；
- 其他目的地：`requireActive`；
- 任何异常返回 `null`，消息被丢弃。

**`authorizedOnlineUsers`**：推送前按会话成员逐个查本地连接索引，并用 SQL `canDeliver` 再确认，返回用户名集合。

**`revoked`**：监听 `SessionsRevoked` 事件，事务提交后关闭对应哈希的 WebSocket。

### 9.9 票据服务

文件：`chat/WebSocketTicketService.java`

| 项 | 值 |
| --- | --- |
| 生成 | 32 字节 `SecureRandom` → Base64URL 43 字符 |
| 有效期 | 60 秒 |
| 存储 | 只存 `SHA-256(token)`，绑定 user_id 和 session_hash |
| 消费 | `SELECT ... FOR UPDATE` 后 `DELETE`，删除成功才算消费 |
| 清理 | 每 60 秒删过期票据 |

为什么一次性 + 短有效期：WebSocket 握手可能被代理、日志、抓包看到；票据即使泄露，也很快失效且只能用一次。

### 9.10 断线与重连

- 浏览器：STOMP.js `reconnectDelay=2000`，自动重连；
- 每次重连 `beforeConnect` 重新申请票据；
- 重连成功后重新订阅四个队列，发 `/app/chat/ready`；
- 前端合并最近历史，按 messageId 去重，按 seq 排序；
- 缺口由 `sync` 补齐，不依赖重连时“刚好收到所有帧”。

### 9.11 transport 限额表

| 配置 | 默认 | 到顶行为 |
| --- | --- | --- |
| `app.netty.max-connections` | 512 | 拒绝新 TCP 连接 |
| `app.netty.inbound-queue-frames` | 256 | 关闭该连接 |
| `app.netty.queue-bytes` | 262144 | 关闭该连接 |
| `app.netty.max-message-bytes` | 65536 | 拒绝超长帧 |
| `app.netty.handshake-timeout-ms` | 10000 | 握手/认证超时关闭 |
| `app.netty.write-timeout-ms` | 10000 | 写超时关闭 |
| `app.netty.socket-send-buffer-bytes` | 65536 | 内核发送缓冲 |
| 单连接未完成写 | 256 帧 / 256 KiB | 关闭慢连接 |

### 9.12 为什么不用 Tomcat WebSocket

不是“Tomcat 做不到”，而是这个项目需要**可验证的边界**：连接数、每连接队列、写超时、慢连接隔离都要能被测试和指标观察。自建 Netty 后，`NettyAdmissionTest`、`NettySlowReaderTest`、`NettyTransportLimitsTest` 可以精确验证这些行为。

---

## 10. 消息发送（chat 包）

### 10.1 HTTP 入口

`ChatController`：

| 接口 | 作用 |
| --- | --- |
| `GET /api/conversations` | 当前用户的会话列表 |
| `GET /api/conversations/{id}/messages` | 历史分页，`beforeSeq`、`limit` |
| `GET /api/conversations/{id}/sync` | 按序号补齐，`afterSeq`、`throughSeq`、`membershipVersion` |

每个接口都先从 Cookie 拿 token，`auth.currentUser` 校验，再取 `userId`。

### 10.2 WebSocket 入口

`ChatSocketController`：

```java
@MessageMapping("/chat/send")
public void send(@Payload SendMessageRequest request, Principal sender,
                 @Header("simpSessionId") String sessionId)
```

- 从 Principal 拿用户名 → `UserDirectory.idForUsername`；
- 解析 `conversationId`；
- 调 `ChatService.sendAuthenticated`；
- 成功后只向**发起请求的 session** 回 `SAVED`；
- `ChatException` → `/queue/errors`；
- `DataAccessException` / `TransactionException` → `DATABASE_UNAVAILABLE`。

`reply` 用 `SimpMessageHeaderAccessor` 设置 `sessionId`，再 `convertAndSendToUser`，所以回执不会广播给同账号其他设备。

### 10.3 `ChatService.sendAuthenticated`

```java
@Transactional(isolation = READ_COMMITTED)
public StoredMessage sendAuthenticated(SocketUser sender, long conversationId, request) {
    Long userId = sessions.lockActiveUser(sender.sessionHash()); // 锁登录会话
    if (userId == null || userId != sender.userId() || sessions.findUser(...) == null)
        throw 401 SESSION_EXPIRED;
    return send(userId, conversationId, request);
}
```

为什么先锁登录会话：

- 设备撤销时也会碰会话/设备行；
- 先锁会话，再锁会话行，顺序固定，避免“发送”和“撤销”交叉；
- 撤销提交后，排队的旧连接发送会看到 `lockActiveUser` 失败。

### 10.4 `ChatService.send` 的 11 个步骤

```java
@Transactional(isolation = READ_COMMITTED)
public StoredMessage send(long senderId, long conversationId, request) {
    // 1. 校验 clientMessageId 是 UUID，content 非空且 <=2000
    // 2. payloadHash = SHA-256(conversationId + "\n" + content)
    // 3. lockLastSeq(conversationId) FOR UPDATE
    // 4. requireMember(senderId, conversationId)
    // 5. findByClientId(senderId, clientMessageId)
    // 6. 已存在：会话/内容一致 → 返回原消息；否则 409
    // 7. limiter.acquire(senderId)  ← Redis Lua
    // 8. seq = lastSeq + 1; updateLastSeq
    // 9. insertMessage；DuplicateKeyException → 409
    // 10. findMessage(lastInsertId); outbox.insert(messageId)
    // 11. 返回 StoredMessage(view, memberIds)
}
```

逐条解释：

| 步骤 | 为什么 |
| --- | --- |
| 1 | 业务键格式固定，内容长度有上限，防止脏数据 |
| 2 | 用哈希比较“同编号但内容不同”，不存第二份正文 |
| 3 | 同一会话的序号必须串行，不能用 `MAX(seq)+1` |
| 4 | 非成员不能发；不存在的会话也返回 404，避免泄露归属 |
| 5 | 幂等查询是非锁定读（READ_COMMITTED），避免锁用户行 |
| 6 | 已保存的原编号重试直接返回，不重复扣额度 |
| 7 | 令牌桶在事务内扣，MySQL 回滚不返还，避免补偿竞争 |
| 8 | `last_seq` 是会话级计数器，行锁保证连续 |
| 9 | 唯一约束 `(conversation_id,seq)` 兜底；跨会话相同业务键由 `(sender,client)` 唯一索引裁决 |
| 10 | 消息和 Outbox 在同一事务提交，要么都成功要么都失败 |

### 10.5 为什么用 `READ_COMMITTED`，以及死锁修复

早期实现里 `findByClientId` 的 SQL 带 `JOIN users ... FOR UPDATE`，未命中时还可能产生间隙锁。同一用户跨多个会话发送时，会出现“用户行”和“消息唯一索引”之间的锁环。

现在的做法：

- 发送事务用 `READ_COMMITTED`；
- 幂等查询是非锁定读；
- 同会话由 `conversations.last_seq` 行锁串行化；
- 不同会话的相同业务键由 `(sender_id, client_message_id)` 唯一索引裁决；
- 命中跨会话冲突时回滚本次序号更新，返回 `CLIENT_MESSAGE_ID_CONFLICT`。

对应测试：`ChatIntegrationTest` 里的并发发送和同业务键竞争。

### 10.6 限流：`UserSendLimiter` + Lua

文件：`chat/UserSendLimiter.java`、`resources/routes/token-bucket.lua`

Lua 逻辑：

```lua
clock = redis.call('TIME')                  -- 统一时钟
tokens = 上次 tokens + (now - at) * rate/1000
tokens = min(capacity, tokens)
if tokens >= 1 then
    tokens = tokens - 1; allowed = 1
else
    wait = ceil((1 - tokens) * 1000 / rate)
end
HSET key tokens, at
PEXPIRE key ceil(capacity*1000/rate)+1000
return {allowed, wait}
```

为什么用 Lua：读、补、扣、写过期必须原子完成，否则两个网关会同时读到同一个余额，超发。

Key：`chujian:chat:send:v1:{userId}`，用 `{}` 做 hash tag，集群模式下同一用户的 key 落同一槽。

失败策略：

- Redis 不可用 → `503 RATE_LIMIT_UNAVAILABLE`，**失败关闭**；
- 不用本地桶兜底，否则两个网关各发一份额度；
- 已保存的原编号重试在扣 token 之前返回，不重复消耗。

额度：容量 200、每秒补充 120（`app.rate-limit.*`，Compose 可用环境变量覆盖）。

### 10.7 历史分页 `history`

```text
1. lockLastSeq(conversationId) → snapshot
2. requireMember
3. limit = clamp(requestedLimit, 1, 100)
4. cursor = beforeSeq ?? Long.MAX_VALUE
5. findMessages(conversationId, cursor, limit+1, userId)
6. rows.size() > limit → hasMore
7. 返回 messages、hasMore、nextBeforeSeq、snapshotSeq、membershipVersion、joinedSeq
```

`findMessages` 的 SQL 条件：

- `m.seq < beforeSeq`；
- `c.status='ACTIVE'`；
- `cm.status='ACTIVE'`；
- `m.seq >= cm.joined_seq`；
- 按 `seq DESC` 取 `limit` 条。

排序以 `seq` 为准，不按时间。

### 10.8 补齐 `sync`

```text
1. lockLastSeq → last
2. requireMember
3. membershipVersion 必须匹配，否则 409 MEMBERSHIP_CHANGED
4. 校验 afterSeq、throughSeq、limit
5. upper = throughSeq ?? last
6. start = max(afterSeq, max(0, joinedSeq - 1))
7. findAfter(conversationId, userId, start, upper, limit+1)
8. 返回 messages、hasMore、nextAfterSeq、throughSeq
```

为什么要 `throughSeq` 固定上界：如果一边补一边有新消息写入，`last` 一直变大，补齐永远结束不了。固定上界后，这一轮只补到 `upper`，新消息下一轮再补。

为什么要 `membershipVersion`：成员被移除/重新加入后，旧游标不再可信，直接让前端重新加载。

### 10.9 `ChatMapper` 的 SQL

文件：`chat/ChatMapper.java`

| 方法 | 要点 |
| --- | --- |
| `findConversations` | join 当前用户成员行；单聊取对方昵称；只返回 `ACTIVE` 会话和成员 |
| `isMember` | 会话和成员都 `ACTIVE` |
| `membership` | 取 `membership_version`、`joined_seq` |
| `findAfter` | `seq > afterSeq AND seq <= throughSeq AND seq >= joined_seq`，`ORDER BY seq ASC` |
| `findMemberIds` | 当前 `ACTIVE` 成员 |
| `findMessages` | `seq < beforeSeq`，`ORDER BY seq DESC` |
| `canRead` | 按 `seq` 判断可读 |
| `canReadMessage` | 按 `messageId` 判断可读 |
| `findByClientId` | 按 `(sender_id, client_message_id)` 查，非锁定读 |
| `lockLastSeq` | `SELECT last_seq ... FOR UPDATE` |
| `updateLastSeq` | 更新计数器 |
| `insertMessage` | 插入消息 |
| `lastInsertedId` | `SELECT LAST_INSERT_ID()` |
| `findMessage` | 按主键查完整消息 |
| `findDirectId` / `insertDirect` | 单聊按 `direct_pair_key` 查/建 |
| `insertMember` | `INSERT IGNORE` |
| `lastInsertedConversationId` | 新建会话 ID |

### 10.10 DTO 与错误

`ChatDtos`：

- `ConversationView`：id、对方信息、lastSeq、type、title、ownerId、membershipVersion、joinedSeq；
- `MessageView`：id、conversationId、seq、sender、clientMessageId、content、createdAt；
- `MessagePage`、`SyncPage`；
- `SendMessageRequest`：`@Pattern` UUID、`@NotBlank @Size(max=2000)`；
- `SendReceipt`：clientMessageId、messageId、seq、status；
- `ChatError`：code、message、clientMessageId、retryAfterMs。

常见错误码：

| code | 含义 |
| --- | --- |
| `INVALID_MESSAGE` | 内容为空或超长 |
| `CONVERSATION_NOT_FOUND` | 会话不存在或无权访问 |
| `CLIENT_MESSAGE_ID_CONFLICT` | 同编号不同内容/会话 |
| `MEMBERSHIP_CHANGED` | 成员身份变化，需重新加载 |
| `RATE_LIMITED` | 限流，带 `retryAfterMs` |
| `RATE_LIMIT_UNAVAILABLE` | Redis 故障，失败关闭 |
| `SESSION_EXPIRED` | 登录失效 |
| `DATABASE_UNAVAILABLE` | 数据库故障 |

### 10.11 延迟记录 `DeliveryLatencyRecorder`

文件：`chat/DeliveryLatencyRecorder.java`

开关：`app.delivery-metrics.enabled`，默认关闭，Compose 打开。

它记录一次发送的各个时刻：

| 方法 | 调用点 | 含义 |
| --- | --- | --- |
| `received` | 入站拦截器 | 收到 SEND 帧 |
| `saved` | `ChatService.send` | 事务内，注册 `afterCommit` 记 committed |
| `dispatched` | `OutboxWorker.dispatch` | 发布前 |
| `consumed` | `RocketMqTransport.consume` | 消费到 |
| `pushed` | `LocalMessageDelivery.publish` | 本机推送 |
| `ackAfterCommit` | `DeviceSyncService.ack` | 设备 ACK 提交后 |

结构：

- `pending`：按 `(sender, clientId)` 保存进行中的请求；
- `sequences`：按会话和序号索引；
- `messageIds`：按消息 ID 索引；
- 保留 2 分钟，容量 10000，超限淘汰；
- 只输出耗时，不输出正文和凭据。

`Stats`：`received`、`sampled`、`expired`、`evicted`、`pending`。

限制：它只统计**同一 JVM** 内完整的 `received → ack`；跨网关时可能没有完整样本，所以指标字段叫 `localProcessAckSamples`，不能当全局 P99。

### 10.12 出站执行器与入站执行器

- `BoundedChatExecutor`：4 线程、200 队列；队列满时 `callerRuns`，把任务交给调用线程，形成背压；`callerRuns` 计数进指标。
- `ConnectionInboundExecutor`：`SyncTaskExecutor`，当前线程执行；只统计 active/completed，不创建新线程。
- `ChannelDiagnostics`：每 5 秒打印入站/出站/Outbox 队列状态，仅在 `app.delivery-metrics.enabled=true` 时。

### 10.13 发送链路的失败路径

| 失败点 | 结果 |
| --- | --- |
| 未登录 / 票无效 | 401，不落库 |
| 非成员 | 404，不落库 |
| 内容非法 | 400，不落库 |
| 限流 | 429，不落库 |
| Redis 故障 | 503，不落库 |
| 同编号不同内容 | 409，不落库 |
| 数据库故障 | 503，事务回滚 |
| MQ 发布失败 | 消息已保存，Outbox 重试 |
| 网关崩溃 | 消息已保存，Outbox 重试 |

关键区别：**发送回执 `SAVED` 只代表 MySQL 已提交**，不代表 MQ 发布、实时到达、设备 ACK。

---

## 11. Outbox（outbox 包）

### 11.1 为什么需要 Outbox

如果“保存消息”和“发送 MQ”是两个独立操作，会出现两种不一致：

1. 消息已提交，发 MQ 前进程崩溃 → 消息永远不投递；
2. MQ 已发送，数据库事务回滚 → 对方收到一条数据库里不存在的消息。

Outbox 模式把“业务数据”和“待发送事件”放在**同一个本地事务**：

```text
BEGIN
  INSERT messages
  INSERT outbox_events(message_id)
COMMIT
```

事务成功 = 消息一定存在，且一定有一条待发布事件。之后由后台工作者把事件发到 MQ。

### 11.2 状态机

```text
           claim (SKIP LOCKED)
PENDING ──────────────────────► PROCESSING
   ▲                                │
   │ fail (退避，attempts<max)       │ complete (SEND_OK + 租约有效)
   └────────────────────────────────┤
                                    ▼
                                PUBLISHED
   │ fail (attempts>=max)
   ▼
FAILED ──人工 replay──► PENDING
```

`COMPLETED` 是历史状态：V8 之前直接推送的旧事件被标成 `LEGACY_SOCKET`，不再经过 MQ。

### 11.3 `OutboxConfig`：三个独立调度器

文件：`outbox/OutboxConfig.java`

| Bean | 线程 | 用途 |
| --- | --- | --- |
| `outboxScheduler` | 1 | `OutboxWorker.poll`，每 25ms |
| `mqScheduler` | 1 | `RocketMqTransport.connect`，每 3 秒重试 |
| `taskScheduler` | 1 | 维护任务、`ChannelDiagnostics` |

分开的原因：MQ 连接重试可能阻塞，不能拖慢 Outbox 轮询；维护任务也不该和发布抢线程。`setWaitForTasksToCompleteOnShutdown(false)` 避免停机时卡住。

### 11.4 `OutboxMapper` 的 SQL

文件：`outbox/OutboxMapper.java`

**领取过期租约**：

```sql
SELECT * FROM outbox_events FORCE INDEX (idx_outbox_lease)
WHERE status='PROCESSING' AND lease_until<=CURRENT_TIMESTAMP(6)
  AND delivery_mode='ROCKETMQ'
ORDER BY lease_until,id LIMIT 1
FOR UPDATE SKIP LOCKED
```

**领取到期 PENDING**：

```sql
SELECT * FROM outbox_events FORCE INDEX (idx_outbox_available)
WHERE status='PENDING' AND available_at<=CURRENT_TIMESTAMP(6)
  AND delivery_mode='ROCKETMQ'
ORDER BY available_at,id LIMIT 1
FOR UPDATE SKIP LOCKED
```

`lockNext()` 先试过期租约，再试 PENDING。

为什么分开两条 SQL、各用各的索引：

- 早期把 `PENDING` 和过期 `PROCESSING` 用 `OR` 合在一起，`EXPLAIN` 显示走主键扫描，随着 `PUBLISHED` 增多会重复检查历史；
- 拆开后分别走 `idx_outbox_lease` 和 `idx_outbox_available`，按对应时间排序；
- `SKIP LOCKED` 让两个网关不会抢同一行，也不会互相等待。

**领取更新**：

```sql
UPDATE outbox_events
SET status='PROCESSING', attempts=attempts+1,
    lease_token=#{token},
    lease_until=TIMESTAMPADD(MICROSECOND,#{micros},CURRENT_TIMESTAMP(6))
WHERE id=#{id}
```

**完成（带围栏）**：

```sql
UPDATE outbox_events
SET status='PUBLISHED', published_at=NOW,
    last_mq_message_id=#{mqId}, lease_until=NULL, lease_token=NULL
WHERE id=#{id} AND status='PROCESSING'
  AND lease_token=#{token} AND lease_until>NOW
```

如果租约已过期，更新影响 0 行，旧工作者的结果被拒绝。

**失败（带围栏）**：

```sql
UPDATE outbox_events
SET status=#{status}, last_error=#{error},
    available_at=TIMESTAMPADD(MICROSECOND,#{delayMicros},NOW),
    lease_until=NULL, lease_token=NULL
WHERE id=#{id} AND status='PROCESSING'
  AND lease_token=#{token} AND lease_until>NOW
```

**`owns`**：检查 `PROCESSING + token + 未过期`。

### 11.5 `OutboxQueue`

文件：`outbox/OutboxQueue.java`

`claim()`：

```java
@Transactional(READ_COMMITTED)
public Event claim() {
    Event event = events.lockNext();
    if (event == null) return null;
    if (event.attempts() >= maxAttempts) {
        events.exhausted(event.id());   // 标 FAILED
        return null;
    }
    events.claim(event.id(), UUID.randomUUID().toString(), leaseMs * 1000);
    return events.find(event.id());
}
```

- 短事务：只做“选一行 + 更新租约”，网络发布在事务外；
- `exhausted` 处理“上次进程崩溃、租约过期、次数已用完”的事件；
- 租约默认 15 秒，足够一次 MQ 同步发送（超时 2.5 秒）。

`completeAudited(event, mqId, attempt)`：

```java
@Transactional(READ_COMMITTED)
audit.publicationResult(attempt, "SEND_OK", mqId, null);
return complete(event, mqId);
```

MQ 已返回 `SEND_OK`，把“审计结果”和“Outbox 完成状态”放在一次提交里，少一次独立事务。

`fail(event, cause)`：

- 不把正文、凭据、驱动异常原文写进 `last_error`；
- 只写异常类名 + 固定提示；
- 退避：`min(maxMs, baseMs * 2^(attempts-1))`，默认 1s、2s、4s、8s、16s，封顶 30s；
- 达到 `maxAttempts`（默认 5）→ `FAILED`，否则回 `PENDING`。

### 11.6 `OutboxWorker`

文件：`outbox/OutboxWorker.java`

**轮询**：

```java
@Scheduled(fixedDelayString="${app.outbox.poll-ms:25}", scheduler="outboxScheduler")
public void poll() {
    if (!enabled || !probing.compareAndSet(false, true)) return;
    try { publishers.execute(this::probe); }
    catch (RejectedExecutionException busy) { probing.set(false); }
}
```

- `probing` 保证同一时刻只有一个探测任务；
- 发布线程池用 `SynchronousQueue` + `AbortPolicy`：**没有本地排队**，线程全忙就放弃这次探测；
- 这样不会出现“任务在本地队列里等，租约已经过期”的情况。

**探测 `probe`**：

1. `next()` 领一条；
2. 领取失败只记日志，`probing` 复位；
3. 没有事件 → `emptyProbes++`；
4. 有事件 → 把其余发布线程叫起来（1 到 `max`），先 `dispatch(first)`，再 `drain()`。

**`drain`**：每个发布线程最多连续领取 20 条，领不到就退出。只有空闲线程才领租约。

**`dispatch(event)`**：

```text
1. queue.owns(event)？租约还在吗
2. chats.findMessage(event.messageId)
3. faults.mode(message)  ← 本机故障注入
4. audit.publication(event.id, leaseToken) → attempt
5. latency.dispatched(messageId)
6. transport.publish(event)  ← MQ 同步发送
7. pause-after-publish？记录 SEND_OK 后返回（模拟“确认后崩溃”）
8. queue.completeAudited(event, mqId, attempt)
异常：
   audit.publicationResult(attempt, "UNKNOWN", null, 异常类名)
   queue.fail(event, cause)
```

### 11.7 `OutboxPublisher`

文件：`outbox/OutboxPublisher.java`

```java
public int publish(ChatMapper.MessageRow message) {
    int users = local.publish(message);   // 本机推送
    relay.forward(message);               // 通知其他网关
    return users;
}
```

它同时被 MQ 消费者调用（正常路径），也是“本机 + 远端”两个动作的统一入口。

### 11.8 `LocalMessageDelivery`

文件：`outbox/LocalMessageDelivery.java`

```text
1. sockets.authorizedOnlineUsers(conversationId, seq)
   → 查会话成员
   → 查本机连接索引
   → SQL canDeliver：登录有效、设备有效、成员 ACTIVE、seq>=joined_seq
2. latency.pushed(messageId)
3. 遍历用户名：
   → registry.getUser(username)
   → 每个 session：
       - 没订阅 /user/queue/messages → skipped++
       - 否则 convertAndSendToUser(sessionId, "/queue/messages", payload)
```

为什么要逐个 session 定向：`convertAndSendToUser(username, ...)` 默认会发给该用户所有 session；项目只想发给真正订阅了的连接，避免给未订阅的会话堆积消息。

统计：`targetedSessions`、`skippedUnsubscribedSessions`，进 `/api/metrics`。

### 11.9 故障注入 `OutboxFaults`

文件：`outbox/OutboxFaults.java`

- 默认关闭：`app.outbox.faults-enabled=false`；
- 只允许本机回环地址启用，防止远程打开故障开关；
- 规则文件：`.tools/outbox-fault.json`，按 `conversationId + clientMessageId` 匹配；
- 模式：

| 模式 | 作用点 | 模拟的故障 |
| --- | --- | --- |
| `fail` | 发布前 | MQ 发送抛异常 |
| `pause-before-publish` | 发布前 | 进程暂停，租约过期 |
| `pause-after-publish` | 发布后、完成前 | SEND_OK 后崩溃 |
| `consume-fail` | 消费时 | 消费抛异常，触发重投 |
| `pause-before-consume` | 消费前 | 消费暂停 |
| `pause-after-consume-push` | 推送后、ACK 前 | 推送成功但消费未确认 |

这些模式用于故障演练，不是生产功能。

### 11.10 发布/消费审计

`MqAudit` 写两张表：

- `mq_publication_attempts`：
  - 开始：`STARTED`
  - 成功：`SEND_OK`
  - 未知：`UNKNOWN`（网络异常，可能已发送）
- `mq_consumption_attempts`：
  - 开始：`PROCESSING`
  - 成功：`RETURN_SUCCESS`
  - 重试：`RETRY_REQUESTED`
  - 推送后暂停：`PUSHED_UNACKED`
  - 暂停：`PAUSED`

用途：`node scripts/diagnose.mjs trace <messageId>` 能看出一条消息发布了几次、消费了几次、每次结果。

### 11.11 重放

`node scripts/cluster-outbox.mjs replay EVENT_ID`：

- 只接受 `FAILED`；
- 重置本轮 `attempts`，`replay_count+1`；
- 使用原消息、原事件，不新建聊天消息；
- 重放前先恢复依赖（MQ/MySQL/Redis）。

### 11.12 失败路径与指标

| 现象 | 含义 | 排查 |
| --- | --- | --- |
| `PENDING` 增多、`oldestPendingSeconds` 上涨 | 发布跟不上 | MQ、发布线程、数据库 |
| `PROCESSING` 长期不动 | 工作者崩溃/租约未过期 | 等租约过期或查日志 |
| `FAILED` | 重试耗尽 | 恢复依赖后 replay |
| `polling.emptyProbes` 很高 | 空轮询多 | 可调 `poll-ms`，但会增加 SQL |
| `publishers.active == limit` | 发布线程满 | 看 MQ 延迟、连接池 |

### 11.13 设计取舍

- **至少一次，不是恰好一次**：MQ 可能重复投递，前端按 messageId 去重；
- **租约而不是锁**：进程崩溃后租约自动过期，不需要人工解锁；
- **网络调用在事务外**：不长时间占用数据库行锁；
- **失败闭合**：发布失败保留事件，不丢消息；
- **审计不省略**：每次尝试独立记录，不用“看见过事件”跳过重投。

---

## 12. 消息队列（mq 包）

### 12.1 为什么用 RocketMQ

- 一条消息要扇出到两个网关；
- 网关崩溃后消息不能丢，需要重投；
- 消费组天然支持多实例分摊；
- 与 Outbox 配合，实现“存了最终一定发”。

Redis Pub/Sub 只做“唤醒”，不做可靠存储；可靠投递靠 MQ + MySQL。

### 12.2 生产者

文件：`mq/RocketMqTransport.java`

```java
DefaultMQProducer p = new DefaultMQProducer(group + "Producer");
p.setNamesrvAddr(nameserver);
p.setInstanceName("chujian-publisher-" + UUID.randomUUID());
p.setSendMsgTimeout(2500);
p.setRetryTimesWhenSendFailed(0);
p.setRetryAnotherBrokerWhenNotStoreOK(false);
p.start();
```

- 发送超时 2.5 秒，小于 Outbox 租约 15 秒；
- 客户端不自动重试：重试交给 Outbox，避免重复和租约混乱；
- 发送：

```java
Message message = new Message(topic, "MESSAGE_SAVED", "outbox:" + event.id(), body);
message.setWaitStoreMsgOK(true);
SendResult result = producer.send(message);
if (result == null || result.getSendStatus() != SendStatus.SEND_OK)
    throw new IllegalStateException("MQ confirmation is not SEND_OK");
```

只有 `SEND_OK` 才算发布成功；`FLUSH_DISK_TIMEOUT`、`SLAVE_NOT_AVAILABLE` 等都按失败处理。

### 12.3 消费者

```java
DefaultMQPushConsumer c = new DefaultMQPushConsumer(group);
c.setMessageModel(MessageModel.CLUSTERING);
c.setConsumeFromWhere(ConsumeFromWhere.CONSUME_FROM_FIRST_OFFSET);
c.setConsumeThreadMin(threads);
c.setConsumeThreadMax(threads);
c.setConsumeMessageBatchMaxSize(1);
c.setMaxReconsumeTimes(2);
c.setPersistConsumerOffsetInterval(1000);
c.registerMessageListener((MessageListenerConcurrently) this::consume);
c.subscribe(topic, "*");
c.start();
```

- `CLUSTERING`：两个网关同一组，一条消息通常只给一个消费者；
- `CONSUME_FROM_FIRST_OFFSET`：新组从最早消息开始；
- 批量 1 条：每条独立审计、独立重试；
- 消费线程默认 4，Compose 配 8；
- 消费位点由 broker 持久化。

### 12.4 消费流程

```text
1. 解析 Envelope(version, eventId, messageId)
2. version != 1 → 异常
3. events.find(eventId)
   - 不存在 → CONSUME_SUCCESS（测试清理后的旧副本）
   - messageId 不匹配或 deliveryMode != ROCKETMQ → 异常
4. chats.findMessage(messageId)，不存在 → 异常
5. latency.consumed
6. audit.consumption(eventId, mqId, group, reconsumeTimes)
7. faults.mode(message)：
   - consume-fail → 抛异常
   - pause-before-consume → 记录 PAUSED，等待开关清除
8. publisher.publish(message)：本机 + 跨网关
9. pause-after-consume-push → 记录 PUSHED_UNACKED，等待
10. audit.consumptionResult(RETURN_SUCCESS)
11. 返回 CONSUME_SUCCESS
异常：
   audit RETRY_REQUESTED
   setDelayLevelWhenNextConsume(delayLevel)
   返回 RECONSUME_LATER
```

`RETURN_SUCCESS` 只表示“消费逻辑即将返回成功”，不代表 broker 已提交位点，更不代表设备收到。

### 12.5 消息体 `Envelope`

```json
{"version":1,"eventId":"123","messageId":"456"}
```

只带 ID，不带正文、会话、用户。原因：

- MQ 不是权限来源，正文和权限必须以 MySQL 为准；
- 消息体越小，broker 压力越小；
- 消费时重新查库，能发现“消息已删除/事件不匹配”的异常情况。

### 12.6 重试、延迟与死信

- 消费异常 → `RECONSUME_LATER`，延迟级别 1；
- 最大重投 2 次（`app.mq.max-reconsume`）；
- 超过后进入 RocketMQ 死信队列（DLQ），需要人工处理；
- Outbox 的 `FAILED` 和 MQ 的 DLQ 是两套机制：前者是“没发出去”，后者是“发出去了但消费失败”。

### 12.7 `MqAudit`

文件：`mq/MqAudit.java`

用 `JdbcTemplate` + `GeneratedKeyHolder` 插入并拿自增 ID：

```java
publication(event, leaseToken) → INSERT ... RETURNING id
publicationResult(id, status, mqId, error)
consumption(event, mqId, group, reconsume)
consumptionResult(id, status, users, error)
```

为什么不用 MyBatis：这是纯运维审计，字段少，`JdbcTemplate` 足够，且不需要 DTO。

### 12.8 MQ 故障时

- 生产者未就绪 → `publish` 抛异常 → Outbox 记为失败/重试；
- broker 停机 → 发送超时 → Outbox 重试；
- 消费失败 → 重投 → 仍失败进 DLQ；
- MQ 恢复后，Outbox 继续发积压事件；
- `mqReady` 指标在 `/api/metrics` 里。

### 12.9 设计取舍

- **消费组共享**：一条事件只被一个网关消费，再由它通知其他网关；
- **不依赖 MQ 做权限**：消费时查 MySQL，避免“消息被转发给无权限的人”；
- **失败可重放**：Outbox 的 `FAILED` 可人工重放，MQ 的 DLQ 另行处理。

---

## 13. 跨网关路由（routes 包）

### 13.1 问题

一条消息被网关 A 消费，但用户可能连在网关 B。A 必须让 B 也推送。

两种做法：

1. 每个网关都消费同一条消息（广播消费）→ 重复消费、重复审计；
2. 一个网关消费，然后通知其他网关 → 项目采用这种。

通知必须满足：

- 知道哪些网关活着；
- 知道每个网关的进程身份（重启后旧通知不能冒充）；
- 通知丢失时不能丢消息（靠序号补齐）；
- 不能把正文和权限判断交给 Redis。

### 13.2 两套目录，别混

| 目录 | Key 前缀 | TTL | 续租 | 用途 |
| --- | --- | --- | --- | --- |
| 连接目录 `ConnectionRegistry` | `chujian:chat:route:v1:<node>:<process>:` | 45 秒 | 10 秒 | 记录“这台机器上有哪些连接”，供候选查询 |
| 网关目录 `CrossGatewayRelay` | `chujian:chat:gateway:v1:` | 6 秒 | 2 秒 | 记录“有哪些网关进程活着”，供跨网关通知 |

连接目录的 TTL 更长，因为它只是“候选提示”，最终以本机真实连接和 SQL 为准；网关目录 TTL 更短，因为通知必须尽快发现死进程。

### 13.3 `ConnectionRegistry`

文件：`routes/ConnectionRegistry.java`

每个进程：

```text
prefix = chujian:chat:route:v1:<node>:<process>:
index  = prefix + "connections"
```

**`connected`**：

- 构造 `Descriptor(userId, deviceId, loginId, connectionId, nodeId, processInstance, connectedAt)`；
- 存本地 `entries`；
- 请求一次对账。

**`disconnected`**：把 entry 标记 `active=false`，请求对账；对账时从 Redis 删除并移除本地。

**`reconcile`**（每 10 秒）：

1. 遍历本地 entry；
2. 如果 `active` 且 `valid` 回调失败 → 标记 inactive；
3. inactive → 执行 `REMOVE` 脚本；
4. active → 执行 `RENEW`；返回 0 说明记录丢了，若仍有效则 `REGISTER` 重建；
5. 没有连接时也探测一次 index，确认 Redis 是否恢复；
6. 写状态文件 `.tools/run/route-status.json`（原子替换）。

**`candidates(localIds)`**：

- 先读 Redis index，只保留本进程前缀的 key；
- 再补充所有本地连接 ID；
- 这样即使 Redis 漏了，也不会漏掉本机连接。

**降级**：Redis 失败 → `DEGRADED`，2 秒内不再重试；本地连接仍然可用；通知会走网关目录，不受连接目录影响。

### 13.4 Redis Lua 脚本逐行

**`register.lua`**：

```lua
local value = redis.call('GET', KEYS[1])
if value and value ~= ARGV[1] then return 0 end
```

如果 key 已存在且值不同，说明另一个进程占了同名 key，拒绝（防止冒充）。

```lua
local clock = redis.call('TIME')
local now = clock[1] * 1000 + math.floor(clock[2] / 1000)
redis.call('SET', KEYS[1], ARGV[1], 'PX', ARGV[2])
redis.call('ZADD', KEYS[2], now + ARGV[2], KEYS[1])
redis.call('PEXPIRE', KEYS[2], ARGV[2] * 2)
return 1
```

- 用 Redis `TIME` 做统一时钟；
- `SET PX` 设置 TTL；
- `ZADD` 把 key 加入 index，score 是“过期时间”；
- index 的 TTL 是 key 的两倍，避免 index 先过期。

**`renew.lua`**：

```lua
if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end
```

只有值匹配才续租，**不会创建不存在的记录**，也不能续别人的记录。

```lua
redis.call('PEXPIRE', KEYS[1], ARGV[2])
redis.call('ZADD', KEYS[2], now + ARGV[2], KEYS[1])
redis.call('PEXPIRE', KEYS[2], ARGV[2] * 2)
return 1
```

**`remove.lua`**：

```lua
local value = redis.call('GET', KEYS[1])
if value and value ~= ARGV[1] then return 0 end
redis.call('DEL', KEYS[1])
redis.call('ZREM', KEYS[2], KEYS[1])
return 1
```

只删自己的记录；值不同说明已被新进程替代，不能删。

**`select.lua`**：

```lua
local keys = redis.call('ZRANGEBYSCORE', KEYS[1], now, '+inf', 'LIMIT', 0, 1000)
for _, key in ipairs(keys) do
  if redis.call('EXISTS', key) == 1 then table.insert(result, key) end
end
```

只返回“score 未过期且 key 仍存在”的记录；只读，不清理。

### 13.5 `CrossGatewayRelay`

文件：`routes/CrossGatewayRelay.java`

常量：

```java
PREFIX = "chujian:chat:gateway:v1:"
INDEX  = PREFIX + "processes"
key    = PREFIX + "process:" + processInstance
channel = PREFIX + "node:" + node + ":" + processInstance
```

**启动**：

- 创建 `deliveryThreads` 个虚拟线程消费转发队列；
- 一个虚拟线程跑订阅循环；
- 定时任务每 `ttl/3`（2 秒）续租。

**订阅**：

```text
try (client = redis.subscription()) {
    subscribe(channel):
      onSubscribe: subscribed=true; 立即 renew()
      onMessage: accept(body)
}
断线：等 500ms 重连
```

只有订阅成功后才登记目录；否则“目录里有、实际收不到”会造成通知黑洞。

**续租**：

```lua
REGISTER(key, INDEX, descriptor, ttl)
ZREMRANGEBYSCORE(INDEX, '-inf', now)
```

`descriptor` 是 `{nodeId, processInstance}`，每次启动 UUID 不同，旧进程无法冒充新进程。

**`forward(message)`**：

```text
1. SELECT INDEX → 所有进程 key
2. 逐个 GET，反序列化 Gateway
3. 校验 nodeId 格式、processInstance 是 UUID、key 与 process 匹配
4. 跳过自己
5. 构造 Notice(version=1, targetProcess, messageId, conversationId, seq)
6. PUBLISH 目标频道
7. subscribers==0 → noSubscriber++
异常：failures++，抛异常让 MQ 重投
```

**`accept(body)`**：

- 长度 > 2048 → invalid；
- 反序列化 Notice；
- 校验 `version==1`、`targetProcess == 自己`、ID 为正；
- 入有界队列 `ArrayBlockingQueue(512)`；满了 `dropped++`。

**`deliver`**：

```text
take()
timings RELAY_QUEUE
findMessage(notice.messageId)
校验 conversationId、seq 与通知一致
local.publish(message)
received++
```

远端通知只是“提示”，真正的消息和权限从 MySQL 读。

**关闭**：

- 设置 `closed`；
- 关闭心跳、订阅、线程；
- 清空队列；
- 用 `REMOVE` 脚本删除**自己的精确 key**，不会删掉替代自己的新进程。

**统计**：`subscribed`、`directoryFresh`、`queueDepth`、`sent/received/dropped/invalid/failures/noSubscriber`。

### 13.6 通知格式

```json
{"version":1,"targetProcess":"<uuid>","messageId":123,"conversationId":45,"seq":67}
```

只有 ID。原因：

- 通知会丢、会重复、可能来自旧进程；
- 正文和权限必须以 MySQL 为准；
- 远端收到后重新查消息、重新鉴权。

### 13.7 失败与降级

| 故障 | 行为 |
| --- | --- |
| Redis 命令失败 | `forward` 抛异常 → MQ 重投 |
| 订阅断开 | 500ms 重连，重连后重新登记 |
| 目标进程已死 | 目录 TTL 6 秒后消失；通知可能发到无人频道 |
| 转发队列满 | 丢弃并计数；实时性下降，靠同步恢复 |
| 通知重复 | 正常；前端按 messageId 去重 |
| 旧进程通知 | 载荷里的 `targetProcess` 不匹配，丢弃 |

### 13.8 为什么是“节点级扇出”

当前实现是：每条事件通知**所有存活的其他网关**，每个网关只推自己本机有权限的连接。

- 双节点场景：一次远程发布，成本明确；
- 节点很多时：扇出会变大，应改为按用户/设备分片的路由服务；
- 项目在文档里明确了这个边界，没有假装它是无限扩展的。

---

## 14. 同步与设备 ACK

### 14.1 为什么需要同步

实时推送可能丢：

- 客户端断线；
- Redis 通知丢失；
- 转发队列满；
- 用户切换设备；
- 浏览器休眠。

所以系统保留**MySQL 历史 + 会话序号**，客户端发现缺口就补。

### 14.2 前端 `ConversationSync`

文件：`frontend/src/api/conversationSync.ts`

每个会话一个缓存：

```ts
{
  conversation, messages, cursor, baselineSeq, durableCursor,
  nextBeforeSeq, hasMore, phase, error
}
```

**初始化**：

- `ensure`：成员版本变了就丢弃旧缓存；
- `restore`：从 IndexedDB 恢复快照；
- `reconcile`：会话列表变化时增删缓存。

**`merge`**：

1. 按 `messageId` 去重；
2. 只保留当前会话、`seq >= joinedSeq` 的消息；
3. 按 `seq` 升序排序；
4. 如果向上加载了更早历史，扩展 `baselineSeq`；
5. `cursor` 只向前推进**连续存在**的序号：

```ts
let next = BigInt(cursor)
while (present.has((next + 1n).toString())) next++
cursor = next.toString()
```

这样收到 105 但 101–104 没到时，cursor 不会跳到 105。

**`sync`**：

1. `cursor == null`：先 `listMessages` 拿最近 50 条；
2. 计算 `baseline`：第一条 seq - 1，或 `snapshotSeq`；
3. 丢弃 `seq <= baseline` 的孤立即时消息；
4. 合并首屏；
5. `cursor = snapshotSeq`；
6. 循环 `syncMessages(afterSeq=cursor, throughSeq=upper)`：
   - 版本变化 → 丢弃缓存，重新加载；
   - `nextAfterSeq > cursor` → 报“序号缺口”，保留位置重试；
   - `cursor >= upper` 且没有更远消息 → 结束；
   - `hasMore == false` 但没到 upper → 报错。
7. 404/401 → 移除缓存，通知上层；
8. `MEMBERSHIP_CHANGED` → 移除缓存，重新加载。

### 14.3 固定上界

`throughSeq` 是这一轮补齐的上界。服务端返回的 `throughSeq` 不会变，客户端只补到它，新消息下一轮再补。

没有固定上界会怎样：客户端一边补，服务端一边写，`lastSeq` 一直增长，补齐永远追不上。

### 14.4 IndexedDB 本地缓存

文件：`frontend/src/api/localCache.ts`

四个 store：

| store | 内容 |
| --- | --- |
| `scopes` | 登录范围，退出时整体失效 |
| `grants` | 会话访问授权，带成员版本 |
| `conversations` | 每个会话的消息快照、cursor、baseline |
| `ui` | 草稿、待确认消息 |

特点：

- 所有写事务包含 `scopes/grants`，撤销和在途写入串行化；
- `durability: 'strict'`，尽量保证落盘；
- `versionchange` 时关库，避免旧页面阻塞升级；
- `BroadcastChannel` 同步退出/权限变化事件；
- 不存凭证，只存公开 ID。

### 14.5 设备 ACK：`DeviceAck`

文件：`frontend/src/api/deviceAck.ts`

流程：

```text
1. 本地缓存已有 cacheGeneration 和 cursor，才进入确认
2. GET device-sync?membershipVersion=... 拿服务端 progress
3. 服务端 generation 与本地不同
   → POST device-sync/initialize { generation, expectedGeneration, membershipVersion }
   服务端 generation 相同且 ackSeq 已追上本地 cursor
   → 标记 confirmed，结束
   否则
   → GET device-sync/batch?generation=...&membershipVersion=...
4. 核验批次：batch.toSeq <= 本地已提交 cursor
   且 batch 里每条消息的 seq 都能在本地快照中找到、messageId 一致
5. 通过后 POST device-sync/ack { generation, batchId, membershipVersion, throughSeq }
6. 服务端 ackSeq 前进，继续取下一批，直到追上本地 cursor
7. 失败：保留原批次，4 秒后重试
```

两个细节：

- **不能只比最大序号**：必须逐条核对 `seq → messageId`，避免序号相同但内容不同；
- **服务端领先不推进本地 cursor**：本地补齐器仍从自己连续的位置重取，避免跳过缺口。

为什么提交后才 ACK：如果先 ACK、浏览器崩溃导致缓存没写成功，服务端会以为设备已处理到某个序号，下次不再补这段，消息就永久缺失。

### 14.6 服务端 `DeviceSyncService`

文件：`chat/DeviceSyncService.java`

**`context`**：

1. token 为空 → 401；
2. `lockActiveUser(hash)`：锁登录会话；
3. `lockLastSeq`：锁会话；
4. 成员校验；
5. `membershipVersion` 必须匹配；
6. 返回 user、device、login、lastSeq、membership。

锁顺序固定为“登录会话 → 会话”，与发送、设备撤销一致，避免死锁。

**`initialize`**：

- `generation` 必须是 UUID；
- 同代次已存在 → 返回当前代次的初始批次；
- 已有其他活动代次，或 `expectedGeneration` 不匹配 → 409 `CACHE_GENERATION_CHANGED`；
- 旧代次 `retire`；
- **基线由服务端决定**：查最近 50 条，取其中最老一条的 `seq - 1`；没有消息则 `baseline = lastSeq`；
- 插入新代次，`ackSeq=baseline`；
- 返回 `delivery`。

客户端不能声明“我已经处理到很大的序号”，否则会跳过消息。

**`delivery`**：

- `findAfter(conversation, user, from, to, 50)`；
- `batch(UUID, generation, from, end)`：`INSERT IGNORE` 记录发放范围；
- 返回 `Delivery(progress, batchId, from, to, messages)`。

**`next`**：从 `ackSeq` 到 `lastSeq` 再发一批。

**`ack`**：

- 查 generation 必须属于当前 user/device/login/conversation/version；
- `batchId` 必须属于该代次；
- `throughSeq` 必须等于批次 `toSeq`；
- `batch.fromSeq` 必须 `<= ackSeq`（只能确认连续衔接的批次）；
- `advance`：`ack_seq = GREATEST(ack_seq, seq)`；
- `latency.ackAfterCommit` 在事务提交后记录延迟。

### 14.7 状态机

```text
initialize(generation G1, expected=null)
  → active G1, baseline B, ackSeq B
batch → 发放 [B+1, C]，记录 batch
ack(batch, through=C)
  → ackSeq = C
batch → 发放 [C+1, D]
...
重新登录/换设备/成员版本变化
  → initialize(G2, expected=G1)
  → retire G1, active G2
  → 旧 G1 的 batch/ack 全部拒绝
```

### 14.8 失败路径

| 情况 | 结果 |
| --- | --- |
| generation 不是 UUID | 400 `INVALID_GENERATION` |
| expected 不匹配 | 409 `CACHE_GENERATION_CHANGED` |
| 成员版本变化 | 409 `MEMBERSHIP_CHANGED` |
| batch 不属于代次 | 400 `INVALID_ACK_RANGE` |
| throughSeq 不等于批次末尾 | 400 |
| batch.fromSeq > ackSeq | 400（不能跳空确认） |
| 会话不存在/无权限 | 404 |

### 14.9 为什么需要“代次 + 批次”

- **代次**：区分“同一设备同一会话的不同缓存生命周期”。重新登录、换设备、成员变化都会产生新代次，旧缓存不能推进新状态。
- **批次**：服务端记录“我发过哪一段”。客户端只能确认服务端确实发放过的连续批次，不能随便报一个很大的 `throughSeq`。
- **基线**：由服务端根据最近 50 条决定，客户端不能伪造“我已经处理到 100 万”。

---

## 15. 好友（friend 包）

### 15.1 接口

| 接口 | 作用 |
| --- | --- |
| `GET /api/users/search?q=` | 按账号前缀搜索，最多 20 条 |
| `GET /api/friends` | 好友列表 |
| `GET /api/friend-requests` | 最近 100 条申请/处理记录 |
| `POST /api/friend-requests` | 发起申请 |
| `POST /api/friend-requests/{id}/accept` | 接受 |
| `POST /api/friend-requests/{id}/reject` | 拒绝 |
| `POST /api/friends/{friendId}/conversation` | 开通单聊 |

### 15.2 `FriendService`

文件：`friend/FriendService.java`

**搜索**：

- 前缀必须是 1–32 位字母数字下划线；
- SQL 用 `LIKE CONCAT(#{prefix}, '%') ESCAPE '!'`，把 `_` 转义，避免通配符；
- 返回关系：`FRIEND` / `OUTGOING` / `INCOMING` / `NONE`。

**申请 `apply`**：

```text
1. clientRequestId 必须是 UUID
2. lockPair(me, other)：按 ID 从小到大锁两个用户
3. byClientId(me, clientRequestId)：
   - 已存在且目标相同 → 返回原申请（幂等）
   - 目标不同 → 409 REQUEST_ID_CONFLICT
4. 已是好友 → 409 ALREADY_FRIENDS
5. 有 PENDING 申请（任一方向）→ 409 REQUEST_PENDING
6. insertRequest
7. lockRequest(lastId) 返回完整视图
```

`lockPair` 按 ID 排序的原因：两个用户互相申请时，锁顺序一致，不会互相等待。

`pending_pair_key` 生成列：

```sql
CASE WHEN status='PENDING'
     THEN CONCAT(LEAST(from,to), ':', GREATEST(from,to))
     ELSE NULL END
```

唯一索引只在 PENDING 时生效，所以“同一对用户只能有一条待处理申请”，但历史记录可以有多条。

**处理 `respond`**：

```text
1. 先读申请，确认 toUserId == 我
2. lockPair(from, to)
3. lockRequest(id)
4. 已是目标状态 → 返回（幂等）
5. 不是 PENDING → 409 REQUEST_ALREADY_HANDLED
6. accept：插入双向 friendships
7. decide：status=ACCEPTED/REJECTED, decided_at=NOW
```

**开通单聊 `openDirect`**：

```text
1. lockPair(me, other)
2. 双向好友校验
3. pairKey = minId:maxId
4. findDirectId(pairKey)，没有就 insertDirect + 两个成员
5. 返回 ConversationView
```

单聊唯一性由 `conversations.direct_pair_key` 唯一索引保证。

### 15.3 为什么这样设计

- **两个用户行锁**：把“申请/接受/开单聊”串行化，避免双方同时操作产生重复关系；
- **生成列 + 唯一索引**：把“只能有一条待处理申请”交给数据库，不靠应用先查后插；
- **双向好友两行**：查询“我的好友”只需一张表、一个方向；
- **clientRequestId**：弱网重试不会产生多条申请。

---

## 16. 群聊（group 包）

### 16.1 接口

| 接口 | 作用 |
| --- | --- |
| `POST /api/groups` | 建群 |
| `GET /api/groups/{id}` | 群详情与成员 |
| `POST /api/groups/{id}/members` | 邀请成员 |
| `DELETE /api/groups/{id}/members/{userId}` | 移除成员（群主） |
| `POST /api/groups/{id}/leave` | 退群（非群主） |
| `POST /api/groups/{id}/dissolve` | 解散（群主） |

### 16.2 `GroupService.create`

```text
1. 群名 1–60 字符，不能有控制字符
2. clientRequestId 必须是 UUID
3. memberIds 1–49 个，加上群主最多 50
4. 不能包含自己
5. hash = SHA-256(name + "\n" + sortedMembers)
6. lockUser(me)：同一创建者的建群请求串行化
7. byRequest(me, clientRequestId)：
   - 已存在且 hash 相同、群 ACTIVE → 返回原群（幂等）
   - hash 不同 → 409 CREATE_REQUEST_CONFLICT
8. 每个成员必须是好友
9. insert conversations(GROUP)
10. 群主 join(role=OWNER, joined_seq=1)
11. 成员 join(role=MEMBER, joined_seq=1)
```

为什么用 `clientRequestId` 而不是群名判重：群名可以重复；请求编号才是“同一次操作”的标识。

### 16.3 邀请 `invite`

```text
1. requireOwner：必须是群主
2. 不能邀请自己
3. 必须是好友
4. 如果成员不是 ACTIVE：
   - 群人数 >= 50 → 409 GROUP_FULL
   - join(role=MEMBER, joined_seq = 当前 lastSeq + 1)
```

`joined_seq` 设为 `lastSeq + 1`：新成员从下一条消息开始可见，看不到入群前的历史。

### 16.4 移除、退群、解散

| 操作 | 规则 |
| --- | --- |
| 移除 | 群主才能；不能移除群主；状态改 `REMOVED` |
| 退群 | 群主不能退；状态改 `LEFT` |
| 解散 | 群主才能；会话状态改 `DISSOLVED` |

都不物理删除成员行，保留历史用于审计和缓存失效。

### 16.5 `GroupMapper` 的关键 SQL

**`join`**：

```sql
INSERT INTO conversation_members(conversation_id,user_id,role,joined_seq)
VALUES(...)
ON DUPLICATE KEY UPDATE
  role=VALUES(role), status='ACTIVE', joined_seq=VALUES(joined_seq),
  joined_at=NOW, membership_version=membership_version+1
```

重新加入时 `membership_version+1`，前端旧缓存会被识别为过期。

**`leave`**：

```sql
UPDATE conversation_members SET status=#{status}
WHERE conversation_id=#{group} AND user_id=#{user}
```

只改状态，不递增版本；查询和投递都用 `status='ACTIVE'` 过滤，所以被移除的成员立刻收不到新消息，也看不到会话。

**`lock`**：

```sql
SELECT ... FROM conversations WHERE id=#{id} AND type='GROUP' FOR UPDATE
```

群操作先锁会话行，与发送的 `last_seq` 锁一致。

### 16.6 可见范围

一条消息能不能被某个成员看到，要同时满足：

```text
会话 ACTIVE
成员 ACTIVE
message.seq >= member.joined_seq
```

这三个条件出现在：

- `ChatMapper.findMessages` / `findAfter`；
- `SessionMapper.canDeliver` / `canDeliverMessage`；
- `ChatService.sync` 的起点 `max(afterSeq, joinedSeq - 1)`。

所以“新成员看不到旧消息”“被移除后收不到新消息”不是靠前端过滤，而是 SQL 层保证。

### 16.7 人数上限

- 创建：群主 + 1–49 个好友；
- 邀请：`size(group) >= 50` 拒绝；
- 注意 `size` 只统计 `status='ACTIVE'` 的成员。

---

## 17. 设备管理

### 17.1 接口

| 接口 | 作用 |
| --- | --- |
| `GET /api/devices` | 当前用户设备列表 |
| `POST /api/devices/{id}/revoke` | 撤销设备 |

### 17.2 登录时的设备

`AuthService.login`：

- 前端从 `localStorage` 读 `chat-device-key`，没有就生成 UUID；
- `devices.upsert(UUID, userId, key, name)`：
  - 新设备插入；
  - 已存在则更新名称、清空撤销、刷新最后活跃；
- 拿到 `device_id` 写入 `login_sessions`。

### 17.3 设备列表

`DeviceMapper.list` 用 `CASE` 算状态：

- `revoked_at` 非空 → `REVOKED`；
- 有未撤销且未过期的登录会话 → `ACTIVE`；
- 否则 → `EXPIRED`。

按 `last_seen_at DESC` 排序，当前设备由 `sessions.deviceId` 对比标记。

### 17.4 撤销设备

`AuthService.revokeDevice`：

```text
1. currentUser(token) 校验当前登录
2. devices.lockOwned(deviceId, userId)  // 必须是自己的设备
3. devices.revoke(deviceId)
4. sessions.activeHashes(deviceId)      // 收集要撤销的会话
5. sessions.revokeDevice(deviceId)
6. publish SessionsRevoked(hashes)
```

`SessionsRevoked` 是 Spring 事件，`ChatSocketAuthorization.revoked` 用 `@TransactionalEventListener` 在**事务提交后**关闭对应 WebSocket：

- 事务回滚 → 不关连接；
- 事务提交 → 连接关闭，后续请求也查不到用户。

撤销当前设备 = 当前浏览器也会被登出。

---

## 18. 健康与指标（health 包）

### 18.1 `HealthController`

`GET /api/health`：公开、无鉴权，返回：

```json
{"status":"UP","service":"chat-backend","message":"后端连接成功","timestamp":"..."}
```

用途：

- Docker healthcheck 每 5 秒请求；
- 前端 `/health` 页面；
- 人工排查。

它是 **liveness**，不检查 MySQL/Redis/MQ。

### 18.2 `OperationsAccess`

`X-Chat-Ops-Token` 请求头，配置 `app.operations.token`：

- 空 → 404 `OPERATIONS_DISABLED`；
- 不匹配 → 403 `OPERATIONS_FORBIDDEN`；
- 匹配 → 放行；
- 配置少于 32 字符 → 启动失败；
- 常量时间比较。

### 18.3 `MetricsController`

`GET /api/metrics`，需要登录 Cookie + 运维 token。

返回分组：

| 分组 | 内容 |
| --- | --- |
| `gateway` | 节点、进程 UUID、订阅、目录新鲜度、转发队列、sent/received/dropped |
| `rateLimit` | 容量、速率、allowed/limited/unavailable |
| `authenticatedConnections` / `transportConnections` / `admissionRejected` | 连接 |
| `mqReady` | MQ 生产者+消费者就绪 |
| `publishers` / `polling` | Outbox 线程、领取、空探测 |
| `pipelineTimings` | 9 阶段近期分位数 |
| `localDelivery` | 定向投递、跳过未订阅 |
| `databasePool` | Hikari active/idle/total/waiting |
| `outbound` | 出站线程池 active/queued/completed/callerRuns |
| `outbox` / `oldestPendingSeconds` | 共享库积压 |
| `localProcessAckSamples` | 同进程 ACK 采样 |

大部分是**本节点**，`outbox` 是**全局**；看 `gateway.nodeId` 区分。

### 18.4 `PipelineTimings`

9 个阶段：

```text
OUTBOX_CLAIM, MQ_PUBLISH, MQ_CONSUME, LOCAL_RECIPIENTS, LOCAL_ENQUEUE,
RELAY_QUEUE, RELAY_DELIVER, OUTBOUND_BEFORE_QUEUE, OUTBOUND_DELIVER
```

每个阶段一个 2048 长环形数组，`synchronized` 写入；快照输出 `count`、`recentSamples`、`recentCapacity`、`p50/p95/p99RecentMs`、`maxMs`。

注意：

- `p99RecentMs` 是最近 2048 个样本，不是整轮压测；
- `maxMs` 是进程生命周期最大值；
- 不能把各阶段 P99 相加。

---

## 19. 配置全表

### 19.1 `application.properties`

| 配置 | 默认 | 作用 |
| --- | --- | --- |
| `server.address` | `127.0.0.1` | HTTP 绑定地址 |
| `server.port` | `8080` | HTTP 端口 |
| `spring.datasource.url` | `jdbc:mysql://127.0.0.1:3307/chat_dev...` | 数据库 |
| `spring.datasource.username` | `chat_app` | 数据库用户 |
| `spring.datasource.password` | 无默认 | 必须由环境变量提供 |
| `spring.datasource.hikari.connection-timeout` | `5000` | 获取连接超时 |
| `spring.datasource.hikari.validation-timeout` | `1000` | 连接校验 |
| `spring.datasource.hikari.data-source-properties.connectTimeout` | `2000` | 建连超时 |
| `spring.datasource.hikari.data-source-properties.socketTimeout` | `3000` | socket 超时 |
| `spring.flyway.enabled` | `true` | 启动迁移 |
| `mybatis.configuration.map-underscore-to-camel-case` | `true` | 下划线转驼峰 |
| `app.demo.enabled` | `false` | 演示账号（local/Compose 为 true） |
| `app.outbox.enabled` | `true` | 开启 Outbox |
| `app.outbox.poll-ms` | `25` | 轮询间隔 |
| `app.outbox.publisher-threads` | `4` | 发布线程（Compose 12） |
| `app.outbox.lease-ms` | `15000` | 租约 |
| `app.outbox.max-attempts` | `5` | 最大尝试 |
| `app.outbox.retry-base-ms` | `1000` | 退避基数 |
| `app.outbox.retry-max-ms` | `30000` | 退避上限 |
| `app.outbox.faults-enabled` | `false` | 故障注入 |
| `app.mq.enabled` | `true` | 开启 MQ |
| `app.mq.nameserver` | `127.0.0.1:9876` | NameServer |
| `app.mq.topic` | `ChujianMessagesV1` | 主题（Compose 为 ChujianCompleteMessagesV1） |
| `app.mq.consumer-group` | `ChujianLocalPushV1` | 消费组（Compose 为 ChujianCompletePushV1） |
| `app.mq.max-reconsume` | `2` | 最大重投 |
| `app.mq.retry-delay-level` | `1` | 重投延迟级别 |
| `app.routes.enabled` | `true` | 开启连接目录 |
| `app.routes.host` | `127.0.0.1` | Redis |
| `app.routes.port` | `6380` | Redis 端口（开发） |
| `app.routes.node` | `local-1` | 节点名 |
| `app.routes.timeout-ms` | `150` | Redis 命令超时 |
| `app.routes.ttl-ms` | `45000` | 连接目录 TTL |
| `app.routes.renew-ms` | `10000` | 连接目录续租 |
| `app.netty.max-connections` | `512` | TCP 连接上限 |
| `app.messaging.outbound-threads` | `4` | 出站线程 |
| `app.messaging.outbound-queue-tasks` | `200` | 出站队列 |
| `app.gateway.enabled` | `true` | 跨网关通知 |
| `app.gateway.ttl-ms` | `6000` | 网关目录 TTL |
| `app.gateway.queue-tasks` | `512` | 转发队列 |
| `app.rate-limit.enabled` | `true` | 限流 |
| `app.rate-limit.capacity` | `200` | 桶容量 |
| `app.rate-limit.refill-per-second` | `120` | 每秒补充 |
| `app.operations.token` | 空 | 运维 token，空=关闭 |
| `app.delivery-metrics.enabled` | `false` | ACK 采样 |

### 19.2 `NettyGatewayProperties`（`app.netty.*`）

| 配置 | 默认 | 作用 |
| --- | --- | --- |
| `enabled` | `true` | 是否启动 Netty |
| `host` | `127.0.0.1` | 绑定地址 |
| `port` | `8081` | 端口 |
| `max-message-bytes` | `65536` | 单帧上限 |
| `inbound-queue-frames` | `256` | 每连接入站帧数 |
| `queue-bytes` | `262144` | 每连接队列字节 |
| `handshake-timeout-ms` | `10000` | 握手/认证超时 |
| `write-timeout-ms` | `10000` | 写超时 |
| `socket-send-buffer-bytes` | `65536` | SO_SNDBUF |
| `max-connections` | `512` | 连接上限 |
| `allowed-origins` | 本地 5173/4173 | WS Origin 白名单 |

构造器会校验范围；例如不允许 `allowed-origins` 为空或包含 `*`，`queue-bytes >= max-message-bytes`。

### 19.3 `HttpOriginProperties`（`app.http.allowed-origins`）

默认包含：

```text
http://127.0.0.1:5173
http://127.0.0.1:8080
http://localhost:5173
http://localhost:8080
http://127.0.0.1:4173
```

必须是精确的 scheme/host/port，不能带路径或查询。

### 19.4 Compose 覆盖

`deploy/cluster-compose.yaml` 里两个网关共同的环境变量：

| 变量 | 值 | 说明 |
| --- | --- | --- |
| `SERVER_ADDRESS` | `0.0.0.0` | 容器内监听 |
| `CHAT_DB_URL` | `jdbc:mysql://mysql:3306/chat_complete...` | 容器网络 |
| `SPRING_DATASOURCE_HIKARI_MAXIMUM_POOL_SIZE` | `32` | 每网关连接池 |
| `APP_DEMO_ENABLED` | `true` | 演示账号 |
| `APP_NETTY_HOST` | `0.0.0.0` | WS 监听 |
| `APP_NETTY_ALLOWED_ORIGINS` | `http://127.0.0.1:5190,...` | WS 来源 |
| `APP_HTTP_ALLOWED_ORIGINS` | 同上 | HTTP 来源 |
| `APP_OPERATIONS_TOKEN` | `${CHAT_CLUSTER_OPS_TOKEN}` | 运维 token |
| `APP_MQ_NAMESERVER` | `namesrv:9876` | MQ |
| `APP_MQ_TOPIC` | `ChujianCompleteMessagesV1` | 主题 |
| `APP_MQ_CONSUMER_GROUP` | `ChujianCompletePushV1` | 消费组 |
| `APP_ROUTES_HOST` / `PORT` / `NODE` | `redis` / `6379` / `gateway-a` | 目录 |
| `APP_DELIVERY_METRICS_ENABLED` | `true` | ACK 采样 |
| `APP_OUTBOX_PUBLISHER_THREADS` | `12` | 发布线程 |
| `APP_MQ_CONSUME_THREADS` | `8` | 消费线程 |
| `APP_RATE_LIMIT_CAPACITY` / `REFILL` | `200` / `120` | 限流 |
| `JAVA_TOOL_OPTIONS` | `-Xms128m -Xmx768m ...` | JVM |

注意：`docs/multi-gateway.md` 里写的“每节点 8 个 Outbox 工作者”是旧值；当前 Compose 是 12，代码默认是 4。

### 19.5 本机凭据

- `.tools/cluster.env`：数据库密码、运维 token；
- `.tools/database.env`：开发库密码；
- 源码包不包含这些文件；
- 丢失后不能重新生成并复用旧数据卷，需要恢复原文件。

---

## 20. 并发、背压与故障矩阵

### 20.1 并发原语

| 原语 | 位置 | 作用 |
| --- | --- | --- |
| `Semaphore` | `NettyWebSocketServer` | 512 连接准入 |
| `ArrayBlockingQueue` | `NettyStompConnection`、`CrossGatewayRelay` | 有界入站/转发 |
| `ThreadPoolExecutor` + `SynchronousQueue` + `AbortPolicy` | `OutboxWorker` | 无本地排队，忙就放弃探测 |
| `ThreadPoolExecutor` + 有界队列 + `callerRuns` | `BoundedChatExecutor` | 出站背压 |
| `AtomicBoolean` | `OutboxWorker.probing` | 单探测互斥 |
| `AtomicLong` / `LongAdder` | 各计数 | 无锁统计 |
| `synchronized` / `volatile` | 队列字节、关闭状态 | 简单互斥 |
| 虚拟线程 | 每连接、转发、订阅 | 高连接数低成本 |
| `ScheduledExecutorService` | 网关心跳 | 续租 |

### 20.2 限额表

| 层 | 默认 | 到顶行为 |
| --- | --- | --- |
| 每网关 TCP | 512 | 拒绝新连接 |
| 每连接入站 | 256 帧 / 256 KiB | 关闭连接 |
| 每连接出站 | 256 帧 / 256 KiB / 10 秒 | 关闭慢连接 |
| 用户发送 | 200 容量、120/s | 429 + `retryAfterMs` |
| Redis 命令池 | 16，不等待 | 明确失败 |
| 出站线程池 | 4 / 200 队列 | callerRuns |
| 跨网关转发队列 | 512 | 丢弃 + 计数 |
| Outbox 发布线程 | 12（Compose）/ 4（默认） | 不再领取 |
| MQ 消费线程 | 8（Compose） | 受线程数限制 |
| SQL 连接池 | 32/网关 | 等待/超时 |

### 20.3 故障矩阵

| 故障 | 表现 | 系统行为 | 恢复 |
| --- | --- | --- | --- |
| 网关 B 被 SIGKILL | Nginx 仍可把 HTTP 转 A；B 的 WS 断开 | 目录 TTL 后消失；MQ 重分配消费；客户端重连 A；同步补齐 | 重启后重新注册；实测约 12.28 秒 |
| Redis 停止 | 限流不可用；网关目录不新鲜 | 发送失败关闭 503；跨网关通知失败 → MQ 重投；历史和补齐仍可用 | 重启后重新订阅/续租；实测约 14.27 秒 |
| MQ 停止 | Outbox 积压 | 发布重试；`oldestPendingSeconds` 上涨；达到上限 `FAILED` | 恢复后继续；`FAILED` 需人工 replay；实测约 20.57 秒 |
| MySQL 停止 | 发送/历史/设备同步失败 | 503 `DATABASE_UNAVAILABLE`；WS 发送回错误 | 恢复后重试；未做自动切换 |
| 慢客户端 | 入站/出站队列上涨 | 先关该连接，不影响其他连接 | 客户端重连并补齐 |
| 客户端断网 | WS 断开 | 重连 + 序号补齐 | 自动 |

故障数据来自 `docs/evidence/complete/cluster-faults.json`，是本机一次测量，不是恢复时间承诺。

---

## 21. 日志与诊断

### 21.1 阶段日志

默认 INFO；设置 `CHAT_TRACE_LOG_LEVEL=DEBUG` 后出现：

| 标记 | 含义 |
| --- | --- |
| `chat_stage=MQ_SEND_OK` | MQ 返回 SEND_OK |
| `chat_stage=RELAY_SENT` | 跨网关通知已发布 |
| `chat_stage=RELAY_HANDLED` | 远端校验通过并推送 |
| `chat_stage=LOCAL_ENQUEUED` | 本机已入队，附带授权用户数 |

其他关键日志：

- `CHAT_INBOX_LIMIT`：入站队列超限；
- `CHAT_OUTBOUND_LIMIT`：出站队列超限；
- `CHAT_WRITE_LIMIT`：写帧/字节超限；
- `CHAT_AUTH_TIMEOUT`：握手后未认证；
- `CHAT_CLOSE`：连接关闭，记录 code 和计数；
- `CHAT_QUEUE`：队列采样。

日志不打印正文、Cookie、token、密码。

### 21.2 指标与追踪

```powershell
node scripts/diagnose.mjs metrics
node scripts/diagnose.mjs trace 123
```

`metrics`：

- 用演示账号登录；
- 从 `.tools/cluster.env` 读运维 token；
- 分别查 8180 和 8280；
- 输出 `{checkedAt, snapshots:[...]}`；
- 结束退出登录。

`trace`：

- 只查 `messages`、`outbox_events`、发布/消费审计；
- 不读正文；
- 参数必须是正整数。

### 21.3 诊断脚本

`scripts/verify-diagnostics.mjs`：

- 临时把两个网关日志级别切到 DEBUG；
- 发一条跨节点消息；
- 检查四种 `chat_stage` 日志；
- 检查 trace 不包含正文/凭据；
- 恢复原日志级别。

结果写入 `docs/evidence/interview/diagnostics.json`。

---

## 22. 测试与验证

### 22.1 Java 回归

入口：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\check.ps1
```

- 启动开发 MySQL（3307）和测试 Redis（6380）；
- 每次创建随机 `chat_verify_*` 库；
- 通过环境变量传给 Maven；
- 结果写入 `.tools/last-verification.json`。

当前记录：**132 项，失败/错误/跳过均为 0**。

主要测试类：

| 测试 | 覆盖 |
| --- | --- |
| `AuthIntegrationTest` | 登录、会话、过期、撤销 |
| `DeviceIntegrationTest` | 设备列表、撤销、会话失效 |
| `HttpOriginTest` | POST 来源校验 |
| `ChatIntegrationTest` | 发送、幂等、并发、锁 |
| `ChatReplyRoutingTest` | SAVED/错误只回发起连接 |
| `ChatSocketRecipientTest` | 多设备正文同步与回执定向 |
| `DeliveryLatencyRecorderTest` | 采样、淘汰、过期 |
| `DemoConversationInitializerTest` | 并发初始化不重复 |
| `DeviceAckIntegrationTest` | 代次、批次、ACK |
| `MessageCapacityTest` | 容量边界 |
| `SyncIntegrationTest` | 补齐游标、上界、成员版本 |
| `UserSendLimiterTest` | 令牌桶、失败关闭 |
| `FriendIntegrationTest` | 申请、幂等、接受 |
| `GroupIntegrationTest` | 建群、邀请、移除、退群、解散 |
| `HealthControllerTest` | 健康接口 |
| `MetricsAccessIntegrationTest` | 双鉴权、不泄露 |
| `OperationsAccessTest` | 开关、弱 token |
| `LocalMessageDeliveryTest` | 定向推送、跳过未订阅 |
| `OutboxDispatchCapacityTest` | 发布并发 |
| `OutboxIntegrationTest` | 领取、租约、重试、重放 |
| `ConnectionRegistryFallbackTest` | Redis 降级、本地补充 |
| `CrossGatewayRelayTest` | 通知、去重、失败 |
| `RedisRouteStoreTest` | Lua 脚本行为 |
| `NettyAdmissionTest` | 连接准入 |
| `NettySlowReaderTest` | 慢读隔离 |
| `NettyTransportIntegrationTest` | 真实 WS 收发 |
| `NettyTransportLimitsTest` | 帧/字节/写上限 |

### 22.2 前端与集群测试

在 `frontend` 目录：

```powershell
npm.cmd run test:cluster           # 7 项功能
npm.cmd run test:cluster-faults    # 3 项故障
npm.cmd run test:cluster-ui        # 3 项浏览器
npm.cmd run test:cluster-load      # 容量短测
```

功能覆盖：跨网关收发、发送者另一设备、跨节点幂等、一次性票据、群成员撤权、125 条消息三页补齐。

故障覆盖：真实 SIGKILL 网关 B、停 Redis、停 MQ，验证进程隔离、失败闭合、Outbox 重放。

UI 覆盖：原编号重试、真实保存、刷新恢复、390px 布局。

### 22.3 压测

- 主入口：Node 客户端 `frontend/tests/cluster-load.mjs`；
- 另有 Gatling 模块 `loadtest/`（`ChatDeliverySimulation`、`ChatStackSimulation`）；
- 500 连接、50 发送、5 接收、3 账号、100 条/秒、1800 秒；
- 结果写入 `docs/evidence/complete/load-*/result.json`；
- 阶段分析写入 `docs/evidence/performance/`。

### 22.4 证据

`docs/evidence/interview/validation-summary.json` 是总表：

- 132 项 Java；
- 7 项功能；
- 3 项故障；
- 3 项 UI；
- 4 项运维权限；
- 3 项诊断；
- 长测：18 万条保存、90 万次投递完整，P99 571 ms，`LATENCY_TARGET_NOT_MET`。

---

## 23. 一条消息的代码走读

按顺序打开这些文件，就能把主链路串起来：

| 步骤 | 文件 | 看什么 |
| --- | --- | --- |
| 1 | `frontend/src/views/ChatView.vue` | `sendMessage` 生成 `clientMessageId`，加 pending |
| 2 | `frontend/src/api/chat.ts` | STOMP `publish` 到 `/app/chat/send` |
| 3 | `transport/NettyWebSocketServer.java` | 接帧、准入、握手 |
| 4 | `transport/NettyStompConnection.java` | 每连接队列、虚拟线程 |
| 5 | `chat/ChatWebSocketConfig.java` | STOMP 装配、入站/出站执行器 |
| 6 | `chat/ChatSocketAuthorization.java` | 票、Principal、destination 白名单 |
| 7 | `chat/ChatSocketController.java` | 解析请求、回 SAVED |
| 8 | `chat/ChatService.java` | 锁、幂等、限流、序号、消息+Outbox |
| 9 | `chat/ChatMapper.java` | 每条 SQL |
| 10 | `chat/UserSendLimiter.java` + `token-bucket.lua` | 令牌桶 |
| 11 | `outbox/OutboxWorker.java` | 探测、领取、发布 |
| 12 | `outbox/OutboxQueue.java` + `OutboxMapper.java` | 租约、围栏、退避 |
| 13 | `mq/RocketMqTransport.java` | 同步发送、消费、审计 |
| 14 | `outbox/OutboxPublisher.java` | 本机 + 跨网关 |
| 15 | `outbox/LocalMessageDelivery.java` | 成员、订阅、定向 session |
| 16 | `routes/CrossGatewayRelay.java` | 目录、通知、远端校验 |
| 17 | `frontend/src/api/conversationSync.ts` | 去重、排序、缺口补齐 |
| 18 | `frontend/src/api/localCache.ts` | IndexedDB 快照 |
| 19 | `frontend/src/api/deviceAck.ts` | 提交后 ACK |
| 20 | `chat/DeviceSyncService.java` | 代次、批次、ACK |

配套阅读：

- 架构：`docs/multi-gateway.md`
- 缓存/ACK：`docs/cache-flow.md`、`docs/device-ack-flow.md`
- Outbox：`docs/outbox-flow.md`
- MQ：`docs/rocketmq-flow.md`
- 路由：`docs/redis-route-flow.md`
- 可靠性：`docs/reliability-flow.md`
- 性能：`docs/performance-tuning.md`
- 运维：`docs/operations.md`

---

## 24. 常见问题

**Q1：`SAVED` 是不是代表对方收到了？**

不是。`SAVED` 只代表 MySQL 事务已提交。MQ 发布、实时帧到达、本地缓存提交、设备 ACK 是不同状态。

**Q2：`PUBLISHED` 是不是代表消费成功？**

不是。它只代表 RocketMQ 同步发送返回 `SEND_OK` 且状态落库。消费看 `mq_consumption_attempts`。

**Q3：为什么消息和 Outbox 必须同一事务？**

否则会出现“消息存在但永不投递”或“投递了但消息不存在”。同事务是 Outbox 模式的核心。

**Q4：为什么用 `SKIP LOCKED`？**

两个网关同时领取，`SKIP LOCKED` 让它们跳过热行，不互相等待；配合短事务和租约，避免一个慢发布阻塞所有人。

**Q5：租约令牌有什么用？**

防止过期工作者改写结果。`complete`/`fail` 都带 `lease_token` 和 `lease_until > NOW`，过期后影响 0 行。

**Q6：为什么两个网关用同一个消费组？**

一条事件只让一个网关消费，再由它通知其他网关，避免重复消费和重复审计。跨网关通知只带 ID，远端重新查库。

**Q7：Redis Pub/Sub 丢了怎么办？**

靠 MySQL 历史和会话序号补齐。通知只是“唤醒”，不是可靠存储。

**Q8：为什么 WebSocket 不用 Cookie？**

`Path=/api` 让 `/ws` 拿不到 Cookie；长期凭证不该出现在握手；一次性票据 60 秒、单次使用，泄露影响小。

**Q9：为什么发送事务用 `READ_COMMITTED`？**

幂等查询是非锁定读，避免 `JOIN users ... FOR UPDATE` 带来的用户行锁和间隙锁；同会话由 `last_seq` 行锁串行化，跨会话冲突由唯一索引裁决。

**Q10：`joined_seq` 和 `membership_version` 有什么区别？**

`joined_seq` 控制“能看到哪些消息”（新成员看不到入群前）；`membership_version` 控制“缓存是否还有效”（重新加入后旧缓存作废）。

**Q11：为什么设备 ACK 要等 IndexedDB 提交之后？**

先 ACK 再写缓存，如果浏览器崩溃，服务端以为已处理，下次不再补，消息永久缺失。

**Q12：为什么限流 Redis 故障要失败关闭？**

如果退回本地桶，两个网关各有一份额度，实际额度翻倍，等于限流失效。宁可拒绝新发送，也不超发。

**Q13：为什么长测 P99 是 571 ms？**

2026-12-06 长测：500 连接、50 发送、5 接收、100 条/秒、1800 秒；18 万条保存、90 万次投递完整；P50 205、P95 349、P99 571；累计 P99 在后半程上升，约第 27 分钟超过 500。阶段审计：保存到发布尝试 P99 337.8 ms、发布 108.5 ms、保存到消费 446.8 ms、消费处理 126.3 ms。没有把失败改写成通过。

**Q14：怎么重放失败事件？**

先恢复依赖，再：

```powershell
node scripts/cluster-outbox.mjs list
node scripts/cluster-outbox.mjs replay EVENT_ID
```

只接受 `FAILED`，使用原消息和原事件，不新建聊天消息。

**Q15：怎么追踪一条消息？**

```powershell
node scripts/diagnose.mjs trace 123
```

查消息、序号、Outbox、发布/消费审计，不读正文。

**Q16：为什么不用 Kafka / JPA / Actuator？**

Kafka 更重，项目只需要一个消费组和重投；JPA 会隐藏 SQL 和锁，而项目重点是可解释的锁和索引；Actuator 暴露面大，自定义两个接口够用。这些是取舍，不是“别的技术不好”。

---

## 25. 学习路线

建议按“一次真实操作”走，而不是按包读：

1. **HTTP 与登录**
   - 读 `AuthController` → `AuthService` → `AuthRequestFilter`；
   - 用 curl 登录，看 `Set-Cookie`；
   - 停掉会话，看 401。
2. **WebSocket 与票据**
   - 读 `WebSocketTicketController`、`ChatSocketAuthorization`；
   - 浏览器 F12 看 `/api/ws-tickets` 和 `/ws`；
   - 重复使用票据，看被拒绝。
3. **发消息**
   - 读 `ChatService.send`；
   - 用同一 `clientMessageId` 发两次，看只落一条；
   - 改内容再发，看 409。
4. **Outbox**
   - 读 `OutboxWorker`、`OutboxQueue`、`OutboxMapper`；
   - 查 `outbox_events` 状态；
   - 停 MQ，看 `PENDING` 增长，恢复后消失。
5. **跨网关**
   - 两个浏览器分别连 A/B；
   - 读 `CrossGatewayRelay`；
   - 看 `RELAY_SENT`、`RELAY_HANDLED` 日志。
6. **补齐与 ACK**
   - 断网发消息，恢复后看 `sync`；
   - 读 `conversationSync.ts`、`DeviceSyncService`；
   - 查 `device_sync_generations` 的 `ack_seq`。
7. **故障演练**
   - 停网关 B、Redis、MQ；
   - 看 `/api/metrics` 和日志；
   - 记录恢复时间。

每走一步只问三个问题：

```text
谁触发？
经过哪些组件？
改了什么数据 / 失败会怎样？
```

---

## 附录 A：后端类索引

| 类 | 一句话 |
| --- | --- |
| `ChatApplication` | 启动类，开启调度 |
| `AuthController` | 登录/当前用户/退出 |
| `AuthService` | 登录、会话、设备、撤销 |
| `AuthRequestFilter` | `/api/*` 的旧标签页与跨站检查 |
| `SessionMapper` | 会话 SQL |
| `DeviceMapper` | 设备 SQL |
| `UserMapper` | 用户 SQL |
| `PasswordConfig` | BCrypt 12 |
| `HttpOriginProperties` | HTTP 来源白名单 |
| `ApiExceptionHandler` | 统一错误 JSON |
| `AuthException` | 认证异常 |
| `SessionsRevoked` | 会话撤销事件 |
| `DemoAccountInitializer` | 演示账号 |
| `DemoConversationInitializer` | 演示好友/单聊 |
| `ChatController` | 会话/历史/补齐 HTTP |
| `ChatSocketController` | STOMP 发送入口 |
| `ChatService` | 发送事务、历史、补齐 |
| `ChatMapper` | 消息 SQL |
| `ChatDtos` | 消息 DTO |
| `ChatException` | 聊天异常 |
| `ChatWebSocketConfig` | STOMP 装配、执行器 |
| `ChatSocketAuthorization` | 票、Principal、权限、连接索引 |
| `WebSocketTicketController` | 发票据 |
| `WebSocketTicketService` | 票据生成/消费 |
| `WebSocketTicketMapper` | 票据 SQL |
| `UserDirectory` | 用户名/ID 互查 |
| `UserSendLimiter` | Redis 令牌桶 |
| `DeliveryLatencyRecorder` | 发送→ACK 采样 |
| `ChannelDiagnostics` | 队列采样日志 |
| `BoundedChatExecutor` | 出站背压 |
| `ConnectionInboundExecutor` | 入站当前线程执行 |
| `MessageCapacityProperties` | 出站容量 |
| `DeviceSyncController` | 设备同步 HTTP |
| `DeviceSyncService` | 代次/批次/ACK |
| `DeviceSyncMapper` | 同步 SQL |
| `OutboxWorker` | 轮询/领取/发布 |
| `OutboxQueue` | 领取/完成/失败 |
| `OutboxMapper` | Outbox SQL |
| `OutboxPublisher` | 本机 + 跨网关 |
| `LocalMessageDelivery` | 定向推送 |
| `OutboxConfig` | 三个调度器 |
| `OutboxFaults` | 本机故障注入 |
| `RocketMqTransport` | 生产/消费 |
| `MqAudit` | 发布/消费审计 |
| `ConnectionRegistry` | 连接目录 |
| `CrossGatewayRelay` | 网关目录/通知/远端处理 |
| `RedisRouteStore` | Lua 脚本封装 |
| `SharedRedisClient` | 有界 Jedis 池 |
| `NettyWebSocketServer` | Netty 监听/准入/pipeline |
| `NettyWebSocketSession` | Spring 会话适配、写限额 |
| `NettyStompConnection` | 每连接队列/虚拟线程/STOP 哨兵 |
| `WebSocketWriteGuard` | 出站帧/字节兜底 |
| `NettyGatewayProperties` | Netty 配置 |
| `HealthController` | `/api/health` |
| `MetricsController` | `/api/metrics` |
| `OperationsAccess` | 运维 token |
| `PipelineTimings` | 9 阶段耗时 |

---

## 附录 B：接口清单

### HTTP

| 方法 | 路径 | 作用 |
| --- | --- | --- |
| POST | `/api/auth/login` | 登录 |
| GET | `/api/auth/me` | 当前用户 |
| POST | `/api/auth/logout` | 退出 |
| GET | `/api/devices` | 设备列表 |
| POST | `/api/devices/{id}/revoke` | 撤销设备 |
| GET | `/api/users/search?q=` | 搜索用户 |
| GET | `/api/friends` | 好友列表 |
| GET | `/api/friend-requests` | 申请列表 |
| POST | `/api/friend-requests` | 发起申请 |
| POST | `/api/friend-requests/{id}/accept` | 接受 |
| POST | `/api/friend-requests/{id}/reject` | 拒绝 |
| POST | `/api/friends/{friendId}/conversation` | 开通单聊 |
| GET | `/api/conversations` | 会话列表 |
| GET | `/api/conversations/{id}/messages` | 历史 |
| GET | `/api/conversations/{id}/sync` | 补齐 |
| GET | `/api/conversations/{id}/device-sync` | 同步进度 |
| POST | `/api/conversations/{id}/device-sync/initialize` | 初始化代次 |
| GET | `/api/conversations/{id}/device-sync/batch` | 取批次 |
| POST | `/api/conversations/{id}/device-sync/ack` | 确认 |
| POST | `/api/groups` | 建群 |
| GET | `/api/groups/{id}` | 群详情 |
| POST | `/api/groups/{id}/members` | 邀请 |
| DELETE | `/api/groups/{id}/members/{userId}` | 移除 |
| POST | `/api/groups/{id}/leave` | 退群 |
| POST | `/api/groups/{id}/dissolve` | 解散 |
| POST | `/api/ws-tickets` | 一次性票据 |
| GET | `/api/health` | 健康 |
| GET | `/api/metrics` | 指标 |

### WebSocket

| 类型 | 目的地 | 作用 |
| --- | --- | --- |
| SEND | `/app/chat/send` | 发消息 |
| SEND | `/app/chat/ready` | 标记就绪 |
| SUBSCRIBE | `/user/queue/messages` | 实时正文 |
| SUBSCRIBE | `/user/queue/receipts` | SAVED 回执 |
| SUBSCRIBE | `/user/queue/ready` | READY |
| SUBSCRIBE | `/user/queue/errors` | 发送错误 |

---

## 附录 C：名词表

| 名词 | 含义 |
| --- | --- |
| 登录会话 | `login_sessions` 一行，证明“你是谁” |
| 聊天会话 | `conversations` 一行，单聊或群 |
| 连接 | 一条 WebSocket，绑定登录会话和设备 |
| 票据 | 60 秒一次性 WS 凭证 |
| `seq` | 会话内连续消息序号 |
| `joined_seq` | 成员入群时的序号，决定可见起点 |
| `membership_version` | 成员状态版本，决定缓存是否有效 |
| Outbox | 与消息同事务的待发布事件 |
| 租约 | `lease_until + lease_token`，防止过期工作者改写 |
| 代次 | 设备同步的 generation，区分缓存生命周期 |
| 批次 | 服务端发放的连续 seq 区间 |
| ACK | 设备确认已持久化到某个 seq |
| liveness | 进程是否活着 |
| readiness | 依赖是否就绪 |

---

> 这份文档按当前代码整理。若代码变更，优先看代码和 `docs/evidence/` 的最新记录；文档中的端口、线程数、限额以 `deploy/cluster-compose.yaml` 和 `application.properties` 为准。

