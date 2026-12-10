-- ============================================================================
-- Etapa 3 - Particionamento declarativo mensal do livro-razao
-- Cria (idempotentemente) a particao do mes informado. As particoes usam
-- limites em UTC para que o resultado nao dependa do timezone da sessao.
-- ============================================================================
SET search_path TO qa_wallet, public;

CREATE OR REPLACE FUNCTION qa_wallet.ensure_month_partition(p_month date)
RETURNS text
LANGUAGE plpgsql
AS $$
DECLARE
  v_start timestamptz;
  v_end   timestamptz;
  v_name  text;
BEGIN
  -- date_trunc devolve timestamp sem fuso; AT TIME ZONE fixa a meia-noite UTC.
  v_start := date_trunc('month', p_month) AT TIME ZONE 'UTC';
  v_end   := v_start + interval '1 month';
  v_name  := 'ledger_entries_' || to_char(v_start AT TIME ZONE 'UTC', 'YYYY_MM');

  IF to_regclass(format('qa_wallet.%I', v_name)) IS NULL THEN
    EXECUTE format(
      'CREATE TABLE qa_wallet.%I PARTITION OF qa_wallet.ledger_entries FOR VALUES FROM (%L) TO (%L)',
      v_name, v_start, v_end
    );
  END IF;

  RETURN v_name;
END;
$$;
