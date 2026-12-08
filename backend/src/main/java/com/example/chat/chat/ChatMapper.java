package com.example.chat.chat;

import java.time.Instant;
import java.util.List;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

@Mapper
public interface ChatMapper {
    @Select("""
        SELECT c.id, c.last_seq, COALESCE(other.id,0) AS partner_id,
               COALESCE(other.username,'') AS partner_username,
               COALESCE(other.nickname,c.group_name) AS partner_nickname,
               c.type, COALESCE(c.group_name,other.nickname) AS title, c.owner_id,
               me.membership_version, me.joined_seq
        FROM conversations c
        JOIN conversation_members me ON me.conversation_id = c.id AND me.user_id = #{userId}
        LEFT JOIN conversation_members them ON c.type='DIRECT' AND them.conversation_id = c.id AND them.user_id <> #{userId}
        LEFT JOIN users other ON other.id = them.user_id
        WHERE c.status='ACTIVE' AND me.status='ACTIVE'
        ORDER BY c.id
        """)
    List<ConversationRow> findConversations(@Param("userId") long userId);

    @Select("SELECT COUNT(*) > 0 FROM conversation_members m JOIN conversations c ON c.id=m.conversation_id WHERE c.id=#{conversationId} AND m.user_id=#{userId} AND c.status='ACTIVE' AND m.status='ACTIVE'")
    boolean isMember(@Param("conversationId") long conversationId, @Param("userId") long userId);

    @Select("SELECT membership_version,joined_seq FROM conversation_members WHERE conversation_id=#{conversationId} AND user_id=#{userId} AND status='ACTIVE'")
    MembershipRow membership(@Param("conversationId") long conversationId, @Param("userId") long userId);

    @Select("""
        SELECT m.id, m.conversation_id, m.seq, m.sender_id, u.username AS sender_username,
               u.nickname AS sender_nickname, m.client_message_id, m.payload_hash, m.content, m.created_at
        FROM messages m JOIN users u ON u.id=m.sender_id
        JOIN conversation_members cm ON cm.conversation_id=m.conversation_id AND cm.user_id=#{userId}
        JOIN conversations c ON c.id=m.conversation_id
        WHERE m.conversation_id=#{conversationId} AND m.seq > #{afterSeq} AND m.seq <= #{throughSeq}
          AND c.status='ACTIVE' AND cm.status='ACTIVE' AND m.seq >= cm.joined_seq
        ORDER BY m.seq ASC LIMIT #{limit}
        """)
    List<MessageRow> findAfter(@Param("conversationId") long conversationId, @Param("userId") long userId,
            @Param("afterSeq") long afterSeq, @Param("throughSeq") long throughSeq, @Param("limit") int limit);

    @Select("SELECT user_id FROM conversation_members WHERE conversation_id=#{conversationId} AND status='ACTIVE' ORDER BY user_id")
    List<Long> findMemberIds(@Param("conversationId") long conversationId);

    @Select("""
        SELECT m.id, m.conversation_id, m.seq, m.sender_id, u.username AS sender_username,
               u.nickname AS sender_nickname, m.client_message_id, m.payload_hash, m.content, m.created_at
        FROM messages m JOIN users u ON u.id=m.sender_id
        JOIN conversation_members cm ON cm.conversation_id=m.conversation_id AND cm.user_id=#{userId}
        JOIN conversations c ON c.id=m.conversation_id
        WHERE m.conversation_id=#{conversationId} AND m.seq < #{beforeSeq}
          AND c.status='ACTIVE' AND cm.status='ACTIVE' AND m.seq >= cm.joined_seq
        ORDER BY m.seq DESC LIMIT #{limit}
        """)
    List<MessageRow> findMessages(@Param("conversationId") long conversationId,
            @Param("beforeSeq") long beforeSeq, @Param("limit") int limit, @Param("userId") long userId);

