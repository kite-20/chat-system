CREATE TABLE devices (
    id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
    user_id BIGINT NOT NULL,
    client_device_key CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    name VARCHAR(80) NOT NULL,
    last_seen_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    revoked_at TIMESTAMP(6) NULL,
    created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    CONSTRAINT uk_devices_user_key UNIQUE(user_id, client_device_key),
    CONSTRAINT fk_devices_user FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

ALTER TABLE login_sessions
    ADD COLUMN device_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
    ADD COLUMN revoked_at TIMESTAMP(6) NULL,
    ADD COLUMN browser_state_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL;

-- 保留旧凭证和到期时间；每份既有会话分配独立设备，不猜测浏览器指纹。
UPDATE login_sessions SET device_id = UUID(),browser_state_id=UUID();
INSERT INTO devices(id,user_id,client_device_key,name,last_seen_at,created_at)
    SELECT device_id,user_id,UUID(),'既有登录（迁移）',created_at,created_at FROM login_sessions;
ALTER TABLE login_sessions
    MODIFY COLUMN device_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    MODIFY COLUMN browser_state_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    ADD INDEX idx_sessions_device(device_id),
    ADD CONSTRAINT fk_sessions_device FOREIGN KEY(device_id) REFERENCES devices(id) ON DELETE CASCADE;
