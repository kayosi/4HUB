-- Prompt 6D: indexes for query patterns that were measured on a seeded PostgreSQL 16 database (400k messages, 40k payments, 30k purchases).
-- Each one replaces a full-table scan or a full sort with an index range/ordered scan:
--   room_messages (created_at)           community analytics (active users, messages per day, top rooms): 35-100 ms -> 0.5-45 ms
--   payments (created_at, id)            admin transaction lists, newest first with LIMIT: 21 ms -> 0.2 ms
--   marketplace_purchases (created_at, id) admin purchase lists, newest first with LIMIT: 11 ms -> 0.2 ms
-- No index on room_messages.hidden_at: almost every value is NULL, so it would cost every chat insert for one rare admin count.
create index if not exists room_messages_created_idx on room_messages (created_at);
create index if not exists payments_created_idx on payments (created_at, id);
create index if not exists marketplace_purchases_created_idx on marketplace_purchases (created_at, id);
