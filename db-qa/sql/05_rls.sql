-- ============================================================================
-- Etapa 3 - Row-Level Security (multi-tenant)
-- O tenant e definido por sessao: set_config('app.user_id', '<uuid>', true).
-- O papel qa_app_role NAO e owner das tabelas, entao a RLS vale para ele.
-- O owner (usado por setup/auditoria) continua com bypass, por design.
-- ============================================================================
SET search_path TO qa_wallet, public;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'qa_app_role') THEN
    CREATE ROLE qa_app_role NOLOGIN;
  END IF;
END;
$$;

-- O usuario que roda a suite precisa poder assumir o papel: SET LOCAL ROLE.
DO $$
BEGIN
  EXECUTE format('GRANT qa_app_role TO %I', current_user);
END;
$$;

GRANT USAGE ON SCHEMA qa_wallet TO qa_app_role;
GRANT SELECT, INSERT, UPDATE ON qa_wallet.accounts       TO qa_app_role;
GRANT SELECT, INSERT, UPDATE ON qa_wallet.transactions   TO qa_app_role;
GRANT SELECT, INSERT         ON qa_wallet.ledger_entries TO qa_app_role;
GRANT EXECUTE ON FUNCTION qa_wallet.fn_post_entry(uuid, uuid, text, bigint, timestamptz, jsonb) TO qa_app_role;
GRANT EXECUTE ON FUNCTION qa_wallet.fn_transfer(text, uuid, uuid, bigint, jsonb)               TO qa_app_role;
GRANT EXECUTE ON FUNCTION qa_wallet.fn_reverse_transfer(uuid, text)                            TO qa_app_role;

-- Tenant atual (NULL quando app.user_id nao foi definido => nenhuma linha).
CREATE OR REPLACE FUNCTION qa_wallet.current_app_user()
RETURNS uuid
LANGUAGE sql
STABLE
AS $$
  SELECT NULLIF(current_setting('app.user_id', true), '')::uuid;
$$;

GRANT EXECUTE ON FUNCTION qa_wallet.current_app_user() TO qa_app_role;

-- ---------------------------------------------------------------------------
-- accounts: ler, inserir e atualizar apenas contas do proprio tenant.
-- ---------------------------------------------------------------------------
ALTER TABLE qa_wallet.accounts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS accounts_owner_select ON qa_wallet.accounts;
CREATE POLICY accounts_owner_select ON qa_wallet.accounts
  FOR SELECT TO qa_app_role
  USING (user_id = qa_wallet.current_app_user());

DROP POLICY IF EXISTS accounts_owner_insert ON qa_wallet.accounts;
CREATE POLICY accounts_owner_insert ON qa_wallet.accounts
  FOR INSERT TO qa_app_role
  WITH CHECK (user_id = qa_wallet.current_app_user());

DROP POLICY IF EXISTS accounts_owner_update ON qa_wallet.accounts;
CREATE POLICY accounts_owner_update ON qa_wallet.accounts
  FOR UPDATE TO qa_app_role
  USING (user_id = qa_wallet.current_app_user())
  WITH CHECK (user_id = qa_wallet.current_app_user());

-- ---------------------------------------------------------------------------
-- transactions: visiveis se o tenant participa de qualquer ponta.
-- ---------------------------------------------------------------------------
ALTER TABLE qa_wallet.transactions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS transactions_owner_select ON qa_wallet.transactions;
CREATE POLICY transactions_owner_select ON qa_wallet.transactions
  FOR SELECT TO qa_app_role
  USING (
    EXISTS (
      SELECT 1 FROM qa_wallet.accounts a
      WHERE a.id = source_account_id AND a.user_id = qa_wallet.current_app_user()
    )
    OR EXISTS (
      SELECT 1 FROM qa_wallet.accounts a
      WHERE a.id = destination_account_id AND a.user_id = qa_wallet.current_app_user()
    )
  );

DROP POLICY IF EXISTS transactions_owner_insert ON qa_wallet.transactions;
CREATE POLICY transactions_owner_insert ON qa_wallet.transactions
  FOR INSERT TO qa_app_role
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM qa_wallet.accounts a
      WHERE a.id = source_account_id AND a.user_id = qa_wallet.current_app_user()
    )
  );

DROP POLICY IF EXISTS transactions_owner_update ON qa_wallet.transactions;
CREATE POLICY transactions_owner_update ON qa_wallet.transactions
  FOR UPDATE TO qa_app_role
  USING (
    EXISTS (
      SELECT 1 FROM qa_wallet.accounts a
      WHERE a.id = source_account_id AND a.user_id = qa_wallet.current_app_user()
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM qa_wallet.accounts a
      WHERE a.id = source_account_id AND a.user_id = qa_wallet.current_app_user()
    )
  );

-- ---------------------------------------------------------------------------
-- ledger_entries: o tenant le e lanca apenas nas proprias contas.
-- Sem policy de UPDATE/DELETE: a imutabilidade vale tambem sob RLS.
-- ---------------------------------------------------------------------------
ALTER TABLE qa_wallet.ledger_entries ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ledger_owner_select ON qa_wallet.ledger_entries;
CREATE POLICY ledger_owner_select ON qa_wallet.ledger_entries
  FOR SELECT TO qa_app_role
  USING (
    EXISTS (
      SELECT 1 FROM qa_wallet.accounts a
      WHERE a.id = account_id AND a.user_id = qa_wallet.current_app_user()
    )
  );

DROP POLICY IF EXISTS ledger_owner_insert ON qa_wallet.ledger_entries;
CREATE POLICY ledger_owner_insert ON qa_wallet.ledger_entries
  FOR INSERT TO qa_app_role
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM qa_wallet.accounts a
      WHERE a.id = account_id AND a.user_id = qa_wallet.current_app_user()
    )
  );
