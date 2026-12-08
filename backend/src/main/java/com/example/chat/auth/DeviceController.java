package com.example.chat.auth;

import java.util.List;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/devices")
public class DeviceController {
    private final AuthService auth;
    public DeviceController(AuthService auth) { this.auth=auth; }

    @GetMapping
    public List<AuthService.DeviceView> list(@CookieValue(name=AuthController.COOKIE_NAME,required=false) String token) {
        return auth.listDevices(token);
    }

    @PostMapping("/{id}/revoke")
    public ResponseEntity<Void> revoke(@CookieValue(name=AuthController.COOKIE_NAME,required=false) String token,
            @PathVariable String id) {
        auth.revokeDevice(token,id);
        return ResponseEntity.noContent().build();
    }
}
