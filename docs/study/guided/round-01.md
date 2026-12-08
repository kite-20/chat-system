# 第01轮：跟着一条HTTP请求读Java项目

前置：第00轮。建议2—3小时。先从最短的健康接口建立方法阅读习惯，再扩展到登录，不需要立即读完整AuthService。

## 本轮目标

能从URL找到Controller、Service和Mapper；能解释构造器注入、record、泛型和参数绑定；读懂一个真正发HTTP的测试，并亲自运行定向验证。

## 先补这几个概念

Controller负责协议入口和出参，Service负责业务规则，Mapper负责SQL。它们是职责划分，不是Java语法强制的三层。IDE中“查找用法/转到定义”比按文件名猜路径可靠。

`@RestController`使方法返回值作为响应体处理；对象通常经JSON转换器序列化。`@Service`让对象作为Spring组件管理。构造器注入表示“这个类工作需要哪些对象”；`private final`限制依赖引用重新赋值，不会让依赖对象或整个类自动线程安全。

`record`适合承载数据，访问字段使用`status()`等方法。它的组件引用不可重新赋值，但若组件是可变List，仍要考虑内部可变性。`ResponseEntity<UserView>`里的尖括号约束响应体类型，HTTP状态和响应头仍由外层容器管理。

## 源码带读

### 停靠点1：Java入口怎样交给Spring

<!-- source-begin {"file":"java/ChatApplication.java","start":"@SpringBootApplication","lines":7} -->
[打开 ChatApplication.java 第 6 行](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/ChatApplication.java:6)。以下为当前源码原文节选；看不全的方法请在源文件继续读，摘录不作为独立可编译代码。

```java
@SpringBootApplication
@org.springframework.scheduling.annotation.EnableScheduling
public class ChatApplication {
    public static void main(String[] args) {
        SpringApplication.run(ChatApplication.class, args);
    }
}
```
<!-- source-end -->

JVM先调用main，`SpringApplication.run`创建并启动应用上下文。`@SpringBootApplication`包含组件扫描等配置；本类在`com.example.chat`，其子包中的Controller/Service可被发现。`@EnableScheduling`开启项目里那些定时任务，但并不是main里逐个new Worker。

### 停靠点2：把HTTP映射成一个方法

<!-- source-begin {"file":"java/health/HealthController.java","start":"@RestController","lines":10} -->
[打开 HealthController.java 第 7 行](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/health/HealthController.java:7)。以下为当前源码原文节选；看不全的方法请在源文件继续读，摘录不作为独立可编译代码。

```java
@RestController
public class HealthController {
    // 将 HTTP 的 GET /api/health 映射到这个 Java 方法。
    @GetMapping("/api/health")
    public HealthResponse health() {
        return new HealthResponse("UP", "chat-backend", "后端连接成功", Instant.now());
    }

    public record HealthResponse(String status, String service, String message, Instant timestamp) {}
}
```
<!-- source-end -->

按四步读：`@GetMapping`匹配方法与路径；health没有输入参数；构造HealthResponse并填入当前时间；对象被转成JSON。返回类型是Java record，不是手写JSON字符串。你刷新两次，timestamp一般会变化。

请求链可以写成：

```text
GET /api/health → Spring MVC匹配方法 → health()
→ HealthResponse → JSON转换 → HTTP 200 + application/json
```

这里没有Mapper、没有SQL查询。不要把这个接口UP解释成所有依赖健康。

### 停靠点3：登录入口比health多了什么

<!-- source-begin {"file":"java/auth/AuthController.java","start":"@RequestMapping(\"/api/auth\")","lines":14} -->
[打开 AuthController.java 第 18 行](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/auth/AuthController.java:18)。以下为当前源码原文节选；看不全的方法请在源文件继续读，摘录不作为独立可编译代码。

