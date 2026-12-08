ALTER TABLE conversations
    MODIFY direct_pair_key VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
    ADD group_name VARCHAR(60) NULL,
    ADD owner_id BIGINT NULL,
    ADD status VARCHAR(16) NOT NULL DEFAULT 'ACTIVE',
    ADD client_create_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
    ADD create_payload_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
    ADD CONSTRAINT uk_group_create UNIQUE (owner_id, client_create_id),
    ADD CONSTRAINT fk_group_owner FOREIGN KEY (owner_id) REFERENCES users(id),
    ADD CONSTRAINT ck_conversation_type CHECK (type IN ('DIRECT','GROUP')),
    ADD CONSTRAINT ck_conversation_status CHECK (status IN ('ACTIVE','DISSOLVED'));

ALTER TABLE conversation_members
    ADD role VARCHAR(16) NOT NULL DEFAULT 'MEMBER',
    ADD status VARCHAR(16) NOT NULL DEFAULT 'ACTIVE',
    ADD joined_seq BIGINT NOT NULL DEFAULT 0,
    ADD membership_version BIGINT NOT NULL DEFAULT 1,
    ADD CONSTRAINT ck_member_role CHECK (role IN ('OWNER','MEMBER')),
    ADD CONSTRAINT ck_member_status CHECK (status IN ('ACTIVE','LEFT','REMOVED'));
