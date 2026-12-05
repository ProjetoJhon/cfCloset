import { useEffect, useState } from "react";
import { Plus, Pencil, Trash2, X, Search, Store } from "lucide-react";
import { trpc } from "@/_core/trpc";
import { AdminShell } from "@/components/admin/AdminShell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { brl, CATEGORY_LABEL, AUDIENCE_LABEL } from "@shared/catalog";
import { cn } from "@/lib/utils";

type ProductRow = {
  id: string;
  slug: string;
  name: string;
  description: string;
  brand: string;
  category: string;
  audience: string;
  priceCents: number;
  compareAtCents: number | null;
  stock: number;
  sizes: string[];
  colors: string[];
  imageUrl: string;
  images: string[];
  isNew: boolean;
  isSale: boolean;
  isActive: boolean;
};

const EMPTY: Omit<ProductRow, "id"> = {
  slug: "",
  name: "",
  description: "",
  brand: "CF Closet",
  category: "roupas",
  audience: "feminino",
  priceCents: 0,
  compareAtCents: null,
  stock: 0,
  sizes: [],
  colors: [],
  imageUrl: "",
  images: [],
  isNew: true,
  isSale: false,
  isActive: true,
};

function slugify(s: string) {
  return s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 70);
}

export default function AdminProducts() {
  const utils = trpc.useUtils();
  const list = trpc.admin.products.useQuery();
  const create = trpc.admin.createProduct.useMutation();
  const update = trpc.admin.updateProduct.useMutation();
  const remove = trpc.admin.deleteProduct.useMutation();
  const removeMany = trpc.admin.deleteProducts.useMutation();

  const [editing, setEditing] = useState<ProductRow | null>(null);
  const [isNew, setIsNew] = useState(false);
  const [form, setForm] = useState<Omit<ProductRow, "id">>(EMPTY);
  const [sizesText, setSizesText] = useState("");
  const [colorsText, setColorsText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [term, setTerm] = useState("");
  const [confirmDelete, setConfirmDelete] = useState<ProductRow | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [confirmBulk, setConfirmBulk] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);

  function openNew() {
    setForm(EMPTY);
    setSizesText("");
    setColorsText("");
    setEditing(null);
    setIsNew(true);
    setError(null);
  }

  function openEdit(p: ProductRow) {
    setForm({ ...p });
    setSizesText(p.sizes.join(", "));
    setColorsText(p.colors.join(", "));
    setEditing(p);
    setIsNew(false);
    setError(null);
  }

  function close() {
    setEditing(null);
    setIsNew(false);
    setError(null);
  }

  async function save() {
    setError(null);
    setBusy(true);
    const payload = {
      ...form,
      slug: form.slug || slugify(form.name),
      category: form.category as "roupas" | "calcados",
      audience: form.audience as "feminino" | "masculino" | "infantil" | "unissex",
      sizes: sizesText.split(",").map((s) => s.trim()).filter(Boolean),
      colors: colorsText.split(",").map((s) => s.trim()).filter(Boolean),
      images: form.images.length > 0 ? form.images : [form.imageUrl],
    };
    try {
      if (isNew) {
        await create.mutateAsync(payload);
      } else if (editing) {
        await update.mutateAsync({ id: editing.id, ...payload });
      }
      await utils.admin.products.invalidate();
      await utils.admin.stats.invalidate();
      close();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não foi possível salvar.");
    } finally {
      setBusy(false);
    }
  }

  async function doDelete() {
    if (!confirmDelete) return;
    try {
      await remove.mutateAsync({ id: confirmDelete.id });
      await utils.admin.products.invalidate();
      await utils.admin.stats.invalidate();
      setSelected((current) => {
        const next = new Set(current);
        next.delete(confirmDelete.id);
        return next;
      });
      setConfirmDelete(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não foi possível excluir.");
    }
  }

  async function doBulkDelete() {
    if (selected.size === 0) return;
    setError(null);
    setBulkBusy(true);
    try {
      await removeMany.mutateAsync({ ids: [...selected] });
      await utils.admin.products.invalidate();
      await utils.admin.stats.invalidate();
      setSelected(new Set());
      setConfirmBulk(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não foi possível excluir os itens.");
    } finally {
      setBulkBusy(false);
    }
  }

  const rows = (list.data ?? []).filter(
    (p) => !term || p.name.toLowerCase().includes(term.toLowerCase()) || p.slug.includes(term.toLowerCase()),
  );

  const allVisibleSelected = rows.length > 0 && rows.every((p) => selected.has(p.id));

  // Se um item deixar de existir (exclusão em outra aba), tira o id da seleção.
  useEffect(() => {
    if (!list.data) return;
    const alive = new Set(list.data.map((p) => p.id));
    setSelected((current) => {
      const next = new Set([...current].filter((id) => alive.has(id)));
      return next.size === current.size ? current : next;
    });
  }, [list.data]);

  function toggleOne(id: string) {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleAllVisible() {
    setSelected((current) => {
      const next = new Set(current);
      if (allVisibleSelected) {
        for (const p of rows) next.delete(p.id);
      } else {
        for (const p of rows) next.add(p.id);
      }
      return next;
    });
  }

  const showForm = isNew || editing !== null;

  return (
    <AdminShell>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl">Produtos</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {list.data?.length ?? 0} itens no catálogo · inserir, editar, excluir e selecionar vários
          </p>
        </div>
        <Button onClick={openNew}>
          <Plus className="mr-2 h-4 w-4" /> Novo produto
        </Button>
      </div>

      <div className="mt-5 flex h-10 max-w-sm items-center border border-border bg-card px-3">
        <Search className="h-4 w-4 text-muted-foreground" />
        <input
          value={term}
          onChange={(e) => setTerm(e.target.value)}
          placeholder="Filtrar por nome ou slug"
          className="w-full bg-transparent px-2 text-sm outline-none"
        />
      </div>

      {selected.size > 0 && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border border-border bg-card px-4 py-3">
          <p className="text-sm">
            <strong>{selected.size}</strong>{" "}
            {selected.size === 1 ? "item selecionado" : "itens selecionados"}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" onClick={() => setSelected(new Set())}>
              Limpar seleção
            </Button>
            <Button variant="destructive" size="sm" onClick={() => setConfirmBulk(true)}>
              <Trash2 className="mr-2 h-4 w-4" /> Excluir selecionados
            </Button>
          </div>
        </div>
      )}

      {error && !showForm && !confirmDelete && !confirmBulk && (
        <p className="mt-4 border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
          {error}
        </p>
      )}

      {list.isLoading ? (
        <p className="py-16 text-center text-sm text-muted-foreground">Carregando catálogo…</p>
      ) : rows.length === 0 ? (
        <div className="mt-6 border border-dashed border-border bg-card px-6 py-16 text-center">
          <p className="font-display text-xl">Nenhum produto {term ? "com esse filtro" : "cadastrado"}</p>
          <p className="mx-auto mt-2 max-w-sm text-sm text-muted-foreground">
            {term ? "Tente outro termo." : "Cadastre a primeira peça para a loja começar a vender."}
          </p>
          {!term && (
            <Button className="mt-5" onClick={openNew}>
              <Plus className="mr-2 h-4 w-4" /> Cadastrar produto
            </Button>
          )}
        </div>
      ) : (
        <div className="mt-6 overflow-x-auto border border-border bg-card">
          <table className="w-full min-w-[820px] text-sm">
            <thead>
              <tr className="border-b border-border text-left text-[0.625rem] tracking-[0.14em] text-muted-foreground uppercase">
                <th className="w-10 px-4 py-3">
                  <input
                    type="checkbox"
                    checked={allVisibleSelected}
                    onChange={toggleAllVisible}
                    aria-label="Selecionar todos os itens visíveis"
                    className="h-4 w-4 accent-[var(--primary)]"
                  />
                </th>
                <th className="px-4 py-3 font-medium">Produto</th>
                <th className="px-4 py-3 font-medium">Categoria</th>
                <th className="px-4 py-3 font-medium">Preço</th>
                <th className="px-4 py-3 font-medium">Estoque</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3 text-right font-medium">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {rows.map((p) => (
                <tr
                  key={p.id}
                  className={cn("hover:bg-secondary/40", selected.has(p.id) && "bg-secondary/60")}
                >
                  <td className="px-4 py-3">
                    <input
                      type="checkbox"
                      checked={selected.has(p.id)}
                      onChange={() => toggleOne(p.id)}
                      aria-label={`Selecionar ${p.name}`}
                      className="h-4 w-4 accent-[var(--primary)]"
                    />
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-3">
                      <img src={p.imageUrl} alt="" className="h-12 w-10 shrink-0 object-cover" />
                      <div className="min-w-0">
                        <button
                          type="button"
                          onClick={() => openEdit(p)}
                          className="block max-w-full truncate text-left font-medium hover:text-accent-strong"
                          title="Editar este produto"
                        >
                          {p.name}
                        </button>
                        <p className="truncate font-mono text-[0.625rem] text-muted-foreground">{p.slug}</p>
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-3 text-xs text-muted-foreground">
                    {CATEGORY_LABEL[p.category]} · {AUDIENCE_LABEL[p.audience]}
                  </td>
                  <td className="px-4 py-3">
                    <p>{brl(p.priceCents)}</p>
                    {p.compareAtCents && (
                      <p className="text-[0.625rem] text-muted-foreground line-through">{brl(p.compareAtCents)}</p>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <span className={cn(p.stock === 0 ? "text-destructive" : p.stock <= 3 ? "text-accent-strong" : "")}>
                      {p.stock}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap gap-1">
                      {!p.isActive && <span className="border border-border px-1.5 py-0.5 text-[0.5625rem] uppercase">Inativo</span>}
                      {p.isNew && <span className="border border-accent/50 px-1.5 py-0.5 text-[0.5625rem] text-accent-strong uppercase">Novo</span>}
                      {p.isSale && <span className="border border-destructive/40 px-1.5 py-0.5 text-[0.5625rem] text-destructive uppercase">Promo</span>}
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex justify-end gap-1">
                      <a
                        href={`/produto/${p.slug}`}
                        target="_blank"
                        rel="noreferrer"
                        className="p-2 hover:text-accent-strong"
                        aria-label="Ver na loja"
                        title="Ver na loja"
                      >
                        <Store className="h-4 w-4" />
                      </a>
                      <button onClick={() => openEdit(p)} className="p-2 hover:text-accent-strong" aria-label="Editar">
                        <Pencil className="h-4 w-4" />
                      </button>
                      <button onClick={() => setConfirmDelete(p)} className="p-2 hover:text-destructive" aria-label="Excluir">
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Modal de formulário */}
      {showForm && (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-foreground/40 p-4">
          <div className="my-8 w-full max-w-2xl border border-border bg-background">
            <div className="flex items-center justify-between border-b border-border px-5 py-4">
              <h2 className="font-display text-xl">{isNew ? "Novo produto" : "Editar produto"}</h2>
              <button onClick={close} aria-label="Fechar">
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="max-h-[70vh] space-y-4 overflow-y-auto px-5 py-5">
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5 sm:col-span-2">
                  <Label>Nome</Label>
                  <Input
                    value={form.name}
                    onChange={(e) => {
                      const name = e.target.value;
                      setForm((f) => ({ ...f, name, slug: isNew ? slugify(name) : f.slug }));
                    }}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>Slug (URL)</Label>
                  <Input value={form.slug} onChange={(e) => setForm((f) => ({ ...f, slug: e.target.value }))} />
                </div>
                <div className="space-y-1.5">
                  <Label>Marca</Label>
                  <Input value={form.brand} onChange={(e) => setForm((f) => ({ ...f, brand: e.target.value }))} />
                </div>
                <div className="space-y-1.5">
                  <Label>Categoria</Label>
                  <select
                    value={form.category}
                    onChange={(e) => setForm((f) => ({ ...f, category: e.target.value }))}
                    className="h-9 w-full border border-border bg-card px-3 text-sm"
                  >
                    <option value="roupas">Roupas</option>
                    <option value="calcados">Calçados</option>
                  </select>
                </div>
                <div className="space-y-1.5">
                  <Label>Público</Label>
                  <select
                    value={form.audience}
                    onChange={(e) =>
                      setForm((f) => ({
                        ...f,
                        audience: e.target.value as "feminino" | "masculino" | "infantil" | "unissex",
                      }))
                    }
                    className="h-9 w-full border border-border bg-card px-3 text-sm"
                  >
                    <option value="feminino">Feminino</option>
                    <option value="masculino">Masculino</option>
                    <option value="infantil">Infantil</option>
                    <option value="unissex">Unissex</option>
                  </select>
                </div>
                <div className="space-y-1.5">
                  <Label>Preço (R$)</Label>
                  <Input
                    type="number"
                    step="0.01"
                    value={(form.priceCents / 100).toString()}
                    onChange={(e) => setForm((f) => ({ ...f, priceCents: Math.round(Number(e.target.value) * 100) }))}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>Preço "de" (opcional)</Label>
                  <Input
                    type="number"
                    step="0.01"
                    value={form.compareAtCents ? (form.compareAtCents / 100).toString() : ""}
                    onChange={(e) =>
                      setForm((f) => ({
                        ...f,
                        compareAtCents: e.target.value ? Math.round(Number(e.target.value) * 100) : null,
                      }))
                    }
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>Estoque</Label>
                  <Input
                    type="number"
                    value={form.stock}
                    onChange={(e) => setForm((f) => ({ ...f, stock: Number(e.target.value) }))}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>Tamanhos (separados por vírgula)</Label>
                  <Input value={sizesText} onChange={(e) => setSizesText(e.target.value)} placeholder="P, M, G" />
                </div>
                <div className="space-y-1.5">
                  <Label>Cores (separadas por vírgula)</Label>
                  <Input value={colorsText} onChange={(e) => setColorsText(e.target.value)} placeholder="Preto, Off-white" />
                </div>
                <div className="space-y-1.5 sm:col-span-2">
                  <Label>Imagem principal (URL)</Label>
                  <Input
                    value={form.imageUrl}
                    onChange={(e) => setForm((f) => ({ ...f, imageUrl: e.target.value }))}
                    placeholder="/products/arquivo.jpg"
                  />
                  {form.imageUrl && (
                    <img src={form.imageUrl} alt="" className="mt-2 h-24 w-20 object-cover" />
                  )}
                </div>
                <div className="space-y-1.5 sm:col-span-2">
                  <Label>Descrição</Label>
                  <textarea
                    value={form.description}
                    onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
                    rows={4}
                    className="w-full border border-border bg-card px-3 py-2 text-sm outline-none"
                  />
                </div>
              </div>

              <div className="flex flex-wrap gap-4 border-t border-border pt-4">
                {[
                  { key: "isActive" as const, label: "Ativo na loja" },
                  { key: "isNew" as const, label: "Selo Novo" },
                  { key: "isSale" as const, label: "Selo Promoção" },
                ].map((c) => (
                  <label key={c.key} className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={form[c.key]}
                      onChange={(e) => setForm((f) => ({ ...f, [c.key]: e.target.checked }))}
                      className="h-4 w-4 accent-[var(--primary)]"
                    />
                    {c.label}
                  </label>
                ))}
              </div>

              {error && <p className="border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">{error}</p>}
            </div>

            <div className="flex justify-end gap-2 border-t border-border px-5 py-4">
              <Button variant="outline" onClick={close}>Cancelar</Button>
              <Button onClick={() => void save()} disabled={busy || !form.name || !form.imageUrl}>
                {busy ? "Salvando…" : isNew ? "Criar produto" : "Salvar alterações"}
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Confirmação de exclusão */}
      {confirmDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-foreground/40 p-4">
          <div className="w-full max-w-sm border border-border bg-background p-6">
            <h2 className="font-display text-xl">Excluir produto?</h2>
            <p className="mt-2 text-sm text-muted-foreground">
              “{confirmDelete.name}” sai do catálogo. Pedidos antigos mantêm o registro da peça.
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <Button variant="outline" onClick={() => setConfirmDelete(null)}>Cancelar</Button>
              <Button variant="destructive" onClick={() => void doDelete()}>Excluir</Button>
            </div>
          </div>
        </div>
      )}
      {/* Confirmação de exclusão em lote */}
      {confirmBulk && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-foreground/40 p-4">
          <div className="w-full max-w-sm border border-border bg-background p-6">
            <h2 className="font-display text-xl">
              Excluir {selected.size} {selected.size === 1 ? "item" : "itens"}?
            </h2>
            <p className="mt-2 text-sm text-muted-foreground">
              Os itens selecionados saem do catálogo. Pedidos antigos mantêm o registro das peças.
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <Button variant="outline" onClick={() => setConfirmBulk(false)} disabled={bulkBusy}>
                Cancelar
              </Button>
              <Button variant="destructive" onClick={() => void doBulkDelete()} disabled={bulkBusy}>
                {bulkBusy ? "Excluindo…" : "Excluir selecionados"}
              </Button>
            </div>
          </div>
        </div>
      )}
    </AdminShell>
  );
}
