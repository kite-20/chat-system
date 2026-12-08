-- 先停止7A Java再升级。旧COMPLETED保持历史直接推送语义，不回填发布任务。
ALTER TABLE outbox_events
  ADD COLUMN delivery_mode VARCHAR(20) NOT NULL DEFAULT 'ROCKETMQ',
  ADD COLUMN published_at TIMESTAMP(6) NULL,
  ADD COLUMN last_mq_message_id VARCHAR(160) NULL,
  DROP CHECK ck_outbox_status,
  ADD CONSTRAINT ck_outbox_status CHECK (status IN ('PENDING','PROCESSING','COMPLETED','FAILED','PUBLISHED'));
UPDATE outbox_events SET delivery_mode='LEGACY_SOCKET' WHERE status='COMPLETED';
-- 只释放旧进程租约，保留次数及错误；FAILED保留待人工重放。
UPDATE outbox_events SET status='PENDING',lease_token=NULL,lease_until=NULL WHERE status='PROCESSING';

CREATE TABLE mq_publication_attempts (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  event_id BIGINT NOT NULL,
  lease_token CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'STARTED',
  mq_message_id VARCHAR(160) NULL,
  error_code VARCHAR(240) NULL,
  started_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  finished_at TIMESTAMP(6) NULL,
  CONSTRAINT fk_mq_publication_event FOREIGN KEY(event_id) REFERENCES outbox_events(id) ON DELETE CASCADE,
  INDEX idx_mq_publication_event(event_id,id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE mq_consumption_attempts (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  event_id BIGINT NOT NULL,
  mq_message_id VARCHAR(160) NOT NULL,
  consumer_group VARCHAR(100) NOT NULL,
  reconsume_times INT NOT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'PROCESSING',
  dispatched_users INT NULL,
  error_code VARCHAR(240) NULL,
  started_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  finished_at TIMESTAMP(6) NULL,
  CONSTRAINT fk_mq_consumption_event FOREIGN KEY(event_id) REFERENCES outbox_events(id) ON DELETE CASCADE,
  INDEX idx_mq_consumption_event(event_id,id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
