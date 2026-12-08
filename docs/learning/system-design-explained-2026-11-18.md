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

当前源码：[backend/src/main/java/com/example/chat/ChatApplication.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/ChatApplication.java)，第 1–12 行。以下为连续节选。

```java
package com.example.chat;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;

@SpringBootApplication
@org.springframework.scheduling.annotation.EnableScheduling
public class ChatApplication {
    public static void main(String[] args) {
        SpringApplication.run(ChatApplication.class, args);
    }
}
```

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

当前源码：[backend/src/main/java/com/example/chat/auth/AuthController.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/auth/AuthController.java)，第 24–30 行。以下为连续节选。

```java
    @PostMapping("/login")
    public ResponseEntity<UserView> login(@Valid @RequestBody LoginRequest request,
            @CookieValue(name = COOKIE_NAME, required = false) String oldToken) {
        var result = auth.login(request.username(), request.password(), oldToken, request.clientDeviceKey(), request.deviceName());
        return ResponseEntity.ok().header(HttpHeaders.SET_COOKIE, cookie(result.token(), AuthService.SESSION_TTL.toSeconds()))
                .body(result.user());
    }
```

RequestBody 把 JSON 转成 LoginRequest；Valid 触发必填与格式校验；CookieValue 取旧凭证。Controller 调用 auth.login，然后在响应设置 Cookie，返回 UserView。它没有在这个方法里手写 SQL 或 BCrypt 判断。

### 7.3 Service 的完整决策

当前源码：[backend/src/main/java/com/example/chat/auth/AuthService.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/auth/AuthService.java)，第 46–69 行。以下为连续节选。

```java
        if (rawPassword.getBytes(StandardCharsets.UTF_8).length > 72) {
            throw new AuthException(HttpStatus.BAD_REQUEST, "INVALID_INPUT", "密码不能超过 72 个 UTF-8 字节");
        }
        UserAccount account = users.findByUsername(username);
        boolean matches = passwords.matches(rawPassword, account == null ? dummyHash : account.passwordHash());
        if (account == null || !matches) {
            throw new AuthException(HttpStatus.UNAUTHORIZED, "INVALID_CREDENTIALS", "账号或密码错误");
        }
        byte[] bytes = new byte[32];
        random.nextBytes(bytes);
        String token = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
        String key = clientDeviceKey == null ? java.util.UUID.randomUUID().toString() : clientDeviceKey;
        devices.upsert(java.util.UUID.randomUUID().toString(), account.id(), key,
                deviceName == null || deviceName.isBlank() ? "浏览器设备" : deviceName.strip());
        String deviceId = devices.findId(account.id(), key);
        revokeSessions(deviceId);
        if (validToken(oldToken)) {
            String oldHash=hashToken(oldToken);
            sessions.delete(oldHash);
            events.publishEvent(new SessionsRevoked(java.util.List.of(oldHash)));
        }
        sessions.insert(hashToken(token), account.id(), Instant.now().plus(SESSION_TTL), deviceId);
        return new LoginResult(view(account,hashToken(token)), token);
    }
```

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

当前源码：[backend/src/main/java/com/example/chat/auth/SessionMapper.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/auth/SessionMapper.java)，第 15–22 行。以下为连续节选。

```java
    @Select("""
        SELECT u.id, u.username, u.password_hash, u.nickname FROM users u
        JOIN login_sessions s ON s.user_id = u.id
        JOIN devices d ON d.id=s.device_id AND d.user_id=s.user_id
        WHERE s.token_hash = #{hash} AND s.expires_at > CURRENT_TIMESTAMP(6)
          AND s.revoked_at IS NULL AND d.revoked_at IS NULL
        """)
    UserAccount findUser(@Param("hash") String hash);
```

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

当前源码：[backend/src/main/java/com/example/chat/chat/ChatService.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/chat/ChatService.java)，第 101–109 行。以下为连续节选。

```java
        long seq = lastSeq + 1;
        chats.updateLastSeq(conversationId, seq);
        chats.insertMessage(conversationId, seq, senderId, request.clientMessageId(), payloadHash, request.content());
        ChatMapper.MessageRow saved = chats.findMessage(chats.lastInsertedId());
        // 与消息使用同一个事务/连接。失败一起回滚，原编号重试走上面的既有消息分支。
        outbox.insert(saved.id());
        latency.saved(senderId, request.clientMessageId(), conversationId, seq, saved.id());
        return new StoredMessage(view(saved), chats.findMemberIds(conversationId));
    }
```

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

当前源码：[backend/src/main/java/com/example/chat/outbox/OutboxMapper.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/outbox/OutboxMapper.java)，第 8–9 行。以下为连续节选。

```java
    @Insert("INSERT INTO outbox_events(message_id) VALUES(#{messageId})")
    void insert(long messageId);
```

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

当前源码：[frontend/src/api/conversationSync.ts](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/frontend/src/api/conversationSync.ts)，第 66–84 行。以下为连续节选。

```typescript
  merge(cache: ConversationCache, incoming: ChatMessage[]) {
    if (!this.current(cache)) return
    const merged = new Map(cache.messages.map(m => [m.id, m]))
    for (const message of incoming) if (message.conversationId === cache.conversation.id &&
      BigInt(message.seq) >= BigInt(cache.conversation.joinedSeq)) merged.set(message.id, message)
    cache.messages = [...merged.values()].sort((a,b) => BigInt(a.seq) < BigInt(b.seq) ? -1 : 1)
    // 向上加载历史后扩大本地连续覆盖范围；同步位置本身不倒退。
    if (cache.baselineSeq !== null && cache.messages[0] && BigInt(cache.messages[0].seq) - 1n < BigInt(cache.baselineSeq)) {
      cache.baselineSeq = (BigInt(cache.messages[0].seq) - 1n).toString()
    }
    if (cache.cursor !== null) {
      const present = new Set(cache.messages.map(m => m.seq))
      let next = BigInt(cache.cursor)
      // 实时收到 105 不能跨过尚未补齐的 101～104。
      while (present.has((next + 1n).toString())) next++
      cache.cursor = next.toString()
    }
    this.changed(cache)
  }
```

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

当前源码：[frontend/src/api/localCache.ts](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/frontend/src/api/localCache.ts)，第 57–69 行。以下为连续节选。

```typescript
// 所有写事务都包含 scopes/grants，因此撤销、成员变化与在途写入串行化。
async function transaction<T>(body: (s: Record<StoreName, IDBObjectStore>, result: (value: T) => void) => void): Promise<T> {
  const db = await database()
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction([...stores], 'readwrite', { durability: 'strict' })
    const s = Object.fromEntries(stores.map(name => [name, tx.objectStore(name)])) as Record<StoreName, IDBObjectStore>
    let value: T
    tx.oncomplete = () => resolve(value)
    tx.onabort = () => reject(writeErrors.get(tx) || tx.error || new Error('本地事务已中止，未持久化'))
    tx.onerror = () => { /* 由 abort 统一报告；不阻止浏览器回滚。 */ }
    try { body(s, next => { value = next }) } catch (error) { abort(tx); reject(error) }
  })
}
```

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

当前源码：[backend/src/main/java/com/example/chat/chat/DeviceSyncService.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/chat/DeviceSyncService.java)，第 72–81 行。以下为连续节选。

```java
    public Progress ack(String token,long id,Ack request) {
        var c=context(token,id,request.membershipVersion());
        var row=require(c,id,request.membershipVersion(),request.generation());
        var batch=sync.batchById(request.batchId());
        if(batch==null || !batch.generation().equals(row.generation()) || request.throughSeq()!=batch.toSeq() || batch.fromSeq()>row.ackSeq())
            throw error(HttpStatus.BAD_REQUEST,"INVALID_ACK_RANGE","只能确认本代次已发放且可连续衔接的完整批次");
        sync.advance(row.generation(),batch.toSeq());
        latency.ackAfterCommit(c.user,c.device,id,row.ackSeq(),batch.toSeq());
        return progress(sync.generation(row.generation()));
    }
```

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

## 附录 A01 你的例子：群主移除成员，从按钮一直读到 SQL

### R01 只有群主能移除群成员（完整贯通示例）

**具体需求：** 假设 Alice 的用户号是 1，Bob 是 2，群号是 10，群主是 Alice。这些数字是教学例子，不是要求你的数据库一定使用这些编号。Alice 可以移除 Bob；普通成员不能移除别人；群主也不能移除自己。


**代码怎样完成：** 下面把这一项拆成八步，先顺着读完，再去看后续更短的需求条目。

**怎样核对：** 用群主和普通成员分别进入同一个群的详情页：普通成员没有移除按钮；后端测试还会绕开按钮直接调用业务，验证权限依然被拒绝。

#### 第一步：页面知道“当前人是不是群主”

源码：[frontend/src/views/GroupsPanel.vue](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/frontend/src/views/GroupsPanel.vue)，第 18–18 行。以下是原文件连续节选，未改写为示意代码。

```vue
const owner = computed(() => detail.value?.ownerId === props.userId)
```


源码：[frontend/src/views/GroupsPanel.vue](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/frontend/src/views/GroupsPanel.vue)，第 94–94 行。以下是原文件连续节选，未改写为示意代码。

```vue
          <button v-if="owner && member.id !== userId" class="secondary-button" :disabled="busy" @click="confirmation = member.id">移除</button>
```


`props.userId` 是当前人，`detail.value.ownerId` 是后端返回的群主号。相等时 owner 为 true。`member.id !== userId` 让群主自己的那一行不显示移除按钮。这一层负责页面操作体验；最终权限仍要由 Java 判断。

#### 第二步：点击确认后，前端调用删除成员接口

源码：[frontend/src/views/GroupsPanel.vue](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/frontend/src/views/GroupsPanel.vue)，第 50–50 行。以下是原文件连续节选，未改写为示意代码。

```vue
    if (kind === 'remove' && memberId) await removeMember(props.selectedId, memberId)
```


源码：[frontend/src/api/groups.ts](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/frontend/src/api/groups.ts)，第 8–8 行。以下是原文件连续节选，未改写为示意代码。

```typescript
export const removeMember = (id: string, userId: string) => request<void>(`groups/${encodeURIComponent(id)}/members/${encodeURIComponent(userId)}`, { method: 'DELETE' })
```


例子会形成 `DELETE /api/groups/10/members/2`。`DELETE` 表达移除关系；接口名不意味着数据库一定执行 DELETE。这里的 `/api/` 由共用 request 函数补上。

#### 第三步：共用 request 把请求发给后端

源码：[frontend/src/api/chat.ts](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/frontend/src/api/chat.ts)，第 63–85 行。以下是原文件连续节选，未改写为示意代码。

```typescript
export async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const scope = currentLoginId()
  let response: Response
  try { response = await fetch(`/api/${path}`, {
    ...options,
    credentials: 'same-origin',
    cache: 'no-store',
    signal: options.signal ? AbortSignal.any([options.signal, AbortSignal.timeout(10000)]) : AbortSignal.timeout(10000),
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'fetch', ...(scope ? { 'X-Chat-Login': scope } : {}), ...options.headers },
  }) } catch (error) {
    throw new Error(error instanceof DOMException && (error.name === 'TimeoutError' || error.name === 'AbortError')
      ? '请求超时，操作结果尚未确认，请重试'
      : '网络连接失败，操作结果尚未确认，请检查连接后重试')
  }
  if (!response.ok) {
    if (response.status === 401) invalidateLogin(scope)
    const body = await response.json().catch(() => null)
    throw new ApiRequestError(typeof body?.message === 'string' ? body.message : '请求失败，请重试', response.status, body?.code || 'REQUEST_FAILED')
  }
  const body = response.status === 204 ? undefined as T : await response.json() as T
  if (scope !== currentLoginId()) throw new Error('登录身份已变化，已忽略旧请求结果')
  return body
}
```


`fetch` 是浏览器发请求；`credentials: same-origin` 携带本站 Cookie。`X-Chat-Login` 是页面登录实例编号，不是密码或凭证。响应失败时把后端 message 变成页面提示；204 表示成功但没有 JSON 正文。这里请求体可省略，群号和目标号已经在网址里。

#### 第四步：Controller 从 Cookie 确定操作者

源码：[backend/src/main/java/com/example/chat/group/GroupController.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/group/GroupController.java)，第 24–27 行。以下是原文件连续节选，未改写为示意代码。

```java
    @DeleteMapping("/{id}/members/{userId}")
    @ResponseStatus(org.springframework.http.HttpStatus.NO_CONTENT)
    public void remove(@CookieValue(name=AuthController.COOKIE_NAME,required=false) String token,
            @PathVariable long id,@PathVariable long userId) { groups.remove(me(token),id,userId); }
```


源码：[backend/src/main/java/com/example/chat/group/GroupController.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/group/GroupController.java)，第 34–34 行。以下是原文件连续节选，未改写为示意代码。

```java
    private long me(String token) { return Long.parseLong(auth.currentUser(token).id()); }
```


`id=10`，`userId=2`；`me(token)` 调用 AuthService 确认当前登录者得到 1。Controller 最后等价于调用 `groups.remove(1, 10, 2)`。这句带具体数字的是解释，不是原文件里的硬编码。没有有效登录时，取 me 这一步就会失败。

#### 第五步：Service 做真正的群主判断

源码：[backend/src/main/java/com/example/chat/group/GroupService.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/group/GroupService.java)，第 69–74 行。以下是原文件连续节选，未改写为示意代码。

```java
    @Transactional
    public void remove(long me,long group,long user) {
        var row=requireOwner(me,group);
        if(user==row.ownerId()) throw bad("OWNER_CANNOT_LEAVE","不能移除群主，请使用解散群");
        if(groups.memberStatus(group,user)!=null) groups.leave(group,user,"REMOVED");
    }
```


源码：[backend/src/main/java/com/example/chat/group/GroupService.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/group/GroupService.java)，第 93–102 行。以下是原文件连续节选，未改写为示意代码。

```java
    private GroupMapper.GroupRow requireMember(long me,long group) {
        var row=groups.lock(group);
        if(row==null || !row.status().equals("ACTIVE") || !"ACTIVE".equals(groups.memberStatus(group,me))) throw missing();
        return row;
    }
    private GroupMapper.GroupRow requireOwner(long me,long group) {
        var row=requireMember(me,group);
        if(row.ownerId()!=me) throw new ChatException(HttpStatus.FORBIDDEN,"GROUP_OWNER_REQUIRED","只有群主可以执行此操作");
        return row;
    }
```


逐句看：

1. `requireOwner(me, group)` 先调用 `requireMember`，锁住群记录，确认群存在、群仍 ACTIVE、操作者仍是 ACTIVE 成员。非成员、已退出者、已解散群走“无权访问”。
2. `row.ownerId() != me`：数据库里群主号不是当前人，抛出 403 / GROUP_OWNER_REQUIRED。
3. `user == row.ownerId()`：即使当前人是群主，也不能移除群主本人，抛 OWNER_CANNOT_LEAVE。
4. `memberStatus(group,user) != null`：目标有成员记录才更新；目标从未入过群则不更新。
5. `groups.leave(...,"REMOVED")`：给成员关系改状态，保留记录。
6. `@Transactional`：从 Controller 经 Spring 管理的 Service 调用进入事务。读锁、权限检查和更新在事务内完成。它不会自动替你写群主判断；上面的 if 才是业务规则。

#### 第六步：Mapper 执行什么 SQL

源码：[backend/src/main/java/com/example/chat/group/GroupMapper.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/group/GroupMapper.java)，第 8–9 行。以下是原文件连续节选，未改写为示意代码。

```java
    @Select("SELECT id,group_name,owner_id,status,last_seq,create_payload_hash FROM conversations WHERE id=#{id} AND type='GROUP' FOR UPDATE")
    GroupRow lock(@Param("id") long id);
```


源码：[backend/src/main/java/com/example/chat/group/GroupMapper.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/group/GroupMapper.java)，第 18–19 行。以下是原文件连续节选，未改写为示意代码。

```java
    @Select("SELECT status FROM conversation_members WHERE conversation_id=#{group} AND user_id=#{user} FOR UPDATE")
    String memberStatus(@Param("group") long group, @Param("user") long user);
```


源码：[backend/src/main/java/com/example/chat/group/GroupMapper.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/group/GroupMapper.java)，第 35–36 行。以下是原文件连续节选，未改写为示意代码。

```java
    @Update("UPDATE conversation_members SET status=#{status} WHERE conversation_id=#{group} AND user_id=#{user}")
    int leave(@Param("group") long group, @Param("user") long user, @Param("status") String status);
```


`FOR UPDATE` 让本事务锁住选中的行；群操作和发送消息还会锁同一个会话行，使它们对当前权限的判断按顺序发生。最后执行的效果是：

| conversation_id | user_id | 原 status | 操作后 status |
| --- | --- | --- | --- |
| 10 | 2 | ACTIVE | REMOVED |

不是删除 Bob 用户，也不是删除所有群消息。后续查询和发送看到成员不再 ACTIVE，就拒绝这个群的访问。

#### 第七步：失败怎样变成用户能读的结果

源码：[backend/src/main/java/com/example/chat/auth/ApiExceptionHandler.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/auth/ApiExceptionHandler.java)，第 21–24 行。以下是原文件连续节选，未改写为示意代码。

```java
    @ExceptionHandler(ChatException.class)
    ResponseEntity<ApiError> chat(ChatException exception) {
        return ResponseEntity.status(exception.status()).body(error(exception.code(), exception.getMessage()));
    }
```


Service 抛的 ChatException 在这里变成 HTTP 状态和 JSON。前端 request 再读取 message 显示在页面。普通在群成员越权移除返回 403；未登录返回 401；不属于该群或群已解散通常返回 404；群主移除自己是 400。不要把所有失败笼统说成 403。

#### 第八步：代码里怎样测试这条规则

源码：[backend/src/test/java/com/example/chat/group/GroupIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/group/GroupIntegrationTest.java)，第 126–136 行。以下是原文件连续节选，未改写为示意代码。

```java
    @Test void onlyOwnerCanInviteRemoveOrDissolveAndOwnerCannotLeave() {
        long g=group();
        code(()->groups.invite(b,g,d),"GROUP_OWNER_REQUIRED");
        code(()->groups.remove(b,g,c),"GROUP_OWNER_REQUIRED");
        code(()->groups.dissolve(b,g),"CONVERSATION_NOT_FOUND");
        code(()->groups.leave(a,g),"OWNER_CANNOT_LEAVE");
        code(()->groups.remove(a,g,a),"OWNER_CANNOT_LEAVE");
        code(()->groups.invite(a,g,d),"FRIENDSHIP_REQUIRED");
        code(()->groups.invite(a,g,a),"INVALID_GROUP_MEMBER");
        code(()->groups.leave(d,g),"CONVERSATION_NOT_FOUND");
    }
```


`a` 是测试群主，`b/c` 是成员，`d` 未入群。`code(()->groups.remove(b,g,c),"GROUP_OWNER_REQUIRED")` 的意思是“让 b 移除 c，必须得到指定错误”，不是网页操作截图。成功移除、移除后再加入、排队发送等情形还在本文件的 `removedAndRejoinedMemberCannotReadOrReplayOldMessages`、`sendWaitingBehindRemovalChecksMembershipAfterAcquiringLock` 等测试中检查。本轮没有重新跑这些业务测试。

到这里，你可以用自己的话复述：**页面控制谁能看到按钮；后端从凭证确定我是谁；业务层检查我是群主且目标不是群主；数据库把成员状态设为 REMOVED；以后的读写继续检查 ACTIVE 成员状态。**

## 附录 A02 登录模块的小需求

### R02 账号密码正确才能登录，错误提示不区分账号是否存在

**具体需求：** 用户输入 alice 与密码；不存在的账号和错误密码都显示“账号或密码错误”。


源码：[backend/src/main/java/com/example/chat/auth/AuthService.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/auth/AuthService.java)，第 46–53 行。以下是原文件连续节选，未改写为示意代码。

```java
        if (rawPassword.getBytes(StandardCharsets.UTF_8).length > 72) {
            throw new AuthException(HttpStatus.BAD_REQUEST, "INVALID_INPUT", "密码不能超过 72 个 UTF-8 字节");
        }
        UserAccount account = users.findByUsername(username);
        boolean matches = passwords.matches(rawPassword, account == null ? dummyHash : account.passwordHash());
        if (account == null || !matches) {
            throw new AuthException(HttpStatus.UNAUTHORIZED, "INVALID_CREDENTIALS", "账号或密码错误");
        }
```

源码：[backend/src/main/java/com/example/chat/auth/PasswordConfig.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/auth/PasswordConfig.java)，第 1–14 行。以下是原文件连续节选，未改写为示意代码。

```java
package com.example.chat.auth;

import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;

@Configuration
public class PasswordConfig {
    @Bean
    PasswordEncoder passwordEncoder() {
        return new BCryptPasswordEncoder(12);
    }
}
```

**代码怎样完成：** users.findByUsername 查用户；BCrypt.matches 把输入与存储哈希比较。不存在账号也用 dummyHash 做一次比较，减小耗时差异。BCrypt 不是把数据库中的密码“解密回来”；强度参数是配置中的 12。密码另有 72 个 UTF-8 字节限制，中文或表情可能占多个字节。

**怎样核对：** 找 AuthService.login 的 if 分支，再看 PasswordConfig。网页分别输入不存在账号和错误密码，应得到同类提示。

**现有验证入口：** [backend/src/test/java/com/example/chat/auth/AuthIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/auth/AuthIntegrationTest.java) 的 wrongPasswordAndUnknownAccountHaveSameError。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R03 登录后浏览器带凭证，数据库只保存凭证哈希

**具体需求：** 登录成功后，再请求好友或会话不需要反复输入密码。


源码：[backend/src/main/java/com/example/chat/auth/AuthService.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/auth/AuthService.java)，第 54–69 行。以下是原文件连续节选，未改写为示意代码。

```java
        byte[] bytes = new byte[32];
        random.nextBytes(bytes);
        String token = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
        String key = clientDeviceKey == null ? java.util.UUID.randomUUID().toString() : clientDeviceKey;
        devices.upsert(java.util.UUID.randomUUID().toString(), account.id(), key,
                deviceName == null || deviceName.isBlank() ? "浏览器设备" : deviceName.strip());
        String deviceId = devices.findId(account.id(), key);
        revokeSessions(deviceId);
        if (validToken(oldToken)) {
            String oldHash=hashToken(oldToken);
            sessions.delete(oldHash);
            events.publishEvent(new SessionsRevoked(java.util.List.of(oldHash)));
        }
        sessions.insert(hashToken(token), account.id(), Instant.now().plus(SESSION_TTL), deviceId);
        return new LoginResult(view(account,hashToken(token)), token);
    }
```

源码：[backend/src/main/java/com/example/chat/auth/AuthController.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/auth/AuthController.java)，第 43–46 行。以下是原文件连续节选，未改写为示意代码。

```java
    private String cookie(String value, long seconds) {
        return ResponseCookie.from(COOKIE_NAME, value).httpOnly(true).sameSite("Strict")
                .path("/api").maxAge(seconds).build().toString();
    }
```

**代码怎样完成：** SecureRandom 生成 32 字节，编码成 token；sessions.insert 收到的是 hashToken(token)。原 token 通过 HttpOnly、SameSite Strict、Path=/api 的 Cookie 交给浏览器，TTL 是 12 小时。当前本地 HTTP Cookie 没设 Secure；这不是公网 HTTPS 配置已经完成的证明。返回的 user 公开资料与 Cookie 凭证不是一回事。

**怎样核对：** 从 AuthController.login 的 Set-Cookie 看起；不要把 token 贴进文档或日志。

**现有验证入口：** [backend/src/test/java/com/example/chat/auth/AuthIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/auth/AuthIntegrationTest.java) 的 loginMeLogoutRevokesServerSession。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R04 刷新页面时先向后端确认登录，过期或撤销的凭证不能继续用

