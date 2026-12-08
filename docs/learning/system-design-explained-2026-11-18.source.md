# 从零理解聊天系统：功能、设计与实现详解

基于当前工程源码 · 2026 年 11 月 18 日

你可以把这份文档当成一次带着代码的重新开发。我们从“用户要完成什么”出发，一层层推导数据结构、接口、业务规则、数据库操作和异常恢复。这里的开发顺序是为了学习而重排的，不把它说成已经查证的逐日开发历史，也不要求你先背熟框架术语。

这份文档由三部分组成：前面的设计主线解释为什么这样做；后面的 66 项需求附录逐项给出实际代码与验证入口；最后附完整后端文件结构。你不用在几个旧文档之间反复跳转。

阅读时持续问四个问题：这项功能改变了什么数据？谁能改变？操作只完成一半会怎样？用户重试同一操作会怎样？理解这些，比先记住 Redis、Netty 等名字更有帮助。

**代码标记：** 写明“当前源码”的代码块从实际文件连续提取，并标有路径、行号；“教学示意”只用于解释。正文中的用户号、群号和消息号都是示例，不要求你的数据库有相同编号。

**证据范围：** 本轮核对实现并生成文档，不重新运行聊天业务测试或压测。历史测试结论注明对应记录；“测试文件存在”“历史某场景通过”“所有情况都能保证”不是同一回事。源码摘要用于识别这份文档对应哪份代码。

## 01 我们到底要做一个什么系统

### 1.1 从使用过程写需求

先想象你使用这个系统的一天：登录 Alice，搜索 Bob，申请好友；Bob 接受后，两个人进入同一个聊天窗口；Alice 发一句话，Bob 立即收到；刷新网页记录还在。Alice 选择好友创建群，再邀请 Carol；只有 Alice 可以移除成员或解散群。Alice 同时在另一个浏览器登录，两个设备都能接收；其中一端断线，恢复后取回遗漏消息。

这段过程里已经有四种不同问题：身份、关系、消息、运行可靠性。实现时不能只写一个“发送消息”方法，因为每一次发送都依赖“登录是谁”“是否属于会话”“是否允许读取这条消息”等前置条件。

### 1.2 当前完整功能范围

| 功能组 | 当前实现的行为 | 需求附录 |
| --- | --- | --- |
| 登录与 HTTP 身份 | 演示账号登录、格式校验、Cookie、12 小时登录会话、恢复身份、退出、旧页面隔离、POST 来源检查 | R02–R08 |
| 好友 | 账号前缀搜索、关系提示、申请、原编号重试、拒绝/接受、双向关系、单聊复用 | R09–R15 |
| 群聊 | 建群、详情、邀请好友、移除、退出、解散、50 人上限、入群历史边界、成员版本 | R01、R16–R22 |
| 消息 | 当前会话列表、文字发送、服务端身份、成员校验、顺序号、重试幂等、历史游标分页、保存回执 | R23–R30 |
| 页面体验 | 待确认原文、超时未知、原编号重试、独立草稿、旧历史阅读锚点、异步响应隔离 | R31–R33 |
| 补齐 | 连续位置、分页、固定上界、重复合并、首屏最新一页、撤权后中止旧同步 | R34–R37 |
| 本地缓存 | IndexedDB 快照、草稿与待发送、提交后才持久确认、失败降级、跨页清理与墓碑 | R38–R42 |
| 设备 | 不同设备并存、当前设备识别、最近活动、撤销单设备、独立 ACK、缓存代次和批次 | R43–R47 |
| 可靠投递 | 本地事务 Outbox、扫描、短事务领取、租约令牌、退避重试、终态失败、受限发布并发 | R48–R52 |
| MQ 与实时链路 | 发布确认、消费校验、重投、审计、个人队列、多设备出站再鉴权 | R53–R55 |
| 网络保护 | 一次性票据、STOMP 地址限制、就绪握手、Netty 接入、有界队列、慢客户端隔离 | R56–R59 |
| Redis | 按连接登记、所有者比较、TTL、续期、过期筛选、重建、本地候选补全 | R60–R62 |
| 工程 | 单入口代理、Docker 持久化、统一错误、延迟测量、测试与保留失败证据 | R63–R66 |

### 1.3 先定产品边界

当前主要是多个浏览器设备上的文字聊天。没有完整注册、找回密码、删除好友、拉黑、群主转让、群公告、图片文件、语音视频、撤回、全文搜索和用户已读产品流程。多设备协议已经有实现，不代表 Android、iOS 原生客户端已经写完。当前还是单 Java 节点，没有网关之间转发。

这些边界决定开发复杂度。比如只支持文字时，messages.content 足以保存正文；若增加文件，就还要设计上传、文件权限、存储、过期清理等，不能只在前端多放一个按钮。

### 1.4 所有主要技术先用一句人话定位

| 技术 | 先把它理解成什么 | 在本项目实际负责什么 |
| --- | --- | --- |
| Java 21 | 写后端规则的语言和运行环境 | 类、接口、record、异常、线程；Netty 每连接业务处理使用虚拟线程 |
| Maven | Java 项目的依赖和构建工具 | 读取 pom.xml、下载库、编译、运行测试、打包 JAR |
| Spring Boot | 把 Java 服务启动并组织起来的框架 | 自动配置 HTTP 服务、数据库连接、配置绑定及组件创建 |
| Spring MVC / Validation | HTTP 请求接收与输入检查 | Controller 接 JSON、路径和 Cookie，校验参数，返回 JSON |
| Spring 事务 / 调度 / 事件 | 让跨方法工作按约定执行的基础能力 | 数据库提交与回滚、后台扫描、提交后关闭撤销连接 |
| MyBatis | Java 方法与 SQL 之间的桥 | Mapper 注解 SQL、参数绑定、把行转成 Java 数据 |
| MySQL / InnoDB | 长期保存事实并协调并发的数据库 | 用户、权限、消息、序号、Outbox、设备 ACK；事务、行锁与约束 |
| Flyway | 数据库结构的版本记录工具 | 启动时按顺序应用 V1–V8，保存已执行迁移记录 |
| BCrypt / SHA-256 / SecureRandom | 密码比较、摘要和安全随机数工具 | 密码哈希、随机凭证、凭证摘要及幂等请求内容摘要 |
| WebSocket / STOMP | 长连接及其上面的消息约定 | 建立实时连接，订阅个人队列，发送聊天与就绪消息 |
| Netty | 网络接入和帧处理组件 | 8081 实时入口、连接准入、帧限制、输入输出保护 |
| RocketMQ | 在保存和通知之间传递事件的中间件 | 接受 Outbox 发布，异步触发本机实时通知，失败后重投 |
| Redis / Jedis / Lua | 可过期的连接索引、Java 客户端及原子脚本 | 按设备与连接登记候选，续期、删除、重建；不保存业务消息事实 |
| Vue / TypeScript | 写网页界面与页面状态的工具 | 登录、好友、群、设备、消息展示；类型定义和异步状态管理 |
| Vite / npm / Node.js | 前端开发、依赖和打包工具 | 启动 5173 开发页面，构建 dist；Node 也运行验证脚本 |
| IndexedDB / Web Storage | 浏览器内的本地存储 | 消息快照、草稿、待确认、设备键与缓存隔离 |
| Nginx | 浏览器统一入口及转发服务 | 提供页面，把 /api 转 HTTP 端口，把 /ws 转 Netty |
| Docker / Compose | 把各个运行服务组成一套环境 | 镜像、容器、网络、数据卷、配置、资源限制和启动顺序 |
| JUnit / Spring Boot Test | Java 自动化验证工具 | 测试业务规则、真实数据库事务与部分网络/组件行为 |
| Playwright / Gatling | 浏览器验证和负载工具 | 检查真实页面、存储与重连；建立连接、安排发送负载 |

先记住“技术对应哪个问题”，后面再看细节。MyBatis 不负责判断群主；Redis 不负责决定成员权限；RocketMQ 不会自动把消息写进浏览器磁盘。这些业务规则仍由我们写的代码连接起来。

## 02 先把架构的三个不同维度分清

### 2.1 三层是职责，业务包是目录

三层回答“这段代码负责什么”：Controller 接请求；Service 执行业务规则；Mapper 读写数据库。业务包回答“这些文件放在哪里”：好友文件放 friend，群聊文件放 group。

```text
group 包
  GroupController：收到移除请求，确认操作者
      ↓
  GroupService：检查群主、目标和当前状态
      ↓
  GroupMapper：UPDATE conversation_members
      ↓
  MySQL：保存修改
```

这个项目不是没有分层，而是先按功能聚集，再在功能内分工。你熟悉的 controller/service/mapper 三个总目录也可以表达相同调用关系；本次只讲解，不移动业务文件。

### 2.2 部署组件是另一个维度

Controller、Service、Mapper 都在一个 Java 进程里，不是三台服务器。MySQL、Redis、RocketMQ 才是另外运行的服务。Netty 在当前 Java 程序内监听实时端口，HTTP 接口由 Spring Web 应用接收。

