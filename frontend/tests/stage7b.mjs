import { chromium, expect } from '@playwright/test'
import { javaExe, evidenceDirectory } from './runtime.mjs'
import { spawn,execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdir,readFile,writeFile,open,rm,rename } from 'node:fs/promises'
import { createHash,randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { coldMessageCache } from './cache-reset.mjs'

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
const headers={'X-Requested-With':'fetch','Content-Type':'application/json'},names=['a','b','c'].map(s=>`s7b_${s}_${suffix}`),ids=[],steps=[],errors=[],observations=[]
const faultFile=path.join(root,`.tools/stage7b-fault-${suffix}.json`),rules=[],frames=new Map(),pages=[]
let backend,vite,log,browser,a1,a2,b,c,sender,ca1,ca2,cb,cc,direct,group,originals,result,blockSync=false
const say=s=>{steps.push(s);console.log(`[通过] ${s}`)}
const api=(ctx,url,method='GET',data)=>ctx.request.fetch(`${base}/api/${url}`,{method,headers,data})
async function ready(url){await expect.poll(async()=>{try{return(await fetch(url,{signal:AbortSignal.timeout(1000)})).ok}catch{return false}},{timeout:45000}).toBe(true)}
async function stop(child){if(child&&child.exitCode===null&&child.signalCode===null){const done=once(child,'exit');child.kill();await done}}
const startJava=()=>spawn(javaExe,['-jar',path.join(root,'backend/target/chat-backend-0.0.1-SNAPSHOT.jar'),'--app.outbox.faults-enabled=true',`--app.outbox.fault-file=${faultFile}`,'--app.outbox.lease-ms=10000','--app.outbox.poll-ms=80','--app.outbox.max-attempts=10','--app.outbox.retry-base-ms=500','--app.outbox.retry-max-ms=800',`--app.mq.topic=${topic}`,`--app.mq.consumer-group=${mqGroup}`,'--app.mq.consumer-start-delay-ms=8000'],{cwd:root,env,stdio:['ignore',log.fd,log.fd],windowsHide:true})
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
const topic=`Chujian7b${suffix}`,mqGroup=`Chujian7b${suffix}`
const mq=(...args)=>execFileSync('docker',['compose','-f',path.join(root,'deploy/rocketmq-compose.yaml'),'exec','-T','broker','sh','mqadmin',...args,'-n','namesrv:9876'],{encoding:'utf8',windowsHide:true,timeout:30000})
const broker=(action)=>execFileSync('docker',['compose','-f',path.join(root,'deploy/rocketmq-compose.yaml'),...action],{encoding:'utf8',windowsHide:true,timeout:45000})
const consumption=(request,status)=>sql(`SELECT COUNT(*) FROM mq_consumption_attempts c JOIN outbox_events e ON c.event_id=e.id JOIN messages m ON m.id=e.message_id WHERE m.client_message_id='${request}' AND c.status='${status}'`)
async function consumed(request,status='RETURN_SUCCESS'){await expect.poll(()=>Number(consumption(request,status)),{timeout:90000}).toBeGreaterThan(0);return event(request)}
let migrationProbe,migrationUser,migrationBefore
function removeMigrationProbe(){if(migrationProbe){sql(`DELETE FROM messages WHERE conversation_id=${migrationProbe};DELETE FROM conversation_members WHERE conversation_id=${migrationProbe};DELETE FROM conversations WHERE id=${migrationProbe};DELETE FROM users WHERE id=${migrationUser}`);migrationProbe=null}}
try{
 for(const url of[base,'http://127.0.0.1:8080/api/health']){let active=false;try{await fetch(url);active=true}catch{}if(active)throw new Error('先停止开发服务；8080/5173必须空闲')}
 originals=digests();const firstMigration=sql("SELECT COUNT(*) FROM flyway_schema_history WHERE version='8'")==='0'
 if(firstMigration){
  sql(`INSERT INTO users(username,password_hash,nickname) SELECT 's7b_mig_${suffix}',password_hash,'迁移验收' FROM users WHERE username='alice'`);migrationUser=sql(`SELECT id FROM users WHERE username='s7b_mig_${suffix}'`)
  sql(`INSERT INTO conversations(type,owner_id,group_name,last_seq) VALUES('GROUP',${migrationUser},'迁移临时群',4)`);migrationProbe=sql(`SELECT id FROM conversations WHERE owner_id=${migrationUser}`)
  sql(`INSERT INTO conversation_members(conversation_id,user_id,role) VALUES(${migrationProbe},${migrationUser},'OWNER')`)
  for(const[i,status]of['PENDING','PROCESSING','FAILED','COMPLETED'].entries()){
   const request=randomUUID();sql(`INSERT INTO messages(conversation_id,seq,sender_id,client_message_id,payload_hash,content) VALUES(${migrationProbe},${i+1},${migrationUser},'${request}',SHA2('migration',256),'迁移状态样本')`)
   sql(`INSERT INTO outbox_events(message_id,status,attempts,available_at,lease_token,lease_until,last_error) SELECT id,'${status}',2,DATE_ADD(CURRENT_TIMESTAMP(6),INTERVAL 1 DAY),'${randomUUID()}',DATE_ADD(CURRENT_TIMESTAMP(6),INTERVAL 1 DAY),'PRE_7B_REASON' FROM messages WHERE client_message_id='${request}'`)
  }
  migrationBefore=sql(`SELECT e.id,e.status,e.attempts,e.last_error FROM outbox_events e JOIN messages m ON e.message_id=m.id WHERE m.conversation_id=${migrationProbe} ORDER BY e.id`)
 }
 await mkdir(evidence,{recursive:true});log=await open(path.join(root,'.tools/stage7b-services.log'),'w')
 mq('updateTopic','-c','ChujianLocal','-t',topic,'-r','1','-w','1')
 backend=startJava();vite=spawn(process.execPath,[path.join(frontend,'node_modules/vite/bin/vite.js')],{cwd:frontend,env,stdio:['ignore',log.fd,log.fd],windowsHide:true});await Promise.all([ready(base),ready('http://127.0.0.1:8080/api/health')])
 if(firstMigration){
  const after=sql(`SELECT e.status,e.delivery_mode,e.attempts,e.last_error,IF(e.lease_token IS NULL,'NULL','TOKEN') FROM outbox_events e JOIN messages m ON e.message_id=m.id WHERE m.conversation_id=${migrationProbe} ORDER BY e.id`).split('\n')
  expect(after).toEqual(['PENDING\tROCKETMQ\t2\tPRE_7B_REASON\tTOKEN','PENDING\tROCKETMQ\t2\tPRE_7B_REASON\tNULL','FAILED\tROCKETMQ\t2\tPRE_7B_REASON\tTOKEN','COMPLETED\tLEGACY_SOCKET\t2\tPRE_7B_REASON\tTOKEN'])
  await writeFile(path.join(evidence,'stage7b-first-migration-result.json'),JSON.stringify({passed:true,checkedAt:new Date().toISOString(),before:migrationBefore,after,temporaryFixturesCleaned:true},null,2));removeMigrationProbe()
 }
 expect(digests()).toEqual(originals);expect(sql("SELECT COUNT(*) FROM outbox_events WHERE status='COMPLETED' AND delivery_mode<>'LEGACY_SOCKET'")).toBe('0')
 say('真实V8迁移；原账号/消息/好友/登录/设备/ACK/旧Outbox摘要不变，旧COMPLETED保持LEGACY_SOCKET且未发布；首次迁移另验待处理/处理中/失败/已完成四状态兼容')
 for(const name of names){sql(`INSERT INTO users(username,password_hash,nickname) SELECT '${name}',password_hash,'MQ验收' FROM users WHERE username='alice'`);ids.push(sql(`SELECT id FROM users WHERE username='${name}'`))}
 sql(`INSERT INTO friendships(user_id,friend_id) VALUES(${ids[0]},${ids[1]}),(${ids[1]},${ids[0]})`)
 browser=await chromium.launch({headless:true,channel:'msedge'});[ca1,ca2,cb,cc]=await Promise.all([0,1,2,3].map(()=>browser.newContext({viewport:{width:1440,height:960},locale:'zh-CN'})));[a1,a2,b,c]=await Promise.all([ca1,ca2,cb,cc].map(ctx=>ctx.newPage()));for(const[p,label]of[[a1,'A1'],[a2,'A2'],[b,'B'],[c,'C']])await monitor(p,label)
 await Promise.all([login(a1,names[0]),login(a2,names[0]),login(b,names[1]),login(c,names[2])]);direct=(await(await api(ca1,`friends/${ids[1]}/conversation`,'POST')).json()).id;group=(await(await api(cb,'groups','POST',{name:`MQ群${suffix}`,memberIds:[ids[0]],clientRequestId:randomUUID()})).json()).id
 await Promise.all([a1,a2,b].map(p=>p.reload()));await Promise.all([a1,a2,b].map(p=>selected(p,direct)));sender=await cb.newPage();await sender.goto(`${base}/health`);expect(await raw(sender,cb)).toBe('READY')
 blockSync=true
 const paused=randomUUID();await fault(direct,paused,'pause-before-consume');await submit(sender,direct,paused,'队列证明：消费暂停时无直接推送');await state(paused,'PUBLISHED');await consumed(paused,'PAUSED');expect(received('A2',paused)).toHaveLength(0)
 const keyResult=mq('queryMsgByKey','-t',topic,'-k',`outbox:${event(paused).id}`);expect(keyResult).toMatch(/[A-Fa-f0-9]{32}/);observations.push({type:'brokerKeyQueryWhilePaused',output:keyResult})
 await fault(direct,paused,'');await consumed(paused);await seen(['A1','A2','B'],paused);await uniqueUI(paused)
 say('暂停真实MQ消费：Outbox已PUBLISHED、Broker按稳定事件key查到消息、MySQL消费尝试PAUSED且三端零消息；放行后真实WS三端到达；HTTP补齐全程阻断，排除直接广播')
 const firstGroup=randomUUID();await Promise.all([a1,a2,b].map(p=>selected(p,group)));await submit(sender,group,firstGroup,'MQ群聊三端');await state(firstGroup,'PUBLISHED');await consumed(firstGroup);await seen(['A1','A2','B'],firstGroup);await uniqueUI(firstGroup)
 expect(received('C',firstGroup)).toHaveLength(0);expect((await api(cc,`conversations/${group}/messages`)).status()).toBe(404)
 for(let i=0;i<5;i++)await submit(sender,group,firstGroup,'MQ群聊三端');await submit(sender,group,firstGroup,'篡改同编号内容');await expect.poll(()=>sender.evaluate(()=>window.raw.frames.some(f=>f.includes('CLIENT_MESSAGE_ID_CONFLICT')))).toBe(true);await uniqueUI(firstGroup);expect(sql(`SELECT COUNT(*) FROM mq_publication_attempts WHERE event_id=${event(firstGroup).id} AND status='SEND_OK'`)).toBe('1')
 say('真实单聊/群聊A1/A2/B同ID三端各一条；非成员无消息/历史404；原编号重复5次和内容冲突后SQL消息/事件仍各一条、仅一次发布确认')
 blockSync=false;await Promise.all([a1,a2,b].map(p=>p.reload()));await Promise.all([a1,a2,b].map(p=>selected(p,group)));await confirmed(a2,ca2,group);blockSync=true
 const outage=randomUUID();broker(['stop','-t','1','broker']);await submit(sender,direct,outage,'Broker停止时事务仍保存');await expect.poll(()=>event(outage),{timeout:20000}).not.toBeNull();expect(event(outage).status).not.toBe('PUBLISHED');expect(received('A2',outage)).toHaveLength(0)
 await expect.poll(()=>Number(sql(`SELECT COUNT(*) FROM mq_publication_attempts WHERE event_id=${event(outage).id} AND status='UNKNOWN'`)),{timeout:15000}).toBeGreaterThan(0)
 broker(['up','-d','--no-deps','broker']);await state(outage,'PUBLISHED');await consumed(outage);await seen(['A1','A2','B'],outage)
 observations.push({type:'brokerStoppedAndRestarted',event:event(outage)});say('实际停止Broker后发送：MySQL消息/事件存在，发送调用异常留下UNKNOWN尝试，未误标PUBLISHED；保留卷重启Broker后自动重发/消费，未刷新且HTTP阻断三端收到')
 for(const[id,label]of[[direct,'单聊'],[group,'群聊']]){
  await Promise.all([a1,a2,b].map(p=>selected(p,id)));const request=randomUUID();await fault(id,request,'pause-after-publish');await submit(sender,id,request,`${label}发布成功但Outbox未标记`);await seen(['A1','A2','B'],request);expect(event(request).status).toBe('PROCESSING');const before=sql(`SELECT mq_message_id FROM mq_publication_attempts WHERE event_id=${event(request).id} AND status='SEND_OK'`)
  await restart();await fault(id,request,'');await state(request,'PUBLISHED');await seen(['A1','A2','B'],request,2);await uniqueUI(request);expect(Number(sql(`SELECT COUNT(*) FROM mq_publication_attempts WHERE event_id=${event(request).id} AND status='SEND_OK'`))).toBeGreaterThanOrEqual(2);expect(await raw(sender,cb)).toBe('READY');observations.push({type:'publishConfirmationWindowCrash',conversation:id,event:event(request),firstMqMessageId:before})
 }
 say('单聊/群聊分别在SEND_OK已取得、Outbox仍PROCESSING时实际杀Java；租约恢复后同事件再次发布，MQ编号可变、稳定事件/消息不变，三端重复帧但单气泡/单SQL消息')
 await Promise.all([a1,a2,b].map(p=>selected(p,group)));const pushCrash=randomUUID();await fault(group,pushCrash,'pause-after-consume-push');await submit(sender,group,pushCrash,'消费推送后尚未返回确认');await consumed(pushCrash,'PUSHED_UNACKED');await seen(['A1','A2','B'],pushCrash);await state(pushCrash,'PUBLISHED');const crashEvent=event(pushCrash)
 await restart();await fault(group,pushCrash,'');await consumed(pushCrash);await seen(['A1','A2','B'],pushCrash,2);await uniqueUI(pushCrash);expect(await raw(sender,cb)).toBe('READY');observations.push({type:'consumerCrashBeforeReturn',event:crashEvent,attempts:sql(`SELECT mq_message_id,reconsume_times,status FROM mq_consumption_attempts WHERE event_id=${crashEvent.id} ORDER BY id`)})
 say('实际终止已推送但消费回调尚未返回的Java；原MQ消息恢复重投，三端均至少两帧、数据库和气泡仍各一条；未用内存消费记录跳过重试')
 const beforeConsume=randomUUID();await fault(group,beforeConsume,'pause-before-consume');await submit(sender,group,beforeConsume,'消费前真实中断');await consumed(beforeConsume,'PAUSED');expect(received('A2',beforeConsume)).toHaveLength(0);await restart();await fault(group,beforeConsume,'');await consumed(beforeConsume);await seen(['A1','A2','B'],beforeConsume);await uniqueUI(beforeConsume);expect(await raw(sender,cb)).toBe('READY');say('消费任务已领取但推送前实际终止Java；恢复后原MQ事件重新消费，三端收到，HTTP补齐仍阻断')
 const publishFailed=randomUUID();await fault(group,publishFailed,'fail');await submit(sender,group,publishFailed,'发布达到上限与消费死信分开');const publishFailure=await state(publishFailed,'FAILED');expect(publishFailure.attempts).toBe(10);expect(publishFailure.error).toContain('LOCAL_INJECTED_FAILURE');expect(consumption(publishFailed,'RETURN_SUCCESS')).toBe('0');const publicationInspect=execFileSync(process.execPath,[path.join(root,'scripts/outbox.mjs'),'show','--event',publishFailure.id],{encoding:'utf8',windowsHide:true});expect(publicationInspect).toContain('FAILED');await fault(group,publishFailed,'');const publicationReplay=execFileSync(process.execPath,[path.join(root,'scripts/outbox.mjs'),'replay','--event',publishFailure.id],{encoding:'utf8',windowsHide:true});expect(publicationReplay).toContain('replayed');await state(publishFailed,'PUBLISHED');await consumed(publishFailed);await seen(['A1','A2','B'],publishFailed);await uniqueUI(publishFailed);expect(event(publishFailed).replays).toBe(1);observations.push({type:'publicationFailedAndReplayed',failure:publishFailure,recovered:event(publishFailed)});say('发布前定向异常达到本次测试10次上限FAILED，尚无消费；实际show/replay后由同事件发布/消费，消息始终一条，与消费DLQ分开')
 const bad=randomUUID();await fault(group,bad,'consume-fail');await submit(sender,group,bad,'实际消费失败进入死信');await state(bad,'PUBLISHED')
 const other=randomUUID();await submit(sender,direct,other,'群故障时其他单聊仍正常');await consumed(other);await seen(['A1','A2','B'],other)
 await expect.poll(()=>Number(sql(`SELECT MAX(reconsume_times) FROM mq_consumption_attempts WHERE event_id=${event(bad).id}`)),{timeout:60000}).toBe(2)
 let dead;await expect.poll(()=>{try{dead=mq('queryMsgByKey','-t',`%DLQ%${mqGroup}`,'-k',`outbox:${event(bad).id}`);return /[A-Fa-f0-9]{32}/.test(dead)}catch{return false}},{timeout:60000}).toBe(true)
 const retryRows=sql(`SELECT reconsume_times,status,started_at FROM mq_consumption_attempts WHERE event_id=${event(bad).id} ORDER BY id`);expect(received('A2',bad)).toHaveLength(0)
 await fault(group,bad,'');const replayArgs=[path.join(root,'scripts/mq.mjs'),'replay-consumption','--event',event(bad).id,'--group',mqGroup,'--topic',topic];const replay=execFileSync(process.execPath,replayArgs,{encoding:'utf8',windowsHide:true,timeout:45000});expect(replay).toContain('SEND_OK');await consumed(bad);await seen(['A1','A2','B'],bad);await uniqueUI(bad);expect(sql(`SELECT mq_message_id FROM mq_publication_attempts WHERE event_id=${event(bad).id} AND status='MANUAL_SEND_OK'`)).toMatch(/^[A-Fa-f0-9]+$/)
 observations.push({type:'realRetryDlqReplay',eventId:event(bad).id,rows:retryRows,deadLetterQuery:dead,replay});say('真实消费异常返回RECONSUME_LATER，Broker执行初次+两次重试后进入真实DLQ；实际查看并运行本机死信重放，稳定ID不变、三端恢复单条；期间其他单聊正常')
 blockSync=false;await Promise.all([a1,a2,b].map(p=>p.reload()));await Promise.all([a1,a2,b].map(p=>selected(p,group)));await confirmed(a2,ca2,group);blockSync=true
 const removed=randomUUID();await fault(group,removed,'pause-before-consume');await submit(sender,group,removed,'消费延迟期间移除并重入');await consumed(removed,'PAUSED');expect((await api(cb,`groups/${group}/members/${ids[0]}`,'DELETE')).status()).toBe(204);expect((await api(cb,`groups/${group}/members`,'POST',{userId:ids[0]})).status()).toBe(200);await fault(group,removed,'');await consumed(removed);await seen(['B'],removed);expect(received('A1',removed)).toHaveLength(0);expect(received('A2',removed)).toHaveLength(0);expect((await(await api(ca2,`conversations/${group}/messages`)).json()).messages.some(m=>m.clientMessageId===removed)).toBe(false)
 say('消费暂停期间移除并重新加入，原连接不能收到上次成员范围的事件，历史亦过滤；群主仍收到')
 blockSync=false;await Promise.all([a1,a2,b].map(p=>p.reload()));await Promise.all([a1,a2,b].map(p=>selected(p,group)));await confirmed(a2,ca2,group,2);blockSync=true
 const revoked=randomUUID();await fault(group,revoked,'pause-before-consume');await submit(sender,group,revoked,'消费暂停期间撤销设备');await consumed(revoked,'PAUSED');const a2User=await(await api(ca2,'auth/me')).json(),oldCookies=await ca2.cookies();expect((await api(ca1,`devices/${a2User.deviceId}/revoke`,'POST')).status()).toBe(204);await fault(group,revoked,'');await consumed(revoked);await seen(['A1','B'],revoked);expect(received('A2',revoked)).toHaveLength(0)
 const stale=await browser.newContext();await stale.addCookies(oldCookies);expect((await api(stale,`conversations/${group}/messages`)).status()).toBe(401);expect((await api(stale,`conversations/${group}/sync?afterSeq=0&membershipVersion=2`)).status()).toBe(401);await stale.close();say('延迟消费期间撤销A2：旧Cookie历史/补齐401、旧连接无该事件，A1/B仍实时收到')
 blockSync=false;await a2.reload();await login(a2,names[0]);await selected(a2,group);blockSync=true
 const logout=randomUUID();await fault(group,logout,'pause-before-consume');await submit(sender,group,logout,'消费延迟期间退出登录');await consumed(logout,'PAUSED');expect((await api(ca2,'auth/logout','POST')).status()).toBe(204);await fault(group,logout,'');await consumed(logout);await seen(['A1','B'],logout);expect(received('A2',logout)).toHaveLength(0)
 const left=randomUUID();await fault(group,left,'pause-before-consume');await submit(sender,group,left,'消费延迟期间退群');await consumed(left,'PAUSED');expect((await api(ca1,`groups/${group}/leave`,'POST')).status()).toBe(204);await fault(group,left,'');await consumed(left);await seen(['B'],left);expect(received('A1',left)).toHaveLength(0);expect((await api(ca1,`conversations/${group}/messages`)).status()).toBe(404);expect((await api(cb,`groups/${group}/members`,'POST',{userId:ids[0]})).status()).toBe(200)
 const dissolved=randomUUID();await fault(group,dissolved,'pause-before-consume');await submit(sender,group,dissolved,'消费延迟期间解散');await consumed(dissolved,'PAUSED');expect((await api(cb,`groups/${group}/dissolve`,'POST')).status()).toBe(204);await fault(group,dissolved,'');await consumed(dissolved);expect(event(dissolved).users).toBe(0);for(const label of['A1','A2','B','C'])expect(received(label,dissolved)).toHaveLength(0)
 say('消费延迟期间退出登录、主动退群及解散：保留旧连接不能越权；解散后消费可RETURN_SUCCESS/在线用户0，数据库仍保留记录')
 blockSync=false;await a2.reload();await login(a2,names[0]);await Promise.all([a1,a2,b].map(p=>p.reload()));await Promise.all([a1,a2,b].map(p=>selected(p,direct)));await confirmed(a2,ca2,direct);blockSync=true
 const offline=randomUUID();await fault(direct,offline,'pause-before-consume');await submit(sender,direct,offline,'所有设备离线后由补齐恢复');await consumed(offline,'PAUSED');for(const p of[a1,a2,b])await p.goto(`${base}/health`);await sender.evaluate(()=>window.raw.ws.close());await fault(direct,offline,'');await consumed(offline);expect(event(offline).users).toBe(0);const beforeFrames=received('A2',offline).length
 blockSync=false;await a2.goto(base);await selected(a2,direct);await expect(idBubble(a2,event(offline).messageId)).toHaveCount(1);expect(received('A2',offline).length).toBe(beforeFrames);await confirmed(a2,ca2,direct)
 say('实际关闭全部授权连接后消费完成/在线用户0；A2后来上线由HTTP补齐取得消息，本地提交后MySQL设备ACK跟进，不依赖MQ无限等待')
 observations.push({type:'finalConsumerProgress',output:mq('consumerProgress','-g',mqGroup,'-t',topic)})
 await a2.screenshot({path:path.join(evidence,'stage7b-desktop.png'),fullPage:true});await a2.setViewportSize({width:390,height:844});expect(await a2.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);await a2.screenshot({path:path.join(evidence,'stage7b-mobile.png'),fullPage:true});expect(errors).toEqual([])
 result={passed:true,checkedAt:new Date().toISOString(),steps,observations,pageErrors:errors,topic,consumerGroup:mqGroup,httpCatchupBlockedDuringMqTests:true,temporaryUsers:names,temporaryMessages:Number(sql(`SELECT COUNT(*) FROM messages WHERE conversation_id IN(${direct},${group})`)),originalDemoMessagesAdded:0,legacyDataUnchanged:true}
}catch(error){await a1?.screenshot({path:path.join(root,'.tools/stage7b-failure.png'),fullPage:true}).catch(()=>{});console.log(JSON.stringify({steps,errors,observations},null,2));throw error}
finally{
 await browser?.close();await Promise.all([stop(backend),stop(vite)]);await log?.close();removeMigrationProbe()
 if(ids.length){const all=ids.join(','),convs=sql(`SELECT DISTINCT conversation_id FROM conversation_members WHERE user_id IN(${all})`).split('\n').filter(Boolean);for(const id of convs)sql(`DELETE FROM messages WHERE conversation_id=${id};DELETE FROM conversation_members WHERE conversation_id=${id};DELETE FROM conversations WHERE id=${id}`);sql(`DELETE FROM friendships WHERE user_id IN(${all}) OR friend_id IN(${all});DELETE FROM friend_requests WHERE from_user_id IN(${all}) OR to_user_id IN(${all});DELETE FROM websocket_tickets WHERE user_id IN(${all});DELETE FROM login_sessions WHERE user_id IN(${all});DELETE FROM users WHERE id IN(${all})`)}
 await rm(faultFile,{force:true});await rm(faultFile+'.tmp',{force:true});if(originals)expect(digests()).toEqual(originals)
 if(result){await writeFile(path.join(evidence,'stage7b-result.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result,null,2))}
}
