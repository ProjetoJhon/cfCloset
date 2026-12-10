-- ============================================================================
-- Etapa 1/2 - Funcoes de integridade, concorrencia e idempotencia
-- ============================================================================
SET search_path TO qa_wallet, public;

-- ---------------------------------------------------------------------------
-- accounts.version: o BANCO e o dono do incremento (trigger). A aplicacao
-- nunca escreve version manualmente; para concorrencia otimista ela compara
-- a versao lida e usa UPDATE ... WHERE id = $1 AND version = $2.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION qa_wallet.touch_account_version()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.version := OLD.version + 1;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS accounts_version ON qa_wallet.accounts;
CREATE TRIGGER accounts_version
  BEFORE UPDATE ON qa_wallet.accounts
  FOR EACH ROW
  EXECUTE FUNCTION qa_wallet.touch_account_version();

CREATE OR REPLACE FUNCTION qa_wallet.touch_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS transactions_updated_at ON qa_wallet.transactions;
CREATE TRIGGER transactions_updated_at
  BEFORE UPDATE ON qa_wallet.transactions
  FOR EACH ROW
  EXECUTE FUNCTION qa_wallet.touch_updated_at();

-- ---------------------------------------------------------------------------
-- IMUTABILIDADE do livro-razao: UPDATE e DELETE sao proibidos. Correcoes
-- acontecem por estorno (fn_reverse_transfer), nunca por alteracao retroativa.
-- Observacao: TRUNCATE nao dispara triggers de linha; em producao restrinja
-- TRUNCATE por privilegio (REVOKE) e/ou event trigger.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION qa_wallet.forbid_ledger_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'ledger_entries e imutavel: % nao permitido (use estorno)', TG_OP
    USING ERRCODE = 'integrity_constraint_violation';
END;
$$;

DROP TRIGGER IF EXISTS ledger_entries_immutable ON qa_wallet.ledger_entries;
CREATE TRIGGER ledger_entries_immutable
  BEFORE UPDATE OR DELETE ON qa_wallet.ledger_entries
  FOR EACH ROW
  EXECUTE FUNCTION qa_wallet.forbid_ledger_mutation();

-- ---------------------------------------------------------------------------
-- fn_post_entry: unica porta de escrita de saldo. Trava a conta, calcula
-- antes/depois e grava a partida. Roda dentro da transacao do chamador.
-- SECURITY INVOKER de proposito: sob RLS, o papel da aplicacao so enxerga a
-- propria conta, entao tentar lancar em conta alheia falha naturalmente.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION qa_wallet.fn_post_entry(
  p_transaction_id uuid,
  p_account_id     uuid,
  p_entry_type     text,
  p_amount         bigint,
  p_entry_date     timestamptz DEFAULT now(),
  p_metadata       jsonb DEFAULT '{}'::jsonb
)
RETURNS bigint
LANGUAGE plpgsql
AS $$
DECLARE
  v_balance bigint;
  v_after   bigint;
BEGIN
  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'amount deve ser maior que zero' USING ERRCODE = '22023';
  END IF;
  IF p_entry_type NOT IN ('DEBIT', 'CREDIT') THEN
    RAISE EXCEPTION 'entry_type invalido: %', p_entry_type USING ERRCODE = '22023';
  END IF;

  SELECT balance INTO v_balance
  FROM qa_wallet.accounts
  WHERE id = p_account_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'conta % inexistente', p_account_id USING ERRCODE = 'P0002';
  END IF;

  v_after := v_balance + CASE p_entry_type WHEN 'CREDIT' THEN p_amount ELSE -p_amount END;

  -- O CHECK accounts_balance_within_limit e a ultima linha de defesa contra
  -- saldo negativo acima do limite de credito.
  UPDATE qa_wallet.accounts SET balance = v_after WHERE id = p_account_id;

  INSERT INTO qa_wallet.ledger_entries
    (transaction_id, account_id, entry_type, amount, balance_before, balance_after, entry_date, metadata)
  VALUES
    (p_transaction_id, p_account_id, p_entry_type, p_amount, v_balance, v_after, p_entry_date, p_metadata);

  RETURN v_after;
END;
$$;