```text
浏览器
  └─ Nginx：页面文件、/api 代理、/ws 代理
       ├─ HTTP 8080 → Spring Controller
       └─ WebSocket 8081 → Netty → Spring STOMP
                            同一个 Java 程序
                                  ├─ MySQL：业务、权限、任务、ACK
                                  ├─ Redis：可重建连接索引
                                  └─ RocketMQ：异步事件通知
```

### 2.3 哪些地方不需要硬套三层

后台定时任务不是浏览器请求，入口可以是 OutboxWorker；MQ 通知入口是消费者；连接断开入口是网络回调。这些入口也要执行业务规则与数据库操作，但不需要为了“看起来三层”虚构一个 HTTP Controller。

UserAccount、UserView、ChatDtos 属于数据结构。配置类、过滤器、异常、事件、初始化器属于辅助组件。它们不是额外的第四第五业务层。

### 2.4 你读每个类时先问什么

先看它由谁调用，再看它调用谁。看到 UserMapper 别只想“接口”，要去看 @Select 里的表；看到 Service 别只记方法名，要找 if 和事务；看到 Controller 先确定请求路径、取参数方式和身份来源。

## 03 从 Java main 到后端能接请求

### 3.1 项目依赖从哪里来

backend/pom.xml 是 Maven 配置，声明 Java 21、Spring Boot 3.5.16、MyBatis Starter 3.0.5、RocketMQ Client 5.3.2，以及数据库、校验、WebSocket、Netty、Jedis、Flyway、测试等依赖。版本是当前文件声明，不是建议你追逐的“最新版本”。

Spring Security 在这里主要使用 crypto 密码库，不能因为有 spring-security-crypto 就推断配置了完整的 Spring Security 登录过滤器链。当前身份认证主要由 AuthService、Controller、AuthRequestFilter、STOMP 拦截器和数据库校验共同实现。

### 3.2 启动入口实际做什么

{{SOURCE:application}}

你先理解两句：SpringApplication.run 让 Spring Boot 启动这个应用、建立配置和组件；EnableScheduling 让标有 Scheduled 的维护任务有调度入口。main 不会直接一行行调用所有业务，它先把运行环境搭好，之后请求或后台任务再触发相应方法。

### 3.3 为什么不用自己到处 new

AuthService 的构造方法需要 UserMapper、SessionMapper、PasswordEncoder、DeviceMapper 和事件发布器。Spring 负责提供这些依赖，你在 Controller 构造方法里接收 AuthService。这样对象的连接关系集中在构造依赖里，也便于测试替换部分依赖。

Mapper 是接口，项目里没有手写 UserMapperImpl。MyBatis 生成代理对象：调用接口方法时，按注解 SQL 绑定参数、执行查询、把结果映射回来。不要把“没有实现类”误判为功能还没写。

### 3.4 配置、资源和初始化

application.properties 给出 HTTP 端口、数据库、线程和中间件参数；环境变量可替换地址和密码。application-local.properties 开启本地演示账号初始化；Docker 使用相应环境变量开启演示数据。

Flyway 负责按迁移版本处理数据库结构。DemoAccountInitializer 在开关开启时创建缺失的四个演示用户，不覆盖已有密码；DemoConversationInitializer 随后补齐 Alice/Bob 的双向好友和单聊，复用既有记录。它们是学习环境准备，不是公开注册接口。

### 3.5 初学者读代码时最常卡住的几个词

类是对象的结构和行为定义；构造方法接收对象需要的依赖；接口声明能调用的方法。Mapper 接口由框架生成实现，Service 类则是我们手写规则。record 是适合承载一组数据的 Java 语法，例如 LoginResult 同时带公开用户与内部 token，不等于一张同名数据库表。

DTO 表示传递数据的对象，不一定都以 Dto 结尾。LoginRequest 是输入，UserView 是输出，UserAccount 是内部查询结果。分开它们的直接理由是：用户资料响应不能顺手把 passwordHash 也带给网页。ChatDtos 把多个相关 record 放在同一个类中，不是它们都属于数据库实体。

注解是写在类、方法或参数上的声明，需要相应框架处理才产生效果。RestController 让类成为 HTTP 入口；RequestMapping 与 PostMapping 组合出完整路径；RequestBody 读取 JSON；PathVariable 读取路径中的编号；RequestParam 读取查询参数；Service 标记可被 Spring 创建的业务组件；Transactional 声明事务边界。不要把这些都理解成 Java 编译器自动执行的业务代码。

### 3.6 MyBatis 究竟怎样把一个方法变成一次查询

以 SessionMapper.findUser(hash) 为例：调用者传入字符串；MyBatis 找到 Select 注解里的 SQL；把 #{hash} 作为绑定参数交给数据库驱动；驱动通过连接执行；查询行映射为 UserAccount；调用者拿到对象或 null。参数绑定使值不会简单拼成 SQL 语法，后续新增查询也应沿用这种方式。

Param 为方法参数提供 SQL 中使用的名字。application.properties 的 map-underscore-to-camel-case=true 用于下划线列名到驼峰属性名的映射，例如 password_hash 与 passwordHash。复杂 JOIN 仍需要正确列名和别名，不是开一个选项就能自动推断所有关系。

数据库连接由 DataSource/Hikari 管理复用，不是每次 Mapper 调用都手写 DriverManager。事务内相关 Mapper 使用事务绑定的连接，所以消息插入与 LAST_INSERT_ID() 能对应起来。池大小和等待超时仍是有限资源，虚拟线程数量增加不会自动增加数据库能力。

### 3.7 从源码到 JAR，再到一个 Java 进程

Maven 编译把 .java 变成 .class，测试阶段按所选范围执行测试，打包阶段产出 JAR。Spring Boot 打包插件让应用及依赖可以按启动约定运行。target 是输出目录，修改 target 中的副本不能替代修改 src 中的源码；普通重新构建也可能覆盖产物。

依赖本身带来的自动配置与我们的代码要分开：框架提供接请求、事务等机制；“只有群主能移除成员”“同号改正文报冲突”必须是 GroupService、ChatService 中具体写出来的规则。只看 pom.xml 不能知道这些规则已经实现。

## 04 数据设计：先理解“谁、哪次登录、哪个聊天”

### 4.1 为什么用户表和登录表要分开

users 代表用户本人，即使退出登录用户仍存在。login_sessions 代表一次可到期、可撤销的登录凭证。一个用户可以有多个登录实例，不能在 users 上只放一个 token 就覆盖所有端。

devices 表代表浏览器设备登记。一个设备可以先后产生多次登录；deviceId、loginId、token 的职责不同。浏览器设备键来自本地存储，不是硬件不可伪造标识。

| 名称 | 代表什么 | 可以当凭证吗 |
| --- | --- | --- |
| userId | 一个账号对应的用户 | 不可以 |
| clientDeviceKey | 浏览器保存的设备键 | 不可以 |
| deviceId | 后端登记的设备 | 不可以 |
| loginId | 一次页面登录实例的公开编号 | 不可以 |
| token | 浏览器 Cookie 中随机凭证 | 需要服务端核验才有效 |
| token_hash | 数据库存的凭证摘要 | 不直接发给前端作为公开资料 |

### 4.2 为什么单聊和群聊共用 conversations

两种聊天都需要会话成员、历史、消息顺序和补齐。把共同部分放 conversations 和 conversation_members，可以复用 ChatService、历史 SQL、缓存及 ACK。

DIRECT 用 direct_pair_key 标识排序后的两人组合；GROUP 用 group_name、owner_id、创建请求号等字段。并不是给所有会话强行找一个 partner：群聊的标题与群主字段有自己的含义。

### 4.3 成员不是一个简单的“用户号列表”

conversation_members 至少承载：conversation_id、user_id、role、status、joined_seq、membership_version。role 表示 OWNER/MEMBER；status 表示 ACTIVE/LEFT/REMOVED；joined_seq 限制历史起点；membership_version 区分前后两次成员身份。

保留状态行有实际用途：重复退出能知道对方曾是成员；重新加入能增加版本；旧消息还保留所属会话；测试可以核对撤权后访问被拒绝。物理删除用户不是移除成员。

### 4.4 数据关系的教学示意

```text
users ──< devices ──< login_sessions
users ──< friend_requests（申请者/接收者）
users ──< friendships >── users
users ──< conversation_members >── conversations
conversations ──< messages ── outbox_events
devices / users / conversations ──< device_sync_generations
device_sync_generations ──< device_sync_batches
outbox_events ──< mq_publication_attempts / mq_consumption_attempts
```

“──<”表示一条记录可能关联多条；这是帮助理解关系的简图，不逐一展示全部外键和索引。字段及约束以 migration SQL 为准。

### 4.5 当前全部 14 张业务与协议表分别存什么

