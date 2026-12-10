-- ============================================================================
-- Etapa 2/3 - Dados de teste deterministicos
-- Todos os saldos nascem de partidas no livro-razao (nunca de um UPDATE
-- solto), para que a auditoria da Etapa 6 feche em zero.
-- ============================================================================
SET search_path TO qa_wallet, public;

-- ---------------------------------------------------------------------------
-- Usuarios e contas principais
-- ---------------------------------------------------------------------------
INSERT INTO qa_wallet.users (id, email, status_kyc, metadata, referred_by) VALUES
  ('11111111-1111-4111-8111-111111111111', 'ana@qa.local',   'approved',
   '{"risk":"low","device":"web","country":"BR"}'::jsonb, NULL),
  ('11111111-1111-4111-8111-222222222222', 'bruno@qa.local', 'pending',
   '{"risk":"high","device":"ios","country":"BR"}'::jsonb,
   '11111111-1111-4111-8111-111111111111'),
  ('11111111-1111-4111-8111-333333333333', 'carla@qa.local', 'approved',
   '{"risk":"low","device":"android","country":"BR"}'::jsonb,
   '11111111-1111-4111-8111-222222222222'),
  ('11111111-1111-4111-8111-444444444444', 'diego@qa.local', 'rejected',
   '{"risk":"high","device":"web","country":"BR"}'::jsonb,
   '11111111-1111-4111-8111-333333333333'),
  ('11111111-1111-4111-8111-555555555555', 'hist@qa.local',  'approved',
   '{"risk":"medium","device":"legacy","country":"BR"}'::jsonb, NULL);

INSERT INTO qa_wallet.accounts (id, user_id, balance, blocked_balance, credit_limit) VALUES
  ('aaaaaaaa-aaaa-4aaa-8aaa-111111111111', '11111111-1111-4111-8111-111111111111', 0, 0, 0),
  ('aaaaaaaa-aaaa-4aaa-8aaa-222222222222', '11111111-1111-4111-8111-222222222222', 0, 0, 5000),
  ('aaaaaaaa-aaaa-4aaa-8aaa-333333333333', '11111111-1111-4111-8111-333333333333', 0, 0, 0),
  ('aaaaaaaa-aaaa-4aaa-8aaa-444444444444', '11111111-1111-4111-8111-444444444444', 0, 0, 0),
  ('aaaaaaaa-aaaa-4aaa-8aaa-555555555555', '11111111-1111-4111-8111-555555555555', 0, 0, 0);

-- ---------------------------------------------------------------------------
-- Abertura de saldo: transacao + partida de credito. 150,00 / 50,00 /
-- 1.000,00 / 500,00 (em centavos).
-- ---------------------------------------------------------------------------
INSERT INTO qa_wallet.transactions
  (id, idempotency_key, status, type, amount, destination_account_id)
VALUES
  ('bbbbbbbb-bbbb-4bbb-8bbb-000000000001', 'seed-open-ana',   'PENDING', 'OPENING', 15000,  'aaaaaaaa-aaaa-4aaa-8aaa-111111111111'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-000000000002', 'seed-open-bruno', 'PENDING', 'OPENING', 5000,   'aaaaaaaa-aaaa-4aaa-8aaa-222222222222'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-000000000003', 'seed-open-carla', 'PENDING', 'OPENING', 100000, 'aaaaaaaa-aaaa-4aaa-8aaa-333333333333'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-000000000004', 'seed-open-diego', 'PENDING', 'OPENING', 50000,  'aaaaaaaa-aaaa-4aaa-8aaa-444444444444');

SELECT qa_wallet.fn_post_entry('bbbbbbbb-bbbb-4bbb-8bbb-000000000001', 'aaaaaaaa-aaaa-4aaa-8aaa-111111111111', 'CREDIT', 15000);
SELECT qa_wallet.fn_post_entry('bbbbbbbb-bbbb-4bbb-8bbb-000000000002', 'aaaaaaaa-aaaa-4aaa-8aaa-222222222222', 'CREDIT', 5000);
SELECT qa_wallet.fn_post_entry('bbbbbbbb-bbbb-4bbb-8bbb-000000000003', 'aaaaaaaa-aaaa-4aaa-8aaa-333333333333', 'CREDIT', 100000);
SELECT qa_wallet.fn_post_entry('bbbbbbbb-bbbb-4bbb-8bbb-000000000004', 'aaaaaaaa-aaaa-4aaa-8aaa-444444444444', 'CREDIT', 50000);

UPDATE qa_wallet.transactions SET status = 'COMPLETED'
WHERE idempotency_key LIKE 'seed-open-%';

-- ---------------------------------------------------------------------------
-- Historico em meses diferentes, para o teste de partition pruning:
-- dez/2025 (+120,00), jan/2026 (-20,00), fev/2026 (+30,00) => 130,00.
-- ---------------------------------------------------------------------------
INSERT INTO qa_wallet.transactions
  (id, idempotency_key, status, type, amount, destination_account_id)
VALUES
  ('bbbbbbbb-bbbb-4bbb-8bbb-000000000006', 'seed-hist-2025-12', 'COMPLETED', 'DEPOSIT', 12000, 'aaaaaaaa-aaaa-4aaa-8aaa-555555555555'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-000000000007', 'seed-hist-2026-01', 'COMPLETED', 'WITHDRAWAL', 2000, 'aaaaaaaa-aaaa-4aaa-8aaa-555555555555'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-000000000008', 'seed-hist-2026-02', 'COMPLETED', 'DEPOSIT', 3000, 'aaaaaaaa-aaaa-4aaa-8aaa-555555555555');

SELECT qa_wallet.fn_post_entry('bbbbbbbb-bbbb-4bbb-8bbb-000000000006', 'aaaaaaaa-aaaa-4aaa-8aaa-555555555555', 'CREDIT', 12000, '2025-12-15 12:00:00+00'::timestamptz);
SELECT qa_wallet.fn_post_entry('bbbbbbbb-bbbb-4bbb-8bbb-000000000007', 'aaaaaaaa-aaaa-4aaa-8aaa-555555555555', 'DEBIT',  2000,  '2026-01-10 12:00:00+00'::timestamptz);
SELECT qa_wallet.fn_post_entry('bbbbbbbb-bbbb-4bbb-8bbb-000000000008', 'aaaaaaaa-aaaa-4aaa-8aaa-555555555555', 'CREDIT', 3000,  '2026-02-05 12:00:00+00'::timestamptz);

-- ---------------------------------------------------------------------------
-- Massa para o indice GIN: 500 usuarios, 10% com risco alto.
-- ---------------------------------------------------------------------------
INSERT INTO qa_wallet.users (email, status_kyc, metadata)
SELECT
  format('bulk%04s@qa.local', i),
  'approved',
  jsonb_build_object(
    'risk',   CASE WHEN i % 10 = 0 THEN 'high' ELSE 'low' END,
    'device', 'dev-' || i
  )
FROM generate_series(1, 500) AS i;
