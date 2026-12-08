# Java后端八股面试：100题与参考答案

日期：2026-12-06。上一份100题考项目设计，这份考可迁移的Java后端基础。按面试官从项目切入、追问原理的方式编排，包含通用基础题。

版本以项目pom中的Java 21为准。HashMap源码细节、虚拟线程和Spring代理事务要带版本回答。MySQL部分按InnoDB讲。项目关联来自当前源码，不代表每个扩展方案都已落地，也不代表本人亲手完成了所有现有代码或实验。本次只编写资料，没有启动服务或重跑业务测试。

配套：[纯问题版](D:/CodexWork/chat-system/docs/interview-practice/java-100-questions-only.md)、[原来的项目100题](D:/CodexWork/chat-system/docs/interview-practice/100-questions-and-answers.md)。

## 怎么练

先看问题，自己说45-90秒，再看答案。参考答案给出核心逻辑；面试时先下结论，再解释原因，最后用项目举例。追问要能继续回答，不能只背第一句。

40道优先题：

`01、02、03、06、13、14、18、19、25、27、28、29、31、32、35、36、37、39、41、43、45、47、57、59、61、62、63、65、71、72、73、74、75、76、79、81、85、86、95、99`。

只有20分钟，先练15题：14、18、27、28、35、36、43、61、62、63、73、75、76、86、99。时间分配是练习建议，不是企业出题概率统计。

每题自评0-3分：0=概念错误；1=只有术语；2=原理和反例正确；3=能接住追问，并结合代码说出边界。优先题先练到2分，再补源码细节。

## 一、Java语言基础：01-12

核验参考：文末R01-R05。项目入口：[ChatService](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/chat/ChatService.java)、[ChatDtos](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/chat/ChatDtos.java)。

### 01【必会】Java是值传递还是引用传递？

**参考答案：**Java始终是值传递。基本类型复制数值，引用类型复制引用的值，所以形参和实参可以指向同一个对象。方法能通过引用修改该对象，但给形参重新赋值不会让调用者的变量改指向。比如对传入List执行add会影响同一List，而执行list=new ArrayList<>()不会替换调用者的List。

**面试官追问：**写一个swap(Integer a,Integer b)，能交换调用者的两个变量吗？不能，只交换了形参副本。

**项目切入：**DTO被多个异步任务共享时，要检查是否修改同一个可变对象，不能因为“参数按值传递”就认为互不影响。

### 02【必会】==和equals有什么区别？

**参考答案：**基本类型的==比较数值，必要时先转换类型；引用类型的==比较是否指向同一个对象。equals是方法，Object默认仍按身份比较，String等类型覆盖为内容比较。业务ID如果是Long，应该比较数值或使用Objects.equals，不依赖包装对象身份。Objects.equals本身也不会把Integer和Long自动当作同一数值类型。

**面试官追问：**两个内容一样的new String一定==吗？不一定，两个分别创建的对象通常不是同一引用，equals才比较内容。

**项目切入：**消息ID和用户ID比较要注意基本类型、包装类型及null，别把引用身份误当业务相等。

### 03【必会】重写equals为什么通常必须重写hashCode？

**参考答案：**契约要求equals相等的对象具有相同hashCode，反过来不成立。HashMap先利用哈希定位桶，再判断键相等；只改equals可能把逻辑相同的键分到不同桶，导致查找失败或重复键。两个方法都应基于稳定、符合业务相等定义的字段。

**面试官追问：**把对象作为键后，修改参与hashCode的字段会怎样？可能无法按正常路径找到或删除，键应尽量不可变。

**项目切入：**设计“用户+请求编号”的内存键时，可用不可变值对象；数据库幂等约束仍是另一层保障。

### 04【基础】String为什么不可变？只有final修饰就够了吗？

**参考答案：**String不向调用者提供修改其字符内容的正常API，并保护内部表示；final类还防止子类破坏语义。不可变性便于共享、字符串池及稳定哈希。final引用只表示不能改指向，不代表所引用数组或对象不能变。Java 21不能照搬“底层一定是char[]”的旧答案，HotSpot常见实现使用紧凑字符串的byte[]和编码标记。

**面试官追问：**String.length是UTF-8字节数吗？不是，是UTF-16代码单元数量，部分emoji占两个。

**项目切入：**当前消息长度限制按String.length计算，不能直接解释成自然语言字数。

### 05【基础】String、StringBuilder、StringBuffer怎样选？

**参考答案：**String不可变；StringBuilder适合同一线程内多次构建字符串；StringBuffer对关键操作同步，通常开销更高。StringBuffer的单方法同步不自动保证多个方法组成的业务步骤原子。编译器/JVM会优化字符串拼接，不能说所有+都低效；重点检查循环中反复拼接已有长串。

**面试官追问：**StringBuilder作为单例Service成员反复清空使用可以吗？并发请求会共享可变状态，通常应改为方法局部变量。

**项目切入：**日志或协议构建器优先局部使用；不要为“减少new”引入共享可变缓冲。

### 06【必会】Integer缓存与自动拆装箱有什么坑？

**参考答案：**装箱把int变成Integer，拆箱反过来。Integer.valueOf保证缓存-128到127，也可能缓存更大范围，不能据此使用==比较包装数值。两个分别装箱的128不能一概依赖==结果；null拆箱会抛NullPointerException。Integer也是不可变值对象，不适合作为业务锁。

**面试官追问：**Integer n=null; if(n==0)怎样？比较会拆箱，抛NPE。

**项目切入：**数据库查询不到时可能返回Long或Integer的null，先判空再计算序号或数量。

### 07【基础】final、finally、finalize有什么区别？

**参考答案：**final限制赋值、重写或继承；finally是异常处理后的清理代码，普通return和异常退出通常都会执行，但JVM被强制终止等情况没有保证。finalize是历史终结机制，Java 21已标记待移除，不应用于可靠资源释放。连接、流等优先try-with-resources或明确生命周期关闭。

**面试官追问：**finally里return会怎样？可能覆盖原返回值或吞掉原异常，应避免。

**项目切入：**数据库连接、Redis连接和Netty引用计数资源不能等待GC“顺便释放”。

### 08【基础】重载、重写、接口和抽象类分别是什么？

**参考答案：**重载是在同名方法中按参数列表选择，不能仅靠返回类型区分；重写是子类提供符合规则的实例方法实现，运行时动态分派。接口描述契约，也能有default/static/private方法；抽象类可保存实例状态并提供构造和部分实现。Java只允许单类继承，但可实现多个接口。

**面试官追问：**static方法可以重写吗？同签名时属于隐藏，不能按实例方法的动态重写解释。

**项目切入：**组件接口便于替换测试依赖；是否引入接口要看边界，不必为每个类机械创建接口。

### 09【基础】checked和unchecked异常有什么区别？try-with-resources怎样工作？

**参考答案：**checked异常一般需要捕获或声明；RuntimeException及其子类、Error属于unchecked。try-with-resources自动关闭AutoCloseable资源，按声明的反序关闭；业务与close同时异常时，关闭异常可作为suppressed异常保留。不要捕获Exception后只打印并假装成功。

**面试官追问：**有@Transactional就所有异常回滚吗？不一定，见63题的默认规则与异常传播。

**项目切入：**发送失败要区分业务拒绝、数据库异常及结果未知；不要吞异常后返回SAVED。

### 10【基础】泛型擦除是什么？List<String>能赋给List<Object>吗？

**参考答案：**多数泛型类型参数在编译后擦除为上界，必要时由编译器加入转换或桥接方法；不能因此说所有泛型元数据都消失。List<String>不是List<Object>子类型，否则可往其中塞其他对象。? extends适合读取上界类型，? super适合写入某类型，常用PECS帮助理解。

**面试官追问：**List<int>、new T()、instanceof List<String>通常能写吗？不能，分别受引用类型参数、擦除和不可具体化类型限制。

**项目切入：**反序列化List<DTO>时应保留元素类型信息，避免只传List.class。

### 11【基础】record是什么？record天然深度不可变吗？

**参考答案：**record用于表达数据聚合，自动提供组件访问器、equals、hashCode和toString等，组件字段为final，record类不能被继承。但组件如果是List，List本身仍可能可变，必要时防御性复制。record不保证任意组件深度不可变，也不自动提供数据库实体生命周期管理。

**面试官追问：**record中放数组，默认equals会按数组内容比较吗？不会自动深比较数组内容。

**项目切入：**项目DTO和Outbox事件使用record时，要留意集合组件是否跨线程共享。

### 12【基础】浅拷贝、深拷贝与不可修改视图有什么区别？

**参考答案：**浅拷贝复制外层对象，内部引用仍可能共享；深拷贝按需求复制可变对象图，需要处理共享关系和循环。不可修改视图只限制从该视图修改，底层变化仍可能可见；List.copyOf隔离源列表结构变化，但元素仍可能共享。不存在对所有业务对象都无代价的“万能深拷贝”。

**面试官追问：**复制List之后修改某条消息对象，另一份会受影响吗？浅复制时可能会。

**项目切入：**异步投递尽量传稳定消息值或编号，减少共享可变对象造成的时序问题。

## 二、集合：13-24

核验参考：R06-R09。项目入口：[连接鉴权索引](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/chat/ChatSocketAuthorization.java)。

### 13【必会】ArrayList和LinkedList有什么区别？LinkedList增删一定快吗？

**参考答案：**ArrayList底层数组，随机访问O(1)，尾部追加摊还O(1)，中间增删可能移动元素。LinkedList按下标定位O(n)，只有已定位节点或两端操作时，链接修改才可O(1)，还增加节点内存及访问成本。不能省略定位代价就说LinkedList增删总更快；队列常先考虑ArrayDeque。

**面试官追问：**二者默认线程安全吗？都不是；选择还要看共享方式与访问模式。

**项目切入：**消息列表多为批量获取、排序和遍历，不应仅凭“经常插入”就选链表。

### 14【必会】HashMap的put和get怎样工作？

