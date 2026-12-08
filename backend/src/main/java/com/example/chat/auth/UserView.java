package com.example.chat.auth;

public record UserView(String id, String username, String nickname, String deviceId, String loginId) {
    public static UserView from(UserAccount account, String deviceId, String loginId) {
        return new UserView(account.id().toString(), account.username(), account.nickname(),deviceId,loginId);
    }
}
