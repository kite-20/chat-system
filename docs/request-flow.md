# 第 0 阶段：一个请求如何走完整条链路

你已经熟悉 Java 方法调用。前后端交互可以先理解为：浏览器通过网络调用一个 Java 方法，参数和结果用 HTTP/JSON 传输。本轮没有传入业务参数，只取服务健康信息。

```text
浏览器打开 http://127.0.0.1:5173
  → main.ts 把 App.vue 挂到 index.html 的 #app
  → App.vue 的 onMounted 调用 checkConnection()
  → api/health.ts 的 getHealth() 发 GET /api/health
  → Vite 将 /api 请求转给 http://127.0.0.1:8080
  → Spring Boot 找到 HealthController.health()
  → Java 方法返回 HealthResponse record
  → Spring 自动将 record 序列化为 JSON
  → 浏览器 response.json() 读取并验证 JSON
  → App.vue 将响应写入 ref，设置 success
  → Vue 更新中文界面：后端连接成功
```

## 1. 后端的程序入口

`backend/src/main/java/com/example/chat/ChatApplication.java`

和普通 Java 程序一样，从 `main` 方法进入。`SpringApplication.run` 启动 Spring 容器和内嵌 Web 服务器，扫描当前包及子包的组件，所以不需要你再单独安装 Tomcat。`application.properties` 把地址和端口固定为 `127.0.0.1:8080`。

## 2. URL 对应哪个 Java 方法

`backend/src/main/java/com/example/chat/health/HealthController.java`

```java
@GetMapping("/api/health")
public HealthResponse health() {
    return new HealthResponse("UP", "chat-backend", "后端连接成功", Instant.now());
}
```

`@RestController` 表示这个类接收 HTTP 请求并将返回值写入响应。`@GetMapping` 表示收到这个路径的 GET 请求时执行该方法。Java `record` 是保存固定字段的简洁数据类，可以类比只有构造器和读取方法的 DTO。

Spring Web 默认的 JSON 支持负责把对象变成：

```json
{
  "status": "UP",
  "service": "chat-backend",
  "message": "后端连接成功",
  "timestamp": "每次请求时产生的 UTC 时间"
}
```

`timestamp` 实际是 ISO 时间字符串，示例文字只是字段说明。

## 3. 前端如何请求

`frontend/src/api/health.ts`

`fetch('/api/health')` 是浏览器提供的 HTTP 请求函数。相对路径会请求当前首页的来源，也就是 `127.0.0.1:5173`。`frontend/vite.config.ts` 中的 `server.proxy` 匹配 `/api`，将它转发到 Java 的 `8080`，路径不变。

两个端口分别是两个程序的入口。Vite 负责前端开发服务和转发；Java 负责业务接口。浏览器只向自己的页面来源发送请求，本轮无需另写 CORS 跨域放行。

`Promise<HealthResponse>` 可以类比“将来会返回健康响应”的结果；`await` 等到响应后再往下执行，不会让浏览器整个界面卡住。5 秒超时防止一直显示“正在连接”。收到非 2xx 状态或错误 JSON 时抛出异常，交给页面处理。

TypeScript 的 `interface` 提供编译期类型约束，像 Java 的 DTO 字段约定，但它不会自动验证服务器发来的任意 JSON，所以这里还有运行时字段检查。

## 4. 为什么数据变化能更新页面

`frontend/src/App.vue` 是本轮最关键的页面文件。

`onMounted(checkConnection)` 在页面组件挂载后开始请求。按钮也调用同一个 `checkConnection`。函数依次执行：

1. `state.value = 'checking'`，清空旧响应，显示等待状态。
2. `await getHealth()` 获取真实后端响应。
3. 成功时存入 `health.value`，设置 `state.value = 'success'`。
4. 失败时进入 `catch`，设置 `error`，显示中文恢复提示。
5. `finally` 记录本次检查时间。

`ref` 可以理解为带“变更通知”的变量盒子。在 TypeScript 代码中通过 `.value` 取值或改值；在 Vue 模板中顶层 ref 自动解包。Vue 看到状态变化后会重新更新对应文字，不需要我们手动查找 DOM 并改字。

请求状态完全来自当前健康检查。页面不会后台轮询，所以停止后端后要点击“重新检查”才能看到新状态。

## 5. 本轮没有数据存储

健康接口每次创建一个响应对象，前端结果只保存在当前页面的内存里。刷新后重新请求，没有数据库读写。下一阶段引入登录和数据库时，再加入业务 Service、数据库 Mapper 和持久化模型，继续沿这条链路向后扩展。
