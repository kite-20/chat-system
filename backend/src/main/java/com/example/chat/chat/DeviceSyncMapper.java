package com.example.chat.chat;

import org.apache.ibatis.annotations.*;

@Mapper
public interface DeviceSyncMapper {
    @Select("SELECT * FROM device_sync_generations WHERE user_id=#{user} AND device_id=#{device} AND login_id=#{login} AND conversation_id=#{conversation} AND membership_version=#{version} AND active=TRUE")
    Generation active(@Param("user") long user,@Param("device") String device,@Param("login") String login,@Param("conversation") long conversation,@Param("version") long version);
    @Select("SELECT * FROM device_sync_generations WHERE generation=#{id}")
    Generation generation(String id);
    @Update("UPDATE device_sync_generations SET active=FALSE,updated_at=CURRENT_TIMESTAMP(6) WHERE generation=#{id}")
    void retire(String id);
    @Insert("INSERT INTO device_sync_generations(generation,user_id,device_id,login_id,conversation_id,membership_version,baseline_seq,ack_seq) VALUES(#{generation},#{userId},#{deviceId},#{loginId},#{conversationId},#{membershipVersion},#{baselineSeq},#{ackSeq})")
    void insert(Generation row);
    @Update("UPDATE device_sync_generations SET ack_seq=GREATEST(ack_seq,#{seq}),updated_at=CURRENT_TIMESTAMP(6) WHERE generation=#{id}")
    void advance(@Param("id") String id,@Param("seq") long seq);
    @Insert("INSERT IGNORE INTO device_sync_batches(id,generation,from_seq,to_seq) VALUES(#{id},#{generation},#{from},#{to})")
    void batch(@Param("id") String id,@Param("generation") String generation,@Param("from") long from,@Param("to") long to);
    @Select("SELECT * FROM device_sync_batches WHERE generation=#{generation} AND from_seq=#{from} AND to_seq=#{to}")
    Batch range(@Param("generation") String generation,@Param("from") long from,@Param("to") long to);
    @Select("SELECT * FROM device_sync_batches WHERE id=#{id}")
    Batch batchById(String id);
    @Select("SELECT * FROM device_sync_batches WHERE generation=#{generation} AND from_seq=#{from} ORDER BY to_seq LIMIT 1")
    Batch initial(@Param("generation") String generation,@Param("from") long from);
    record Generation(String generation,long userId,String deviceId,String loginId,long conversationId,long membershipVersion,long baselineSeq,long ackSeq,boolean active) {}
    record Batch(String id,String generation,long fromSeq,long toSeq) {}
}
