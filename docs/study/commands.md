# 命令与环境手册

2026-12-06。命令按当前源码检查；下面是学习者后续执行步骤，本次没有执行启动、故障或负载实验。

## 1. 固定工作目录

所有命令均在PowerShell运行。每开一个新终端，先执行：

```powershell
Set-Location 'D:\CodexWork\chat-system'
```

IDEA打开 `D:\CodexWork\chat-system\backend\pom.xml`，选择JDK21；整个目录也可以用编辑器打开。前端源码在 `D:\CodexWork\chat-system\frontend\src`，编译后的 `target`、`dist` 和依赖 `node_modules` 无需逐文件学习。

## 2. 启动与停止本项目

先打开Docker Desktop，等待可用。首次或希望从当前源码重新构建：

```powershell
node scripts/start-local.mjs
```

该命令在容器内编译Java与前端，可能需要下载依赖。完成后访问 `http://127.0.0.1:5190/`。如果配置过自定义端口，以脚本实际打印为准。演示账号alice、bob、carol、dave，默认演示密码 `ChatDemo!2026`。

已有当前镜像，复习时可跳过构建：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\start-cluster.ps1 -SkipBuild
```

查看状态和停止：

```powershell
node scripts/start-local.mjs status
node scripts/start-local.mjs stop
```

停止保留数据。`.tools/cluster.env` 与原数据卷配套保留。不要用删除数据卷来解决学习问题。启动命令不是验收通过证明；按第00轮操作实际收发。

## 3. 每轮定向Java测试

为避免每次都跑完整回归，学习包增加了[定向入口](D:/CodexWork/chat-system/docs/study/tools/run-focused-tests.ps1)。它复用原有环境脚本，在3307开发MySQL中新建一个 `chat_verify_` 前缀的随机测试库，启动原有测试Redis6380；不会指向双网关业务库3308。

先预览，不启动服务：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\docs\study\tools\run-focused-tests.ps1 -Tests "HealthControllerTest" -Preview
```

实际执行一个类：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\docs\study\tools\run-focused-tests.ps1 -Tests "HealthControllerTest"
```

多个类用英文逗号，整个参数加引号；单个方法用 `#`：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\docs\study\tools\run-focused-tests.ps1 -Tests "AuthIntegrationTest,DeviceIntegrationTest"
powershell -NoProfile -ExecutionPolicy Bypass -File .\docs\study\tools\run-focused-tests.ps1 -Tests "OutboxIntegrationTest#eventInsertFailureRollsBackAlreadyInsertedMessageAndSequence"
```

预览只验证选择的类/方法和路径，并不证明数据库与测试运行正常。实际入口需要本机JDK21、Maven和Node，缺少时按项目README配置 `JAVA_HOME` / `CHAT_MAVEN_EXE`；不要仅为了阅读代码重装环境。

每次运行结果写入 `D:\CodexWork\chat-system\docs\study\work\evidence\java-时间戳-随机尾缀\run.json`，对应Surefire XML/TXT也复制进去。成功需满足进程退出码0且有非零测试、无失败/错误/跳过。测试失败保留数据库、报告和退出码，按实际失败处理。

每次使用独立的`backend/target/study/java-时间戳-随机尾缀`构建目录，不会把之前的测试报告误认作本轮报告；路径记录在run.json。它会重新编译所需代码，构建产物与隔离测试库暂时保留，复习时不必重复执行已经理解且没有改动的测试。

没有通配选择，也不支持随意拼接Maven参数。每轮教程中的类名均对应现有测试。不要同时运行两个Java测试入口，或在IDEA另开指向不同数据库的测试。

## 4. 完整Java回归和前端构建

在第13轮、独立修改后执行原入口：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\check.ps1
```

它新建独立测试库，执行后端Maven verify和前端构建。`.tools/last-verification.json` 记录Java验证库和Java结果；前端是否成功还需检查命令退出和构建输出，不能只看该JSON的PASS。

只检查前端：

```powershell
Push-Location .\frontend
try {
    npm.cmd run build
    if ($LASTEXITCODE -ne 0) { throw 'Frontend build failed' }
} finally { Pop-Location }
```

## 5. 双网关功能、UI与运维权限

先启动当前完整环境。每次只运行一个命令，等待退出后再执行下一个：

```powershell
Push-Location .\frontend
try {
    npm.cmd run test:cluster
    if ($LASTEXITCODE -ne 0) { throw 'Cluster functional check failed' }
} finally { Pop-Location }
```

将上面的npm脚本分别替换为 `test:cluster-ui` 或 `test:cluster-operations`。UI入口需要可用Chromium；已有浏览器可设置 `CHAT_BROWSER_EXE`，缺少时在frontend运行 `npx.cmd playwright install chromium`。UI中的限流提示由测试在协议层注入，真实限流由 `UserSendLimiterTest` 等另外验证。

结果分别在 `docs/evidence/complete/cluster-functional.json`、`docs/evidence/complete/cluster-ui.json`、`docs/evidence/interview/operations.json`。以脚本实际输出与文件为准。某些固定文件名会覆盖旧一轮，执行前后用新目录复制留存，不能把历史记录当作自己本轮结果。

