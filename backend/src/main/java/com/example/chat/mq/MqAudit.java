package com.example.chat.mq;

import java.sql.Statement;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.support.GeneratedKeyHolder;
import org.springframework.stereotype.Service;

/** 每次尝试独立留痕，不用“曾看见事件”跳过后续重投。 */
@Service
public class MqAudit {
    private final JdbcTemplate jdbc;
    public MqAudit(JdbcTemplate jdbc) { this.jdbc=jdbc; }
    private long insert(String sql,Object... args) {
        var key=new GeneratedKeyHolder();
        jdbc.update(c->{var s=c.prepareStatement(sql,Statement.RETURN_GENERATED_KEYS);
            for(int i=0;i<args.length;i++)s.setObject(i+1,args[i]);return s;},key);
        return key.getKey().longValue();
    }
    public long publication(long event,String token) {
        return insert("INSERT INTO mq_publication_attempts(event_id,lease_token) VALUES(?,?)",event,token);
    }
    public void publicationResult(long id,String status,String mqId,String error) {
        jdbc.update("UPDATE mq_publication_attempts SET status=?,mq_message_id=?,error_code=?,finished_at=CURRENT_TIMESTAMP(6) WHERE id=?",status,mqId,error,id);
    }
    public long consumption(long event,String mqId,String group,int reconsume) {
        return insert("INSERT INTO mq_consumption_attempts(event_id,mq_message_id,consumer_group,reconsume_times) VALUES(?,?,?,?)",event,mqId,group,reconsume);
    }
    public void consumptionResult(long id,String status,Integer users,String error) {
        jdbc.update("UPDATE mq_consumption_attempts SET status=?,dispatched_users=?,error_code=?,finished_at=CURRENT_TIMESTAMP(6) WHERE id=?",status,users,error,id);
    }
}
