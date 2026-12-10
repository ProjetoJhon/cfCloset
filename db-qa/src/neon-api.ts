// ============================================================================
// Cliente minimo da API REST do Neon (console.neon.tech/api/v2).
// Substitui o neonctl: nao exige binario extra, so NEON_API_KEY + project id.
// NUNCA imprime connection strings (elas contem a senha do role).
// ============================================================================
import { sleep } from "./lib.js";

const API_BASE = (process.env.NEON_API_BASE || "https://console.neon.tech/api/v2").replace(/\/+$/, "");

export interface NeonCredentials {
  apiKey: string;
  projectId: string;
  orgId?: string;
  database: string;
  role: string;
}

export interface NeonBranch {
  id: string;
  name: string;
  project_id?: string;
  parent_id?: string;
  parent_timestamp?: string;
  default?: boolean;
  primary?: boolean;
  current_state?: string;
  pending_state?: string;
  created_at?: string;
  updated_at?: string;
}

export interface NeonEndpoint {
  id: string;
  branch_id: string;
  type: "read_write" | "read_only" | string;
  host?: string;
  current_state?: string;
  autoscaling_limit_min_cu?: number;
  autoscaling_limit_max_cu?: number;
  suspend_timeout_seconds?: number;
  disabled?: boolean;
  last_active?: string;
}

export interface CreateBranchInput {
  name: string;
  parentId?: string;
  /** RFC 3339: cria a branch a partir do estado do pai neste instante (PITR). */
  parentTimestamp?: string;
  /** Cria endpoint read_write junto com a branch (recomendado para testes). */
  withEndpoint?: boolean;
  maxCu?: number;
  minCu?: number;
  suspendTimeoutSeconds?: number;
  /** Expira automaticamente (Early Access; ignorado se a API recusar). */
  expiresAt?: string;
}

export function neonCredentials(): NeonCredentials | null {
  const apiKey = (process.env.NEON_API_KEY || "").trim();
  const projectId = (process.env.NEON_PROJECT_ID || "").trim();
  if (!apiKey || !projectId) return null;
  return {
    apiKey,
    projectId,
    orgId: (process.env.NEON_ORG_ID || "").trim() || undefined,
    database: (process.env.QA_NEON_DB || process.env.NEON_DB || "neondb").trim(),
    role: (process.env.QA_NEON_ROLE || process.env.NEON_ROLE || "neondb_owner").trim(),
  };
}

export function requireNeonCredentials(): NeonCredentials {
  const creds = neonCredentials();
  if (!creds) {
    throw new Error(
      "NEON_API_KEY e NEON_PROJECT_ID sao obrigatorios para as Etapas 4 e 5 (branching/PITR). " +
        "Defina-os no .env ou pule essas etapas.",
    );
  }
  return creds;
}