| 表 | 存的一条记录是什么 | 为什么单独存 |
| --- | --- | --- |
| users | 一个账号及密码哈希、昵称 | 用户存在不依赖是否登录 |
| login_sessions | 一次凭证及有效期、撤销和设备关联 | 同用户多次登录分别管理 |
| websocket_tickets | 一张短期一次性实时连接票据 | 实时认证不反复使用长期 Cookie 原值 |
| devices | 一个用户登记的浏览器设备 | 同一用户不同设备分别撤销与同步 |
| friend_requests | 一次好友申请和最终决定 | 保留申请过程及原请求重试身份 |
| friendships | 一条有方向的好友关系 | 接受时写双向，查询本人好友方便 |
| conversations | 一个单聊或群及最后序号 | 统一消息容器，协调序号与群状态 |
| conversation_members | 某用户在某会话的成员状态 | 承载权限、角色、加入边界与版本 |
| messages | 一条已经保存的消息 | 事实正文、会话序号和幂等身份 |
| device_sync_generations | 某设备某会话的当前缓存代次与 ACK | 本地重建后隔离旧进度 |
| device_sync_batches | 一个代次发出的消息范围批次 | ACK 必须对应服务器实际发放范围 |
| outbox_events | 一条消息需要发布的通知任务 | 保存与通知之间可恢复的持久桥梁 |
| mq_publication_attempts | 一次 MQ 发布尝试的审计 | 保留状态变化与重复发送证据 |
| mq_consumption_attempts | 一次 MQ 消费尝试的审计 | 区分重复消费、异常与准备返回成功 |

此外 Flyway 管理自己的迁移历史表，它不是聊天业务表。上表字段来自多次迁移后的设计：例如 devices 在 V5 才引入，不能只运行 V1 就期待登录最终实现所需的字段齐全。

## 05 数据库技术点：主键、唯一约束、索引、迁移

### 5.1 三类约束分别防什么

主键给行一个身份；外键限制关联的记录存在；唯一约束表达“这种业务身份只能有一条”。例如 username 唯一、两人单聊组合唯一、发送者与客户端消息号唯一。Service 提前检查用于给出可读结果，唯一约束继续保护并发交错。

### 5.2 关键索引的用途

| 约束或索引 | 设计目的 |
| --- | --- |
| users.username 唯一 | 账号不能重名，支持账号查找 |
| conversations.direct_pair_key 唯一 | 同一对人复用一个单聊 |
| messages(conversation_id,seq) 唯一 | 同一会话内消息位置不重复 |
| messages(sender_id,client_message_id) 唯一 | 同一发送请求不重复保存 |
| messages(conversation_id,seq DESC) | 按某会话的历史位置取一页 |
| friend_requests(from_user_id,client_request_id) 唯一 | 原编号好友申请重试 |
| friend_requests.pending_pair_key 唯一 | 同一对人最多一个待处理申请 |
| conversations(owner_id,client_create_id) 唯一 | 原编号建群重试 |
| outbox_events.message_id 唯一 | 每条新消息对应一个投递事件 |
| device_sync_batches(generation,from_seq,to_seq) 唯一 | 同一代次同一范围复用批次身份 |

### 5.3 为什么不用“先查没有再插入”就结束

两个请求可以都查到没有，再同时插入。项目按业务需要使用用户/会话行锁串行某些决策，并用唯一约束兜底。不要把某一个 if 误认为完整并发控制，也不要声称任意冲突都会自动转成相同的漂亮错误码。

### 5.4 Flyway 的作用

V1 最初创建用户与登录，V2 加消息，V3 加好友，V4 扩展群，V5 加设备，V6 加 ACK，V7 加 Outbox，V8 加 MQ。迁移是可追溯的演进，不是启动时随意清空再建库。当前 Outbox 保留 LEGACY_SOCKET/COMPLETED 的旧语义，新 MQ 路径使用 PUBLISHED；不能把旧状态一律改读成 MQ 已发布。

## 06 事务和行锁：为什么一个方法中几条 SQL 要一起考虑

### 6.1 用接受好友理解事务

接受申请要写 A→B、B→A，再把申请改 ACCEPTED。若只写成功第一条，双方页面就会不一致。事务让这一组数据库操作提交或回滚，不能只给某一个 INSERT 单独保护。

### 6.2 当前 Transactional 实际从哪里生效

Spring 默认代理事务处理外部经代理进入的方法。当前 ChatSocketController 调用 ChatService.sendAuthenticated，这个外层方法已标 Transactional；其内部调用 send 的 SQL 仍在外层事务里。不能错误理解成“内部 self 调用不会新增代理，所以 send 里面完全没有事务”，也不能期待内部注解自动另开一份事务。

默认回滚规则还与异常类型有关。当前业务异常是运行时异常，数据库异常也会使事务失败；不要泛化成捕获后忽略任何异常仍必定回滚。参见文末 Spring 官方说明。

### 6.3 行锁让谁先谁后

同一会话分配 seq 时 SELECT ... FOR UPDATE 锁住会话行，后来的发送等前者结束。群移除、历史、补齐、ACK 等关键路径也锁这个会话行，使权限边界不在“检查之后、写入之前”无保护地变化。

好友操作按用户号从小到大锁双方，减少双方反向申请时的交叉等待。重复进入单聊和重复建群摘要不再额外反向锁会话行，已有回归测试针对与 ACK 的锁等待。全项目所有 SQL 并不是一条简单总锁序能概括；修改时要检查调用链、外键锁和事务范围。

### 6.4 正确性与吞吐的取舍

锁让序号和权限容易说明，但一个热点会话会竞争同一行。当前容量测试失败后，锁等待、重复鉴权、设备 ACK 请求、空 Outbox 轮询等都是待测项。没有隔离测量，不能断言某条 SQL 就是唯一根因。把队列改成无限也不会提高实际数据库处理速度。

## 07 登录：从表单到 Cookie，一步不跳

### 7.1 前端究竟提交什么

App.vue 的 submitLogin 读取 username/password；api/auth.ts 生成或复用 clientDeviceKey，附浏览器设备名称，POST /api/auth/login。前端清空已使用的密码输入，不把密码写入本地消息缓存。

### 7.2 Controller 只负责哪部分

{{SOURCE:login-controller}}

RequestBody 把 JSON 转成 LoginRequest；Valid 触发必填与格式校验；CookieValue 取旧凭证。Controller 调用 auth.login，然后在响应设置 Cookie，返回 UserView。它没有在这个方法里手写 SQL 或 BCrypt 判断。

### 7.3 Service 的完整决策

{{SOURCE:login-service}}

1. 密码 UTF-8 编码最多 72 字节，中文/表情可能多字节。
2. 查 username 得 UserAccount，包含内部 passwordHash。
3. BCrypt.matches 比较输入与哈希；未知账号也跑 dummyHash 比较，缩小耗时差异。
4. 失败统一“账号或密码错误”，不在错误文案区分用户是否存在。
5. SecureRandom 生成 32 字节 token，编码为 43 字符 Base64URL。
6. 登记 (userId,clientDeviceKey) 设备，取得 deviceId。
7. 撤销该设备旧 sessions；如果当前 Cookie 是有效格式的旧 token，也清理对应旧会话并发撤销事件。
8. 保存新 token 的 SHA-256、用户、12 小时到期和设备，生成新的公开 loginId。
9. 返回内部 LoginResult(user,token)，由 Controller 分别处理公开资料和 Cookie。

### 7.4 为什么密码和 token 用不同方式处理

BCrypt 用于密码哈希比较，重点是增加猜测成本；SHA-256 在这里用于已经高随机性的 token 摘要，也用于请求内容摘要。两者都不是把原文“加密后随时解密回来”。数据库里拿到 password_hash 和 token_hash，不应被当成普通页面资料返回。

Cookie 当前 HttpOnly、SameSite=Strict、Path=/api、本地 12 小时，没有设置 Secure。HttpOnly 限制脚本直接读取 Cookie，不代表网页没有任何脚本注入风险；本地 HTTP 配置不能直接当公网 HTTPS 配置完成。

## 08 每次请求如何知道“我是谁”，以及异常怎样回到页面

### 8.1 登录一次之后发生什么

浏览器访问同站点 /api 自动按 Cookie 规则带 token。AuthService.currentUser 将 token 摘要后通过 SessionMapper.findUser 查用户，SQL 同时验证会话未过期、未撤销、关联设备未撤销且属于同一用户。用户号从这里得出，不是相信请求体的 me。

{{SOURCE:session-lookup}}

### 8.2 恢复页面要先核对服务器

App.vue 先 GET /api/auth/me。成功后设置 loginScope；没有登录则清旧范围；网络错误则显示恢复失败，暂不展示持久缓存。ChatView 再取当前会话与成员版本，通过之后才恢复 IndexedDB。这个顺序会牺牲完全离线冷启动，但减少旧身份与旧成员数据误展示。

### 8.3 过滤器的范围

AuthRequestFilter 给 /api 响应加 no-store。请求带 X-Chat-Login 时与 Cookie 对应的 browser_state_id 比较，防旧标签无声借用新登录。对于 POST，再检查 X-Requested-With=fetch 和允许 Origin；DELETE 不走这个 POST 分支，不能把这段说成所有写操作完全相同的来源校验。

X-Chat-Login 是公开页面实例编号，不能替代 Cookie。缺少这个可选头也不意味着无须登录，业务 Controller 仍取真实身份。

### 8.4 失败有几类

| 状态 | 本项目典型含义 | 用户怎样处理 |
| --- | --- | --- |
| 400 | 参数、消息、游标或 ACK 范围无效 | 修正输入或重建协议状态 |
| 401 | 没登录、凭证失效、页面身份已变化 | 重新登录 |
| 403 | 当前成员非群主、非好友、来源/地址不允许 | 不能直接靠重试获得权限 |
| 404 | 资源不存在或当前用户无权访问 | 移除旧入口、重新确认权限 |
| 409 | 原编号改内容、成员版本/缓存代次变化等 | 按错误类型处理，不能盲目换号 |
| 503 | HTTP 数据库服务不可用 | 恢复服务后核对原操作结果 |