**参考答案：**先对键的hashCode进行扰动，用表长定位桶；get在桶中用哈希与equals查找，put更新已有键或新增节点，必要时扩容。Java 21常见OpenJDK实现为数组加链表/红黑树。平均O(1)依赖哈希分布等条件，不承诺所有输入和实现下每次都是常数时间，也不保证遍历顺序。

**面试官追问：**允许null键吗？HashMap允许一个null键及null值，ConcurrentHashMap不允许。

**项目切入：**普通局部索引可用HashMap，共享连接索引不能无保护地由多个线程写。

### 15【基础】HashMap什么时候扩容、什么时候树化？

**参考答案：**常见默认负载因子0.75，新增后超过阈值会扩容，通常容量翻倍。OpenJDK 21树化阈值常量为8，最小树化表容量64；容量不足时优先扩容。精确到普通put的链表分支，是已有8个节点再追加不同键时触发树化检查，不能机械背“第8个必树化”。compute等路径细节需另看源码。

**面试官追问：**删除到6个一定立即退树吗？不能一概而论，扩容拆分与删除路径的判断不同。

**项目切入：**预估容量可减少扩容，但先保证哈希质量和实际内存规模，不为背阈值而调参。

### 16【基础】HashMap为什么常用2的幂作为容量？

**参考答案：**这样能用(n-1)&hash定位，扩容翻倍时节点按新增的一位分到原位置或原位置+旧容量，便于拆分。代价是低位分布很重要，所以做高位混入低位的扰动。不要把按位与速度当全部理由，也不要以为扰动能修复所有恶意冲突。

**面试官追问：**两个不同键hashCode相同怎么办？进入同一候选桶，再按equals区分。

**项目切入：**设计复合键应正确实现equals/hashCode，不把消息正文直接当幂等身份。

### 17【基础】fail-fast是什么？没有抛ConcurrentModificationException就安全吗？

**参考答案：**部分集合迭代器会尽力检测意外结构修改并抛异常，它是发现错误的机制，不是同步保证，也不保证所有并发修改都能发现。单线程遍历时直接调用集合remove也可能触发；支持时使用Iterator.remove。ConcurrentHashMap迭代弱一致，不是整张表的固定快照。

**面试官追问：**多线程遍历Collections.synchronizedMap需要注意什么？还应按文档在包装对象上进行外部同步。

**项目切入：**遍历连接表时有断连，不应要求看到全表某一时刻的绝对快照，更不能以未抛异常证明业务一致。

### 18【必会】ConcurrentHashMap怎样实现线程安全？还是Segment吗？

**参考答案：**不能套用JDK 7的Segment答案解释Java 21。现代实现使用表节点、CAS、桶级同步及扩容协作等；读取通常无需阻塞加锁，更新按相应路径协调。它提供操作的并发保证，不是把整个Map用一把全局锁包起来，也不是所有步骤都纯无锁。

**面试官追问：**为什么不允许null？可以让get返回null明确表示未找到，也避免并发时缺失与null值语义歧义。

**项目切入：**本地连接索引用ConcurrentHashMap，保证的是当前JVM内相关Map操作，不是跨节点共享。

### 19【必会】ConcurrentHashMap线程安全，先get再put是否原子？

**参考答案：**不自动原子。两个线程都可能get到缺失，再分别put，或读到旧计数后覆盖。应根据语义用putIfAbsent、compute、merge等原子复合API；回调保持短小，别放慢网络或数据库操作。单键原子也不等于多个键或外部系统组成事务。

**面试官追问：**map.get(key).add(x)安全吗？还取决于value这个集合本身是否线程安全。

**项目切入：**创建用户对应连接集合可使用compute等协调，不能仅换成并发Map就宣布整条登记/清理流程正确。

### 20【基础】synchronizedMap和ConcurrentHashMap怎样选？

**参考答案：**synchronizedMap主要通过包装对象的统一锁串行协调操作，遍历通常还需外部同步；ConcurrentHashMap提供更细粒度并发与弱一致遍历。需要跨步骤全局互斥时可以围绕同一锁设计，但会牺牲并发，且所有访问都必须遵守协议。没有一种容器能自动理解业务不变量。

**面试官追问：**给ConcurrentHashMap外面加synchronized能挡住其他直接put吗？不能，直接操作不遵守你的外部锁。

**项目切入：**连接表读写频繁，选容器还要检查多索引和连接生命周期的协作。

### 21【基础】两个ConcurrentHashMap组成的双向索引，整体一定一致吗？

**参考答案：**不一定。更新第一个Map到第二个Map之间可能被其他线程观察，甚至发生断连竞争。可采用统一锁、不可变聚合状态、可接受的最终一致与复查等方案，按需要定义不变量。Map本身保证并发访问，不会替你完成跨容器事务。

**面试官追问：**多一条过期连接索引和漏一条当前连接的后果相同吗？不同，需分别分析泄漏、漏推及权限复查。

**项目切入：**用它追问connections与connectionsByUser的协调；这是审查方法，不是在此断言当前代码存在缺陷。

### 22【基础】CopyOnWriteArrayList为什么适合读多写少？

**参考答案：**写入复制底层数组，再替换引用；迭代读取创建迭代器时的数组快照，通常不受后续结构写入影响。代价是写入复制、额外内存以及读到旧结构。快照不代表元素对象深拷贝，不适合高频变化的大连接列表。

**面试官追问：**迭代器能remove吗？不支持；元素内部字段并发更新也要另行协调。

**项目切入：**作为读多写少监听器列表的候选可以评估，当前没有必要为了使用它改写连接索引。

### 23【基础】Comparable和Comparator有什么区别？

**参考答案：**Comparable定义对象的自然顺序，Comparator提供外部排序策略。比较器需满足相应契约，不能用两个long相减再强转int，以免溢出；可用Long.compare或Comparator.comparingLong。TreeSet/TreeMap按比较结果0判断键等价，要注意与equals的关系。

**面试官追问：**字符串序号"10"和"2"按字典序排会怎样？"10"在前，不是数值顺序。

**项目切入：**服务端按long序号排序，浏览器使用BigInt；两端都不能直接按数字字符串字典序排序。

### 24【基础】List.of、List.copyOf、Arrays.asList和unmodifiableList有什么区别？

**参考答案：**List.of创建不可修改且不接受null元素的列表；List.copyOf形成不可修改的结构快照，元素仍可能共享。Arrays.asList是与原数组关联的固定大小列表，可set，不能正常增删。Collections.unmodifiableList是只读包装视图，源列表结构改变仍可能可见。

**面试官追问：**不可修改列表里放可变消息对象，还能改消息字段吗？可以，列表限制不等于元素深度不可变。

**项目切入：**向异步任务传递收件人集合时，明确要结构快照还是实时视图。

## 三、并发与线程池：25-44

核验参考：R10-R17。项目入口：[OutboxWorker](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/outbox/OutboxWorker.java)、[NettyStompConnection](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/transport/NettyStompConnection.java)、[网关连接工作线程](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/transport/NettyWebSocketServer.java)。

### 25【必会】进程、线程、虚拟线程分别是什么？

**参考答案：**进程拥有相对独立的地址空间与资源；同进程线程共享堆等资源，也有各自执行栈等上下文。Java平台线程通常对应操作系统线程，虚拟线程由JVM调度到较少的平台载体线程，适合大量等待型任务。虚拟线程仍需要CPU执行，并不等于无限并行或无限容量。

**面试官追问：**new Thread(...).run()会启动新线程吗？不会，start才安排新线程执行；直接run只是普通调用。

**项目切入：**两份网关进程的Map和synchronized锁互不共享，跨进程约束要依赖共享系统。

### 26【基础】Java线程有哪六种状态？BLOCKED和WAITING有什么区别？

**参考答案：**NEW、RUNNABLE、BLOCKED、WAITING、TIMED_WAITING、TERMINATED。BLOCKED特指等待进入内置监视器锁；WAITING常见于无期限wait/join/park，TIMED_WAITING常见于sleep或定时等待。RUNNABLE包括Java视角的可运行状态，不能直接等同CPU此刻正在执行，也不能直接一一对应OS状态。

**面试官追问：**ReentrantLock竞争一定显示BLOCKED吗？不一定，其排队等待常通过park表现为WAITING。

**项目切入：**看线程转储要结合栈和锁对象，不能只凭一个状态判断SQL或队列瓶颈。

### 27【必会】JMM、可见性、原子性、有序性和happens-before是什么？

**参考答案：**JMM规定多线程读写共享变量允许出现的行为。原子性关注操作不可分割，可见性关注写入如何被其他线程观察，有序性关注允许的重排与观察顺序。happens-before给出内存可见性和顺序约束，例如同锁解锁到后续加锁、volatile写到后续读、start和join相关规则。它不是墙上时间的先后关系。

**面试官追问：**两个线程sleep很久，数据一定可见吗？sleep不是共享变量的同步协议，不能据此保证。

**项目切入：**停止标记、连接状态和队列交接需要明确同步方式，不能靠“机器快、一般能看到”。

### 28【必会】volatile能解决什么？volatile int的i++安全吗？

**参考答案：**volatile提供相应可见性和顺序保证，单次读写具备规定语义，但i++是读、计算、写的复合操作，多线程仍可丢更新。计数可用AtomicInteger.incrementAndGet或锁。volatile引用能发布引用及相应先行写入，不会让之后所有对象字段更新自动线程安全。

**面试官追问：**volatile boolean能完成“检查为false再改true”吗？不能直接保证复合操作，需要CAS或锁。

**项目切入：**单探测资格使用AtomicBoolean.compareAndSet，closed/subscribed等状态标记按语义使用volatile。

### 29【必会】synchronized锁的到底是什么？它只保证互斥吗？

**参考答案：**实例同步方法锁this，静态同步方法锁对应Class对象，同步代码块锁指定对象；同一监视器互斥、可重入，并提供解锁到后续加锁的内存可见性。不同锁对象不能保护同一不变量。离开同步区域会自动释放监视器，但数据库或Redis锁不受它自动控制。

**面试官追问：**锁方法里的局部new Object有效吗？每次锁不同对象通常无法协调多个调用。

