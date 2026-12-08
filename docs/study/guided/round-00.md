# 第00轮：先运行，再认清浏览器连到了谁

前置：能找到工程目录、会在PowerShell执行命令。建议1—2小时。本轮只建立可观察的整体认识，不要求懂消息中间件原理。

## 本轮目标

完成一段真实演示：登录、好友申请、单聊、建群、断线后恢复；画出浏览器、Nginx、两个网关与共享依赖；能区分保存成功、实时收到和设备确认。

## 先补这几个概念

**源码**是你编辑的Java/TypeScript文件。**构建产物**是Java的jar和前端的dist。**镜像**包含运行这些产物所需的环境。**容器/进程**是已经启动的实例。因此，改完Java并保存文件，不会自动改变正在运行的Docker容器；之后要重新构建并更新运行实例。

**前端**负责页面和浏览器本地状态；**网关**在本项目中仍包含HTTP业务和SQL访问，并非只有转发的独立微服务。gateway-a、gateway-b是同一份后端镜像启动的两个进程，共享MySQL、Redis和RocketMQ。本项目不是每个模块分别部署的微服务集群。

**端口**要连同主机一起看：浏览器访问电脑的5190，转进Nginx容器8080；Nginx再访问网关容器8080/8081。不同容器都监听8080并不冲突，因为网络空间不同。

## 源码带读

### 停靠点1：后端用什么构建

<!-- source-begin {"file":"backend/pom.xml","start":"  <parent>","lines":19} -->
[打开 pom.xml 第 5 行](D:/CodexWork/chat-system/backend/pom.xml:5)。以下为当前源码原文节选；看不全的方法请在源文件继续读，摘录不作为独立可编译代码。

```xml
  <parent>
    <groupId>org.springframework.boot</groupId>
    <artifactId>spring-boot-starter-parent</artifactId>
    <version>3.5.16</version>
    <relativePath/>
  </parent>
  <groupId>com.example</groupId>
  <artifactId>chat-backend</artifactId>
  <version>0.0.1-SNAPSHOT</version>
  <name>chat-backend</name>
  <description>Multi-gateway chat with transactional outbox, sequence sync and shared rate limiting</description>
  <properties>
    <java.version>21</java.version>
    <flyway.version>11.20.3</flyway.version>
    <project.build.sourceEncoding>UTF-8</project.build.sourceEncoding>
    <chat.build.directory>${project.basedir}/target</chat.build.directory>
  </properties>
  <dependencies>
    <!-- Use the same Boot-managed Netty version as RocketMQ; declare the gateway's own API dependency. -->
```
<!-- source-end -->

从上到下读：parent规定Spring Boot依赖管理基础；groupId/artifactId标识工程；version是项目版本；java.version=21规定编译目标。这里声明版本，不等于你的电脑一定装好了JDK。框架版本也不等于Java版本。

接着在同文件搜索`rocketmq-client`、`mybatis-spring-boot-starter`、`mysql-connector-j`：分别是MQ客户端、SQL映射框架、数据库驱动。现在只记住它们负责什么，不追依赖实现。

### 停靠点2：一个启动命令背后做什么

<!-- source-begin {"file":"scripts/start-local.mjs","start":"const compose = composeArgs(file)","lines":12} -->
[打开 start-local.mjs 第 21 行](D:/CodexWork/chat-system/scripts/start-local.mjs:21)。以下为当前源码原文节选；看不全的方法请在源文件继续读，摘录不作为独立可编译代码。

