-- ============================================================================
-- Etapa 1 - Modelagem e integridade estrutural
-- Schema isolado: nada aqui toca as tabelas da aplicacao (public/drizzle).
-- Alvo: PostgreSQL 18+ (Neon), que possui uuidv7() nativo.
-- Em versoes anteriores, troque uuidv7() por gen_random_uuid().
-- ============================================================================
CREATE SCHEMA IF NOT EXISTS qa_wallet;
SET search_path TO qa_wallet, public;

-- ---------------------------------------------------------------------------
-- users: identidade + KYC + metadados de antifraude em JSONB
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS qa_wallet.users (
  id          uuid PRIMARY KEY DEFAULT uuidv7(),
  email       text NOT NULL,
  status_kyc  text NOT NULL DEFAULT 'pending'
              CONSTRAINT users_kyc_valid CHECK (status_kyc IN ('pending', 'approved', 'rejected')),
  metadata    jsonb NOT NULL DEFAULT '{}'::jsonb,
  referred_by uuid,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT users_email_lowercase CHECK (email = lower(email))
);

ALTER TABLE qa_wallet.users
  ADD CONSTRAINT users_referred_by_fk
  FOREIGN KEY (referred_by) REFERENCES qa_wallet.users(id) ON DELETE SET NULL;

CREATE UNIQUE INDEX IF NOT EXISTS users_email_unique ON qa_wallet.users (email);
-- Indice GIN com jsonb_path_ops: suporta o operador @> usado nas consultas
-- de antifraude (metadata @> '{"risk":"high"}').
CREATE INDEX IF NOT EXISTS users_metadata_gin
  ON qa_wallet.users USING gin (metadata jsonb_path_ops);

-- ---------------------------------------------------------------------------
-- accounts: saldo em centavos (bigint, sem float), saldo bloqueado,
-- limite de credito e controle de concorrencia otimista (version).
-- O CHECK permite saldo negativo APENAS ate o limite de credito.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS qa_wallet.accounts (
  id              uuid PRIMARY KEY DEFAULT uuidv7(),
  user_id         uuid NOT NULL REFERENCES qa_wallet.users(id) ON DELETE RESTRICT,
  currency        char(3) NOT NULL DEFAULT 'BRL'
                  CONSTRAINT accounts_currency_format CHECK (currency ~ '^[A-Z]{3}$'),
  balance         bigint NOT NULL DEFAULT 0,
  blocked_balance bigint NOT NULL DEFAULT 0,
  credit_limit    bigint NOT NULL DEFAULT 0
                  CONSTRAINT accounts_credit_limit_nonneg CHECK (credit_limit >= 0),
  version         bigint NOT NULL DEFAULT 0,
  is_active       boolean NOT NULL DEFAULT true,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT accounts_balance_within_limit CHECK (balance >= -credit_limit),
  CONSTRAINT accounts_blocked_nonneg CHECK (blocked_balance >= 0),
  CONSTRAINT accounts_blocked_within_funds CHECK (blocked_balance <= GREATEST(balance, 0))
);

CREATE INDEX IF NOT EXISTS accounts_user_idx ON qa_wallet.accounts (user_id);

-- ---------------------------------------------------------------------------
-- transactions: idempotency_key unica, ciclo de vida PENDING/COMPLETED/
-- FAILED/REVERSED.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS qa_wallet.transactions (
  id                     uuid PRIMARY KEY DEFAULT uuidv7(),
  idempotency_key        text NOT NULL,
  status                 text NOT NULL DEFAULT 'PENDING'
                         CONSTRAINT transactions_status_valid
                         CHECK (status IN ('PENDING', 'COMPLETED', 'FAILED', 'REVERSED')),
  type                   text NOT NULL DEFAULT 'TRANSFER'
                         CONSTRAINT transactions_type_valid
                         CHECK (type IN ('TRANSFER', 'DEPOSIT', 'WITHDRAWAL', 'REVERSAL', 'OPENING')),
  amount                 bigint NOT NULL
                         CONSTRAINT transactions_amount_positive CHECK (amount > 0),
  currency               char(3) NOT NULL DEFAULT 'BRL',
  source_account_id      uuid REFERENCES qa_wallet.accounts(id) ON DELETE RESTRICT,
  destination_account_id uuid REFERENCES qa_wallet.accounts(id) ON DELETE RESTRICT,
  failure_reason         text,
  metadata               jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT transactions_idempotency_unique UNIQUE (idempotency_key),
  CONSTRAINT transactions_distinct_accounts CHECK (
    source_account_id IS NULL
    OR destination_account_id IS NULL
    OR source_account_id <> destination_account_id
  ),
  -- Transferencia/estorno concluido exige as duas pontas. Deposito/abertura
  -- sao entradas externas e podem ter apenas a conta de destino.
  CONSTRAINT transactions_completed_has_accounts CHECK (
    status <> 'COMPLETED'
    OR type IN ('OPENING', 'DEPOSIT', 'WITHDRAWAL')
    OR (source_account_id IS NOT NULL AND destination_account_id IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS transactions_status_created_idx
  ON qa_wallet.transactions (status, created_at DESC);
CREATE INDEX IF NOT EXISTS transactions_source_idx
  ON qa_wallet.transactions (source_account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS transactions_destination_idx
  ON qa_wallet.transactions (destination_account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS transactions_metadata_gin
  ON qa_wallet.transactions USING gin (metadata jsonb_path_ops);

-- ---------------------------------------------------------------------------
-- ledger_entries: livro-razao imutavel de partidas dobradas, particionado
-- por RANGE mensal em entry_date. O saldo ("account balance") e a soma das
-- entradas; balance_before/balance_after guardam a trilha de auditoria.
-- A PK precisa incluir a chave de particionamento (entry_date).
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS qa_wallet.ledger_entries (
  id             uuid NOT NULL DEFAULT uuidv7(),
  transaction_id uuid NOT NULL REFERENCES qa_wallet.transactions(id) ON DELETE RESTRICT,
  account_id     uuid NOT NULL REFERENCES qa_wallet.accounts(id) ON DELETE RESTRICT,
  entry_type     text NOT NULL
                 CONSTRAINT ledger_entry_type_valid CHECK (entry_type IN ('DEBIT', 'CREDIT')),
  amount         bigint NOT NULL
                 CONSTRAINT ledger_amount_positive CHECK (amount > 0),
  balance_before bigint NOT NULL,
  balance_after  bigint NOT NULL,
  entry_date     timestamptz NOT NULL DEFAULT now(),
  metadata       jsonb NOT NULL DEFAULT '{}'::jsonb,
  CONSTRAINT ledger_entries_pkey PRIMARY KEY (id, entry_date),
  CONSTRAINT ledger_entries_math CHECK (
    (entry_type = 'CREDIT' AND balance_after = balance_before + amount)
    OR
    (entry_type = 'DEBIT' AND balance_after = balance_before - amount)
  )
) PARTITION BY RANGE (entry_date);

-- Indice composto para extrato: por conta, mais recente primeiro, com id
-- como desempate estavel para paginacao por keyset.
CREATE INDEX IF NOT EXISTS ledger_account_statement_idx
  ON qa_wallet.ledger_entries (account_id, entry_date DESC, id DESC);
CREATE INDEX IF NOT EXISTS ledger_transaction_idx
  ON qa_wallet.ledger_entries (transaction_id);
-- BRIN e barato e eficaz em colunas naturalmente ordenadas por tempo.
CREATE INDEX IF NOT EXISTS ledger_entry_date_brin
  ON qa_wallet.ledger_entries USING brin (entry_date);
