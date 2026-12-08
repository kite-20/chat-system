package com.example.chat.group;

import java.util.List;
import org.apache.ibatis.annotations.*;

@Mapper
public interface GroupMapper {
    @Select("SELECT id,group_name,owner_id,status,last_seq,create_payload_hash FROM conversations WHERE id=#{id} AND type='GROUP' FOR UPDATE")
    GroupRow lock(@Param("id") long id);

    // 创建者用户行已串行化原编号请求；这里不再反向取得会话写锁。
    @Select("SELECT id,group_name,owner_id,status,last_seq,create_payload_hash FROM conversations WHERE owner_id=#{owner} AND client_create_id=#{key}")
    GroupRow byRequest(@Param("owner") long owner, @Param("key") String key);

    @Insert("INSERT INTO conversations(type,group_name,owner_id,client_create_id,create_payload_hash) VALUES('GROUP',#{name},#{owner},#{key},#{hash})")
    int insert(@Param("name") String name, @Param("owner") long owner, @Param("key") String key, @Param("hash") String hash);

    @Select("SELECT status FROM conversation_members WHERE conversation_id=#{group} AND user_id=#{user} FOR UPDATE")
    String memberStatus(@Param("group") long group, @Param("user") long user);

    @Insert("""
        INSERT INTO conversation_members(conversation_id,user_id,role,joined_seq)
        VALUES(#{group},#{user},#{role},#{seq})
        ON DUPLICATE KEY UPDATE role=VALUES(role),status='ACTIVE',joined_seq=VALUES(joined_seq),
            joined_at=CURRENT_TIMESTAMP(6),membership_version=membership_version+1
        """)
    int join(@Param("group") long group, @Param("user") long user, @Param("role") String role, @Param("seq") long seq);

    @Select("SELECT COUNT(*) FROM conversation_members WHERE conversation_id=#{group} AND status='ACTIVE'")
    int size(@Param("group") long group);

    @Select("SELECT u.id,u.username,u.nickname,m.role,m.joined_seq FROM conversation_members m JOIN users u ON u.id=m.user_id WHERE m.conversation_id=#{group} AND m.status='ACTIVE' ORDER BY m.role DESC,u.id")
    List<MemberRow> members(@Param("group") long group);

    @Update("UPDATE conversation_members SET status=#{status} WHERE conversation_id=#{group} AND user_id=#{user}")
    int leave(@Param("group") long group, @Param("user") long user, @Param("status") String status);

    @Update("UPDATE conversations SET status='DISSOLVED' WHERE id=#{group}")
    int dissolve(@Param("group") long group);

    record GroupRow(long id, String groupName, long ownerId, String status, long lastSeq, String createPayloadHash) {}
    record MemberRow(long id, String username, String nickname, String role, long joinedSeq) {}
}
