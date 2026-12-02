import { trpc } from "@/_core/trpc";
import { useAuth } from "@/_core/useAuth";
import { AdminShell } from "@/components/admin/AdminShell";
import { cn } from "@/lib/utils";

const ROLES = [
  { value: "user", label: "Cliente" },
  { value: "admin", label: "Admin" },
  { value: "master", label: "Master" },
] as const;

export default function AdminUsers() {
  const { user } = useAuth();
  const utils = trpc.useUtils();
  const list = trpc.admin.users.useQuery();
  const setRole = trpc.admin.setUserRole.useMutation();

  async function change(id: string, role: (typeof ROLES)[number]["value"]) {
    await setRole.mutateAsync({ id, role });
    await utils.admin.users.invalidate();
  }

  return (
    <AdminShell>
      <h1 className="font-display text-3xl">Usuários</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        {list.data?.length ?? 0} contas · só o master altera papéis
      </p>

      <div className="mt-5 border border-border bg-card p-4 text-xs leading-relaxed text-muted-foreground">
        <p><strong className="text-foreground">Cliente</strong> — compra e vê os próprios pedidos.</p>
        <p className="mt-1"><strong className="text-foreground">Admin</strong> — insere, edita e exclui produtos; vê e atualiza todos os pedidos.</p>
        <p className="mt-1"><strong className="text-foreground">Master</strong> — todos os privilégios, incluindo mudar o papel de qualquer conta.</p>
      </div>

      {list.isLoading ? (
        <p className="py-16 text-center text-sm text-muted-foreground">Carregando usuários…</p>
      ) : !list.data || list.data.length === 0 ? (
        <div className="mt-6 border border-dashed border-border bg-card px-6 py-16 text-center">
          <p className="font-display text-xl">Nenhuma conta ainda</p>
          <p className="mx-auto mt-2 max-w-sm text-sm text-muted-foreground">
            As contas aparecem aqui quando alguém se cadastra na loja.
          </p>
        </div>
      ) : (
        <div className="mt-6 overflow-x-auto border border-border bg-card">
          <table className="w-full min-w-[560px] text-sm">
            <thead>
              <tr className="border-b border-border text-left text-[0.625rem] tracking-[0.14em] text-muted-foreground uppercase">
                <th className="px-4 py-3 font-medium">Conta</th>
                <th className="px-4 py-3 font-medium">Desde</th>
                <th className="px-4 py-3 font-medium">Papel</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {list.data.map((u) => (
                <tr key={u.id} className="hover:bg-secondary/40">
                  <td className="px-4 py-3">
                    <p className="font-medium">{u.name ?? "—"}</p>
                    <p className="text-xs text-muted-foreground">{u.email}</p>
                  </td>
                  <td className="px-4 py-3 text-xs text-muted-foreground">
                    {new Date(u.createdAt).toLocaleDateString("pt-BR")}
                  </td>
                  <td className="px-4 py-3">
                    {u.id === user?.id ? (
                      <span className="text-xs text-muted-foreground">você · {u.role}</span>
                    ) : (
                      <div className="flex flex-wrap gap-1.5">
                        {ROLES.map((r) => (
                          <button
                            key={r.value}
                            onClick={() => void change(u.id, r.value)}
                            disabled={u.role === r.value || setRole.isPending}
                            className={cn(
                              "border px-2.5 py-1 text-[0.6875rem] transition-colors",
                              u.role === r.value
                                ? "border-foreground bg-foreground text-background"
                                : "border-border hover:border-foreground/50",
                            )}
                          >
                            {r.label}
                          </button>
                        ))}
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </AdminShell>
  );
}