**具体需求：** 刷新后继续进入自己的聊天；过期后回到登录，不仅凭前端记住一个用户号就放行。


源码：[backend/src/main/java/com/example/chat/auth/AuthService.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/auth/AuthService.java)，第 71–81 行。以下是原文件连续节选，未改写为示意代码。

```java
    public UserView currentUser(String token) {
        UserAccount account = validToken(token) ? sessions.findUser(hashToken(token)) : null;
        if (account == null) throw new AuthException(HttpStatus.UNAUTHORIZED, "NOT_LOGGED_IN", "请先登录，或重新登录后继续");
        String hash=hashToken(token);
        long now=System.currentTimeMillis();
        lastTouches.compute(hash,(key,last)-> {
            if(last==null || now-last>=60000) { devices.touch(hash); return now; }
            return last;
        });
        return view(account,hash);
    }
```

源码：[backend/src/main/java/com/example/chat/auth/SessionMapper.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/auth/SessionMapper.java)，第 15–22 行。以下是原文件连续节选，未改写为示意代码。

```java
    @Select("""
        SELECT u.id, u.username, u.password_hash, u.nickname FROM users u
        JOIN login_sessions s ON s.user_id = u.id
        JOIN devices d ON d.id=s.device_id AND d.user_id=s.user_id
        WHERE s.token_hash = #{hash} AND s.expires_at > CURRENT_TIMESTAMP(6)
          AND s.revoked_at IS NULL AND d.revoked_at IS NULL
        """)
    UserAccount findUser(@Param("hash") String hash);
```

**代码怎样完成：** findUser 同时检查 token 哈希、过期时间、会话撤销和设备撤销，任何一项无效就查不到用户。currentUser 查不到就抛 NOT_LOGGED_IN。前端 App 恢复时调用 /api/auth/me；用户号和 loginId 无法代替 Cookie。

**怎样核对：** 对照前端 api/auth.ts 的 getCurrentUser 和 App.vue 的恢复登录逻辑。

**现有验证入口：** [backend/src/test/java/com/example/chat/auth/AuthIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/auth/AuthIntegrationTest.java) 的 missingAndExpiredSessionsAreRejected。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R05 退出登录真正撤销服务端状态

**具体需求：** 点击退出后，旧请求和该设备旧连接应不能继续聊天。


源码：[backend/src/main/java/com/example/chat/auth/AuthService.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/auth/AuthService.java)，第 87–93 行。以下是原文件连续节选，未改写为示意代码。

```java
    @Transactional(isolation=org.springframework.transaction.annotation.Isolation.READ_COMMITTED)
    public void logout(String token) {
        if (!validToken(token)) return;
        String hash=hashToken(token);
        var account=sessions.findUser(hash);
        if(account!=null) revokeDevice(token, sessions.deviceId(hash));
    }
```

源码：[backend/src/main/java/com/example/chat/auth/AuthController.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/auth/AuthController.java)，第 37–41 行。以下是原文件连续节选，未改写为示意代码。

```java
    @PostMapping("/logout")
    public ResponseEntity<Void> logout(@CookieValue(name = COOKIE_NAME, required = false) String token) {
        auth.logout(token);
        return ResponseEntity.noContent().header(HttpHeaders.SET_COOKIE, cookie("", 0)).build();
    }
```

**代码怎样完成：** auth.logout 先找到当前设备，再撤销该设备登录会话；Controller 同时把 Cookie 的存活时间改为 0。不是只在页面隐藏聊天框。其他设备单独保留，设备撤销细节在后文。

**怎样核对：** 退出后再访问 /api/auth/me 应未登录；无需手动删除数据库记录。

**现有验证入口：** [backend/src/test/java/com/example/chat/auth/AuthIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/auth/AuthIntegrationTest.java) 的 loginMeLogoutRevokesServerSession；[backend/src/test/java/com/example/chat/auth/DeviceIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/auth/DeviceIntegrationTest.java) 的 revocationInvalidatesCookieTicketsSendAndSyncButLeavesOtherDevice。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R06 输入不合法时给出可识别错误

**具体需求：** 空账号、超长输入、非预期 JSON 不应直接变成数据库驱动报错。


源码：[backend/src/main/java/com/example/chat/auth/AuthController.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/auth/AuthController.java)，第 48–54 行。以下是原文件连续节选，未改写为示意代码。

```java
    public record LoginRequest(
        @NotBlank @Pattern(regexp = "[a-zA-Z0-9_]{1,32}") String username,
        @NotBlank @Size(max = 72) String password,
        @Pattern(regexp = "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}") String clientDeviceKey,
        @Size(max = 80) String deviceName
    ) {}
}
```

源码：[backend/src/main/java/com/example/chat/auth/ApiExceptionHandler.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/auth/ApiExceptionHandler.java)，第 26–29 行。以下是原文件连续节选，未改写为示意代码。

```java
    @ExceptionHandler({MethodArgumentNotValidException.class, HttpMessageNotReadableException.class})
    ResponseEntity<ApiError> invalidInput(Exception exception) {
        return ResponseEntity.badRequest().body(error("INVALID_INPUT", "请求内容无效，请检查必填字段、数据类型和长度"));
    }
```

**代码怎样完成：** @Valid 触发 DTO 上的 NotBlank、Pattern、Size。异常处理器把校验或 JSON 解析失败转为 400 / INVALID_INPUT。长度、格式校验与“你是否有权限做这件事”是两层，后者仍要查登录与成员身份。

**怎样核对：** 找 Controller 方法参数前的 @Valid；仅在 DTO 写注解而没有触发校验并不等于接口已经校验。

**现有验证入口：** [backend/src/test/java/com/example/chat/auth/AuthIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/auth/AuthIntegrationTest.java) 的 validatesInputAndRejectsCrossSiteMutations。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R07 旧标签页不能无声借用同浏览器的新登录身份

**具体需求：** 标签 A 登录 Alice，后来同一浏览器切换登录 Bob；旧 A 页的聊天请求应失效。


源码：[backend/src/main/java/com/example/chat/auth/AuthRequestFilter.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/auth/AuthRequestFilter.java)，第 26–37 行。以下是原文件连续节选，未改写为示意代码。

```java
            String pageLogin=request.getHeader("X-Chat-Login");
            if(pageLogin!=null && !request.getRequestURI().equals("/api/auth/login")) {
                String token=null;
                if(request.getCookies()!=null) for(var cookie:request.getCookies())
                    if(AuthController.COOKIE_NAME.equals(cookie.getName())) token=cookie.getValue();
                String hash=token==null?"":AuthService.hashToken(token);
                if(sessions.findUser(hash)==null || !pageLogin.equals(sessions.browserStateId(hash))) {
                    response.setStatus(401); response.setContentType("application/json;charset=UTF-8");
                    response.getWriter().write("{\"code\":\"SESSION_CHANGED\",\"message\":\"本设备登录已失效或身份已变化，请重新登录\"}");
                    return;
                }
            }
```

源码：[frontend/src/api/sessionScope.ts](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/frontend/src/api/sessionScope.ts)，第 18–24 行。以下是原文件连续节选，未改写为示意代码。

```typescript
export function setLoginScope(next: string) { clearChatStorage(next); loginId = next }
export function invalidateLogin(expected: string) {
  if (expected && expected === loginId) {
    clearChatStorage(); loginId = ''
    window.dispatchEvent(new Event('chat-session-invalid'))
  }
}
```

**代码怎样完成：** 前端给 API 带公开 X-Chat-Login，过滤器把它与 Cookie 对应的 browser_state_id 比较；不一致返回 401。invalidateLogin 也核对预期 loginId，避免迟到的旧请求把新身份清掉。公开 loginId 是防混用范围编号，不能认证身份。

**怎样核对：** 看 DeviceIntegrationTest 中 stalePageCannotUseNewCookieAndDeviceNumberCannotReplaceCredential。

**现有验证入口：** [backend/src/test/java/com/example/chat/auth/DeviceIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/auth/DeviceIntegrationTest.java)。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R08 项目的 POST API 拒绝不符合规则的来源

**具体需求：** 聊天页面发出的 POST 带约定头；不被允许的 Origin 或缺少 fetch 头的 POST 被拒绝。


源码：[backend/src/main/java/com/example/chat/auth/AuthRequestFilter.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/auth/AuthRequestFilter.java)，第 38–49 行。以下是原文件连续节选，未改写为示意代码。

```java
            if ("POST".equals(request.getMethod())) {
                String origin = request.getHeader("Origin");
                // 自定义请求头不能由跨站表单提交；不提供 CORS 放行。
                if (!"fetch".equals(request.getHeader("X-Requested-With")) ||
                    (origin != null && !origins.allowedOrigins().contains(origin))) {
                    response.setStatus(403);
                    response.setContentType("application/json;charset=UTF-8");
                    response.getWriter().write("{\"code\":\"FORBIDDEN_ORIGIN\",\"message\":\"请求来源不被允许，请从本项目页面操作\"}");
                    return;
                }
            }
        }
```

**代码怎样完成：** 此分支只匹配 POST，检查 X-Requested-With 和允许 Origin；没有提供跨站 CORS 放行。不要把这段描述为所有 HTTP 方法都经过相同 POST 来源规则，DELETE 移除成员仍依靠登录、SameSite Cookie 和业务权限等机制。

**怎样核对：** 读 HttpOriginTest；本项说明当前明确存在的检查范围，不声称完成了全部安全审计。

**现有验证入口：** [backend/src/test/java/com/example/chat/auth/HttpOriginTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/auth/HttpOriginTest.java)。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

## 附录 A03 好友模块的小需求

### R09 按账号前缀搜索用户，排除自己，最多返回 20 个

**具体需求：** 输入 bo 能找 bob；输入自己不会把自己列成可加好友对象。


源码：[backend/src/main/java/com/example/chat/friend/FriendService.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/friend/FriendService.java)，第 21–33 行。以下是原文件连续节选，未改写为示意代码。

```java
    public List<FriendDtos.SearchResult> search(long me, String prefix) {
        String value = prefix == null ? "" : prefix.trim();
        if (!value.matches("[a-zA-Z0-9_]{1,32}")) throw bad("INVALID_SEARCH", "请输入 1–32 位字母、数字或下划线账号前缀");
        return friends.search(me, value.replace("_", "!_")).stream().map(p -> {
            String relation = "NONE";
            if (friends.isFriend(me, p.id())) relation = "FRIEND";
            else {
                var pending = friends.pendingForDisplay(pair(me, p.id()));
                if (pending != null) relation = pending.fromUserId() == me ? "OUTGOING" : "INCOMING";
            }
            return new FriendDtos.SearchResult(Long.toString(p.id()), p.username(), p.nickname(), relation);
        }).toList();
    }
```

源码：[backend/src/main/java/com/example/chat/friend/FriendMapper.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/friend/FriendMapper.java)，第 19–20 行。以下是原文件连续节选，未改写为示意代码。

```java
    @Select("SELECT id, username, nickname FROM users WHERE id <> #{me} AND username LIKE CONCAT(#{prefix}, '%') ESCAPE '!' ORDER BY username LIMIT 20")
    List<PersonRow> search(@Param("me") long me, @Param("prefix") String prefix);
```

**代码怎样完成：** 先限制前缀只能是 1–32 位字母数字下划线，再把 _ 转为 !_，因为 SQL LIKE 中 _ 原本表示任意单字符。SQL 用 LIKE prefix% 做前缀匹配、排除 me、LIMIT 20；不是全站昵称全文搜索。返回时补 FRIEND/OUTGOING/INCOMING/NONE 状态。

**怎样核对：** 搜索下划线账号时应按字面下划线匹配；结果里能看到已是好友或已有申请。

**现有验证入口：** [backend/src/test/java/com/example/chat/friend/FriendIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/friend/FriendIntegrationTest.java) 的 searchIsBoundAndSelfIsExcluded。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R10 不能加自己，也不能向不存在的人申请

**具体需求：** 即使绕过页面直接调用后端，也必须验证两个用户号。


源码：[backend/src/main/java/com/example/chat/friend/FriendService.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/friend/FriendService.java)，第 93–99 行。以下是原文件连续节选，未改写为示意代码。

```java
    private void lockPair(long a, long b) {
        if (a == b) throw bad("SELF_FRIENDSHIP", "不能添加自己或与自己创建单聊");
        if (a <= 0 || b <= 0) throw bad("INVALID_USER", "用户编号无效");
        var first = friends.lockUser(Math.min(a, b));
        var second = friends.lockUser(Math.max(a, b));
        if (first == null || second == null) throw new ChatException(HttpStatus.NOT_FOUND, "USER_NOT_FOUND", "用户不存在");
    }
```

**代码怎样完成：** 相同号报 SELF_FRIENDSHIP，非正数报 INVALID_USER。按小号再大号锁用户，检查两人都存在；大家沿用同一加锁顺序，减少双方同时操作时交叉等待。apply 和 openDirect 都复用它。

**怎样核对：** 页面通常不会展示自己；测试和 lockPair 才展示绕过页面后的保护。

**现有验证入口：** [backend/src/test/java/com/example/chat/friend/FriendIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/friend/FriendIntegrationTest.java) 的 onlyRecipientMayDecideAndNonFriendsCannotCreateConversation。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R11 申请结果未知时用原编号重试，不重复创建

**具体需求：** 点击申请网络超时，重试同一次申请应回到同一条记录；不能用同编号改成另一目标。


源码：[backend/src/main/java/com/example/chat/friend/FriendService.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/friend/FriendService.java)，第 37–53 行。以下是原文件连续节选，未改写为示意代码。

```java
    @Transactional
    public FriendDtos.RequestView apply(long me, long other, String clientId) {
        if (clientId == null || !clientId.matches("[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}"))
            throw bad("INVALID_REQUEST_ID", "申请编号无效，请刷新后重试");
        lockPair(me, other);
        var previous = friends.byClientId(me, clientId);
        if (previous != null) {
            if (previous.toUserId() != other) throw conflict("REQUEST_ID_CONFLICT", "同一申请编号不能更换目标用户");
            return view(previous);
        }
        if (friends.isFriend(me, other)) throw conflict("ALREADY_FRIENDS", "你们已经是好友，可以直接发消息");
        var pending = friends.pending(pair(me, other));
        if (pending != null) throw conflict("REQUEST_PENDING", pending.fromUserId() == me
                ? "已有待处理申请，请等待对方处理" : "对方已向你申请，请在收到的申请中处理");
        friends.insertRequest(me, other, clientId);
        return view(friends.lockRequest(friends.lastId()));
    }
```

**代码怎样完成：** clientId 是这一申请的身份证。先锁住双方，再查 (me,clientId)；存在且目标相同返回原结果，目标不同报 REQUEST_ID_CONFLICT。数据库还有唯一约束兜底，前端会保留待确认申请的原编号。换新编号代表新操作，不是原操作重试。

**怎样核对：** 看 FriendMapper.byClientId 和 V3 的 uk_friend_requests_client。

**现有验证入口：** [backend/src/test/java/com/example/chat/friend/FriendIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/friend/FriendIntegrationTest.java) 的 originalRequestIdRetriesAndDifferentTargetConflicts、concurrentSameApplicationWritesOneRow。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R12 双方同一时间互相申请，只保留一条待处理申请

**具体需求：** Alice 申请 Bob，Bob 同时申请 Alice；系统不应直接自动成为好友，也不能堆两条相反待处理记录。


源码：[backend/src/main/resources/db/migration/V3__friends_and_requests.sql](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/resources/db/migration/V3__friends_and_requests.sql)，第 7–14 行。以下是原文件连续节选，未改写为示意代码。

```sql
    pending_pair_key VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin
        GENERATED ALWAYS AS (CASE WHEN status = 'PENDING'
            THEN CONCAT(LEAST(from_user_id, to_user_id), ':', GREATEST(from_user_id, to_user_id))
            ELSE NULL END) STORED,
    created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    decided_at TIMESTAMP(6) NULL,
    CONSTRAINT uk_friend_requests_client UNIQUE (from_user_id, client_request_id),
    CONSTRAINT uk_friend_requests_pending_pair UNIQUE (pending_pair_key),
```

**代码怎样完成：** 生成列把两人排序后变成 1:2；反向仍是 1:2。只有 PENDING 才生成该键，唯一约束使同一对人只能有一个待处理申请。接受或拒绝后键变 NULL，之后允许新的申请；Service 还会提前查 pending 并给出可读错误。

**怎样核对：** 阅读测试 simultaneousCrossApplicationsKeepOnePendingAndRequireExplicitAccept；不能把“互相申请”说成“自动同意”。

**现有验证入口：** [backend/src/test/java/com/example/chat/friend/FriendIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/friend/FriendIntegrationTest.java)。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R13 只有收到申请的人可以接受或拒绝，最终决定不能反复改

**具体需求：** Bob 收到 Alice 的申请，只能 Bob 决定；已经接受后不能再改为拒绝。


源码：[backend/src/main/java/com/example/chat/friend/FriendService.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/friend/FriendService.java)，第 55–72 行。以下是原文件连续节选，未改写为示意代码。

```java
    @Transactional
    public FriendDtos.RequestView respond(long me, long requestId, boolean accept) {
        var initial = friends.request(requestId);
        if (initial == null || initial.toUserId() != me) throw missingRequest();
        // 所有写操作先按 ID 顺序锁用户，再锁申请，避免双方同时操作时交叉加锁。
        lockPair(initial.fromUserId(), initial.toUserId());
        var request = friends.lockRequest(requestId);
        if (request == null || request.toUserId() != me) throw missingRequest();
        String decision = accept ? "ACCEPTED" : "REJECTED";
        if (request.status().equals(decision)) return view(request);
        if (!request.status().equals("PENDING")) throw conflict("REQUEST_ALREADY_HANDLED", "申请已处理，不能更改原处理结果");
        if (accept) {
            friends.insertFriendship(request.fromUserId(), request.toUserId());
            friends.insertFriendship(request.toUserId(), request.fromUserId());
        }
        friends.decide(requestId, decision);
        return view(friends.lockRequest(requestId));
    }
```

**代码怎样完成：** 先比较 toUserId 和 me，再按双方顺序锁用户，重新锁申请和核对接收者。相同决定重试直接返回；已非 PENDING 且决定不同就报冲突。初次接受会写两条方向相反的 friendship，和申请改 ACCEPTED 在一个事务内完成；拒绝则不写好友关系。

**怎样核对：** 画出 PENDING→ACCEPTED 或 PENDING→REJECTED 两条分支；没有 ACCEPTED→REJECTED。

**现有验证入口：** [backend/src/test/java/com/example/chat/friend/FriendIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/friend/FriendIntegrationTest.java) 的 acceptCreatesBothDirectionsOnceAndDecisionCannotChange、secondFriendshipInsertFailureRollsBackBothRelationsAndDecision。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R14 好友列表查询双向关系；只有互为好友才能发起单聊

**具体需求：** 接受申请后双方好友页都有对方；陌生人不能只猜用户号就建立单聊。


源码：[backend/src/main/java/com/example/chat/friend/FriendMapper.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/friend/FriendMapper.java)，第 22–23 行。以下是原文件连续节选，未改写为示意代码。

```java
    @Select("SELECT u.id, u.username, u.nickname FROM friendships f JOIN users u ON u.id=f.friend_id WHERE f.user_id=#{me} ORDER BY u.username")
    List<PersonRow> friends(@Param("me") long me);
```

源码：[backend/src/main/java/com/example/chat/friend/FriendService.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/friend/FriendService.java)，第 74–78 行。以下是原文件连续节选，未改写为示意代码。

```java
    @Transactional
    public ChatDtos.ConversationView openDirect(long me, long other) {
        lockPair(me, other);
        if (!friends.isFriend(me, other) || !friends.isFriend(other, me))
            throw new ChatException(HttpStatus.FORBIDDEN, "FRIENDSHIP_REQUIRED", "请先成为好友，再发起单聊");
```

**代码怎样完成：** friendships 每一行描述“我列表中的一个好友”，接受时写 A→B 与 B→A。openDirect 同时验证两个方向，缺任一方向报 FRIENDSHIP_REQUIRED。申请记录和好友关系是两张表，PENDING 还不是好友。

**怎样核对：** alice/bob 演示环境可能已有好友关系；要体验申请，选尚未建立关系的演示用户。已有数据并不保证初始为空。

**现有验证入口：** [backend/src/test/java/com/example/chat/friend/FriendIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/friend/FriendIntegrationTest.java) 的 onlyRecipientMayDecideAndNonFriendsCannotCreateConversation。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R15 同一对好友重复进入聊天，复用一个单聊会话

**具体需求：** Alice 先打开与 Bob 的聊天；Bob 再打开与 Alice 的聊天，两者应进入同一个 conversationId。


源码：[backend/src/main/java/com/example/chat/friend/FriendService.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/friend/FriendService.java)，第 79–86 行。以下是原文件连续节选，未改写为示意代码。

```java
        String pairKey = pair(me, other);
        Long id = chats.findDirectId(pairKey);
        if (id == null) {
            chats.insertDirect(pairKey);
            id = chats.lastInsertedConversationId();
            chats.insertMember(id, me);
            chats.insertMember(id, other);
        }
```

源码：[backend/src/main/java/com/example/chat/friend/FriendService.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/friend/FriendService.java)，第 105–105 行。以下是原文件连续节选，未改写为示意代码。

```java
    private static String pair(long a, long b) { return Math.min(a, b) + ":" + Math.max(a, b); }
```

**代码怎样完成：** pair 排序为 min:max，先找 direct_pair_key，找不到才插会话及两条成员关系。lockPair 让这对人的创建串行，数据库唯一约束进一步保护。消息是挂在会话上的，重复点“发消息”不会生成许多相同对象的会话。

**怎样核对：** 对照 V2 的 uk_conversations_direct_pair 和 FriendIntegrationTest 的并发打开检查。

**现有验证入口：** [backend/src/test/java/com/example/chat/friend/FriendIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/friend/FriendIntegrationTest.java) 的 concurrentRepeatedAcceptAndConversationOpenAreUnique。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

## 附录 A04 群聊模块的其他小需求

### R16 创建有名称的群，自动加入群主和所选好友

**具体需求：** 选择 1–49 名好友建群；群主自己自动加入，总人数最多 50。


源码：[backend/src/main/java/com/example/chat/group/GroupService.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/group/GroupService.java)，第 23–35 行。以下是原文件连续节选，未改写为示意代码。

```java
        String name=body.name()==null?"":body.name().trim();
        if(name.isBlank() || name.length()>60 || name.chars().anyMatch(Character::isISOControl))
            throw bad("INVALID_GROUP_NAME","群名称需要 1–60 个字符，不能包含控制字符");
        if(body.clientRequestId()==null || !body.clientRequestId().matches("[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}"))
            throw bad("INVALID_REQUEST_ID","建群请求编号无效");
        if(body.memberIds()==null || body.memberIds().isEmpty() || body.memberIds().size()>49)
            throw bad("GROUP_SIZE_LIMIT","创建时请选择 1–49 名好友，每群最多 50 人");
        var members=new TreeSet<Long>();
        for(String id:body.memberIds()) {
            long user=id(id);
            if(user==me) throw bad("INVALID_GROUP_MEMBER","不需要选择自己，群主会自动加入");
            members.add(user);
        }
```

源码：[backend/src/main/java/com/example/chat/group/GroupService.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/group/GroupService.java)，第 45–51 行。以下是原文件连续节选，未改写为示意代码。

```java
        for(long user:members) requireFriend(me,user);
        groups.insert(name,me,body.clientRequestId(),hash);
        long group=chats.lastInsertedConversationId();
        groups.join(group,me,"OWNER",1);
        for(long user:members) groups.join(group,user,"MEMBER",1);
        return conversation(me,group);
    }
```