async function request<T>(
  creds: NeonCredentials,
  method: string,
  path: string,
  body?: unknown,
): Promise<T> {
  const url = `${API_BASE}${path}`;
  let lastError: unknown;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const res = await fetch(url, {
        method,
        headers: {
          Authorization: `Bearer ${creds.apiKey}`,
          Accept: "application/json",
          ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(60_000),
      });
      const text = await res.text();
      if (res.ok) return (text ? JSON.parse(text) : {}) as T;

      let message = text.slice(0, 600);
      try {
        const parsed = JSON.parse(text) as { message?: string; code?: string };
        message = parsed.message || parsed.code || message;
      } catch {
        /* corpo nao-JSON */
      }

      // 423 = operacao concorrente; 429/503 = transitorio.
      if ([423, 429, 503].includes(res.status) && attempt < 2) {
        await sleep(1_500 * (attempt + 1));
        continue;
      }
      throw new Error(`Neon API ${method} ${path} -> HTTP ${res.status}: ${message}`);
    } catch (err) {
      lastError = err;
      if (attempt < 2 && (err as { name?: string }).name === "TimeoutError") {
        await sleep(1_000 * (attempt + 1));
        continue;
      }
      throw err;
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

export class NeonApi {
  constructor(private readonly creds: NeonCredentials) {}

  get credentials(): NeonCredentials {
    return this.creds;
  }

  async listBranches(): Promise<NeonBranch[]> {
    const res = await request<{ branches: NeonBranch[] }>(
      this.creds,
      "GET",
      `/projects/${this.creds.projectId}/branches`,
    );
    return res.branches ?? [];
  }

  async getBranch(branchId: string): Promise<NeonBranch> {
    const res = await request<{ branch: NeonBranch }>(
      this.creds,
      "GET",
      `/projects/${this.creds.projectId}/branches/${branchId}`,
    );
    return res.branch;
  }

  async findBranchByName(name: string): Promise<NeonBranch | null> {
    const branches = await this.listBranches();
    return branches.find((b) => b.name === name) ?? null;
  }

  async getDefaultBranch(): Promise<NeonBranch> {
    const branches = await this.listBranches();
    const found = branches.find((b) => b.default) ?? branches[0];
    if (!found) throw new Error("projeto Neon sem branches");
    return found;
  }

  async createBranch(input: CreateBranchInput): Promise<{
    branch: NeonBranch;
    endpoints: NeonEndpoint[];
  }> {
    const endpoint = input.withEndpoint === false
      ? undefined
      : {
          type: "read_write",
          autoscaling_limit_min_cu: input.minCu ?? 0.25,
          autoscaling_limit_max_cu: input.maxCu ?? 0.25,
          ...(input.suspendTimeoutSeconds === undefined
            ? {}
            : { suspend_timeout_seconds: input.suspendTimeoutSeconds }),
        };

    const body: Record<string, unknown> = {
      branch: {
        name: input.name,
        ...(input.parentId ? { parent_id: input.parentId } : {}),
        ...(input.parentTimestamp ? { parent_timestamp: input.parentTimestamp } : {}),
        ...(input.expiresAt ? { expires_at: input.expiresAt } : {}),
      },
    };
    if (endpoint) body.endpoints = [endpoint];

    try {
      return await request<{ branch: NeonBranch; endpoints: NeonEndpoint[] }>(
        this.creds,
        "POST",
        `/projects/${this.creds.projectId}/branches`,
        body,
      );
    } catch (err) {
      // `suspend_timeout_seconds` e `expires_at` dependem do plano. Se a API
      // recusar por causa deles, tenta de novo sem os campos opcionais.
      const message = err instanceof Error ? err.message : String(err);
      const retryable =
        endpoint && /suspend|expires_at|not supported|not available|plan|permitted/i.test(message);
      if (!retryable) throw err;
      const basic = {
        ...body,
        branch: {
          name: input.name,
          ...(input.parentId ? { parent_id: input.parentId } : {}),
          ...(input.parentTimestamp ? { parent_timestamp: input.parentTimestamp } : {}),
        },
        endpoints: [
          {
            type: "read_write",
            autoscaling_limit_min_cu: input.minCu ?? 0.25,
            autoscaling_limit_max_cu: input.maxCu ?? 0.25,
          },
        ],
      };
      return request<{ branch: NeonBranch; endpoints: NeonEndpoint[] }>(
        this.creds,
        "POST",
        `/projects/${this.creds.projectId}/branches`,
        basic,
      );
    }
  }

  async deleteBranch(branchId: string): Promise<void> {
    await request<Record<string, unknown>>(
      this.creds,
      "DELETE",
      `/projects/${this.creds.projectId}/branches/${branchId}`,
    );
  }

  async listEndpoints(branchId?: string): Promise<NeonEndpoint[]> {
    const res = await request<{ endpoints: NeonEndpoint[] }>(
      this.creds,
      "GET",
      `/projects/${this.creds.projectId}/endpoints`,
    );
    const endpoints = res.endpoints ?? [];
    return branchId ? endpoints.filter((e) => e.branch_id === branchId) : endpoints;
  }

  async getEndpoint(endpointId: string): Promise<NeonEndpoint> {
    const res = await request<{ endpoint: NeonEndpoint }>(
      this.creds,
      "GET",
      `/projects/${this.creds.projectId}/endpoints/${endpointId}`,
    );
    return res.endpoint;
  }

  async updateEndpoint(endpointId: string, patch: Partial<NeonEndpoint>): Promise<NeonEndpoint> {
    const res = await request<{ endpoint: NeonEndpoint }>(
      this.creds,
      "PATCH",
      `/projects/${this.creds.projectId}/endpoints/${endpointId}`,
      { endpoint: patch },
    );
    return res.endpoint;
  }

  async waitForBranchReady(branchId: string, timeoutMs = 180_000): Promise<NeonBranch> {
    const deadline = Date.now() + timeoutMs;
    let branch = await this.getBranch(branchId);
    while (Date.now() < deadline) {
      const state = branch.current_state ?? "";
      if (state === "ready" && !branch.pending_state) return branch;
      if (["archived", "deleted"].includes(state)) {
        throw new Error(`branch ${branchId} entrou em estado ${state}`);
      }
      await sleep(2_000);
      branch = await this.getBranch(branchId);
    }
    throw new Error(`timeout esperando branch ${branchId} ficar ready (estado=${branch.current_state})`);
  }

  async waitForEndpoint(
    endpointId: string,
    predicate: (endpoint: NeonEndpoint) => boolean,
    timeoutMs = 120_000,
  ): Promise<NeonEndpoint> {
    const deadline = Date.now() + timeoutMs;
    let endpoint = await this.getEndpoint(endpointId);
    while (Date.now() < deadline) {
      if (predicate(endpoint)) return endpoint;
      await sleep(2_000);
      endpoint = await this.getEndpoint(endpointId);
    }
    throw new Error(
      `timeout esperando endpoint ${endpointId} (estado=${endpoint.current_state}, disabled=${endpoint.disabled})`,
    );
  }

  async getConnectionUri(options: {
    branchId: string;
    pooled: boolean;
    database?: string;
    role?: string;
  }): Promise<string> {
    const params = new URLSearchParams({
      branch_id: options.branchId,
      database_name: options.database ?? this.creds.database,
      role_name: options.role ?? this.creds.role,
      pooled: String(options.pooled),
    });
    const res = await request<{ uri: string }>(
      this.creds,
      "GET",
      `/projects/${this.creds.projectId}/connection_uri?${params.toString()}`,
    );
    if (!res.uri) throw new Error("Neon API nao retornou connection URI");
    return res.uri;
  }

  async consumptionHistory(from: Date, to: Date): Promise<{
    projects: Array<{
      project_id: string;
      periods: Array<{
        consumption: Array<{
          timeframe_start: string;
          timeframe_end: string;
          active_time_seconds?: number;
          compute_time_seconds?: number;
          written_data_bytes?: number;
        }>;
      }>;
    }>;
  }> {
    const params = new URLSearchParams({
      from: from.toISOString(),
      to: to.toISOString(),
      granularity: "hourly",
      project_ids: this.creds.projectId,
      metrics: "compute_time_seconds,active_time_seconds,written_data_bytes",
    });
    if (this.creds.orgId) params.set("org_id", this.creds.orgId);
    return request(
      this.creds,
      "GET",
      `/consumption_history/projects?${params.toString()}`,
    );
  }
}
