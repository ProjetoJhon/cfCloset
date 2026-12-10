-- ============================================================================
-- Etapa 6 - Auditoria financeira
-- Identidade exigida:
--   SUM(creditos) - SUM(debitos) = SUM(saldos atuais)
-- Divergencia deve ser exatamente 0 (em centavos).
-- ============================================================================
SET search_path TO qa_wallet, public;

CREATE OR REPLACE VIEW qa_wallet.v_audit_financial AS
WITH ledger AS (
  SELECT
    account_id,
    SUM(CASE WHEN entry_type = 'CREDIT' THEN amount ELSE 0 END) AS credits,
    SUM(CASE WHEN entry_type = 'DEBIT'  THEN amount ELSE 0 END) AS debits
  FROM qa_wallet.ledger_entries
  GROUP BY account_id
),
per_account AS (
  SELECT
    a.id,
    a.balance,
    COALESCE(l.credits, 0) AS credits,
    COALESCE(l.debits, 0)  AS debits,
    a.balance - (COALESCE(l.credits, 0) - COALESCE(l.debits, 0)) AS divergence
  FROM qa_wallet.accounts a
  LEFT JOIN ledger l ON l.account_id = a.id
)
SELECT
  (SELECT COALESCE(SUM(amount), 0) FROM qa_wallet.ledger_entries WHERE entry_type = 'CREDIT') AS total_credits,
  (SELECT COALESCE(SUM(amount), 0) FROM qa_wallet.ledger_entries WHERE entry_type = 'DEBIT')  AS total_debits,
  (SELECT COALESCE(SUM(balance), 0) FROM qa_wallet.accounts)                                  AS total_balances,
  (SELECT COALESCE(SUM(amount), 0) FROM qa_wallet.ledger_entries WHERE entry_type = 'CREDIT')
    - (SELECT COALESCE(SUM(amount), 0) FROM qa_wallet.ledger_entries WHERE entry_type = 'DEBIT')
    - (SELECT COALESCE(SUM(balance), 0) FROM qa_wallet.accounts)                               AS divergence,
  (SELECT COUNT(*) FROM per_account WHERE divergence <> 0)                                    AS divergent_accounts;

COMMENT ON VIEW qa_wallet.v_audit_financial IS
  'Auditoria: SUM(creditos) - SUM(debitos) = SUM(saldos). divergence deve ser 0.';
