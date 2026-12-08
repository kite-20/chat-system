package com.example.chat.auth;

import java.util.List;

/** 仅进程内通知；数据库撤销状态才是权限依据。 */
public record SessionsRevoked(List<String> hashes) {}
