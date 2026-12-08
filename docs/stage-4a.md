# 聊天系统第 4A 阶段验收记录

日期：2026-11-05，Asia/Shanghai。先读取根 AGENTS.md、outputs 的软件分析设计书、第 0～3 阶段记录与当前代码，复用登录、消息事务、会话授权、WebSocket、发送重试及历史分页。

## 范围、验收标准与产品规则

本轮交付搜索用户 → 发送申请 → 收件人接受/拒绝 → 双方好友列表更新 → 打开唯一单聊。验证不能添加自己、重复申请/接受不重复、不能处理别人的申请、非好友不能发起单聊、非成员不能读消息。保留 alice/bob 原记录，增加本地演示 carol/dave，不做注册、删除好友、群聊、Redis、RocketMQ。

用户已决定：拒绝后允许重新申请。新申请使用新 clientRequestId 和新数据库 ID；旧申请原编号重试返回旧状态，不能改变新申请。双方同时申请保留一份待处理记录，由收件人明确接受，不自动建立好友。

好友/申请在好友页打开时每 5 秒更新并提供手动刷新；聊天消息沿用 WebSocket 实时接收。搜索按账号前缀，最多 20 人；申请只显示本人有关的最近 100 条。这些是本轮学习版范围。

## 数据关系与兼容

新增 Flyway V3，V1/V2 未改：

| 数据 | 关系与约束 |
| --- | --- |
| friend_requests | 一次申请属于一个申请人和一个收件人；状态 PENDING/ACCEPTED/REJECTED；申请人+客户端编号唯一 |
| pending_pair_key | PENDING 时按小/大用户 ID 配对，唯一；已处理时 NULL，允许拒绝后保留旧记录并新建申请 |
| friendships | 一条有方向的好友关系；user_id+friend_id 为主键；接受时在一个事务中写两条反向关系 |
| conversations / conversation_members | 复用 V2 的唯一 direct_pair_key；成为好友不立即创建会话，点击“发消息”时获取或创建 |

V3 为已有 alice/bob 单聊补双向好友关系，不重建会话或消息。local 初始化器对缺失演示账号和兼容关系做补充，重启不重置密码和消息；carol/dave 初次创建无好友。

Stage4A 浏览器测试在迁移/初始化前后及 Java 重启后核对 alice/bob 会话 ID、序号和全部消息行摘要，均保持。最终重测时 V3 已应用，检验的是重复启动兼容性；首次测试覆盖了 V3 首次应用。后续 Stage2/3 回归正常追加“验收…”消息，不删除原消息。

## 已实现

- `friend/FriendController.java`：搜索、好友列表、本人申请、发送、接受/拒绝、好友单聊 HTTP 接口，身份来自登录 Cookie。
- `friend/FriendService.java`：申请 UUID 幂等、同编号换目标冲突；收件人权限；终态不允许改决定；接受事务写双向好友；非好友拒绝建会话。
- `friend/FriendMapper.java`：绑定参数搜索、按固定用户顺序加锁、申请锁定读、双向关系写入与唯一约束；并发操作不会产生重复待处理申请或单聊。
- `V3__friends_and_requests.sql`：新增表、外键、状态/不能自加检查和唯一索引；兼容原演示。
- `FriendsPanel.vue`、`api/friends.ts`：中文搜索、好友、申请处理、空/错/忙状态、轮询、未知申请保留原编号重试，当前标签页刷新可恢复。
- `ChatView.vue`：多会话选择，按会话隔离历史、草稿和待发送消息；忽略切换后的旧历史响应以及创建前发出的旧列表响应。
- `DemoAccountInitializer.java`：增加 carol/dave，本地 BCrypt 安全哈希，缺失才初始化。
- 数据库只读查看脚本、真实集成/浏览器测试、README、friend-flow.md。

## 已实际测试