```javascript
const compose = composeArgs(file)
if (action === 'start') {
  run(...compose, '-f', path.join(root, 'deploy/source-build.yaml'), 'build', 'gateway-a', 'frontend')
  run(...compose, 'up', '-d', '--no-build', '--wait', '--wait-timeout', '300')
  run(...compose, 'exec', '-T', 'broker', 'sh', 'mqadmin', 'updateTopic',
    '-c', 'ChujianComplete', '-t', 'ChujianCompleteMessagesV1', '-r', '4', '-w', '4', '-n', 'namesrv:9876')
  const values = readSettings(file)
  console.log(`Chat: http://127.0.0.1:${values.CHAT_FRONTEND_PORT || 5190}/`)
  console.log('Source builds ran inside Linux containers. Stop preserves all data volumes.')
} else {
  run(...compose, action === 'stop' ? 'stop' : 'ps')
}
```
<!-- source-end -->

`composeArgs`读取本机配置并组装本项目的Compose参数。start分支先build网关和前端，再up；网关B复用同一镜像。`--wait`等待配置中的健康检查，不代表所有聊天功能都验收通过。随后更新MQ Topic，最后打印页面地址。status只看状态，stop停止服务并保留卷。

注意`readSettings`里的本机配置和数据卷配套使用；不要把删除卷当作正常停止。这轮不需要打开带密码的环境文件。

### 停靠点3：页面与API走不同位置

<!-- source-begin {"file":"deploy/cluster/nginx.conf","start":"        location /api/ {","lines":26} -->
[打开 nginx.conf 第 35 行](D:/CodexWork/chat-system/deploy/cluster/nginx.conf:35)。以下为当前源码原文节选；看不全的方法请在源文件继续读，摘录不作为独立可编译代码。

```nginx
        location /api/ {
            proxy_pass http://chat_http;
            proxy_http_version 1.1;
            proxy_set_header Host $http_host;
            proxy_set_header Connection "";
            proxy_connect_timeout 2s;
            proxy_read_timeout 15s;
            proxy_send_timeout 15s;
            proxy_buffering off;
            proxy_next_upstream error timeout http_502 http_503 http_504;
        }
        location = /ws {
            proxy_pass http://chat_ws;
            proxy_http_version 1.1;
            proxy_set_header Host $http_host;
            proxy_set_header Upgrade $http_upgrade;
            proxy_set_header Connection $connection_upgrade;
            proxy_connect_timeout 2s;
            proxy_read_timeout 45s;
            proxy_send_timeout 15s;
            proxy_buffering off;
        }
        location /assets/ {
            try_files $uri =404;
            add_header Cache-Control "public, max-age=31536000, immutable";
        }
```
<!-- source-end -->

`/api/`代理普通HTTP，请求例如`GET /api/health`；`/ws`代理WebSocket，Upgrade和Connection头用于协议升级。向上看`chat_http`和`chat_ws`：两组都包含A/B；WebSocket采用least_conn选较少连接的节点。一个连接建好后持续落在原节点，不是每个聊天帧重新负载均衡。

向下看`location /`：找前端文件，找不到时回index.html，方便前端路由。浏览器中“查看页面源代码”看到的不是Java源文件。

### 停靠点4：哪些命令是当前完整环境入口

<!-- source-begin {"file":"frontend/package.json","start":"    \"test:cluster\":","lines":5} -->
[打开 package.json 第 13 行](D:/CodexWork/chat-system/frontend/package.json:13)。以下为当前源码原文节选；看不全的方法请在源文件继续读，摘录不作为独立可编译代码。

```json
    "test:cluster": "node tests/cluster.mjs",
    "test:cluster-load": "node tests/cluster-load.mjs",
    "test:cluster-faults": "node tests/cluster-faults.mjs",
    "test:cluster-ui": "node tests/cluster-ui.mjs",
    "test:cluster-operations": "node tests/cluster-operations.mjs",