## 6. 诊断一条消息

```powershell
node scripts/diagnose.mjs metrics
node scripts/diagnose.mjs trace 123
```

`123` 是 `messages.id`，不是seq、clientMessageId或Outbox事件ID。取得ID的方法：浏览器开发者工具的WebSocket帧，找到发送回执的 `messageId` 或正文的 `id`。

metrics会创建临时运维登录并在最后退出，查询两个节点。trace只查询已存在的消息、事件和审计，不读取正文。metrics需要本机配置中的独立运维令牌，普通网页登录不能替代它。

需要看容器日志：

```powershell
. .\scripts\cluster-env.ps1
docker @clusterArgs ps
docker @clusterArgs logs --tail 100 gateway-a gateway-b broker
```

调试日志启停及自动验证见[诊断说明](D:/CodexWork/chat-system/docs/operations.md)。切换日志的脚本会重新创建两个网关；第12轮先用trace和已有日志，完整日志实验留给第13轮。

## 7. 只读SQL观察

先执行环境脚本；以下查询避开正文和凭据：

```powershell
. .\scripts\cluster-env.ps1
$learningSql = 'SELECT id,conversation_id,seq,client_message_id FROM messages ORDER BY id DESC LIMIT 5;'
docker @clusterArgs exec -T mysql sh -c 'MYSQL_PWD="$MYSQL_PASSWORD" exec mysql -h 127.0.0.1 -u chat_app -D chat_complete --batch -e "$1"' sh $learningSql
```

替换 `$learningSql` 可执行以下只读语句。不要直接更改业务数据以制造“通过”。

```sql
SHOW TABLES;
SHOW INDEX FROM messages;
SHOW INDEX FROM outbox_events;
SELECT id,type,last_seq,status FROM conversations ORDER BY id DESC LIMIT 10;
SELECT conversation_id,user_id,status,membership_version,joined_seq
  FROM conversation_members ORDER BY conversation_id DESC LIMIT 10;
SELECT id,message_id,status,attempts,replay_count FROM outbox_events ORDER BY id DESC LIMIT 10;
```

查看结构而不显示会话数据：`SHOW CREATE TABLE messages;`、`SHOW CREATE TABLE outbox_events;`。不要把password hash、Cookie、token或本机环境文件复制进学习笔记。

## 8. 第13轮真实故障实验

先完成教程中的故障预测表，保存正在编辑的内容，确认本项目没有其他测试/演示运行。此命令会终止/重启本套网关B、Redis和Broker：

```powershell
Push-Location .\frontend
try {
    npm.cmd run test:cluster-faults
    if ($LASTEXITCODE -ne 0) { throw 'Fault recovery check failed; preserve the report' }
} finally { Pop-Location }
```

脚本有恢复步骤，但如果中途被关闭或恢复失败，先执行本项目启动入口，再用功能检查确认恢复。不要全局停止Docker，或停止其他项目的服务。Broker故障重试耗尽后的恢复包含人工FAILED重放，不能记为“全部自动恢复”。

## 9. 第14轮轻量压测

仅在理解报告后执行。关闭本项目其他测试客户端与演示页面，环境只留下这一次负载；脚本会检查认证连接总数。下列参数是学习场景，不是500连接验收：

```powershell
$env:CHAT_LOAD_CONNECTIONS='20'
$env:CHAT_LOAD_SENDERS='2'
$env:CHAT_LOAD_RECEIVERS='1'
$env:CHAT_LOAD_RECEIVER_USERS='1'
$env:CHAT_LOAD_RATE='10'
$env:CHAT_LOAD_SECONDS='30'
$env:CHAT_LOAD_P99_MS='1000'
Push-Location .\frontend
try {
    npm.cmd run test:cluster-load
    if ($LASTEXITCODE -ne 0) { throw 'Load target not met; read and retain result.json' }
} finally {
    Pop-Location
    foreach ($learningName in @('CHAT_LOAD_CONNECTIONS','CHAT_LOAD_SENDERS','CHAT_LOAD_RECEIVERS',
        'CHAT_LOAD_RECEIVER_USERS','CHAT_LOAD_RATE','CHAT_LOAD_SECONDS','CHAT_LOAD_P99_MS')) {
        [Environment]::SetEnvironmentVariable($learningName,$null,'Process')
    }
}
```

本轮目标300条逻辑消息、300次接收设备投递。脚本可能因环境抖动失败；解释失败并保留报告也可以通过“报告分析”学习要求，但不能将失败写成系统性能达标。建立连接、等待就绪和排空都需要额外时间，30秒只指发送窗口。完整500连接长测是选修，参数见当前README。

## 10. 修改后怎样让页面使用新代码

编辑器保存只修改源文件；Docker仍运行已构建镜像。先定向测试，再执行 `scripts/check.ps1`，再运行 `node scripts/start-local.mjs` 从源码重建，最后做手工演示与相关集成验证。`-SkipBuild` 不能部署尚未构建的新修改。

第一次断点练习选本机Maven执行的单元测试，在IDEA配置与定向入口一致的独立测试库和环境后再调试。Docker里的Java进程没有因为IDEA打开源码就自动连接调试器，本学习包不要求先配置远程调试。
