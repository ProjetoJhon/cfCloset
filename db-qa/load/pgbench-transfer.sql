-- ============================================================================
-- Carga com pgbench (opcional; requer pgbench instalado)
--
-- Pre-requisito: duas contas com saldo no schema qa_wallet. Use `pnpm qa:load`
-- uma vez para criar pares, ou crie via SQL. Depois rode:
--
--   pgbench -n -c 50 -j 4 -T 30 \
--     -f db-qa/load/pgbench-transfer.sql \
--     -D from_id=<uuid-da-conta-origem> \
--     -D to_id=<uuid-da-conta-destino> \
--     "postgresql://.../neondb?sslmode=require"
--
-- Cada transacao chama a funcao idempotente fn_transfer com uma chave unica
-- (gen_random_uuid), exatamente como o runner Node faz.
-- ============================================================================
SELECT qa_wallet.fn_transfer(
  'pgb-' || gen_random_uuid()::text,
  :'from_id'::uuid,
  :'to_id'::uuid,
  100
);
