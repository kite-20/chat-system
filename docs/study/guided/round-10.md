# 第10轮：收到105，为何同步位置仍然只能是100

前置：第02、04、06、09轮。建议分三次学习，共4—6小时。第一次读补齐，第二次读磁盘快照，第三次读ACK；不要把所有状态一次背下。

## 本轮目标

解释内存连续cursor、磁盘durableCursor和服务端ackSeq；走通固定上界分页、IndexedDB事务和批次确认；知道换账号、重入群、缓存重建为什么要隔离代次。

## 先补这几个概念

前端不只是显示字符串。WebSocket可能重复、乱序或断线，HTTP返回也可能落后于页面切换。必须区分“曾经见过的最大序号”与“从已知基线起没有缺口的位置”。

Promise/await表示异步操作完成，不自动说明数据库提交。IndexedDB单个put成功与整个事务complete不同；本项目只在事务complete时兑现保存Promise，再推进持久化确认。

缓存范围由用户、设备、登录、会话、成员版本划分；generation表示某次缓存内容的生命周期。删除或重建磁盘缓存不能继续冒用旧代次的确认进度。

先记三个位置：

| 位置 | 所属位置 | 什么时候能推进 |
| --- | --- | --- |
| cursor | ConversationSync内存 | 从基线开始连续收齐 |
| durableCursor | 页面记录的本地保存结果 | IndexedDB事务提交成功 |
| ackSeq | 服务端设备协议 | 确认本代次已发放且衔接的批次 |

ACK是设备协议，不是用户已读，也不是服务器能远程证明恶意客户端真的写了物理磁盘。

## 源码带读

### 停靠点1：先在页面找到三部分怎样串起来

<!-- source-begin {"file":"frontend/src/views/ChatView.vue","start":"function saveCache(cache: ConversationCache)","lines":23} -->
[打开 ChatView.vue 第 72 行](D:/CodexWork/chat-system/frontend/src/views/ChatView.vue:72)。以下为当前源码原文节选；看不全的方法请在源文件继续读，摘录不作为独立可编译代码。

```vue
function saveCache(cache: ConversationCache) {
  if (!cacheReady || disposed || cache.cursor === null || cache.baselineSeq === null || saveQueued.has(cache)) return
  saveQueued.add(cache)
  queueMicrotask(() => {
    if (disposed || !synchronizer.current(cache)) { saveQueued.delete(cache); return }
    const version = cacheVersion(cache)
    if (savedVersions.get(cache.conversation.id) === version) { saveQueued.delete(cache); return }
    savedVersions.set(cache.conversation.id, version)
    // Keep one write in flight; arrivals during it are covered by the next latest snapshot.
    void localCache.saveSnapshot({ conversation: cache.conversation, messages: cache.messages, baselineSeq: cache.baselineSeq,
      cursor: cache.cursor, nextBeforeSeq: cache.nextBeforeSeq, hasMore: cache.hasMore }).then(cursor => {
        if (!disposed && synchronizer.current(cache) && cursor !== null) { cache.durableCursor = cursor; syncRevision.value++; void deviceAck.confirm(cache.conversation) }
        else if (cursor === null) savedVersions.delete(cache.conversation.id)
      }).finally(() => {
        saveQueued.delete(cache)
        if (!disposed && synchronizer.current(cache) && cacheVersion(cache) !== version) saveCache(cache)
      })
  })
}
async function retryLocalSave() {
  storageWarning.value = ''; savedVersions.clear()
  // 初始化在存储重新可用后补建范围/权限；不以旧磁盘内容覆盖正在使用的内存。
  await localCache.reconcile(conversations.value)
```
<!-- source-end -->

cache变化后合并微任务保存，一次写进行时不同时无限追加相同快照；写入期间又来消息，finally检查版本变化再保存最新快照。saveSnapshot成功返回cursor，页面更新durableCursor，然后deviceAck.confirm。

先别追所有Vue模板。`ref`让页面状态可响应更新，computed派生展示，生命周期清理关闭定时器和连接；真正可靠语义在下列三个API类中。

### 停靠点2：merge为什么不能直接取最大seq

