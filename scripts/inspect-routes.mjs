import {execFileSync} from 'node:child_process'
import {readFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import path from 'node:path'
const root=fileURLToPath(new URL('../',import.meta.url))
const cli=(...args)=>JSON.parse(execFileSync('docker',['compose','-f',path.join(root,'deploy/redis-compose.yaml'),'exec','-T','redis','redis-cli','--json',...args],{encoding:'utf8',windowsHide:true,timeout:2500}))
// Intentionally read-only, fixed project namespace and whitelisted descriptor fields.
let local
try{local=JSON.parse(readFileSync(path.join(root,'.tools/run/route-status.json'),'utf8'))}catch{local={state:'NO_LOCAL_SNAPSHOT'}}
const records=[]
let redisError
try{
 let cursor='0'
 do{
  const page=cli('SCAN',cursor,'MATCH','chujian:chat:route:v1:*:conn:*','COUNT','100');cursor=String(page[0])
  for(const key of page[1]){
   const text=cli('GET',key);if(!text)continue
   let value;try{value=JSON.parse(text)}catch{continue}
   const {userId,deviceId,loginId,connectionId,nodeId,processInstance,connectedAt}=value
   records.push({key,userId,deviceId,loginId,connectionId,nodeId,processInstance,connectedAt,ttlMs:cli('PTTL',key)})
  }
 }while(cursor!=='0')
}catch(e){redisError='Project Redis unavailable or command exceeded 2500ms; inspect local snapshot checkedAt for freshness.'}
const snapshotAgeMs=local.checkedAt?Date.now()-Date.parse(local.checkedAt):null
console.log(JSON.stringify({checkedAt:new Date().toISOString(),snapshotAgeMs,snapshotWithinTwoRenewals:snapshotAgeMs!==null&&snapshotAgeMs<2*local.renewMs,local,records,redisError},null,2))