**项目切入：**入站队列使用同一个inbox监视器协调入队、等待和关闭；它只协调本进程相关线程。

### 30【基础】synchronized和ReentrantLock有什么区别？

**参考答案：**两者都支持互斥、可重入和相应可见性。ReentrantLock提供可中断获取、tryLock、超时、可选公平性及多个Condition；必须在成功获取后用finally释放。synchronized语法简单、自动释放。不能脱离版本、竞争和业务场景断言某个永远更快。

**面试官追问：**公平锁保证所有任务绝对按到达时间执行吗？不能，公平的是特定锁竞争规则，不是整个调度顺序。

**项目切入：**需要取消或超时等待时评估显式锁；不要为背“锁升级”随意替换简短同步区。

### 31【必会】CAS是什么？有什么问题？ABA怎样处理？

**参考答案：**CAS比较当前值是否等于期望值，相等才原子替换，失败由调用方决定重试。问题包括竞争下自旋开销、只能直接裁决相应状态，以及A变B又变A无法仅凭当前值识别。需要版本时可用AtomicStampedReference等；多字段不变量可合并为不可变对象引用CAS，或用锁。

**面试官追问：**CAS成功就意味着整个业务没并发问题吗？不能，比较状态必须足以表达业务条件。

**项目切入：**AtomicBoolean占探测资格；Outbox的SQL租约令牌属于数据库条件更新，不应混称CPU CAS指令。

### 32【必会】AtomicLong与LongAdder有什么区别？

**参考答案：**AtomicLong对单值提供原子读改写，适合需精确裁决的状态；LongAdder通过分散累加降低高竞争下的更新冲突，适合指标统计，sum不是并发更新过程中的原子快照。不能拿LongAdder.sum()<上限再increment实现严格连接准入。

**面试官追问：**用LongAdder生成唯一序号可以吗？不合适，它不提供相同的原子取号语义。

**项目切入：**投递计数可用LongAdder，连接许可或唯一探测权要用适当原子状态和竞争协议。

### 33【基础】AQS是什么？是不是一个锁？

**参考答案：**AQS是构建锁和同步器的框架，管理同步状态、等待队列和阻塞唤醒，子类定义获取/释放条件。支持独占与共享模式，ReentrantLock、Semaphore、CountDownLatch等可建立在相应机制上。AQS自己不等于某个具体业务锁，state的含义由同步器定义。

**面试官追问：**CountDownLatch与Semaphore有什么区别？前者等待计数归零、不能重置复用；后者管理可获取和释放的许可。

**项目切入：**并发测试可用屏障/计数器安排重叠，资源准入适合许可模型；这不是说项目所有地方都手写了AQS。

### 34【基础】wait、sleep、park、interrupt有什么区别？

**参考答案：**wait需持有对象监视器，会释放该监视器并等待，醒来后重新竞争；sleep不释放已经持有的锁。park使用线程许可，可无监视器阻塞，也可能无理由返回，均需循环检查条件。interrupt是协作取消信号，不是强杀；InterruptedException通常清除中断状态，不能处理时应恰当传播或恢复。

**面试官追问：**wait为什么用while而不是if？需处理虚假唤醒以及条件被其他线程先改变。

**项目切入：**关闭连接时要唤醒等待入站帧的工作线程，并让其检查关闭与队列条件。

### 35【必会】ThreadPoolExecutor的七个核心参数是什么？

**参考答案：**corePoolSize、maximumPoolSize、keepAliveTime、unit、workQueue、threadFactory、handler。分别控制基本工作线程数、最大线程数、空闲回收、时间单位、等待队列、线程创建以及拒绝策略。核心线程通常懒创建，允许核心超时可改变回收行为；不能把core理解成启动时必然创建的线程数。

**面试官追问：**核心4、最大8，就一定能同时跑8个任务吗？还取决于队列选择与任务提交情况。

**项目切入：**发布池固定并发加SynchronousQueue，不把已经领取的租约任务囤在本地队列。

### 36【必会】任务提交后，线程池按什么顺序处理？算一道题。

**参考答案：**池运行时，一般先尝试创建核心worker；达到核心后尝试入队；队列放不下才尝试扩到最大；仍不行则拒绝。例：core=2、max=4、队列容量2，前面的任务一直阻塞且没有完成，连续提交7个：1-2占核心，3-4入队，5-6扩线程，7拒绝。并发关闭还有状态复查，不能忽略生命周期。

**面试官追问：**为什么任务5可能比3先完成？新worker直接执行5，而3还在队列里，提交顺序不保证完成顺序。

**项目切入：**会话持久序号与客户端恢复顺序不能依赖线程池任务完成顺序。

### 37【必会】四种内置拒绝策略是什么？CallerRuns安全吗？

**参考答案：**AbortPolicy抛异常；CallerRunsPolicy通常由提交者运行，已关闭时丢弃；DiscardPolicy丢弃新任务；DiscardOldestPolicy丢队首并重试。CallerRuns能产生背压，但会阻塞调用者，若在I/O线程调用可能拖住其他连接。内置策略不自动提供持久性，静默丢弃通常不适合不可恢复任务。

**面试官追问：**CallerRuns在shutdown之后仍保证执行吗？内置实现不保证；项目自定义关闭拒绝逻辑要与内置行为区分。

**项目切入：**当前出站执行器有自定义有界背压与关闭检查，发布池则拒绝提交、避免预领任务。

### 38【基础】execute和submit有什么区别？异步异常去哪了？

**参考答案：**execute提交Runnable，没有结果句柄；任务未捕获异常可沿worker的异常处理路径暴露。submit返回Future，异常通常被任务包装并在get时以ExecutionException暴露，如果忽略Future容易漏报。CompletableFuture要观察异常完成；不能以“提交成功”证明业务执行成功。

**面试官追问：**定时周期任务抛未处理异常可能怎样？后续执行可能被抑制，需要按调度API处理和监控。

**项目切入：**发布和转发必须记录实际执行失败，不能只统计进入线程池次数。

### 39【必会】SynchronousQueue为什么叫零容量？有界队列有什么意义？

**参考答案：**SynchronousQueue不存放等待元素，每次交接需要配对接收者；不是“能缓存一个任务”。ArrayBlockingQueue容量固定，LinkedBlockingQueue可设容量而默认近似无界；无界等待会把处理不足变成内存和延迟问题。有界队列让过载行为显式化，但不自动提升处理速率。

**面试官追问：**固定线程池配无界队列，调大maximumPoolSize能解决积压吗？通常不会，队列仍能接受时不会因此扩线程。

**项目切入：**Outbox持久积压留在SQL，只有可执行worker才领取，避免排队期间租约失效。

### 40【基础】线程池到底设多大？CPU核数乘二可以直接用吗？

**参考答案：**CPU密集任务从可用CPU数附近评估；等待型任务可用CPU数×目标利用率×(1+等待/计算)作为粗估，但必须看数据库池、锁、外部限额、内存和实际延迟。容器可用CPU、负载模型和任务时长都影响结果，不存在通用最优倍数。

**面试官追问：**DB池32，业务线程开1000是不是吞吐更高？可能只是把队列移到连接池并增加等待。

**项目切入：**发布线程数需要与每节点SQL池和Broker能力配合，不能只看线程活跃率。

### 41【必会】ThreadLocal为什么会内存泄漏？怎样清理？

**参考答案：**ThreadLocal给每线程保存独立关联值。OpenJDK实现中键为弱引用、值仍被条目强引用；线程池线程长期存活，键消失后值不保证立即清理。即便键一直可达，也可能因忘记remove保留业务对象并串请求。通常在finally中remove，并控制存储对象大小。

**面试官追问：**用了弱引用是不是一定不泄漏？不是，弱引用键不等于值也自动立即释放。

**项目切入：**登录上下文和日志上下文跨任务要明确设置与清理，不能把上一请求身份留给下一请求。

### 42【基础】异步执行后，事务、ThreadLocal和MDC会自动过去吗？

**参考答案：**普通ThreadLocal不会自动复制到任意线程池任务，线程绑定的Spring本地事务也不会自动传给新线程。MDC等需按具体实现显式捕获、设置、最终恢复/清理；不要把JDBC Connection直接搬到另一线程共享。CompletableFuture的Async方法未显式给执行器时通常使用公共池，非Async阶段可能在完成线程等执行。

**面试官追问：**orTimeout触发了，底层数据库调用就停止了吗？不保证，超时句柄与实际资源取消需要分别处理。

**项目切入：**Outbox在事务提交后独立领取、独立执行，不依赖把发送事务传进发布线程。

### 43【必会】Java 21虚拟线程能解决什么？还有pinning问题吗？

**参考答案：**它降低大量等待型并发的线程成本，但不会增加CPU、SQL连接或Broker容量，也不自动消除数据竞争。Java 21在synchronized区域内发生阻塞等场景可能固定载体线程，影响扩展性，短小同步块无需因此全部替换。JDK 24已改变监视器相关pinning实现，不能把21的限制当所有新版本结论；native等仍有独立边界。

**面试官追问：**要建固定大小虚拟线程池吗？通常按任务创建虚拟线程，用许可等限制真正稀缺资源，不靠复用虚拟线程省成本。

**项目切入：**项目连接工作线程使用虚拟线程，但发布池是固定平台线程；准入和有界容量仍保留。

### 44【基础】死锁的四个必要条件是什么？怎样排查？

**参考答案：**互斥、持有并等待、不可抢占、循环等待。可通过统一锁顺序、减少持锁范围、超时/可中断获取等降低风险，不能只增加线程。JVM问题用线程转储/JFR等看等待链，数据库死锁看数据库事务和锁信息；二者不是同一个层面的锁。

**面试官追问：**线程都WAITING就是死锁吗？不是，等待正常条件或队列也会如此，需要证明等待环或无法推进。

**项目切入：**项目历史SQL死锁应从锁集合、顺序和事务范围分析，synchronized调优不能直接解决。

## 四、JVM与排障：45-56