```java
@RequestMapping("/api/auth")
public class AuthController {
    public static final String COOKIE_NAME = "CHAT_SESSION";
    private final AuthService auth;
    public AuthController(AuthService auth) { this.auth = auth; }

    @PostMapping("/login")
    public ResponseEntity<UserView> login(@Valid @RequestBody LoginRequest request,
            @CookieValue(name = COOKIE_NAME, required = false) String oldToken) {
        var result = auth.login(request.username(), request.password(), oldToken, request.clientDeviceKey(), request.deviceName());
        return ResponseEntity.ok().header(HttpHeaders.SET_COOKIE, cookie(result.token(), AuthService.SESSION_TTL.toSeconds()))
                .body(result.user());
    }

```
<!-- source-end -->

类级路径与方法级路径拼成`POST /api/auth/login`。`@RequestBody`把JSON转换为LoginRequest；`@Valid`执行字段校验。`@CookieValue(required=false)`允许首次登录没有旧Cookie。auth来自构造器，而不是login里临时new。

`auth.login(...)`返回业务结果，Controller分别把token放Set-Cookie、公开用户信息放响应体。这说明DTO并非数据库整行：不能把含密码摘要的UserAccount直接返回浏览器。第03轮再看token的生成和验证。

### 停靠点4：没有实现类的Mapper怎么查SQL

<!-- source-begin {"file":"java/auth/UserMapper.java","start":"@Mapper","lines":9} -->
[打开 UserMapper.java 第 8 行](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/auth/UserMapper.java:8)。以下为当前源码原文节选；看不全的方法请在源文件继续读，摘录不作为独立可编译代码。

```java
@Mapper
public interface UserMapper {
    // #{} 是参数绑定，账号被当作数据传给数据库，不拼接进 SQL。
    @Select("SELECT id, username, password_hash, nickname FROM users WHERE username = #{username}")
    UserAccount findByUsername(@Param("username") String username);

    @Insert("INSERT INTO users(username, password_hash, nickname) VALUES(#{username}, #{hash}, #{nickname})")
    void insert(@Param("username") String username, @Param("hash") String hash,
                @Param("nickname") String nickname);
```
<!-- source-end -->

这是接口，MyBatis创建代理来执行注解SQL。`#{username}`表示绑定参数；账号作为数据交给数据库，不是拼进SQL语句结构。读SQL先圈`FROM users`、`WHERE username`和返回列，再对应UserAccount。此处没有在Java里遍历所有用户做比较。

### 停靠点5：测试究竟调用了哪一层

<!-- source-begin {"file":"test/health/HealthControllerTest.java","start":"@SpringBootTest(webEnvironment","lines":18} -->
[打开 HealthControllerTest.java 第 12 行](D:/CodexWork/chat-system/backend/src/test/java/com/example/chat/health/HealthControllerTest.java:12)。以下为当前源码原文节选；看不全的方法请在源文件继续读，摘录不作为独立可编译代码。

```java
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
class HealthControllerTest {
    @Autowired
    private TestRestTemplate client;

    @Test
    void servesHealthOverRealHttp() {
        var response = client.getForEntity("/api/health", HealthController.HealthResponse.class);
        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(response.getHeaders().getContentType()).isNotNull();
        assertThat(response.getHeaders().getContentType().isCompatibleWith(MediaType.APPLICATION_JSON)).isTrue();
        assertThat(response.getBody()).isNotNull();
        assertThat(response.getBody().status()).isEqualTo("UP");
        assertThat(response.getBody().service()).isEqualTo("chat-backend");
        assertThat(response.getBody().message()).isEqualTo("后端连接成功");
        assertThat(response.getBody().timestamp()).isNotNull();
    }
}
```
<!-- source-end -->

RANDOM_PORT会启动测试应用的HTTP服务。`TestRestTemplate`发真实请求；`getForEntity`把响应反序列化为HealthResponse。断言依次查状态、Content-Type、body与各字段，避免“返回任何字符串都算成功”。

它不是只new Controller的纯单元测试，也不经过Nginx或真实浏览器。测试启动可能需要项目测试依赖，使用已有定向入口，别直接对业务库配IDE测试。

## 手算一遍

假设健康响应是：

```json
{"status":"UP","service":"chat-backend","message":"后端连接成功","timestamp":"2026-12-07T01:00:00Z"}
```

把每个字段连回record构造参数。如果把health中的status改成DOWN（现在只推演不修改），HTTP仍可能200，因为代码没有改响应状态；但测试的`status()=="UP"`会失败。由此分清HTTP状态码与JSON业务字段。

