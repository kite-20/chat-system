package com.example.chat.auth;

import java.util.UUID;
import org.springframework.dao.DataAccessException;
import org.springframework.transaction.CannotCreateTransactionException;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import com.example.chat.chat.ChatException;

@RestControllerAdvice
public class ApiExceptionHandler {
    private static final org.slf4j.Logger LOG = org.slf4j.LoggerFactory.getLogger(ApiExceptionHandler.class);
    @ExceptionHandler(AuthException.class)
    ResponseEntity<ApiError> auth(AuthException exception) {
        return ResponseEntity.status(exception.status()).body(error(exception.code(), exception.getMessage()));
    }

    @ExceptionHandler(ChatException.class)
    ResponseEntity<ApiError> chat(ChatException exception) {
        return ResponseEntity.status(exception.status()).body(error(exception.code(), exception.getMessage()));
    }

    @ExceptionHandler({MethodArgumentNotValidException.class, HttpMessageNotReadableException.class})
    ResponseEntity<ApiError> invalidInput(Exception exception) {
        return ResponseEntity.badRequest().body(error("INVALID_INPUT", "请求内容无效，请检查必填字段、数据类型和长度"));
    }

    @ExceptionHandler({DataAccessException.class, CannotCreateTransactionException.class})
    ResponseEntity<ApiError> database(RuntimeException exception) {
        ApiError error = error("DATABASE_UNAVAILABLE", "数据库暂时不可用，请确认 MySQL 已启动后重试");
        Throwable cause = exception;
        while (cause.getCause() != null) cause = cause.getCause();
        LOG.warn("Database failure traceId={} type={} sqlState={}", error.traceId(), cause.getClass().getSimpleName(),
                cause instanceof java.sql.SQLException sql ? sql.getSQLState() : "n/a");
        return ResponseEntity.status(503).body(error);
    }

    private ApiError error(String code, String message) { return new ApiError(code, message, UUID.randomUUID().toString()); }
    public record ApiError(String code, String message, String traceId) {}
}