ApiExceptionHandler 把异常变成 code/message/traceId。数据库错误不把原始 SQL、连接凭据发给前端。STOMP 有单独 ChatError 响应分支，不是所有错误都经 HTTP ControllerAdvice。

## 09 好友：从查人到成为好友，再到建立单聊

### 9.1 搜索是账号前缀匹配

FriendService.search 接受 1–32 位字母、数字、下划线，trim 后处理；SQL 排除自己、LIKE 前缀、最多 20 人。下划线先转 !_，因为 LIKE 的 _ 原本有通配含义。返回状态 NONE/FRIEND/OUTGOING/INCOMING，页面据此显示按钮。

### 9.2 申请为什么也需要请求号

点击申请可能已写库但响应丢了。浏览器保留 clientRequestId，原编号重试返回旧申请，不创建第二个；同编号改目标报冲突。锁双方用户时同时拒绝自己、非正数号和不存在用户。

若已经是好友，提示可聊天；若这一对已有 PENDING，提示等待或去处理收到的申请。反向同时申请不会自动同意。

### 9.3 数据库怎么限制双向待处理重复

pending_pair_key 是生成列：仅 PENDING 时生成 minUser:maxUser，否则 NULL；唯一约束让 A→B 与 B→A 共用同一个待处理身份。拒绝后可以新编号再申请，旧编号重试仍返回旧拒绝结果。

### 9.4 接受或拒绝的所有规则

先查接收者是否 me，再锁双方与申请重新核对；不是收件人就拒绝。PENDING 才能首次决策；同决定重试复用；已接受再拒绝或反过来冲突。接受在一个事务写双向 friendship 和申请终态，拒绝只写终态。

### 9.5 会话只建一次

openDirect 要求双向 friendship 都存在。用排序 pairKey 找已存在 DIRECT，没有才写 conversations 和两个成员。相反方向打开仍是同一个会话；已有会话摘要查询不再持用户锁反向取会话写锁。

页面好友资料每 5 秒刷新，可手动刷新；申请待确认参数在 sessionStorage 保留。这里的 5 秒刷新不等于消息每 5 秒收取，消息走实时通道。

## 10 群：把每条产品规则对应到一个数据决定

### 10.1 建群输入与事务

名字 trim 后非空、最多 60 个 UTF-16 单元、无控制字符；选择 1–49 名好友，不允许选择自己，TreeSet 去重排序，群主自动加入。原始输入超过 49 即拒绝，不是先去重再无限放宽。

同一创建者锁用户后，按 clientRequestId 找旧群。群名加规范化成员集合做哈希；相同请求同内容返回原群；同编号改内容冲突；已解散原群不能用原编号恢复。允许不同编号创建同名群。

### 10.2 权限先判断当前成员，再判断群主

requireMember 锁群并确认群 ACTIVE、本人 ACTIVE；requireOwner 再比较 ownerId。不是群主但仍在群内，邀请/移除返回 GROUP_OWNER_REQUIRED。外人、离退群或解散群通常走找不到/无权访问。

移除时不能目标等于群主；目标关系存在则改 REMOVED，未知目标不更新。退出时群主不能直接退出，普通关系 ACTIVE 改 LEFT。解散只有 ownerId 能执行，改群 DISSOLVED，重复群主解散可复用终态。各接口错误码并非完全相同。

### 10.3 邀请与 50 人上限

群主只可邀请自己的双向好友；非 ACTIVE 目标才检查人数和 join；已经在群重复邀请不重置起点。人数检查与加入都在锁群事务内，避免并发各自看到 49 后超员。

### 10.4 新成员为什么不能看旧消息

假设当前 last_seq=100，join 设置 joined_seq=101；读取、补齐、实时投递都要求 seq≥101。重入 upsert 更新起点并 membership_version+1。旧请求版本不等于新版本就冲突，旧草稿、缓存、ACK 也分别按版本隔离。

### 10.5 为什么删除状态就能影响整个链路

消息服务、历史 SQL、补齐、ACK、广播候选、最终出站都检查当前有效成员/群状态。这些入口共同遵守一条权限规则，移除不只影响群详情列表。仍需考虑已授权并已经到达客户端的数据不能靠之后撤权从所有外部副本收回；当前撤权重点是后续服务端访问和本项目缓存清理。

R01 附录完整展示按钮、DELETE 接口、真实 me、requireOwner、UPDATE、错误映射及权限测试。

## 11 会话与消息：先看正常发送的全部步骤

### 11.1 同一个“发送”有 HTTP 和实时两种入口职责

ChatController 提供会话、历史、补齐的 HTTP 查询；当前发送通过 STOMP /app/chat/send 到 ChatSocketController，而不是虚构 POST /api/messages。请求只有 conversationId、clientMessageId、content；发送者由认证 Principal 决定。

### 11.2 三个消息编号不要混

| 编号 | 生成时机 | 保证什么 |
| --- | --- | --- |
| clientMessageId | 浏览器发送前 | 标识同一次逻辑发送，重试不换 |
| messageId | 数据库插入后 | 全局业务消息身份，用于引用和接收合并 |
| seq | 某会话事务分配 | 该会话顺序位置，历史和补齐边界 |

全局消息 id 在不同会话交错，有间隔正常；不能靠 id 连续来判断某个群漏消息。Java BIGINT 对前端以字符串返回，计算序号使用 BigInt。

### 11.3 发送逐步执行

1. Netty 收完整文本帧，进入该连接有界队列。
2. Spring STOMP 验证登录、允许的目的地址与 Principal。
3. Controller 从 Principal 找用户，解析 conversationId，再调用 sendAuthenticated。
4. sendAuthenticated 锁登录会话，确认仍有效且与 SocketUser.userId 一致，避免排队旧连接在撤销后继续保存。
5. send 检查正文非空白、长度≤2000、客户端号符合当前 36 字符宽松格式。
6. 锁会话，确认本人有效成员，计算请求正文与会话的哈希。
7. 原编号已存在就检查内容、会话和当前可见性，相同返回旧消息。
8. 新发送 last_seq+1，更新会话，插入 messages。
9. 同事务插 outbox_events，提交后返回 SAVED 回执。

### 11.4 正常保存的核心源码

{{SOURCE:message-save}}

lastInsertedId 用当前数据库连接取得刚插入消息的 id。这个逻辑与事务/连接相关，不能随意拆到另一个异步线程再取“最后插入号”。latency.saved 只登记测量状态，不是另一份业务消息存储。

## 12 幂等：不要把网络超时当成“肯定失败”

### 12.1 一个真实的歧义

浏览器发“你好”，MySQL 已提交，但 SAVED 回执没到。浏览器无法仅凭超时区分“没保存”和“保存了但回执丢失”。所以页面写“结果未知”，保留原文与原编号，让后端核对。

### 12.2 同编号三种情况

| 重试输入 | 服务端结果 | 原因 |
| --- | --- | --- |
| 同发送者、同号、同会话、同正文 | 原 messageId/seq | 同一个逻辑操作 |
| 同发送者、同号、不同正文 | 409 | 不允许一个编号代表两份内容 |
| 同发送者、同号、不同会话 | 409 | 不允许拿旧号投到另一个聊天 |

重复返回前还检查原消息当前是否可读。已被移除再重新加入，不能拿旧编号绕过入群历史边界。数据库唯一约束覆盖 (sender_id,client_message_id)，不是只在某个 Java Map 中记住。

### 12.3 前端如何保存可重试对象

ChatView.sendMessage 建 UUID，把正文和所属成员版本存入 outgoing，尝试 persist 后再 transmit。发送 8 秒没有匹配确认变 unknown，publish 抛错也保守未知。只有匹配 SAVED 或通过补齐见到对应消息才能确认。

明确权限错误与参数错误通常不直接重试；DATABASE_UNAVAILABLE 可原号重试。身份失效的原文保留在失效待确认区域供用户查看，不自动塞进新成员身份重发。用户主动编辑为新消息才是新操作。

### 12.4 幂等的边界

这里实现重复发送不重复保存，重复接收合并。它不是跨 MySQL、MQ、网络、所有客户端的恰好一次协议。MQ 发布确认丢失仍可能重投；客户端需容忍重复帧。这一点也符合 RocketMQ 官方对业务去重的要求，见官方资料索引。

## 13 历史分页：为什么用 beforeSeq，不用第 1000 页

### 13.1 一次请求取什么

GET /api/conversations/{id}/messages 默认 limit=50，可带 beforeSeq。Service 锁会话确定权限与快照，查有效成员版本与起点；SQL 用 conversation_id 和 seq<beforeSeq，按 seq DESC 限量取 limit+1。

多取一条只为判断 hasMore，本页最多返回 limit 条，再排成 ASC 供界面从旧到新显示。下一页边界是本页最早 seq。没有更早记录就 nextBeforeSeq=null。requestedLimit 夹在 1–100。

### 13.2 用数字推一遍