核验参考：R18-R21。项目入口：[性能记录](D:/CodexWork/chat-system/docs/performance-tuning.md)。下列排障方法是通用能力，不代表项目已经执行了所有诊断命令。

### 45【必会】JVM运行时内存区域有哪些？方法区就是元空间吗？

**参考答案：**规范描述程序计数器、Java虚拟机栈、本地方法栈、堆、方法区和运行时常量池等。常见划分中线程有自己的栈等上下文，堆和方法区共享。方法区是规范概念，HotSpot元空间是其相关实现的一部分，使用本地内存；不能把所有静态字段、字符串等都笼统塞进元空间。

**面试官追问：**Xmx限制整个Java进程内存吗？不限制，直接内存、线程栈、元空间及原生分配还会占空间。

**项目切入：**Netty缓冲与JDBC/MQ资源可能带来堆外或其他进程资源压力，不能只盯堆使用率。

### 46【基础】new一个对象大致经历什么？对象一定物理分配在堆上吗？

**参考答案：**概念上需确保类已加载并在需要时初始化，分配对象空间、设置默认值和对象头，再执行构造器初始化。HotSpot可用TLAB减少分配竞争；JIT在满足条件时可能通过逃逸分析、标量替换消除实际分配。规范语义与实际优化要区分，不能承诺所有局部对象都“分配到栈”。

**面试官追问：**构造器里把this放进共享Map有什么问题？对象可能在构造完成前逸出，破坏安全发布与不变量。

**项目切入：**连接对象完成初始化后再登记给其他线程使用；不要靠final字段替代整个发布协议。

### 47【必会】GC怎样判断对象是否存活？为什么不用引用计数？

**参考答案：**主流Java GC按从GC Roots可达的对象图判断，例如活动线程栈中的相关引用、类静态关联引用、JNI根等。引用计数难以单独处理循环引用，可达性分析能识别无法从根到达的环。对象没有局部变量指向不代表不可达，还可能被静态Map、队列或ThreadLocal保留。

**面试官追问：**两个对象互相引用，没有任何根能到达，会一直不回收吗？不会仅因为形成环就存活。

**项目切入：**断连后若连接表、队列或任务仍持有Session，就可能无法回收，需看引用链。

### 48【基础】常见GC算法与G1的基本思路是什么？

**参考答案：**标记清除可能留下碎片，复制便于整理但需空间，标记整理移动存活对象减少碎片；分代利用对象寿命分布。G1把堆分成Region，结合年轻代收集、并发标记和混合回收等管理内存，提供软暂停目标。Java 21不能继续把CMS当推荐现行收集器，也不要套“老年代只能Full GC”的固定模型。

**面试官追问：**配置暂停目标200ms就保证每次不超过吗？不是硬实时保证，要结合分配率、存活量及资源判断。

**项目切入：**高频创建帧、消息DTO和审计对象会影响分配率，但需GC/JFR证据才能认定它是P99根因。

### 49【基础】什么是STW？低延迟GC是不是完全不暂停？

**参考答案：**STW表示相应阶段暂停应用线程，常与GC、安全点等VM操作相关。并发收集器尽量把大量工作与应用并行，仍有短暂停和资源开销，不能称完全无暂停。延迟还可能来自SQL、网络、锁或调度，看到一次慢请求不能自动归因为Full GC。

**面试官追问：**怎样证明GC导致延迟？对齐GC日志/JFR时间、暂停时长和请求阶段数据，而非只看堆锯齿图。

**项目切入：**当前长测尾延迟上升应做分阶段关联分析，不能在没有采样时断言是GC。

### 50【基础】Java有GC，为什么还会内存泄漏？

**参考答案：**GC只能回收不可达对象，业务已不需要但仍可达的对象会继续占内存。典型是无界缓存/队列、未清理监听器、ThreadLocal和连接索引。先观察回收后存活量是否持续增长，再用堆转储、对象数量、保留大小与引用路径定位；增长也可能是正常预热或缓存填充。

**面试官追问：**直接把Xmx加大能解决吗？可能暂缓OOM，但不修复无限保留，还会改变GC与容器风险。

**项目切入：**实时提示队列有界，断连应清理登记及资源；有上限不等于所有生命周期都已证明无泄漏。

### 51【基础】StackOverflowError和OutOfMemoryError怎样区分？

**参考答案：**StackOverflowError常见于递归过深或线程栈不足；OOM可能来自堆、元空间、直接内存、无法创建原生线程等不同资源。先看具体错误信息与运行环境，再查栈、分配和限制，不能所有情况都加Xmx。容器OOM Kill可能由OS直接终止，没有Java OOM栈。

**面试官追问：**线程越多越容易遇到哪类问题？平台线程栈和OS资源消耗可能上升，不能只检查Java堆。

**项目切入：**压测时应同时观察容器限制、进程RSS、堆和线程，而非只看Windows剩余磁盘或“内存”一个词。

### 52【基础】类加载器与双亲委派是什么？

**参考答案：**常见加载器先委派父加载器，父无法加载时再自行查找；有助于统一核心类身份与避免重复。类身份不仅是全限定名，还包括定义它的加载器。模型可以因插件、容器等需求定制，双亲委派并非不可改变的语言强制算法；破坏模型也不等于可任意覆盖核心类安全限制。

**面试官追问：**同名类由不同加载器加载，能直接强转吗？可能不是同一类型，会出现ClassCastException。

**项目切入：**这是基础补充，当前没有自定义类加载器；依赖冲突也不都能简单归因为双亲委派。

### 53【基础】类的加载、链接、初始化有什么区别？

**参考答案：**加载取得并定义类，链接包括验证、准备和解析；准备主要分配类静态字段等并设相应初值，初始化执行类初始化逻辑。解析与初始化的实际时机存在规范允许的灵活性。new、特定静态成员访问等可触发初始化；访问编译期常量不一定初始化声明类。

**面试官追问：**Class.forName一定初始化吗？常见单参数重载会初始化，但带initialize参数的重载可控制。

**项目切入：**静态初始化做网络访问会把外部依赖故障变成类初始化失败，一般交给受控组件生命周期。

### 54【基础】Java进程CPU突然很高，你怎样定位？

**参考答案：**先确认进程、容器CPU配额与实际持续占用；结合线程CPU采样、线程转储和JFR定位忙线程及热点栈，再区分业务计算、自旋、GC或锁竞争。平台线程可关联OS线程ID，虚拟线程不能简单套用一个OS线程对应一个业务线程的方式。生产诊断还要评估采样开销与权限。

**面试官追问：**大量线程WAITING能解释CPU高吗？不能只凭等待线程多下结论，要找真正消耗CPU的执行。

**项目切入：**区分发布空轮询、序列化、网络回调及GC开销后，再决定改SQL、并发还是数据结构。

### 55【基础】堆使用不高，但进程内存很高，为什么？

**参考答案：**进程还包含元空间、代码缓存、平台线程栈、直接缓冲和原生库内存等；已提交、驻留和容器统计口径也不同。结合RSS、JVM内存指标、直接缓冲计数以及有条件启用的Native Memory Tracking查看。NMT主要跟踪HotSpot相关分配，不保证覆盖所有第三方原生内存。

**面试官追问：**Netty池化缓冲释放后RSS不马上下降就是泄漏吗？不一定，池保留和分配器行为也可能造成。

**项目切入：**Netty引用计数缓冲需要正确释放；同时观察池化行为和未释放引用，不能只凭RSS曲线判断。

### 56【基础】JIT、预热与计时方式为什么影响压测？

**参考答案：**JIT编译、类加载、缓存填充、连接建立和后台任务会让冷启动与稳态分布不同。Java测耗时通常使用System.nanoTime的差值，墙上时间用于时间点；nanoTime不保证纳秒级精度，也不能跨机器直接比较。微基准可用JMH控制优化干扰，整条聊天链路仍需独立负载测试。

**面试官追问：**把旧8秒与新短测300ms直接相除能证明某次修改收益吗？不能，要固定条件并重复对照。

**项目切入：**现有端到端测试使用同一个Node进程的单调时钟，并区分短测、长测和冷暖状态。

## 五、Spring、Spring Boot与MyBatis：57-70

核验参考：R22-R27。项目入口：[ChatService](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/chat/ChatService.java)、[ChatSocketController](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/chat/ChatSocketController.java)、[ChatMapper](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/chat/ChatMapper.java)。

### 57【必会】IoC和DI是什么？为什么推荐构造器注入？

**参考答案：**IoC把对象创建、依赖组织和生命周期交给容器；DI是容器把所需依赖提供给对象的方式。构造器注入能明确必需依赖、便于单独测试，并可将字段设为final，避免对象在缺必要依赖时正常构造。它不是自动线程安全，也不意味着所有对象都要交给Spring。

**面试官追问：**两个Bean互相构造器依赖怎么办？形成创建环，优先重新划分职责，不把自动循环依赖处理当必有能力。

**项目切入：**ChatService通过构造器获取Mapper、限流器与Outbox依赖，便于看清发送链路的外部协作。

### 58【基础】Bean的生命周期大致是什么？@PostConstruct能随便调用事务方法吗？

**参考答案：**常见流程为实例化、填充依赖、相关Aware及初始化前处理、初始化回调、初始化后处理，再供使用；销毁时调用相应回调。AOP代理通常由后处理器参与创建。初始化阶段不能假定“已经通过代理调用自身”，@PostConstruct内部调用事务方法不会因此自动获得代理拦截。

**面试官追问：**prototype Bean的销毁完全由容器自动负责吗？通常不会跟踪整个使用期并自动执行常规销毁回调，使用方需管理。

**项目切入：**启动MQ、关闭线程和连接都需要明确生命周期，不能把数据库初始化随意塞进构造器。

### 59【必会】Spring默认单例Bean线程安全吗？

**参考答案：**单例表示同一容器内共享一个Bean实例，不表示线程安全。多个请求可能同时调用Service，成员中的可变集合、计数器或复用缓冲需要同步设计。无共享可变业务状态、每次使用局部变量通常更容易安全；prototype也不能自动让下游共享对象安全。

