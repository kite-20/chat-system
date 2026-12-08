package com.example.chat.friend;

import java.time.Instant;
import java.util.List;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

@Mapper
public interface FriendMapper {
    @Select("SELECT id, username, nickname FROM users WHERE id=#{id} FOR UPDATE")
    PersonRow lockUser(@Param("id") long id);

    @Select("SELECT id, username, nickname FROM users WHERE id=#{id}")
    PersonRow person(@Param("id") long id);

    @Select("SELECT id, username, nickname FROM users WHERE id <> #{me} AND username LIKE CONCAT(#{prefix}, '%') ESCAPE '!' ORDER BY username LIMIT 20")
    List<PersonRow> search(@Param("me") long me, @Param("prefix") String prefix);

    @Select("SELECT u.id, u.username, u.nickname FROM friendships f JOIN users u ON u.id=f.friend_id WHERE f.user_id=#{me} ORDER BY u.username")
    List<PersonRow> friends(@Param("me") long me);

    @Select("SELECT COUNT(*) > 0 FROM friendships WHERE user_id=#{me} AND friend_id=#{other}")
    boolean isFriend(@Param("me") long me, @Param("other") long other);

    @Insert("INSERT INTO friendships(user_id,friend_id) VALUES(#{me},#{other}) ON DUPLICATE KEY UPDATE friend_id=friend_id")
    int insertFriendship(@Param("me") long me, @Param("other") long other);

    @Select("SELECT id,from_user_id,to_user_id,client_request_id,status,created_at,decided_at FROM friend_requests WHERE from_user_id=#{me} AND client_request_id=#{clientId} FOR UPDATE")
    RequestRow byClientId(@Param("me") long me, @Param("clientId") String clientId);

    @Select("SELECT id,from_user_id,to_user_id,client_request_id,status,created_at,decided_at FROM friend_requests WHERE pending_pair_key=#{pairKey} FOR UPDATE")
    RequestRow pending(@Param("pairKey") String pairKey);

    @Select("SELECT id,from_user_id,to_user_id,client_request_id,status,created_at,decided_at FROM friend_requests WHERE pending_pair_key=#{pairKey}")
    RequestRow pendingForDisplay(@Param("pairKey") String pairKey);

    @Insert("INSERT INTO friend_requests(from_user_id,to_user_id,client_request_id) VALUES(#{me},#{other},#{clientId})")
    int insertRequest(@Param("me") long me, @Param("other") long other, @Param("clientId") String clientId);

    @Select("SELECT LAST_INSERT_ID()")
    long lastId();

    @Select("SELECT id,from_user_id,to_user_id,client_request_id,status,created_at,decided_at FROM friend_requests WHERE id=#{id}")
    RequestRow request(@Param("id") long id);

    @Select("SELECT id,from_user_id,to_user_id,client_request_id,status,created_at,decided_at FROM friend_requests WHERE id=#{id} FOR UPDATE")
    RequestRow lockRequest(@Param("id") long id);

    @Select("SELECT id,from_user_id,to_user_id,client_request_id,status,created_at,decided_at FROM friend_requests WHERE from_user_id=#{me} OR to_user_id=#{me} ORDER BY id DESC LIMIT 100")
    List<RequestRow> requests(@Param("me") long me);

    @Update("UPDATE friend_requests SET status=#{status},decided_at=CURRENT_TIMESTAMP(6) WHERE id=#{id} AND status='PENDING'")
    int decide(@Param("id") long id, @Param("status") String status);

    record PersonRow(long id, String username, String nickname) {}
    record RequestRow(long id, long fromUserId, long toUserId, String clientRequestId,
            String status, Instant createdAt, Instant decidedAt) {}
}
