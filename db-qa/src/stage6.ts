// ============================================================================
// Etapa 6 - Auditoria final
//   pnpm qa:stage6
//
// Identidade obrigatoria:
//   SUM(creditos) - SUM(debitos) = SUM(saldos atuais)
// O teste SO passa se a divergencia for exatamente 0 (em centavos) e nao
// houver conta divergente nem transacao de partida dobrada desbalanceada.
// ============================================================================
import { fileURLToPath } from "node:url";
import path from "node:path";
import { brl, makePool, qaUrl, Reporter } from "./lib.js";

interface Totals {
  credits: string;
  debits: string;
  balances: string;
  entries: string;
}

export async function main(): Promise<boolean> {
  const reporter = new Reporter();
  const pool = makePool(qaUrl(), 2);

  try {
    // 1. Totais independentes da view (a view e conferida em seguida) -------
    const totals = await pool.query<Totals>(
      `SELECT
         (SELECT COALESCE(SUM(amount), 0)::text FROM qa_wallet.ledger_entries WHERE entry_type = 'CREDIT') AS credits,
         (SELECT COALESCE(SUM(amount), 0)::text FROM qa_wallet.ledger_entries WHERE entry_type = 'DEBIT')  AS debits,
         (SELECT COALESCE(SUM(balance), 0)::text FROM qa_wallet.accounts)                                   AS balances,
         (SELECT count(*)::text FROM qa_wallet.ledger_entries)                                              AS entries`,
    );
    const row = totals.rows[0];
    const credits = BigInt(row.credits);
    const debits = BigInt(row.debits);
    const balances = BigInt(row.balances);
    const divergence = credits - debits - balances;

    console.log("");
    console.log("  RESUMO FINANCEIRO (centavos)");
    console.log(`  creditos ......... ${credits.toString().padStart(12)}  (${brl(credits)})`);
    console.log(`  debitos .......... ${debits.toString().padStart(12)}  (${brl(debits)})`);
    console.log(`  saldos ........... ${balances.toString().padStart(12)}  (${brl(balances)})`);
    console.log(`  divergencia ...... ${divergence.toString().padStart(12)}  (${brl(divergence)})`);
    console.log(`  partidas ......... ${row.entries}`);
    console.log("");

    reporter.add(
      divergence === 0n,
      "SUM(creditos) - SUM(debitos) = SUM(saldos)",
      `divergencia=${divergence} (${brl(divergence)})`,
    );

    // 2. Cada conta: saldo == soma das proprias partidas --------------------
    const divergentAccounts = await pool.query<{
      id: string;
      balance: string;
      ledger_balance: string;
    }>(
      `SELECT a.id, a.balance::text AS balance,
              COALESCE(SUM(CASE WHEN l.entry_type = 'CREDIT' THEN l.amount ELSE -l.amount END), 0)::text
                AS ledger_balance
       FROM qa_wallet.accounts a
       LEFT JOIN qa_wallet.ledger_entries l ON l.account_id = a.id
       GROUP BY a.id, a.balance
       HAVING a.balance <> COALESCE(SUM(CASE WHEN l.entry_type = 'CREDIT' THEN l.amount ELSE -l.amount END), 0)`,
    );
    reporter.add(
      divergentAccounts.rowCount === 0,
      "toda conta tem saldo igual a soma das partidas",
      `${divergentAccounts.rowCount ?? 0} conta(s) divergente(s)`,
    );

    // 3. Partidas dobradas: transferencia/estorno concluido tem debito=credito
    const unbalanced = await pool.query<{ id: string; total: string }>(
      `SELECT t.id,
              (SUM(CASE WHEN l.entry_type = 'CREDIT' THEN l.amount ELSE -l.amount END))::text AS total
       FROM qa_wallet.transactions t
       JOIN qa_wallet.ledger_entries l ON l.transaction_id = t.id
       WHERE t.status = 'COMPLETED' AND t.type IN ('TRANSFER', 'REVERSAL')
       GROUP BY t.id
       HAVING SUM(CASE WHEN l.entry_type = 'CREDIT' THEN l.amount ELSE -l.amount END) <> 0`,
    );
    reporter.add(
      unbalanced.rowCount === 0,
      "transacoes de transferencia/estorno estao balanceadas",
      `${unbalanced.rowCount ?? 0} desbalanceada(s)`,
    );

    // 4. Cada transferencia concluida tem exatamente 2 partidas -------------
    const wrongEntryCount = await pool.query<{ n: string }>(
      `SELECT count(*)::text AS n
       FROM (
         SELECT t.id
         FROM qa_wallet.transactions t
         JOIN qa_wallet.ledger_entries l ON l.transaction_id = t.id
         WHERE t.status = 'COMPLETED' AND t.type IN ('TRANSFER', 'REVERSAL')
         GROUP BY t.id
         HAVING count(*) <> 2
       ) bad`,
    );
    reporter.add(
      Number(wrongEntryCount.rows[0].n) === 0,
      "toda transferencia concluida tem exatamente 2 partidas",
      `${wrongEntryCount.rows[0].n} transacao(oes) fora do padrao`,
    );

    // 5. Nenhum saldo viola o limite de credito ----------------------------
    const beyondLimit = await pool.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM qa_wallet.accounts WHERE balance < -credit_limit`,
    );
    reporter.add(
      Number(beyondLimit.rows[0].n) === 0,
      "nenhum saldo abaixo do limite de credito",
      `${beyondLimit.rows[0].n} conta(s)`,
    );

    // 6. A view de auditoria concorda com o calculo independente -----------
    const view = await pool.query<{ divergence: string; divergent_accounts: string }>(
      `SELECT divergence::text, divergent_accounts::text FROM qa_wallet.v_audit_financial`,
    );
    const viewDivergence = BigInt(view.rows[0].divergence);
    const viewDivergent = BigInt(view.rows[0].divergent_accounts);
    reporter.add(
      viewDivergence === divergence && viewDivergent === 0n,
      "view de auditoria concorda com o calculo independente",
      `view=${viewDivergence}, calculo=${divergence}`,
    );

    console.log("");
    if (divergence === 0n && viewDivergence === 0n) {
      console.log("\u001b[32m  RESULTADO: divergencia exata 0.00 — o livro-razao fecha.\u001b[0m");
    } else {
      console.log(
        `\u001b[31m  RESULTADO: divergencia ${divergence} centavos — o livro-razao NAO fecha.\u001b[0m`,
      );
    }
  } finally {
    await pool.end();
  }

  return reporter.finish("ETAPA 6 - AUDITORIA FINAL");
}

const isMain =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  main()
    .then((ok) => process.exit(ok ? 0 : 1))
    .catch((err) => {
      console.error("[qa] etapa 6 falhou:", err);
      process.exit(1);
    });
}