当前有 1–130，最新页取得 81–130；下一次 beforeSeq=81，取 31–80；再 beforeSeq=31，取 1–30。此时新增 131–140，不改变 “seq<81” 的含义。相比按 OFFSET 跳过行，这个边界直接表达消息位置。

### 13.3 历史查询不是只看 messages

SQL JOIN 当前成员和会话，要求 ACTIVE 且 m.seq≥joined_seq。即使给一个很大的 beforeSeq，也不会拿到新成员入群前的历史。历史和补齐两个方向都需要这个限制。

### 13.4 滚动位置与异步切换

前端 loadOlder 记录 selectionVersion，响应到达时确认仍是同一会话；捕获当前可见消息锚点，合并后 nextTick 等 DOM 完成，再按锚点偏移修正 scrollTop。用户阅读旧消息时新消息不应强制抢回底部；页面在底部时才跟随相关更新。

这些行为不是分页 SQL 自动提供的，是 ChatView 单独管理的界面状态。

## 14 实时连接：HTTP、WebSocket、STOMP、Netty 各做什么

### 14.1 四个概念不能互换

HTTP 用于登录、查列表、历史、补齐等请求响应。WebSocket 提供持续双向网络连接。STOMP 规定连接、订阅、发送及目的地址。Netty 是本项目处理网络接入和帧的 Java 组件，再适配给 Spring STOMP。

登录走 HTTP，发送聊天走实时 STOMP，断线补齐走 HTTP。把其中任何一种说成完全替代另外两种都不符合当前代码。

### 14.2 为什么不是拿一个 userId 直接连接

网页登录后 POST /api/ws-tickets，后端核对 Cookie 生成 60 秒一次性随机票据，只存摘要。CONNECT 的 x-chat-ticket 携带票据；消费时锁未过期行并删除，之后查关联登录仍有效。

票据不是放 URL 查询串的长期 token。票据删除与实时连接之后的建立也不是横跨两者的一个原子操作；连接失败需要再申请。旧票据重放会失败。

### 14.3 只允许自己的目的地址

SEND 只允许 /app/chat/send、/app/chat/ready。SUBSCRIBE 只允许 /user/queue/messages、receipts、errors、ready。用户不能自选 /topic/all 获取全站消息。

Spring 的 /user 路由根据已认证 Principal 寻找该用户的连接；多个设备同用户名可能都被投递，因此每个 session 出站仍要再查自己的登录有效性。

### 14.4 “连接了”为什么还要 READY

WebSocket 建立或 STOMP CONNECTED 不代表四个订阅都已经生效。前端先订全部个人队列，再 SEND ready，服务端回 READY 后才把状态设 connected 并启动补齐，减少刚连接时错过推送的窗口。

心跳用于发现失联，重连延迟 2 秒、连接超时 5 秒、心跳参数 10 秒，具体是当前前端配置。重连每次申请新票据。

## 15 Netty：队列、虚拟线程、慢客户端为什么要分开设计

### 15.1 共享 I/O 线程只处理网络工作

Netty 使用少量接入/事件线程。如果在这些共享线程执行慢 SQL，会拖累其他连接。本项目握手后创建 NettyStompConnection，用每连接一个 Java 21 虚拟线程顺序取帧交给 Spring；它仍可能等待数据库，但不会直接占住共享 Netty I/O 线程跑业务。

虚拟线程不等于数据库无限并发，连接数、数据库池、行锁、CPU 都仍有限。当前每连接的顺序是输入处理顺序，出站消息到达不承诺完整同序，客户端靠 seq 重排与补齐。

### 15.2 输入和输出不是同一个积压

| 边界 | 默认限制或行为 | 目的 |
| --- | --- | --- |
| 总接入 | 512，包含未鉴权连接 | 未登录客户端也消耗资源 |
| 握手/认证 | 10 秒 | 不让只占连接不完成认证者长期驻留 |
| 单帧/聚合消息 | 64KiB | 限制大帧资源占用 |
| 每连接输入 | 256 帧及 256KiB 字节边界 | 业务处理不过来时不无限堆积 |
| Spring 出站 | 4 线程、200 排队任务 | 限制共享输出任务积压 |
| 每连接输出 | 帧、字节、writable 多项限制 | 不读客户端单独隔离 |
| 写超时 | 10 秒 | 小于容量上限但一直不完成的写也退出 |
| 关闭后强制断开 | 约 1 秒超时回退 | Close 帧被积压时释放连接 |

正文 2000 字符是业务规则，64KiB 是网络规则，两者不是相同长度单位。

### 15.3 两层输出保护

NettyWebSocketSession 为 Spring 主动发送记 pendingFrames/pendingBytes，完成回调释放；WebSocketWriteGuard 在 Netty 帧编码前统一限制，也覆盖协议自动 Pong/Close 等控制帧。只保护业务 TextMessage 会漏掉控制回复积压。

超过上限关闭异常连接，不表示这条消息从数据库删除；正常设备继续收，断开设备恢复后补齐。关闭是保护策略，不是容量目标达成。

### 15.4 共享队列满时怎么办

BoundedChatExecutor 的拒绝策略让提交者执行任务，形成反压，并计 callerRuns；不是悄悄丢弃，也不是无限扩展队列。提交者可能更慢，因此仍要测量吞吐。当前使用连接虚拟线程完成入站，不启用框架另一个无限会话排序队列。

## 16 可靠投递：为什么同事务还要写 Outbox

### 16.1 直接“保存后立即推送”的缺口

如果先保存后推送，保存成功到推送开始之间进程可能退出。若先推送后保存，用户可能看到一条最终没保存的消息。MySQL 与网络发送不能靠一个普通数据库事务同时原子提交。

### 16.2 Outbox 的核心决定

{{SOURCE:outbox-insert}}

messages 和 outbox_events 在同一个 MySQL 事务提交。事件相当于持久的“这条消息还要通知出去”任务。事件插入失败，已经插的消息与 seq 一起回滚。事务外的后台扫描能在重启后继续找任务。

### 16.3 领取、执行、回写三段

1. OutboxQueue.claim 短事务查一条可处理事件，用 FOR UPDATE SKIP LOCKED 跳过其他线程已锁行。
2. 写 PROCESSING、attempts+1、随机 lease_token 和 lease_until；提交后结束数据库领取锁。
3. OutboxWorker 在事务外发 MQ，拿到结果后按令牌与未到期条件更新 PUBLISHED 或重试状态。

SKIP LOCKED 适合这种多工人取队列任务，不应用来跳过聊天历史里被锁的消息，后者会误造“漏消息”的视图。参见文末 MySQL 官方说明。

### 16.4 租约为什么还需要随机令牌

A 的租约到期，B 重新领取后，A 迟到的结果不能覆盖 B。UPDATE 同时匹配 eventId、PROCESSING、token 和 lease_until，旧持有者更新 0 行。它约束状态回写，不能取消所有已经在网络里的旧发送，因此仍允许通知重复。

### 16.5 重试、终态和人工重放

默认最多尝试 5 次，基础 1 秒指数退避，最大延迟 30 秒；最后一次中断租约到期也能转 FAILED。FAILED 保留状态和错误，不会无限自动回到 pending。scripts/outbox.mjs 有显式检查/重放操作，重放改变任务调度，不重新插业务消息。

默认 4 个发布线程配 SynchronousQueue，忙时不提前领取任务排本地队列，避免租约等待期间耗尽；poll 默认 25ms，每个 drain 最多处理 20 项。这些参数是边界设置，不是跑过指定 QPS 的证据。

## 17 RocketMQ：通知发布、消费、审计与重复传播

### 17.1 为什么只发送编号

Envelope 包含 version、eventId、messageId。消费者按它找到真实 MySQL 记录，避免把队列正文当成绕过数据库权限的另一套事实。MQ message key 包含 outbox 编号便于关联，不会自动给全业务实现去重。

### 17.2 发布端的确认含义

DefaultMQProducer 同步 send，超时 2500ms，SDK 内部发送重试设为 0，由 Outbox 统一重试。仅 SEND_OK 才认为发布可回写 PUBLISHED，结果未知保留可重试状态。

setWaitStoreMsgOK 是发送请求配置；具体 Broker 持久性仍取决于本地 Broker 配置，不能由这个方法名就宣称跨节点高可用或断电绝不丢。当前单机 Broker 有持久卷，但不是复制集。

### 17.3 消费端真正做什么

校验 Envelope 版本与事件/messageId 对应关系，确认 deliveryMode=ROCKETMQ，再查消息；按当前有效在线用户计算接收集合，提交到个人队列。未知旧事件直接忽略，不从任意旧队列数据恢复不存在的业务记录。

失败返回 RECONSUME_LATER，设置重试级别；当前消费者 4 线程、每批 1 条、maxReconsume=2。监听器是并发消费，不依赖 MQ 到达顺序保证聊天顺序，最终使用 seq。

### 17.4 三种证据不能混

PUBLISHED 说明同步发布确认写回；RETURN_SUCCESS 审计说明准备向消费者 SDK 返回成功；设备 ACK 是另一个数据库事务的结果。要证明 Broker 消费确认还要看 offset 与重投，不能仅凭 Java 日志的一句成功。

MqAudit 为每次发布与消费尝试独立留痕，使用 JdbcTemplate 参数化 SQL，而非所有地方都强制走 Mapper。不能把“以前见过这个事件”当作永远跳过后续重投的理由。