**面试官追问：**单例Service里放currentUser字段行吗？会串请求身份，应该从每次认证上下文获得。

**项目切入：**连接索引、指标与状态成员要逐一选并发机制，不能凭@Service判断。

### 60【基础】Spring AOP怎样实现？JDK代理与CGLIB有什么限制？

**参考答案：**常见AOP通过代理在方法调用前后加入拦截逻辑。JDK动态代理基于接口，CGLIB通过生成子类；CGLIB不能覆盖final方法、不能代理final类的子类行为，private方法也不能正常通过覆盖拦截。具体选择受框架配置影响，不能说“有接口就必定用JDK代理”。同类内部调用通常绕开代理。

**面试官追问：**为什么日志切面有效，this调用的事务却没生效？先检查调用有没有经过相应代理和方法是否可拦截。

**项目切入：**控制器注入ChatService并经代理调用，是判断事务生效的关键入口。

### 61【必会】@Transactional的工作原理是什么？默认值有哪些？

**参考答案：**默认代理模式下，事务拦截器经事务管理器开始或参与事务，调用目标方法，再按结果提交或回滚。常规默认传播为REQUIRED、隔离DEFAULT、非只读；未自定义规则时RuntimeException和Error触发回滚，checked异常默认不触发。DEFAULT沿用底层默认隔离，不是Spring统一指定RR。命令式JDBC事务通常绑定当前线程。

**面试官追问：**只加注解但对象由new创建会怎样？不经过容器代理时不会自动获得这套拦截。

**项目切入：**消息和Outbox同事务依赖真实代理调用与同一数据源事务，不是注解文本自动跨组件原子化。

### 62【必会】同类内部调用事务方法，事务一定全部失效吗？

**参考答案：**不能这么说。默认代理模式下，自调用不会额外应用被调用方法的事务注解；但如果外层经代理进入时已有事务，内部SQL仍在这份事务中。若外层没事务，内部注解不能凭自调用开启；内部REQUIRES_NEW也不会自动生效。可按职责拆Bean或使用编程式事务，不优先依赖自取代理技巧。

**面试官追问：**外层RC、内部注解RR，自调用会切换吗？不会由内部注解自动切换。

**项目切入：**sendAuthenticated经代理开启RC事务，再内部调用send，当前仍有外层有效事务。

### 63【必会】try-catch之后事务还会回滚吗？哪些情况容易误判？

**参考答案：**普通同步方法的异常被捕获并正常返回，拦截器通常看不到异常，不能指望它自动判回滚；可重新抛符合规则的异常或明确标记rollback-only。checked异常可用rollbackFor配置。若参与同事务的内层已标记回滚，外层吞异常也不代表能提交，最终可能UnexpectedRollbackException。还需检查所用管理器、传播和特殊返回值规则。

**面试官追问：**事务方法返回false表示失败，会自动回滚吗？普通boolean返回值没有这种默认语义。

**项目切入：**Outbox插入异常必须传播，才能让会话序号和消息一起回滚，不能catch后返回保存成功。

### 64【基础】REQUIRED、REQUIRES_NEW和NESTED有什么区别？

**参考答案：**REQUIRED有事务就参与、否则新建；REQUIRES_NEW挂起外层并启动独立物理事务，提交与外层独立，通常需要额外连接；NESTED在支持时使用同一物理事务中的保存点，外层整体回滚仍会回滚它。NESTED支持受事务管理器和驱动限制，不能把它当另一个REQUIRES_NEW。

**面试官追问：**每个外层都占一条连接再等内层新连接，会怎样？连接池不足时可能互相等待，需容量和超时设计。

**项目切入：**Outbox若改为独立事务先提交，可能留下“消息回滚但事件存在”，破坏当前原子保存目标。

### 65【必会】Spring事务隔离级别和数据库隔离是什么关系？readOnly保证不能写吗？

**参考答案：**Spring把隔离要求交给相应事务管理器和数据库，实际效果看底层支持；DEFAULT沿用底层默认。参与已有事务通常不会另改其隔离，严格校验要看配置。readOnly通常是优化提示或特定管理器的处理，不是通用安全权限；不能依赖它阻止所有写入，也不覆盖Redis与MQ。

**面试官追问：**加@Transactional能回滚Redis扣额吗？普通MySQL本地事务不行。

**项目切入：**实时发送显式RC，Redis桶先扣后SQL失败不返还，是独立系统间的保守取舍。

### 66【基础】@Async和@Scheduled各有什么坑？

**参考答案：**@Async通常通过代理将方法交给执行器，自调用可能绕开；明确线程池、异常观察和上下文处理，void返回异步异常要有处理器。@Scheduled控制本实例的触发，实际并发依执行方式配置；应用启动两份通常都会各自调度，不自动实现集群唯一执行。

**面试官追问：**只设置fixedDelay，两个节点就不会同时处理任务了吗？不会，跨节点竞争还需共享领取协议。

**项目切入：**Outbox定时轮询可以多节点运行，真正的任务所有权由SQL领取与租约决定，非全局唯一调度器。

### 67【基础】Spring MVC一次请求大致经过什么？STOMP是不是也走这条链？

**参考答案：**HTTP请求经Servlet过滤器进入DispatcherServlet，找到HandlerMapping/HandlerAdapter，绑定参数、调用处理器，再转换响应或解析视图，异常可交异常解析器。STOMP消息使用消息通道、拦截器和消息处理映射等机制，不能把所有HTTP过滤/拦截能力自动视为覆盖每条WebSocket消息。

**面试官追问：**HTTP握手认证通过，之后群权限变化怎么办？业务消息及读取/出站仍需要适当授权复查。

**项目切入：**HTTP拿票据与STOMP发送是不同入口，定位鉴权要沿对应链路查看。

### 68【基础】Filter、Interceptor和AOP怎样区分？

**参考答案：**Servlet Filter工作在Servlet请求/响应链，可覆盖匹配请求；MVC HandlerInterceptor围绕映射到的处理器，能接触处理器上下文；AOP围绕符合切点的Bean方法。三者边界不同，也不是默认覆盖所有异步/消息路径。认证授权应建立一致的后端策略，不能只靠某个Controller前置检查。

**面试官追问：**给HTTP路径加Interceptor就能拦STOMP SEND吗？不能直接如此推断。

**项目切入：**当前Socket授权有自己的消息拦截，不能用前端隐藏按钮替代。

### 69【基础】Spring Boot自动配置原理是什么？启动类包含什么？

**参考答案：**@SpringBootApplication组合配置、自动配置和组件扫描等能力。自动配置依据类路径、已有Bean、配置属性等条件注册默认组件，现代Boot通过AutoConfiguration.imports等发现候选。用户定义的Bean常能使相关默认配置退让，但取决于具体条件；不是扫描到全部依赖就无条件启用。

**面试官追问：**Bean没注入上，你查什么？扫描范围、条件评估、配置开关、Bean定义及冲突，而非先乱加注解。

**项目切入：**理解数据源、事务管理器和MyBatis装配，能解释为什么项目不是自己每次new一个连接。

### 70【基础】MyBatis的#{}和${}有什么区别？缓存能代替事务吗？

**参考答案：**#{}通常绑定PreparedStatement参数，避免把值解释成SQL结构；${}直接替换文本，用户可控时存在注入风险，动态表名/排序字段应白名单化。MyBatis缓存有SqlSession等作用域与失效条件，不能代替数据库事务、唯一约束或权限复查，也不能想当然将本地缓存当跨节点事实。

**面试官追问：**把表名写成#{}可以吗？标识符不是普通值参数，需要受控SQL构造。

**项目切入：**ChatMapper使用绑定参数，seq与幂等正确性靠SQL事务和约束，不靠Mapper缓存。

## 六、MySQL与数据库：71-84

核验参考：R28-R33。项目入口：[ChatMapper](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/chat/ChatMapper.java)、[OutboxMapper](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/outbox/OutboxMapper.java)。

### 71【必会】事务ACID是什么？一致性是不是数据库自动包办？

**参考答案：**原子性表示操作整体提交或回滚；一致性要求事务前后满足定义的不变量；隔离性规定并发事务相互可见和影响的程度；持久性表示提交结果按相应保障保留。一致性还依赖正确业务逻辑和约束，不是使用事务就不会超卖。InnoDB结合undo、redo、锁、MVCC等协作，不应生硬一词对应一个万能机制。

**面试官追问：**扣库存和创建订单写在事务里，就必不超卖吗？还需条件更新、锁或版本等并发裁决。

**项目切入：**消息、last_seq和Outbox整体回滚，属于明确的事务不变量；MQ不在其中。

### 72【必会】InnoDB为什么常用B+树索引，不用普通二叉树或只用哈希？

**参考答案：**多路树能在相同记录规模下保持较小高度，按页组织适合存储访问；叶子有序关联，利于范围和有序扫描。普通平衡二叉树分支少、访问层次可能更多；哈希擅长等值但不直接支持同样的顺序范围能力。不能声称所有B+树查询都固定三次磁盘I/O，缓存和树高都会变化。

**面试官追问：**有索引就一定比全表扫描快吗？小表或命中大比例记录时不一定，要看代价。

**项目切入：**消息按会话和seq范围读取，索引需要支持范围与顺序，而不仅是单条ID查找。

### 73【必会】聚簇索引、二级索引、回表和覆盖索引是什么？

**参考答案：**InnoDB聚簇索引叶子保存行数据，通常按主键组织；没有主键会按规则选合适唯一非空索引或生成隐藏键。二级索引记录包含主键，用它取未覆盖列时可能再访问聚簇索引，即回表。若索引已提供所需列，可减少回表，但实际执行还受可见性等因素影响。宽主键会增加二级索引成本。

**面试官追问：**覆盖索引一定是唯一索引吗？不是，是否覆盖取决于查询所需数据。

**项目切入：**看历史查询实际SELECT列，不能看到(conversation_id,seq)就断言完整消息查询无回表。

### 74【必会】联合索引最左前缀是什么？范围条件后面的列都没用了吗？

