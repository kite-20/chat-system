package com.example.chat.health;

import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.Map;
import org.springframework.stereotype.Component;

/** Bounded recent samples per process; never retains message IDs, bodies or credentials. */
@Component
public class PipelineTimings {
    public enum Stage {
        OUTBOX_CLAIM, MQ_PUBLISH, MQ_CONSUME, LOCAL_RECIPIENTS, LOCAL_ENQUEUE,
        RELAY_QUEUE, RELAY_DELIVER, OUTBOUND_BEFORE_QUEUE, OUTBOUND_DELIVER
    }
    private final Distribution[] distributions = Arrays.stream(Stage.values())
            .map(ignored -> new Distribution()).toArray(Distribution[]::new);

    public void record(Stage stage, long startedNanos) {
        distributions[stage.ordinal()].record(Math.max(0, System.nanoTime() - startedNanos));
    }

    public Map<String, Object> snapshot() {
        var result = new LinkedHashMap<String, Object>();
        for (var stage : Stage.values()) result.put(stage.name(), distributions[stage.ordinal()].snapshot());
        return result;
    }

    private static final class Distribution {
        private final long[] recent = new long[2048];
        private long count, max;
        synchronized void record(long nanos) {
            recent[(int)(count % recent.length)] = nanos;
            count++;
            max = Math.max(max, nanos);
        }
        synchronized Map<String, Object> snapshot() {
            int size = (int)Math.min(count, recent.length);
            long[] sorted = Arrays.copyOf(recent, size);
            Arrays.sort(sorted);
            return Map.of("count", count, "recentSamples", size, "recentCapacity", recent.length,
                    "p50RecentMs", percentile(sorted, .50), "p95RecentMs", percentile(sorted, .95),
                    "p99RecentMs", percentile(sorted, .99), "maxMs", max / 1_000_000.0);
        }
        private double percentile(long[] sorted, double p) {
            return sorted.length == 0 ? 0 : sorted[(int)Math.ceil(sorted.length * p) - 1] / 1_000_000.0;
        }
    }
}