### 17.5 为何当前不能直接多开几个 Java 就叫集群

当前是一个 Java 节点、一个 CLUSTERING 消费组；组内多实例会分担消费，但一个实例不一定持有另一个实例的目标 socket。没有跨网关转发协议，多开节点可能让消费与连接分离。Redis 记录 nodeId 还不足以完成这部分。

## 18 广播与权限：检查一次为什么不够

### 18.1 用一个时间差理解问题

广播开始时 Bob 还在群，消息进入输出队列；真正处理到 Bob 的连接前，群主把他移除了。如果只用最初那份收件人名单，旧消息仍可能被发出。

### 18.2 当前两阶段检查

authorizedOnlineUsers 结合路由候选、本地 socket、有效登录与 canRead 生成不重复用户名集合；用户多设备不重复做完整用户级广播。然后 outbound 根据每个实际 session 查自己的登录和消息可读性。

ChatWebSocketConfig 在出站 preSend 和 beforeHandle 都调用 outbound，后者处理排队期间状态变化。保存回执同样检查 messageId 的可见性，而不仅消息正文推送。

### 18.3 被撤销设备怎样退出

AuthService.revokeDevice 锁本人设备、标 revoked、撤销 sessions，发布 SessionsRevoked。事务提交后监听器尝试关闭这些 session 的连接；即便关闭失败，后续入站/出站数据库校验仍会拒绝。

事件只针对本进程连接，不能推断已经实现跨 JVM 撤销事件传播。设备列表 ACTIVE 表示有有效登录，不是精确 socket 在线标志。

### 18.4 权限的实际时点

查询和更新通过行锁建立关键事务时点；输出检查是实际处理前的再次判断，并非把撤销和最终 TCP 字节传输变成同一个原子操作。理解这条边界，才能避免宣称“撤销瞬间全世界所有副本都消失”。

## 19 断线补齐：把实时通知当作加速，把数据库当作恢复依据

### 19.1 补齐的起点必须连续

本地已连续有 1–100，先收到 105，不代表 101–104 已有。前端按消息 id 去重，seq 排序，cursor 只在 next+1 存在时前移。因此最大序号、最后展示序号和连续位置不同。

{{SOURCE:merge}}

### 19.2 afterSeq 与 throughSeq

断线后本地 cursor=100，服务器 last=180。首轮 after=100 捕获 through=180，取 101–150，再用 after=150、through=180 取剩下。新来的 181 不会让本轮终点一直增长；之后再补下一轮。

SQL 每页查有效成员及版本，范围 seq>start 且 seq≤upper，最大 100/页。after 不能负数或超过当前 last；upper 不能小于 after 或大于当前 last。权限变化不能只靠旧游标继续查。

### 19.3 首屏为什么只取最新 50 条

没有缓存时先请求历史最新页，服务器返回同一事务下的 snapshotSeq 和成员版本，前端用这页建立 baseline 与 cursor。更早历史是有意未下载，由 beforeSeq 按需读取。补齐是恢复基线之后的缺口，不意味着新设备自动把所有远古历史存完。

### 19.4 多会话与异步响应

ConversationSync 每会话维护缓存，防一个会话补齐污染另一个。旧缓存 remove 时 abort；版本变化重建；401/404 清旧入口；MEMBERSHIP_CHANGED 触发重新获取会话。失败保留已确认位置并允许重试，不直接抬高 cursor 掩盖缺口。

实时 READY 后对所有有效会话触发补齐，非当前可见会话也能逐步恢复；HTTP 与实时帧交错通过合并去重处理。

## 20 浏览器缓存：内存、sessionStorage、IndexedDB 各做什么

### 20.1 三种存储的差别

| 位置 | 本项目用途 | 能证明什么 |
| --- | --- | --- |
| Vue/ConversationSync 内存 | 当前页面显示、消息合并、同步状态 | 页面当前持有，不等于落盘 |
| sessionStorage | 当前标签的草稿、待确认操作恢复 | 标签范围暂存，可能不可用 |
| IndexedDB | 消息快照、连续游标、草稿、待确认、范围状态 | 成功事务完成后的本地持久状态 |

localStorage 另外保存浏览器设备键。Cookie 保存凭证；上述业务缓存不存密码或凭证。浏览器实际持久性、隐私窗口清理和站点配额仍有环境边界，不能保证用户主动清除数据之后还能恢复原本地内容。

### 20.2 为什么四个 object store

scopes 描述某次用户/设备/登录范围是否失效；grants 描述当前会话成员版本是否允许、对应 generation；conversations 存完整快照；ui 存草稿和 outgoing。所有写事务包含这四类，才能与撤销、清理串行。

缓存范围按 userId:deviceId:loginId；群草稿进一步区分 membershipVersion。只用 userId 做键会把同设备前后登录或重入群的数据混起来。

### 20.3 put 成功为什么仍可能没保存

一个 IDB 请求 success 后，同一事务后续操作可能失败。LocalCache.transaction 在 tx.oncomplete 才 resolve，onabort reject；saveSnapshot 把消息与连续游标放一条记录，事务失败不提前更新 durableCursor。

{{SOURCE:idb-transaction}}

严格 durability 是当前代码向浏览器提出的提交要求，不应扩展成硬件永不丢数据承诺。

### 20.4 同一会话为什么限制在途快照

ChatView 对同一缓存合并保存调度，已有保存未结束时继续记录脏状态，再写最新快照，避免每条实时消息都排出大量整页写事务。saveSnapshot 还与磁盘旧快照合并，重新计算连续位置，避免旧标签把更完整数据覆盖成更短。

### 20.5 权限清理为什么保留墓碑

如果只 delete 缓存，一条迟到旧写可能重新 put。scope.closed 和 grant.active=false 保留“旧范围已失效”的标志；guard 拒绝旧登录、旧成员版本和旧 generation 写入。跨页 BroadcastChannel 通知复查，广播内容不授予权限。

存储失败显示告警并允许内存聊天、重试保存；durableCursor 和服务端 ACK 不假装前进。浏览器没联网核对身份与会话前不直接展示持久缓存。

## 21 设备 ACK：从“收到”到“已提交本地数据”的协议

### 21.1 为什么不只发一个数字 ackSeq

任意客户端都可以伪造“我已到 100000”。项目要求先初始化服务器认可的代次、领取服务器发放批次，再确认完整批次。ACK 仍是客户端声明，服务端不能远程证明不可信客户端硬盘真实写入；本项目自带客户端在提交前核对磁盘快照。

### 21.2 generation 的身份范围

一代绑定 user、device、login、conversation、membershipVersion。清缓存或恢复损坏快照时生成新 generation，不能把之前服务器 ackSeq 直接当成本地已有位置。设备号、代次号、批次号都不是认证凭证，请求仍要 Cookie。

### 21.3 初始化的 CAS

initialize 提交新 generation 和 expectedGeneration。服务器当前代次与预期不同就拒绝，防迟到旧初始化覆盖较新结果。服务端根据当前可见最新 50 条计算 baseline，不接收客户端任意声称的超前起点。

### 21.4 发放批次与确认

服务器按 ackSeq 之后发最多 50 条，保存 fromSeq/toSeq/batchId。客户端重新读取 committed 快照，要求本地连续 cursor≥toSeq，并按每条 seq 核对 messageId，之后才 POST ack。请求失败保留同一 pending 批次重试。

{{SOURCE:device-ack}}

服务器检查 batch 属于该代、throughSeq 正好等于批次终点、fromSeq≤现有 ackSeq；GREATEST 只前进不回退。context 再次锁登录、会话，确认成员版本。移除/撤销后排队 ACK 不能继续推进。

### 21.5 四个状态一定分开

发送者 SAVED：消息在 MySQL；页面显示：内存有消息；durableCursor：本地快照事务成功；服务器 ackSeq：服务器接受本代次批次确认。用户已读需要另外的产品行为和协议，目前没有。

## 22 Redis：为什么它丢了可以恢复，数据库丢了却不一样

### 22.1 Redis 实际存什么

ConnectionRegistry 为每连接保存公开 Descriptor：userId、deviceId、loginId、connectionId、nodeId、processInstance、connectedAt。key 含节点与随机进程实例，再加连接号；同一用户两个设备不共享单一槽位。

JSON 字符串有 TTL；ZSET 存到期分数用于筛候选。默认 TTL45 秒、10 秒核验续期。清 Redis 不等于清 messages、ACK 或登录，后者在 MySQL。

### 22.2 为什么用 Lua

登记/续期/删除都要“先核对当前值属于这条连接，再更新字符串与索引”。如果拆成多次客户端调用，中间可能被其他操作改变。Lua 将比较与写入放在 Redis 单次原子执行内；脚本也应短小，避免长时间阻塞。官方依据见资料索引。

renew 对不存在记录不自行重建，防迟到续期复活旧连接；reconcile 核对真实有效 socket 后才 register。remove 比较不可变值，不能让旧所有者误删新记录。

### 22.3 回退不是绕过权限

candidates 先读 Redis，再补所有本地已知连接，LinkedHashSet 去重。Redis 失败约 2 秒退避；单次 Jedis 使用新短连接、超时150ms，不走无限离线队列。候选最终仍查会话与真实 socket。

