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
const headers={'X-Requested-With':'fetch','Content-Type':'application/json'},names=['a','b','c'].map(s=>`s7a_${s}_${suffix}`),ids=[],steps=[],errors=[],observations=[]
const faultFile=path.join(root,`.tools/stage7a-fault-${suffix}.json`),rules=[],frames=new Map(),pages=[]
let backend,vite,log,browser,a1,a2,b,c,sender,ca1,ca2,cb,cc,direct,group,originals,result,blockSync=false
const say=s=>{steps.push(s);console.log(`[通过] ${s}`)}
const api=(ctx,url,method='GET',data)=>ctx.request.fetch(`${base}/api/${url}`,{method,headers,data})
async function ready(url){await expect.poll(async()=>{try{return(await fetch(url,{signal:AbortSignal.timeout(1000)})).ok}catch{return false}},{timeout:45000}).toBe(true)}
async function stop(child){if(child&&child.exitCode===null&&child.signalCode===null){const done=once(child,'exit');child.kill();await done}}
const startJava=()=>spawn(javaExe,['-jar',path.join(root,'backend/target/chat-backend-0.0.1-SNAPSHOT.jar'),'--app.outbox.faults-enabled=true',`--app.outbox.fault-file=${faultFile}`,'--app.outbox.lease-ms=6000','--app.outbox.poll-ms=80','--app.outbox.max-attempts=3','--app.outbox.retry-base-ms=500','--app.outbox.retry-max-ms=800'],{cwd:root,env,stdio:['ignore',log.fd,log.fd],windowsHide:true})
async function login(p,name){await p.goto(base);await p.getByLabel('账号',{exact:true}).fill(name);await p.getByLabel('密码',{exact:true}).fill('ChatDemo!2026');await p.getByRole('button',{name:'登录',exact:true}).click();await expect(p.getByRole('navigation',{name:'主导航'})).toBeVisible()}
async function selected(p,id){await p.getByRole('button',{name:'消息',exact:true}).click();await expect(p.locator(`[data-conversation-id="${id}"]`)).toBeVisible({timeout:15000});await p.locator(`[data-conversation-id="${id}"]`).click();await expect(p.getByText('实时在线',{exact:true})).toBeVisible({timeout:15000});if(!blockSync)await expect(p.locator('.sync-banner')).toHaveAttribute('data-sync-state','idle',{timeout:30000})}
async function monitor(p,label){frames.set(label,[]);p.on('pageerror',e=>errors.push(e.message));p.on('websocket',ws=>ws.on('framereceived',({payload})=>{const text=String(payload);if(!text.startsWith('MESSAGE'))return;try{const body=JSON.parse(text.slice(text.indexOf('\n\n')+2).replace(/\0.*$/s,''));if(body.conversationId&&body.seq)frames.get(label).push(body)}catch{}}));await p.route(/\/api\/conversations\/\d+\/(sync|messages)\?/,route=>blockSync?route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({message:'验收：阻断HTTP补齐，单独证明Outbox实时投递'})}):route.continue())}
async function raw(p,ctx){const grant=await(await api(ctx,'ws-tickets','POST')).json();return p.evaluate(ticket=>new Promise(resolve=>{const ws=new WebSocket(`ws://${location.host}/ws`);window.raw={ws,frames:[]};const timer=setTimeout(()=>resolve('TIMEOUT'),5000);ws.onopen=()=>ws.send(`CONNECT\naccept-version:1.2\nhost:localhost\nx-chat-ticket:${ticket}\n\n\0`);ws.onmessage=e=>{const t=String(e.data);window.raw.frames.push(t);if(t.startsWith('CONNECTED')){for(const q of['ready','messages','errors','receipts'])ws.send(`SUBSCRIBE\ndestination:/user/queue/${q}\nid:${q}\n\n\0`);ws.send('SEND\ndestination:/app/chat/ready\n\n{}\0')}if(t.includes('READY')||t.startsWith('ERROR')){clearTimeout(timer);resolve(t.includes('READY')?'READY':'ERROR')}}}),grant.ticket)}
async function submit(p,id,request,text){await p.evaluate(({id,request,text})=>window.raw.ws.send(`SEND\ndestination:/app/chat/send\ncontent-type:application/json\n\n${JSON.stringify({conversationId:id,clientMessageId:request,content:text})}\0`),{id,request,text})}
const event=request=>{const data=sql(`SELECT e.id,e.status,e.attempts,COALESCE(e.last_error,''),COALESCE(e.dispatched_users,-1),m.id,m.seq,e.replay_count FROM outbox_events e JOIN messages m ON m.id=e.message_id WHERE m.client_message_id='${request}'`);if(!data)return null;const[id,status,attempts,error,users,messageId,seq,replays]=data.split('\t');return{id,status,attempts:Number(attempts),error,users:Number(users),messageId,seq,replays:Number(replays)}}
async function state(request,status){await expect.poll(()=>event(request)?.status,{timeout:25000}).toBe(status);return event(request)}
const received=(label,request)=>frames.get(label).filter(m=>m.clientMessageId===request)
async function seen(labels,request,count=1){for(const label of labels)await expect.poll(()=>received(label,request).length,{timeout:25000}).toBeGreaterThanOrEqual(count)}
async function fault(id,request,mode){const at=rules.findIndex(r=>r.clientMessageId===request&&r.conversationId===id);if(at>=0)rules.splice(at,1);if(mode)rules.push({conversationId:id,clientMessageId:request,mode});const tmp=faultFile+'.tmp';await writeFile(tmp,JSON.stringify({rules}));await rename(tmp,faultFile)}
const bubble=(p,request)=>p.locator(`.message-row[data-client-message-id="${request}"]`)
const idBubble=(p,messageId)=>p.locator(`.message-row[data-message-id="${messageId}"]`)
async function uniqueUI(request,ps=[a1,a2,b]){const e=event(request);for(const p of ps)await expect(idBubble(p,e.messageId)).toHaveCount(1);expect(sql(`SELECT COUNT(*),COUNT(DISTINCT e.id) FROM messages m JOIN outbox_events e ON e.message_id=m.id WHERE m.client_message_id='${request}'`)).toBe('1\t1');return e}
async function restart(){const oldPid=backend.pid;await stop(backend);await expect.poll(async()=>{try{await fetch('http://127.0.0.1:8080/api/health');return false}catch{return true}}).toBe(true);backend=startJava();await ready('http://127.0.0.1:8080/api/health');for(const p of[a1,a2,b])await expect(p.getByText('实时在线',{exact:true})).toBeVisible({timeout:25000});observations.push({type:'actualJavaRestart',oldPid,newPid:backend.pid});}
async function confirmed(p,ctx,id,version=1){const user=await(await api(ctx,'auth/me')).json(),last=sql(`SELECT last_seq FROM conversations WHERE id=${id}`);await expect.poll(()=>sql(`SELECT ack_seq FROM device_sync_generations WHERE user_id=${user.id} AND device_id='${user.deviceId}' AND login_id='${user.loginId}' AND conversation_id=${id} AND membership_version=${version} AND active=TRUE`),{timeout:30000}).toBe(last);return{user,last}}
try{
 for(const url of[base,'http://127.0.0.1:8080/api/health']){let active=false;try{await fetch(url);active=true}catch{}if(active)throw new Error('先停止开发服务；8080/5173必须空闲')}
 const hadOutbox=sql("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='chat_dev' AND table_name='outbox_events'")==='1';legacyQueries=queries.slice(0,hadOutbox?11:10);originals=digests()
 await mkdir(evidence,{recursive:true});log=await open(path.join(root,'.tools/stage7a-services.log'),'w');backend=startJava();vite=spawn(process.execPath,[path.join(frontend,'node_modules/vite/bin/vite.js')],{cwd:frontend,env,stdio:['ignore',log.fd,log.fd],windowsHide:true});await Promise.all([ready(base),ready('http://127.0.0.1:8080/api/health')]);expect(digests()).toEqual(originals);observations.push({type:'migration',hadOutbox,legacyDataUnchanged:true})
 for(const name of names){sql(`INSERT INTO users(username,password_hash,nickname) SELECT '${name}',password_hash,'Outbox验收' FROM users WHERE username='alice'`);ids.push(sql(`SELECT id FROM users WHERE username='${name}'`))}
 sql(`INSERT INTO friendships(user_id,friend_id) VALUES(${ids[0]},${ids[1]}),(${ids[1]},${ids[0]})`)
 browser=await chromium.launch({headless:true,channel:'msedge'});[ca1,ca2,cb,cc]=await Promise.all([0,1,2,3].map(()=>browser.newContext({viewport:{width:1440,height:960},locale:'zh-CN'})));[a1,a2,b,c]=await Promise.all([ca1,ca2,cb,cc].map(ctx=>ctx.newPage()));pages.push(a1,a2,b,c);for(const[p,label]of[[a1,'A1'],[a2,'A2'],[b,'B'],[c,'C']])await monitor(p,label)
 await Promise.all([login(a1,names[0]),login(a2,names[0]),login(b,names[1]),login(c,names[2])]);direct=(await(await api(ca1,`friends/${ids[1]}/conversation`,'POST')).json()).id;group=(await(await api(cb,'groups','POST',{name:`Outbox群${suffix}`,memberIds:[ids[0]],clientRequestId:randomUUID()})).json()).id
 await Promise.all([a1,a2,b].map(p=>p.reload()));await Promise.all([a1,a2,b].map(p=>selected(p,direct)));sender=await cb.newPage();await sender.goto(`${base}/health`);expect(await raw(sender,cb)).toBe('READY')
 const initial=randomUUID();await submit(sender,direct,initial,'Outbox单聊三端');await state(initial,'COMPLETED');await seen(['A1','A2','B'],initial);await uniqueUI(initial);await confirmed(a2,ca2,direct)
 const helperRequest=randomUUID(),helperArgs=[path.join(root,'scripts/send-demo-messages.mjs'),'--user',names[1],'--conversation',direct,'--count','1','--request',helperRequest,'--label','原编号助手验收']
 for(let i=0;i<2;i++){const output=execFileSync(process.execPath,helperArgs,{cwd:root,env,encoding:'utf8',windowsHide:true,timeout:30000});expect(output).toContain('1 条均收到真实数据库保存确认')}
 await state(helperRequest,'COMPLETED');await seen(['A1','A2','B'],helperRequest);await uniqueUI(helperRequest)
 say('实际运行send-demo-messages --request原编号助手两次：两次均收到真实SAVED，MySQL消息/事件各一条，三端不重复')
 const groupInitial=randomUUID();await Promise.all([a1,a2,b].map(p=>selected(p,group)));await submit(sender,group,groupInitial,'Outbox群聊三端');await state(groupInitial,'COMPLETED');await seen(['A1','A2','B'],groupInitial);await uniqueUI(groupInitial);await confirmed(a2,ca2,group);expect(received('C',groupInitial)).toHaveLength(0);expect((await api(cc,`conversations/${group}/messages`)).status()).toBe(404)
 say('真实Java/MySQL、A1/A2/B隔离身份：单聊/群聊均由Outbox实时投递同一ID，三端单气泡、本地提交及设备ACK；非成员C无消息且历史404')
 for(let i=0;i<5;i++)await submit(sender,group,groupInitial,'Outbox群聊三端');await submit(sender,group,groupInitial,'篡改同编号内容');await expect.poll(()=>sender.evaluate(()=>window.raw.frames.some(f=>f.includes('CLIENT_MESSAGE_ID_CONFLICT')))).toBe(true);await uniqueUI(groupInitial);expect(event(groupInitial).attempts).toBe(1)
 say('原编号实际重复提交5次、再更换内容：原消息和事件始终各一条，内容冲突拒绝，不重新广播旧请求')
 // 阻断HTTP恢复：后续观察到的消息帧只能来自后台Outbox。
 blockSync=true
 for(const[id,label]of[[direct,'单聊'],[group,'群聊']]){
  await Promise.all([a1,a2,b].map(p=>selected(p,id)));const request=randomUUID();await fault(id,request,'pause-before-push');await submit(sender,id,request,`${label}事务后崩溃`);const paused=await state(request,'PROCESSING');expect(received('A2',request)).toHaveLength(0);observations.push({type:'beforePush',...paused,conversation:id})
  await restart();await fault(id,request,'');await state(request,'COMPLETED');await seen(['A1','A2','B'],request);const recovered=await uniqueUI(request);expect(recovered.attempts).toBeGreaterThanOrEqual(2);expect(await raw(sender,cb)).toBe('READY');
 }
 say('单聊和群聊分别在消息/事件提交后、推送前实际杀死Java；保持页面不刷新且阻断HTTP历史/补齐，重连后后台租约恢复，三端收到真实WebSocket帧')
 await Promise.all([a1,a2,b].map(p=>selected(p,group)));const duplicate=randomUUID();await fault(group,duplicate,'pause-after-push');await submit(sender,group,duplicate,'推送后未标完成');await seen(['A1','A2','B'],duplicate);const firstPush=await state(duplicate,'PROCESSING');await restart();await fault(group,duplicate,'');await state(duplicate,'COMPLETED');await seen(['A1','A2','B'],duplicate,2);await uniqueUI(duplicate);expect(await raw(sender,cb)).toBe('READY');observations.push({type:'duplicateAfterRestart',messageId:firstPush.messageId,frames:Object.fromEntries(['A1','A2','B'].map(label=>[label,received(label,duplicate).length]))})
 say('已推送但未标完成时实际中断Java；重启后同一ID再次到达A1/A2/B，每端收到至少两帧，页面/数据库仍一条；HTTP补齐仍被阻断')
 const failed=randomUUID();await fault(group,failed,'fail');await submit(sender,group,failed,'失败重试重放')
 const unaffected=randomUUID();await submit(sender,direct,unaffected,'群故障不阻塞单聊');await state(unaffected,'COMPLETED');await seen(['A1','A2','B'],unaffected)
 const failedState=await state(failed,'FAILED');expect(failedState.attempts).toBe(3);expect(failedState.error).toContain('LOCAL_INJECTED_FAILURE');expect(received('A2',failed)).toHaveLength(0)
 const inspect=execFileSync(process.execPath,[path.join(root,'scripts/outbox.mjs'),'show','--event',failedState.id],{encoding:'utf8',windowsHide:true});expect(inspect).toContain('FAILED');expect(inspect).toContain('LOCAL_INJECTED_FAILURE');await fault(group,failed,'');const replay=execFileSync(process.execPath,[path.join(root,'scripts/outbox.mjs'),'replay','--event',failedState.id],{encoding:'utf8',windowsHide:true});expect(replay).toContain('replayed');await state(failed,'COMPLETED');await seen(['A1','A2','B'],failed);await uniqueUI(failed);expect(event(failed).replays).toBe(1)
 observations.push({type:'failedAndReplayed',...failedState,replayed:event(failed)})
 say('真实投递异常→数据库退避→3次上限FAILED/保留原因，期间其他单聊正常推送；实际运行本机show与replay脚本，原事件重放成功，消息仍一条（生产默认上限5次）')
 blockSync=false;await Promise.all([a1,a2,b].map(p=>p.reload()));await Promise.all([a1,a2,b].map(p=>selected(p,group)));await confirmed(a2,ca2,group)
 // 无在线连接：先关传输，使用已提交待投递事件；上线只靠现有补齐。
 const offline=randomUUID();await fault(group,offline,'pause-before-push');await submit(sender,group,offline,'所有设备离线后补齐');await state(offline,'PROCESSING');for(const p of[a1,a2,b])await p.goto(`${base}/health`);await sender.evaluate(()=>window.raw.ws.close());await fault(group,offline,'');const offlineDone=await state(offline,'COMPLETED');expect(offlineDone.users).toBe(0);const beforeFrames=received('A2',offline).length
 await a2.goto(base);await selected(a2,group);await expect(idBubble(a2,offlineDone.messageId)).toHaveCount(1);expect(received('A2',offline).length).toBe(beforeFrames);await confirmed(a2,ca2,group)
 say('实际关闭全部成员实时连接后事件COMPLETED/dispatched_users=0，无设备ACK冒充；A2重新进入通过HTTP补齐拿到消息并本地提交/ACK')
 await Promise.all([a1.goto(base),b.goto(base)]);await Promise.all([a1,a2,b].map(p=>selected(p,group)));expect(await raw(sender,cb)).toBe('READY')
 // 退出/重新加入：同一旧连接不能接收旧事件。
 blockSync=true;const removed=randomUUID();await fault(group,removed,'pause-before-push');await submit(sender,group,removed,'移除前延迟事件');await state(removed,'PROCESSING');expect((await api(cb,`groups/${group}/members/${ids[0]}`,'DELETE')).status()).toBe(204);expect((await api(cb,`groups/${group}/members`,'POST',{userId:ids[0]})).status()).toBe(200);await fault(group,removed,'');await state(removed,'COMPLETED');await seen(['B'],removed);expect(received('A1',removed)).toHaveLength(0);expect(received('A2',removed)).toHaveLength(0)
 expect((await api(ca2,`conversations/${group}/messages`)).status()).toBe(200);const history=await(await api(ca2,`conversations/${group}/messages`)).json();expect(history.messages.some(m=>m.clientMessageId===removed)).toBe(false)
 say('延迟群事件期间移除并重新邀请成员：保留原连接仍收不到旧事件；历史按本次加入范围过滤，群主仍收到')
 blockSync=false;await Promise.all([a1,a2,b].map(p=>p.reload()));await Promise.all([a1,a2,b].map(p=>selected(p,group)));await confirmed(a2,ca2,group,2);blockSync=true
 const revoked=randomUUID();await fault(group,revoked,'pause-before-push');await submit(sender,group,revoked,'设备撤销后延迟');await state(revoked,'PROCESSING');const a2User=await(await api(ca2,'auth/me')).json(),cookies=await ca2.cookies();expect((await api(ca1,`devices/${a2User.deviceId}/revoke`,'POST')).status()).toBe(204);await fault(group,revoked,'');await state(revoked,'COMPLETED');await seen(['A1','B'],revoked);expect(received('A2',revoked)).toHaveLength(0)
 const stale=await browser.newContext();await stale.addCookies(cookies);expect((await api(stale,`conversations/${group}/messages`)).status()).toBe(401);expect((await api(stale,`conversations/${group}/sync?afterSeq=0&membershipVersion=2`)).status()).toBe(401);await stale.close()
 say('延迟事件期间撤销A2：旧Cookie历史/补齐401，旧连接无该消息；A1和B仍收到Outbox实时推送')
 blockSync=false;await a2.reload();await login(a2,names[0]);await selected(a2,group);await confirmed(a2,ca2,group,2);blockSync=true
 const loggedOut=randomUUID();await fault(group,loggedOut,'pause-before-push');await submit(sender,group,loggedOut,'退出登录后的延迟事件');await state(loggedOut,'PROCESSING');expect((await api(ca2,'auth/logout','POST')).status()).toBe(204);await fault(group,loggedOut,'');await state(loggedOut,'COMPLETED');await seen(['A1','B'],loggedOut);expect(received('A2',loggedOut)).toHaveLength(0)
 say('延迟事件期间A2主动退出登录：已有实时连接不能收到该事件，A1/B仍正常收到')
 const left=randomUUID();await fault(group,left,'pause-before-push');await submit(sender,group,left,'退群后的延迟事件');await state(left,'PROCESSING');expect((await api(ca1,`groups/${group}/leave`,'POST')).status()).toBe(204);await fault(group,left,'');await state(left,'COMPLETED');await seen(['B'],left);expect(received('A1',left)).toHaveLength(0);expect((await api(ca1,`conversations/${group}/messages`)).status()).toBe(404)
 expect((await api(cb,`groups/${group}/members`,'POST',{userId:ids[0]})).status()).toBe(200)
 say('延迟事件期间A1主动退群：保留旧连接无该事件、历史404；重新邀请后旧事件也不进入新可见范围')
 const dissolved=randomUUID();await fault(group,dissolved,'pause-before-push');await submit(sender,group,dissolved,'解散后的延迟事件');await state(dissolved,'PROCESSING');expect((await api(cb,`groups/${group}/dissolve`,'POST')).status()).toBe(204);await fault(group,dissolved,'');const dissolvedDone=await state(dissolved,'COMPLETED');expect(dissolvedDone.users).toBe(0);for(const label of['A1','A2','B','C'])expect(received(label,dissolved)).toHaveLength(0);expect((await api(cb,`conversations/${group}/messages`)).status()).toBe(404)
 say('延迟事件期间解散群：所有旧连接均无推送，事件完成但授权在线用户0；数据库仍保留群、消息及事件')
 blockSync=false;await a1.reload();await selected(a1,direct);await confirmed(a1,ca1,direct)
 const oldReplay=randomUUID();await fault(direct,oldReplay,'fail');await submit(sender,direct,oldReplay,'最新页基线之前的旧事件');const oldFailed=await state(oldReplay,'FAILED')
 const beforeBulk=Number(sql(`SELECT last_seq FROM conversations WHERE id=${direct}`))
 await sender.evaluate(id=>{for(let i=0;i<65;i++)window.raw.ws.send(`SEND\ndestination:/app/chat/send\ncontent-type:application/json\n\n${JSON.stringify({conversationId:id,clientMessageId:crypto.randomUUID(),content:`旧事件重放基线样本${i}`})}\0`)},direct)
 await expect.poll(()=>Number(sql(`SELECT last_seq FROM conversations WHERE id=${direct}`)),{timeout:30000}).toBe(beforeBulk+65)
 await expect.poll(()=>sql(`SELECT COUNT(*) FROM outbox_events e JOIN messages m ON m.id=e.message_id WHERE m.conversation_id=${direct} AND e.id<>${oldFailed.id} AND e.status<>'COMPLETED'`),{timeout:30000}).toBe('0')
 await coldMessageCache(a1,base);await selected(a1,direct);await expect(a1.locator('[data-message-id]')).toHaveCount(50);await confirmed(a1,ca1,direct)
 await a1.locator('.message-list').evaluate(e=>{e.scrollTop=0});const oldPosition=await a1.locator('.message-list').evaluate(e=>e.scrollTop)
 await fault(direct,oldReplay,'');execFileSync(process.execPath,[path.join(root,'scripts/outbox.mjs'),'replay','--event',oldFailed.id],{encoding:'utf8',windowsHide:true});await state(oldReplay,'COMPLETED');await seen(['A1'],oldReplay)
 await expect(a1.locator('[data-message-id]')).toHaveCount(50);expect(Math.abs(await a1.locator('.message-list').evaluate(e=>e.scrollTop)-oldPosition)).toBeLessThanOrEqual(3);await expect(a1.locator('.cache-banner')).toHaveAttribute('data-cache-state','ready');await confirmed(a1,ca1,direct)
 await a1.getByRole('button',{name:'加载更早消息',exact:true}).click();await expect(idBubble(a1,oldFailed.messageId)).toHaveCount(1)
 const allIds=sql(`SELECT id FROM messages WHERE conversation_id=${direct} ORDER BY seq`).split('\n');await expect.poll(async()=>JSON.stringify(await a1.locator('[data-message-id]').evaluateAll(es=>es.map(e=>e.dataset.messageId)))===JSON.stringify(allIds)).toBe(true)
 observations.push({type:'oldEventAfterLatestPage',oldSeq:oldFailed.seq,latestBaseline:Number(sql(`SELECT last_seq FROM conversations WHERE id=${direct}`))-50,latestPageCount:50,allMessagesAfterHistory:allIds.length})
 say('先让旧事件FAILED，再新增65条建立最新50条冷缓存；原事件重放产生真实旧帧但不插入孤立片段/不跳动，缓存和ACK有效；主动加载历史后旧消息仅一条，全部ID与SQL一致')
 await a1.screenshot({path:path.join(evidence,'stage7a-desktop.png'),fullPage:true});await a1.setViewportSize({width:390,height:844});expect(await a1.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);await a1.screenshot({path:path.join(evidence,'stage7a-mobile.png'),fullPage:true});expect(errors).toEqual([])
 result={passed:true,checkedAt:new Date().toISOString(),steps,observations,pageErrors:errors,httpCatchupBlockedDuringCrashTests:true,temporaryUsers:names,temporaryMessages:Number(sql(`SELECT COUNT(*) FROM messages WHERE conversation_id IN(${direct},${group})`)),originalDemoMessagesAdded:0,legacyDataUnchanged:true}
}catch(error){await a1?.screenshot({path:path.join(root,'.tools/stage7a-failure.png'),fullPage:true}).catch(()=>{});console.log(JSON.stringify({steps,errors,observations},null,2));throw error}
finally{
 await browser?.close();await Promise.all([stop(backend),stop(vite)]);await log?.close()
 if(ids.length){const all=ids.join(','),convs=sql(`SELECT DISTINCT conversation_id FROM conversation_members WHERE user_id IN(${all})`).split('\n').filter(Boolean);for(const id of convs)sql(`DELETE FROM messages WHERE conversation_id=${id};DELETE FROM conversation_members WHERE conversation_id=${id};DELETE FROM conversations WHERE id=${id}`);sql(`DELETE FROM friendships WHERE user_id IN(${all}) OR friend_id IN(${all});DELETE FROM friend_requests WHERE from_user_id IN(${all}) OR to_user_id IN(${all});DELETE FROM websocket_tickets WHERE user_id IN(${all});DELETE FROM login_sessions WHERE user_id IN(${all});DELETE FROM users WHERE id IN(${all})`)}
 await rm(faultFile,{force:true});await rm(faultFile+'.tmp',{force:true});if(originals)expect(digests()).toEqual(originals)
 if(result){await writeFile(path.join(evidence,'stage7a-result.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result,null,2))}
}
