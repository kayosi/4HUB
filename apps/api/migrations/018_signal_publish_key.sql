-- Makes publishing safe to retry: the form sends one key per signal, so a double click or a retry after a lost reply returns the
-- signal already created. Existing rows keep NULL; nothing else changes.
alter table signals add column publish_key uuid;
create unique index signals_publish_key_idx on signals (publish_key);
