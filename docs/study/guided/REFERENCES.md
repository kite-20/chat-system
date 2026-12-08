# 按需查询的技术依据

2026-12-07。项目行为以本地当前源码为准，网页用于核对框架/API语义。浏览官方网页时注意版本：本项目Java21、Spring Boot3.5.16、RocketMQ Remoting客户端5.3.2；默认站点可能展示较新版本。以下没有行业统一P99或面试通过标准。

| 轮次 | 官方入口 | 只带一个问题读 |
| --- | --- | --- |
| 01、13 | [Spring：Testing the Web Layer](https://spring.io/guides/gs/testing-web/) | 真实HTTP与模拟Web层范围有什么不同？ |
| 03、06、07 | [Spring：Using @Transactional](https://docs.spring.io/spring-framework/reference/data-access/transaction/declarative/annotations.html) | 默认代理怎样处理外部调用和同对象内部调用？ |
| 03 | [Spring：Transaction-bound Events](https://docs.spring.io/spring-framework/reference/data-access/transaction/event.html) | 事务事件为何等提交后处理？ |
| 05、09 | [Spring：STOMP](https://docs.spring.io/spring-framework/reference/web/websocket/stomp.html)、[User Destinations](https://docs.spring.io/spring-framework/reference/web/websocket/stomp/user-destination.html) | 传输、协议、用户与session目的地址怎样分工？ |
| 05、11 | [Netty4用户指南](https://netty.io/wiki/user-guide-for-4.x.html) | pipeline中的网络事件为什么不应阻塞？ |
| 05、11 | [Java21：Virtual Threads](https://docs.oracle.com/en/java/javase/21/core/virtual-threads.html) | 虚拟线程为何不消除数据库与CPU容量限制？ |
| 07 | [Java21：SynchronousQueue](https://docs.oracle.com/en/java/javase/21/docs/api/java.base/java/util/concurrent/SynchronousQueue.html) | 没有内部缓冲容量，对提交与拒绝意味着什么？ |
| 03、07 | [Java21：ConcurrentHashMap](https://docs.oracle.com/en/java/javase/21/docs/api/java.base/java/util/concurrent/ConcurrentHashMap.html) | compute的原子范围为何不等于整个Service线程安全？ |
| 11 | [Java21：ThreadPoolExecutor](https://docs.oracle.com/en/java/javase/21/docs/api/java.base/java/util/concurrent/ThreadPoolExecutor.html) | 核心线程、队列、max与拒绝的关系是什么？ |
| 02、06、07 | [MySQL8.4：Locking Reads](https://dev.mysql.com/doc/refman/8.4/en/innodb-locking-reads.html) | FOR UPDATE、SKIP LOCKED分别做什么？ |
| 08 | [RocketMQ：Consumer Load Balancing](https://rocketmq.apache.org/docs/featureBehavior/08consumerloadbalance/) | 同消费组分摊与广播有何区别？注意SDK版本差异 |
| 09 | [Redis：Pub/Sub](https://redis.io/docs/latest/develop/pubsub/) | 即时提示为什么需要持久化补齐作为恢复路径？ |
| 11 | [Redis：Lua scripting](https://redis.io/docs/latest/develop/programmability/eval-intro/)、[TIME](https://redis.io/docs/latest/commands/time/) | 原子执行边界与统一时钟来源是什么？ |
| 10 | [MDN：transaction complete](https://developer.mozilla.org/en-US/docs/Web/API/IDBTransaction/complete_event)、[IndexedDB规范](https://w3c.github.io/IndexedDB/) | 请求成功与事务提交为什么不同？durability请求有什么边界？ |
| 10、15 | [Vue：Reactivity Fundamentals](https://vuejs.org/guide/essentials/reactivity-fundamentals.html)、[Lifecycle Hooks](https://vuejs.org/guide/essentials/lifecycle.html) | ref/computed和页面清理对应项目哪些对象？ |
| 00、12 | [Docker Compose Services](https://docs.docker.com/reference/compose-file/services/)、[Volumes](https://docs.docker.com/engine/storage/volumes/) | 主机映射、environment、depends_on、卷怎样区分？ |

本次重新读取确认了事务代理、自调用、SynchronousQueue无内部容量以及IndexedDB complete提交边界；其他链接是按主题保留的补课入口，不将链接存在视为已经逐条验证所有版本实现。对项目代码的结论另由源码摘录与本地文件校验支撑。

看不懂官方文档时先回讲义的具体例子。例如事务先复现第06轮T1/T2，队列先画第07轮忙时拒绝，缓存先算第10轮100→105。先建立可执行的例子，再读抽象条款。
