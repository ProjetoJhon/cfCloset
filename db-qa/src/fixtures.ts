// ============================================================================
// Fixtures reutilizaveis: contas com saldo inicial escritas pelo livro-razao.
// ============================================================================
import type pg from "pg";
import { uniqueId } from "./lib.js";

export interface FundedAccount {
  userId: string;
  accountId: string;
}

export interface TransferRow {
  tx_id: string;
  status: "PENDING" | "COMPLETED" | "FAILED" | "REVERSED";
  failure_reason: string | null;
  already_processed: boolean;
}

export interface AuditRow {
  total_credits: string;
  total_debits: string;
  total_balances: string;
  divergence: string;
  divergent_accounts: string;
}

export async function createFundedAccount(
  pool: pg.Pool,
  amountCents: number,
  creditLimitCents = 0,
): Promise<FundedAccount> {
  const id = uniqueId("qa");
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const user = await client.query<{ id: string }>(
      `INSERT INTO qa_wallet.users (email, status_kyc, metadata)
       VALUES ($1, 'approved', '{"fixture":true}'::jsonb) RETURNING id`,
      [`${id}@qa.local`],
    );
    const account = await client.query<{ id: string }>(
      `INSERT INTO qa_wallet.accounts (user_id, credit_limit)
       VALUES ($1, $2) RETURNING id`,
      [user.rows[0].id, creditLimitCents],
    );

    // Conta sem saldo inicial nao precisa de transacao de abertura (amount > 0
    // e exigido por CHECK). O saldo continua vindo exclusivamente do livro-razao.
    if (amountCents > 0) {
      const tx = await client.query<{ id: string }>(
        `INSERT INTO qa_wallet.transactions
           (idempotency_key, status, type, amount, destination_account_id)
         VALUES ($1, 'PENDING', 'OPENING', $2, $3) RETURNING id`,
        [`${id}-open`, amountCents, account.rows[0].id],
      );
      await client.query(
        `SELECT qa_wallet.fn_post_entry($1, $2, 'CREDIT', $3)`,
        [tx.rows[0].id, account.rows[0].id, amountCents],
      );
      await client.query(`UPDATE qa_wallet.transactions SET status = 'COMPLETED' WHERE id = $1`, [
        tx.rows[0].id,
      ]);
    }
    await client.query("COMMIT");
    return { userId: user.rows[0].id, accountId: account.rows[0].id };
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

export async function transfer(
  pool: pg.Pool,
  idempotencyKey: string,
  from: string,
  to: string,
  amountCents: number,
): Promise<TransferRow> {
  const res = await pool.query<TransferRow>(
    `SELECT * FROM qa_wallet.fn_transfer($1, $2, $3, $4)`,
    [idempotencyKey, from, to, amountCents],
  );
  return res.rows[0];
}

export async function reverseTransfer(
  pool: pg.Pool,
  originalTxId: string,
  idempotencyKey: string,
): Promise<{ tx_id: string; status: string; already_processed: boolean }> {
  const res = await pool.query<{ tx_id: string; status: string; already_processed: boolean }>(
    `SELECT * FROM qa_wallet.fn_reverse_transfer($1, $2)`,
    [originalTxId, idempotencyKey],
  );
  return res.rows[0];
}

export async function balanceOf(pool: pg.Pool, accountId: string): Promise<bigint> {
  const res = await pool.query<{ balance: string }>(
    `SELECT balance FROM qa_wallet.accounts WHERE id = $1`,
    [accountId],
  );
  if (res.rowCount === 0) throw new Error(`conta ${accountId} nao encontrada`);
  return BigInt(res.rows[0].balance);
}

export async function ledgerCount(pool: pg.Pool, transactionId: string): Promise<number> {
  const res = await pool.query<{ n: string }>(
    `SELECT count(*) AS n FROM qa_wallet.ledger_entries WHERE transaction_id = $1`,
    [transactionId],
  );
  return Number(res.rows[0].n);
}

export async function audit(pool: pg.Pool): Promise<AuditRow> {
  const res = await pool.query<AuditRow>(`SELECT * FROM qa_wallet.v_audit_financial`);
  return res.rows[0];
}

export async function expectAuditZero(pool: pg.Pool): Promise<{ ok: boolean; detail: string }> {
  const row = await audit(pool);
  const divergence = BigInt(row.divergence);
  const divergents = BigInt(row.divergent_accounts);
  return {
    ok: divergence === 0n && divergents === 0n,
    detail: `divergencia=${row.divergence} contas_divergentes=${row.divergent_accounts}`,
  };
}
