-- Preserve the original template migrations; repair money and sequences here.
ALTER TABLE transactions ALTER COLUMN amount TYPE NUMERIC(20,2)
  USING round(amount::numeric, 2);
ALTER TABLE accounts ADD COLUMN name TEXT;
UPDATE accounts SET name = currency || ' account #' || id;
ALTER TABLE accounts ALTER COLUMN name SET NOT NULL;
CREATE UNIQUE INDEX users_name_key ON users(name);
ALTER TABLE transactions ADD COLUMN idempotency_key TEXT;
ALTER TABLE transactions ADD COLUMN request_hash CHAR(64);
CREATE UNIQUE INDEX transactions_idempotency_key_key ON transactions(idempotency_key);
CREATE INDEX transactions_account_from_created_at_idx ON transactions(account_from, created_at);
CREATE INDEX transactions_account_to_created_at_idx ON transactions(account_to, created_at);
CREATE INDEX transactions_parent_id_idx ON transactions(parent_id);
ALTER TABLE transactions ADD CONSTRAINT positive_amount CHECK (amount > 0 AND amount <> 'NaN'::numeric);
ALTER TABLE transactions ADD CONSTRAINT transaction_endpoints CHECK (
  (account_from IS NOT NULL OR account_to IS NOT NULL)
  AND (account_from IS NULL OR account_to IS NULL OR account_from <> account_to)
);
ALTER TABLE transactions ADD CONSTRAINT idempotency_pair CHECK (
  (idempotency_key IS NULL AND request_hash IS NULL)
  OR (idempotency_key IS NOT NULL AND request_hash IS NOT NULL AND request_hash ~ '^[0-9a-f]{64}$')
);
ALTER TABLE accounts ADD CONSTRAINT currency_code CHECK (currency ~ '^[A-Z]{3}$');
SELECT setval(pg_get_serial_sequence('users','id'), (SELECT max(id) FROM users));
SELECT setval(pg_get_serial_sequence('accounts','id'), (SELECT max(id) FROM accounts));
SELECT setval(pg_get_serial_sequence('transactions','id'), (SELECT max(id) FROM transactions));
