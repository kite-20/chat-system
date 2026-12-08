package com.example.chat.auth;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

@Component
@org.springframework.boot.context.properties.EnableConfigurationProperties(HttpOriginProperties.class)
public class AuthRequestFilter extends OncePerRequestFilter {
    private final SessionMapper sessions;
    private final HttpOriginProperties origins;
    public AuthRequestFilter(SessionMapper sessions, HttpOriginProperties origins) {
        this.sessions=sessions;
        this.origins=origins;
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        if (request.getRequestURI().startsWith("/api/")) {
            response.setHeader("Cache-Control", "no-store");
            String pageLogin=request.getHeader("X-Chat-Login");
            if(pageLogin!=null && !request.getRequestURI().equals("/api/auth/login")) {
                String token=null;
                if(request.getCookies()!=null) for(var cookie:request.getCookies())
                    if(AuthController.COOKIE_NAME.equals(cookie.getName())) token=cookie.getValue();
                String hash=token==null?"":AuthService.hashToken(token);
                if(sessions.findUser(hash)==null || !pageLogin.equals(sessions.browserStateId(hash))) {
                    response.setStatus(401); response.setContentType("application/json;charset=UTF-8");
                    response.getWriter().write("{\"code\":\"SESSION_CHANGED\",\"message\":\"本设备登录已失效或身份已变化，请重新登录\"}");
                    return;
                }
            }
            if ("POST".equals(request.getMethod())) {
                String origin = request.getHeader("Origin");
                // 自定义请求头不能由跨站表单提交；不提供 CORS 放行。
                if (!"fetch".equals(request.getHeader("X-Requested-With")) ||
                    (origin != null && !origins.allowedOrigins().contains(origin))) {
                    response.setStatus(403);
                    response.setContentType("application/json;charset=UTF-8");
                    response.getWriter().write("{\"code\":\"FORBIDDEN_ORIGIN\",\"message\":\"请求来源不被允许，请从本项目页面操作\"}");
                    return;
                }
            }
        }
        chain.doFilter(request, response);
    }
}
