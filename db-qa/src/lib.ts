// ============================================================================
// Infra comum da suite de QA: conexao, relatorio de asserts e utilitarios.
// Roda com tsx a partir da raiz do repositorio (dotenv carrega o .env).
// ============================================================================
import dotenv from "dotenv";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import pg from "pg";

// .env da raiz (segredos reais) + db-qa/.env.qa (gerado por qa:branch).
// Variaveis ja definidas no ambiente tem prioridade.
dotenv.config({ quiet: true });
dotenv.config({
  path: fileURLToPath(new URL("../.env.qa", import.meta.url)),
  override: false,
  quiet: true,
});

export const QA_SCHEMA = "qa_wallet";

function assertNotProduction(url: string) {
  // Guarda-corpo: a suite cria um schema e roda testes destrutivos. Por padrao
  // ela exige uma URL explicita de QA; DATABASE_URL de producao so entra com
  // QA_ALLOW_PRODUCTION=1 (nao recomendado).
  if (process.env.QA_ALLOW_PRODUCTION === "1") return;
  const production = (process.env.DATABASE_URL || "").trim();
  if (production && url === production) {
    throw new Error(
      "QA_DATABASE_URL aponta para a mesma URL de producao (DATABASE_URL). " +
        "Crie uma branch de teste no Neon e use a connection string dela. " +
        "Para ignorar (nao recomendado), defina QA_ALLOW_PRODUCTION=1.",
    );
  }
}

/** URL pooled (PgBouncer) usada pelo "app" de teste. */
export function qaUrl(): string {
  const explicit = (process.env.QA_DATABASE_URL || "").trim();
  if (explicit) {
    assertNotProduction(explicit);
    return explicit;
  }
  if (process.env.QA_ALLOW_PRODUCTION === "1") {
    const fallback = (process.env.DATABASE_URL || "").trim();
    if (fallback) return fallback;
  }
  throw new Error(
    "Defina QA_DATABASE_URL com a connection string de uma branch de teste do Neon. " +
      "A suite cria o schema isolado qa_wallet e NAO deve tocar nas tabelas da loja.",
  );
}

/** URL direta (sem PgBouncer), obrigatoria para DDL/migrations. */
export function qaDirectUrl(): string {
  const direct = (process.env.QA_DIRECT_DATABASE_URL || "").trim();
  if (direct) {
    if (process.env.QA_ALLOW_PRODUCTION !== "1") assertNotProduction(direct);
    return direct;
  }
  const url = qaUrl();
  // Neon: o host pooled tem o sufixo "-pooler"; a URL direta nao.
  return url.replace(/-pooler(?=[./:])/i, "");
}

/** Remove a senha antes de qualquer log. */
export function redactUrl(url: string): string {
  try {
    const parsed = new URL(url);
    if (parsed.password) parsed.password = "***";
    return parsed.toString();
  } catch {
    return "<url-invalida>";
  }
}

export function isNeonUrl(url: string): boolean {
  try {
    return /(^|\.)neon\.tech$/i.test(new URL(url).hostname);
  } catch {
    return false;
  }
}

export function poolMax(defaultValue = 20): number {
  const n = Number(process.env.QA_POOL_MAX ?? defaultValue);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : defaultValue;
}

export function makePool(connectionString: string, max = poolMax()): pg.Pool {
  const pool = new pg.Pool({
    connectionString,
    max,
    connectionTimeoutMillis: 15_000,
    idleTimeoutMillis: 5_000,
    application_name: "cfcloset-qa",
  });
  pool.on("error", (err) => console.error("[qa] idle client error:", err.message));
  return pool;
}

export async function runSqlFile(client: { query: (text: string) => Promise<unknown> }, file: string) {
  const path = new URL(`../sql/${file}`, import.meta.url);
  const sql = await readFile(path, "utf8");
  // Sem parametros, node-postgres usa o protocolo simples e aceita varios
  // comandos no mesmo texto (necessario para os arquivos .sql).
  await client.query(sql);
}