-- ---------------------------------------------------------------------------
-- fn_transfer: transferencia idempotente e livre de deadlock.
--
--   1. INSERT ... ON CONFLICT na idempotency_key: so um concorrente cria.
--   2. Perdedores esperam o vencedor commitar (SELECT ... FOR UPDATE) e
--      recebem exatamente o mesmo resultado, sem mover dinheiro de novo.
--   3. As duas contas sao travadas em ORDEM DE id (ORDER BY id), o que
--      elimina o ciclo classico A->B / B->A.
--   4. Saldo insuficiente e falha de negocio (status FAILED), nao excecao.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION qa_wallet.fn_transfer(
  p_idempotency_key text,
  p_from            uuid,
  p_to              uuid,
  p_amount          bigint,
  p_metadata        jsonb DEFAULT '{}'::jsonb
)
RETURNS TABLE (tx_id uuid, status text, failure_reason text, already_processed boolean)
LANGUAGE plpgsql
AS $$
DECLARE
  v_tx    qa_wallet.transactions%ROWTYPE;
  v_from  qa_wallet.accounts%ROWTYPE;
  v_to    qa_wallet.accounts%ROWTYPE;
  v_id    uuid;
  v_count integer;
BEGIN
  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'amount deve ser maior que zero' USING ERRCODE = '22023';
  END IF;
  IF p_from = p_to THEN
    RAISE EXCEPTION 'contas de origem e destino iguais' USING ERRCODE = '22023';
  END IF;

  -- O INSERT cria as referencias (FK) e, portanto, locks KEY SHARE nas contas.
  -- Se as contas fossem travadas depois com FOR UPDATE, duas transacoes
  -- poderiam esperar uma pela outra (upgrade KEY SHARE -> FOR UPDATE) quando a
  -- ordem do FK difere da ordem por id. Por isso o INSERT nasce SEM as pontas:
  -- primeiro travamos as contas em ORDEM DE id, depois ligamos a transacao.
  INSERT INTO qa_wallet.transactions
    (idempotency_key, status, type, amount, metadata)
  VALUES
    (p_idempotency_key, 'PENDING', 'TRANSFER', p_amount, p_metadata)
  ON CONFLICT (idempotency_key) DO NOTHING
  RETURNING * INTO v_tx;

  IF v_tx.id IS NULL THEN
    -- Chave ja usada: espera a transacao original terminar e devolve o mesmo
    -- resultado. Se o payload for diferente, e erro do cliente (22000).
    SELECT * INTO v_tx
    FROM qa_wallet.transactions
    WHERE idempotency_key = p_idempotency_key
    FOR UPDATE;

    IF v_tx.source_account_id IS DISTINCT FROM p_from
       OR v_tx.destination_account_id IS DISTINCT FROM p_to
       OR v_tx.amount <> p_amount THEN
      RAISE EXCEPTION 'idempotency_key % reutilizada com payload diferente', p_idempotency_key
        USING ERRCODE = '22000';
    END IF;

    RETURN QUERY SELECT v_tx.id, v_tx.status, v_tx.failure_reason, true;
    RETURN;
  END IF;

  -- Ordem deterministica de lock: evita deadlock entre A->B e B->A.
  FOR v_id IN
    SELECT id FROM qa_wallet.accounts
    WHERE id = ANY (ARRAY[p_from, p_to])
    ORDER BY id
  LOOP
    PERFORM 1 FROM qa_wallet.accounts WHERE id = v_id FOR UPDATE;
  END LOOP;

  SELECT count(*) INTO v_count
  FROM qa_wallet.accounts
  WHERE id = ANY (ARRAY[p_from, p_to]);

  IF v_count < 2 THEN
    UPDATE qa_wallet.transactions
    SET status = 'FAILED', failure_reason = 'conta inexistente'
    WHERE id = v_tx.id;
    RETURN QUERY SELECT v_tx.id, 'FAILED'::text, 'conta inexistente'::text, false;
    RETURN;
  END IF;

  -- Agora que as duas contas ja estao travadas, ligar as pontas nao pode
  -- provocar upgrade de lock nem deadlock.
  UPDATE qa_wallet.transactions
  SET source_account_id = p_from, destination_account_id = p_to
  WHERE id = v_tx.id;

  SELECT * INTO v_from FROM qa_wallet.accounts WHERE id = p_from;
  SELECT * INTO v_to   FROM qa_wallet.accounts WHERE id = p_to;

  IF v_from.id IS NULL OR v_to.id IS NULL THEN
    UPDATE qa_wallet.transactions
    SET status = 'FAILED', failure_reason = 'conta inexistente'
    WHERE id = v_tx.id;
    RETURN QUERY SELECT v_tx.id, 'FAILED'::text, 'conta inexistente'::text, false;
    RETURN;
  END IF;

  IF NOT v_from.is_active OR NOT v_to.is_active THEN
    UPDATE qa_wallet.transactions
    SET status = 'FAILED', failure_reason = 'conta inativa'
    WHERE id = v_tx.id;
    RETURN QUERY SELECT v_tx.id, 'FAILED'::text, 'conta inativa'::text, false;
    RETURN;
  END IF;

  IF v_from.currency <> v_to.currency THEN
    UPDATE qa_wallet.transactions
    SET status = 'FAILED', failure_reason = 'moedas diferentes'
    WHERE id = v_tx.id;
    RETURN QUERY SELECT v_tx.id, 'FAILED'::text, 'moedas diferentes'::text, false;
    RETURN;
  END IF;

  IF v_from.balance - p_amount < -v_from.credit_limit THEN
    UPDATE qa_wallet.transactions
    SET status = 'FAILED', failure_reason = 'saldo insuficiente'
    WHERE id = v_tx.id;
    RETURN QUERY SELECT v_tx.id, 'FAILED'::text, 'saldo insuficiente'::text, false;
    RETURN;
  END IF;

  PERFORM qa_wallet.fn_post_entry(v_tx.id, p_from, 'DEBIT', p_amount);
  PERFORM qa_wallet.fn_post_entry(v_tx.id, p_to, 'CREDIT', p_amount);

  UPDATE qa_wallet.transactions SET status = 'COMPLETED' WHERE id = v_tx.id;

  RETURN QUERY SELECT v_tx.id, 'COMPLETED'::text, NULL::text, false;
