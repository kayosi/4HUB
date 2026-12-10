-- Admin dashboard (Prompt 6A): the audit viewer filters by time, actor and action. Plain indexes only (pg-mem compatible).
create index audit_created_idx on audit_log(created_at);
create index audit_actor_idx on audit_log(actor_id, created_at);
create index audit_action_idx on audit_log(action, created_at);
