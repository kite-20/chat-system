CREATE TABLE friend_requests (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    from_user_id BIGINT NOT NULL,
    to_user_id BIGINT NOT NULL,
    client_request_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    status VARCHAR(16) NOT NULL DEFAULT 'PENDING',
    pending_pair_key VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin
        GENERATED ALWAYS AS (CASE WHEN status = 'PENDING'
            THEN CONCAT(LEAST(from_user_id, to_user_id), ':', GREATEST(from_user_id, to_user_id))
            ELSE NULL END) STORED,
    created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    decided_at TIMESTAMP(6) NULL,
    CONSTRAINT uk_friend_requests_client UNIQUE (from_user_id, client_request_id),
    CONSTRAINT uk_friend_requests_pending_pair UNIQUE (pending_pair_key),
    INDEX idx_friend_requests_inbox (to_user_id, id DESC),
    INDEX idx_friend_requests_sent (from_user_id, id DESC),
    CONSTRAINT ck_friend_requests_not_self CHECK (from_user_id <> to_user_id),
    CONSTRAINT ck_friend_requests_status CHECK (status IN ('PENDING', 'ACCEPTED', 'REJECTED')),
    CONSTRAINT fk_friend_requests_from FOREIGN KEY (from_user_id) REFERENCES users(id),
    CONSTRAINT fk_friend_requests_to FOREIGN KEY (to_user_id) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE friendships (
    user_id BIGINT NOT NULL,
    friend_id BIGINT NOT NULL,
    created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    PRIMARY KEY (user_id, friend_id),
    CONSTRAINT ck_friendships_not_self CHECK (user_id <> friend_id),
    CONSTRAINT fk_friendships_user FOREIGN KEY (user_id) REFERENCES users(id),
    CONSTRAINT fk_friendships_friend FOREIGN KEY (friend_id) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Compatibility: existing alice/bob demo conversation and messages keep their IDs.
INSERT INTO friendships(user_id, friend_id)
SELECT a.id, b.id FROM users a JOIN users b ON b.username = 'bob'
WHERE a.username = 'alice'
  AND EXISTS (SELECT 1 FROM conversations c
      JOIN conversation_members ma ON ma.conversation_id=c.id AND ma.user_id=a.id
      JOIN conversation_members mb ON mb.conversation_id=c.id AND mb.user_id=b.id
      WHERE c.type='DIRECT' AND c.direct_pair_key=CONCAT(LEAST(a.id,b.id),':',GREATEST(a.id,b.id)))
UNION ALL
SELECT b.id, a.id FROM users a JOIN users b ON b.username = 'bob'
WHERE a.username = 'alice'
  AND EXISTS (SELECT 1 FROM conversations c
      JOIN conversation_members ma ON ma.conversation_id=c.id AND ma.user_id=a.id
      JOIN conversation_members mb ON mb.conversation_id=c.id AND mb.user_id=b.id
      WHERE c.type='DIRECT' AND c.direct_pair_key=CONCAT(LEAST(a.id,b.id),':',GREATEST(a.id,b.id)));
