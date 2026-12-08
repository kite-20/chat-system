package com.example.chat.chat;

import java.util.concurrent.atomic.LongAdder;
import org.springframework.core.task.SyncTaskExecutor;

/** Netty already supplies one ordered, bounded inbox and virtual worker per connection. */
public final class ConnectionInboundExecutor extends SyncTaskExecutor {
    private final LongAdder active = new LongAdder(), completed = new LongAdder();

    @Override public void execute(Runnable task) {
        active.increment();
        try { super.execute(task); }
        finally { active.decrement(); completed.increment(); }
    }

    public long active() { return active.sum(); }
    public long completed() { return completed.sum(); }
}
