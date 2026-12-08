import { chromium, expect } from '@playwright/test'
import { javaExe, evidenceDirectory } from './runtime.mjs'
import { spawn,execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdir,readFile,writeFile,open,rm,rename } from 'node:fs/promises'
import { createHash,randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import path from 'node:path'


const frontend=fileURLToPath(new URL('../',import.meta.url)),root=path.resolve(frontend,'..'),base='http://127.0.0.1:5173',suffix=Date.now().toString()
const evidence=evidenceDirectory,env={...process.env,SPRING_PROFILES_ACTIVE:'local'}
for(const line of(await readFile(path.join(root,'.tools/database.env'),'utf8')).split(/\r?\n/)){const m=/^([A-Z_]+)=(.+)$/.exec(line);if(m)env[m[1]]=m[2]}
const compose=['compose','--env-file',path.join(root,'.tools/database.env'),'-f',path.join(root,'deploy/compose.yaml')]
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
 'SELECT id,message_id,status,attempts,replay_count,completed_at FROM outbox_events ORDER BY id'
]
let legacyQueries=queries
const digests=()=>legacyQueries.map(q=>createHash('sha256').update(sql(q)).digest('hex'))
const headers={'X-Requested-With':'fetch','Content-Type':'application/json'},names=['a','b','c'].map(s=>`s7c_${s}_${suffix}`),ids=[],steps=[],errors=[],observations=[]
const faultFile=path.join(root,`.tools/stage7c-fault-${suffix}.json`),rules=[],frames=new Map(),pages=[]
let backend,vite,log,browser,a1,a2,b,c,sender,ca1,ca2,cb,cc,direct,group,originals,result,blockSync=false
const say=s=>{steps.push(s);console.log(`[通过] ${s}`)}
const api=(ctx,url,method='GET',data)=>ctx.request.fetch(`${base}/api/${url}`,{method,headers,data})
async function ready(url){await expect.poll(async()=>{try{return(await fetch(url,{signal:AbortSignal.timeout(1000)})).ok}catch{return false}},{timeout:45000}).toBe(true)}
async function stop(child){if(child&&child.exitCode===null&&child.signalCode===null){const done=once(child,'exit');child.kill();await done}}
const startJava=()=>spawn(javaExe,['-jar',path.join(root,'backend/target/chat-backend-0.0.1-SNAPSHOT.jar'),'--app.routes.ttl-ms=6000','--app.routes.renew-ms=1000',`--app.routes.node=s7c_${suffix}`,'--app.outbox.faults-enabled=true',`--app.outbox.fault-file=${faultFile}`,'--app.outbox.lease-ms=10000','--app.outbox.poll-ms=80','--app.outbox.max-attempts=10','--app.outbox.retry-base-ms=500','--app.outbox.retry-max-ms=800',`--app.mq.topic=${topic}`,`--app.mq.consumer-group=${mqGroup}`,'--app.mq.consumer-start-delay-ms=0'],{cwd:root,env,stdio:['ignore',log.fd,log.fd],windowsHide:true})
async function login(p,name){await p.goto(base);await p.getByLabel('账号',{exact:true}).fill(name);await p.getByLabel('密码',{exact:true}).fill('ChatDemo!2026');await p.getByRole('button',{name:'登录',exact:true}).click();await expect(p.getByRole('navigation',{name:'主导航'})).toBeVisible()}
async function selected(p,id){await p.getByRole('button',{name:'消息',exact:true}).click();await expect(p.locator(`[data-conversation-id="${id}"]`)).toBeVisible({timeout:15000});await p.locator(`[data-conversation-id="${id}"]`).click();await expect(p.getByText('实时在线',{exact:true})).toBeVisible({timeout:15000});if(!blockSync)await expect(p.locator('.sync-banner')).toHaveAttribute('data-sync-state','idle',{timeout:30000})}
async function monitor(p,label){frames.set(label,[]);p.on('pageerror',e=>errors.push(e.message));p.on('websocket',ws=>ws.on('framereceived',({payload})=>{const text=String(payload);if(!text.startsWith('MESSAGE'))return;try{const body=JSON.parse(text.slice(text.indexOf('\n\n')+2).replace(/\0.*$/s,''));if(body.conversationId&&body.seq)frames.get(label).push(body)}catch{}}));await p.route(/\/api\/conversations\/\d+\/(sync|messages)\?/,route=>blockSync?route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({message:'验收：阻断HTTP补齐，单独证明Outbox实时投递'})}):route.continue())}
async function raw(p,ctx){const grant=await(await api(ctx,'ws-tickets','POST')).json();return p.evaluate(ticket=>new Promise(resolve=>{const ws=new WebSocket(`ws://${location.host}/ws`);window.raw={ws,frames:[]};const timer=setTimeout(()=>resolve('TIMEOUT'),5000);ws.onopen=()=>ws.send(`CONNECT\naccept-version:1.2\nhost:localhost\nx-chat-ticket:${ticket}\n\n\0`);ws.onmessage=e=>{const t=String(e.data);window.raw.frames.push(t);if(t.startsWith('CONNECTED')){for(const q of['ready','messages','errors','receipts'])ws.send(`SUBSCRIBE\ndestination:/user/queue/${q}\nid:${q}\n\n\0`);ws.send('SEND\ndestination:/app/chat/ready\n\n{}\0')}if(t.includes('READY')||t.startsWith('ERROR')){clearTimeout(timer);resolve(t.includes('READY')?'READY':'ERROR')}}}),grant.ticket)}
async function submit(p,id,request,text){await p.evaluate(({id,request,text})=>window.raw.ws.send(`SEND\ndestination:/app/chat/send\ncontent-type:application/json\n\n${JSON.stringify({conversationId:id,clientMessageId:request,content:text})}\0`),{id,request,text})}
const event=request=>{const data=sql(`SELECT e.id,e.status,e.attempts,COALESCE(e.last_error,''),COALESCE((SELECT c.dispatched_users FROM mq_consumption_attempts c WHERE c.event_id=e.id AND c.status='RETURN_SUCCESS' ORDER BY c.id DESC LIMIT 1),-1),m.id,m.seq,e.replay_count FROM outbox_events e JOIN messages m ON m.id=e.message_id WHERE m.client_message_id='${request}'`);if(!data)return null;const[id,status,attempts,error,users,messageId,seq,replays]=data.split('\t');return{id,status,attempts:Number(attempts),error,users:Number(users),messageId,seq,replays:Number(replays)}}
async function state(request,status){await expect.poll(()=>event(request)?.status,{timeout:90000}).toBe(status);return event(request)}
const received=(label,request)=>frames.get(label).filter(m=>m.clientMessageId===request)
async function seen(labels,request,count=1){for(const label of labels)await expect.poll(()=>received(label,request).length,{timeout:90000}).toBeGreaterThanOrEqual(count)}
async function fault(id,request,mode){const at=rules.findIndex(r=>r.clientMessageId===request&&r.conversationId===id);if(at>=0)rules.splice(at,1);if(mode)rules.push({conversationId:id,clientMessageId:request,mode});const tmp=faultFile+'.tmp';await writeFile(tmp,JSON.stringify({rules}));await rename(tmp,faultFile)}
const bubble=(p,request)=>p.locator(`.message-row[data-client-message-id="${request}"]`)
const idBubble=(p,messageId)=>p.locator(`.message-row[data-message-id="${messageId}"]`)
async function uniqueUI(request,ps=[a1,a2,b]){const e=event(request);for(const p of ps)await expect(idBubble(p,e.messageId)).toHaveCount(1);expect(sql(`SELECT COUNT(*),COUNT(DISTINCT e.id) FROM messages m JOIN outbox_events e ON e.message_id=m.id WHERE m.client_message_id='${request}'`)).toBe('1\t1');return e}
async function restart(){const oldPid=backend.pid;await stop(backend);await expect.poll(async()=>{try{await fetch('http://127.0.0.1:8080/api/health');return false}catch{return true}}).toBe(true);backend=startJava();await ready('http://127.0.0.1:8080/api/health');for(const p of[a1,a2,b])await expect(p.getByText('实时在线',{exact:true})).toBeVisible({timeout:90000});observations.push({type:'actualJavaRestart',oldPid,newPid:backend.pid});}
async function confirmed(p,ctx,id,version=1){const user=await(await api(ctx,'auth/me')).json(),last=sql(`SELECT last_seq FROM conversations WHERE id=${id}`);await expect.poll(()=>sql(`SELECT ack_seq FROM device_sync_generations WHERE user_id=${user.id} AND device_id='${user.deviceId}' AND login_id='${user.loginId}' AND conversation_id=${id} AND membership_version=${version} AND active=TRUE`),{timeout:30000}).toBe(last);return{user,last}}
const topic=`Chujian7c${suffix}`,mqGroup=`Chujian7c${suffix}`
const mq=(...args)=>execFileSync('docker',['compose','-f',path.join(root,'deploy/rocketmq-compose.yaml'),'exec','-T','broker','sh','mqadmin',...args,'-n','namesrv:9876'],{encoding:'utf8',windowsHide:true,timeout:30000})
const broker=(action)=>execFileSync('docker',['compose','-f',path.join(root,'deploy/rocketmq-compose.yaml'),...action],{encoding:'utf8',windowsHide:true,timeout:45000})
const consumption=(request,status)=>sql(`SELECT COUNT(*) FROM mq_consumption_attempts c JOIN outbox_events e ON c.event_id=e.id JOIN messages m ON m.id=e.message_id WHERE m.client_message_id='${request}' AND c.status='${status}'`)
async function consumed(request,status='RETURN_SUCCESS'){await expect.poll(()=>Number(consumption(request,status)),{timeout:90000}).toBeGreaterThan(0);return event(request)}
const redisCompose=['compose','-f',path.join(root,'deploy/redis-compose.yaml')]
const redisAction=(...args)=>execFileSync('docker',[...redisCompose,...args],{encoding:'utf8',windowsHide:true,timeout:15000})
const redis=(...args)=>JSON.parse(redisAction('exec','-T','redis','redis-cli','--json',...args.map(String)))
const status=async()=>JSON.parse(await readFile(path.join(root,'.tools/run/route-status.json'),'utf8'))
const scripts={};for(const name of['renew','remove','register'])scripts[name]=await readFile(path.join(root,`backend/src/main/resources/routes/${name}.lua`),'utf8')
const testNamespace=`chujian:chat:route:v1:s7c_${suffix}:`
function keys(pattern=testNamespace+'*'){
 let cursor='0',result=[];do{const page=redis('SCAN',cursor,'MATCH',pattern,'COUNT',100);cursor=String(page[0]);result.push(...page[1])}while(cursor!=='0');return [...new Set(result)]
}
function registrations(){return keys(testNamespace+'*:conn:*').flatMap(key=>{const value=redis('GET',key);if(!value)return[];return[{key,value,...JSON.parse(value),ttlMs:redis('PTTL',key)}]})}
const change=(operation,record,index,owner=record.value,ttl=6000)=>redis('EVAL',scripts[operation],2,record.key,index,owner,ttl)
async function registered(device,count){await expect.poll(()=>registrations().filter(r=>r.deviceId===device).length,{timeout:15000}).toBe(count);return registrations().filter(r=>r.deviceId===device)}
const sleep=ms=>new Promise(r=>setTimeout(r,ms))
let tab,tabKey,crashBrowserServer,crashBrowser,pausedRedis=false,redisStopped=false
try{
 for(const url of[base,'http://127.0.0.1:8080/api/health']){let active=false;try{await fetch(url);active=true}catch{}if(active)throw new Error('先停止开发服务；8080/5173必须空闲')}
 originals=digests();await mkdir(evidence,{recursive:true});log=await open(path.join(root,'.tools/stage7c-services.log'),'w')
 mq('updateTopic','-c','ChujianLocal','-t',topic,'-r','1','-w','1')
 backend=startJava();vite=spawn(process.execPath,[path.join(frontend,'node_modules/vite/bin/vite.js')],{cwd:frontend,env,stdio:['ignore',log.fd,log.fd],windowsHide:true});await Promise.all([ready(base),ready('http://127.0.0.1:8080/api/health')])
 expect(digests()).toEqual(originals)
 for(const name of names){sql(`INSERT INTO users(username,password_hash,nickname) SELECT '${name}',password_hash,'Redis验收' FROM users WHERE username='alice'`);ids.push(sql(`SELECT id FROM users WHERE username='${name}'`))}
 sql(`INSERT INTO friendships(user_id,friend_id) VALUES(${ids[0]},${ids[1]}),(${ids[1]},${ids[0]})`)
 browser=await chromium.launch({headless:true,channel:'msedge'});[ca1,ca2,cb,cc]=await Promise.all([0,1,2,3].map(()=>browser.newContext({viewport:{width:1440,height:960},locale:'zh-CN'})));[a1,a2,b,c]=await Promise.all([ca1,ca2,cb,cc].map(ctx=>ctx.newPage()));for(const[p,label]of[[a1,'A1'],[a2,'A2'],[b,'B'],[c,'C']])await monitor(p,label)
 await Promise.all([login(a1,names[0]),login(a2,names[0]),login(b,names[1]),login(c,names[2])]);direct=(await(await api(ca1,`friends/${ids[1]}/conversation`,'POST')).json()).id;group=(await(await api(cb,'groups','POST',{name:`Redis群${suffix}`,memberIds:[ids[0]],clientRequestId:randomUUID()})).json()).id
 await Promise.all([a1,a2,b].map(p=>p.reload()));await Promise.all([a1,a2,b].map(p=>selected(p,direct)))
 tab=await ca1.newPage();await monitor(tab,'A1tab');await tab.goto(base);await selected(tab,direct)
 const [u1,u2,ub]=await Promise.all([ca1,ca2,cb].map(async ctx=>(await api(ctx,'auth/me')).json()))
 const r1=await registered(u1.deviceId,2),r2=await registered(u2.deviceId,1);expect(u1.deviceId).not.toBe(u2.deviceId);expect(new Set(r1.map(r=>r.loginId)).size).toBe(1);expect(new Set(r1.map(r=>r.connectionId)).size).toBe(2)
 observations.push({type:'isolatedDevicesAndSharedDeviceTabs',a1:r1,a2:r2})
 sender=await cb.newPage();sender.on('framenavigated',frame=>{if(frame===sender.mainFrame())observations.push({type:'senderNavigation',url:frame.url(),at:new Date().toISOString()})});await sender.goto(`${base}/health`);expect(await raw(sender,cb)).toBe('READY');blockSync=true
 const normal=randomUUID();await submit(sender,direct,normal,'Redis索引候选：多设备和同设备双标签');await consumed(normal);await seen(['A1','A2','B','A1tab'],normal);await uniqueUI(normal,[a1,a2,b,tab]);await expect.poll(async()=>(await status()).indexedCandidates).toBeGreaterThan(0)
 expect(received('C',normal)).toHaveLength(0);say('A1/A2/B隔离设备及A1同设备普通标签各有独立登记；真实MQ消费/WS四端同ID单气泡，Redis索引候选计数实际增加；HTTP补齐已阻断')
 const alive=r1[0];await sleep(2200);const ttlAfter=redis('PTTL',alive.key);expect(ttlAfter).toBeGreaterThan(3000);expect(redis('GET',alive.key)).toBe(alive.value);observations.push({type:'ttlRenewal',initial:alive.ttlMs,after2200ms:ttlAfter})
 const sharedBefore=registrations().filter(r=>r.deviceId===u1.deviceId);await tab.goto(`${base}/health`);const sharedAfter=await registered(u1.deviceId,1);tabKey=sharedBefore.find(r=>!sharedAfter.some(a=>a.key===r.key));expect(redis('EXISTS',tabKey.key)).toBe(0);expect(redis('EXISTS',sharedAfter[0].key)).toBe(1)
 await tab.goto(base);await selected(tab,direct);await registered(u1.deviceId,2);say('真实TTL跨两次续期仍存活；正常关闭一个标签仅清该连接，另一标签登记保持；重开生成新连接编号')
 const firstStatus=await status(),current=registrations().find(r=>r.deviceId===u2.deviceId)
 for(const op of['remove','renew','register'])expect(change(op,current,firstStatus.indexKey,tabKey.value,90000)).toBe(0)
 expect(change('renew',tabKey,firstStatus.indexKey)).toBe(0);expect(redis('GET',current.key)).toBe(current.value);expect(redis('PTTL',current.key)).toBeLessThanOrEqual(6000)
 say('将旧连接完整数据作为迟到清理/续期/登记实际执行Lua：目标新连接均返回0，原JSON和TTL不被旧操作改动；已删除连接的迟到续期不会复活')
 // Kill a separate browser process to close TCP without a normal page/STOMP disconnect.
 blockSync=false;crashBrowserServer=await chromium.launchServer({headless:true,channel:'msedge'});crashBrowser=await chromium.connect(crashBrowserServer.wsEndpoint());const crashCtx=await crashBrowser.newContext(),crashPage=await crashCtx.newPage();await login(crashPage,names[1]);await selected(crashPage,direct);const crashUser=await(await api(crashCtx,'auth/me')).json();const crashRecords=await registered(crashUser.deviceId,1);crashBrowserServer.process().kill();await registered(crashUser.deviceId,0);crashBrowser=null;crashBrowserServer=null;observations.push({type:'browserProcessKilled',connection:crashRecords[0].connectionId});blockSync=true
 say('实际强制终止独立Edge进程，非正常网页关闭；Java发现传输断开并清理该条Redis登记，其他设备保持连接')
 const beforeMissing=await status(),missing=registrations().find(r=>r.deviceId===u2.deviceId);expect(change('remove',missing,beforeMissing.indexKey)).toBe(1)
 const lost=randomUUID();await submit(sender,direct,lost,'仅删除本测试A2登记仍需实时收到');await consumed(lost);await seen(['A1','A2','B','A1tab'],lost);await registered(u2.deviceId,1)
 await expect.poll(async()=>(await status()).rebuiltRecords).toBeGreaterThan(beforeMissing.rebuiltRecords);observations.push({type:'missingRegistrationDelivery',before:beforeMissing,after:await status(),allFourReceived:true});say('精确删除本次A2连接登记后，四端真实WS仍收到，后台自动重建；本地补集分支另由ConnectionRegistryFallbackTest在无周期重建的受控时序验证')
 const beforeOutage=await status();redisAction('stop','-t','1');redisStopped=true
 const outage=randomUUID();const outageStarted=Date.now();await submit(sender,direct,outage,'Redis实际停止：消息事务与MQ和WS继续工作');await consumed(outage);await seen(['A1','A2','B','A1tab'],outage);await uniqueUI(outage,[a1,a2,b,tab]);await expect.poll(async()=>(await status()).state,{timeout:10000}).toBe('DEGRADED');observations.push({type:'redisStopped',elapsedToAllFramesMs:Date.now()-outageStarted,status:await status(),event:event(outage)})
 expect(event(outage).status).toBe('PUBLISHED');expect((await status()).localSupplements).toBeGreaterThan(beforeOutage.localSupplements)
 redisAction('up','-d');redisStopped=false;await expect.poll(()=>redis('PING'),{timeout:10000}).toBe('PONG');await registered(u1.deviceId,2);await registered(u2.deviceId,1);await expect.poll(async()=>(await status()).state).toBe('HEALTHY');expect((await(await api(ca2,'auth/me')).json()).loginId).toBe(u2.loginId)
 say('实际停止Redis时SQL保存、Outbox发布、MQ消费及四端真实WS全部成功；服务恢复后原有效连接自动重建，loginId不变，无重新登录')
 const beforeTimeout=await status();redisAction('pause','redis');pausedRedis=true;const timeoutRequest=randomUUID(),timeoutStarted=Date.now();await submit(sender,group,timeoutRequest,'Redis容器暂停造成真实网络读超时');await consumed(timeoutRequest);await seen(['A1','A2','B','A1tab'],timeoutRequest);await expect.poll(async()=>(await status()).errors).toBeGreaterThan(beforeTimeout.errors);const timed=await status();expect(timed.lastFailureMs).toBeGreaterThanOrEqual(100);expect(timed.lastFailureMs).toBeLessThan(1500);observations.push({type:'realRedisReadTimeout',elapsedToFramesMs:Date.now()-timeoutStarted,status:timed})
 redisAction('unpause','redis');pausedRedis=false;await expect.poll(async()=>(await status()).state,{timeout:15000}).toBe('HEALTHY');say('实际暂停Redis容器使已建立TCP无响应，Jedis发生真实读超时并降级；记录实际耗时，MySQL/MQ/WS不被无限阻塞，unpause后恢复登记')
 const oldStatus=await status(),oldRecords=registrations(),ackBefore=sql(`SELECT generation,ack_seq FROM device_sync_generations WHERE user_id IN(${ids.join(',')}) ORDER BY generation`),sqlBeforeRestart=digests()
 await restart();await expect.poll(async()=>(await status()).processInstance,{timeout:10000}).not.toBe(oldStatus.processInstance);await registered(u1.deviceId,2);await registered(u2.deviceId,1);const freshStatus=await status(),fresh=registrations().find(r=>r.deviceId===u2.deviceId&&r.processInstance===freshStatus.processInstance)
 expect(fresh).toBeTruthy();for(const op of['remove','renew','register'])expect(change(op,fresh,freshStatus.indexKey,current.value,90000)).toBe(0)
 await expect.poll(()=>oldRecords.map(r=>redis('EXISTS',r.key)).reduce((a,b)=>a+b,0),{timeout:12000}).toBe(0)
 expect(digests()).toEqual(sqlBeforeRestart);expect(sql(`SELECT generation,ack_seq FROM device_sync_generations WHERE user_id IN(${ids.join(',')}) ORDER BY generation`)).toBe(ackBefore)
 expect((await(await api(ca2,'auth/me')).json()).loginId).toBe(u2.loginId);expect(await raw(sender,cb)).toBe('READY');observations.push({type:'javaCrashAndRestartFencing',oldProcess:oldStatus.processInstance,newProcess:freshStatus.processInstance,oldKeysExpired:true,sqlAndAckPreserved:true})
 say('实际强制终止/重启Java：旧进程登记自然过期，新进程新编号重新登记；旧进程数据操作新键均拒绝，原SQL/登录/缓存范围/ACK不重置')
 // Retain stale index records while authorization changes, then release actual MQ consumption.
 const retain=r=>{redis('SET',r.key,r.value,'PX',30000);redis('ZADD',(r.key.split('conn:')[0]+'connections'),Date.now()+30000,r.key)}
 const removed=randomUUID();await fault(group,removed,'pause-before-consume');await submit(sender,group,removed,'延迟MQ期间移除并重新加入');await consumed(removed,'PAUSED');const kept=registrations().filter(r=>r.userId===ids[0]);expect((await api(cb,`groups/${group}/members/${ids[0]}`,'DELETE')).status()).toBe(204);expect((await api(cb,`groups/${group}/members`,'POST',{userId:ids[0]})).status()).toBe(200);kept.forEach(retain);await fault(group,removed,'');await consumed(removed);await seen(['B'],removed);for(const label of['A1','A2','A1tab','C'])expect(received(label,removed)).toHaveLength(0);expect((await(await api(ca2,`conversations/${group}/messages`)).json()).messages.some(m=>m.clientMessageId===removed)).toBe(false)
 const revoked=randomUUID();await fault(group,revoked,'pause-before-consume');await submit(sender,group,revoked,'旧Redis仍存在也不能给撤销设备推送');await consumed(revoked,'PAUSED');const staleA2=registrations().find(r=>r.deviceId===u2.deviceId),oldCookies=await ca2.cookies();expect((await api(ca1,`devices/${u2.deviceId}/revoke`,'POST')).status()).toBe(204);await registered(u2.deviceId,0);retain(staleA2);expect(redis('EXISTS',staleA2.key)).toBe(1);await fault(group,revoked,'');await consumed(revoked);await seen(['A1','B','A1tab'],revoked);expect(received('A2',revoked)).toHaveLength(0);const oldCtx=await browser.newContext();await oldCtx.addCookies(oldCookies);expect((await api(oldCtx,`conversations/${group}/messages`)).status()).toBe(401);expect((await api(oldCtx,`conversations/${group}/sync?afterSeq=0&membershipVersion=2`)).status()).toBe(401);await oldCtx.close()
 blockSync=false;await a2.reload();await login(a2,names[0]);await selected(a2,group);blockSync=true
 const logout=randomUUID();await fault(group,logout,'pause-before-consume');await submit(sender,group,logout,'旧Redis仍存在也不能给退出登录推送');await consumed(logout,'PAUSED');const relogin=await(await api(ca2,'auth/me')).json(),staleLogin=registrations().find(r=>r.deviceId===relogin.deviceId&&r.loginId===relogin.loginId);expect(staleLogin).toBeTruthy();expect((await api(ca2,'auth/logout','POST')).status()).toBe(204);await expect.poll(()=>redis('EXISTS',staleLogin.key)).toBe(0);retain(staleLogin);await fault(group,logout,'');await consumed(logout);await seen(['A1','B','A1tab'],logout);expect(received('A2',logout)).toHaveLength(0)
 const leave=randomUUID();await fault(group,leave,'pause-before-consume');await submit(sender,group,leave,'延迟MQ期间退群');await consumed(leave,'PAUSED');expect((await api(ca1,`groups/${group}/leave`,'POST')).status()).toBe(204);kept.forEach(retain);await fault(group,leave,'');await consumed(leave);await seen(['B'],leave);for(const label of['A1','A2','A1tab'])expect(received(label,leave)).toHaveLength(0);expect((await api(ca1,`conversations/${group}/messages`)).status()).toBe(404);expect((await api(cb,`groups/${group}/members`,'POST',{userId:ids[0]})).status()).toBe(200)
 const dissolved=randomUUID();await fault(group,dissolved,'pause-before-consume');await submit(sender,group,dissolved,'延迟MQ期间解散');await consumed(dissolved,'PAUSED');expect((await api(cb,`groups/${group}/dissolve`,'POST')).status()).toBe(204);kept.forEach(retain);await fault(group,dissolved,'');await consumed(dissolved);expect(event(dissolved).users).toBe(0);for(const label of['A1','A2','B','A1tab','C'])expect(received(label,dissolved)).toHaveLength(0)
 say('实际暂停MQ消费并故意保留/重建旧Redis记录：设备撤销、退出登录、成员移除并重入、退群、解散均无越权WS；旧Cookie/历史/补齐继续拒绝，非成员C从未收到')
 blockSync=false;await a1.reload();await selected(a1,direct);await a1.screenshot({path:path.join(evidence,'stage7c-desktop.png'),fullPage:true});await a1.setViewportSize({width:390,height:844});expect(await a1.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);await a1.screenshot({path:path.join(evidence,'stage7c-mobile.png'),fullPage:true});expect(errors).toEqual([])
 const inspection=JSON.parse(execFileSync(process.execPath,[path.join(root,'scripts/inspect-routes.mjs')],{encoding:'utf8',windowsHide:true,timeout:15000}));expect(inspection.records.length).toBeGreaterThan(0);expect(inspection.local.nodeId).toBe(`s7c_${suffix}`);observations.push({type:'readOnlyInspection',inspection})
 result={passed:true,checkedAt:new Date().toISOString(),steps,observations,pageErrors:errors,topic,consumerGroup:mqGroup,httpCatchupBlockedDuringRealTimeTests:true,testTtlMs:6000,productionTtlMs:45000,temporaryUsers:names,temporaryMessages:Number(sql(`SELECT COUNT(*) FROM messages WHERE conversation_id IN(${direct},${group})`)),originalDemoMessagesAdded:0,legacyDataUnchanged:true}
}catch(error){await a1?.screenshot({path:path.join(root,'.tools/stage7c-failure.png'),fullPage:true}).catch(()=>{});console.log(JSON.stringify({steps,errors,observations},null,2));throw error}
finally{
 if(pausedRedis)redisAction('unpause','redis');if(redisStopped)redisAction('up','-d')
 await crashBrowser?.close().catch(()=>{});await crashBrowserServer?.close().catch(()=>{});await browser?.close();await Promise.all([stop(backend),stop(vite)]);await log?.close()
 const ownKeys=keys();if(ownKeys.length)redis('DEL',...ownKeys)
 if(ids.length){const all=ids.join(','),convs=sql(`SELECT DISTINCT conversation_id FROM conversation_members WHERE user_id IN(${all})`).split('\n').filter(Boolean);for(const id of convs)sql(`DELETE FROM messages WHERE conversation_id=${id};DELETE FROM conversation_members WHERE conversation_id=${id};DELETE FROM conversations WHERE id=${id}`);sql(`DELETE FROM friendships WHERE user_id IN(${all}) OR friend_id IN(${all});DELETE FROM friend_requests WHERE from_user_id IN(${all}) OR to_user_id IN(${all});DELETE FROM websocket_tickets WHERE user_id IN(${all});DELETE FROM login_sessions WHERE user_id IN(${all});DELETE FROM users WHERE id IN(${all})`)}
 await rm(faultFile,{force:true});await rm(faultFile+'.tmp',{force:true});if(originals)expect(digests()).toEqual(originals)
 if(result){await writeFile(path.join(evidence,'stage7c-result.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result,null,2))}
}
