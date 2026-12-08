// 在自身临时 schema 中重复运行原始 SQL，精确比较旧凭证/到期时间，不回退业务库。
import { execFileSync } from 'node:child_process'
import { readFile, writeFile } from 'node:fs/promises'
import { createHash, randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import assert from 'node:assert/strict'

const root=path.resolve(fileURLToPath(new URL('../',import.meta.url)),'..')
const schema=`chat_s6a_migration_${Date.now()}`
assert.match(schema,/^chat_s6a_migration_[0-9]{13}$/)
const compose=['compose','--env-file',path.join(root,'.tools/database.env'),'-f',path.join(root,'deploy/compose.yaml')]
function sql(query) {
  return execFileSync('docker',[...compose,'exec','-T','mysql','sh','-c','MYSQL_PWD="$MYSQL_ROOT_PASSWORD" exec mysql --default-character-set=utf8mb4 -u root --batch --skip-column-names --raw'],{input:query,encoding:'utf8',windowsHide:true,timeout:20000}).trim()
}
const query=q=>sql(`USE ${schema};\n${q}`)
const digest=q=>createHash('sha256').update(query(q)).digest('hex')
let created=false
try {
  sql(`CREATE DATABASE ${schema} CHARACTER SET utf8mb4;`);created=true
  const migrations=['V1__users_and_login_sessions.sql','V2__direct_conversation_messages.sql','V3__friends_and_requests.sql','V4__groups_and_membership.sql','V5__devices_and_session_revocation.sql']
  for(const file of migrations.slice(0,4))query(await readFile(path.join(root,'backend/src/main/resources/db/migration',file),'utf8'))
  const hashes=[0,1].map(()=>createHash('sha256').update(randomBytes(32)).digest('hex'))
  query(`INSERT INTO users(username,password_hash,nickname) VALUES('migration_fixture','unusable-fixture','迁移样本');
    INSERT INTO login_sessions(token_hash,user_id,expires_at) VALUES('${hashes[0]}',1,CURRENT_TIMESTAMP(6)+INTERVAL 1 HOUR),('${hashes[1]}',1,CURRENT_TIMESTAMP(6)-INTERVAL 1 HOUR);`)
  const fields='SELECT token_hash,user_id,expires_at,created_at FROM login_sessions ORDER BY token_hash',before=digest(fields)
  query(await readFile(path.join(root,'backend/src/main/resources/db/migration',migrations[4]),'utf8'))
  assert.equal(digest(fields),before)
  assert.equal(query('SELECT COUNT(*) FROM login_sessions s JOIN devices d ON d.id=s.device_id AND d.user_id=s.user_id WHERE d.name=\'既有登录（迁移）\' AND s.browser_state_id IS NOT NULL'), '2')
  assert.equal(query(`SELECT COUNT(*) FROM login_sessions s JOIN devices d ON d.id=s.device_id WHERE s.token_hash='${hashes[0]}' AND s.revoked_at IS NULL AND d.revoked_at IS NULL AND s.expires_at>CURRENT_TIMESTAMP(6)`),'1')
  assert.equal(query(`SELECT COUNT(*) FROM login_sessions WHERE token_hash='${hashes[1]}' AND expires_at>CURRENT_TIMESTAMP(6)`),'0')
  const result={passed:true,checkedAt:new Date().toISOString(),exactOriginalV1ThroughV5Sql:true,oldCredentialExpiryAndCreationExactlyEqual:true,validSessionStillValid:true,expiredSessionStillExpired:true,legacyDeviceCount:2,temporarySchemaOnly:true}
  await writeFile(path.join(root,'docs/evidence/stage6a-migration-exact-result.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result,null,2))
} finally {if(created)sql(`DROP DATABASE ${schema};`)}