**代码怎样完成：** 群名 trim 后不能为空、最多 60 个 Java 字符单位、不能含控制字符。原始选择列表最多 49，TreeSet 去重并排序，不允许把自己放入选择列表。逐个验证互为好友，写 GROUP 会话、OWNER 成员、MEMBER 成员；事务失败时一起回滚。

**怎样核对：** 创建成功后到群详情看角色和人数。Java length 对部分表情按两个 UTF-16 单元计数，不应说成所有可见字符都只算一个。

**现有验证入口：** [backend/src/test/java/com/example/chat/group/GroupIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/group/GroupIntegrationTest.java) 的 validatesNameInitialMembersFriendshipAndRequestId、createFailureRollsBackConversationAndAllMemberships。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R17 建群原编号重试返回原群，不能偷偷修改群名或成员

**具体需求：** 网络结果未知时点“原编号重试建群”；同请求号不生成第二个群。


源码：[backend/src/main/java/com/example/chat/group/GroupService.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/group/GroupService.java)，第 36–44 行。以下是原文件连续节选，未改写为示意代码。

```java
        String hash=hash(name+"\n"+members);
        // 同一创建者的请求先串行化；不以群名判断是否重复。
        if(friends.lockUser(me)==null) throw missing();
        var previous=groups.byRequest(me,body.clientRequestId());
        if(previous!=null) {
            if(!previous.createPayloadHash().equals(hash)) throw conflict("CREATE_REQUEST_CONFLICT","同一建群编号不能更换群名称或成员");
            if(!previous.status().equals("ACTIVE")) throw missing();
            return conversation(me,previous.id());
        }
```

**代码怎样完成：** 创建者用户行锁使同一人的并发请求串行；把规范化群名与去重排序后的成员做哈希。旧编号的哈希相同返回旧群，不同报 CREATE_REQUEST_CONFLICT。相同群名本身不表示重复，不同编号可以创建同名群。

**怎样核对：** 看页面 pending 和 sessionStorage 保存建群参数，失败后保留原编号；GroupIntegrationTest 会换成员顺序验证仍复用。

**现有验证入口：** [backend/src/test/java/com/example/chat/group/GroupIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/group/GroupIntegrationTest.java) 的 createsOwnerAndMembersWithIdempotentCanonicalPayload、concurrentCreateRetriesHaveOneGroup。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R18 只有当前群成员能看群详情和成员列表

**具体需求：** 外人知道群号，也不能查看群名称、成员和群主资料。


源码：[backend/src/main/java/com/example/chat/group/GroupService.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/group/GroupService.java)，第 53–54 行。以下是原文件连续节选，未改写为示意代码。

```java
    @Transactional
    public GroupDtos.Detail detail(long me,long group) { return detailOf(requireMember(me,group)); }
```

源码：[backend/src/main/java/com/example/chat/group/GroupMapper.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/group/GroupMapper.java)，第 32–33 行。以下是原文件连续节选，未改写为示意代码。

```java
    @Select("SELECT u.id,u.username,u.nickname,m.role,m.joined_seq FROM conversation_members m JOIN users u ON u.id=m.user_id WHERE m.conversation_id=#{group} AND m.status='ACTIVE' ORDER BY m.role DESC,u.id")
    List<MemberRow> members(@Param("group") long group);
```

**代码怎样完成：** detail 先 requireMember，再 detailOf 查询成员。members SQL 只列 ACTIVE 成员；已被移除的人不在当前列表。前面 requireMember 同时限制 ACTIVE 群和 ACTIVE 操作者。

**怎样核对：** 用未入群用户请求该群详情应 404；群成员看到的是有效成员而不是完整离退群档案。

**现有验证入口：** [backend/src/test/java/com/example/chat/group/GroupIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/group/GroupIntegrationTest.java) 的 createsOwnerAndMembersWithIdempotentCanonicalPayload、httpAuthenticationAndOwnershipAreEnforced。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R19 只有群主能邀请自己的好友，群满 50 人不能继续加

**具体需求：** 群主可以加自己的好友；成员不能邀请；群主不能随意添加陌生人。


源码：[backend/src/main/java/com/example/chat/group/GroupService.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/group/GroupService.java)，第 56–67 行。以下是原文件连续节选，未改写为示意代码。

```java
    @Transactional
    public GroupDtos.Detail invite(long me,long group,long user) {
        var row=requireOwner(me,group);
        if(user==me) throw bad("INVALID_GROUP_MEMBER","群主已经在群内");
        requireFriend(me,user);
        if(!"ACTIVE".equals(groups.memberStatus(group,user))) {
            if(groups.size(group)>=50) throw conflict("GROUP_FULL","群人数已达 50 人上限");
            // 与发送锁同一个会话行；下一条 seq 才是新成员可见的第一条。
            groups.join(group,user,"MEMBER",row.lastSeq()+1);
        }
        return detailOf(row);
    }
```

源码：[backend/src/main/java/com/example/chat/group/GroupService.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/group/GroupService.java)，第 103–106 行。以下是原文件连续节选，未改写为示意代码。

```java
    private void requireFriend(long me,long user) {
        if(!friends.isFriend(me,user) || !friends.isFriend(user,me))
            throw new ChatException(HttpStatus.FORBIDDEN,"FRIENDSHIP_REQUIRED","只能邀请自己的好友加入群聊");
    }
```

**代码怎样完成：** 先 requireOwner，再拒绝邀请自己，再 requireFriend 验证双方关系。目标非 ACTIVE 时才检查人数和执行 join；对已经在群的成员重复邀请不会重置其入群边界。人数判断在锁住群行的同一事务，避免多人同时检查都小于 50 后一起加入超员。

**怎样核对：** 前端禁用不是唯一保护，直接调用 Service 也检查上限。

**现有验证入口：** [backend/src/test/java/com/example/chat/group/GroupIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/group/GroupIntegrationTest.java) 的 onlyOwnerCanInviteRemoveOrDissolveAndOwnerCannotLeave、concurrentInvitesRespectFiftyPersonLimitAndDuplicateAtLimitWorks。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R20 新入群或重新入群只能看本次加入后的消息

**具体需求：** 群已有 100 条时邀请 Bob；Bob 从第 101 条开始可见，退群再加入也不能用旧身份读取更早消息。


源码：[backend/src/main/java/com/example/chat/group/GroupMapper.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/group/GroupMapper.java)，第 21–27 行。以下是原文件连续节选，未改写为示意代码。

```java
    @Insert("""
        INSERT INTO conversation_members(conversation_id,user_id,role,joined_seq)
        VALUES(#{group},#{user},#{role},#{seq})
        ON DUPLICATE KEY UPDATE role=VALUES(role),status='ACTIVE',joined_seq=VALUES(joined_seq),
            joined_at=CURRENT_TIMESTAMP(6),membership_version=membership_version+1
        """)
    int join(@Param("group") long group, @Param("user") long user, @Param("role") String role, @Param("seq") long seq);
```

源码：[backend/src/main/java/com/example/chat/chat/ChatMapper.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/chat/ChatMapper.java)，第 63–63 行。以下是原文件连续节选，未改写为示意代码。

```java
    @Select("SELECT COUNT(*) > 0 FROM conversations c JOIN conversation_members m ON m.conversation_id=c.id WHERE c.id=#{conversationId} AND c.status='ACTIVE' AND m.user_id=#{userId} AND m.status='ACTIVE' AND #{seq} >= m.joined_seq")
```

**代码怎样完成：** invite 传 row.lastSeq()+1 作为 joined_seq。首次插入使用这个边界；原成员重入时 upsert 设 ACTIVE、更新 joined_seq 并把 membership_version 加一。历史/补齐 SQL 以及 canRead 都比较消息 seq 与 joined_seq。SQL 的 #{seq} >= m.joined_seq 就是这条业务边界。

**怎样核对：** 如果入群前一条“旧消息”、入群后一条“新消息”，该新成员历史里只能得到新消息。该规则是项目选择的产品行为，不是所有聊天软件都必须这样。

**现有验证入口：** [backend/src/test/java/com/example/chat/group/GroupIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/group/GroupIntegrationTest.java) 的 newJoinHasSequenceBoundaryAndRepeatedInviteDoesNotResetIt、removedAndRejoinedMemberCannotReadOrReplayOldMessages。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R21 普通成员可退出；群主不能直接退出或移除自己

**具体需求：** 普通成员主动退出后失去群访问；群主需解散群，当前没有转让群主流程。


源码：[backend/src/main/java/com/example/chat/group/GroupService.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/group/GroupService.java)，第 76–84 行。以下是原文件连续节选，未改写为示意代码。

```java
    @Transactional
    public void leave(long me,long group) {
        var row=groups.lock(group);
        if(row==null || !row.status().equals("ACTIVE")) throw missing();
        if(row.ownerId()==me) throw bad("OWNER_CANNOT_LEAVE","群主不能直接退出，请使用解散群");
        String status=groups.memberStatus(group,me);
        if(status==null) throw missing();
        if(status.equals("ACTIVE")) groups.leave(group,me,"LEFT");
    }
```

**代码怎样完成：** 先锁群且确认 ACTIVE；ownerId==me 报 OWNER_CANNOT_LEAVE。存在成员记录且 ACTIVE 时改 LEFT。已有非 ACTIVE 成员重复退出不会再次改状态，未知成员报找不到。退出保留关系行和原消息。

**怎样核对：** 区分 LEFT（自己退出）与 REMOVED（群主移除），两者都会使 ACTIVE 权限检查失败。

**现有验证入口：** [backend/src/test/java/com/example/chat/group/GroupIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/group/GroupIntegrationTest.java) 的 exitRejoinAndDissolvePreserveRowsButRevokeAccess。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R22 只有群主能解散群，解散后所有人不能继续访问

**具体需求：** 群主确认解散；不需要逐条物理删除消息才能阻止后续读写。


源码：[backend/src/main/java/com/example/chat/group/GroupService.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/group/GroupService.java)，第 86–91 行。以下是原文件连续节选，未改写为示意代码。

```java
    @Transactional
    public void dissolve(long me,long group) {
        var row=groups.lock(group);
        if(row==null || row.ownerId()!=me) throw missing();
        if(row.status().equals("ACTIVE")) groups.dissolve(group);
    }
```

源码：[backend/src/main/java/com/example/chat/group/GroupMapper.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/group/GroupMapper.java)，第 38–39 行。以下是原文件连续节选，未改写为示意代码。

```java
    @Update("UPDATE conversations SET status='DISSOLVED' WHERE id=#{group}")
    int dissolve(@Param("group") long group);
```

**代码怎样完成：** 检查 ownerId，非群主走不存在/无权访问的 404；ACTIVE 改 DISSOLVED，重复群主解散不会重复修改。所有会话读写查询都检查会话 ACTIVE，所以一处状态改变就撤销群入口。保留旧行不代表用户仍可通过接口读到。

**怎样核对：** 普通成员看不到解散按钮，绕过按钮也过不了后端；看测试中 dissolve 的错误码与 remove 不同。

**现有验证入口：** [backend/src/test/java/com/example/chat/group/GroupIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/group/GroupIntegrationTest.java) 的 onlyOwnerCanInviteRemoveOrDissolveAndOwnerCannotLeave、exitRejoinAndDissolvePreserveRowsButRevokeAccess。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

## 附录 A05 单聊群聊共用的消息小需求

### R23 列表只展示当前有权限的单聊和群聊

**具体需求：** 一个用户不能把别人的会话加入自己的列表；已退出群不继续列出。


源码：[backend/src/main/java/com/example/chat/chat/ChatMapper.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/chat/ChatMapper.java)，第 13–26 行。以下是原文件连续节选，未改写为示意代码。

```java
    @Select("""
        SELECT c.id, c.last_seq, COALESCE(other.id,0) AS partner_id,
               COALESCE(other.username,'') AS partner_username,
               COALESCE(other.nickname,c.group_name) AS partner_nickname,
               c.type, COALESCE(c.group_name,other.nickname) AS title, c.owner_id,
               me.membership_version, me.joined_seq
        FROM conversations c
        JOIN conversation_members me ON me.conversation_id = c.id AND me.user_id = #{userId}
        LEFT JOIN conversation_members them ON c.type='DIRECT' AND them.conversation_id = c.id AND them.user_id <> #{userId}
        LEFT JOIN users other ON other.id = them.user_id
        WHERE c.status='ACTIVE' AND me.status='ACTIVE'
        ORDER BY c.id
        """)
    List<ConversationRow> findConversations(@Param("userId") long userId);
```

**代码怎样完成：** 从 conversations 连接当前人的 conversation_members；WHERE 要求群/会话及成员都 ACTIVE。DIRECT 才连接另一方用户取得昵称，GROUP 使用群名和 ownerId。同一套列表模型支持两种会话。

**怎样核对：** 顺着 ChatController→ChatService.conversations→findConversations 看返回结构。

**现有验证入口：** [backend/src/test/java/com/example/chat/chat/ChatIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/chat/ChatIntegrationTest.java) 的 membersOnlyAndUnauthenticatedHttpRejected；[backend/src/test/java/com/example/chat/group/GroupIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/group/GroupIntegrationTest.java) 的 exitRejoinAndDissolvePreserveRowsButRevokeAccess。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R24 真正发送者来自已认证连接，撤销后的排队发送不能再保存

**具体需求：** 用户不能在消息 JSON 里随意填一个 senderId 冒充他人；设备被撤销后旧连接也不能继续写。


源码：[backend/src/main/java/com/example/chat/chat/ChatSocketController.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/chat/ChatSocketController.java)，第 41–55 行。以下是原文件连续节选，未改写为示意代码。

```java
    private void process(ChatDtos.SendMessageRequest request, Principal sender) {
        Long senderId = users.idForUsername(sender.getName());
        if (senderId == null) throw new ChatException(org.springframework.http.HttpStatus.UNAUTHORIZED,
                "NOT_AUTHENTICATED", "请重新登录后发送消息");
        long conversationId;
        try { conversationId = Long.parseLong(request.conversationId()); }
        catch (RuntimeException exception) { throw new ChatException(org.springframework.http.HttpStatus.BAD_REQUEST,
                "INVALID_CONVERSATION", "会话编号无效"); }
        if(!(sender instanceof ChatSocketAuthorization.SocketUser socketUser))
            throw new ChatException(org.springframework.http.HttpStatus.UNAUTHORIZED,"NOT_AUTHENTICATED","请重新登录");
        ChatService.StoredMessage saved = chats.sendAuthenticated(socketUser, conversationId, request);
        // 消息广播由持久Outbox负责；这里只返回事务已保存回执。
        messaging.convertAndSendToUser(sender.getName(), "/queue/receipts",
                new ChatDtos.SendReceipt(request.clientMessageId(), saved.message().id(), saved.message().seq(), "SAVED"));
    }
```

源码：[backend/src/main/java/com/example/chat/chat/ChatService.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/chat/ChatService.java)，第 24–31 行。以下是原文件连续节选，未改写为示意代码。

```java
    @Transactional
    public StoredMessage sendAuthenticated(ChatSocketAuthorization.SocketUser sender,long conversationId,ChatDtos.SendMessageRequest request) {
        // 与设备撤销串行化：撤销提交后，排队的旧连接发送不能再写消息。
        Long userId=sessions.lockActiveUser(sender.sessionHash());
        if(userId==null || userId!=sender.userId() || sessions.findUser(sender.sessionHash())==null)
            throw new ChatException(HttpStatus.UNAUTHORIZED,"SESSION_EXPIRED","登录已失效，请重新登录");
        return send(userId,conversationId,request);
    }
```

**代码怎样完成：** 发送入口使用 STOMP Principal；再核对 SocketUser 中的登录会话哈希和 userId。锁会话登录行后检查数据库有效性，使撤销与排队发送按顺序处理。服务端不采纳前端声称的发送者号。

**怎样核对：** 对照 ChatDtos.SendMessageRequest 的字段，它携带会话号、clientMessageId 和正文，不携带决定身份的 senderId。

**现有验证入口：** [backend/src/test/java/com/example/chat/chat/ChatIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/chat/ChatIntegrationTest.java) 的 savesActualSenderAndLoadsHistoryInSequence；[backend/src/test/java/com/example/chat/auth/DeviceIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/auth/DeviceIntegrationTest.java) 的 sendQueuedBehindRevocationCannotSave。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R25 空白消息、超长消息、无效请求号不入库

**具体需求：** 直接发空格或超过 2000 个 Java 字符单位的正文应失败，消息序号不消耗。


源码：[backend/src/main/java/com/example/chat/chat/ChatService.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/chat/ChatService.java)，第 84–87 行。以下是原文件连续节选，未改写为示意代码。

```java
        if (request.clientMessageId() == null || !request.clientMessageId().matches("[0-9a-fA-F-]{36}") ||
                request.content() == null || request.content().isBlank() || request.content().length() > 2000) {
            throw new ChatException(HttpStatus.BAD_REQUEST, "INVALID_MESSAGE", "消息不能为空且最多 2000 个字符");
        }
```

**代码怎样完成：** Service 在更新 seq 前先检查。clientMessageId 当前是 36 位十六进制字符/连字符的宽松格式校验，不能夸大成严格解析 UUID。浏览器输入框也有限制，但后端校验才限制绕过页面的请求。

**怎样核对：** 测试 invalidMessagesDoNotAdvanceSequence 检查拒绝后 last_seq 未增加。

**现有验证入口：** [backend/src/test/java/com/example/chat/chat/ChatIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/chat/ChatIntegrationTest.java)。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R26 同一会话消息按 seq 排序，不同人同时发也不撞号

**具体需求：** 同一个群的下一条消息序号只能是 last_seq+1。


源码：[backend/src/main/java/com/example/chat/chat/ChatMapper.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/chat/ChatMapper.java)，第 77–77 行。以下是原文件连续节选，未改写为示意代码。

```java
    @Select("SELECT last_seq FROM conversations WHERE id=#{conversationId} FOR UPDATE")
```

源码：[backend/src/main/java/com/example/chat/chat/ChatService.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/chat/ChatService.java)，第 101–103 行。以下是原文件连续节选，未改写为示意代码。

```java
        long seq = lastSeq + 1;
        chats.updateLastSeq(conversationId, seq);
        chats.insertMessage(conversationId, seq, senderId, request.clientMessageId(), payloadHash, request.content());
```

**代码怎样完成：** send 前面已拿 lockLastSeq 的 FOR UPDATE 锁；在同一事务里读旧值、加一、更新、插消息。另一条发送等前一事务结束再取号。数据库还有 (conversation_id,seq) 唯一约束。热点会话会因此串行，这一设计并不证明高吞吐目标已达成。

**怎样核对：** 在同一群发送多条，看 seq 连续；不能拿全局 messageId 的差值判断此群有无缺消息。

**现有验证入口：** [backend/src/test/java/com/example/chat/chat/ChatIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/chat/ChatIntegrationTest.java) 的 savesActualSenderAndLoadsHistoryInSequence、concurrentRetriesStillWriteOneMessage。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R27 原编号重复发送只保存一条；改正文或改会话必须冲突

**具体需求：** Alice 的消息保存后回执丢了，用原 clientMessageId 和原内容重试应得到原 messageId。


源码：[backend/src/main/java/com/example/chat/chat/ChatService.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/chat/ChatService.java)，第 92–99 行。以下是原文件连续节选，未改写为示意代码。

```java
        ChatMapper.MessageRow previous = chats.findByClientId(senderId, request.clientMessageId());
        if (previous != null) {
            if (previous.conversationId() != conversationId || !previous.payloadHash().equals(payloadHash)) {
                throw new ChatException(HttpStatus.CONFLICT, "CLIENT_MESSAGE_ID_CONFLICT", "消息重试内容与原请求不一致");
            }
            if (!chats.canRead(senderId, conversationId, previous.seq())) throw notFound();
            return new StoredMessage(view(previous), chats.findMemberIds(conversationId));
        }
```

源码：[backend/src/main/resources/db/migration/V2__direct_conversation_messages.sql](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/resources/db/migration/V2__direct_conversation_messages.sql)，第 29–31 行。以下是原文件连续节选，未改写为示意代码。

```sql
    CONSTRAINT uk_messages_conversation_seq UNIQUE (conversation_id, seq),
    CONSTRAINT uk_messages_sender_client UNIQUE (sender_id, client_message_id),
    INDEX idx_messages_history (conversation_id, seq DESC),
```

**代码怎样完成：** 以 (senderId,clientMessageId) 查旧行；比较 conversationId 和正文哈希，不一致报 CLIENT_MESSAGE_ID_CONFLICT；一致且仍可读就返回旧消息，不再分配 seq，不再插 Outbox。唯一约束兜住并发。messageId 防接收重复，clientMessageId 防发送重复，两者用途不同。

**怎样核对：** 同编号同内容重试得到同条；改任一内容或目标会话得到冲突。

**现有验证入口：** [backend/src/test/java/com/example/chat/chat/ChatIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/chat/ChatIntegrationTest.java) 的 repeatedClientIdReturnsSameRowAndConflictingContentFails、concurrentRetriesStillWriteOneMessage。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R28 历史按游标向前翻页，页面内从旧到新显示

**具体需求：** 先看最新 50 条，点击加载更早消息时只取当前最早 seq 以前的消息。


源码：[backend/src/main/java/com/example/chat/chat/ChatService.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/chat/ChatService.java)，第 40–56 行。以下是原文件连续节选，未改写为示意代码。

```java
    @Transactional
    public ChatDtos.MessagePage history(long userId, long conversationId, Long beforeSeq, int requestedLimit) {
        // 与成员变更/发送锁同一行，确保可见范围和本次查询处于同一个权限时点。
        Long snapshot = chats.lockLastSeq(conversationId);
        if (snapshot == null) throw notFound();
        requireMember(userId, conversationId);
        var member = chats.membership(conversationId, userId);
        int limit = Math.max(1, Math.min(requestedLimit, 100));
        long cursor = beforeSeq == null ? Long.MAX_VALUE : beforeSeq;
        List<ChatMapper.MessageRow> rows = chats.findMessages(conversationId, cursor, limit + 1, userId);
        boolean hasMore = rows.size() > limit;
        List<ChatDtos.MessageView> messages = rows.stream().limit(limit).map(ChatDtos::view)
                .sorted(java.util.Comparator.comparingLong(message -> Long.parseLong(message.seq()))).toList();
        String next = messages.isEmpty() ? null : messages.getFirst().seq();
        return new ChatDtos.MessagePage(messages, hasMore, hasMore ? next : null,
                snapshot.toString(), Long.toString(member.membershipVersion()), Long.toString(member.joinedSeq()));
    }
```

源码：[backend/src/main/java/com/example/chat/chat/ChatMapper.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/chat/ChatMapper.java)，第 50–61 行。以下是原文件连续节选，未改写为示意代码。

```java
    @Select("""
        SELECT m.id, m.conversation_id, m.seq, m.sender_id, u.username AS sender_username,
               u.nickname AS sender_nickname, m.client_message_id, m.payload_hash, m.content, m.created_at
        FROM messages m JOIN users u ON u.id=m.sender_id
        JOIN conversation_members cm ON cm.conversation_id=m.conversation_id AND cm.user_id=#{userId}
        JOIN conversations c ON c.id=m.conversation_id
        WHERE m.conversation_id=#{conversationId} AND m.seq < #{beforeSeq}
          AND c.status='ACTIVE' AND cm.status='ACTIVE' AND m.seq >= cm.joined_seq
        ORDER BY m.seq DESC LIMIT #{limit}
        """)
    List<MessageRow> findMessages(@Param("conversationId") long conversationId,
            @Param("beforeSeq") long beforeSeq, @Param("limit") int limit, @Param("userId") long userId);
```

**代码怎样完成：** SQL 按 seq DESC 找更早记录，用 limit+1 判断是否还有下一页，响应前把本页排成 ASC；返回最早 seq 作下一次 beforeSeq。limit 会夹到 1–100。不是 OFFSET 页码分页，后来新消息到达不改变旧游标界限。SQL 同时限制 ACTIVE 与 joined_seq。