| 项目 | 实际结果 | 证据 |
| --- | --- | --- |
| Java 测试 | 26 项，0 失败/错误/跳过；新增好友 11 项，原认证/聊天/健康 15 项；连接真实独立 MySQL | backend/target/surefire-reports、.tools/stage4a-build.log |
| 编译构建 | Maven verify、vue-tsc、Vite build 成功；最终前端保护修改后重新构建成功 | .tools/stage4a-build.log、.tools/stage4a-frontend-final.log |
| 事务回滚 | 故意使第二条好友 INSERT 失败；第一条关系和申请状态未提交；恢复后接受成功 | FriendIntegrationTest |
| 并发重复 | 8 份同编号申请一条；双方交叉申请一份待处理；并发接受无重复；8 次双向打开只一个会话/两个成员 | FriendIntegrationTest |
| 竞争状态 | 接受/拒绝并发只保留一个终态和一致的关系；旧终态不能更改 | FriendIntegrationTest |
| 申请故障 | Java 实际保存后丢弃 HTTP 响应；页面未知、刷新保留编号，重试数据库仍一条 | evidence/stage4a-result.json |
| 完整好友流程 | 三个隔离浏览器身份，搜索、申请、拒绝、新编号再申请、接受、双方列表更新、打开同一会话 | 同上、stage4a-friends.png |
| 越权/输入 | 未登录 401；申请人和第三人处理 404；非好友打开 403；非成员历史 404；自加、非法 UUID、换目标、SQL/下划线搜索校验、来源检查 | FriendIntegrationTest、stage4a-result.json |
| 实时与持久化 | 新好友实际双向收发、刷新有消息；Java 重启后好友、申请、唯一会话仍在 | stage4a-result.json |
| 多会话隔离 | 两个会话各自草稿/历史独立；延迟旧列表/旧历史不会覆盖新会话；非当前会话消息不串屏 | stage4a-result.json |
| 旧记录兼容 | 原 alice/bob 会话 ID/序号/全部消息摘要不变；双向好友存在；四个演示账号可用 | stage4a-result.json |
| Stage3 回归 | 丢请求/确认、实际断线、原编号重试、改内容拒绝均通过；11 页历史 ID 与数据库逐项一致，锚点最大偏移 0.34375px | .tools/stage4a-stage3-regression.log、evidence/stage3-result.json |
| Stage2 回归 | 双向实时、刷新/Java 重启、身份/成员/订阅授权、票据、去重及退出后的旧连接拒绝均通过 | .tools/stage4a-stage2-regression.log、evidence/stage2-result.json |
| 页面 | Edge 156.0.4314.58，390px 无横向溢出，页面脚本异常 0；桌面与窄屏截图已查看 | stage4a-result.json、stage4a-mobile.png |
| 启停 | 启动 → 健康 UP → 停止 → 8080/5173 释放 → 重启 → 健康 UP；交付时保留运行 | .tools/stage4a-lifecycle.log、evidence/lifecycle-result.json，17:56:08，LeftRunning=true |
| 交付检查 | 代理健康为 UP；实际库仅四个演示账号、原 alice/bob 会话及双向好友、V1/V2/V3 全成功；carol/dave 尚无好友，临时测试账号已清理 | inspect-database.ps1 实际只读输出，17:56 |

Stage4A 最终浏览器验收为北京时间 2026-11-05 17:51:41；Stage3 回归为 17:50:33，Stage2 为 17:54:12，停启验收为 17:56:08。浏览器 JSON checkedAt 使用 UTC，需加 8 小时换算北京时间；生命周期文件带 +08:00。服务状态会随手动停止或重启电脑改变。

本轮浏览器用临时三个账号测试，结束仅清理这些账号及其数据，不把演示用户变成好友；用户可亲手使用 carol/dave 体验。Java 测试在独立 chat_stage1_test；Stage2/3 回归的演示消息保留在 chat_dev。

## 启动、停止、测试账号和亲手验收

在 PowerShell：

```powershell
# 在项目根目录运行
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\start.ps1
```

打开 <http://127.0.0.1:5173>。如本项目已运行，可直接打开；要重启先 stop.ps1。后端健康为 <http://127.0.0.1:8080/api/health>。

