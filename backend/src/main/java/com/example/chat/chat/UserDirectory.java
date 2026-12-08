package com.example.chat.chat;

import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

@Mapper
public interface UserDirectory {
    @Select("SELECT id FROM users WHERE username=#{username}")
    Long idForUsername(@Param("username") String username);

    @Select("SELECT username FROM users WHERE id=#{id}")
    String usernameForId(@Param("id") long id);
}