**怎样核对：** 打开超过 50 条的会话加载两页；核对边界无重复。消息较少时看不到加载入口是正常情况。

**现有验证入口：** [backend/src/test/java/com/example/chat/chat/ChatIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/chat/ChatIntegrationTest.java) 的 historyPagesHaveNoOverlap、threeHistoryPagesAreCompleteEvenWhenNewMessagesArrive。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R29 非成员不能读取或发送群消息；入群边界继续约束读操作

**具体需求：** 猜到 conversationId 或旧 messageId，也不能绕过成员检查。


源码：[backend/src/main/java/com/example/chat/chat/ChatMapper.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/chat/ChatMapper.java)，第 28–28 行。以下是原文件连续节选，未改写为示意代码。

```java
    @Select("SELECT COUNT(*) > 0 FROM conversation_members m JOIN conversations c ON c.id=m.conversation_id WHERE c.id=#{conversationId} AND m.user_id=#{userId} AND c.status='ACTIVE' AND m.status='ACTIVE'")
```

源码：[backend/src/main/java/com/example/chat/chat/ChatMapper.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/chat/ChatMapper.java)，第 63–63 行。以下是原文件连续节选，未改写为示意代码。

```java
    @Select("SELECT COUNT(*) > 0 FROM conversations c JOIN conversation_members m ON m.conversation_id=c.id WHERE c.id=#{conversationId} AND c.status='ACTIVE' AND m.user_id=#{userId} AND m.status='ACTIVE' AND #{seq} >= m.joined_seq")
```

源码：[backend/src/main/java/com/example/chat/chat/ChatService.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/chat/ChatService.java)，第 111–117 行。以下是原文件连续节选，未改写为示意代码。

```java
    private void requireMember(long userId, long conversationId) {
        if (!chats.isMember(conversationId, userId)) throw notFound();
    }

    private ChatException notFound() {
        return new ChatException(HttpStatus.NOT_FOUND, "CONVERSATION_NOT_FOUND", "会话不存在或你无权访问");
    }
```

**代码怎样完成：** isMember 要求会话与成员都 ACTIVE，canRead 在此基础上要求目标 seq≥joined_seq。send、history、sync 都先检查，实际 SQL 又限制可见范围。群移除、退出、解散后，下一次校验不再通过。不能只靠网页把按钮隐藏。

**怎样核对：** 将本项与 R01 的状态更新一起看：改 REMOVED 之后，isMember 的 ACTIVE 条件就不成立。

**现有验证入口：** [backend/src/test/java/com/example/chat/chat/ChatIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/chat/ChatIntegrationTest.java) 的 membersOnlyAndUnauthenticatedHttpRejected；[backend/src/test/java/com/example/chat/group/GroupIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/group/GroupIntegrationTest.java) 的 removedAndRejoinedMemberCannotReadOrReplayOldMessages。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R30 “已保存”回执与“设备收到”是不同的状态

**具体需求：** 发送方收到 SAVED，只能说明服务端数据库事务已保存，不能当作对方已读。


源码：[backend/src/main/java/com/example/chat/chat/ChatSocketController.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/chat/ChatSocketController.java)，第 51–55 行。以下是原文件连续节选，未改写为示意代码。

```java
        ChatService.StoredMessage saved = chats.sendAuthenticated(socketUser, conversationId, request);
        // 消息广播由持久Outbox负责；这里只返回事务已保存回执。
        messaging.convertAndSendToUser(sender.getName(), "/queue/receipts",
                new ChatDtos.SendReceipt(request.clientMessageId(), saved.message().id(), saved.message().seq(), "SAVED"));
    }
```

**代码怎样完成：** 调用 chats.sendAuthenticated 正常返回后，Spring 事务边界已完成，Controller 才发 SendReceipt。实时消息广播由 Outbox 后台负责，不在这里直接对所有成员发。对方设备的 ACK 是后面另一套协议，用户已读功能尚未实现。

**怎样核对：** 在 ChatView.receiptReceived 看发送状态如何改变，别把 SAVED 文案改成“对方已读”。

**现有验证入口：** [backend/src/test/java/com/example/chat/outbox/OutboxIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/outbox/OutboxIntegrationTest.java) 的 confirmedPublicationDoesNotPretendConsumptionOrDeviceAck。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

## 附录 A06 发送界面中的三个小需求

### R31 发送前保留正文与原请求号，超时后提示结果未知

**具体需求：** 点击发送后连接可能断开，页面保留原文，不能直接断言“肯定没保存”。


源码：[frontend/src/views/ChatView.vue](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/frontend/src/views/ChatView.vue)，第 410–426 行。以下是原文件连续节选，未改写为示意代码。

```vue
async function sendMessage() {
  const content = draft.value.trim()
  if (!active.value || loading.value || !content || content.length > 2000) return
  const item: Outgoing = { conversationId: active.value.id, clientMessageId: crypto.randomUUID(), content,
    membershipVersion: active.value.type === 'GROUP' ? active.value.membershipVersion : undefined,
    createdAt: new Date().toISOString(), state: status.value === 'connected' ? 'unknown' : 'failed',
    reason: status.value === 'connected' ? '消息已暂存，尚未确认保存' : '实时连接尚未就绪，请连接恢复后重试', retryable: true }
  outgoing.value.push(item)
  draft.value = ''
  // 原文和原请求号先尝试落盘，再发送；失败明确降级，仍允许当前页面聊天。
  await persist()
  if (disposed) return
  // 使用响应式数组中的对象，确保计时器里的状态变化会更新 Vue 页面。
  const pending = outgoing.value.find(p => p.clientMessageId === item.clientMessageId)
  if (pending) transmit(pending)
  void scrollBottom()
}
```

源码：[frontend/src/views/ChatView.vue](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/frontend/src/views/ChatView.vue)，第 386–409 行。以下是原文件连续节选，未改写为示意代码。

```vue
function transmit(item: Outgoing) {
  if (item.state === 'sending' || item.state === 'saved') return
  clearTimer(item.clientMessageId)
  if (!currentMembership(item)) { item.state = 'failed'; item.retryable = false; item.reason = '会话或本次成员身份已失效，原文保留'; return }
  if (status.value !== 'connected' || !socket) {
    item.reason = item.state === 'unknown' ? '连接未恢复，原消息仍待确认' : '实时连接尚未就绪，请连接恢复后重试'
    return
  }
  item.state = 'sending'
  item.reason = ''
  try {
    // publish 抛错也保守视为结果未知，只有匹配的确认才能证明保存成功。
    socket.publish(item.conversationId, item.clientMessageId, item.content)
    timers.set(item.clientMessageId, setTimeout(() => {
      timers.delete(item.clientMessageId)
      if (item.state !== 'sending') return
      item.state = 'unknown'
      item.reason = '等待确认超时，可能已保存；请原编号重试'
    }, 8000))
  } catch (error) {
    item.state = 'unknown'
    item.reason = error instanceof Error ? error.message : '尚未确认保存，请原编号重试'
  }
}
```

**代码怎样完成：** sendMessage 创建 UUID，先把待发送对象加入 outgoing，并尝试 persist，再 transmit。8 秒没确认标 unknown；publish 抛错也保守标 unknown。同一待确认对象重试继续使用原 clientMessageId。存储失败时明确降级为内存，不假装已落盘。

**怎样核对：** 读 transmit 与模板“原编号重试”的绑定；在测试环境模拟断线，观察原文仍在待确认列表。

**现有验证入口：** [frontend/tests/stage2.mjs](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/frontend/tests/stage2.mjs)、[frontend/tests/stage7a.mjs](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/frontend/tests/stage7a.mjs)。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R32 切换会话分别保存草稿，重新入群不复用旧成员草稿

**具体需求：** 给 Bob 的半句话切到 Carol 后不能串过去；同一个群重新加入后不用旧身份草稿。


源码：[frontend/src/views/ChatView.vue](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/frontend/src/views/ChatView.vue)，第 145–152 行。以下是原文件连续节选，未改写为示意代码。

```vue
function draftKey(conversation: Conversation) { return conversation.type === 'GROUP' ? `${conversation.id}:${conversation.membershipVersion}` : conversation.id }
watch(draft, value => { if (active.value) drafts.value[draftKey(active.value)] = value; persist() }, { flush: 'sync' })
// 超时提示和重试按钮会增加气泡高度；原本在底部时继续保持按钮可见。
watch(outgoing, () => { if (atBottom.value && !loadingOlder.value) void scrollBottom() }, { deep: true })
const statusText = computed(() => ({
  connecting: '正在连接', connected: '实时在线', disconnected: '连接中断，正在重连', error: detail.value || '连接异常',
}[status.value]))
const stateText: Record<SendState, string> = { sending: '发送中', saved: '已保存', unknown: '结果未知', failed: '发送失败' }
```

**代码怎样完成：** 普通单聊按会话号分草稿，群聊用 conversationId:membershipVersion。监听输入更新对应草稿；持久保存由 persist 和 LocalCache.saveUI 处理。切会话 selectConversation 恢复对应值；成员版本变化时 reconcileMemberships 清旧版本。

**怎样核对：** 写两份未发送草稿，来回切换；对照 selectConversation 的 draft.value 赋值。

**现有验证入口：** [frontend/tests/stage6a.mjs](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/frontend/tests/stage6a.mjs)、[frontend/tests/stage7a.mjs](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/frontend/tests/stage7a.mjs)。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R33 加载旧消息时尽量保留阅读位置，迟到响应不覆盖新会话

**具体需求：** 读到一半加载更早历史，页面不应突然跳到底；用户切去另一个会话时旧请求不能盖过新内容。


源码：[frontend/src/views/ChatView.vue](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/frontend/src/views/ChatView.vue)，第 358–385 行。以下是原文件连续节选，未改写为示意代码。

```vue
async function loadOlder() {
  if (!active.value || !nextBeforeSeq.value || loadingOlder.value || !hasMore.value) return
  loadingOlder.value = true
  const version = selectionVersion
  const conversationId = active.value.id
  const cache = synchronizer.caches.get(conversationId)
  if (!cache) { loadingOlder.value = false; return }
  try {
    const page = await listMessages(conversationId, nextBeforeSeq.value)
    if (version !== selectionVersion || !synchronizer.current(cache)) return
    if (page.membershipVersion !== cache.conversation.membershipVersion) { synchronizer.remove(conversationId); clearActive(); void refreshConversations(); return }
    // 在响应到达时捕获位置，允许用户在等待期间继续滚动。
    const list = messageList.value
    const anchor = list ? [...list.querySelectorAll<HTMLElement>('[data-message-id]')]
      .find(row => row.getBoundingClientRect().bottom > list.getBoundingClientRect().top) : undefined
    const top = anchor?.getBoundingClientRect().top ?? 0
    historyError.value = ''
    cache.hasMore = page.hasMore; cache.nextBeforeSeq = page.nextBeforeSeq
    synchronizer.merge(cache, page.messages)
    hasMore.value = page.hasMore
    nextBeforeSeq.value = page.nextBeforeSeq
    // 历史布局和锚点校正完成前继续保持加载状态，迟到实时回调不能抢先跟随到底部。
    await nextTick()
    if (list && anchor?.isConnected) list.scrollTop += anchor.getBoundingClientRect().top - top
    onScroll()
  } catch (error) { if (version === selectionVersion) historyError.value = error instanceof Error ? error.message : '历史消息加载失败，请重试' }
  finally { if (version === selectionVersion) loadingOlder.value = false }
}
```

**代码怎样完成：** 先记录 selectionVersion 和会话，响应后核对仍是当前选择与缓存。找当前可见消息元素作为 anchor；合并历史、等待 DOM 更新后，按锚点 top 的变化修正 scrollTop。该功能是前端布局与异步响应管理，不是 SQL 排序自动完成的。

**怎样核对：** 在足够长的历史里滚动、加载，核对当前阅读消息位置；再快速切换会话。

**现有验证入口：** [frontend/tests/stage2.mjs](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/frontend/tests/stage2.mjs)。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

## 附录 A07 断线补齐的小需求

### R34 重连后按连续位置分页补齐，固定本轮上界

**具体需求：** 本地已有到 100，断线期间产生 101–180；重连后分页取回这些消息。


源码：[backend/src/main/java/com/example/chat/chat/ChatService.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/chat/ChatService.java)，第 58–80 行。以下是原文件连续节选，未改写为示意代码。

```java
    @Transactional
    public ChatDtos.SyncPage sync(long userId, long conversationId, long afterSeq, Long throughSeq,
            long membershipVersion, int limit) {
        // 与发送和成员操作使用相同的行锁。每一页都重新鉴权，不信任旧游标。
        Long last = chats.lockLastSeq(conversationId);
        if (last == null) throw notFound();
        requireMember(userId, conversationId);
        var member = chats.membership(conversationId, userId);
        if (member.membershipVersion() != membershipVersion)
            throw new ChatException(HttpStatus.CONFLICT, "MEMBERSHIP_CHANGED", "成员身份已变化，请重新打开会话");
        if (limit < 1 || limit > 100 || afterSeq < 0 || afterSeq > last ||
                (throughSeq != null && (throughSeq < afterSeq || throughSeq > last)))
            throw new ChatException(HttpStatus.BAD_REQUEST, "INVALID_SYNC_CURSOR", "补齐游标或每页数量无效，请重新加载会话");
        long upper = throughSeq == null ? last : throughSeq;
        long start = Math.max(afterSeq, Math.max(0, member.joinedSeq() - 1));
        // 固定本轮上界，避免新消息不断到来使补齐永远无法结束。
        List<ChatMapper.MessageRow> rows = chats.findAfter(conversationId, userId, start, upper, limit + 1);
        boolean more = rows.size() > limit;
        var messages = rows.stream().limit(limit).map(ChatDtos::view).toList();
        long next = more ? Long.parseLong(messages.getLast().seq()) : upper;
        return new ChatDtos.SyncPage(messages, more, Long.toString(next), Long.toString(upper),
                Long.toString(member.membershipVersion()), Long.toString(member.joinedSeq()));
    }
```

**代码怎样完成：** afterSeq 是已连续持有的位置，throughSeq 是本轮终点，首轮不传时捕获当前 last。后续页沿用上界，否则群里一直有人说话就可能永远追不上。每页重新验成员和版本，SQL 用 (after,through]。最多 100 条/页，前端请求 50。

**怎样核对：** 用 100→180 的例子推导：第一批 101–150，第二批 151–180；若此时又有 181，下一轮再补。

**现有验证入口：** [backend/src/test/java/com/example/chat/chat/SyncIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/chat/SyncIntegrationTest.java) 的 fixedUpperBoundPagesMatchDatabaseEvenWithConcurrentNewMessages。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R35 乱序或重复收到实时消息时合并去重，不能跳过缺口

**具体需求：** 当前连续到 100，实时先收到 105；不能直接把游标改成 105，漏掉 101–104。


源码：[frontend/src/api/conversationSync.ts](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/frontend/src/api/conversationSync.ts)，第 66–84 行。以下是原文件连续节选，未改写为示意代码。

```typescript
  merge(cache: ConversationCache, incoming: ChatMessage[]) {
    if (!this.current(cache)) return
    const merged = new Map(cache.messages.map(m => [m.id, m]))
    for (const message of incoming) if (message.conversationId === cache.conversation.id &&
      BigInt(message.seq) >= BigInt(cache.conversation.joinedSeq)) merged.set(message.id, message)
    cache.messages = [...merged.values()].sort((a,b) => BigInt(a.seq) < BigInt(b.seq) ? -1 : 1)
    // 向上加载历史后扩大本地连续覆盖范围；同步位置本身不倒退。
    if (cache.baselineSeq !== null && cache.messages[0] && BigInt(cache.messages[0].seq) - 1n < BigInt(cache.baselineSeq)) {
      cache.baselineSeq = (BigInt(cache.messages[0].seq) - 1n).toString()
    }
    if (cache.cursor !== null) {
      const present = new Set(cache.messages.map(m => m.seq))
      let next = BigInt(cache.cursor)
      // 实时收到 105 不能跨过尚未补齐的 101～104。
      while (present.has((next + 1n).toString())) next++
      cache.cursor = next.toString()
    }
    this.changed(cache)
  }
```

**代码怎样完成：** Map 以数据库 message.id 合并，再按 seq 的 BigInt 排序。cursor 只在 next+1 存在时一步步前进。收到 105 可以展示到集合中，但连续位置仍 100，后续 sync 从 100 补。BigInt 与字符串避免 Java BIGINT 在普通 JS Number 中丢精度。

**怎样核对：** 把重复 messageId 和有缺口的 seq 带入代码手工推演；不要直接在真实数据库删消息练习。

**现有验证入口：** [frontend/tests/stage6a.mjs](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/frontend/tests/stage6a.mjs)。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R36 第一次打开只取最新一页作为基线，旧历史按需加载

**具体需求：** 一个群有一万条消息，新设备不必先下载一万条才能显示最近聊天。


源码：[frontend/src/api/conversationSync.ts](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/frontend/src/api/conversationSync.ts)，第 91–105 行。以下是原文件连续节选，未改写为示意代码。

```typescript
      if (cache.cursor === null) {
        const page = await listMessages(cache.conversation.id, undefined, run.signal)
        if (!valid()) return
        if (page.membershipVersion !== cache.conversation.membershipVersion) { this.remove(cache.conversation.id); this.membershipChanged(); return }
        cache.conversation = { ...cache.conversation, joinedSeq: page.joinedSeq }
        cache.nextBeforeSeq = page.nextBeforeSeq; cache.hasMore = page.hasMore
        const baseline = page.messages[0] ? (BigInt(page.messages[0].seq) - 1n).toString() : page.snapshotSeq
        // 基线HTTP返回前可能先到旧Outbox帧；丢弃有意未下载范围的孤立片段，保留新实时消息。
        cache.messages = cache.messages.filter(message => BigInt(message.seq) > BigInt(baseline))
        this.merge(cache, page.messages)
        // 首屏之前是有意未下载的旧历史；snapshotSeq 来自与首屏相同的事务。
        cache.cursor = page.snapshotSeq
        cache.baselineSeq = baseline
        this.merge(cache, [])
      }
```

**代码怎样完成：** listMessages 返回最新页及同一事务快照的 snapshotSeq。最新页第一条前一位是 baseline，cursor 先建立到 snapshotSeq，再处理更晚的实时数据。首屏之前是有意没下载的旧历史；加载旧历史使用另一套 beforeSeq，不要求首次把全部历史存到浏览器。

**怎样核对：** 找 cache.baselineSeq 与 cache.cursor 的不同用途；“没缓存远古历史”不等于“断线补齐丢消息”。

**现有验证入口：** [backend/src/test/java/com/example/chat/chat/SyncIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/chat/SyncIntegrationTest.java) 的 latestPageSnapshotIsBaselineAndOlderHistoryIsIndependent。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R37 成员版本改变或失去权限时，停止旧同步并移除旧缓存入口

**具体需求：** 被移除后重新加入同一群，旧请求响应和旧游标不能沿用为新成员身份。


源码：[frontend/src/api/conversationSync.ts](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/frontend/src/api/conversationSync.ts)，第 29–39 行。以下是原文件连续节选，未改写为示意代码。

```typescript
  ensure(conversation: Conversation) {
    let cache = this.caches.get(conversation.id)
    if (cache && cache.conversation.membershipVersion !== conversation.membershipVersion) {
      this.remove(conversation.id); cache = undefined
    }
    if (!cache) {
      cache = { conversation, messages: [], cursor: null, baselineSeq: null, restored: false, durableCursor: null, nextBeforeSeq: null, hasMore: false, phase: 'idle', error: '' }
      this.caches.set(conversation.id, cache)
    } else cache.conversation = conversation
    return cache
  }
```

源码：[frontend/src/api/conversationSync.ts](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/frontend/src/api/conversationSync.ts)，第 52–64 行。以下是原文件连续节选，未改写为示意代码。

```typescript
  remove(id: string) {
    const cache = this.caches.get(id)
    cache?.run?.abort()
    this.caches.delete(id)
    if (cache) this.retired(id, cache.conversation.membershipVersion)
  }
  pause() {
    for (const cache of this.caches.values()) {
      cache.run?.abort(); cache.run = undefined
      if (cache.phase === 'syncing') cache.phase = 'idle'
      this.changed(cache)
    }
  }
```

**代码怎样完成：** ensure 发现版本变化就 remove；remove 中 abort 在途请求并调用 retired 清理该版本。sync 响应也比对 membershipVersion，401/404 或 MEMBERSHIP_CHANGED 会停止旧路径。后端仍有 R34 的版本核验，前端不能通过不更新页面保留旧权限。

**怎样核对：** 看 SyncIntegrationTest 的重入版本测试和前端 catch 分支。

**现有验证入口：** [backend/src/test/java/com/example/chat/chat/SyncIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/chat/SyncIntegrationTest.java) 的 rejoiningRejectsOldVersionAndCannotReadOldMessagesWithForgedCursor、syncWaitingBehindRemovalChecksNewPermissions。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

## 附录 A08 本地缓存的小需求

### R38 消息、草稿和待确认内容可以在浏览器重新打开后恢复

**具体需求：** 同一次有效登录重新打开页面，恢复已经保存的会话快照、草稿和待确认消息。


源码：[frontend/src/api/localCache.ts](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/frontend/src/api/localCache.ts)，第 4–18 行。以下是原文件连续节选，未改写为示意代码。

```typescript
// 不存凭证。所有公开编号只划分缓存；权限仍由 Java/MySQL 判断。
export const CACHE_DB = 'chujian-cache-v1'
const stores = ['scopes', 'grants', 'conversations', 'ui'] as const
type StoreName = typeof stores[number]
type Scope = { key: string; loginId: string; closed: boolean }
type Grant = { key: string; scope: string; id: string; version: string; active: boolean; generation?: string; hasSnapshot?: boolean }
export interface Snapshot {
  cacheGeneration?: string
  conversation: Conversation
  messages: ChatMessage[]
  baselineSeq: string | null
  cursor: string | null
  nextBeforeSeq: string | null
  hasMore: boolean
}
```

源码：[frontend/src/api/localCache.ts](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/frontend/src/api/localCache.ts)，第 28–29 行。以下是原文件连续节选，未改写为示意代码。

```typescript
export const identityKey = (user: CurrentUser) => `${user.id}:${user.deviceId}:${user.loginId}`
export const conversationDraftKey = (c: Conversation) => c.type === 'GROUP' ? `${c.id}:${c.membershipVersion}` : c.id
```

**代码怎样完成：** IndexedDB 有 scopes/grants/conversations/ui 四类存储。scope 含 userId、deviceId、loginId，会话再带成员版本，不把所有账号缓存混在一个固定数组。保存的是业务数据和公开编号；登录凭证仍是 HttpOnly Cookie，不写进 IndexedDB。

**怎样核对：** 看 LocalCache.reconcile 恢复 snapshots/drafts/outgoing 的分支；浏览器删除站点数据后旧缓存自然不在，需重新取。

**现有验证入口：** [frontend/tests/stage7a.mjs](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/frontend/tests/stage7a.mjs)。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R39 恢复缓存之前先向服务器确认当前身份和会话权限

**具体需求：** 缓存里有某个群的旧消息，若已被踢出，不应登录恢复时先闪出旧群内容。


源码：[frontend/src/views/ChatView.vue](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/frontend/src/views/ChatView.vue)，第 218–251 行。以下是原文件连续节选，未改写为示意代码。

