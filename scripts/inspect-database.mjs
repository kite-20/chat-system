import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const root = fileURLToPath(new URL('../', import.meta.url))
// 只读查询；不输出数据库密码、完整密码哈希或会话凭证。
const sql = `SELECT id,username,nickname,LEFT(password_hash,7) AS hash_algorithm,LENGTH(password_hash) AS hash_length,created_at FROM users ORDER BY id;
SELECT c.id,c.type,c.group_name,c.owner_id,c.status,c.last_seq FROM conversations c ORDER BY c.id;
SELECT m.conversation_id,u.username,m.role,m.status,m.joined_seq,m.membership_version FROM conversation_members m JOIN users u ON u.id=m.user_id ORDER BY m.conversation_id,u.id;
SELECT u.username,f.username AS friend FROM friendships s JOIN users u ON u.id=s.user_id JOIN users f ON f.id=s.friend_id ORDER BY u.username,f.username;
SELECT r.id,a.username AS sender,b.username AS receiver,r.status,r.created_at,r.decided_at FROM friend_requests r JOIN users a ON a.id=r.from_user_id JOIN users b ON b.id=r.to_user_id ORDER BY r.id DESC LIMIT 20;
SELECT m.id,m.conversation_id,m.seq,u.username AS sender,m.content,m.created_at FROM messages m JOIN users u ON u.id=m.sender_id ORDER BY m.id DESC LIMIT 10;
SELECT version,description,success FROM flyway_schema_history;
SELECT u.username,g.device_id,g.login_id,g.conversation_id,g.membership_version,g.generation,g.baseline_seq,g.ack_seq,g.active,g.updated_at
  FROM device_sync_generations g JOIN users u ON u.id=g.user_id ORDER BY g.updated_at DESC LIMIT 50;
SELECT d.id,u.username,d.name,d.last_seen_at,
  CASE WHEN d.revoked_at IS NOT NULL THEN 'REVOKED'
    WHEN EXISTS(SELECT 1 FROM login_sessions s WHERE s.device_id=d.id AND s.revoked_at IS NULL AND s.expires_at>CURRENT_TIMESTAMP(6)) THEN 'ACTIVE'
    ELSE 'EXPIRED' END AS state
  FROM devices d JOIN users u ON u.id=d.user_id ORDER BY u.id,d.created_at;`
const output = execFileSync('docker', ['compose', '--env-file', path.join(root, '.tools/database.env'),
  '-f', path.join(root, 'deploy/compose.yaml'), 'exec', '-T', 'mysql', 'sh', '-c',
  'MYSQL_PWD="$MYSQL_PASSWORD" exec mysql --default-character-set=utf8mb4 -h 127.0.0.1 -u chat_app -D chat_dev --table -e "$1"', 'sh', sql],
{ encoding: 'utf8', windowsHide: true, timeout: 15000 })
process.stdout.write(output)
