package com.example.chat.transport;

import io.netty.channel.*;
import io.netty.handler.codec.http.websocketx.WebSocketFrame;
import io.netty.util.ReferenceCountUtil;
import java.io.IOException;

/** Runs before frame encoding, including protocol-generated Pong and Close replies. */
final class WebSocketWriteGuard extends ChannelOutboundHandlerAdapter {
    private final int maxBytes;
    private int bytes;
    private int frames;

    WebSocketWriteGuard(int maxBytes) { this.maxBytes = maxBytes; }

    @Override
    public void write(ChannelHandlerContext context, Object message, ChannelPromise promise) {
        if (!(message instanceof WebSocketFrame frame)) {
            context.write(message, promise);
            return;
        }
        int size = frame.content().readableBytes() + 14;
        if (frames >= 256 || size > maxBytes - bytes || !context.channel().isWritable()) {
            org.slf4j.LoggerFactory.getLogger(WebSocketWriteGuard.class).warn(
                    "CHAT_WRITE_LIMIT channel={} frames={} bytes={} incomingBytes={} writable={}",
                    context.channel().id().asShortText(), frames, bytes, size, context.channel().isWritable());
            ReferenceCountUtil.release(message);
            promise.tryFailure(new IOException("WebSocket pending writes exceeded limit"));
            context.close();
            return;
        }
        frames++;
        bytes += size;
        ChannelPromise tracked = promise.unvoid();
        tracked.addListener(future -> {
            frames--;
            bytes -= size;
        });
        context.write(message, tracked);
    }
}
