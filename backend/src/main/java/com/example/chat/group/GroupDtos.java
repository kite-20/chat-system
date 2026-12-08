package com.example.chat.group;

import java.util.List;

public final class GroupDtos {
    private GroupDtos() {}
    public record Create(String name, List<String> memberIds, String clientRequestId) {}
    public record Invite(String userId) {}
    public record Member(String id, String username, String nickname, String role, String joinedSeq) {}
    public record Detail(String id, String name, String ownerId, List<Member> members) {}
}