**参考答案：**索引按列序组合排序，前导列等值和随后范围通常决定可连续定位的区间。(a,b,c)常适合a等值、b等值、c范围。遇范围后，后续列可能不再缩小同样的查找边界，但仍可能用于索引条件下推、过滤或覆盖；还有优化器特定访问方式。不能一概说“范围右边全部失效”，最终看计划。

**面试官追问：**WHERE b=?一定绝不使用(a,b)吗？可能扫描或采用特定优化，关键是是否高效定位，不是只问用没用。

**项目切入：**conversation_id等值加seq范围/排序是当前消息查询的自然访问模式。

### 75【必会】MVCC是什么？RC和RR的Read View什么时候建立？

**参考答案：**MVCC利用记录版本、事务信息及undo历史，让一致性读判断可见版本，减少读写直接冲突。InnoDB RC通常每次一致性读取得新的快照，RR通常同事务复用首次一致性读建立的快照；不是所有SELECT都按该快照读，锁定读属于另一类。自己的写入也有可见性规则，不能简单理解为冻结全库照片。

**面试官追问：**事务BEGIN那一刻一定生成RR快照吗？普通BEGIN不一定，通常到首次一致性读；显式一致性快照语法另论。

**项目切入：**幂等查询使用RC与会话锁/唯一约束共同工作，不能只凭隔离名字推导并发结果。

### 76【必会】快照读、当前读、脏读、不可重复读和幻读怎么区分？

**参考答案：**普通一致性SELECT通常读取可见版本；SELECT FOR UPDATE等锁定读和更新会按当前可用记录及锁规则工作。脏读是读未提交数据，不可重复读关注同记录前后值变，幻读关注同条件集合出现变化。InnoDB RR对一致性读复用快照，对相应范围锁定读可用next-key协调；混用读写不能只背“RR绝无任何幻影现象”。

**面试官追问：**先普通SELECT再FOR UPDATE，两次一定完全同一结果吗？不能仅凭RR如此保证。

**项目切入：**查幂等记录与锁会话是不同读取目的，不能把两者都改成大JOIN FOR UPDATE。

### 77【基础】记录锁、间隙锁、next-key lock和意向锁是什么？

**参考答案：**记录锁锁索引记录，间隙锁约束某索引区间插入，next-key结合记录与前方间隙；意向锁是表级声明，帮助与表级锁协调，不是把所有记录都锁住。实际锁范围看隔离、索引、SQL与扫描，唯一等值命中和范围查找不同。RC通常减少间隙锁使用，但外键/重复键检查等仍有例外。

**面试官追问：**WHERE无合适索引还只锁目标一行吗？访问和锁范围可能显著扩大，需看执行路径。

**项目切入：**Outbox领取索引与SKIP LOCKED用于队列竞争；跳过锁行不是一般业务查询的一致快照保证。

### 78【基础】乐观锁和悲观锁分别适合什么？乐观锁一定没锁吗？

**参考答案：**悲观方式先获取数据库锁再操作；乐观方式读版本后用WHERE id=? AND version=?条件更新，检查影响行数，冲突后按规则重试。乐观描述应用冲突策略，底层UPDATE仍会获取必要锁。冲突高时重试可能昂贵，不存在乐观一定优于悲观。

**面试官追问：**只查版本号，不放进UPDATE条件够吗？不够，检查与更新之间仍可竞争。

**项目切入：**会话seq采用行锁；Outbox完成采用状态、令牌和有效期条件，不能省略受影响行数检查。

### 79【必会】MySQL死锁怎么处理？RC能根治吗？

**参考答案：**先用死锁报告和事务信息找到等待环，检查锁顺序、索引、SQL扫描范围及事务时长。统一顺序、缩小事务和锁集合；数据库选受害事务回滚后，可对确认可重试的完整事务做有界重试并保持幂等。RC可能减少部分竞争，但不消除记录锁等死锁；连接池加大也不是根治。

**面试官追问：**只重试最后一条SQL行吗？可能破坏事务整体语义，要按失败类型和事务状态处理。

**项目切入：**旧JOIN幂等查询扩大锁范围，修复需组合读取方式、隔离、锁与约束，不只换一个参数。

### 80【基础】redo log、undo log、binlog分别做什么？

**参考答案：**redo支持InnoDB崩溃恢复等，undo保存回滚/版本可见性所需信息，binlog记录服务端逻辑变更供复制和恢复等使用。redo与binlog提交协调可涉及内部两阶段提交，但不是本项目SQL与MQ的分布式事务。落盘策略、硬件和复制配置影响保障，不能以“开了日志”推出零数据损失或高可用。

**面试官追问：**能用binlog直接代替业务幂等约束吗？不能，它们解决不同问题。

**项目切入：**Outbox持久意图依赖数据库持久性，单实例磁盘损坏仍需备份与恢复方案。

### 81【必会】遇到慢SQL，你按什么顺序优化？

**参考答案：**先定位真实慢SQL、参数分布、执行频率与锁等待，再用EXPLAIN查看访问方式、索引、估计扫描行及排序等，必要时在安全环境用EXPLAIN ANALYZE观察实际执行。区分扫描多、回表多、锁等待、连接池等待与磁盘瓶颈，再做索引/SQL/事务调整并对照；不能先给所有字段加索引。

**面试官追问：**EXPLAIN ANALYZE只是看计划，不执行吗？会执行相应受支持语句，注意成本和副作用边界。

**项目切入：**Outbox积累历史后，领取查询需要避免反复扫描无关记录；有两类复合领取索引。

### 82【基础】唯一索引能存多个NULL吗？自增主键为什么会跳号？

**参考答案：**MySQL唯一索引通常允许多个NULL，不能把含可空列的唯一键直接当“所有空值也互斥”的规则。AUTO_INCREMENT分配过的值可能因回滚、失败或并发分配产生空洞，不保证连续。唯一性、递增趋势与连续业务序号是不同要求。

**面试官追问：**幂等字段如果允许NULL会怎样？可能绕过预期唯一裁决，应校验并设置合适非空约束。

**项目切入：**消息id可以跳号；会话seq在当前不删除消息的事务规则下用于连续补齐，不能混用。

### 83【基础】为什么大OFFSET分页会慢？游标分页有什么局限？

**参考答案：**深OFFSET常需扫描并跳过大量记录，游标按稳定索引条件定位下一段更适合连续翻页。排序键应稳定且有明确并列裁决，如时间+ID，或会话内唯一seq；它不天然支持任意跳到第几页。并发变化下仍要定义快照上界、插入/删除及权限语义。

**面试官追问：**只用created_at且多条时间相同，翻页会怎样？边界可能重复或漏，需要唯一次序补充。

**项目切入：**补齐固定throughSeq再按seq分页，确保本轮有界；下一页仍重查成员资格。

### 84【基础】连接池解决什么？长事务为什么危险？

**参考答案：**连接池复用昂贵连接并限制并发，超过容量会等待或超时，不是无限放大数据库能力。长事务可能长时间占连接与锁、保留旧版本，并拖慢其他请求。监控活跃/空闲/等待及持有时长，缩小事务；不能把MQ、Redis网络等待随意放进持锁区后再靠加池补救。

**面试官追问：**接口耗时很长就是SQL执行慢吗？也可能是在等连接、锁、线程或其他依赖。

**项目切入：**Outbox短事务领取、事务外发MQ、短事务完成，明确分开持锁与网络等待。

## 七、Redis与缓存：85-92

核验参考：R34-R38。项目入口：[UserSendLimiter](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/chat/UserSendLimiter.java)、[令牌桶Lua](D:/CodexWork/chat-system/backend/src/main/resources/routes/token-bucket.lua)、[CrossGatewayRelay](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/routes/CrossGatewayRelay.java)。

### 85【必会】Redis为什么快？“单线程”到底指什么？

**参考答案：**核心原因包括内存访问、合适数据结构、事件驱动网络和较少的命令执行锁竞争。传统模型主要串行执行命令，不代表整个进程永远只有一个线程；网络I/O、后台释放、持久化等有各自机制，具体看版本配置。慢命令、大键和长Lua仍会阻塞相关处理，不能说单线程永不阻塞。

**面试官追问：**Redis快，所以可把任意循环放Lua里吗？不能，长脚本会拖住其他命令。

**项目切入：**桶脚本保持短小，Redis调用仍是网络等待，不该因为“内存数据库快”就在Netty I/O线程随意调用。

### 86【必会】Redis Lua的原子性是什么？报错会回滚吗？

**参考答案：**脚本执行期间不会被其他普通命令交错插入，适合把读取、计算和写入组成一个不可交错步骤。它不是SQL式自动回滚事务：运行时错误前已执行的写入不保证撤销。还要先校验参数、限制脚本耗时，并考虑集群键槽限制。原子执行也不包含脚本外MySQL写入。

**面试官追问：**扣token成功后SQL失败，Redis自动恢复吗？不会，返还需要另外的幂等补偿设计。

**项目切入：**共享桶用Lua原子补充与扣减，SQL失败后当前选择保守不返还，靠时间恢复额度。

### 87【基础】Redis常见数据类型是什么？怎样选？

**参考答案：**常见String、Hash、List、Set、Sorted Set，另有Stream等。按需要的操作、顺序、唯一性、规模和过期方式选择，逻辑类型与内部编码不是同一回事。List可存队列不等于自动具备消费确认和恢复，Set去重也不等于实现了数据库消息幂等。

**面试官追问：**用Redis Set记请求ID，再插SQL就保证Exactly Once了吗？两个系统间仍有崩溃窗口。

**项目切入：**路由/存活信息可重建，消息唯一历史留MySQL，别把所有数据都当同一持久性等级。

### 88【基础】RDB和AOF有什么区别？开AOF就是高可用吗？

**参考答案：**RDB保存时点快照，恢复数据取决于最近可用快照；AOF记录写入变化，刷盘与重写策略影响恢复和开销。everysec等策略允许一定故障丢失窗口，并不保证任何环境精确只丢一秒。持久化不等于复制、自动切换或磁盘损坏容灾，备份与恢复仍需演练。