```vue
async function loadConversation() {
  if (booting || disposed) return
  booting = true
  loading.value = true
  detail.value = ''
  try {
    conversations.value = await listConversations()
    if (disposed) return
    // /auth/me 已完成；/conversations 再确认本次成员版本，之后才读取并展示持久内容。
    restoringCache = true
    const restored = await localCache.reconcile(conversations.value)
    if (disposed) return
    drafts.value = { ...restored.drafts, ...tabStored?.drafts, ...drafts.value }
    if (tabStored?.groupVersions) groupVersions.value = tabStored.groupVersions
    const restoredOutgoing = new Map(restored.outgoing.map(item => [item.clientMessageId, item]))
    for (const item of tabStored?.outgoing || []) if (conversations.value.some(c => c.id === item.conversationId &&
      (c.type !== 'GROUP' || c.membershipVersion === item.membershipVersion))) restoredOutgoing.set(item.clientMessageId, item)
    tabStored = null
    for (const item of outgoing.value) restoredOutgoing.set(item.clientMessageId, item)
    outgoing.value = [...restoredOutgoing.values()].map(item => item.state === 'sending'
      ? { ...item, state: 'unknown', reason: '页面重新打开，保存结果尚未确认，请补齐或原编号重试' } : item)
    restoringCache = false; cacheReady = true
    reconcileMemberships(conversations.value)
    synchronizer.reconcile(conversations.value)
    synchronizer.restore(restored.snapshots)
    cacheNotice.value = restored.snapshots.length ? `已从 IndexedDB 恢复 ${restored.snapshots.length} 个会话；继续补齐新消息` : '首次打开会话，从最新一页建立缓存'
    if (conversations.value[0]) void selectConversation(conversations.value[0], false)
    syncAll()
    await reconnect()
  } catch (error) {
    detail.value = `无法完成会话权限确认，暂不展示持久缓存。${error instanceof Error ? error.message : '加载聊天失败'}`
    status.value = 'error'
  } finally { loading.value = false; booting = false }
}
```

**代码怎样完成：** App 已完成 /auth/me；ChatView 再取当前 conversations 和成员版本，成功后才 reconcile、restore 持久数据。服务器权限确认失败时暂不展示持久缓存。因此当前不是完全离线冷启动也能浏览全部旧聊天的产品。

**怎样核对：** 把加载顺序读成“先登录确认→会话确认→缓存恢复”，不能调换成先展示再检查。

**现有验证入口：** [frontend/tests/stage7b.mjs](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/frontend/tests/stage7b.mjs)。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R40 本地事务真正完成后，才把消息算作持久保存

**具体需求：** IndexedDB 的一次 put 成功，后续事务仍可能中止；不能提前 ACK。


源码：[frontend/src/api/localCache.ts](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/frontend/src/api/localCache.ts)，第 57–69 行。以下是原文件连续节选，未改写为示意代码。

```typescript
// 所有写事务都包含 scopes/grants，因此撤销、成员变化与在途写入串行化。
async function transaction<T>(body: (s: Record<StoreName, IDBObjectStore>, result: (value: T) => void) => void): Promise<T> {
  const db = await database()
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction([...stores], 'readwrite', { durability: 'strict' })
    const s = Object.fromEntries(stores.map(name => [name, tx.objectStore(name)])) as Record<StoreName, IDBObjectStore>
    let value: T
    tx.oncomplete = () => resolve(value)
    tx.onabort = () => reject(writeErrors.get(tx) || tx.error || new Error('本地事务已中止，未持久化'))
    tx.onerror = () => { /* 由 abort 统一报告；不阻止浏览器回滚。 */ }
    try { body(s, next => { value = next }) } catch (error) { abort(tx); reject(error) }
  })
}
```

**代码怎样完成：** transaction 创建 readwrite 严格持久偏好的事务；tx.oncomplete 才 resolve，tx.onabort reject。put 的 request success 不等于整个事务成功。saveSnapshot 把消息与连续游标放同一记录提交，返回成功游标后 ChatView 才更新 durableCursor 并触发设备确认。

**怎样核对：** 看 saveSnapshot 的 put 和 ChatView.saveCache 的 await；不要只看一个 onsuccess。

**现有验证入口：** [frontend/tests/stage7b.mjs](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/frontend/tests/stage7b.mjs)、[frontend/tests/stage7c.mjs](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/frontend/tests/stage7c.mjs)。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R41 存储失败时提示降级，不推进持久游标

**具体需求：** 磁盘空间不足、浏览器不支持或事务中止时，当前页面仍可用内存聊天，但需明确提示。


源码：[frontend/src/api/localCache.ts](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/frontend/src/api/localCache.ts)，第 129–131 行。以下是原文件连续节选，未改写为示意代码。

```typescript
  private failure(error: unknown) {
    this.failed(`本地缓存未保存：${error instanceof Error ? error.message : '存储不可用或空间不足'}。当前使用内存；关闭前请复制未确认原文，可重试本地保存。`)
  }
```

源码：[frontend/src/api/localCache.ts](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/frontend/src/api/localCache.ts)，第 268–279 行。以下是原文件连续节选，未改写为示意代码。

```typescript
    } catch (error) { this.failure(error); return null }
  }
  // 仅从已提交事务读取；ACK 调用者不得使用内存 cursor 代替这份快照。
  async committed(c: Conversation): Promise<Snapshot | null> {
    if (this.closed) return null
    return transaction<Snapshot | null>((s,done) => {
      this.guard(s,c,() => {
        const q=s.conversations.get(key(this.scope,c.id,c.membershipVersion))
        q.onsuccess=()=>done(q.result && validSnapshot(q.result,c) && q.result.cacheGeneration ? q.result : null)
      },()=>done(null))
    })
  }
```

**代码怎样完成：** failure 显示“本地缓存未保存”与内存降级；saveSnapshot 失败返回 null，durableCursor 不提前。committed 只读取已提交并通过有效性核对的快照。保存失败后的内容不能宣传为刷新一定不会丢失，页面提供重试本地保存。

**怎样核对：** 看 stage7c 的事务中止场景，核对消息存在于内存但没有提交就不发推进 ACK。

**现有验证入口：** [frontend/tests/stage7c.mjs](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/frontend/tests/stage7c.mjs)。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R42 退出、撤权后，迟到写入和其他标签页不能把旧缓存复活

**具体需求：** 页面旧请求还没结束时退出，不能在清理后又把旧消息写回来。


源码：[frontend/src/api/localCache.ts](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/frontend/src/api/localCache.ts)，第 89–105 行。以下是原文件连续节选，未改写为示意代码。

```typescript
export async function clearPersistentCache(keepLoginId?: string, removeLoginId?: string) {
  // 已排队的事务会先提交，随后本事务清理；更晚的写被墓碑拒绝。
  await transaction<void>((s, done) => {
    const request = s.scopes.getAll()
    request.onsuccess = () => {
      for (const scope of request.result as Scope[]) if (scope.loginId !== keepLoginId && (!removeLoginId || scope.loginId === removeLoginId)) {
        s.scopes.put({ ...scope, closed: true })
        if (!scope.closed) request.transaction!.addEventListener('complete', () => broadcast({ type: 'logout', loginId: scope.loginId }))
        for (const name of ['grants', 'conversations', 'ui'] as const) {
          const rows = s[name].getAll()
          rows.onsuccess = () => { for (const row of rows.result) if (row.scope === scope.key) s[name].delete(row.key) }
        }
      }
      done()
    }
  })
}
```

源码：[frontend/src/api/localCache.ts](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/frontend/src/api/localCache.ts)，第 221–232 行。以下是原文件连续节选，未改写为示意代码。

```typescript
  private guard(s: Record<StoreName, IDBObjectStore>, c: Conversation, action: () => void, denied: () => void) {
    const scope = s.scopes.get(this.scope)
    scope.onsuccess = () => {
      if (this.closed || !scope.result || scope.result.closed) { denied(); return }
      const grant = s.grants.get(key(this.scope, c.id))
      grant.onsuccess = () => {
        if (!grant.result?.active || grant.result.version !== c.membershipVersion ||
          (this.generations.has(key(c.id,c.membershipVersion)) && this.generations.get(key(c.id,c.membershipVersion)) !== grant.result.generation)) { denied(); return }
        action()
      }
    }
  }
```

**代码怎样完成：** 清理先在 scopes 写 closed 墓碑，再删内容；所有写事务都包含 scopes/grants，guard 检查 closed、active、成员版本、缓存代次。旧写即使随后到达也不能重新授权。BroadcastChannel 通知其他页复查或退出，广播本身不授予权限。

**怎样核对：** 查 retire 对旧成员版本设 inactive；墓碑不是物理文件，而是保留的“这个范围已失效”状态。

**现有验证入口：** [frontend/tests/stage7b.mjs](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/frontend/tests/stage7b.mjs)。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

## 附录 A09 多设备与设备 ACK 的小需求

### R43 同一账号的不同浏览器设备可以并存，同一设备重登使旧登录失效

**具体需求：** Alice 在 Edge 和 Chrome 登录时各有设备；Edge 重登不能覆盖 Chrome 的路由。


源码：[frontend/src/api/auth.ts](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/frontend/src/api/auth.ts)，第 39–48 行。以下是原文件连续节选，未改写为示意代码。

```typescript
export async function login(username: string, password: string): Promise<CurrentUser> {
  let clientDeviceKey: string
  try {
    clientDeviceKey = localStorage.getItem('chat-device-key') || crypto.randomUUID()
    localStorage.setItem('chat-device-key', clientDeviceKey)
  } catch { clientDeviceKey = crypto.randomUUID() }
  const browser = /Edg\//.test(navigator.userAgent) ? 'Edge' : /Firefox\//.test(navigator.userAgent) ? 'Firefox' : /Chrome\//.test(navigator.userAgent) ? 'Chrome' : '浏览器'
  const response = await request('login', { method: 'POST', body: JSON.stringify({ username, password, clientDeviceKey, deviceName: `${browser} · 浏览器设备` }) })
  return parseUser(await response.json())
}
```

源码：[backend/src/main/java/com/example/chat/auth/DeviceMapper.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/auth/DeviceMapper.java)，第 9–13 行。以下是原文件连续节选，未改写为示意代码。

```java
    @Insert("""
        INSERT INTO devices(id,user_id,client_device_key,name) VALUES(#{id},#{userId},#{key},#{name})
        ON DUPLICATE KEY UPDATE name=VALUES(name),revoked_at=NULL,last_seen_at=CURRENT_TIMESTAMP(6)
        """)
    void upsert(@Param("id") String id, @Param("userId") long userId, @Param("key") String key, @Param("name") String name);
```

**代码怎样完成：** 浏览器 localStorage 保留 clientDeviceKey，服务端按 (userId,clientDeviceKey) 登记设备；同设备重登复用设备并撤销该设备旧 sessions，再创建新的 loginId。不同浏览器存储独立，设备不同。两个同源普通标签通常共享设备号和 Cookie，不算两个独立设备；不能把它当硬件不可伪造身份证。

**怎样核对：** 分别用 Edge、Chrome 登录同一账号看设备页；本轮没有替你执行登录操作。

**现有验证入口：** [backend/src/test/java/com/example/chat/auth/DeviceIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/auth/DeviceIntegrationTest.java) 的 isolatedLoginsAndDeviceListingAreOwned、reloginReusesOnlyOwnedDeviceAndRotatesBrowserState。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R44 可以查看自己的设备，并撤销其中一个设备

**具体需求：** Alice 能让自己另一台设备退出，不能撤销 Bob 的设备。


源码：[backend/src/main/java/com/example/chat/auth/AuthService.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/auth/AuthService.java)，第 95–116 行。以下是原文件连续节选，未改写为示意代码。

```java
    public java.util.List<DeviceView> listDevices(String token) {
        var user=currentUser(token);
        String current=sessions.deviceId(hashToken(token));
        return devices.list(Long.parseLong(user.id())).stream().map(d -> new DeviceView(
                d.id(),d.name(),d.id().equals(current),d.lastSeenAt(),d.state())).toList();
    }

    @Transactional(isolation=org.springframework.transaction.annotation.Isolation.READ_COMMITTED)
    public void revokeDevice(String token, String deviceId) {
        var user=currentUser(token);
        long userId=Long.parseLong(user.id());
        if(devices.lockOwned(deviceId,userId)==null)
            throw new AuthException(HttpStatus.NOT_FOUND,"DEVICE_NOT_FOUND","设备不存在或不属于你");
        devices.revoke(deviceId,userId);
        revokeSessions(deviceId);
    }

    private void revokeSessions(String deviceId) {
        var hashes=sessions.activeHashes(deviceId);
        sessions.revokeDevice(deviceId);
        events.publishEvent(new SessionsRevoked(hashes));
    }
```

**代码怎样完成：** listDevices 只查当前 user；revokeDevice 先 lockOwned(deviceId,userId)，不属于自己返回 404；标撤销并撤销该设备 sessions，事务提交后连接监听事件关闭旧连接。ACTIVE/REVOKED/EXPIRED 是登录授权状态，不是毫秒级 socket 在线状态。

**怎样核对：** 对照 ChatSocketAuthorization.revoked 的 @TransactionalEventListener：事务回滚时不应误踢设备。

**现有验证入口：** [backend/src/test/java/com/example/chat/auth/DeviceIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/auth/DeviceIntegrationTest.java) 的 revocationInvalidatesCookieTicketsSendAndSyncButLeavesOtherDevice、rolledBackRevocationKeepsCredentialsValid。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R45 设备 ACK 只能确认服务器发过的完整批次，进度不能倒退

**具体需求：** 不能让客户端随口报“我已经收到第 10000 条”就被服务端相信。


源码：[backend/src/main/java/com/example/chat/chat/DeviceSyncService.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/chat/DeviceSyncService.java)，第 72–81 行。以下是原文件连续节选，未改写为示意代码。

```java
    public Progress ack(String token,long id,Ack request) {
        var c=context(token,id,request.membershipVersion());
        var row=require(c,id,request.membershipVersion(),request.generation());
        var batch=sync.batchById(request.batchId());
        if(batch==null || !batch.generation().equals(row.generation()) || request.throughSeq()!=batch.toSeq() || batch.fromSeq()>row.ackSeq())
            throw error(HttpStatus.BAD_REQUEST,"INVALID_ACK_RANGE","只能确认本代次已发放且可连续衔接的完整批次");
        sync.advance(row.generation(),batch.toSeq());
        latency.ackAfterCommit(c.user,c.device,id,row.ackSeq(),batch.toSeq());
        return progress(sync.generation(row.generation()));
    }
```

源码：[backend/src/main/java/com/example/chat/chat/DeviceSyncMapper.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/chat/DeviceSyncMapper.java)，第 15–15 行。以下是原文件连续节选，未改写为示意代码。

```java
    @Update("UPDATE device_sync_generations SET ack_seq=GREATEST(ack_seq,#{seq}),updated_at=CURRENT_TIMESTAMP(6) WHERE generation=#{id}")
```

**代码怎样完成：** context 重查登录、设备关联、群成员和版本；require 重查 generation；batch 必须属于本代次，throughSeq 必须等于批次终点，fromSeq 不得跨过已确认位置。SQL 用 GREATEST 防重试或迟到 ACK 把进度往回写。设备 ACK 是持久处理声明，不是用户阅读证明。

**怎样核对：** 看盗用 generation、batchId 仍被拒绝的测试；公开编号不是凭证。

**现有验证入口：** [backend/src/test/java/com/example/chat/chat/DeviceAckIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/chat/DeviceAckIntegrationTest.java) 的 repeatedDelayedAndConcurrentAcksNeverRegressOrSkipUnissuedRanges、stolenGenerationBatchAndConversationAreNotCredentials。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R46 ACK 前逐条对照已提交本地快照，缺一条就先等待补齐

**具体需求：** 本地最大 seq 看起来很大但中间缺了消息，不应确认整个批次。


源码：[frontend/src/api/deviceAck.ts](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/frontend/src/api/deviceAck.ts)，第 49–66 行。以下是原文件连续节选，未改写为示意代码。

```typescript
      for (;;) {
        snapshot=await this.cache.committed(c)
        if (this.abort.signal.aborted || !snapshot || snapshot.cacheGeneration !== generation) return
        // 用已提交的连续位置和逐条消息编号核验批次，不能只比较最大序号。
        const present=new Map(snapshot.messages.map(m=>[m.seq,m.id]))
        if (snapshot.cursor===null || BigInt(batch.toSeq)>BigInt(snapshot.cursor) ||
          batch.messages.some(m=>present.get(m.seq)!==m.id)) { state.phase='waiting'; return }
        const progress=await request<Progress>(`${path}/ack`,{...options,method:'POST',body:JSON.stringify({
          generation,batchId:batch.batchId,membershipVersion:c.membershipVersion,throughSeq:batch.toSeq,
        })})
        // 响应失败时保留原批次，下一次仍提交同一个编号。
        if (this.abort.signal.aborted || (await this.cache.committed(c))?.cacheGeneration!==generation) return
        this.pending.delete(key); state.cursor=progress.ackSeq; this.changed()
        if (BigInt(progress.ackSeq)>=BigInt(snapshot.cursor!)) { state.phase='confirmed'; return }
        batch=await request<Delivery>(`${path}/batch?generation=${generation}&membershipVersion=${c.membershipVersion}`,options)
        this.pending.set(key,batch)
        if (batch.fromSeq===batch.toSeq) { state.phase='waiting'; return }
      }
```

**代码怎样完成：** 每次 await cache.committed；用 seq→messageId 映射核对 batch.messages 的每一条。要求 batch.toSeq 不超过本地连续 cursor。请求失败保留同一个 pending 批次供重试，成功才删除。内存里收到或显示过不足以调用推进 ACK。

**怎样核对：** 用本地有 101、103、缺 102 的例子推演 present 检查和连续 cursor。

**现有验证入口：** [frontend/tests/stage7c.mjs](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/frontend/tests/stage7c.mjs)；[backend/src/test/java/com/example/chat/chat/DeviceAckIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/chat/DeviceAckIntegrationTest.java)。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R47 本地缓存丢失时建立新代次，不能直接采用旧服务端进度

**具体需求：** 清浏览器缓存后服务器还记着 ACK 到 500，新页面不能假装本地也有 1–500。


源码：[backend/src/main/java/com/example/chat/chat/DeviceSyncService.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/chat/DeviceSyncService.java)，第 43–60 行。以下是原文件连续节选，未改写为示意代码。

```java
    public Delivery initialize(String token,long id,Init request) {
        var c=context(token,id,request.membershipVersion());
        if(request.generation()==null || !request.generation().matches("[0-9a-fA-F-]{36}")) throw error(HttpStatus.BAD_REQUEST,"INVALID_GENERATION","缓存代次编号无效");
        var current=active(c,id,request.membershipVersion());
        if(current!=null && current.generation().equals(request.generation())) {
            var initial=sync.initial(current.generation(),current.baselineSeq());
            return delivery(c,current,current.baselineSeq(),initial.toSeq());
        }
        if(sync.generation(request.generation())!=null || !Objects.equals(current==null?null:current.generation(),request.expectedGeneration()))
            throw error(HttpStatus.CONFLICT,"CACHE_GENERATION_CHANGED","缓存代次已变化，旧初始化不能覆盖新代次");
        if(current!=null) sync.retire(current.generation());
        // 初始基线由服务端最新50条决定；客户端不能任意声明已处理到较大序号。
        var rows=chats.findMessages(id,Long.MAX_VALUE,50,c.user);
        long baseline=rows.isEmpty()?c.last:rows.getLast().seq()-1;
        var row=new DeviceSyncMapper.Generation(request.generation(),c.user,c.device,c.login,id,request.membershipVersion(),baseline,baseline,true);
        sync.insert(row);
        return delivery(c,row,baseline,c.last);
    }
```

**代码怎样完成：** generation 绑定用户、设备、login、会话、成员版本。初始化用 expectedGeneration 比较并交换，防旧请求覆盖新代次；最新 50 条决定服务端初始 baseline，不让客户端任意指定很大的起点。前端即便发现服务端 ACK 更靠后，也不推进缺数据的本地 cursor。

**怎样核对：** 读 DeviceAck.confirm 中“服务端领先也不用于推进本地 cursor”的分支。

**现有验证入口：** [backend/src/test/java/com/example/chat/chat/DeviceAckIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/chat/DeviceAckIntegrationTest.java) 的 newGenerationRetiresOldAndCompareAndSwapRejectsLateInitialization。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

## 附录 A10 可靠投递 Outbox 的小需求

### R48 消息和待投递事件在同一个 MySQL 事务写入

**具体需求：** 不能消息已经入库却完全没有投递任务，也不能有任务却没有消息。


源码：[backend/src/main/java/com/example/chat/chat/ChatService.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/chat/ChatService.java)，第 104–109 行。以下是原文件连续节选，未改写为示意代码。

```java
        ChatMapper.MessageRow saved = chats.findMessage(chats.lastInsertedId());
        // 与消息使用同一个事务/连接。失败一起回滚，原编号重试走上面的既有消息分支。
        outbox.insert(saved.id());
        latency.saved(senderId, request.clientMessageId(), conversationId, seq, saved.id());
        return new StoredMessage(view(saved), chats.findMemberIds(conversationId));
    }
```

**代码怎样完成：** send 上有 @Transactional，insertMessage 和 outbox.insert 使用同一个数据库事务。事件插入失败使前面的消息及 seq 更新回滚；原编号重试走旧消息分支不会再插事件。这是 MySQL 本地事务，尚未把 MQ 发送纳入同一个原子事务。

**怎样核对：** 看 OutboxIntegrationTest 注入事件插入异常后检查消息数和 last_seq 都回滚。

**现有验证入口：** [backend/src/test/java/com/example/chat/outbox/OutboxIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/outbox/OutboxIntegrationTest.java) 的 messageAndEventCommitTogetherAndActuallyRollbackTogether、eventInsertFailureRollsBackAlreadyInsertedMessageAndSequence。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R49 后台领取任务时有租约，多线程不能同时拥有同一个任务

**具体需求：** 4 个发布线程并行扫描，已经被一个线程锁住的任务让别人先跳过。


源码：[backend/src/main/java/com/example/chat/outbox/OutboxMapper.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/outbox/OutboxMapper.java)，第 11–24 行。以下是原文件连续节选，未改写为示意代码。

```java
    @Select("""
        SELECT * FROM outbox_events
        WHERE delivery_mode='ROCKETMQ' AND ((status='PENDING' AND available_at<=CURRENT_TIMESTAMP(6))
           OR (status='PROCESSING' AND lease_until<=CURRENT_TIMESTAMP(6)))
        ORDER BY id LIMIT 1 FOR UPDATE SKIP LOCKED
        """)
    Event lockNext();

    @Update("""
        UPDATE outbox_events SET status='PROCESSING', attempts=attempts+1,
          lease_token=#{token}, lease_until=TIMESTAMPADD(MICROSECOND,#{micros},CURRENT_TIMESTAMP(6))
        WHERE id=#{id}
        """)
    void claim(@Param("id") long id,@Param("token") String token,@Param("micros") long micros);
```

源码：[backend/src/main/java/com/example/chat/outbox/OutboxQueue.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/outbox/OutboxQueue.java)，第 23–31 行。以下是原文件连续节选，未改写为示意代码。

```java
    // 此短事务只领取任务；网络调用不占用数据库行锁。
    @Transactional(isolation=Isolation.READ_COMMITTED)
    public OutboxMapper.Event claim() {
        var event=events.lockNext();
        if(event==null) return null;
        if(event.attempts()>=maxAttempts) { events.exhausted(event.id());return null; }
        events.claim(event.id(),UUID.randomUUID().toString(),leaseMs*1000);
        return events.find(event.id());
    }
```

**代码怎样完成：** FOR UPDATE SKIP LOCKED 在短事务中挑任务；状态改 PROCESSING、attempts+1、保存随机 lease_token 和到期时间，事务结束后才做网络调用。默认租约 15 秒。过期 PROCESSING 可重新领取，避免进程退出后永久挂住。

**怎样核对：** 读 claim 与 dispatch 是不同方法，SQL 行锁不会一直跨着 MQ 网络调用。

