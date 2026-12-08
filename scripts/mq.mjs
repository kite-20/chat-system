// 本机管理：使用项目既有数据库客户端与官方mqadmin，不新增HTTP管理入口。
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
const root=fileURLToPath(new URL('../',import.meta.url)),args=process.argv.slice(2),command=args.shift()||'progress',opts=new Map()
for(let i=0;i<args.length;i+=2)opts.set(args[i],args[i+1])
const validName=v=>{if(!/^[A-Za-z0-9_-]{1,90}$/.test(v))throw new Error('无效topic/group');return v}
const group=validName(opts.get('--group')||'ChujianLocalPushV1'),topic=validName(opts.get('--topic')||'ChujianMessagesV1')
const mq=(...params)=>execFileSync('docker',['compose','-f',path.join(root,'deploy/rocketmq-compose.yaml'),'exec','-T','broker','sh','mqadmin',...params,'-n','namesrv:9876'],{encoding:'utf8',windowsHide:true,timeout:30000})
function sql(query){return execFileSync('docker',['compose','--env-file',path.join(root,'.tools/database.env'),'-f',path.join(root,'deploy/compose.yaml'),'exec','-T','mysql','sh','-c','MYSQL_PWD="$MYSQL_PASSWORD" exec mysql -h 127.0.0.1 -u chat_app -D chat_dev --batch --skip-column-names -e "$1"','sh',query],{encoding:'utf8',windowsHide:true,timeout:15000}).trim()}
if(command==='progress')console.log(mq('consumerProgress','-g',group,'-t',topic))
else if(command==='inspect'||command==='replay-consumption'){
 const id=opts.get('--event');if(!/^[1-9]\d{0,17}$/.test(id||''))throw new Error('--event需要正整数')
 const row=sql(`SELECT message_id FROM outbox_events WHERE id=${id} AND delivery_mode='ROCKETMQ'`);if(!row)throw new Error('不存在MQ事件')
 const dead=mq('queryMsgByKey','-t',`%DLQ%${group}`,'-k',`outbox:${id}`)
 console.log(dead)
 if(command==='replay-consumption'){
  if(!/[A-Fa-f0-9]{32}/.test(dead))throw new Error('未在指定组的真实死信队列查到该事件，未重放')
  const attempt=sql(`INSERT INTO mq_publication_attempts(event_id,lease_token,status) VALUES(${id},'${randomUUID()}','MANUAL_STARTED');SELECT LAST_INSERT_ID()`)
  try {
   const output=mq('sendMessage','-t',topic,'-c','MESSAGE_SAVED','-k',`outbox:${id}`,'-p',JSON.stringify({version:1,eventId:id,messageId:row}))
   console.log(output)
   const match=/^\S+\s+\d+\s+SEND_OK\s+([A-Fa-f0-9]+)\s*$/m.exec(output)
   if(!match)throw new Error('未得到官方发送结果表的SEND_OK及消息编号；结果未知，可按同事件重试')
   sql(`UPDATE mq_publication_attempts SET status='MANUAL_SEND_OK',mq_message_id=${match?`'${match[1]}'`:'NULL'},finished_at=CURRENT_TIMESTAMP(6) WHERE id=${attempt}`)
   console.log('已将死信事件重新发布到正常topic，稳定eventId/messageId不变；未删除原死信，未修改消息、Outbox状态或其他消费位置。')
  }catch(error){sql(`UPDATE mq_publication_attempts SET status='UNKNOWN',error_code='MANUAL_REPLAY_UNKNOWN',finished_at=CURRENT_TIMESTAMP(6) WHERE id=${attempt}`);throw error}
 }
}else throw new Error('命令：progress；inspect --event ID；replay-consumption --event ID；测试隔离组另加--group NAME --topic NAME')