**面试官追问：**异步复制切主会不会丢最近写入？存在窗口，需按复制、确认与故障假设分析。

**项目切入：**Redis路由通知和限流状态的恢复语义不同，不能靠AOF声明实时通知永不丢。

### 89【基础】缓存穿透、击穿、雪崩分别是什么？怎么处理？

**参考答案：**穿透是大量查询不存在的数据，可校验、缓存空值或用布隆过滤器；击穿是热点失效后请求集中打源，可单飞重建、合理互斥或按业务用逻辑过期；雪崩是大量键或缓存整体同时不可用，可分散过期、限流降级和保护源库。布隆过滤器有假阳性，负缓存与旧数据也有业务代价。

**面试官追问：**权限缓存失效时能直接返回旧授权吗？通常不能照搬允许陈旧内容的商品缓存方案。

**项目切入：**这是通用扩展题，当前关键权限以SQL复查为准，不能宣称已经实现了完整缓存体系。

### 90【基础】缓存与数据库怎么保持一致？先更新库再删缓存就绝对正确吗？

**参考答案：**Cache-aside常见写库后失效缓存，减少维护双写值的复杂度，但删失败、并发旧读回填、复制延迟等仍可能产生陈旧。可用过期、幂等重试/Outbox、版本约束等缩小或修复窗口，要明确容忍的陈旧程度。延迟双删不是普遍强一致证明；强一致需求可直接读取权威事实或采用更严格协调。

**面试官追问：**旧请求在删缓存之后把旧值写回，怎么办？分析版本校验、重建串行或读取一致性，不能只说“再删一次一定好”。

**项目切入：**不能为了优化P99，把会变更的成员权限永久缓存到本机后不再校验。

### 91【基础】Redis分布式锁怎么写？SET NX EX就完了吗？

**参考答案：**单实例租约锁常用SET key token NX PX ttl，释放时用短Lua比较token再删，避免删掉其他持有者的锁。但业务可能超过租期，暂停后旧持有者仍继续执行；还要分析续租、超时、故障切换和外部副作用。必要时用下游可校验的单调fencing版本或数据库条件，不把随机token当万能防旧写。

**面试官追问：**锁过期、新人拿到后，旧线程醒来发MQ，Redis能撤回吗？不能自动撤回外部副作用。

**项目切入：**本项目Outbox采用SQL租约令牌；它限制状态回写，仍明确允许MQ重复，不必硬套Redis锁。

### 92【基础】Pub/Sub和Stream有什么区别？是不是用了Stream就不会丢？

**参考答案：**Pub/Sub是实时通知，断线订阅者没有离线待补发记录；Stream保存记录，提供ID、消费者组和待确认等机制，但还需设计保留、持久化、确认、重投及故障恢复。Stream不自动给端到端Exactly Once，Pub/Sub也不能因为开启Redis持久化就变成可靠离线队列。

**面试官追问：**消费处理成功、确认前崩溃会怎样？重投可能导致重复，仍需业务幂等。

**项目切入：**当前跨网关使用Pub/Sub提示，可靠历史由SQL与seq补齐承接，没有改成Stream。

## 八、网络、MQ与分布式基础：93-100

核验参考：R39-R43。项目入口：[RocketMqTransport](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/mq/RocketMqTransport.java)、[NettyWebSocketServer](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/transport/NettyWebSocketServer.java)。

### 93【基础】TCP为什么三次握手？关闭一定四个包吗？

**参考答案：**握手让双方确认连接意图并同步初始序号等状态，第三次确认能使服务端确认其SYN被对方收到，不能只说“为了双方都能收发”。TCP是双向字节流，两方向分别关闭，常见四次挥手，但ACK和FIN可以合并等，报文数不必固定四个。TIME_WAIT承担旧报文隔离及最终确认相关作用。

**面试官追问：**TIME_WAIT多就一定泄漏吗？不一定，先看连接模式、速率、端口和超时，不能直接强行清理。

**项目切入：**重连会创建新连接，旧连接TCP可靠性不会自动恢复应用未确认的消息。

### 94【基础】TCP为什么有“粘包拆包”？WebSocket/STOMP怎样处理边界？

**参考答案：**TCP只提供有序字节流，一次write不保证对应一次read，需要应用协议定义边界，可用长度、分隔符或固定结构等。WebSocket有帧与消息的规则，也允许分片；STOMP又有自己的帧格式。协议实现需处理不完整输入、长度限制和非法帧，不能把TCP分段、WebSocket消息与STOMP帧混为一层。

**面试官追问：**只对单个网络read限制大小就能限制完整业务消息吗？不能，还要限制累积或解码后的消息。

**项目切入：**Netty入口限制帧、入站任务数与字节，防止解析及排队失控。

### 95【必会】HTTP、HTTPS、WebSocket和TCP是什么关系？101等于登录成功吗？

**参考答案：**HTTP是应用层协议，HTTPS增加TLS保护，WebSocket提供双向应用消息通道；本项目常见HTTP/1.1握手通过101升级，底层使用TCP，wss还经TLS。不要推广成所有HTTP版本都基于TCP，HTTP/3使用QUIC。101只表示升级成功，不等于本项目STOMP鉴权、订阅和READY已经完成。

**面试官追问：**HTTPS只加密密码吗？TLS保护连接承载的数据并进行相应对端认证，证书验证也必须正确。

**项目切入：**当前票据、CONNECT和READY是应用就绪步骤，公网TLS也不能由一次性票据替代。

### 96【基础】Cookie、Session和JWT是什么？HttpOnly能防住所有攻击吗？

**参考答案：**Cookie是浏览器保存并按规则发送数据的机制，Session是服务端会话模型，JWT是签名等保护的令牌格式，三者并非互斥：会话ID或JWT都可能放Cookie。签名不等于加密；JWT撤销与权限变更仍需策略。HttpOnly限制脚本读取Cookie，不阻止脚本借浏览器发请求，也不单独解决CSRF或XSS。

**面试官追问：**只知道userId就能登录吗？标识不是凭证，后端需验证会话及归属。

**项目切入：**当前是随机会话令牌与SQL摘要，不是JWT；WebSocket再使用短时一次性票据。

### 97【基础】BIO、NIO、多路复用与Netty EventLoop怎样理解？

**参考答案：**阻塞I/O通常等待调用完成，非阻塞I/O允许暂时无数据就返回，多路复用用一个等待机制观察多个连接的就绪情况，再处理读写。Netty EventLoop负责一组通道事件，不代表每条连接一个OS线程，也不自动把所有业务变非阻塞。阻塞SQL或重计算仍会拖住同EventLoop上的其他连接。

**面试官追问：**把JDBC方法返回类型改CompletableFuture就算非阻塞吗？不算，可能只是把阻塞移到另一个线程。

**项目切入：**连接业务放有界inbox和工作线程，网络线程保持职责明确；不同OS传输实现还需看配置。

### 98【基础】超时和重试怎么设计？超时是不是失败？

**参考答案：**超时表示调用方没在期限内拿到确定结果，对端可能已经执行成功。区分连接、读写、排队和业务整体期限；只重试适合的瞬时故障，采用有界次数、退避和必要抖动，结合幂等键、截止时间与取消传播。多层各重试会放大流量；超时也不自动停止底层任务。

**面试官追问：**支付或消息保存超时，换请求编号再试好吗？可能形成新的业务操作，应保留原身份查询/重试。

**项目切入：**原clientMessageId重试，Outbox处理未知MQ确认；当前退避没有jitter，不能当已实现。

### 99【必会】At-most-once、At-least-once和Exactly-once怎样解释？

**参考答案：**至多一次允许丢但避免同一层重投，至少一次在其保障范围内通过重试可能重复，Exactly-once必须说明具体系统、事务和故障范围。MQ的发送确认或消费确认不自动使数据库、外部调用和设备展示都Exactly-once。常见做法是在明确可恢复前提下重试，使用幂等键与约束，使业务效果可重复处理。

**面试官追问：**消费完成后、提交offset前崩溃呢？重投可能重复业务动作；提交过早则可能丢处理。

**项目切入：**当前是Outbox加有限重试/人工重放、客户端去重和SQL补齐，不能包装成任意故障下端到端Exactly Once。

### 100【基础】CAP和BASE是什么？“分布式系统只能三选二”准确吗？

**参考答案：**CAP讨论网络分区条件下，线性一致性与特定可用性保证不能同时满足；分区是需要面对的故障条件，不是随手关闭的产品选项，不能脱离故障范围喊三选二。BASE强调基本可用、软状态、最终一致等工程思路，不是代替具体协议的证明。最终一致还需要更新可传播、故障恢复等前提，不等于任意等一等都会正确。

**面试官追问：**Redis故障拒绝新发消息，就能宣布整个系统是CP吗？不能，仅说明该路径的故障策略，仍需定义一致性对象和分区模型。

**项目切入：**明确消息保存、通知、客户端缓存与权限各自语义，比给整个项目贴CP/AP标签更有说服力。

## 面试官连续追问

这些问题串用于口述，答案对应前面的题号，不另计入100题。

| 主题 | 面试官会怎样追 | 回答题号 |
| --- | --- | --- |
| HashMap | 为何要equals/hashCode？键可变呢？为何2的幂？树化到底第几个？ | 03、14-16 |
| 并发Map | 换ConcurrentHashMap就安全了？get后put呢？value是ArrayList呢？两个Map呢？ | 18-21 |
| 内存模型 | volatile解决什么？i++呢？CAS能否代替？LongAdder能准入吗？ | 27-32 |
| 线程池 | 七参数？先排队还是扩线程？算七任务？CallerRuns在哪个线程？ | 35-40 |
| 异步 | ThreadLocal会复制吗？事务会过去吗？Future异常呢？超时停止任务吗？ | 38、41-42、98 |
| 虚拟线程 | 解决什么？SQL池还要限吗？21的pinning是什么？新版本一样吗？ | 25、40、43 |
| JVM | 内存区域？对象如何回收？静态Map保留呢？RSS高但堆低呢？ | 45-55 |
| Spring事务 | 代理怎么开事务？自调用？catch？checked异常？新线程？新事务连接？ | 60-65、42 |
| MySQL | 联合索引？回表？快照何时生成？FOR UPDATE呢？RR完全无幻读吗？ | 73-77 |
| Redis | 单线程？Lua原子就会回滚吗？SQL回滚退token吗？锁过期旧线程呢？ | 85-86、91 |
| 网络 | TCP有序为何还乱序？字节流与业务帧？101完成鉴权了吗？ | 93-95、97 |
| MQ | 超时就是失败？重试为何重复？处理后未确认？端到端Exactly Once呢？ | 98-100 |