本地状态文件保存检查时间、错误类型、索引与计数便于排查，不是管理登录凭证接口。后台可重建有效索引；跨节点转发仍未实现。

## 23 前端把所有功能怎样组织成可用界面

### 23.1 Vue 组件与 API 模块对应

App.vue 决定健康页、登录恢复、登录页或 ChatView。ChatView 容纳会话选择、聊天区、好友群聊设备面板及同步状态。FriendsPanel、GroupsPanel、DevicesPanel 分别组织表单和操作；api 文件负责请求、实时连接和状态协议。

TypeScript 类型帮助发现字段误用，但从网络收到 JSON 仍需必要运行时校验，例如 auth.parseUser。类型定义本身不认证身份。

### 23.2 共用 request 的完整职责

前缀 /api，same-origin 携带 Cookie，no-store，JSON Content-Type、fetch 头、可选 X-Chat-Login，10 秒超时；处理 204 无正文；非成功读 code/message；401 使匹配旧范围失效；响应回来身份已变化则忽略旧结果。用户取消与超时都不能直接认定操作没执行。

### 23.3 每个面板的小交互也有规则

登录 pending 防当前页面重复提交；好友申请与建群保留原请求号；群移除/退出/解散二次确认；群主和普通成员显示不同操作；详情与关系列表每5秒更新；busy 防当前动作重入；卸载时停止定时器。

这些 UI 限制减小误操作，后端仍验证全部权限。按钮 disabled 不替代 Service if 和 SQL 条件。

### 23.4 草稿和显示状态

每会话独立草稿，群按成员版本区分。实时新消息按 id 合并并匹配 outgoing；回执更新发送状态。加载旧历史用锚点保位置；新响应不能覆盖已切换会话。网络离线暂停同步并关闭旧连接，在线重连重新申请票据。

缓存告警、补齐失败、设备确认失败分别显示，不能都写“发送失败”，因为三者处于不同链路阶段。

## 24 部署：从本机源码到浏览器 5180

### 24.1 两种环境

本机开发版通常 Vite5173、JavaHTTP8080、Netty8081，数据 chat_dev；完整 Docker 版浏览器5180，容器内部端口与数据 chat_stack。两个环境隔离，不应因为页面记录不同就清库。

### 24.2 构建过程

Maven 将后端打包为 JAR；npm build 先类型检查再 Vite 打包为 dist；Dockerfile 分别把 JAR 放 Java21运行镜像、dist 放 Nginx镜像。源码保存不会自动更新 Docker 中已运行的 JAR，需要构建更新。

start-stack.ps1 构建时使用 .tools/stack-artifacts 的独立目录，避免锁住本机开发 JAR。SkipBuild 使用已有镜像与产物，不是重新编译。

### 24.3 为什么统一 Nginx 入口

浏览器访问 / 得静态页面；/api 代理 backend:8080；/ws 代理 backend:8081，转发升级头。Docker DNS 解析配置允许后端容器替换后重新解析。入口仅绑定本机127.0.0.1:5180。

### 24.4 数据和权限配置

MySQL 命名卷保存数据库；Broker 卷保存 MQ 存储；Redis tmpfs 可丢弃重建。六个常驻服务加一次 store-init 权限初始化。后端和前端容器非 root、只读文件系统、所需运行目录 tmpfs，限制内存与 CPU。它们减少容器权限和无界资源，不证明公网安全审计完成。

stack.env 与 database.env 由脚本读取，应保留与原数据匹配的凭据。stop-stack 停止保留数据，删除卷不是普通重启。当前共享配额合计4 CPU/4608MiB，不是专用4核8GB。

## 25 测试：每项保证用什么证据支持

### 25.1 四种验证不能互相顶替

| 验证 | 当前入口 | 说明 |
| --- | --- | --- |
| Java 行为与数据库集成 | backend/src/test/java | 权限、事务、并发、协议边界 |
| 实际浏览器 | frontend/tests | 网络、DOM、IDB、交互和重连 |
| 真正中间件与进程故障 | verify-round7 Matrix/Cache 等 | MQ重投、断线、容器替换、重启 |
| 容量与时延 | Gatling、真实接收浏览器、统计脚本 | 明确连接、发送负载、时长、ACK和失败 |

单元中 mock 一个接口可以查分支，但不能证明真实 MySQL 锁、真实 Broker 确认或真实浏览器持久提交。测试文件存在也不说明此时执行通过。

### 25.2 历史最终记录，按原运行分开说

round7 文档记录最终相关 Java58项通过；一次全新 Matrix 的真实 MQ重复20轮与断线补齐20轮通过，单聊和群聊各2500条；Cache 三次实际中止 IndexedDB 后磁盘游标与ACK不提前，重试后推进；后端替换与全栈重启有通过记录。之前失败继续保留，没有把不同运行成功轮次拼成一次通过。

这些是特定版本、参数、场景与环境下的历史证据。本轮只检查文档引用，不重新复验业务结果。

### 25.3 数据保护与可复查性

测试建立隔离账号/会话并清理临时数据，对原数据做摘要核对；证据保留源码/产物摘要、镜像身份、日志、截图、失败和统计。标签仍写 round5 不等于代码从未更新，应以镜像ID和JAR摘要判断。

### 25.4 测试故障怎样注入

OutboxFaults 默认关闭，通过本机文件对指定 conversationId/clientMessageId 定向配置暂停或失败，启动时要求回环绑定；没有公开网络管理接口。它可在发布前、发布确认后、消费前、推送后制造中断窗口。测试注入失败不是正常运行必然发生的流程。

## 26 性能：怎么量，已经达到什么，哪些还没达到

### 26.1 正确的计时起止

最终构建在完整 WebSocket 文本帧被连接 inbox 接受时记录单调时钟，到第一个非发送者设备 ACK事务提交结束。包含连接队列等待、STOMP、SQL、Outbox、MQ、客户端缓存与ACK往返等阶段；更早网络收包和分片聚合不完整包含，跨文本帧的 STOMP 消息使用完成帧时间。

DeliveryLatencyRecorder 使用同一服务端时钟，保留各阶段首个时间，不让重试重置起点；忽略发送者自己的ACK。可选采集默认关闭，最多10000条待计时、保留约2分钟，暴露过期/驱逐/缺样。不能只统计成功且快的少数样本。

### 26.2 P99 是什么

把有效样本耗时排序，99%样本不超过的那个位置附近就是 P99；它不是平均值。若发送计划6000但大量根本没入库或没ACK，只看已确认的109条不能代表完整负载，更不能忽略失败后宣称低延迟。

### 26.3 当前真实结论

历史第二次 Capacity 建立500个已鉴权连接，但100条/秒开始后发送连接触发256帧入站上限；目标门槛失败，30分钟Full未运行。最终计时修正后只做小规模短测：20连接60条，实际发送12.186秒，约4.924条/秒，P99=393.641ms。它不能代表500连接吞吐，更不能写成180ms。

500连接包含一个发送端、一个真实浏览器接收端、498个第三群成员的空闲设备，不是500个人同时活跃。当前没有第三次最终计时构建的500连接通过证据。

### 26.4 下一步怎样做才是可信优化

先采样单连接事务吞吐、重复鉴权、会话锁等待、ACK争用、空Outbox轮询、CPU/GC和端到端缺样；对证据支持的环节做改动，跑回归，再Capacity，通过后Full。改大队列只让失败推迟，降低负载只证明较小负载，均不能代替目标验收。

## 27 一条消息的全生命周期：把所有层合起来

假设 Alice、Bob、Carol 在群10，Alice 是群主；Bob设备B在线，Alice设备A1/A2在线。Alice A1发送“明天讨论”，当前群last_seq=100。

1. A1为这次操作生成 clientMessageId=X，保留正文及当前成员版本。
2. A1通过已就绪的STOMP连接发送群号10、X、正文，不提交决定身份的senderId。
3. Netty入队；连接工作线程处理；票据对应的Principal识别Alice，当前登录仍有效。
4. ChatService锁会话，确认Alice有效成员、X未保存，分配seq101。
5. MySQL同事务保存消息id956与Outbox事件E，事务提交。
6. A1收到SAVED(X,956,101)，仅表示服务端保存。
7. Outbox工人领取E，拿tokenT，MQ同步返回SEND_OK后回写PUBLISHED。
8. MQ消费者用E/956查MySQL消息，选当前在线授权用户名集合。
9. 个人队列路由到各设备，实际出站前分别查登录及canRead，Netty写回。
10. A1/A2/B按956合并，按101排序；已有重复帧不新增显示副本。
11. 本地完整快照事务complete，durableCursor才推进。
12. B领取本代次批次、核对磁盘每条id/seq，再ACK；服务器检查批次并提交ackSeq。
13. 可选计时捕获首个非Alice设备ACK样本；用户是否真正阅读仍未知。

如果第6步回执丢了，A1原号X重试得956；第7步确认后进程崩溃，可重复发布，客户端继续去重；B断线靠HTTP补齐；第8步后被移除者在第9步再检查时拒绝；IDB中止停在第11步前，不推进ACK。

