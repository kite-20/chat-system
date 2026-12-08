import { chromium, expect } from '@playwright/test'
import { javaExe, evidenceDirectory } from './runtime.mjs'
import { spawn, execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, readFile, writeFile, open, rm } from 'node:fs/promises'
import { createHash, randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const frontend=fileURLToPath(new URL('../',import.meta.url)),root=path.resolve(frontend,'..'),base='http://127.0.0.1:5173'
const evidence=evidenceDirectory,env={...process.env,SPRING_PROFILES_ACTIVE:'local'}
for(const line of (await readFile(path.join(root,'.tools/database.env'),'utf8')).split(/\r?\n/)){const m=/^([A-Z_]+)=(.+)$/.exec(line);if(m)env[m[1]]=m[2]}
const compose=['compose','--env-file',path.join(root,'.tools/database.env'),'-f',path.join(root,'deploy/compose.yaml')]
const suffix=Date.now().toString(),names=['a','b','c'].map(s=>`s6c_${s}_${suffix}`),ids=[],steps=[],pageErrors=[],routeErrors=[],attempts=[],checkedAcks=[]
const headers={'X-Requested-With':'fetch','Content-Type':'application/json'},profile=path.join(root,'.tools/playwright',`stage6c-${suffix}`)
let backend,vite,browser,persistent,a1,a2,b,c,log,originals,result,direct,group,mode='normal',held=[],initialA2
const say=s=>{steps.push(s);console.log(`[通过] ${s}`)}
function sql(query){return execFileSync('docker',[...compose,'exec','-T','mysql','sh','-c','MYSQL_PWD="$MYSQL_PASSWORD" exec mysql --default-character-set=utf8mb4 -h 127.0.0.1 -u chat_app -D chat_dev --batch --skip-column-names --raw -e "$1"','sh',query],{encoding:'utf8',windowsHide:true,timeout:15000}).trim()}
const queries=[
 'SELECT id,username,nickname,password_hash,created_at FROM users ORDER BY id',
 'SELECT id,type,direct_pair_key,last_seq,group_name,owner_id,status FROM conversations ORDER BY id',
 'SELECT conversation_id,user_id,role,status,joined_seq,membership_version FROM conversation_members ORDER BY conversation_id,user_id',
 'SELECT id,conversation_id,seq,sender_id,client_message_id,payload_hash,HEX(content),created_at FROM messages ORDER BY id',
 'SELECT user_id,friend_id,created_at FROM friendships ORDER BY user_id,friend_id',
 'SELECT id,from_user_id,to_user_id,client_request_id,status,created_at,decided_at FROM friend_requests ORDER BY id',
 'SELECT id,user_id,client_device_key,name,created_at,revoked_at FROM devices ORDER BY id',
 'SELECT token_hash,user_id,device_id,browser_state_id,created_at,expires_at,revoked_at FROM login_sessions ORDER BY token_hash',
 'SELECT generation,user_id,device_id,login_id,conversation_id,membership_version,baseline_seq,ack_seq,active FROM device_sync_generations ORDER BY generation',
 'SELECT id,generation,from_seq,to_seq FROM device_sync_batches ORDER BY id',
]
const digests=()=>queries.map(q=>createHash('sha256').update(sql(q)).digest('hex'))
async function ready(url){await expect.poll(async()=>{try{return(await fetch(url,{signal:AbortSignal.timeout(1000)})).ok}catch{return false}},{timeout:45000}).toBe(true)}
async function stop(child){if(child&&child.exitCode===null&&child.signalCode===null){const done=once(child,'exit');child.kill();await done}}
const startJava=()=>spawn(javaExe,['-jar',path.join(root,'backend/target/chat-backend-0.0.1-SNAPSHOT.jar')],{cwd:root,env,stdio:['ignore',log.fd,log.fd],windowsHide:true})
const api=(ctx,url,method='GET',data)=>ctx.request.fetch(`${base}/api/${url}`,{method,headers,data})
async function me(ctx){const r=await api(ctx,'auth/me');expect(r.status()).toBe(200);return r.json()}
async function login(p,name){await p.goto(base);await p.getByLabel('账号',{exact:true}).fill(name);await p.getByLabel('密码',{exact:true}).fill('ChatDemo!2026');await p.getByRole('button',{name:'登录',exact:true}).click();await expect(p.getByRole('navigation',{name:'主导航'})).toBeVisible()}
async function selected(p,id){await p.getByRole('button',{name:'消息',exact:true}).click();await expect(p.locator(`[data-conversation-id="${id}"]`)).toBeVisible({timeout:15000});await p.locator(`[data-conversation-id="${id}"]`).click();await expect(p.getByText('实时在线',{exact:true})).toBeVisible({timeout:15000});await expect(p.locator('.sync-banner')).toHaveAttribute('data-sync-state','idle',{timeout:30000})}
async function dbRows(p,store){return p.evaluate(store=>new Promise((resolve,reject)=>{const r=indexedDB.open('chujian-cache-v1',1);r.onerror=()=>reject(r.error?.message);r.onsuccess=()=>{const db=r.result,tx=db.transaction(store),q=tx.objectStore(store).getAll();q.onsuccess=()=>resolve(q.result);tx.oncomplete=()=>db.close()}}),store)}
async function snapshot(p,id){return(await dbRows(p,'conversations')).find(s=>s.conversation.id===id)}
const rows=p=>p.locator('.message-row[data-message-id]')
const expectedIds=(id,min=0)=>sql(`SELECT id FROM messages WHERE conversation_id=${id} AND seq>=${min} ORDER BY seq`).split('\n').filter(Boolean)
async function exact(p,id,min=0){await expect.poll(async()=>JSON.stringify(await rows(p).evaluateAll(es=>es.map(e=>e.dataset.messageId)))===JSON.stringify(expectedIds(id,min)),{timeout:30000}).toBe(true)}
function server(user,id,version=1){const r=sql(`SELECT generation,baseline_seq,ack_seq FROM device_sync_generations WHERE user_id=${user.id} AND device_id='${user.deviceId}' AND login_id='${user.loginId}' AND conversation_id=${id} AND membership_version=${version} AND active=TRUE`);if(!r)return null;const[g,baseline,ack]=r.split('\t');return{generation:g,baseline,ack}}
async function confirmed(p,user,id,version=1){const last=sql(`SELECT last_seq FROM conversations WHERE id=${id}`);await expect.poll(()=>server(user,id,version)?.ack,{timeout:30000}).toBe(last);await expect.poll(async()=>(await snapshot(p,id))?.cursor,{timeout:30000}).toBe(last);return server(user,id,version)}
async function rawConnect(p,ctx){const grant=await(await api(ctx,'ws-tickets','POST')).json();return p.evaluate(ticket=>new Promise(resolve=>{const ws=new WebSocket(`ws://${location.host}/ws`);window.raw={ws,frames:[]};const timer=setTimeout(()=>resolve('TIMEOUT'),5000);ws.onopen=()=>ws.send(`CONNECT\naccept-version:1.2\nhost:localhost\nx-chat-ticket:${ticket}\n\n\0`);ws.onmessage=e=>{const t=String(e.data);window.raw.frames.push(t);if(t.startsWith('CONNECTED')){for(const q of ['ready','errors','messages','receipts'])ws.send(`SUBSCRIBE\ndestination:/user/queue/${q}\nid:${q}\n\n\0`);ws.send('SEND\ndestination:/app/chat/ready\n\n{}\0')}if(t.includes('READY')||t.startsWith('ERROR')){clearTimeout(timer);resolve(t.includes('READY')?'READY':'ERROR')}}}),grant.ticket)}
async function bulk(p,id,n,label){const before=Number(sql(`SELECT last_seq FROM conversations WHERE id=${id}`));await p.evaluate(({id,n,label})=>{for(let i=0;i<n;i++)window.raw.ws.send(`SEND\ndestination:/app/chat/send\ncontent-type:application/json\n\n${JSON.stringify({conversationId:id,clientMessageId:crypto.randomUUID(),content:`${label} ${i}`})}\0`)},{id,n,label});await expect.poll(()=>Number(sql(`SELECT last_seq FROM conversations WHERE id=${id}`)),{timeout:30000}).toBe(before+n)}
async function send(p,text){await p.getByLabel('输入消息').fill(text);await p.getByRole('button',{name:'发送',exact:true}).click();await expect(p.getByText(text,{exact:true})).toBeVisible()}
async function faults(p){
 p.on('pageerror',e=>pageErrors.push(e.message))
 await p.addInitScript(()=>{const put=IDBObjectStore.prototype.put;IDBObjectStore.prototype.put=function(...args){const r=put.apply(this,args);if(window.abortCacheWrites&&this.name==='conversations'){window.actualAborts=(window.actualAborts||0)+1;this.transaction.abort()}return r}})
 await p.route('**/device-sync/ack',async route=>{
  try {
  const body=route.request().postDataJSON(),id=/conversations\/(\d+)/.exec(route.request().url())[1]
  attempts.push({...body,id})
  // 路由拦截发生在Java收到请求之前，检查本地事务已可读。
  const s=await snapshot(p,id),range=sql(`SELECT from_seq,to_seq FROM device_sync_batches WHERE id='${body.batchId}'`).split('\t')
  expect(s?.cacheGeneration).toBe(body.generation);expect(BigInt(s.cursor)>=BigInt(body.throughSeq)).toBe(true)
  const disk=s.messages.filter(m=>BigInt(m.seq)>BigInt(range[0])&&BigInt(m.seq)<=BigInt(range[1])).map(m=>m.id)
  const db=sql(`SELECT id FROM messages WHERE conversation_id=${id} AND seq>${range[0]} AND seq<=${range[1]} ORDER BY seq`).split('\n').filter(Boolean)
  expect(disk).toEqual(db);checkedAcks.push({id,throughSeq:body.throughSeq,batchId:body.batchId})
  if(mode==='drop-request'){await route.abort('internetdisconnected');return}
  if(mode==='hold-before'){held.push({route,body,id});return}
  if(mode==='drop-response'){const r=await route.fetch();expect(r.status()).toBe(200);mode='drop-request';await route.abort('connectionreset');return}
  if(mode==='hold-response'){const response=await route.fetch();expect(response.status()).toBe(200);held.push({route,body,id,response});return}
  await route.continue()
  } catch(error) {
    // 导航会取消尚未读取磁盘的请求；该请求必须中止，不能因此发给Java。
    if(!/Execution context was destroyed|Target.*closed|page.*closed|Route.*handled/i.test(String(error))) routeErrors.push(String(error))
    await route.abort().catch(()=>{})
  }
 })
}
async function reopen(){persistent=await chromium.launchPersistentContext(profile,{headless:true,channel:'msedge',viewport:{width:1440,height:960},locale:'zh-CN'});a2=persistent.pages()[0]||await persistent.newPage();await faults(a2)}
async function release(expected){for(const item of held.splice(0)){const response=item.response||await item.route.fetch();if(expected)expect(response.status()).toBe(expected);await item.route.fulfill({response}).catch(()=>{})}}
try{
 for(const url of[base,'http://127.0.0.1:8080/api/health']){let active=false;try{await fetch(url);active=true}catch{}if(active)throw new Error('先停止开发服务，8080/5173必须空闲')}
 await mkdir(evidence,{recursive:true});log=await open(path.join(root,'.tools/stage6c-services.log'),'w');backend=startJava();vite=spawn(process.execPath,[path.join(frontend,'node_modules/vite/bin/vite.js')],{cwd:frontend,env,stdio:['ignore',log.fd,log.fd],windowsHide:true});await Promise.all([ready(base),ready('http://127.0.0.1:8080/api/health')]);originals=digests()
 for(const name of names){sql(`INSERT INTO users(username,password_hash,nickname) SELECT '${name}',password_hash,'ACK验收' FROM users WHERE username='alice'`);ids.push(sql(`SELECT id FROM users WHERE username='${name}'`))}
 sql(`INSERT INTO friendships(user_id,friend_id) VALUES(${ids[0]},${ids[1]}),(${ids[1]},${ids[0]})`)
 browser=await chromium.launch({headless:true,channel:'msedge'});const[ca1,cb,cc]=await Promise.all([0,1,2].map(()=>browser.newContext({viewport:{width:1440,height:960},locale:'zh-CN'})));[a1,b,c]=await Promise.all([ca1.newPage(),cb.newPage(),cc.newPage()]);for(const p of[a1,b,c])p.on('pageerror',e=>pageErrors.push(e.message))
 await reopen();await Promise.all([login(a1,names[0]),login(a2,names[0]),login(b,names[1]),login(c,names[2])]);initialA2=await me(persistent);const userA1=await me(ca1)
 direct=(await(await api(ca1,`friends/${ids[1]}/conversation`,'POST')).json()).id;group=(await(await api(cb,'groups','POST',{name:`ACK群${suffix}`,memberIds:[ids[0]],clientRequestId:randomUUID()})).json()).id
 await Promise.all([a1,a2,b].map(p=>p.reload()));await Promise.all([a1,a2,b].map(p=>selected(p,direct)))
 const sender=await cb.newPage();await sender.goto(`${base}/health`);expect(await rawConnect(sender,cb)).toBe('READY')
 await bulk(sender,direct,65,'初始单聊');await bulk(sender,group,65,'初始群聊');await exact(a2,direct);await confirmed(a2,initialA2,direct);await confirmed(a2,initialA2,group)
 const originalDirect=await snapshot(a2,direct),originalGroup=await snapshot(a2,group);expect(originalDirect.messages).toHaveLength(65);expect(checkedAcks.length).toBeGreaterThan(0)
 say('A1/A2/B隔离登录；单聊与群聊真实保存65条；每个被拦截ACK之前均逐条核对IndexedDB已提交消息及连续位置；MySQL设备进度分别保存')
 await persistent.close();persistent=undefined;await bulk(sender,direct,125,'关闭A2单聊');await bulk(sender,group,125,'关闭A2群聊');expect(server(initialA2,direct).ack).toBe('65');expect(server(initialA2,group).ack).toBe('65');await confirmed(a1,userA1,direct)
 await reopen();await a2.goto(base);await selected(a2,direct);await exact(a2,direct);await confirmed(a2,initialA2,direct);await selected(a2,group);await exact(a2,group);await confirmed(a2,initialA2,group)
 expect((await me(persistent)).loginId).toBe(initialA2.loginId);expect((await snapshot(a2,direct)).cacheGeneration).toBe(originalDirect.cacheGeneration);expect((await snapshot(a2,group)).cacheGeneration).toBe(originalGroup.cacheGeneration)
 say('实际关闭A2持久配置文件，A1在线；单聊和非当前群各新增125条；A1确认不能推进A2，重开原代次65→190分批补齐，190条ID/顺序与SQL一致，ACK到190')
 await selected(a2,direct);await a2.evaluate(()=>window.abortCacheWrites=true);await bulk(sender,direct,3,'事务中止');await exact(a2,direct);await expect(a2.locator('.cache-banner')).toHaveAttribute('data-cache-state','failed');expect(await a2.evaluate(()=>window.actualAborts)).toBeGreaterThan(0)
 expect((await snapshot(a2,direct)).cursor).toBe('190');expect(server(initialA2,direct).ack).toBe('190')
 await a2.reload();await selected(a2,direct);await exact(a2,direct);await confirmed(a2,initialA2,direct)
 say('真实IDBTransaction.abort后内存193但磁盘与服务端ACK仍190；恢复刷新从190补齐，三条均真实落盘再确认193')
 mode='drop-request';const startLost=attempts.length;await bulk(sender,direct,1,'丢ACK请求');await expect(a2.locator('.ack-banner')).toHaveAttribute('data-ack-state','failed',{timeout:15000});expect((await snapshot(a2,direct)).cursor).toBe('194');expect(server(initialA2,direct).ack).toBe('193');const lost=attempts.slice(startLost).find(x=>x.id===direct&&x.throughSeq==='194');expect(lost).toBeTruthy()
 mode='normal';const manualRequestRetryClicked=await a2.evaluate(()=>{const button=document.querySelector('.ack-banner button');button?.click();return!!button});await confirmed(a2,initialA2,direct);expect(attempts.filter(x=>x.batchId===lost.batchId).length).toBeGreaterThanOrEqual(2)
 say('在Java之前实际丢弃ACK请求：本地194、MySQL193；恢复网络后原batchId重试到194，自动重试与手动入口并存')
 const responseStart=attempts.length;mode='drop-response';await bulk(sender,direct,1,'丢ACK成功响应');await expect(a2.locator('.ack-banner')).toHaveAttribute('data-ack-state','failed',{timeout:15000});expect(server(initialA2,direct).ack).toBe('195');const lostResponse=attempts.slice(responseStart).find(x=>x.id===direct&&x.throughSeq==='195');expect(lostResponse).toBeTruthy()
 mode='normal';const manualResponseRetryClicked=await a2.evaluate(()=>{const button=document.querySelector('.ack-banner button');button?.click();return!!button});await expect(a2.locator('.ack-banner')).toHaveAttribute('data-ack-state','confirmed',{timeout:15000});expect(attempts.filter(x=>x.batchId===lostResponse.batchId).length).toBeGreaterThanOrEqual(2)
 say('Java已提交195后实际吞掉HTTP响应；页面失败但数据库195；相同批次重试成功且进度不重复、不倒退')
 const prefix=`conversations/${direct}/device-sync`,valid={generation:lostResponse.generation,batchId:lostResponse.batchId,membershipVersion:'1',throughSeq:'195'}
 expect((await api(persistent,`${prefix}/ack`,'POST',{...valid,throughSeq:'999999'})).status()).toBe(400)
 expect((await api(persistent,`${prefix}/ack`,'POST',{...valid,throughSeq:'194'})).status()).toBe(400)
 expect((await api(persistent,`${prefix}/ack`,'POST',{...valid,batchId:randomUUID()})).status()).toBe(400)
 for(const ctx of[ca1,cb])expect((await api(ctx,`${prefix}/ack`,'POST',valid)).status()).toBe(409)
 expect((await api(cc,`${prefix}/ack`,'POST',valid)).status()).toBe(404)
 expect((await api(persistent,`conversations/${group}/device-sync/ack`,'POST',valid)).status()).toBe(409)
 const older=attempts.find(x=>x.id===direct&&Number(x.throughSeq)<195);expect((await api(persistent,`${prefix}/ack`,'POST',older)).status()).toBe(200)
 await Promise.all([0,1,2,3,4].map(async()=>expect((await api(persistent,`${prefix}/ack`,'POST',valid)).status()).toBe(200)));expect(server(initialA2,direct).ack).toBe('195')
 say('重复/并发5次/迟到较小有效批次不倒退；伪造较小或超范围结束号、未知批次400；跨用户/设备/会话409或404，C非成员拒绝')
 const beforeRestart=server(initialA2,direct);await stop(backend);backend=startJava();await ready('http://127.0.0.1:8080/api/health');expect(server(initialA2,direct)).toEqual(beforeRestart);await a2.reload();await selected(a2,direct);await exact(a2,direct);await confirmed(a2,initialA2,direct);await sender.reload();expect(await rawConnect(sender,cb)).toBe('READY')
 say('真实停止并重启Java，MySQL代次及ACK195原值保留；有效Cookie与原缓存恢复，连接及补齐恢复')
 let tab=await persistent.newPage();await faults(tab);await tab.goto(base);await selected(tab,direct)
 await Promise.all([send(a2,'并发标签甲'),send(tab,'并发标签乙')]);await exact(a2,direct);await exact(tab,direct);await confirmed(a2,initialA2,direct);expect(server(initialA2,direct).generation).toBe(originalDirect.cacheGeneration)
 say('同设备两普通标签并发保存/ACK，两条消息与SQL相同，使用同一代次且确认单调')
 // 旧标签在Java之前持有ACK；仅清除IndexedDB，Cookie保持。
 mode='hold-before';await bulk(sender,direct,1,'旧代次迟到');await expect.poll(()=>held.length).toBeGreaterThan(0);const stale=held[0].body,oldState=server(initialA2,direct)
 await a2.goto(`${base}/health`);await a2.evaluate(()=>new Promise((resolve,reject)=>{const r=indexedDB.deleteDatabase('chujian-cache-v1');r.onsuccess=()=>resolve();r.onerror=()=>reject(r.error);r.onblocked=()=>{}}));mode='normal';await a2.goto(base);await selected(a2,direct)
 await confirmed(a2,initialA2,direct);const freshState=server(initialA2,direct);expect(freshState.generation).not.toBe(oldState.generation);expect((await me(persistent)).loginId).toBe(initialA2.loginId);expect(await rows(a2).count()).toBe(50);await release(409)
 expect((await api(persistent,`${prefix}/ack`,'POST',stale)).status()).toBe(409)
 expect((await api(persistent,`${prefix}/initialize`,'POST',{generation:oldState.generation,expectedGeneration:freshState.generation,membershipVersion:1})).status()).toBe(409)
 expect((await api(persistent,`${prefix}/initialize`,'POST',{generation:randomUUID(),expectedGeneration:oldState.generation,membershipVersion:1})).status()).toBe(409)
 expect(server(initialA2,direct).generation).toBe(freshState.generation);await tab.close()
 say('保留原Cookie/登录，仅deleteDatabase清除IndexedDB；新代次最新50条基线，未沿用旧ACK；旧标签迟到ACK409，旧代次复活与迟到初始化409，新代次不受影响')
 // 腐坏真实缓存，原位置不能继续。
 const corruptState=server(initialA2,direct);await a2.goto(`${base}/health`);await a2.evaluate(id=>new Promise(resolve=>{const r=indexedDB.open('chujian-cache-v1');r.onsuccess=()=>{const db=r.result,tx=db.transaction('conversations','readwrite'),s=tx.objectStore('conversations'),q=s.getAll();q.onsuccess=()=>{for(const row of q.result)if(row.conversation.id===id){row.messages=row.messages.slice(1);s.put(row)}};tx.oncomplete=()=>{db.close();resolve()}}}),direct);await a2.goto(base);await selected(a2,direct);await confirmed(a2,initialA2,direct);expect(server(initialA2,direct).generation).not.toBe(corruptState.generation);expect(await rows(a2).count()).toBe(50)
 await a2.getByRole('button',{name:'加载更早消息',exact:true}).click();await expect(rows(a2)).toHaveCount(100);const historicalAck=server(initialA2,direct).ack;await a2.reload();await selected(a2,direct);await expect(rows(a2)).toHaveCount(100);expect(server(initialA2,direct).ack).toBe(historicalAck)
 say('实际删除缓存消息造成孤立cursor，整份拒绝并轮换新代次；加载更早至100条/刷新保留，历史位置改变不倒退服务端ACK')
 // 内存降级不能建立ACK代次。
 const memory=await browser.newContext();await memory.addInitScript(()=>Object.defineProperty(window,'indexedDB',{get(){throw new DOMException('验收禁止本地缓存','SecurityError')}}));const mp=await memory.newPage();await login(mp,names[0]);await selected(mp,direct);const mu=await me(memory);await expect(mp.locator('.cache-banner')).toHaveAttribute('data-cache-state','failed');await send(mp,'内存降级消息');await expect(b.getByText('内存降级消息',{exact:true})).toBeVisible();expect(server(mu,direct)).toBeNull();await memory.close()
 say('IndexedDB实际拒绝访问：仍可向Java发送消息，页面告警，MySQL没有该设备确认代次/进度')
 // 旧群批次在成员变化后不再授权。
 await selected(a2,group);await confirmed(a2,initialA2,group);const groupState=server(initialA2,group),gb=await(await api(persistent,`conversations/${group}/device-sync/batch?generation=${groupState.generation}&membershipVersion=1`)).json(),ga={generation:groupState.generation,batchId:gb.batchId,membershipVersion:1,throughSeq:gb.toSeq}
 mode='hold-before';await bulk(sender,group,1,'移除前在途ACK');await expect.poll(()=>held.some(h=>h.id===group)).toBe(true)
 expect((await api(cb,`groups/${group}/members/${ids[0]}`,'DELETE')).status()).toBe(204);mode='normal';await release(404);expect((await api(persistent,`conversations/${group}/device-sync/ack`,'POST',ga)).status()).toBe(404);expect((await api(persistent,`conversations/${group}/sync?afterSeq=0&membershipVersion=1`)).status()).toBe(404)
 await bulk(sender,group,2,'退出期间');expect((await api(cb,`groups/${group}/members`,'POST',{userId:ids[0]})).status()).toBe(200);await bulk(sender,group,2,'重入新范围');await a2.reload();await selected(a2,group);await exact(a2,group,194);await confirmed(a2,initialA2,group,2)
 expect((await api(persistent,`conversations/${group}/device-sync/ack`,'POST',ga)).status()).toBe(409);expect((await api(persistent,`conversations/${group}/device-sync/batch?generation=${groupState.generation}&membershipVersion=2`)).status()).toBe(409)
 const joinedState=server(initialA2,group,2),joinedBatch=await(await api(persistent,`conversations/${group}/device-sync/batch?generation=${joinedState.generation}&membershipVersion=2`)).json();expect((await api(cb,`groups/${group}/dissolve`,'POST')).status()).toBe(204);expect((await api(persistent,`conversations/${group}/device-sync/ack`,'POST',{generation:joinedState.generation,batchId:joinedBatch.batchId,membershipVersion:2,throughSeq:joinedBatch.toSeq})).status()).toBe(404)
 say('群ACK真实在途时移除：释放旧请求404，旧补齐404；重入版本2仅新加入后消息；旧版本/旧批次409；解散后ACK404')
 // 一个标签退出，另一个在途ACK不能复活缓存。
 await selected(a2,direct);tab=await persistent.newPage();await faults(tab);await tab.goto(base);await selected(tab,direct);mode='hold-before';await bulk(sender,direct,1,'退出前在途');await expect.poll(()=>held.length).toBeGreaterThan(0)
 const oldLogin=await me(persistent);await tab.getByRole('button',{name:'退出登录',exact:true}).click();await expect(a2.getByRole('button',{name:'登录',exact:true})).toBeVisible({timeout:15000});mode='normal';await release(401);expect((await dbRows(a2,'conversations')).filter(s=>s.scope.endsWith(oldLogin.loginId))).toHaveLength(0);await tab.close()
 await login(a2,names[0]);await selected(a2,direct);let relog=await me(persistent);await confirmed(a2,relog,direct);expect(relog.loginId).not.toBe(oldLogin.loginId);expect(server(relog,direct).generation).not.toBe(server(oldLogin,direct).generation)
 say('同设备一个标签退出：另一个返回登录，Java之前挂起的旧ACK释放401，缓存不复活；新登录建立独立代次/最新页，不复用旧范围')
 tab=await persistent.newPage();await faults(tab);await tab.goto(base);await selected(tab,direct);mode='hold-response';await bulk(sender,direct,1,'已提交ACK的迟到响应');await expect.poll(()=>held.length).toBeGreaterThan(0);const lateLogin=relog
 await tab.getByRole('button',{name:'退出登录',exact:true}).click();await expect(a2.getByRole('button',{name:'登录',exact:true})).toBeVisible({timeout:15000});mode='normal';await release(200);expect((await dbRows(a2,'conversations')).filter(s=>s.scope.endsWith(lateLogin.loginId))).toHaveLength(0);await expect(a2.getByRole('button',{name:'登录',exact:true})).toBeVisible();await tab.close()
 await login(a2,names[0]);await selected(a2,direct);relog=await me(persistent);await confirmed(a2,relog,direct)
 say('实际挂起已经提交成功的ACK响应至跨标签退出后再释放200；旧成功响应不能恢复界面、游标或已清理缓存')
 const beforeRevoke=server(relog,direct),batchBefore=await(await api(persistent,`${prefix}/batch?generation=${beforeRevoke.generation}&membershipVersion=1`)).json(),oldCookie=await persistent.cookies(),ticket=await(await api(persistent,'ws-tickets','POST')).json();mode='hold-before';await bulk(sender,direct,1,'设备撤销前');await expect.poll(()=>held.length).toBeGreaterThan(0)
 expect((await api(ca1,`devices/${relog.deviceId}/revoke`,'POST')).status()).toBe(204);mode='normal';await release(401);await expect(a2.getByRole('button',{name:'登录',exact:true})).toBeVisible({timeout:15000})
 const staleContext=await browser.newContext();await staleContext.addCookies(oldCookie);expect((await api(staleContext,`${prefix}/ack`,'POST',{generation:beforeRevoke.generation,batchId:batchBefore.batchId,membershipVersion:1,throughSeq:batchBefore.toSeq})).status()).toBe(401);expect((await api(staleContext,`conversations/${direct}/sync?afterSeq=0&membershipVersion=1`)).status()).toBe(401);expect(ticket.ticket).toBeTruthy();await staleContext.close()
 await selected(a1,direct);await send(a1,'撤销A2后继续聊天');await expect(b.getByText('撤销A2后继续聊天',{exact:true})).toBeVisible()
 say('退出指定A2设备后旧Cookie、旧在途ACK及补齐401，识别后清缓存/返回登录；A1/B仍能聊天（旧票据和保留OPEN连接由Stage6A回归另测）')
 await login(a2,names[0]);await selected(a2,direct);await confirmed(a2,await me(persistent),direct);await a2.screenshot({path:path.join(evidence,'stage6c-desktop.png'),fullPage:true});await a2.setViewportSize({width:390,height:844});expect(await a2.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);await a2.screenshot({path:path.join(evidence,'stage6c-mobile.png'),fullPage:true});expect(pageErrors).toEqual([])
 expect(routeErrors).toEqual([])
 result={passed:true,checkedAt:new Date().toISOString(),steps,offlineMessagesPerConversation:125,ackAttempts:attempts.length,ackDiskChecks:checkedAcks.length,pageErrors,routeErrors,manualRequestRetryClicked,manualResponseRetryClicked,legacyDataUnchanged:true,temporaryMessages:Number(sql(`SELECT COUNT(*) FROM messages WHERE conversation_id IN (${direct},${group})`)),originalDemoMessagesAdded:0,lostRequestBatchRetried:lost.batchId,lostResponseBatchRetried:lostResponse.batchId}
}catch(error){await a2?.screenshot({path:path.join(root,'.tools/stage6c-failure.png'),fullPage:true}).catch(()=>{});console.log(JSON.stringify({steps,pageErrors,held:held.length,attempts:attempts.slice(-8)},null,2));throw error}
finally{
 mode='normal';for(const item of held.splice(0))await item.route.abort().catch(()=>{});await persistent?.close();await browser?.close();await Promise.all([stop(backend),stop(vite)]);await log?.close()
 if(ids.length){const all=ids.join(','),convs=sql(`SELECT DISTINCT conversation_id FROM conversation_members WHERE user_id IN (${all})`).split('\n').filter(Boolean);for(const id of convs)sql(`DELETE FROM messages WHERE conversation_id=${id};DELETE FROM conversation_members WHERE conversation_id=${id};DELETE FROM conversations WHERE id=${id}`);sql(`DELETE FROM friendships WHERE user_id IN (${all}) OR friend_id IN (${all});DELETE FROM friend_requests WHERE from_user_id IN (${all}) OR to_user_id IN (${all});DELETE FROM websocket_tickets WHERE user_id IN (${all});DELETE FROM login_sessions WHERE user_id IN (${all});DELETE FROM users WHERE id IN (${all})`)}
 if(originals)expect(digests()).toEqual(originals)
 if(path.dirname(profile)===path.join(root,'.tools/playwright')&&path.basename(profile)===`stage6c-${suffix}`)await rm(profile,{recursive:true,force:true,maxRetries:4,retryDelay:200})
 if(result){await writeFile(path.join(evidence,'stage6c-result.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result,null,2))}
}