**现有验证入口：** [backend/src/test/java/com/example/chat/outbox/OutboxIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/outbox/OutboxIntegrationTest.java) 的 concurrentClaimsHaveOneOwnerAndExpiredLeaseFencesBothOldSuccessAndFailure。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R50 旧任务持有者不能覆盖新领取者的成功或失败状态

**具体需求：** A 卡住后租约过期，B 重新领取；A 恢复时不能把 B 的任务乱改。


源码：[backend/src/main/java/com/example/chat/outbox/OutboxMapper.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/outbox/OutboxMapper.java)，第 36–52 行。以下是原文件连续节选，未改写为示意代码。

```java
    @Update("""
        UPDATE outbox_events SET status='PUBLISHED', published_at=CURRENT_TIMESTAMP(6),
          last_mq_message_id=#{mqId}, lease_until=NULL, lease_token=NULL
        WHERE id=#{id} AND status='PROCESSING' AND lease_token=#{token}
          AND lease_until>CURRENT_TIMESTAMP(6)
        """)
    int complete(@Param("id") long id,@Param("token") String token,@Param("mqId") String mqId);

    @Update("""
        UPDATE outbox_events SET status=#{status}, last_error=#{error},
          available_at=TIMESTAMPADD(MICROSECOND,#{delayMicros},CURRENT_TIMESTAMP(6)),
          lease_until=NULL, lease_token=NULL
        WHERE id=#{id} AND status='PROCESSING' AND lease_token=#{token}
          AND lease_until>CURRENT_TIMESTAMP(6)
        """)
    int fail(@Param("id") long id,@Param("token") String token,@Param("status") String status,
             @Param("error") String error,@Param("delayMicros") long delayMicros);
```

**代码怎样完成：** UPDATE 的 WHERE 同时检查 id、PROCESSING、lease_token 相同、租约未到期；任一不符更新 0 行。令牌限制旧线程回写，不保证网络中的旧 MQ 发送永远不会发生，系统仍需允许重复传播并去重。

**怎样核对：** 测试让租约实际到期后再回写旧 success/fail，两者都应被拒绝。

**现有验证入口：** [backend/src/test/java/com/example/chat/outbox/OutboxIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/outbox/OutboxIntegrationTest.java)。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R51 投递失败退避重试，达到上限保留 FAILED

**具体需求：** MQ 暂时不可用时别丢任务，也别无限密集重试。


源码：[backend/src/main/java/com/example/chat/outbox/OutboxQueue.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/outbox/OutboxQueue.java)，第 34–41 行。以下是原文件连续节选，未改写为示意代码。

```java
    public boolean fail(OutboxMapper.Event e,Exception cause) {
        // 不把消息正文、凭证或驱动异常原文写进运维状态。
        String reason=cause instanceof OutboxFaults.InjectedFailure ? "LOCAL_INJECTED_FAILURE" :
            cause.getClass().getSimpleName()+": 投递调用失败；请按事件编号检查服务日志";
        long delay=Math.min(maxMs,baseMs*(1L<<Math.min(19,e.attempts()-1)));
        return events.fail(e.id(),e.leaseToken(),e.attempts()>=maxAttempts?"FAILED":"PENDING",reason,delay*1000)==1;
    }
}
```

**代码怎样完成：** 失败后按 attempts 计算指数退避：默认基数 1 秒，延迟上限 30 秒，最大 5 次尝试。达到上限变 FAILED 并保留可排查原因，后续需要显式运维重放。错误原因不直接复制消息正文、凭证或驱动异常内容。

**怎样核对：** 查看默认参数在构造方法；不要把 FAILED 误读成消息从数据库被删除。

**现有验证入口：** [backend/src/test/java/com/example/chat/outbox/OutboxIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/outbox/OutboxIntegrationTest.java) 的 retryUsesRealDatabaseScheduleCapsDelayAndRetainsTerminalFailure、legacyCompletedIsNotRepublishedAndFailedRequiresExplicitReplay。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R52 发布线程忙时不提前领取并堆积一批租约任务

**具体需求：** 工作线程都忙时，不应继续领取许多任务排本地队列，让租约还没发送就过期。


源码：[backend/src/main/java/com/example/chat/outbox/OutboxWorker.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/outbox/OutboxWorker.java)，第 31–49 行。以下是原文件连续节选，未改写为示意代码。

```java
        this.publishers=new ThreadPoolExecutor(parallelism,parallelism,0,TimeUnit.MILLISECONDS,
            new SynchronousQueue<>(),task->new Thread(task,"chat-outbox-publish-"+names.incrementAndGet()),
            new ThreadPoolExecutor.AbortPolicy());
    }
    @Scheduled(fixedDelayString="${app.outbox.poll-ms:25}",scheduler="outboxScheduler")
    public void poll() {
        if(!enabled) return;
        for(int i=0;i<publishers.getMaximumPoolSize();i++) {
            try { publishers.execute(this::drain); }
            catch(RejectedExecutionException busy) { break; }
        }
    }
    private void drain() {
        // Claim only on an available worker: no lease ages while waiting in a local executor queue.
        try { for(int i=0;i<20&&!Thread.currentThread().isInterrupted();i++) {
            var e=queue.claim();if(e==null) break;dispatch(e);
        } }
        catch(Exception e) { log.warn("Outbox polling failed ({})",e.getClass().getSimpleName()); }
    }
```

**代码怎样完成：** 固定线程数加 SynchronousQueue 不缓存额外任务；poll 提交失败就结束本轮。有可用 worker 才在 drain 内 claim，每个 drain 最多处理 20 个。默认 poll 25ms、发布线程 4 个，参数不是已达到某个吞吐数字的证明。

**怎样核对：** 看 OutboxDispatchCapacityTest 在发布器忙时核对没有额外 claim。

**现有验证入口：** [backend/src/test/java/com/example/chat/outbox/OutboxDispatchCapacityTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/outbox/OutboxDispatchCapacityTest.java)。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

## 附录 A11 RocketMQ 与实时接收的小需求

### R53 MQ 只传事件身份，SEND_OK 才算已发布

**具体需求：** Outbox 向 MQ 发通知，不能未收到正确确认就标 PUBLISHED。


源码：[backend/src/main/java/com/example/chat/mq/RocketMqTransport.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/mq/RocketMqTransport.java)，第 74–83 行。以下是原文件连续节选，未改写为示意代码。

```java
    public String publish(OutboxMapper.Event event) throws Exception {
        var p=producer;if(p==null)throw new IllegalStateException("MQ producer not ready");
        byte[] body=json.writeValueAsBytes(new Envelope(1,Long.toString(event.id()),Long.toString(event.messageId())));
        var message=new Message(topic,"MESSAGE_SAVED","outbox:"+event.id(),body);
        message.setWaitStoreMsgOK(true);
        SendResult result=p.send(message);
        if(result==null||result.getSendStatus()!=SendStatus.SEND_OK)
            throw new IllegalStateException("MQ confirmation is not SEND_OK");
        return result.getMsgId();
    }
```

**代码怎样完成：** Envelope 携带版本、eventId、messageId；正文仍以 MySQL 为准。同步 send 仅接受 SEND_OK，然后由 Worker 回写发布状态。消息 key 中有 outbox 编号便于关联，但 RocketMQ 的 key 本身不是通用自动去重承诺。PUBLISHED 只证明发布确认，不代表设备收到。

**怎样核对：** 对照 OutboxWorker.dispatch 中 publish→audit→queue.complete 的顺序。

**现有验证入口：** [backend/src/test/java/com/example/chat/outbox/OutboxIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/outbox/OutboxIntegrationTest.java) 的 unknownPublicationConfirmationRetainsPendingAndAuditWithoutMarkingPublished。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R54 消费者重查真实消息和当前接收权限，失败要求重投

**具体需求：** MQ 通知可能重复或迟到；被移除的人不能因为旧通知仍被推送群消息。


源码：[backend/src/main/java/com/example/chat/mq/RocketMqTransport.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/mq/RocketMqTransport.java)，第 88–97 行。以下是原文件连续节选，未改写为示意代码。

```java
            var body=json.readValue(received.getBody(),Envelope.class);
            if(body.version()!=1)throw new IllegalArgumentException("Unsupported event version");
            var event=events.find(Long.parseLong(body.eventId()));
            // 测试清理后可能有旧MQ副本；真实数据以MySQL为准，未知/不匹配事件绝不推送。
            if(event==null)return ConsumeConcurrentlyStatus.CONSUME_SUCCESS;
            if(event.messageId()!=Long.parseLong(body.messageId())||!"ROCKETMQ".equals(event.deliveryMode()))
                throw new IllegalArgumentException("MQ event mapping mismatch");
            var message=chats.findMessage(event.messageId());if(message==null)throw new IllegalStateException("Message missing");
            latency.consumed(message.id(),receivedNanos);
            attempt=audit.consumption(event.id(),received.getMsgId(),group,received.getReconsumeTimes());
```

源码：[backend/src/main/java/com/example/chat/mq/RocketMqTransport.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/mq/RocketMqTransport.java)，第 104–118 行。以下是原文件连续节选，未改写为示意代码。

```java
            int users=publisher.publish(message);
            if("pause-after-consume-push".equals(fault)) {
                audit.consumptionResult(attempt,"PUSHED_UNACKED",users,"LOCAL_PAUSE_AFTER_PUSH");
                awaitFaultCleared(message,fault);
            }
            // 仅记录“即将返回消费成功”；Broker的offset/重投才是消费确认的证据。
            audit.consumptionResult(attempt,"RETURN_SUCCESS",users,null);
            return ConsumeConcurrentlyStatus.CONSUME_SUCCESS;
        }catch(Exception cause) {
            if(attempt!=0)try {audit.consumptionResult(attempt,"RETRY_REQUESTED",null,cause instanceof OutboxFaults.InjectedFailure?"LOCAL_INJECTED_FAILURE":cause.getClass().getSimpleName());}catch(Exception ignored){}
            log.warn("MQ consume failed: id={}, reconsume={}, type={}",received.getMsgId(),received.getReconsumeTimes(),cause.getClass().getSimpleName());
            context.setDelayLevelWhenNextConsume(delayLevel);
            return ConsumeConcurrentlyStatus.RECONSUME_LATER;
        }
    }
```

源码：[backend/src/main/java/com/example/chat/outbox/OutboxPublisher.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/outbox/OutboxPublisher.java)，第 16–23 行。以下是原文件连续节选，未改写为示意代码。

```java
    public int publish(ChatMapper.MessageRow message) {
        var users=sockets.authorizedOnlineUsers(message.conversationId(),message.seq());
        latency.pushed(message.id());
        for(String username:users) messaging.convertAndSendToUser(username,"/queue/messages",ChatDtos.view(message));
        // 返回只说明已向进程内队列提交；出站拦截器在实际发送前继续重新鉴权。
        return users.size();
    }
}
```

**代码怎样完成：** 检查版本、Outbox 与 messageId 映射，查询 MySQL 消息；publisher 找当前授权在线用户并去重用户名，再向个人消息队列提交。异常返回 RECONSUME_LATER。消费成功可能发生多次推送，客户端 R35 按 messageId 合并；没有再次往 messages 插消息。RETURN_SUCCESS 审计只说明即将返回成功，Broker offset/重投记录才是 MQ 消费确认的进一步证据。

**怎样核对：** 看实际出站前的 R55，候选收件人通过不等于之后每个设备都一定有权限。当前只有一个 Java 节点、一个 CLUSTERING 消费组，没有跨网关转发。

**现有验证入口：** [backend/src/test/java/com/example/chat/outbox/OutboxIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/outbox/OutboxIntegrationTest.java) 的 delayedPublisherRechecksDeviceMemberRejoinAndDissolution；[docs/round3-delivery-2026-11-16.md](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/docs/round3-delivery-2026-11-16.md) 中真实 MQ 验证记录。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R55 实际发送到每个设备之前再次检查登录和消息可见性

**具体需求：** 一个用户有两个设备，其中一个刚被撤销；另一个仍有效，不能因为用户名相同就一起放行。


源码：[backend/src/main/java/com/example/chat/chat/ChatSocketAuthorization.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/chat/ChatSocketAuthorization.java)，第 128–147 行。以下是原文件连续节选，未改写为示意代码。

```java
    public Message<?> outbound(Message<?> message, MessageChannel channel) {
        var headers = org.springframework.messaging.simp.SimpMessageHeaderAccessor.wrap(message);
        if (headers.getMessageType() != org.springframework.messaging.simp.SimpMessageType.MESSAGE) return message;
        SocketUser user = connections.get(headers.getSessionId());
        if (user == null) return null;
        try {
            requireActive(user);
            String destination=headers.getDestination();
            // 每人仍只订阅自己的队列；实际投递时再检查群状态、当前成员和本次加入起点。
            if(destination!=null && (destination.startsWith("/queue/messages") || destination.startsWith("/queue/receipts"))) {
                var payload=message.getPayload();
                var body=payload instanceof byte[] bytes ? json.readTree(bytes) : json.valueToTree(payload);
                if(destination.startsWith("/queue/messages")) {
                    if(!chats.canRead(user.userId(),Long.parseLong(body.path("conversationId").asText()),Long.parseLong(body.path("seq").asText()))) return null;
                } else if(!chats.canReadMessage(user.userId(),Long.parseLong(body.path("messageId").asText()))) return null;
            }
            return message;
        }
        catch (Exception exception) { return null; }
    }
```

**代码怎样完成：** 根据目标 sessionId 找到具体 SocketUser；requireActive 查数据库；消息再 canRead，保存回执再 canReadMessage。不通过返回 null 丢弃该出站内容。通道配置还会在交给具体处理器前调用这项检查，防排队期间身份变化。不能仅检查广播开始时的一次名单。

**怎样核对：** 结合 GroupIntegrationTest 的 delayed payload/receipt 与 ChatSocketRecipientTest 看两层过滤。

**现有验证入口：** [backend/src/test/java/com/example/chat/group/GroupIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/group/GroupIntegrationTest.java) 的 outboundRechecksCurrentMembershipForDelayedPayloadAndReceipt；[backend/src/test/java/com/example/chat/chat/ChatSocketRecipientTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/chat/ChatSocketRecipientTest.java)。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

## 附录 A12 WebSocket、STOMP、Netty 的小需求

### R56 实时连接使用 60 秒一次性票据，不能重放

**具体需求：** 网页先用正常登录申请票据，再以该票据发 STOMP CONNECT。


源码：[backend/src/main/java/com/example/chat/chat/WebSocketTicketService.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/chat/WebSocketTicketService.java)，第 17–37 行。以下是原文件连续节选，未改写为示意代码。

```java
    @Transactional
    public IssuedTicket issue(long userId, String sessionHash) {
        byte[] bytes = new byte[32];
        random.nextBytes(bytes);
        String token = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
        Instant expiresAt = Instant.now().plusSeconds(TTL_SECONDS);
        tickets.insert(AuthTokenHash.of(token), userId, sessionHash, expiresAt);
        return new IssuedTicket(token, expiresAt);
    }

    @org.springframework.scheduling.annotation.Scheduled(fixedDelay = 60000)
    public void cleanExpiredTickets() { tickets.deleteExpired(); }

    @Transactional
    public WebSocketTicketMapper.TicketRow consume(String token) {
        if (token == null || !token.matches("[A-Za-z0-9_-]{43}")) throw unauthorized();
        String hash = AuthTokenHash.of(token);
        var ticket = tickets.lockUser(hash);
        if (ticket == null || tickets.delete(hash) != 1) throw unauthorized();
        return ticket;
    }
```

**代码怎样完成：** issue 生成随机票据，把哈希、用户、会话哈希、过期时间存 MySQL。consume 锁查询未过期票据再删除；随后 ChatSocketAuthorization.requireActive 继续检查关联登录有效性。一次性消费失败就拒绝 CONNECT。60 秒 TTL 在本类常量，不把 Cookie 放进 WebSocket URL。

**怎样核对：** 在 WebSocketTicketMapper.lockUser 看过期条件，再到 ChatSocketAuthorization 的 CONNECT 分支看 requireActive。

**现有验证入口：** [backend/src/test/java/com/example/chat/chat/ChatIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/chat/ChatIntegrationTest.java) 的 ticketsAreSingleUseAndExpire；[backend/src/test/java/com/example/chat/transport/NettyTransportIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/transport/NettyTransportIntegrationTest.java)。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R57 只允许约定的个人队列和发送地址，订阅完成后才显示已连接

**具体需求：** 客户端不能自己订阅一个公共 topic 窥听所有人消息；连接成功还要等自己的订阅就绪。


源码：[backend/src/main/java/com/example/chat/chat/ChatSocketAuthorization.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/chat/ChatSocketAuthorization.java)，第 115–126 行。以下是原文件连续节选，未改写为示意代码。

```java
        boolean allowed = switch (command) {
            case SEND -> "/app/chat/send".equals(destination) || "/app/chat/ready".equals(destination);
            case SUBSCRIBE -> "/user/queue/messages".equals(destination)
                    || "/user/queue/receipts".equals(destination)
                    || "/user/queue/ready".equals(destination)
                    || "/user/queue/errors".equals(destination);
            default -> false;
        };
        if (!allowed) throw new ChatException(org.springframework.http.HttpStatus.FORBIDDEN,
                "DESTINATION_FORBIDDEN", "不允许访问该实时消息地址");
        return message;
    }
```

源码：[frontend/src/api/chat.ts](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/frontend/src/api/chat.ts)，第 120–135 行。以下是原文件连续节选，未改写为示意代码。

```typescript
    onConnect: () => {
      client.subscribe('/user/queue/ready', () => onState('connected'))
      client.subscribe('/user/queue/messages', (frame: IMessage) => {
        try { onMessage(JSON.parse(frame.body) as ChatMessage) }
        catch { onState('error', '收到无法识别的消息') }
      })
      client.subscribe('/user/queue/errors', (frame: IMessage) => {
        try { onSendError(JSON.parse(frame.body) as ChatError) }
        catch { onState('error', '收到无法识别的发送结果') }
      })
      client.subscribe('/user/queue/receipts', (frame: IMessage) => {
        try { onReceipt(JSON.parse(frame.body) as SendReceipt) }
        catch { onState('error', '收到无法识别的保存确认') }
      })
      client.publish({ destination: '/app/chat/ready', body: '{}' })
    },
```

**代码怎样完成：** 服务端只放行 /app/chat/send、/app/chat/ready 以及四个 /user/queue 地址。前端先订 ready/messages/errors/receipts，再 publish ready，收到 READY 才 onState connected。WebSocket 只是双向通道，STOMP 在它上面约定 CONNECT/SUBSCRIBE/SEND 这些帧。

**怎样核对：** 看 NettyTransportIntegrationTest 的 foreign destination 和缺失/重放票据测试。

**现有验证入口：** [backend/src/test/java/com/example/chat/transport/NettyTransportIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/transport/NettyTransportIntegrationTest.java)。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R58 Netty 接入真实 WebSocket，数据库工作不阻塞共享 I/O 线程

**具体需求：** 多个连接共用少量网络事件线程，但一个连接的 SQL 等待不应直接堵住所有网络接入。


源码：[backend/src/main/java/com/example/chat/transport/NettyWebSocketServer.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/transport/NettyWebSocketServer.java)，第 155–161 行。以下是原文件连续节选，未改写为示意代码。

```java
                connection = new NettyStompConnection(session, stomp, authorization, properties);
                var worker = Thread.ofVirtual().name("chat-stomp-" + session.getId()).unstarted(() -> {
                    try { connection.run(); }
                    finally { workers.remove(session.getId()); }
                });
                workers.put(session.getId(), worker);
                worker.start();
```

源码：[backend/src/main/java/com/example/chat/transport/NettyStompConnection.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/transport/NettyStompConnection.java)，第 55–69 行。以下是原文件连续节选，未改写为示意代码。

```java
    @Override
    public void run() {
        try {
            authorization.opened(session);
            handler.afterConnectionEstablished(session);
            while (!stopped && session.isOpen()) {
                InboundFrame frame = inbox.take();
                synchronized (inbox) {
                    if (stopped || frame == STOP) break;
                    queuedBytes -= frame.message().getPayloadLength();
                }
                authorization.frameStarted(frame.receivedNanos());
                try { handler.handleMessage(session, frame.message()); }
                finally { authorization.frameFinished(); }
            }
```

**代码怎样完成：** Netty 处理网络帧，把每连接帧放进有界 inbox；该连接一个 Java 21 虚拟线程顺序 take 并交给 Spring WebSocket/STOMP。这里不是“每条消息都新建一个普通线程”，也不是“用了虚拟线程所有瓶颈都消失”。MySQL 操作仍可能等待锁与连接。

**怎样核对：** 看 receive 如何入队，run 如何串行处理，结合配置里 1 个接入线程、2 个 I/O 线程。

**现有验证入口：** [backend/src/test/java/com/example/chat/transport/NettyTransportIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/transport/NettyTransportIntegrationTest.java) 的 blockedSendDoesNotHoldAnotherConnectionReadyAndItsOwnFramesStayOrdered。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R59 输入积压与慢客户端输出积压都有上限，异常连接单独关闭

**具体需求：** 某端发太快或一直不读，不能让缓冲无限增长。


源码：[backend/src/main/java/com/example/chat/transport/NettyStompConnection.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/transport/NettyStompConnection.java)，第 29–44 行。以下是原文件连续节选，未改写为示意代码。

```java
    void receive(TextMessage message) {
        long receivedNanos = System.nanoTime();
        synchronized (inbox) {
            if (stopped || !session.isOpen()) return;
            int bytes = message.getPayloadLength();
            if (queuedBytes + bytes > maxBytes || !inbox.offer(new InboundFrame(message, receivedNanos))) {
                LoggerFactory.getLogger(NettyStompConnection.class).warn(
                        "CHAT_INBOX_LIMIT session={} frames={} bytes={} incomingBytes={}",
                        session.getId(), inbox.size(), queuedBytes, bytes);
                session.close(CloseStatus.POLICY_VIOLATION.withReason("inbound_queue_limit"));
                stop();
                return;
            }
            queuedBytes += bytes;
        }
    }
```

源码：[backend/src/main/java/com/example/chat/transport/WebSocketWriteGuard.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/transport/WebSocketWriteGuard.java)，第 16–41 行。以下是原文件连续节选，未改写为示意代码。

```java
    @Override
    public void write(ChannelHandlerContext context, Object message, ChannelPromise promise) {
        if (!(message instanceof WebSocketFrame frame)) {
            context.write(message, promise);
            return;
        }
        int size = frame.content().readableBytes() + 14;
        if (frames >= 256 || size > maxBytes - bytes || !context.channel().isWritable()) {
            org.slf4j.LoggerFactory.getLogger(WebSocketWriteGuard.class).warn(
                    "CHAT_WRITE_LIMIT channel={} frames={} bytes={} incomingBytes={} writable={}",
                    context.channel().id().asShortText(), frames, bytes, size, context.channel().isWritable());
            ReferenceCountUtil.release(message);
            promise.tryFailure(new IOException("WebSocket pending writes exceeded limit"));
            context.close();
            return;
        }
        frames++;
        bytes += size;
        ChannelPromise tracked = promise.unvoid();
        tracked.addListener(future -> {
            frames--;
            bytes -= size;
        });
        context.write(message, tracked);
    }
}
```

**代码怎样完成：** 输入按帧数和字节数限制，超出关闭该连接并清队列；输出限制待写帧数、待写字节和 writable 状态，完成后释放计数。配置默认 256 帧、256KiB 队列、64KiB 单帧、10 秒握手/写超时、512 连接上限。512 是接入限制，500 连接维持成功也不等于 100 条/秒性能达标。

**怎样核对：** 看 NettySlowReaderTest 的真实 TCP 不读客户端场景与 NettyTransportLimitsTest。

**现有验证入口：** [backend/src/test/java/com/example/chat/transport/NettySlowReaderTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/transport/NettySlowReaderTest.java)、[backend/src/test/java/com/example/chat/transport/NettyTransportLimitsTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/transport/NettyTransportLimitsTest.java)。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