<!-- source-begin {"file":"frontend/src/api/conversationSync.ts","start":"  merge(cache: ConversationCache, incoming: ChatMessage[])","lines":22} -->
[打开 conversationSync.ts 第 66 行](D:/CodexWork/chat-system/frontend/src/api/conversationSync.ts:66)。以下为当前源码原文节选；看不全的方法请在源文件继续读，摘录不作为独立可编译代码。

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
  async sync(cache: ConversationCache) {
    if (!this.current(cache) || cache.run) return
    const run = new AbortController()
```
<!-- source-end -->

Map按id合并，避免MQ重复造成重复气泡；过滤会话和本次joinedSeq；用BigInt排序。随后构造已有seq集合，从当前cursor反复查next+1，遇到缺口就停。收到105只能作为“更远有消息”的线索，不能证明101—104齐了。

baselineSeq表示有意下载范围的起点前一位。向上加载旧历史可扩大覆盖范围，但正常同步位置不能倒退。

### 停靠点3：首次进入和断线补齐不同

<!-- source-begin {"file":"frontend/src/api/conversationSync.ts","start":"      if (cache.cursor === null)","lines":30} -->
[打开 conversationSync.ts 第 91 行](D:/CodexWork/chat-system/frontend/src/api/conversationSync.ts:91)。以下为当前源码原文节选；看不全的方法请在源文件继续读，摘录不作为独立可编译代码。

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
      let upper: string | undefined
      do {
        const page = await syncMessages(cache.conversation.id, cache.cursor!, cache.conversation.membershipVersion, upper, run.signal)
        if (!valid()) return
        if (page.membershipVersion !== cache.conversation.membershipVersion) throw new Error('成员身份已变化')
        upper = page.throughSeq
        this.merge(cache, page.messages)
        if (BigInt(page.nextAfterSeq) > BigInt(cache.cursor!)) throw new Error('消息序号存在缺口，已保留同步位置，请重试补齐')
        if (BigInt(cache.cursor!) >= BigInt(upper)) {
          // 若实时消息已经提示更远的缺口，再捕获一轮上界。
          if (cache.messages.some(m => BigInt(m.seq) > BigInt(cache.cursor!))) { upper = undefined; continue }
          break
        }
        if (!page.hasMore) throw new Error('补齐未到达上界，请重试')
      } while (valid())
```
<!-- source-end -->

首次无cursor时取最新50条，用同一HTTP事务的snapshotSeq建立基线，不强制下载群成立以来全部历史；更早范围是有意未下载，向上分页另取。

断线补齐从当前连续cursor向后取。第一次响应捕获throughSeq，后续沿用固定上界；期间新消息再来，不会让这一轮无限追着尾巴跑。每次await之后用valid判断对象、任务和取消状态，避免旧响应写回新会话。

跟到后端[ChatService.sync](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/chat/ChatService.java)：每页锁会话并重新查成员，要求membershipVersion一致、游标合法，返回固定上界和limit+1判断hasMore。不能只在第一页鉴权。

### 停靠点4：本地成功的边界是事务complete

<!-- source-begin {"file":"frontend/src/api/localCache.ts","start":"async function transaction<T>","lines":14} -->
[打开 localCache.ts 第 58 行](D:/CodexWork/chat-system/frontend/src/api/localCache.ts:58)。以下为当前源码原文节选；看不全的方法请在源文件继续读，摘录不作为独立可编译代码。

```typescript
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

type CacheEvent = { type: 'logout' | 'permissions'; scope?: string; loginId?: string }
```
<!-- source-end -->

四个store一起进入readwrite事务并请求strict durability。body只是安排操作、设置结果，resolve位于tx.oncomplete；abort统一拒绝。strict是浏览器的耐久性请求，仍受支持情况和平台限制，不能承诺任何硬件故障都绝不丢缓存。

scopes/grants参与同事务，让撤权、墓碑与在途写入串行化；更晚旧写看到closed/inactive后拒绝。公开范围编号只隔离缓存，不能当服务端权限凭据。

### 停靠点5：消息和cursor为什么必须一起存

<!-- source-begin {"file":"frontend/src/api/localCache.ts","start":"            const old = request.result as Saved | undefined","lines":18} -->
[打开 localCache.ts 第 246 行](D:/CodexWork/chat-system/frontend/src/api/localCache.ts:246)。以下为当前源码原文节选；看不全的方法请在源文件继续读，摘录不作为独立可编译代码。

```typescript
            const old = request.result as Saved | undefined
            const usable = old && validSnapshot(old, { ...c, lastSeq: BigInt(old.cursor!) > BigInt(c.lastSeq) ? old.cursor! : c.lastSeq }) ? old : undefined
            const messages = new Map((usable?.messages || []).map(m => [m.id, m]))
            for (const message of incoming.messages) messages.set(message.id, message)
            incoming.messages = [...messages.values()].sort((a,b) => BigInt(a.seq) < BigInt(b.seq) ? -1 : 1)
            if (usable && BigInt(usable.baselineSeq!) < BigInt(incoming.baselineSeq!)) incoming.baselineSeq = usable.baselineSeq
            incoming.cursor = continuous(incoming.messages, incoming.baselineSeq!)
            if (usable && (!usable.hasMore || (usable.nextBeforeSeq && incoming.nextBeforeSeq && BigInt(usable.nextBeforeSeq) < BigInt(incoming.nextBeforeSeq)))) {
              incoming.hasMore = usable.hasMore; incoming.nextBeforeSeq = usable.nextBeforeSeq
            }
            // 一条记录含消息和连续游标；请求 success 后仍需等待事务 complete。
            if (!put(s.conversations, { ...incoming, key: id, scope: this.scope } satisfies Saved)) return
            put(s.grants,{ ...grant,hasSnapshot:true })
            for (const message of incoming.messages) if (message.senderId === this.user.id) {
              put(s.ui, { key: key(this.scope, c.id, c.membershipVersion, 'outgoing', message.clientMessageId),
                scope: this.scope, id: c.id, version: c.membershipVersion, kind: 'outgoing', value: null, settled: true } satisfies UIEntry)
            }
            done(incoming.cursor)
```
<!-- source-end -->

旧快照可用才合并，按id去重，再用continuous重新计算cursor，把消息和cursor存同条记录。若只先写cursor再写正文，中途失败就会留下“我确认有105但实际少104”的错误快照。

继续看committed：它从已提交的IndexedDB事务读，并校验连续快照与cacheGeneration。ACK不会直接信任页面内存cursor或“已经渲染过”。

### 停靠点6：设备ACK先核对本地每一条

<!-- source-begin {"file":"frontend/src/api/deviceAck.ts","start":"        snapshot=await this.cache.committed(c)","lines":20} -->
[打开 deviceAck.ts 第 50 行](D:/CodexWork/chat-system/frontend/src/api/deviceAck.ts:50)。以下为当前源码原文节选；看不全的方法请在源文件继续读，摘录不作为独立可编译代码。

```typescript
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
    } catch (error) {
      if (!this.abort.signal.aborted) { state.phase='failed'; state.error=error instanceof Error?error.message:'设备确认失败，请重试' }
    } finally { this.running.delete(key); this.changed() }
```
<!-- source-end -->

重新读已提交快照，确认代次没变；用seq→messageId映射逐条核对批次，批次toSeq不能超过本地连续cursor；符合才提交generation/batchId/version/throughSeq。响应丢失保留原批次，下次沿用编号，避免直接跳下一批。

向上读confirm：若服务器ack领先本地，不用它推进本地cursor；缓存丢了仍要重新取数据。否则“服务器记得确认过”会被误当成“这个浏览器磁盘现在仍有数据”。

### 停靠点7：服务器不让客户端任意报大数

<!-- source-begin {"file":"java/chat/DeviceSyncService.java","start":"    public Delivery initialize(","lines":18} -->
[打开 DeviceSyncService.java 第 43 行](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/chat/DeviceSyncService.java:43)。以下为当前源码原文节选；看不全的方法请在源文件继续读，摘录不作为独立可编译代码。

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
<!-- source-end -->

context先锁有效登录、会话并检查当前成员版本。初始化使用generation与expectedGeneration比较，旧初始化不能覆盖新的代次；基线从服务端最新50条决定，客户端不能直接说“我已经到一百万”。

<!-- source-begin {"file":"java/chat/DeviceSyncService.java","start":"    public Progress ack(","lines":11} -->
[打开 DeviceSyncService.java 第 72 行](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/chat/DeviceSyncService.java:72)。以下为当前源码原文节选；看不全的方法请在源文件继续读，摘录不作为独立可编译代码。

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
    private ChatException error(HttpStatus status,String code,String message) { return new ChatException(status,code,message); }
```
<!-- source-end -->

require限定当前设备/登录/会话/成员代次；batch必须属于它、throughSeq准确匹配、fromSeq能衔接既有ack。Mapper使用GREATEST防进度回退。服务器只承认发放过的批次范围，不等于能察觉一个恶意客户端假装本地已保存。

## 手算一遍

从基线100开始，内存/磁盘/服务器都100：

| 事件 | 内存cursor | durableCursor | ackSeq |
| --- | --- | --- | --- |
| 实时收到105 | 100 | 100 | 100 |
| 收到101、102 | 102 | 100 | 100 |
| IndexedDB写102的事务中止 | 102 | 100 | 100 |
| 补齐103、104，已有105 | 105 | 100 | 100 |
| 保存完整快照事务complete | 105 | 105 | 100 |
| 确认已发放的100→105批次 | 105 | 105 | 105 |

分页例：断线cursor=100，服务器当前160，第一页返回101—150，throughSeq=160。期间又发161—170，第二页仍只补151—160；完成后下一轮再取161—170。这样每轮能结束。

首次只有最新50条：会话当前200，首屏151—200，baseline=150，cursor=200。这里不代表本地保存了1—200，报告时必须说明基线。

## 动手练习

1. 不运行环境，手写上表，再用merge的while逐步验证。额外加“重复收到102”“收到另一会话999”“低于joinedSeq”三种输入，说明被忽略或去重原因。
2. 画三条泳道：WebSocket/HTTP→内存；IndexedDB事务→complete；HTTP设备协议→ackSeq。标任何失败后哪些位置不能推进。
3. 定向选择`SyncIntegrationTest,DeviceAckIntegrationTest`，先Preview后执行。重点看固定上界、重新入群旧版本拒绝、旧代次初始化冲突、未发放范围不能确认。
4. 运行当前`test:cluster-ui`并观察对应报告。它验证当前UI流程；具体IndexedDB失败/跨标签竞态不能仅凭这一个入口宣称全部覆盖，检查报告列出的用例。
5. 自己做一次浏览器断线恢复：记录断线前连续位置，断线期间从另端发送，恢复后确认无重复气泡且缺口补齐。不要清空整个浏览器数据再称“原缓存恢复成功”。
6. 扩展阅读localCache的reconcile/retire/guard，以及ChatView卸载清理；给“换账号”“重入群”“另一个标签重建缓存”各画旧请求被拒绝的位置。历史stage脚本只读辅助，不直接混用当前集群环境运行。

预期：内存先到、磁盘后到、ACK最后到；失败保留可重试状态。若消息显示正常但ACK waiting，先查已提交快照、代次、批次逐条匹配，而不是直接把服务端ack改大。

<!-- tests-begin {"tests":"SyncIntegrationTest,DeviceAckIntegrationTest"} -->
### 本轮定向测试命令

先预览，再实际执行；两个命令按顺序分别运行。Preview不会启动服务或执行测试，实际命令会使用隔离测试库并留下报告。范围与断言按上文解释。

```powershell
Set-Location 'D:\CodexWork\chat-system'
powershell -NoProfile -ExecutionPolicy Bypass -File .\docs\study\tools\run-focused-tests.ps1 -Tests "SyncIntegrationTest,DeviceAckIntegrationTest" -Preview
```

预览路径与选择正确后运行：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\docs\study\tools\run-focused-tests.ps1 -Tests "SyncIntegrationTest,DeviceAckIntegrationTest"
```

本次结果查看命令最后打印的Evidence目录，读取其中run.json与Surefire报告。没有实际运行成功时，在进度中写“待实操”。
<!-- tests-end -->

## 闭卷检查

三游标手算正确后再回答。

1. 收到105为何不能把cursor从100直接改105？
2. put成功为何不能马上ACK？消息与cursor为什么同事务保存？
3. membershipVersion、generation、loginId各隔离什么？
4. ACK响应丢失如何重试？服务端领先能否推进本地cursor？
5. 设备ACK是否代表人已读、磁盘永不丢数据或恶意客户端无法伪装？

## 参考答案

1. 最大seq不能跨缺口，连续cursor才能作为安全补齐起点。
2. put success不等于事务提交；同事务记录正文与cursor防止部分写入。
3. membershipVersion隔离本次入群身份，generation隔离本次缓存生命周期，loginId隔离浏览器登录。
4. ACK失败沿原批次重试；服务器领先不能代替本地丢失的数据。
5. 设备ACK不是已读，也不是端到端加密或远程磁盘验证；它是合作客户端遵循的持久化确认协议。

## 验收标准

- [ ] 三游标表、缺口与固定上界演算全对。
- [ ] 能定位Promise在何时resolve、ACK实际从哪读数据。
- [ ] 能解释首屏基线与全部历史的区别。
- [ ] 有同步/ACK测试及自己的断线恢复证据，清楚哪些缓存故障未实测。
- [ ] 能解释旧版本/旧代次/旧登录响应为何不能更新当前状态。

## 面试表达

“前端按消息id合并、按seq维护连续cursor，重连以固定上界补齐。消息和游标在IndexedDB同事务提交后才确认设备批次；成员版本、登录范围和缓存代次阻止旧状态复用。设备确认与用户已读分开。”

下一轮：[第11轮：限流与容量](D:/CodexWork/chat-system/docs/study/guided/round-11.md)。
