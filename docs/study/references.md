# 官方资料与按需补课

检索日期2026-12-06。资料用于解释技术机制，项目事实以本地源码、配置和本轮证据为准。不要在学习前通读全部链接，先完成相关轮次的具体问题，再查对应小节。

| 编号 | 官方资料 | 对应轮次 | 带着什么问题读 |
| --- | --- | --- | --- |
| O1 | [Spring：Testing the Web Layer](https://spring.io/guides/gs/testing-web/) | 01、13 | 真实HTTP、MockMvc、范围较小的测试各验证什么？本项目HealthControllerTest用真实随机端口 |
| O2 | [Spring：Using @Transactional](https://docs.spring.io/spring-framework/reference/data-access/transaction/declarative/annotations.html) | 03、06、07 | 默认代理为何不拦截同对象内部调用？事务从哪个外部入口生效？ |
| O3 | [Spring：STOMP](https://docs.spring.io/spring-framework/reference/web/websocket/stomp.html) | 05、09 | SUBSCRIBE、SEND和用户目的地址怎样映射？协议与底层传输怎么分工？ |
| O4 | [MySQL 8.4：Locking Reads](https://dev.mysql.com/doc/refman/8.4/en/innodb-locking-reads.html) | 02、06、07 | FOR UPDATE与SKIP LOCKED分别解决什么？后者适合队列竞争，不提供通用一致视图 |
| O5 | [RocketMQ：Consumer Load Balancing](https://rocketmq.apache.org/docs/featureBehavior/08consumerloadbalance/) | 08、09 | 集群消费如何分摊？留意版本/SDK区别，本项目用5.3.2 Remoting客户端，不直接照搬新API |
| O6 | [Redis：Pub/Sub](https://redis.io/docs/latest/develop/pubsub/) | 09 | at-most-once对断线和丢通知意味着什么？为什么要用SQL补齐？ |
| O7 | [Redis：Scripting with Lua](https://redis.io/docs/latest/develop/programmability/eval-intro/)、[TIME](https://redis.io/docs/latest/commands/time/) | 09、11 | Lua原子执行的边界在哪？统一时间怎样避免两网关各用本机时钟？ |
| O8 | [Netty 4.x User Guide](https://netty.io/wiki/user-guide-for-4.x.html) | 05、11 | pipeline、事件处理、异步写与资源释放如何协作？先理解实际Handler，不背所有API |
| O9 | [MDN：IDBTransaction complete](https://developer.mozilla.org/en-US/docs/Web/API/IDBTransaction/complete_event)、[IndexedDB规范](https://w3c.github.io/IndexedDB/) | 10 | 单个请求成功与整个事务完成有何区别？durability hint不是对所有软硬件的无限保证 |
| O10 | [Docker：Compose Services](https://docs.docker.com/reference/compose-file/services/)、[Volumes](https://docs.docker.com/engine/storage/volumes/) | 00、12 | 端口、environment、healthcheck、depends_on和卷各负责什么？ |
| O11 | [Vue：Reactivity Fundamentals](https://vuejs.org/guide/essentials/reactivity-fundamentals.html)、[Lifecycle Hooks](https://vuejs.org/guide/essentials/lifecycle.html) | 10 | ref、computed、挂载与清理如何对应当前页面代码？ |

项目版本从backend/pom.xml和frontend/package.json读取；官方站点默认可能展示更新版本。遇到参数/API不一致，优先切到相应版本并核对本项目依赖，不能直接升级代码来“匹配网页”。

## 补课顺序

- Java入口不清：先复习构造器、接口、record、异常、集合、泛型；用第01轮实际调用解释。
- SQL不清：先SELECT/JOIN/UNIQUE/事务/行锁，再研究隔离级别；先能解释第02与06轮反例。
- 异步不清：把每个await前后和可能失效的对象画出来，先做第10轮连续cursor，再看缓存代次。
- 并发不清：画两线程时间线，标获得锁、等待、提交和断言；不要先背线程池调参答案。
- 性能不清：手算第14轮样本，确认分位数和计时边界，再读阶段分析。

本学习包的16轮顺序、预计时长、80分结业门槛和500ms/1s目标均为项目内安排，不是这些机构发布的面试标准或行业统一SLA。