END;
$$;

-- ---------------------------------------------------------------------------
-- fn_reverse_transfer: estorno contabil. Cria uma nova transacao REVERSAL
-- (nunca altera as partidas originais) e marca a original como REVERSED.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION qa_wallet.fn_reverse_transfer(
  p_original_tx     uuid,
  p_idempotency_key text
)
RETURNS TABLE (tx_id uuid, status text, already_processed boolean)
LANGUAGE plpgsql
AS $$
DECLARE
  v_orig qa_wallet.transactions%ROWTYPE;
  v_tx   qa_wallet.transactions%ROWTYPE;
BEGIN
  SELECT * INTO v_orig
  FROM qa_wallet.transactions
  WHERE id = p_original_tx
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'transacao % inexistente', p_original_tx USING ERRCODE = 'P0002';
  END IF;
  IF v_orig.type <> 'TRANSFER' THEN
    RAISE EXCEPTION 'apenas TRANSFER pode ser estornada' USING ERRCODE = '22023';
  END IF;

  -- Trava as contas em ordem ANTES de inserir a REVERSAL (cujo FK geraria
  -- KEY SHARE). Mesma prevencao de upgrade de lock usada em fn_transfer.
  PERFORM 1
  FROM qa_wallet.accounts
  WHERE id = ANY (ARRAY[v_orig.source_account_id, v_orig.destination_account_id])
  ORDER BY id
  FOR UPDATE;

  INSERT INTO qa_wallet.transactions
    (idempotency_key, status, type, amount, source_account_id, destination_account_id, metadata)
  VALUES
    (p_idempotency_key, 'PENDING', 'REVERSAL', v_orig.amount,
     v_orig.destination_account_id, v_orig.source_account_id,
     jsonb_build_object('reverses_transaction_id', v_orig.id))
  ON CONFLICT (idempotency_key) DO NOTHING
  RETURNING * INTO v_tx;

  IF v_tx.id IS NULL THEN
    SELECT * INTO v_tx
    FROM qa_wallet.transactions
    WHERE idempotency_key = p_idempotency_key
    FOR UPDATE;
    RETURN QUERY SELECT v_tx.id, v_tx.status, true;
    RETURN;
  END IF;

  IF v_orig.status = 'REVERSED' THEN
    UPDATE qa_wallet.transactions
    SET status = 'FAILED', failure_reason = 'transacao ja estornada'
    WHERE id = v_tx.id;
    RETURN QUERY SELECT v_tx.id, 'FAILED'::text, false;
    RETURN;
  END IF;

  PERFORM qa_wallet.fn_post_entry(v_tx.id, v_orig.destination_account_id, 'DEBIT', v_orig.amount);
  PERFORM qa_wallet.fn_post_entry(v_tx.id, v_orig.source_account_id, 'CREDIT', v_orig.amount);

  UPDATE qa_wallet.transactions SET status = 'COMPLETED' WHERE id = v_tx.id;
  UPDATE qa_wallet.transactions SET status = 'REVERSED' WHERE id = v_orig.id;

  RETURN QUERY SELECT v_tx.id, 'COMPLETED'::text, false;
END;
$$;
