// 仅限拥有本项目数据库配置文件的本机操作者。没有新增公网管理接口。
import { execFileSync } from 'node:child_process'
import { readFile, writeFile, rename, mkdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const root=fileURLToPath(new URL('../',import.meta.url)),args=process.argv.slice(2),command=args.shift()||'list',opts=new Map()
for(let i=0;i<args.length;i+=2)opts.set(args[i],args[i+1])
const number=(value,label)=>{if(!/^[1-9]\d{0,17}$/.test(value||''))throw new Error(`${label}必须是正整数编号`);return value}
const uuid=value=>{if(!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value||''))throw new Error('请求编号必须为UUID');return value}
function sql(query){return execFileSync('docker',['compose','--env-file',path.join(root,'.tools/database.env'),'-f',path.join(root,'deploy/compose.yaml'),'exec','-T','mysql','sh','-c','MYSQL_PWD="$MYSQL_PASSWORD" exec mysql --default-character-set=utf8mb4 -h 127.0.0.1 -u chat_app -D chat_dev --table -e "$1"','sh',query],{encoding:'utf8',windowsHide:true,timeout:15000})}
if(command==='list'||command==='show'){
 const filters=[]
 if(opts.has('--conversation'))filters.push(`m.conversation_id=${number(opts.get('--conversation'),'会话')}`)
 if(opts.has('--event'))filters.push(`e.id=${number(opts.get('--event'),'事件')}`)
 if(opts.has('--status')){const status=opts.get('--status');if(!['PENDING','PROCESSING','FAILED','COMPLETED','PUBLISHED'].includes(status))throw new Error('无效状态');filters.push(`e.status='${status}'`)}
 console.log(sql(`SELECT e.id,e.message_id,m.conversation_id,m.seq,m.client_message_id,e.delivery_mode,e.status,e.attempts,e.replay_count,e.available_at,e.lease_until,e.last_error,e.published_at,e.last_mq_message_id FROM outbox_events e JOIN messages m ON m.id=e.message_id ${filters.length?'WHERE '+filters.join(' AND '):''} ORDER BY e.id DESC LIMIT 50`))
 if(command==='show'){
  const id=number(opts.get('--event'),'事件');console.log(sql(`SELECT * FROM mq_publication_attempts WHERE event_id=${id} ORDER BY id;SELECT * FROM mq_consumption_attempts WHERE event_id=${id} ORDER BY id`))
 }
 console.log('7A LEGACY_SOCKET/COMPLETED保持历史语义；7B PUBLISHED仅表示MQ发布确认。RETURN_SUCCESS为消费回调即将返回，不等于Broker已记录offset、设备收到或已读。')
}else if(command==='replay'){
 const id=number(opts.get('--event'),'事件')
 console.log(sql(`UPDATE outbox_events SET status='PENDING',attempts=0,replay_count=replay_count+1,available_at=CURRENT_TIMESTAMP(6),lease_token=NULL,lease_until=NULL,completed_at=NULL,dispatched_users=NULL WHERE id=${id} AND status='FAILED';SELECT ROW_COUNT() AS replayed;SELECT id,status,attempts,replay_count,last_error FROM outbox_events WHERE id=${id}`))
 console.log('只重放指定FAILED事件，保留消息编号和上次错误；replayed=0表示不存在或当前状态不允许。后台可能立即领取。')
}else if(command==='fault'||command==='clear-fault'){
 const conversationId=number(opts.get('--conversation'),'会话'),clientMessageId=uuid(opts.get('--request')),file=path.join(root,'.tools/outbox-fault.json')
 let rules=[];try{rules=JSON.parse(await readFile(file,'utf8')).rules||[]}catch(error){if(error.code!=='ENOENT')throw error}
 rules=rules.filter(r=>r.conversationId!==conversationId||r.clientMessageId!==clientMessageId)
 if(command==='fault'){
  const mode=opts.get('--mode');if(!['fail','pause-before-publish','pause-after-publish','consume-fail','pause-before-consume','pause-after-consume-push'].includes(mode))throw new Error('模式：fail、pause-before-publish、pause-after-publish、consume-fail、pause-before-consume、pause-after-consume-push')
  rules.push({conversationId,clientMessageId,mode})
 }
 await mkdir(path.dirname(file),{recursive:true});const tmp=file+`.${process.pid}.tmp`;await writeFile(tmp,JSON.stringify({rules},null,2));await rename(tmp,file)
 console.log(`${command==='fault'?'已配置':'已清除'}定向故障：会话${conversationId}，原请求${clientMessageId}。Java还必须显式以--app.outbox.faults-enabled=true启动才会注入；默认启动不注入。`)
}else throw new Error('命令：list [--conversation ID] [--status FAILED]；show --event ID；replay --event ID；fault/clear-fault --conversation ID --request UUID [--mode fail|pause-before-publish|pause-after-publish|consume-fail|pause-before-consume|pause-after-consume-push]')
