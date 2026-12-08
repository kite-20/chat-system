package com.example.chat.auth;

// 数据库对象只在后端内部使用；passwordHash 不进入 HTTP 响应。
public record UserAccount(Long id, String username, String passwordHash, String nickname) {}