## 附录 A13 Redis 连接登记的小需求

### R60 按设备与连接区分路由，新连接不覆盖其他设备

**具体需求：** Alice 两台设备在线，登记第二台后第一台不能从路由中消失。


源码：[backend/src/main/java/com/example/chat/routes/ConnectionRegistry.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/routes/ConnectionRegistry.java)，第 47–56 行。以下是原文件连续节选，未改写为示意代码。

```java
        this.prefix="chujian:chat:route:v1:"+node+":"+process+":";this.index=prefix+"connections";
    }
    @PostConstruct public void start() { if(enabled) worker.scheduleWithFixedDelay(this::reconcile,0,interval,TimeUnit.MILLISECONDS); }

    public void connected(String id,long userId,String device,String login,BooleanSupplier valid) {
        if(!enabled||closed)return;
        var descriptor=new Descriptor(Long.toString(userId),device,login,id,node,process,Instant.now().toString());
        try { entries.put(id,new Entry(prefix+"conn:"+id,json.writeValueAsString(descriptor),descriptor,valid)); requestReconcile(); }
        catch(Exception e){log.warn("Cannot create connection descriptor: {}",e.getClass().getSimpleName());}
    }
```

源码：[backend/src/main/java/com/example/chat/routes/ConnectionRegistry.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/routes/ConnectionRegistry.java)，第 141–141 行。以下是原文件连续节选，未改写为示意代码。

```java
    public record Descriptor(String userId,String deviceId,String loginId,String connectionId,String nodeId,String processInstance,String connectedAt) {}
```

**代码怎样完成：** key 前缀含 node 与随机进程实例，再按 connectionId 建独立记录；JSON 含 userId/deviceId/loginId/connectionId。不是一个 userId 只能存一个 socket 的 Map。记录只含公开路由字段，不把登录 token 写进去。当前 Redis 索引服务于本节点候选筛选，没有完成跨节点消息转发。

**怎样核对：** 看 RedisRouteStoreTest 的 twoConnectionsDoNotOverwriteAndDeletingOneKeepsTheOther。

**现有验证入口：** [backend/src/test/java/com/example/chat/routes/RedisRouteStoreTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/routes/RedisRouteStoreTest.java)。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R61 登记有 TTL，续期和删除先确认所有者，过期记录可重建

**具体需求：** 旧连接的迟到操作不能删除或续期别人后来登记的新连接。


源码：[backend/src/main/resources/routes/register.lua](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/resources/routes/register.lua)，第 1–9 行。以下是原文件连续节选，未改写为示意代码。

```lua
-- KEYS: unique connection key, this process index. ARGV: immutable public JSON, TTL.
local value = redis.call('GET', KEYS[1])
if value and value ~= ARGV[1] then return 0 end
local clock = redis.call('TIME')
local now = clock[1] * 1000 + math.floor(clock[2] / 1000)
redis.call('SET', KEYS[1], ARGV[1], 'PX', ARGV[2])
redis.call('ZADD', KEYS[2], now + ARGV[2], KEYS[1])
redis.call('PEXPIRE', KEYS[2], ARGV[2] * 2)
return 1
```

源码：[backend/src/main/resources/routes/renew.lua](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/resources/routes/renew.lua)，第 1–8 行。以下是原文件连续节选，未改写为示意代码。

```lua
-- Renewal never creates an absent record and cannot renew another owner.
if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end
local clock = redis.call('TIME')
local now = clock[1] * 1000 + math.floor(clock[2] / 1000)
redis.call('PEXPIRE', KEYS[1], ARGV[2])
redis.call('ZADD', KEYS[2], now + ARGV[2], KEYS[1])
redis.call('PEXPIRE', KEYS[2], ARGV[2] * 2)
return 1
```

**代码怎样完成：** Lua 在一次原子脚本里先 GET 比较不可变 JSON，再 SET PX、维护 ZSET 到期分数。renew 对缺失记录不会自行复活；只有 reconcile 核对真实有效连接后才能重新 register。默认 TTL45 秒、每10秒核验/续期，异常退出后旧记录会过期。

**怎样核对：** 继续看 remove.lua、select.lua；它们分别防误删、过滤过期索引。

**现有验证入口：** [backend/src/test/java/com/example/chat/routes/RedisRouteStoreTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/routes/RedisRouteStoreTest.java)。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R62 Redis 不可用或漏索引时补上本地真实连接，不丢掉本地在线接收者

**具体需求：** Redis 重启清空，但本 Java 程序中用户连接还活着，应继续尝试投递并重建登记。


源码：[backend/src/main/java/com/example/chat/routes/ConnectionRegistry.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/routes/ConnectionRegistry.java)，第 64–80 行。以下是原文件连续节选，未改写为示意代码。

```java
    /** Indexed candidates first, then ALL locally known missing candidates, exactly once. */
    public List<String> candidates(Set<String> localIds) {
        var result=new LinkedHashSet<String>();
        if(enabled&&available()) {
            long started=System.nanoTime();
            try {
                for(String key:store.candidates(index)) {
                    if(!key.startsWith(prefix+"conn:")){stale.incrementAndGet();continue;}
                    String id=key.substring((prefix+"conn:").length());
                    if(localIds.contains(id)){result.add(id);indexed.incrementAndGet();}else stale.incrementAndGet();
                }
                success(started);
            }catch(Exception e){failure(e,started);}
        }
        for(String id:localIds) if(result.add(id)&&enabled)supplemented.incrementAndGet();
        return List.copyOf(result);
    }
```

**代码怎样完成：** 先取索引候选，再把所有 localIds 补到 LinkedHashSet，避免重复；Redis 调用失败走短暂退避，本地仍补齐。后续发送仍查 MySQL 权限与真实 socket，所以 Redis 是可重建提示，不是登录与群权限的最终来源。Redis 没有存正文或持久 ACK。

**怎样核对：** 看 ConnectionRegistryFallbackTest 的 missingRedisCandidateStillReturnsTheLocalConnectionWithoutWaitingForRebuild。

**现有验证入口：** [backend/src/test/java/com/example/chat/routes/ConnectionRegistryFallbackTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/routes/ConnectionRegistryFallbackTest.java)。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

## 附录 A14 部署、错误与测量的小需求

### R63 浏览器用一个入口访问静态页面、HTTP API 和实时连接

**具体需求：** 5180 展示前端；/api 转 Java HTTP；/ws 转 Netty，不要求用户输入三个地址。


源码：[deploy/stack/nginx.conf](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/deploy/stack/nginx.conf)，第 31–51 行。以下是原文件连续节选，未改写为示意代码。

```nginx
        location /api/ {
            proxy_pass http://chat_http;
            proxy_http_version 1.1;
            proxy_set_header Host $http_host;
            proxy_set_header Connection "";
            proxy_connect_timeout 3s;
            proxy_read_timeout 15s;
            proxy_send_timeout 15s;
            proxy_buffering off;
        }
        location = /ws {
            proxy_pass http://chat_ws;
            proxy_http_version 1.1;
            proxy_set_header Host $http_host;
            proxy_set_header Upgrade $http_upgrade;
            proxy_set_header Connection $connection_upgrade;
            proxy_connect_timeout 3s;
            proxy_read_timeout 45s;
            proxy_send_timeout 15s;
            proxy_buffering off;
        }
```

**代码怎样完成：** Nginx 按路径代理，/api 到 backend:8080，/ws 到 backend:8081 并转发 Upgrade/Connection。浏览器看到同一个站点，内部后端端口不直接暴露给用户。端口配置见 stack-compose，部署不是另写一套群业务逻辑。

**怎样核对：** 在浏览器开发者工具 Network 看 /api 与 /ws 都属于 5180 同一站点。

**现有验证入口：** [frontend/tests/round5-stack.mjs](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/frontend/tests/round5-stack.mjs)、[docs/round5-docker-2026-11-16.md](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/docs/round5-docker-2026-11-16.md)。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R64 重启部署保留业务数据，Redis 路由允许重建

**具体需求：** 停止并再次启动容器，账号、群、消息、设备 ACK 和 Outbox 不应仅因容器替换而消失。


源码：[deploy/stack-compose.yaml](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/deploy/stack-compose.yaml)，第 12–13 行。以下是原文件连续节选，未改写为示意代码。

```yaml
    volumes:
      - mysql-data:/var/lib/mysql
```

源码：[deploy/stack-compose.yaml](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/deploy/stack-compose.yaml)，第 63–63 行。以下是原文件连续节选，未改写为示意代码。

```yaml
      - broker-store:/home/rocketmq/store
```

源码：[scripts/stop-stack.ps1](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/scripts/stop-stack.ps1)，第 1–4 行。以下是原文件连续节选，未改写为示意代码。

```powershell
. (Join-Path $PSScriptRoot 'stack-env.ps1')
& docker @stackComposeArgs stop --timeout 30
if ($LASTEXITCODE -ne 0) { throw 'Stack stop failed.' }
Write-Host 'Docker chat stopped. Containers, images, credentials and data volumes retained.'
```

**代码怎样完成：** MySQL 与 Broker 用命名数据卷，stop-stack 执行 stop 保留容器和卷。Redis 用 tmpfs、不启用持久化，因为路由可重建；丢 Redis 数据与丢 MySQL 数据后果不同。保留环境文件配套凭据，才能继续连接旧数据卷。

**怎样核对：** 读 lifecycle 与 round5 的替换/重启记录；本轮不执行重启，不改变现有数据。

**现有验证入口：** [scripts/verify-lifecycle.ps1](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/scripts/verify-lifecycle.ps1)、[docs/round5-docker-2026-11-16.md](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/docs/round5-docker-2026-11-16.md)。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R65 数据库异常返回可读提示和追踪编号，不把原始驱动异常发给用户

**具体需求：** 数据库不可用时，页面看到 DATABASE_UNAVAILABLE，而不是整段 SQL 和数据库连接细节。


源码：[backend/src/main/java/com/example/chat/auth/ApiExceptionHandler.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/auth/ApiExceptionHandler.java)，第 31–39 行。以下是原文件连续节选，未改写为示意代码。

```java
    @ExceptionHandler({DataAccessException.class, CannotCreateTransactionException.class})
    ResponseEntity<ApiError> database(RuntimeException exception) {
        ApiError error = error("DATABASE_UNAVAILABLE", "数据库暂时不可用，请确认 MySQL 已启动后重试");
        Throwable cause = exception;
        while (cause.getCause() != null) cause = cause.getCause();
        LOG.warn("Database failure traceId={} type={} sqlState={}", error.traceId(), cause.getClass().getSimpleName(),
                cause instanceof java.sql.SQLException sql ? sql.getSQLState() : "n/a");
        return ResponseEntity.status(503).body(error);
    }
```

**代码怎样完成：** HTTP 503 携带受控 code/message/traceId；日志只记录异常类别和 SQLState 等排查信息。STOMP 发送异常在 ChatSocketController 中有对应 ChatError 分支，前端把结果保守视为未确认后重试。

**怎样核对：** 看 request 的 error.message 展示，追踪号用于匹配日志，不是数据库主键。

**现有验证入口：** [backend/src/test/java/com/example/chat/auth/AuthIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/auth/AuthIntegrationTest.java)；[backend/src/test/java/com/example/chat/chat/ChatIntegrationTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/chat/ChatIntegrationTest.java)。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。

### R66 记录接收至首个接收设备 ACK 的延迟，测试保留容量失败证据

**具体需求：** 需要知道延迟从哪里起算、到哪里结束，不能拿保存回执或网络往返冒充全链路 ACK。


源码：[backend/src/main/java/com/example/chat/chat/DeliveryLatencyRecorder.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/chat/DeliveryLatencyRecorder.java)，第 106–127 行。以下是原文件连续节选，未改写为示意代码。

```java
    public void ackAfterCommit(long user, String device, long conversation, long from, long through) {
        if (!enabled || through <= from || !TransactionSynchronizationManager.isSynchronizationActive()) return;
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override public void afterCommit() { acknowledged(user, device, conversation, from, through); }
        });
    }

    private synchronized void acknowledged(long user, String device, long conversation, long from, long through) {
        prune();
        var messages = sequences.get(conversation);
        if (messages == null) return;
        long now = clock.getAsLong();
        for (var timing : new ArrayList<>(messages.subMap(from, false, through, true).values())) {
            if (timing.request.sender == user) continue;
            remove(timing);
            sampled++;
            output.accept(new Sample(timing.message, conversation, timing.seq, device,
                    Math.max(0, now - timing.received) / 1_000_000.0,
                    elapsed(timing, timing.committed), elapsed(timing, timing.dispatched),
                    elapsed(timing, timing.consumed), elapsed(timing, timing.pushed)));
        }
    }
```

**代码怎样完成：** 使用同一服务端单调时钟；收到消息帧时起计时（包括连接 inbox 等待），在接收者设备 ACK 事务提交后结束，忽略发送者自己的 ACK，每条只采首个接收设备。记录还有容量与保留期限，必须同时看缺样与失败率。Gatling 脚本能产生负载，但存在脚本不等于满足简历指标。

**怎样核对：** 读 loadtest/src/test/java/... 中两个 Simulation，再对照 round7 记录：500连接/100条每秒/30分钟/P99 180ms 尚未通过；最终小规模短测 P99 393.641ms，不能用它替代目标成绩。

**现有验证入口：** [backend/src/test/java/com/example/chat/chat/DeliveryLatencyRecorderTest.java](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/test/java/com/example/chat/chat/DeliveryLatencyRecorderTest.java)、[docs/round7-capacity-2026-11-16.md](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/docs/round7-capacity-2026-11-16.md)。这里说明测试代码检查什么，本轮没有重新执行这些业务测试。


## 附录 B 怎样打开工程、运行页面、认识代码符号

### 01 先用 IDEA 打开 Java 后端

先给你明确结论：**你现在先用 IntelliJ IDEA 看 Java 后端；VS Code 可以用来查看整个项目和 Vue 页面。两者都能看代码，但第一步只操作 IDEA，减少同时学习的软件。**

这台电脑已经安装 IDEA：`D:\soft\IntelliJ IDEA 2025.1.1.1\bin\idea64.exe`，也安装了 VS Code。无需为了看这个项目重新安装或升级。

#### 1.1 第一次打开，逐步照做

1. 在 Windows 开始菜单搜索 **IntelliJ IDEA** 并打开；也可以在资源管理器进入上面的安装目录，双击 `idea64.exe`。
2. 如果出现欢迎页，点 **Open / 打开**。如果已经打开其他项目，点左上角 **File / 文件 → Open / 打开**。
3. 在选择窗口的地址栏输入下面这一行，回车：

```text
C:\Users\HW\Documents\Codex\2026-11-16\zhe\outputs\chat-system\backend
```

4. 选中 `backend` 文件夹，点 **OK / 确定**。如果出现打开方式，选择作为项目打开；如果问当前窗口还是新窗口，选新窗口方便保留原项目。若出现信任提示，确认路径是你自己的这份源码后选择信任。
5. 等右下角依赖下载、索引等进度完成。Java 编辑器刚打开时短暂标红，先不要立刻改代码。
6. 左侧应看到 `pom.xml` 和 `src`。如果左侧没显示，按 **Alt+1** 打开 **Project / 项目** 面板。面板顶部选 `Project` 视图，目录与下文更一致。
7. 如果右侧出现 **Load Maven Project / 加载 Maven 项目**，点它。若没有自动识别，在左侧右键 `pom.xml`，找 **Add as Maven Project / 添加为 Maven 项目**。菜单措辞可能因语言和插件略有不同。
8. 点击 **File → Project Structure / 项目结构**，或按 **Ctrl+Alt+Shift+S**；在 **Project → SDK** 选择 **JDK 21**。本机脚本当前识别到的 Java 目录是 `D:\soft\jdk21`。若下拉没有它，选 **Add SDK → JDK** 并选择这个目录，不是选择里面的 `bin\java.exe`。
9. 如果存在 **Language level / 语言级别**，选择 **SDK default / SDK 默认** 或 21。项目的 [pom.xml](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/pom.xml) 已声明 `java.version=21`。
10. 若 Maven 导入报 Java 版本不对，再到 **Settings → Build, Execution, Deployment → Build Tools → Maven** 检查导入和运行使用的 JDK，设为 Project SDK / JDK 21。看不到 Spring 专用面板也不影响按 Java/Maven 方式阅读。

**打开成功的标志：** 展开 `src → main → java → com.example.chat`，能看到 `auth`、`friend`、`group`、`chat` 等包；点击一个 `.java` 文件能看到类，按 Ctrl+B 能跳到项目里的方法定义。

#### 1.2 为什么不是打开别的文件夹

完整项目总目录是：

```text
C:\Users\HW\Documents\Codex\2026-11-16\zhe\outputs\chat-system
```

它下面有两个独立 Maven 项目：`backend/pom.xml` 是业务后端，`loadtest/pom.xml` 是压力测试。**总目录没有 pom.xml，第一次直接打开 backend 最容易让 IDEA 正确识别 Java。** 不要把压缩包、聊天导出文件、`target`、`src` 或单个 Java 文件当成整个 Maven 项目打开。

如果你希望 IDEA 左侧同时显示前端、脚本和文档：也可以用 **File → Open** 打开总目录，再对 `backend/pom.xml` 执行 Add as Maven Project。这个办法同样可行，但比先打开 backend 多一步。

#### 1.3 先打开这五个文件

| 顺序 | 在 IDEA 按两次 Shift 搜索 | 你先理解什么 |
| --- | --- | --- |
| 1 | ChatApplication | Java 程序从这里启动 |
| 2 | HealthController | 一个网址如何对应一个 Java 方法 |
| 3 | GroupController | 移除成员请求如何进入后端 |
| 4 | GroupService | 谁能移除、谁不能移除 |
| 5 | GroupMapper | 最终修改哪张数据库表 |

如果搜索出现 `main` 和 `test` 两份相似结果，先选 `src/main` 下的业务代码。Ctrl+B 跳定义，Alt+左箭头返回，Ctrl+F 在当前文件找 `remove`。先不要从 Netty 或 RocketMQ 的底层实现开始。

#### 1.4 VS Code 怎么打开

打开 VS Code → **File / 文件 → Open Folder / 打开文件夹** → 选择上面的完整 `chat-system` 总目录 → 打开。左侧同时能看到 backend、frontend、scripts、docs。

读取 Vue、TypeScript、SQL、Markdown 不需要先安装一套插件。你可以在 VS Code 看 [GroupsPanel.vue](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/frontend/src/views/GroupsPanel.vue)，在 IDEA 看 Java，相互对照。打开源码和启动聊天网页是两个操作，下一章再讲启动。

### 02 打开代码后，怎样看到能用的聊天页面

**IDEA 是看和改代码的工具；真正的聊天界面在浏览器。** 你只看源码时，数据库和 Docker 可以不运行。想登录、建群、发消息时，再启动完整环境。

#### 2.1 先使用现有 Docker 版本

1. 打开这台电脑已有的 **Docker Desktop**，等它处于可用状态。
2. 打开 PowerShell。也可以在 IDEA 底部 Terminal / 终端里操作。
3. 无论 IDEA 当前打开的是 backend 还是总目录，先执行下面的 `Set-Location`，切到完整总目录。
4. 执行启动命令；`-SkipBuild` 表示使用已有构建，适合先体验。如果提示缺少镜像或构建产物，再使用本章下一段的不带参数命令。

```powershell
Set-Location 'C:\Users\HW\Documents\Codex\2026-11-16\zhe\outputs\chat-system'
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\start-stack.ps1 -SkipBuild
```

5. 等脚本显示 Docker chat 地址，在浏览器地址栏输入 `http://127.0.0.1:5180/`。请用浏览器，不是在 IDEA 的代码搜索框输入。
6. 本地演示账号有 `alice`、`bob`、`carol`、`dave`，演示密码是 `ChatDemo!2026`。同一浏览器不同标签共用 Cookie，要模拟两个账号，使用两个不同浏览器或普通窗口与隐私窗口。
7. 浏览器能显示网页但登录报错时，先读脚本输出或执行 `scripts/inspect-stack.ps1`。后端健康接口返回 UP 仅能说明该 HTTP 接口可响应，不代表 MQ、Redis 和整条投递链路都通过验收。

#### 2.2 改了源代码，怎样让 Docker 版本更新

Docker 运行的是已构建产物。只按保存，5180 页面的 Java 逻辑不会自动变成新代码。要构建并更新这一套环境，在总目录执行：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\start-stack.ps1
```

脚本会打包 Java、构建前端、构建镜像并启动。它是构建和部署入口，不是“全部测试通过”的证明。

要停止这套环境并保留聊天数据：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\stop-stack.ps1
```

#### 2.3 别把两套入口混在一起

| 入口 | 作用 | 数据库 |
| --- | --- | --- |
| 5180 | 完整 Docker 演示版，本次建议先用它 | chat_stack |
| 5173 | 原来的本机 Java + Vite 开发版 | chat_dev |
| 后端 8080 | 本机开发版 HTTP API | 随开发环境配置 |
| Netty 8081 | 本机开发版 WebSocket 监听 | 与该 Java 进程一致 |

两个网页可能显示不同聊天记录，因为是两套环境。Docker 中的 8080/8081 是容器内部端口，浏览器统一通过 5180 进入。不要为了阅读代码关闭已有开发服务。

#### 2.4 为什么不建议现在直接点 ChatApplication 的绿色运行按钮

Java 后端需要数据库地址、账号配置，以及 MQ、Redis 等环境；而本机开发版可能已经占用了 8080/8081。直接 Run 可能报端口占用或数据库配置缺失，这与“源码打不开”是两回事。

需要本机开发运行时，项目已有 [start.ps1](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/scripts/start.ps1)、[start-backend.ps1](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/scripts/start-backend.ps1) 和 [start-frontend.ps1](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/scripts/start-frontend.ps1)。其中 start.ps1 会检查三个端口、启动依赖和前后端；start-backend.ps1 会在当前终端持续运行 Java。**先读它们的启动说明和已有进程状态，再决定是否启动第二个进程。** 本手册先带你按现有 Docker 页面理解代码，不要求先手工配置 IDEA 调试环境。

本轮只编写和检查学习文档，没有替你重新启动、替换或压测聊天服务。

### 03 项目目录到底装了什么

先把完整目录理解成“后端源码、前端源码、运行配置、测试与说明”四类。下面只省略依赖和构建产物的内部文件，不把它们误当成开发需求。

```text
chat-system/
  backend/                  Java 后端 Maven 项目
    pom.xml                 后端依赖、Java 21、打包方式
    src/main/java/com/example/chat/
      ChatApplication.java  Java 启动入口
      auth/                 登录、Cookie、设备、请求身份
      friend/               查人、好友申请、接受/拒绝、建立单聊
      group/                建群、邀请、移除、退出、解散
      chat/                 消息、历史、补齐、ACK、STOMP 权限
      outbox/               可靠投递事件、领取、重试、发布
      mq/                   RocketMQ 客户端及发布/消费审计
      routes/               本地连接登记与 Redis 索引
      transport/            Netty WebSocket 接入、队列和写入限制
      health/               健康检查接口
    src/main/resources/
      application.properties
      application-local.properties
      db/migration/V1...V8   数据库结构演进 SQL
      routes/*.lua          Redis 原子登记/续期/移除/查询
    src/test/java/...       Java 自动化测试
    src/test/resources/     测试配置
    target/                 编译产物和测试报告，可生成
  frontend/                 浏览器聊天页面
    package.json            Vue、STOMP、Vite 等依赖和命令
    src/main.ts             前端启动
    src/App.vue             登录状态、页面入口
    src/views/              聊天/好友/群聊/设备/健康页面
    src/api/                HTTP、实时连接、同步、缓存、设备 ACK
    src/style.css           样式
    tests/                  浏览器验证及测试辅助程序
    node_modules/           下载的依赖，不是你编写的业务
    dist/                   前端构建结果，可生成
  deploy/                   Docker Compose、镜像构建、Nginx 配置
  scripts/                  启动、停止、检查、验收、压测脚本
  loadtest/                 独立的 Gatling 压测 Maven 项目
  docs/                     设计说明、阶段记录、学习材料
    evidence/               保存的验证证据
    learning/               本文和之前的学习手册
  .tools/                   本地运行状态、构建副本、环境配置
  README.md                 项目使用说明入口
  AGENTS.md                 协作说明，不是聊天业务代码
```

