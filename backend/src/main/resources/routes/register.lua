-- KEYS: unique connection key, this process index. ARGV: immutable public JSON, TTL.
local value = redis.call('GET', KEYS[1])
if value and value ~= ARGV[1] then return 0 end
local clock = redis.call('TIME')
local now = clock[1] * 1000 + math.floor(clock[2] / 1000)
redis.call('SET', KEYS[1], ARGV[1], 'PX', ARGV[2])
redis.call('ZADD', KEYS[2], now + ARGV[2], KEYS[1])
redis.call('PEXPIRE', KEYS[2], ARGV[2] * 2)
return 1
