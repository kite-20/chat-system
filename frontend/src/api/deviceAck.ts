import { request, type Conversation } from './chat'
import { LocalCache, type Snapshot } from './localCache'

export interface Progress { generation: string; baselineSeq: string; ackSeq: string }
interface Delivery { progress: Progress; batchId: string; fromSeq: string; toSeq: string; messages: Snapshot['messages'] }
export interface AckState { cursor: string | null; phase: 'waiting' | 'confirming' | 'confirmed' | 'failed'; error: string }

// ACK 仅读取磁盘快照。内存里收到或显示过消息，不足以走到这个接口。
export class DeviceAck {
  readonly states = new Map<string, AckState>()
  private pending = new Map<string, Delivery>()
  private running = new Set<string>()
  private abort = new AbortController()
  constructor(private cache: LocalCache, private changed: () => void) {}
  dispose() { this.abort.abort(); this.pending.clear() }
  async confirm(c: Conversation) {
    const key = `${c.id}:${c.membershipVersion}`
    if (this.abort.signal.aborted || this.running.has(key)) return
    this.running.add(key)
    const state = this.states.get(key) || { cursor: null, phase: 'waiting', error: '' } as AckState
    this.states.set(key,state)
    const path = `conversations/${c.id}/device-sync`
    const options = { signal: this.abort.signal }
    try {
      let snapshot = await this.cache.committed(c)
      if (!snapshot?.cacheGeneration || snapshot.cursor === null) { state.phase='waiting'; return }
      const generation = snapshot.cacheGeneration
      state.phase='confirming'; state.error=''; this.changed()
      let batch = this.pending.get(key)
      if (batch && batch.progress.generation !== generation) { this.pending.delete(key); batch=undefined }
      if (!batch) {
        const progress = await request<Progress | null>(`${path}?membershipVersion=${c.membershipVersion}`,options)
        if (progress?.generation !== generation) {
          // 比较并交换；旧初始化请求不能覆盖较新的服务器代次。
          if (!(await this.cache.committed(c))?.cacheGeneration || this.abort.signal.aborted) return
          batch=await request<Delivery>(`${path}/initialize`,{...options,method:'POST',body:JSON.stringify({
            generation,expectedGeneration:progress?.generation || null,membershipVersion:c.membershipVersion,
          })})
        } else {
          state.cursor=progress.ackSeq
          if (BigInt(progress.ackSeq) >= BigInt(snapshot.cursor)) {
            // 服务端领先也不用于推进本地 cursor；原补齐器仍从本地连续位置重取。
            state.phase=progress.ackSeq===snapshot.cursor?'confirmed':'waiting'; return
          }
          batch=await request<Delivery>(`${path}/batch?generation=${generation}&membershipVersion=${c.membershipVersion}`,options)
        }
        this.pending.set(key,batch)
      }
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
    } catch (error) {
      if (!this.abort.signal.aborted) { state.phase='failed'; state.error=error instanceof Error?error.message:'设备确认失败，请重试' }
    } finally { this.running.delete(key); this.changed() }
  }
}
