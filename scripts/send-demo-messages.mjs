// 手工验收助手：仅向明确选择的会话追加演示消息，使用现有浏览器/登录/WebSocket 接口。
import { createRequire } from 'node:module'
const require = createRequire(new URL('../frontend/package.json', import.meta.url))
const { chromium } = require('@playwright/test')
const options = new Map()
for (let i=2;i<process.argv.length;i+=2) options.set(process.argv[i],process.argv[i+1])
const username=options.get('--user') || 'bob', conversation=options.get('--conversation'), count=Number(options.get('--count') || '125')
const label=options.get('--label') || `手动补齐验收${new Date().toISOString()}`
const requestId=options.get('--request')
if(requestId&&(!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(requestId)||count!==1))throw new Error('--request需要UUID，且只能与--count 1一起使用；重试保持相同label')
if (!Number.isInteger(count)||count<1||count>200||label.length>100) throw new Error('count 需要为 1～200 的整数；label 最多 100 字符')
const base='http://127.0.0.1:5173',headers={'X-Requested-With':'fetch','Content-Type':'application/json'}
const browser=await chromium.launch({headless:true,channel:'msedge'})
try {
  const context=await browser.newContext()
  const login=await context.request.post(`${base}/api/auth/login`,{headers,data:{username,password:process.env.CHAT_DEMO_PASSWORD || 'ChatDemo!2026'}})
  if(!login.ok()) throw new Error(`登录失败：${(await login.json()).message}`)
  const response=await context.request.get(`${base}/api/conversations`)
  if(!response.ok()) throw new Error('读取会话失败')
  const conversations=await response.json()
  if(!conversation) {
    console.log(`账号 ${username} 可用会话：`)
    for(const c of conversations)console.log(`${c.id}  ${c.type==='GROUP'?'群聊':'单聊'}  ${c.title}`)
    console.log('请增加 --conversation 编号，再执行；本次没有发送消息。')
  } else {
    const target=conversations.find(c=>c.id===conversation)
    if(!target)throw new Error('账号不能访问指定会话，请先省略 --conversation 查看列表')
    const ticketResponse=await context.request.post(`${base}/api/ws-tickets`,{headers})
    if(!ticketResponse.ok())throw new Error('申请实时连接失败')
    const {ticket}=await ticketResponse.json(),page=await context.newPage();await page.goto(`${base}/health`)
    console.log(`向 ${target.title}（${conversation}）追加 ${count} 条演示消息，发送身份 ${username}。`)
    const saved=await page.evaluate(({ticket,conversation,count,label,requestId})=>new Promise((resolve,reject)=>{
      const ws=new WebSocket(`ws://${location.host}/ws`),pending=new Set(),saved=new Set()
      const timeout=setTimeout(()=>{ws.close();reject(new Error('等待保存超时，部分消息可能已经保存；请先查看历史，不要盲目重复执行'))},45000)
      const send=(destination,body)=>ws.send(`SEND\ndestination:${destination}\ncontent-type:application/json\n\n${JSON.stringify(body)}\0`)
      ws.onopen=()=>ws.send(`CONNECT\naccept-version:1.2\nhost:localhost\nx-chat-ticket:${ticket}\n\n\0`)
      ws.onerror=()=>{clearTimeout(timeout);reject(new Error('实时连接失败'))}
      ws.onmessage=event=>{
        const text=String(event.data)
        if(text.startsWith('CONNECTED')) {
          for(const name of ['ready','receipts','errors'])ws.send(`SUBSCRIBE\ndestination:/user/queue/${name}\nid:${name}\n\n\0`)
          send('/app/chat/ready',{})
        } else if(text.startsWith('MESSAGE')) {
          const body=JSON.parse(text.slice(text.indexOf('\n\n')+2).replace(/\0.*$/s,''))
          if(body.status==='READY')for(let i=1;i<=count;i++){const id=requestId||crypto.randomUUID();pending.add(id);send('/app/chat/send',{conversationId:conversation,clientMessageId:id,content:`${label} 第${i}条`})}
          if(body.code){clearTimeout(timeout);ws.close();reject(new Error(body.message));return}
          if(body.status==='SAVED'&&pending.has(body.clientMessageId)){
            saved.add(body.clientMessageId)
            if(saved.size===count){clearTimeout(timeout);ws.close();resolve(saved.size)}
          }
        } else if(text.startsWith('ERROR')){clearTimeout(timeout);ws.close();reject(new Error('服务端拒绝连接'))}
      }
    }),{ticket,conversation,count,label,requestId})
    console.log(`完成：${saved} 条均收到真实数据库保存确认。消息会保留在该会话历史中。`)
  }
} finally { await browser.close() }