再写一条登录JSON，圈出username/password进入request的哪两个访问器；说明响应体为什么不会自动包含token和password_hash。

## 动手练习

1. 打开五个停靠点，画两张调用图：health短链；登录Controller→Service→UserMapper。暂时不展开Service内部所有调用。
2. 在浏览器Network找到health响应，写出请求方法、URL、状态码、响应体字段；与停靠点2逐一对应。
3. 先执行下列Preview，确认类名、正式D盘路径、servicesStarted=false，再去掉`-Preview`运行：

```powershell
Set-Location 'D:\CodexWork\chat-system'
powershell -NoProfile -ExecutionPolicy Bypass -File .\docs\study\tools\run-focused-tests.ps1 -Tests "HealthControllerTest" -Preview
```

4. 实际执行会启动测试MySQL3307/Redis6380、创建随机测试库、运行Maven并留报告。详细行为见[命令手册第3节](D:/CodexWork/chat-system/docs/study/commands.md)。成功要有非零tests、0 failures/errors/skipped和退出码0。
5. 读本次run.json与Surefire报告，用自己的话写每个断言证明什么。若失败，先区分编译失败、应用启动失败、断言失败，不将所有错误称为“测试不通过”。

可选断点：用IDE调试这一个测试，在health第一行停下，观察调用栈和返回对象；先按命令手册配置同样的测试数据源。打开IDE并不会自动连上Docker中的Java进程。

<!-- tests-begin {"tests":"HealthControllerTest"} -->
### 本轮定向测试命令

先预览，再实际执行；两个命令按顺序分别运行。Preview不会启动服务或执行测试，实际命令会使用隔离测试库并留下报告。范围与断言按上文解释。

```powershell
Set-Location 'D:\CodexWork\chat-system'
powershell -NoProfile -ExecutionPolicy Bypass -File .\docs\study\tools\run-focused-tests.ps1 -Tests "HealthControllerTest" -Preview
```

预览路径与选择正确后运行：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\docs\study\tools\run-focused-tests.ps1 -Tests "HealthControllerTest"
```

本次结果查看命令最后打印的Evidence目录，读取其中run.json与Surefire报告。没有实际运行成功时，在进度中写“待实操”。
<!-- tests-end -->

## 闭卷检查

先定位后合上源码回答，不照抄概念。

1. health方法是否查SQL？为什么测试应用启动仍可能需要数据库？
2. 注入字段是final，能否证明整个Service线程安全？
3. 为什么UserMapper没有手写实现类仍能执行查询？
4. HTTP200但body.status=DOWN，当前健康测试会在哪里失败？
5. RANDOM_PORT健康测试覆盖哪些层？至少列两项未覆盖。

## 参考答案

1. health不访问数据库；应用启动需要依赖与health方法本身不查SQL是两回事。
2. final保证字段引用赋值约束，不保证Service中所有共享数据没有并发问题。
3. Mapper接口由框架代理实现；不存在手写UserMapperImpl并非代码缺失。
4. 若HTTP200而status为DOWN，健康测试会在业务字段断言失败；这说明测试比只检查状态码更严格。
5. RANDOM_PORT测试验证本应用HTTP链，不证明Nginx负载均衡、WebSocket、MQ与页面渲染正确。

## 验收标准

- [ ] 不看讲义，90秒内从`/api/auth/login`找到对应方法。
- [ ] 画出的调用图包含输入转换、Service调用、SQL绑定、响应序列化。
- [ ] 正确解释注解、构造器、record、final和泛型；不把它们混成“Spring自动完成一切”。
- [ ] 有自己的HealthControllerTest结果和3条断言解释；环境未就绪则如实待实操。
- [ ] 能说出该测试覆盖范围及至少两项未覆盖行为。

## 面试表达

“HTTP层通过Controller处理输入与响应，业务放Service，MyBatis Mapper执行参数化SQL。健康检查使用随机端口的Spring Boot集成测试，断言状态、JSON类型和字段；它不代替完整双网关验收。”

下一轮：[第02轮：数据与SQL](D:/CodexWork/chat-system/docs/study/guided/round-02.md)。