## 三道现场代码题

### 代码题A：包装类型与拆箱（对应02、06）

```java
Integer a = 127, b = 127;
Integer c = 128, d = 128;
Integer e = null;
System.out.println(a == b);
System.out.println(c.equals(d));
System.out.println(c == d);
System.out.println(e == 0);
```

**答案：**依次为true、true、第三行不能依赖为某固定结果（常见默认缓存下为false，允许更大缓存），最后一行拆箱抛NullPointerException。面试官会看你是否把“常见结果”说成语言无条件保证。

### 代码题B：并发Map的复合步骤（对应19）

```java
ConcurrentHashMap<String, Integer> counts = new ConcurrentHashMap<>();
void add() {
    Integer old = counts.get("messages");
    counts.put("messages", old == null ? 1 : old + 1);
}
```

**答案：**多线程可读到同一旧值而覆盖，Map单操作安全不等于整个add原子。可用counts.merge("messages", 1, Integer::sum)，或按统计语义使用LongAdder。不要在compute/merge回调里放慢SQL。

### 代码题C：自调用与传播（对应62、64）

```java
@Service
class DemoService {
    @Transactional
    public void outer() {
        inner();
    }

    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public void inner() {
        // write to the same transactional datasource
    }
}
```

**答案：**假设outer经外部Spring代理调用、默认代理模式，outer有事务；inner是自调用，不会因REQUIRES_NEW另启事务，SQL仍参与outer的事务。若外部独立经代理调用inner，才应用它的传播配置。不能回答成“自调用导致outer的事务也没了”。

## 容易背错的12句话

1. Java是值传递，不能把“复制引用值”叫引用传递。
2. final引用不是对象深度不可变。
3. LinkedList增删需区分定位与链接修改成本。
4. HashMap阈值常量不是“第8个必树化”的完整结论。
5. ConcurrentHashMap不是所有业务步骤都原子，也不是现代实现仍靠Segment。
6. volatile不保证i++，LongAdder不适合精确许可。
7. 队列可接受任务时通常不会只因超过核心数就扩到最大。
8. 虚拟线程不扩增数据库能力；pinning答案要说版本。
9. 同类自调用不额外拦截，不等于已有外层事务消失。
10. Spring默认隔离不是统一RR，默认回滚也不是所有Exception。
11. MVCC不意味着锁定读无锁，RR不应脱离读写方式一概讲“绝无幻读”。
12. Lua原子不等于异常回滚；消息确认不等于端到端Exactly Once。

## 官方核验与延伸资料

以下是原理核对入口，不是100题必须先读完的前置任务。本轮直接读取了Oracle并发API、JMM、Java 21/24虚拟线程说明、Redis脚本与事务资料，并核对本机Java 21的HashMap源码。部分Spring与MySQL官网页面本轮因连接失败或访问限制未能直接读取，保留官方入口供深挖，不宣称逐页复核全部资料。网站可能默认显示更新版本，项目答案仍以Java 21、Spring Boot 3.5系及实际配置为准。原理资料不能证明本项目的性能或故障覆盖。

R01 Java语言规范：类型、值、转换与表达式。`https://docs.oracle.com/javase/specs/jls/se21/html/`

R02 Object.equals/hashCode契约。`https://docs.oracle.com/en/java/javase/21/docs/api/java.base/java/lang/Object.html`

R03 String、StringBuilder API。`https://docs.oracle.com/en/java/javase/21/docs/api/java.base/java/lang/String.html`

R04 Integer.valueOf与缓存。`https://docs.oracle.com/en/java/javase/21/docs/api/java.base/java/lang/Integer.html`

R05 Java record语言说明。`https://docs.oracle.com/en/java/javase/21/language/records.html`

R06 HashMap API。`https://docs.oracle.com/en/java/javase/21/docs/api/java.base/java/util/HashMap.html`

R07 OpenJDK 21维护分支HashMap源码：树化、扩容与退树化。`https://github.com/openjdk/jdk21u/blob/master/src/java.base/share/classes/java/util/HashMap.java`

R08 ConcurrentHashMap API：单键原子、弱一致迭代。`https://docs.oracle.com/en/java/javase/21/docs/api/java.base/java/util/concurrent/ConcurrentHashMap.html`

R09 List与不可修改集合API。`https://docs.oracle.com/en/java/javase/21/docs/api/java.base/java/util/List.html`

R10 JLS 17：线程、监视器与happens-before。`https://docs.oracle.com/javase/specs/jls/se21/html/jls-17.html`

R11 Thread与线程状态API。`https://docs.oracle.com/en/java/javase/21/docs/api/java.base/java/lang/Thread.html`

R12 ThreadPoolExecutor：调度、排队与拒绝。`https://docs.oracle.com/en/java/javase/21/docs/api/java.base/java/util/concurrent/ThreadPoolExecutor.html`

R13 LongAdder：sum非原子快照。`https://docs.oracle.com/en/java/javase/21/docs/api/java.base/java/util/concurrent/atomic/LongAdder.html`

R14 ThreadLocal API与OpenJDK实现。`https://docs.oracle.com/en/java/javase/21/docs/api/java.base/java/lang/ThreadLocal.html`；`https://github.com/openjdk/jdk21u/blob/master/src/java.base/share/classes/java/lang/ThreadLocal.java`

R15 CompletableFuture：执行线程与异常。`https://docs.oracle.com/en/java/javase/21/docs/api/java.base/java/util/concurrent/CompletableFuture.html`

R16 Java 21虚拟线程指南。`https://docs.oracle.com/en/java/javase/21/core/virtual-threads.html`

R17 JDK 24虚拟线程指南及JEP 491：监视器相关pinning变更。`https://docs.oracle.com/en/java/javase/24/core/virtual-threads.html`；`https://openjdk.org/jeps/491`

R18 JVM规范第二章：运行时区域与对象表示。`https://docs.oracle.com/javase/specs/jvms/se21/html/jvms-2.html`

R19 JLS第12章：加载、链接、初始化与终结。`https://docs.oracle.com/javase/specs/jls/se21/html/jls-12.html`

R20 Java 21 GC调优指南。`https://docs.oracle.com/en/java/javase/21/gctuning/`

R21 Java 21诊断指南。`https://docs.oracle.com/en/java/javase/21/troubleshoot/`

R22 Spring IoC与Bean作用域。`https://docs.spring.io/spring-framework/reference/core/beans.html`

R23 Spring AOP代理机制。`https://docs.spring.io/spring-framework/reference/core/aop/proxying.html`

R24 Spring事务注解：默认值、代理与自调用。`https://docs.spring.io/spring-framework/reference/data-access/transaction/declarative/annotations.html`

R25 Spring回滚与传播。`https://docs.spring.io/spring-framework/reference/data-access/transaction/declarative/rolling-back.html`；`https://docs.spring.io/spring-framework/reference/data-access/transaction/declarative/tx-propagation.html`

R26 Spring Boot自动配置。`https://docs.spring.io/spring-boot/reference/using/auto-configuration.html`

R27 MyBatis参数、SQL映射与缓存。`https://mybatis.org/mybatis-3/sqlmap-xml.html`

R28 InnoDB索引。`https://dev.mysql.com/doc/refman/8.4/en/innodb-index-types.html`

R29 MySQL联合索引。`https://dev.mysql.com/doc/refman/8.4/en/multiple-column-indexes.html`

R30 InnoDB隔离与一致性读。`https://dev.mysql.com/doc/refman/8.4/en/innodb-transaction-isolation-levels.html`；`https://dev.mysql.com/doc/refman/8.4/en/innodb-consistent-read.html`

R31 InnoDB锁与锁定读。`https://dev.mysql.com/doc/refman/8.4/en/innodb-locking.html`；`https://dev.mysql.com/doc/refman/8.4/en/innodb-locking-reads.html`

R32 InnoDB死锁处理。`https://dev.mysql.com/doc/refman/8.4/en/innodb-deadlocks-handling.html`

R33 MySQL执行计划。`https://dev.mysql.com/doc/refman/8.4/en/explain.html`

R34 Redis Lua脚本执行。`https://redis.io/docs/latest/develop/programmability/eval-intro/`

R35 Redis持久化。`https://redis.io/docs/latest/operate/oss_and_stack/management/persistence/`

R36 Redis租约锁。`https://redis.io/docs/latest/develop/clients/patterns/distributed-locks/`

R37 Redis Pub/Sub。`https://redis.io/docs/latest/develop/pubsub/`

R38 Redis Stream。`https://redis.io/docs/latest/develop/data-types/streams/`

R39 RFC 9293：TCP。`https://www.rfc-editor.org/rfc/rfc9293`

R40 RFC 6455：WebSocket。`https://www.rfc-editor.org/rfc/rfc6455`

R41 Netty官方指南。`https://netty.io/wiki/user-guide-for-4.x.html`

R42 Apache RocketMQ官方文档。项目使用Remoting客户端，阅读时区分SDK与消费模式。`https://rocketmq.apache.org/docs/`

R43 CAP原始论文：Gilbert与Lynch，Brewer's conjecture and the feasibility of consistent, available, partition-tolerant web services。`https://doi.org/10.1145/564585.564601`

项目源码与事实可回查：[源码索引](D:/CodexWork/chat-system/docs/study/source-index.md)、[当前验证记录](D:/CodexWork/chat-system/docs/interview-completion.md)、[原项目题库](D:/CodexWork/chat-system/docs/interview-practice/100-questions-and-answers.md)。

