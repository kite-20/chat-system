package com.example.chat.auth;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import java.util.HexFormat;
import org.springframework.http.HttpStatus;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class AuthService {
    public static final Duration SESSION_TTL = Duration.ofHours(12);
    private final UserMapper users;
    private final SessionMapper sessions;
    private final PasswordEncoder passwords;
    private final DeviceMapper devices;
    private final org.springframework.context.ApplicationEventPublisher events;
    private final SecureRandom random = new SecureRandom();
    private final String dummyHash;
    private final java.util.concurrent.ConcurrentHashMap<String,Long> lastTouches=new java.util.concurrent.ConcurrentHashMap<>();

    public AuthService(UserMapper users, SessionMapper sessions, PasswordEncoder passwords,
            DeviceMapper devices, org.springframework.context.ApplicationEventPublisher events) {
        this.users = users;
        this.sessions = sessions;
        this.passwords = passwords;
        this.devices = devices;
        this.events = events;
        // 不存在的账号也走一次哈希校验，减小响应耗时差异。
        this.dummyHash = passwords.encode("unused-placeholder-password");
    }

    @Transactional(isolation=org.springframework.transaction.annotation.Isolation.READ_COMMITTED)
    public LoginResult login(String username, String rawPassword, String oldToken) {
        return login(username, rawPassword, oldToken, null, null);
    }

    @Transactional(isolation=org.springframework.transaction.annotation.Isolation.READ_COMMITTED)
    public LoginResult login(String username, String rawPassword, String oldToken, String clientDeviceKey, String deviceName) {
        if (rawPassword.getBytes(StandardCharsets.UTF_8).length > 72) {
            throw new AuthException(HttpStatus.BAD_REQUEST, "INVALID_INPUT", "密码不能超过 72 个 UTF-8 字节");
        }
        UserAccount account = users.findByUsername(username);
        boolean matches = passwords.matches(rawPassword, account == null ? dummyHash : account.passwordHash());
        if (account == null || !matches) {
            throw new AuthException(HttpStatus.UNAUTHORIZED, "INVALID_CREDENTIALS", "账号或密码错误");
        }
        byte[] bytes = new byte[32];
        random.nextBytes(bytes);
        String token = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
        String key = clientDeviceKey == null ? java.util.UUID.randomUUID().toString() : clientDeviceKey;
        devices.upsert(java.util.UUID.randomUUID().toString(), account.id(), key,
                deviceName == null || deviceName.isBlank() ? "浏览器设备" : deviceName.strip());
        String deviceId = devices.findId(account.id(), key);
        revokeSessions(deviceId);
        if (validToken(oldToken)) {
            String oldHash=hashToken(oldToken);
            sessions.delete(oldHash);
            events.publishEvent(new SessionsRevoked(java.util.List.of(oldHash)));
        }
        sessions.insert(hashToken(token), account.id(), Instant.now().plus(SESSION_TTL), deviceId);
        return new LoginResult(view(account,hashToken(token)), token);
    }

    public UserView currentUser(String token) {
        UserAccount account = validToken(token) ? sessions.findUser(hashToken(token)) : null;
        if (account == null) throw new AuthException(HttpStatus.UNAUTHORIZED, "NOT_LOGGED_IN", "请先登录，或重新登录后继续");
        String hash=hashToken(token);
        long now=System.currentTimeMillis();
        lastTouches.compute(hash,(key,last)-> {
            if(last==null || now-last>=60000) { devices.touch(hash); return now; }
            return last;
        });
        return view(account,hash);
    }

    private UserView view(UserAccount account,String hash) {
        return UserView.from(account,sessions.deviceId(hash),sessions.browserStateId(hash));
    }

    @Transactional(isolation=org.springframework.transaction.annotation.Isolation.READ_COMMITTED)
    public void logout(String token) {
        if (!validToken(token)) return;
        String hash=hashToken(token);
        var account=sessions.findUser(hash);
        if(account!=null) revokeDevice(token, sessions.deviceId(hash));
    }

    public java.util.List<DeviceView> listDevices(String token) {
        var user=currentUser(token);
        String current=sessions.deviceId(hashToken(token));
        return devices.list(Long.parseLong(user.id())).stream().map(d -> new DeviceView(
                d.id(),d.name(),d.id().equals(current),d.lastSeenAt(),d.state())).toList();
    }

    @Transactional(isolation=org.springframework.transaction.annotation.Isolation.READ_COMMITTED)
    public void revokeDevice(String token, String deviceId) {
        var user=currentUser(token);
        long userId=Long.parseLong(user.id());
        if(devices.lockOwned(deviceId,userId)==null)
            throw new AuthException(HttpStatus.NOT_FOUND,"DEVICE_NOT_FOUND","设备不存在或不属于你");
        devices.revoke(deviceId,userId);
        revokeSessions(deviceId);
    }

    private void revokeSessions(String deviceId) {
        var hashes=sessions.activeHashes(deviceId);
        sessions.revokeDevice(deviceId);
        events.publishEvent(new SessionsRevoked(hashes));
    }

    public record DeviceView(String id,String name,boolean current,Instant lastSeenAt,String state) {}

    @org.springframework.scheduling.annotation.Scheduled(fixedDelay = 60000)
    public void cleanExpiredSessions() {
        sessions.deleteExpired();
        long cutoff=System.currentTimeMillis()-60000;
        lastTouches.entrySet().removeIf(e->e.getValue()<cutoff);
    }

    private boolean validToken(String token) { return token != null && token.matches("[A-Za-z0-9_-]{43}"); }

    public static String hashToken(String token) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(token.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException exception) { throw new IllegalStateException(exception); }
    }

    public record LoginResult(UserView user, String token) {}
}
