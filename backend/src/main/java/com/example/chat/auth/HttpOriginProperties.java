package com.example.chat.auth;

import java.net.URI;
import java.util.List;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

@ConfigurationProperties("app.http")
public record HttpOriginProperties(
        @DefaultValue({"http://127.0.0.1:5173", "http://127.0.0.1:8080",
                "http://localhost:5173", "http://localhost:8080", "http://127.0.0.1:4173"})
        List<String> allowedOrigins) {
    public HttpOriginProperties {
        if (allowedOrigins == null || allowedOrigins.isEmpty())
            throw new IllegalArgumentException("At least one exact HTTP origin is required");
        for (String value : allowedOrigins) {
            URI origin = URI.create(value);
            if (!("http".equals(origin.getScheme()) || "https".equals(origin.getScheme())) || origin.getHost() == null
                    || origin.getUserInfo() != null || !origin.getPath().isEmpty()
                    || origin.getQuery() != null || origin.getFragment() != null)
                throw new IllegalArgumentException("HTTP origins must be exact scheme/host/port values");
        }
        allowedOrigins = List.copyOf(allowedOrigins);
    }
}