```
<!-- source-end -->

这些npm脚本分别验证双网关功能、负载、故障、浏览器UI和运维权限。此处先认识名字；不要现在全部运行。`test:stage*`是历史阶段脚本，不直接代表当前完整版本验收。

## 手算一遍

假设Alice在A，Bob在B，发送“你好”。先写六个阶段：

```text
浏览器发SEND
→ A校验身份与权限，MySQL提交消息和Outbox
→ Alice的发起连接收到SAVED
→ Worker发布MQ，某个网关消费
→ 本地投递 + Redis通知另一个网关
→ Bob收到正文，前端保存本地快照后可做设备ACK
```

SAVED回执与正文哪一个先到并无全链路顺序保证，图中第三步代表逻辑边界。若Bob此刻离线，MySQL中已提交的消息仍可在他重连后通过HTTP按seq补齐。现在先接受流程，06—10轮会逐段拆开。

## 动手练习

1. 阅读[命令手册第1—2节](D:/CodexWork/chat-system/docs/study/commands.md)，在PowerShell切到`D:\CodexWork\chat-system`。打开Docker Desktop，准备好后执行`node scripts/start-local.mjs`。
2. 打开命令打印的地址，默认`http://127.0.0.1:5190/`。普通窗口登录alice；另一个浏览器或隐私窗口登录bob，默认演示密码`ChatDemo!2026`。两个普通标签共享Cookie，不能当两个独立账号环境。
3. 在好友页确认双方关系；没有则搜索、申请并由对方接受。打开单聊，双方各发一条带“第00轮”标记的消息。记录页面显示及开发者工具中`/api/conversations`的状态码。
4. Alice邀请已有好友建一个学习群。Bob退出群后刷新，确认无法继续查看群消息；不要使用仅有这一群的状态推断数据库被删除。
5. 在Bob页面开发者工具临时设为Offline，Alice再发送；恢复Online并等待重连，若没有自动恢复就刷新。记录断线前后消息是否补齐。这个操作验证端到端功能，不验证中间件容灾。
6. 运行`node scripts/start-local.mjs status`，记下服务名。结束执行`node scripts/start-local.mjs stop`；下次启动确认之前消息还在。新源码已构建且没有修改时可用手册中的SkipBuild入口。

预期：启动成功、双端能收发、退出群权限撤销、断线后能补齐、停止后数据保留。如果5190打不开，先看启动是否退出成功和status；如果health通但消息不通，记录`/ws`及READY情况，第05轮再定位。不要为了得到成功记录删除数据库。

本轮方法是**手工功能与恢复验证**，没有要求跑Maven或压测。浏览器截图只是结果证据，不能代替说明操作过程。

## 闭卷检查

先合上源码自己回答，再核对下面同编号答案。

1. 为什么两个普通标签分别登录Alice/Bob，身份可能互相影响？
2. 改Java并保存后，Docker页面仍是旧行为，第一步该检查什么？
3. `/api/health`返回UP能否证明完整聊天功能正常？
4. Bob离线时Alice能否得到SAVED？Bob之后靠什么找回消息？
5. Bob退出群后读不到消息，是否意味着历史行已经删除？

## 参考答案

1. 两个普通标签登录不同账号后互相影响，是因为同源Cookie共享；用独立浏览器上下文隔离。
2. 编辑文件后页面行为不变，先确认是否重建镜像并更新容器，不能先断言代码没生效。
3. HTTP健康接口UP只说明这个接口能返回，不足以证明MQ、跨节点、设备缓存和ACK全部正常。
4. Bob离线不妨碍Alice的SQL提交；实时通知可能错过，恢复依赖补齐，不能说离线仍收到了WebSocket帧。
5. 群退出是权限状态变化；数据库保留历史行，与退出后不可访问并不矛盾。

## 验收标准

- [ ] 有自己的启停与双账号演示记录；能再次启动并找到历史消息。
- [ ] 能画出5190→Nginx→8080/8081，并指出共享数据库与两份本地连接。
- [ ] 能解释源码、jar/dist、镜像、容器四者区别。
- [ ] 能区分“已保存”“实时正文到达”“设备持久化确认”；没有把ACK说成已读。
- [ ] 给每项功能写实际结果，未完成的操作标“待实操”。

## 面试表达

掌握后用自己的话说：“这是同机Docker双网关聊天系统。HTTP与长连接经Nginx接入，消息先在MySQL保存并写Outbox，之后异步投递；断线通过序号补齐。”不要在第00轮就声称已经掌握所有实现。

下一轮：[第01轮：第一条HTTP请求](D:/CodexWork/chat-system/docs/study/guided/round-01.md)。
