package com.example.chat.chat;

import com.example.chat.auth.AuthController;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/conversations/{id}/device-sync")
public class DeviceSyncController {
    private final DeviceSyncService sync;
    public DeviceSyncController(DeviceSyncService sync) { this.sync=sync; }
    private String token(HttpServletRequest request) {
        if(request.getCookies()!=null) for(var c:request.getCookies()) if(c.getName().equals(AuthController.COOKIE_NAME)) return c.getValue();
        return null;
    }
    @GetMapping public org.springframework.http.ResponseEntity<DeviceSyncService.Progress> state(HttpServletRequest r,@PathVariable long id,@RequestParam long membershipVersion) {
        var progress=sync.state(token(r),id,membershipVersion);
        return progress==null?org.springframework.http.ResponseEntity.noContent().build():org.springframework.http.ResponseEntity.ok(progress);
    }
    @PostMapping("/initialize") public DeviceSyncService.Delivery initialize(HttpServletRequest r,@PathVariable long id,@RequestBody DeviceSyncService.Init body) { return sync.initialize(token(r),id,body); }
    @GetMapping("/batch") public DeviceSyncService.Delivery batch(HttpServletRequest r,@PathVariable long id,@RequestParam long membershipVersion,@RequestParam String generation) { return sync.next(token(r),id,membershipVersion,generation); }
    @PostMapping("/ack") public DeviceSyncService.Progress ack(HttpServletRequest r,@PathVariable long id,@RequestBody DeviceSyncService.Ack body) { return sync.ack(token(r),id,body); }
}