这就是为什么一个聊天项目会同时需要三层业务、事务、队列、连接、缓存和确认协议。每个组件解决一个具体中断点，而不是为了凑技术栈。

## 28 安全、并发与可靠性：要守住哪些共同规则

| 共同规则 | 实现位置 | 不能误解成什么 |
| --- | --- | --- |
| 身份来自凭证 | AuthService、SessionMapper、SocketUser | 客户端userId就是身份 |
| 成员状态决定当前权限 | GroupService、ChatMapper、DeviceSyncService、outbound | 只隐藏按钮就安全 |
| 重试沿用业务编号 | 申请、建群、发送及ACK | 超时立即换号再发 |
| 顺序来自会话seq | 锁会话、唯一约束、客户端BigInt | 按时间戳或MQ到达顺序 |
| 数据库本地原子性 | Spring事务、同连接Mapper | MySQL与MQ一次原子提交 |
| 网络允许重复与未知 | Outbox、MQ重投、客户端合并 | 端到端恰好一次 |
| 本地确认晚于事务提交 | LocalCache、DeviceAck | 内存显示就是持久成功 |
| 旧身份不复活 | loginId、成员版本、generation、墓碑 | 清一个数组就完成撤权 |
| 队列和连接有上限 | Netty、BoundedChatExecutor、OutboxWorker | 用虚拟线程就无限容量 |
| 可重建索引不充当权限源 | Redis与本地补集 | Redis失联就放宽权限 |

字符串长度、字节长度、帧大小、消息条数是不同维度；同一个“2000”“256”“64KiB”不能换着解释。保留旧业务数据也不表示旧成员仍能通过服务端访问。

## 29 当前所有接口与实时地址索引

以下是业务代码中的当前入口；表中的权限是摘要，详细状态和重试规则见对应正文与R附录。

| 方法与路径 | 功能 | 主要处理类 |
| --- | --- | --- |
| GET /api/health | HTTP响应检查 | HealthController |
| POST /api/auth/login | 登录 | AuthController |
| GET /api/auth/me | 当前身份 | AuthController |
| POST /api/auth/logout | 退出当前设备登录 | AuthController |
| GET /api/devices | 本人的设备 | DeviceController |
| POST /api/devices/{id}/revoke | 撤销本人某设备 | DeviceController |
| GET /api/users/search?q= | 搜索账号前缀 | FriendController |
| GET /api/friends | 好友列表 | FriendController |
| GET /api/friend-requests | 本人相关最近申请 | FriendController |
| POST /api/friend-requests | 申请好友 | FriendController |
| POST /api/friend-requests/{requestId}/accept | 接收者接受 | FriendController |
| POST /api/friend-requests/{requestId}/reject | 接收者拒绝 | FriendController |
| POST /api/friends/{friendId}/conversation | 建立或复用单聊 | FriendController |
| POST /api/groups | 创建群聊 | GroupController |
| GET /api/groups/{id} | 群详情 | GroupController |
| POST /api/groups/{id}/members | 邀请成员 | GroupController |
| DELETE /api/groups/{id}/members/{userId} | 移除成员 | GroupController |
| POST /api/groups/{id}/leave | 退出群 | GroupController |
| POST /api/groups/{id}/dissolve | 解散群 | GroupController |
| GET /api/conversations | 当前会话列表 | ChatController |
| GET /api/conversations/{conversationId}/messages | 历史分页 | ChatController |
| GET /api/conversations/{conversationId}/sync | 增量补齐 | ChatController |
| POST /api/ws-tickets | 一次性票据 | WebSocketTicketController |
| GET /api/conversations/{id}/device-sync | 当前设备同步状态，未初始化可204 | DeviceSyncController |
| POST /api/conversations/{id}/device-sync/initialize | 初始化缓存代次 | DeviceSyncController |
| GET /api/conversations/{id}/device-sync/batch | 发放下一批 | DeviceSyncController |
| POST /api/conversations/{id}/device-sync/ack | 确认批次 | DeviceSyncController |
| WebSocket /ws | 实时接入 | NettyWebSocketServer |
| STOMP SEND /app/chat/send | 保存一条消息 | ChatSocketController |
| STOMP SEND /app/chat/ready | 订阅就绪握手 | ChatSocketController |
| STOMP SUBSCRIBE /user/queue/messages | 当前用户消息 | Spring个人队列 |
| STOMP SUBSCRIBE /user/queue/receipts | 保存回执 | Spring个人队列 |
| STOMP SUBSCRIBE /user/queue/errors | 发送错误 | Spring个人队列 |
| STOMP SUBSCRIBE /user/queue/ready | 就绪响应 | Spring个人队列 |

Outbox、Redis诊断、MQ审计和故障注入没有因为存在相应类就自动成为公开管理HTTP接口。运维脚本是另一种入口，需要按其具体参数和环境操作。

## 30 设计取舍、功能缺口与自测理解

### 30.1 这些是现有实现，不是唯一正确答案

| 选择 | 当前收益 | 代价或边界 |
| --- | --- | --- |
| 业务包内三层 | 同需求文件相邻，便于定位 | 跨功能依赖仍需管理 |
| 同一会话行锁seq | 顺序与权限时点易核对 | 热会话串行、锁争用 |
| 同库Outbox | 消息与任务原子提交 | 扫描和租约管理开销 |
| MQ只发编号 | MySQL保持消息事实来源 | 消费增加数据库查询 |
| Redis可重建提示 | 索引失败本地可补全 | 当前还不是跨节点路由 |
| 初始最新50条 | 首屏不下载全部历史 | 更早历史需主动加载 |
| 权限确认后恢复缓存 | 减少旧身份误展示 | 网络不可用不能直接冷启动浏览缓存 |
| 批次ACK+代次 | 限制伪造范围、隔离缓存重建 | 更多状态与HTTP/SQL开销 |
| 有界队列+断开异常连接 | 内存与延迟边界可观察 | 过载时会断连，需恢复补齐 |
| 单节点本地部署 | 易学习与复现 | 无跨网关转发及完整高可用 |

### 30.2 还不能声称完成的东西

未实现的产品功能包括注册/找回密码、删好友/拉黑、群主转让/公告/改群名完整流程、图片文件语音视频、撤回编辑全文搜索、用户已读。工程未完成跨节点转发、公网正式上线配置、完整运营平台及目标容量/时延验收。已有功能也不等于所有可能边界都已审计。

### 30.3 你能独立回答这些，才算理解主线

1. 为什么 me不能从网页自己提交，而要查Cookie或Principal？
2. UserAccount、UserView、Mapper、Service分别承担什么？
3. 为什么好友接受要写两条关系，并和申请状态一个事务？
4. 移除成员只改status，为什么历史和实时发送也受影响？
5. messageId、seq、clientMessageId分别解决哪一种重复或顺序？
6. 保存成功但回执丢失，前后端怎样再次认出同一次发送？
7. 105先到而101–104没到，本地cursor为什么不能变105？
8. MQ返回SEND_OK、消费者返回成功、设备ACK各证明什么？
9. Redis清空后，本地连接怎样继续被找到，为什么仍要查权限？
10. IDB某次put成功但事务abort时，为什么不能发推进ACK？
11. 清缓存之后，为什么旧服务器ackSeq不能当成本地数据？
12. 500连接建立成功，为何仍不能写100条/秒30分钟性能达标？

每答一题，在IDEA找一个入口、一个判断、一条SQL，再看对应测试方法。亲手改动或测试时保留预期、实际、失败与证据，比把讲解背下来更能形成开发能力。

## 31 官方技术依据与本地阅读入口

项目业务结论以上述源码和本地阶段记录为依据。下列官方资料仅用来核对通用机制，不能代替本项目测试，也不把最新文档中的默认参数套到当前版本配置上：

| 官方资料 | 用来核对什么 |
| --- | --- |
| Spring Framework：Using @Transactional | 默认代理事务、外部调用和内部调用边界 |
| MySQL Reference Manual：SELECT / Locking Reads | FOR UPDATE、SKIP LOCKED的含义与队列表适用范围 |
| Redis：Scripting with Lua | 原子执行及脚本运行阻塞边界 |
| RocketMQ：Basic Best Practices | 可能重复消费、业务应去重 |
| RocketMQ：Consumption Retry / Push Consumer | 消费失败后重投与重试边界 |

官方地址索引。2026-11-18 已读取 Spring 事务说明、Redis 脚本介绍与 RocketMQ 最佳实践页面核对相应机制；MySQL 主站请求返回 403，RocketMQ Push Consumer 页面请求超时。这两处保留官方阅读入口，不把读取失败写成已在线核验：

```text
Spring: https://docs.spring.io/spring-framework/reference/data-access/transaction/declarative/annotations.html
MySQL: https://dev.mysql.com/doc/refman/8.4/en/innodb-locking-reads.html
Redis: https://redis.io/docs/latest/develop/programmability/eval-intro/
RocketMQ: https://rocketmq.apache.org/docs/bestPractice/01bestpractice/
RocketMQ retry: https://rocketmq.apache.org/docs/4.x/consumer/02push/
```

接下来的附录把66项小需求和实际源码放在同一文档中。前面正文解释设计，后面按R编号查实现。每段源码保留路径与行号，生成时核对对应文件；以后修改代码，先用类名和方法名搜索。