| 账号 | 昵称 | 密码 | 初始关系 |
| --- | --- | --- | --- |
| alice | 小艾 | ChatDemo!2026 | 与 bob 为已有好友，原会话/消息保留 |
| bob | 小博 | ChatDemo!2026 | 与 alice 为已有好友 |
| carol | 小可 | ChatDemo!2026 | 新增时无好友 |
| dave | 小戴 | ChatDemo!2026 | 新增时无好友 |

1. 普通窗口登录 carol，InPrivate 窗口登录 dave，避免共享 Cookie。
2. carol 点“好友”搜索 dave、申请；dave 打开“好友”，在收到的申请中先拒绝。等待最多约 5 秒或手动刷新看双方状态。
3. carol 重新搜索并申请；dave 接受，双方好友列表出现对方。这里应看到旧拒绝记录和新接受记录同时保留。
4. 双方从好友列表点击“发消息”，双向发送，观察实时收到和已保存；刷新检查历史；反复打开应仍是原会话。
5. 登录 alice，确认与 bob 的旧聊天仍在。可让 carol 再申请 alice，体验多个会话切换、独立草稿与历史。
6. 停止前后端，重新启动，确认好友和消息仍在。已建立的关系不会在重启时重置；要再测拒绝流程选另一对尚未成为好友的演示账号。

```powershell
# 停止 Java 与前端，数据库保留运行
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\stop.ps1
# 如需停止本项目 MySQL，再执行
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\stop-database.ps1
# 重新启动，未改 Java 时可跳过构建
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\start.ps1 -SkipBuild
```

上述命令不删除数据卷。不要删除 `.tools/database.env` 或 MySQL 卷。前台双终端方式和日志位置见 README。

仍需你自己验证：用自己的两个窗口完成上述操作，亲手停止/重新启动，并对照 friend-flow.md 跟踪一次代码。这些不因自动测试通过而被标记为你已完成。

## 复现自动验证

仅在本项目无人操作时运行，测试会启停它自己的 Java/Vite；8080/5173 必须空闲：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\stop.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\check.ps1
Set-Location .\frontend
npm.cmd run test:stage4a
npm.cmd run test:stage2
npm.cmd run test:stage3
Set-Location ..
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\start.ps1 -SkipBuild
```

## 环境、工具与资料

本轮未升级、降级、重装或修改 Docker、WSL、Git 版本。最终只读检查仍为 Docker Client/Engine 29.4.2、Git 2.54.0.windows.1、WSL 3.0.3.0（内核 6.18.54.1-1），Node 24.16.0。沿用 JDK 21.0.13+9、Maven 3.9.16、Boot 3.5.16、MyBatis 3.0.5、MySQL 8.4.13、Vue 3.5.44、TS 5.9.3、Vite 7.3.5；没有新增项目依赖。

事务实现参考 Spring Framework 6.2.19 的 `@Transactional` 代理调用与运行时异常回滚，以及 MySQL `FOR UPDATE` 锁定读取。实际 MySQL 8.4.13 的迁移、锁定查询、回滚和并发行为由本机真实数据库测试验证。

来源：Spring 官方事务资料 <https://docs.spring.io/spring-framework/reference/6.2/data-access/transaction/declarative/annotations.html>；MySQL 8.4 官方手册入口 <https://dev.mysql.com/doc/refman/8.4/en/innodb-locking-reads.html>（精确页面抓取未获得有效正文，作为查阅入口，不作为已读取依据）。

使用 Playwright（微软项目，<https://playwright.dev/>）和 Edge 完成多身份真实页面/网络故障测试，验证命令为 `npm.cmd run test:stage4a`。

## 当前边界与后续计划

好友申请未加限流/通知推送/完整分页，不包含删除好友、拉黑、注册或群聊；不存在需要你现在补选的产品规则。已存在会话读取与消息发送仍按成员权限检查；本轮没有解除好友后的历史/发送规则。

单 Java 进程内实时 broker、普通重连仅最近 50 条、sessionStorage 单标签页暂存等 Stage3 边界继续存在。未实现完整断线补齐、多端设备同步、Outbox、Redis 或 RocketMQ；已保存不等于送达或已读。没有公网部署或负载验收。

后续可进入群聊业务或完整断线补齐，需另定可验收范围，本轮没有提前实现。