#### 3.1 Java 文件名该怎么看

| 名称 | 在本项目承担什么 | 群聊例子 |
| --- | --- | --- |
| Controller | 接收请求、取登录身份、调用业务 | GroupController |
| Service | 做业务规则判断、组织事务 | GroupService |
| Mapper | 定义 MyBatis SQL 与 Java 方法的对应关系 | GroupMapper |
| Dtos / record | 描述请求与响应携带哪些字段 | GroupDtos.Create |
| Config / Properties | 配置组件、线程、端口等 | ChatWebSocketConfig / NettyGatewayProperties |
| Exception | 表示可识别的失败 | ChatException |
| IntegrationTest | 组合数据库、业务、HTTP 等检查行为 | GroupIntegrationTest |

**这些是职责分工，不是每个文件一个独立服务器。** auth、friend、group、chat 等包都在同一个后端 Java 程序里；MySQL、Redis、RocketMQ 才是另行运行的服务。

#### 3.2 每个 Java 包内具体读什么

| 包 | 主要文件 | 解决的事 |
| --- | --- | --- |
| auth | AuthController / AuthService / UserMapper / SessionMapper / DeviceMapper | 用户密码、登录凭证、设备与撤销 |
| auth | AuthRequestFilter / ApiExceptionHandler / PasswordConfig | 请求检查、统一错误、BCrypt |
| auth | DemoAccountInitializer / UserAccount / UserView / SessionsRevoked | 演示账号、内部与公开用户资料、撤销事件 |
| friend | FriendController / FriendService / FriendMapper / FriendDtos | 好友业务完整四层 |
| group | GroupController / GroupService / GroupMapper / GroupDtos | 群聊业务完整四层 |
| chat | ChatController / ChatService / ChatMapper / ChatDtos | 会话列表、保存、历史、增量查询 |
| chat | ChatSocketController / ChatSocketAuthorization / ChatWebSocketConfig | STOMP 请求、实时权限、Spring 通道 |
| chat | WebSocketTicketController / Service / Mapper | 申请与消费一次性实时连接票据 |
| chat | DeviceSyncController / Service / Mapper | 设备同步代次、批次与 ACK |
| chat | DeliveryLatencyRecorder | 可选的接收至首个接收设备 ACK 计时 |
| chat | UserDirectory / DemoConversationInitializer | 用户名与编号转换、演示会话初始化 |
| chat | BoundedChatExecutor / ConnectionInboundExecutor / ChannelDiagnostics / MessageCapacityProperties | 通道执行、容量、诊断 |
| outbox | OutboxMapper / OutboxQueue / OutboxWorker / OutboxPublisher | 保存任务、领取、发 MQ、向连接推送 |
| outbox | OutboxConfig / OutboxFaults | 定时器与显式测试故障注入 |
| mq | RocketMqTransport / MqAudit | MQ 连接、发布、消费与审计 |
| routes | ConnectionRegistry / RedisRouteStore | 实际连接登记、Redis 调用与回退 |
| transport | NettyWebSocketServer / NettyStompConnection | 接入 WebSocket、按连接处理帧 |
| transport | NettyWebSocketSession / WebSocketWriteGuard / NettyGatewayProperties | 适配 Spring 会话、限制写入、配置 |
| health | HealthController | GET /api/health |

#### 3.3 前端文件分别在做什么

| 文件 | 对应用户看到的东西 |
| --- | --- |
| App.vue | 登录框、恢复登录、进入聊天 |
| views/ChatView.vue | 会话列表、消息区、输入框、发送状态、历史与重连 |
| views/FriendsPanel.vue | 搜索账号、申请、处理申请、好友列表 |
| views/GroupsPanel.vue | 建群、群详情、邀请、移除、退出、解散 |
| views/DevicesPanel.vue | 设备列表、撤销登录 |
| views/HealthView.vue | 健康接口展示 |
| api/auth.ts | 请求登录、当前身份、退出；生成浏览器设备标识 |
| api/chat.ts | 通用 HTTP 请求、消息数据类型、STOMP 实时连接 |
| api/friends.ts / groups.ts | 好友/群接口的前端调用 |
| api/conversationSync.ts | 合并消息、去重、连续位置、断线补齐 |
| api/localCache.ts | IndexedDB 持久快照、草稿、待确认消息、权限范围 |
| api/deviceAck.ts | 磁盘快照核对后发送设备 ACK |
| api/sessionScope.ts | 防止旧登录页面继续使用新身份的数据 |
| api/health.ts / style.css / main.ts | 健康请求、样式、挂载应用 |

#### 3.4 数据库表与迁移，别只读 V1

Flyway 按 V1 到 V8 顺序执行迁移。V1 是最初形态，后面的 ALTER 会改变前面的表；最终结构要合起来看。

| 迁移 | 引入或扩展什么 |
| --- | --- |
| V1 | users、login_sessions |
| V2 | conversations、conversation_members、messages、websocket_tickets |
| V3 | friend_requests、friendships |
| V4 | 群名称、群主、群状态、成员状态、入群序号、成员版本 |
| V5 | devices、登录会话撤销与设备关联、公开登录实例编号 |
| V6 | device_sync_generations、device_sync_batches |
| V7 | outbox_events |
| V8 | MQ 投递字段、发布与消费审计表 |

#### 3.5 哪些东西先别改

`target`、`dist`、`node_modules` 是产物或依赖，业务修改应回到 src。`.tools/database.env` 和 `.tools/stack.env` 是本机环境文件，学习时只需要知道它们由脚本读取，不要把密码内容放进截图或文档；保留它们有助于继续使用已有数据。docs 中的历史阶段记录用于追溯，README 与本次核对的源码更适合了解当前状态。

### 04 先认识一条请求和几个代码符号

假设 Alice 是群主，Bob 是成员，Alice 想移除 Bob。你点击按钮后，并不是“按钮自己去删数据库”；实际是：

```text
浏览器 GroupsPanel.vue
  -> api/groups.ts 构造 DELETE 请求
  -> api/chat.ts 的 request 发出 /api/... 请求
  -> GroupController.remove 接收
  -> AuthService.currentUser 从登录凭证确认操作者
  -> GroupService.remove 判断群主、目标成员
  -> GroupMapper.leave 执行 UPDATE
  -> MySQL 成员状态变成 REMOVED
  -> 返回 204，页面刷新群详情
```

#### 4.1 别急着背框架

| 代码 | 先按这句话理解 |
| --- | --- |
| @RestController | 这是处理网页 API 请求的 Java 类 |
| @RequestMapping("/api/groups") | 这个类处理的网址前缀 |
| @DeleteMapping("/{id}/members/{userId}") | DELETE 请求到这里，由下面的方法处理 |
| @PathVariable | 从网址里取群号和目标用户号 |
| @CookieValue | 从浏览器带来的 Cookie 中取登录凭证 |
| @RequestBody | 从请求正文 JSON 里取参数 |
| @Service | Spring 管理的业务对象 |
| @Mapper、@Select、@Update | MyBatis 按注解中的 SQL 读写数据库 |
| @Transactional | 通过 Spring 管理的调用进入事务，失败时相关 SQL 可一起回滚 |
| throw new ChatException(...) | 业务拒绝，带着可识别的原因返回 |
| #{group} | SQL 参数占位符，由 MyBatis 绑定，不是手工拼接 SQL 值 |
| var row = ... | Java 根据右侧值推断变量类型 |
| record | 简洁声明一组数据字段；row.ownerId() 是取字段值 |
| v-if | Vue 条件成立时才显示对应元素 |
| @click | 点击后执行某个前端函数 |
| await | 等异步请求结束后再继续这一段逻辑 |

#### 4.2 几种最容易混淆的编号

| 编号 | 谁生成 | 例子和用途 |
| --- | --- | --- |
| conversationId | 数据库创建会话时生成 | 群聊 10；标识在哪聊天 |
| messageId / id | 数据库保存消息时生成 | 全局消息 956；接收合并和关联 |
| seq | 后端在某个会话中分配 | 群 10 的第 8 条；排序、分页、补齐 |
| clientMessageId | 浏览器发送前生成 | UUID；同一次发送重试必须沿用 |
| deviceId | 服务端设备登记 | 区分同一人的不同浏览器设备 |
| loginId | 每次登录实例 | 区分旧页面与新登录、隔离缓存 |
| membershipVersion | 成员身份变更时 | 重新入群后不再使用旧成员缓存和游标 |

两组字段都叫 id，并不代表同一个东西。阅读下面代码时先看方法参数：`me` 是操作者，`group` 是群号，`user` 是要操作的目标用户。**网页可以提交目标群号和目标成员号，但不能通过提交 me 来冒充群主。**


## 附录 C Java 后端完整文件结构与每个文件的用途

### 1. 顶层：先分清源码、资源、测试和产物

```text
backend/
├── pom.xml                         Maven 项目配置：依赖、Java 21、打包插件
├── src/
│   ├── main/                       应用正式运行使用的内容
│   │   ├── java/com/example/chat/   Java 源码，完整展开见下一节
│   │   └── resources/              配置、数据库迁移 SQL、Redis Lua
│   └── test/                       自动化测试
│       ├── java/com/example/chat/   测试代码
│       └── resources/              测试配置
└── target/                         编译、打包、测试生成的产物
```

业务代码在 `src/main/java`，不是 `target`。本项目 Mapper 的 SQL 主要写在 Java 注解中，因此不需要另找一套 `mapper/*.xml` 才能看到 SQL。

### 2. Java 正式源码：全部文件及用途

以下路径从 `backend/src/main/java/com/example/chat/` 开始。

```text
com/example/chat/
│
├── ChatApplication.java            Spring Boot 启动入口
│
├── auth/                           登录、用户、设备及 HTTP 身份检查
│   ├── AuthController.java         登录、查询当前身份、退出登录的 HTTP 接口
│   ├── AuthService.java            密码校验、创建登录、查询身份、设备撤销
│   ├── UserMapper.java             用户记录的 SQL
│   ├── UserAccount.java            后端内部使用的用户数据，包含密码哈希
│   ├── UserView.java               返回给前端的公开用户资料
│   ├── SessionMapper.java          登录会话查询、创建、撤销和过期清理 SQL
│   ├── DeviceController.java       查看设备、撤销设备的 HTTP 接口
│   ├── DeviceMapper.java           设备登记、查询、归属检查及撤销 SQL
│   ├── SessionsRevoked.java        登录会话被撤销时发布的应用内事件
│   ├── PasswordConfig.java         BCrypt 密码编码器配置
│   ├── AuthRequestFilter.java      API 缓存头、页面登录实例及 POST 来源检查
│   ├── HttpOriginProperties.java   HTTP 请求允许来源的配置
│   ├── AuthException.java          登录、设备相关业务错误
│   ├── ApiExceptionHandler.java    HTTP 业务、参数、数据库异常的统一响应
│   └── DemoAccountInitializer.java 本地演示账号初始化
│
├── friend/                         好友与单聊建立
│   ├── FriendController.java       搜索、申请、处理申请、好友列表、单聊入口
│   ├── FriendService.java          好友规则、申请幂等、双向关系、复用单聊
│   ├── FriendMapper.java           用户查找、好友申请及好友关系 SQL
│   └── FriendDtos.java             好友模块请求与响应数据结构
│
├── group/                          群聊及成员管理
│   ├── GroupController.java        建群、详情、邀请、移除、退出、解散接口
│   ├── GroupService.java           群主权限、好友限制、人数及入群边界规则
│   ├── GroupMapper.java            群资料、成员状态及成员版本 SQL
│   └── GroupDtos.java              建群、邀请、群详情和成员资料数据结构
│
├── chat/                           消息、实时协议、补齐及设备确认
│   ├── ChatController.java         会话列表、历史记录、增量补齐 HTTP 接口
│   ├── ChatService.java            消息保存、幂等、序号、权限、历史和补齐
│   ├── ChatMapper.java             会话、成员、消息的 SQL
│   ├── ChatDtos.java               会话、消息、分页、发送回执等数据结构
│   ├── ChatException.java          消息、会话等业务错误
│   │
│   ├── ChatSocketController.java   处理 STOMP 发送、就绪请求及发送结果
│   ├── ChatSocketAuthorization.java 实时连接认证、地址权限、出站权限复查
│   ├── ChatWebSocketConfig.java    Spring STOMP、通道、心跳及 Netty 适配配置
│   │
│   ├── WebSocketTicketController.java 申请一次性实时连接票据的接口
│   ├── WebSocketTicketService.java    生成、消费及清理票据
│   ├── WebSocketTicketMapper.java     票据保存、锁定及删除 SQL
│   │
│   ├── DeviceSyncController.java   设备同步状态、初始化、批次与 ACK 接口
│   ├── DeviceSyncService.java      缓存代次、批次发放、ACK 权限与范围规则
│   ├── DeviceSyncMapper.java       设备同步代次、批次及确认进度 SQL
│   │
│   ├── UserDirectory.java          用户名与用户编号的查询转换
│   ├── DemoConversationInitializer.java 本地演示单聊初始化
│   ├── DeliveryLatencyRecorder.java 可选的接收至接收设备 ACK 延迟记录
│   ├── ConnectionInboundExecutor.java  在连接工作线程上执行入站处理并计数
│   ├── BoundedChatExecutor.java    限制出站任务线程和队列容量
│   ├── MessageCapacityProperties.java  消息通道容量配置
│   └── ChannelDiagnostics.java     消息通道运行诊断
│
├── outbox/                         数据库中的可靠投递任务
│   ├── OutboxMapper.java           保存、领取及更新投递事件的 SQL
│   ├── OutboxQueue.java            短事务领取、租约、成功与失败回写
│   ├── OutboxWorker.java           定时扫描、并行发布 MQ、处理投递异常
│   ├── OutboxPublisher.java        MQ 消费后向当前授权在线用户提交消息
│   ├── OutboxConfig.java           Outbox、MQ 等后台调度器配置
│   └── OutboxFaults.java           显式启用的本地故障注入，用于验证异常
│
├── mq/                             RocketMQ 通知发布与消费
│   ├── RocketMqTransport.java      MQ 客户端连接、发送、消费及重投
│   └── MqAudit.java                MQ 发布尝试与消费尝试的数据库审计
│
├── routes/                         本地连接登记及 Redis 路由索引
│   ├── ConnectionRegistry.java     连接登记、续期、重建及本地候选补全
│   └── RedisRouteStore.java        通过 Jedis 执行 Redis Lua 脚本
│
├── transport/                      Netty 网络接入与连接保护
│   ├── NettyWebSocketServer.java   监听 WebSocket、握手、连接准入及生命周期
│   ├── NettyStompConnection.java   每连接有界入站队列及顺序处理
│   ├── NettyWebSocketSession.java  将 Netty 连接适配为 Spring WebSocket 会话
│   ├── WebSocketWriteGuard.java    限制待写帧和字节，隔离积压连接
│   └── NettyGatewayProperties.java Netty 端口、来源、超时、容量等配置
│
└── health/                         健康检查
    └── HealthController.java       GET /api/health
```

这些包都属于一个 Java 后端程序，并不是九个分别启动的微服务。HTTP 接口与 Netty 实时连接在这个程序中协作；MySQL、Redis、RocketMQ 是它连接的外部服务。

### 3. resources：配置和数据库结构

以下路径从 `backend/src/main/resources/` 开始。

```text
resources/
├── application.properties         默认配置：HTTP、数据库、MyBatis、MQ 等
├── application-local.properties   local 环境的演示账号开关
│
├── db/
│   └── migration/                 Flyway 按版本顺序执行
│       ├── V1__users_and_login_sessions.sql
│       │                           用户和登录会话
│       ├── V2__direct_conversation_messages.sql
│       │                           单聊会话、成员、消息、实时票据
│       ├── V3__friends_and_requests.sql
│       │                           好友申请和双向好友关系
│       ├── V4__groups_and_membership.sql
│       │                           群聊、成员状态、入群序号及成员版本
│       ├── V5__devices_and_session_revocation.sql
│       │                           设备、登录撤销及登录实例
│       ├── V6__device_conversation_ack.sql
│       │                           设备同步代次、批次与确认进度
│       ├── V7__transactional_outbox.sql
│       │                           待投递事件表
│       └── V8__rocketmq_publication_and_consumption.sql
│                                   MQ 投递状态与发布/消费审计
│
└── routes/                        Redis 原子操作
    ├── register.lua               登记连接并设置过期时间
    ├── renew.lua                  核对所有者后续期
    ├── remove.lua                 核对所有者后移除
    └── select.lua                 筛选未过期候选连接
```

配置中的数据库密码通过环境变量提供。只激活 local 配置并不自动准备好数据库、MQ 或 Redis。

数据库最终结构由全部迁移共同组成：例如 V2 创建会话表，V4 再加入群名称和群主字段。只看 V2 不能代表最终结构。

### 4. test：完整测试目录

以下路径从 `backend/src/test/` 开始。

```text
test/
├── java/com/example/chat/
│   ├── auth/
│   │   ├── AuthIntegrationTest.java          登录、退出、输入、会话等
│   │   ├── DeviceIntegrationTest.java        设备隔离、撤销和旧身份等
│   │   └── HttpOriginTest.java               请求来源规则
│   ├── friend/
│   │   └── FriendIntegrationTest.java        好友申请、决定、单聊及并发等
│   ├── group/
│   │   └── GroupIntegrationTest.java         群主权限、入群边界、撤权及并发等
│   ├── chat/
│   │   ├── ChatIntegrationTest.java          消息保存、重试、历史、票据等
│   │   ├── SyncIntegrationTest.java          补齐、固定上界和成员版本等
│   │   ├── DeviceAckIntegrationTest.java     ACK 批次、代次、权限及进度等
│   │   ├── ChatSocketRecipientTest.java      多设备接收与出站权限等
│   │   ├── MessageCapacityTest.java          通道执行器容量
│   │   └── DeliveryLatencyRecorderTest.java  延迟口径、事务及采样边界
│   ├── outbox/
│   │   ├── OutboxIntegrationTest.java        消息/事件原子性、租约及重试等
│   │   └── OutboxDispatchCapacityTest.java   发布器忙时不额外领取任务
│   ├── routes/
│   │   ├── RedisRouteStoreTest.java         连接隔离、所有者和过期等
│   │   └── ConnectionRegistryFallbackTest.java 本地连接候选补全
│   ├── transport/
│   │   ├── NettyAdmissionTest.java          接入连接数限制
│   │   ├── NettyTransportIntegrationTest.java 实际协议、鉴权及接入等
│   │   ├── NettyTransportLimitsTest.java    入站/出站容量及清理等
│   │   └── NettySlowReaderTest.java         慢读和不读连接的隔离
│   └── health/
│       └── HealthControllerTest.java        健康检查 HTTP 响应
└── resources/
    └── application.properties              测试数据库和组件开关
```

这里列的是现有测试文件与检查意图，不等于本轮重新运行且全部通过。集成测试配置使用独立 MySQL 测试库，并默认关闭 Outbox、MQ、Redis 路由和 Netty；个别测试可以用自己的配置开启或构造所需组件。

Gatling 压测项目在完整工程的 `loadtest/`，不在 `backend/` 内；浏览器验证在 `frontend/tests/`。它们也是项目验证的一部分，但不属于此处 Java 后端模块的目录。

### 5. Controller、Service、Mapper 怎样配合

用“群主移除成员”对应真实类名：

```text
浏览器发 DELETE /api/groups/{群号}/members/{成员号}
    ↓
GroupController.remove
    ├── AuthService.currentUser：从 Cookie 查当前登录者
    └── GroupService.remove：进入事务，检查群主与目标
            ├── requireOwner：群有效、本人在群内、本人是群主
            ├── 拒绝移除群主本人
            └── GroupMapper.leave
                    ↓
              MySQL：成员 status 改成 REMOVED
```

需要查规则时看 `Service`；需要查具体 SQL 时看 `Mapper`；需要查 API 路径和请求参数时看 `Controller`；需要查传输字段时看 `Dtos`。

群聊规则集中在 `group`，但群消息仍使用 `chat` 中的消息服务和表。不是单聊一套消息系统、群聊另一套消息系统。

### 6. 实时消息为什么还会经过其他包

发送和异步投递分成两个阶段：

```text
实时发送入口
    transport：Netty 收帧、连接队列
        ↓
    chat：STOMP 鉴权与 ChatSocketController
        ↓
    ChatService
        └── 同一 MySQL 事务：保存消息 + 保存 Outbox 事件
        ↓
    给发送方返回 SAVED 保存回执

后台投递阶段
    outbox：领取事件、租约、失败重试
        ↓
    mq：发布 RocketMQ 通知，再由消费者处理
        ↓
    OutboxPublisher：选择当前授权在线接收者
        └── routes：Redis 候选 + 本地真实连接补全
        ↓
    chat：每个目标设备出站前再校验权限
        ↓
    transport：通过 Netty 写回客户端
```

客户端断线漏掉消息后，通过 `ChatController → ChatService.sync → ChatMapper` 查询补齐。设备确认通过 `DeviceSyncController → DeviceSyncService → DeviceSyncMapper` 保存。SAVED、MQ 发布成功、设备 ACK 是不同事实，均不能直接代表“用户已读”。

当前 Redis 登记的是可重建连接索引，仍为单 Java 后端节点，没有跨节点转发实现。

### 7. 第一次阅读推荐顺序

1. `ChatApplication`：确认启动入口。
2. `HealthController`：看一个 URL 如何对应 Java 方法。
3. `GroupController → GroupService → GroupMapper`：读懂群主移除成员。
4. `FriendController → FriendService → FriendMapper`：读好友申请与接受。
5. `ChatSocketController → ChatService → ChatMapper`：读一次消息保存。
6. `OutboxWorker → RocketMqTransport → OutboxPublisher`：读异步投递。
7. `DeviceSyncService`、`transport`、`routes`：再学习设备确认、网络和路由。

不需要第一次就读完所有底层组件。先能沿一个小需求找到入口、规则和 SQL，再逐步扩展。

## 附录 D 这份文档如何对应到当前源码与历史证据

本版包含 31 章设计主线、66 项实现需求、125 段自动提取并核对的连续源码。需求部分保留原编号与解释，已在生成时重新核对当前文件；这不是把 66 项需求理解成只有 66 个方法。

完整后端结构覆盖 61 个正式 Java 文件、20 个 Java 测试文件和 15 个正式/测试资源文件。14 张业务与协议表依据 8 个 Flyway 迁移中的 CREATE TABLE 清单核对；后续 ALTER TABLE 的最终变化仍要一起阅读。

源码对应关系、每段起止行与 SHA-256 保存在 [本版源码核对清单](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/docs/learning/system-design-explained-2026-11-18.sources.json)。摘要统一把 CRLF 转成 LF，用来识别文档对应版本，不是新的业务运行结果。

历史可靠性与性能结论请查看 [第七轮记录](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/docs/round7-capacity-2026-11-16.md)；单独的启动部署背景见 [完整 Docker 部署记录](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/docs/round5-docker-2026-11-16.md)。原始阶段说明继续保留，最终行为以当前源码和对应后续记录为准。

复习时可以沿着“一个动作 → 一个入口 → 一个 Service 判断 → 一条 SQL → 一个成功/失败结果 → 一个验证入口”阅读。如果仍不能说明某一步，直接用本文的方法名在 IDEA 搜索，查看完整方法前后的调用，不把节选当作整个文件。
