-- Read only: expired/missing values are filtered; local supplementation prevents false negatives.
local clock = redis.call('TIME')
local now = clock[1] * 1000 + math.floor(clock[2] / 1000)
local keys = redis.call('ZRANGEBYSCORE', KEYS[1], now, '+inf', 'LIMIT', 0, 1000)
local result = {}
for _, key in ipairs(keys) do
  if redis.call('EXISTS', key) == 1 then table.insert(result, key) end
end
return result