export interface CheckResult {
  ok: boolean;
  name: string;
  detail?: string;
  ms?: number;
}

const GREEN = "\u001b[32m";
const RED = "\u001b[31m";
const YELLOW = "\u001b[33m";
const DIM = "\u001b[2m";
const RESET = "\u001b[0m";

export class Reporter {
  private readonly results: CheckResult[] = [];
  private skipped = 0;

  add(ok: boolean, name: string, detail?: string, ms?: number): boolean {
    this.results.push({ ok, name, detail, ms });
    const tag = ok ? `${GREEN}OK  ${RESET}` : `${RED}FALHA${RESET}`;
    const timing = ms === undefined ? "" : ` ${DIM}(${ms} ms)${RESET}`;
    console.log(`${tag} | ${name}${detail ? ` | ${detail}` : ""}${timing}`);
    return ok;
  }

  pass(name: string, detail?: string, ms?: number) {
    return this.add(true, name, detail, ms);
  }

  fail(name: string, detail?: string, ms?: number) {
    return this.add(false, name, detail, ms);
  }

  skip(name: string, detail?: string) {
    this.skipped += 1;
    console.log(`${YELLOW}SKIP${RESET} | ${name}${detail ? ` | ${detail}` : ""}`);
    return false;
  }

  get passed(): number {
    return this.results.filter((r) => r.ok).length;
  }

  get failed(): number {
    return this.results.filter((r) => !r.ok).length;
  }

  get total(): number {
    return this.results.length;
  }

  get skipCount(): number {
    return this.skipped;
  }

  finish(title: string): boolean {
    const ok = this.failed === 0;
    const color = ok ? GREEN : RED;
    console.log("");
    console.log(
      `${color}${title}: ${this.passed}/${this.total} verificacoes passaram${RESET}` +
        (ok ? "" : ` ${YELLOW}(veja as falhas acima)${RESET}`) +
        (this.skipped ? ` ${DIM}(${this.skipped} pulada(s))${RESET}` : ""),
    );
    return ok;
  }
}

/** Executa fn e devolve o SQLSTATE (ou null se nao lancou). */
export async function sqlStateOf(fn: () => Promise<unknown>): Promise<string | null> {
  try {
    await fn();
    return null;
  } catch (err) {
    const code = (err as { code?: string }).code;
    return code ?? "UNKNOWN";
  }
}

export function brl(cents: number | bigint | string): string {
  const value = Number(cents) / 100;
  return value.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

export function p95(samples: number[]): number {
  if (samples.length === 0) return 0;
  const sorted = [...samples].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1);
  return sorted[index];
}

export function percentile(samples: number[], p: number): number {
  if (samples.length === 0) return 0;
  const sorted = [...samples].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * p) - 1));
  return sorted[index];
}

export function avg(samples: number[]): number {
  if (samples.length === 0) return 0;
  return samples.reduce((sum, value) => sum + value, 0) / samples.length;
}

export async function timed<T>(fn: () => Promise<T>): Promise<{ value: T; ms: number }> {
  const started = performance.now();
  const value = await fn();
  return { value, ms: Math.round(performance.now() - started) };
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Coleta "Relation Name" de um plano EXPLAIN (FORMAT JSON). */
export function collectPlanRelations(plan: unknown, out: string[] = []): string[] {
  if (Array.isArray(plan)) {
    for (const item of plan) collectPlanRelations(item, out);
    return out;
  }
  if (!plan || typeof plan !== "object") return out;
  const node = plan as Record<string, unknown>;
  if (typeof node["Relation Name"] === "string") out.push(node["Relation Name"]);
  // EXPLAIN (FORMAT JSON) devolve [{ Plan: {...}, "Execution Time": ... }].
  if (node.Plan) collectPlanRelations(node.Plan, out);
  if (Array.isArray(node.Plans)) collectPlanRelations(node.Plans, out);
  return out;
}

export function uniqueId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(16).slice(2, 10)}`;
}