    @Select("SELECT COUNT(*) > 0 FROM conversations c JOIN conversation_members m ON m.conversation_id=c.id WHERE c.id=#{conversationId} AND c.status='ACTIVE' AND m.user_id=#{userId} AND m.status='ACTIVE' AND #{seq} >= m.joined_seq")
    boolean canRead(@Param("userId") long userId, @Param("conversationId") long conversationId, @Param("seq") long seq);

    @Select("SELECT COUNT(*) > 0 FROM messages msg JOIN conversations c ON c.id=msg.conversation_id JOIN conversation_members m ON m.conversation_id=c.id WHERE msg.id=#{messageId} AND m.user_id=#{userId} AND c.status='ACTIVE' AND m.status='ACTIVE' AND msg.seq>=m.joined_seq")
    boolean canReadMessage(@Param("userId") long userId, @Param("messageId") long messageId);

    @Select("""
        SELECT m.id, m.conversation_id, m.seq, m.sender_id, u.username AS sender_username,
               u.nickname AS sender_nickname, m.client_message_id, m.payload_hash, m.content, m.created_at
        FROM messages m JOIN users u ON u.id=m.sender_id
        WHERE m.sender_id=#{senderId} AND m.client_message_id=#{clientMessageId}
        """)
    MessageRow findByClientId(@Param("senderId") long senderId, @Param("clientMessageId") String clientMessageId);

    @Select("SELECT last_seq FROM conversations WHERE id=#{conversationId} FOR UPDATE")
    Long lockLastSeq(@Param("conversationId") long conversationId);

    @Select("SELECT last_seq FROM conversations WHERE id=#{conversationId}")
    Long lastSeq(@Param("conversationId") long conversationId);

    @Update("UPDATE conversations SET last_seq=#{seq} WHERE id=#{conversationId}")
    int updateLastSeq(@Param("conversationId") long conversationId, @Param("seq") long seq);

    @Insert("""
        INSERT INTO messages(conversation_id, seq, sender_id, client_message_id, payload_hash, content)
        VALUES(#{conversationId}, #{seq}, #{senderId}, #{clientMessageId}, #{payloadHash}, #{content})
        """)
    int insertMessage(@Param("conversationId") long conversationId, @Param("seq") long seq,
            @Param("senderId") long senderId, @Param("clientMessageId") String clientMessageId,
            @Param("payloadHash") String payloadHash, @Param("content") String content);

    @Select("SELECT LAST_INSERT_ID()")
    long lastInsertedId();

    @Select("""
        SELECT m.id, m.conversation_id, m.seq, m.sender_id, u.username AS sender_username,
               u.nickname AS sender_nickname, m.client_message_id, m.payload_hash, m.content, m.created_at
        FROM messages m JOIN users u ON u.id=m.sender_id WHERE m.id=#{id}
        """)
    MessageRow findMessage(@Param("id") long id);

    @Select("SELECT id FROM conversations WHERE direct_pair_key=#{pairKey}")
    Long findDirectId(@Param("pairKey") String pairKey);

    @Insert("INSERT INTO conversations(type, direct_pair_key) VALUES('DIRECT', #{pairKey})")
    int insertDirect(@Param("pairKey") String pairKey);

    @Insert("INSERT IGNORE INTO conversation_members(conversation_id, user_id) VALUES(#{conversationId}, #{userId})")
    int insertMember(@Param("conversationId") long conversationId, @Param("userId") long userId);

    @Select("SELECT LAST_INSERT_ID()")
    long lastInsertedConversationId();

    @Select("SELECT id FROM users WHERE username=#{username}")
    Long findUserId(@Param("username") String username);

    record ConversationRow(long id, long lastSeq, long partnerId, String partnerUsername, String partnerNickname,
            String type, String title, Long ownerId, long membershipVersion, long joinedSeq) {}
    record MessageRow(long id, long conversationId, long seq, long senderId, String senderUsername,
            String senderNickname, String clientMessageId, String payloadHash, String content, Instant createdAt) {}
    record MembershipRow(long membershipVersion, long joinedSeq) {}
}
