package com.example.chat.auth;

import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

@Mapper
public interface UserMapper {
    // #{} 是参数绑定，账号被当作数据传给数据库，不拼接进 SQL。
    @Select("SELECT id, username, password_hash, nickname FROM users WHERE username = #{username}")
    UserAccount findByUsername(@Param("username") String username);

    @Insert("INSERT INTO users(username, password_hash, nickname) VALUES(#{username}, #{hash}, #{nickname})")
    void insert(@Param("username") String username, @Param("hash") String hash,
                @Param("nickname") String nickname);

    @Insert("INSERT INTO users(username,password_hash,nickname) VALUES(#{username},#{hash},#{nickname}) ON DUPLICATE KEY UPDATE username=username")
    void insertDemoIfMissing(@Param("username") String username, @Param("hash") String hash,
                @Param("nickname") String nickname);
}
