import { useEffect, useRef, useState, type ChangeEvent, type DragEvent } from "react";
import { Plus, Pencil, Trash2, X, Search, Store, ImagePlus, Upload, LoaderCircle, Check } from "lucide-react";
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
  const requestImageUpload = trpc.files.uploadUrl.useMutation();
  const commitImageUpload = trpc.files.commit.useMutation();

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
  const [pendingImages, setPendingImages] = useState<{ id: string; src: string; name: string }[]>([]);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [imageProgress, setImageProgress] = useState({ done: 0, total: 0 });
  const imageInputRef = useRef<HTMLInputElement>(null);
  const objectUrls = useRef(new Set<string>());

  useEffect(() => {
    return () => {
      for (const url of objectUrls.current) URL.revokeObjectURL(url);
      objectUrls.current.clear();
    };
  }, []);

  const productImages = form.images.length > 0 ? form.images : form.imageUrl ? [form.imageUrl] : [];

  function openNew() {
    setForm(EMPTY);
    setSizesText("");
    setColorsText("");
    setEditing(null);
    setIsNew(true);
    setError(null);
    setPendingImages([]);
  }

  function openEdit(p: ProductRow) {
    setForm({ ...p });
    setSizesText(p.sizes.join(", "));
    setColorsText(p.colors.join(", "));
    setEditing(p);
    setIsNew(false);
    setError(null);
    setPendingImages([]);
  }

  function close() {
    setEditing(null);
    setIsNew(false);
    setError(null);
    setPendingImages([]);
  }

  function removePendingImage(id: string) {
    setPendingImages((current) => {
      const image = current.find((item) => item.id === id);
      if (image) {
        URL.revokeObjectURL(image.src);
        objectUrls.current.delete(image.src);
      }
      return current.filter((item) => item.id !== id);
    });
  }

  async function uploadProductImages(files: File[]) {
    if (uploadingImage) return;
    if (files.length === 0) return;
    const capacity = 8 - productImages.length;
    if (capacity <= 0) {
      setError("Este produto já tem o limite de 8 fotos.");
      return;
    }
    if (files.length > capacity) {
      setError(`Você pode adicionar mais ${capacity} ${capacity === 1 ? "foto" : "fotos"} (limite de 8 por produto).`);
      return;
    }
    const supportedTypes = ["image/jpeg", "image/png", "image/webp", "image/avif"];
    const unsupported = files.find((file) => !supportedTypes.includes(file.type));
    if (unsupported) {
      setError(`“${unsupported.name}” não está em um formato aceito. Use JPG, PNG, WEBP ou AVIF.`);
      return;
    }
    const tooLarge = files.find((file) => file.size > 8 * 1024 * 1024);
    if (tooLarge) {
      setError(`“${tooLarge.name}” excede o limite de 8 MB.`);
      return;
    }

    setError(null);
    const queued = files.map((file) => {
      const src = URL.createObjectURL(file);
      objectUrls.current.add(src);
      return { id: crypto.randomUUID(), src, name: file.name };
    });
    setPendingImages((current) => [...current, ...queued]);
    setUploadingImage(true);
    setImageProgress({ done: 0, total: files.length });
    const failures: string[] = [];
    for (const [index, file] of files.entries()) {
      const preview = queued[index];
      try {
        const { key, uploadUrl, publicPath } = await requestImageUpload.mutateAsync({ name: file.name, contentType: file.type });
        const response = await fetch(uploadUrl, { method: "PUT", headers: { "Content-Type": file.type }, body: file });
        if (!response.ok) throw new Error("O envio não foi concluído.");
        await commitImageUpload.mutateAsync({ key, name: file.name });
        setForm((current) => {
          const currentImages = current.images.length > 0 ? current.images : current.imageUrl ? [current.imageUrl] : [];
          const images = [...currentImages, publicPath];
          return { ...current, imageUrl: current.imageUrl || publicPath, images };
        });
      } catch {
        failures.push(file.name);
      } finally {
        removePendingImage(preview.id);
        setImageProgress({ done: index + 1, total: files.length });
      }
    }
    if (failures.length > 0) {
      setError(`Não foi possível enviar ${failures.length === 1 ? "a foto" : "algumas fotos"}: ${failures.join(", ")}. Tente novamente.`);
    }
    setUploadingImage(false);
  }

  function setPrimaryImage(url: string) {
    setForm((current) => {
      const currentImages = current.images.length > 0 ? current.images : current.imageUrl ? [current.imageUrl] : [];
      return { ...current, imageUrl: url, images: [url, ...currentImages.filter((image) => image !== url)] };
    });
  }

  function removeProductImage(url: string) {
    setForm((current) => {
      const currentImages = current.images.length > 0 ? current.images : current.imageUrl ? [current.imageUrl] : [];
      const images = currentImages.filter((image) => image !== url);
      return { ...current, imageUrl: images[0] ?? "", images };
    });
  }

  function onImagesSelected(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    void uploadProductImages(files);
  }

  function onImagesDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    void uploadProductImages(Array.from(event.dataTransfer.files));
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
          <div className="my-4 flex max-h-[calc(100vh-2rem)] w-full max-w-5xl flex-col border border-border bg-background shadow-2xl sm:my-8 sm:max-h-[calc(100vh-4rem)]">
            <div className="flex items-center justify-between border-b border-border px-5 py-4 sm:px-7">
              <div>
                <h2 className="font-display text-2xl">{isNew ? "Adicionar produto" : "Editar produto"}</h2>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Preencha as informações e envie uma imagem para publicar na loja.
                </p>
              </div>
              <button onClick={close} aria-label="Fechar" disabled={busy || uploadingImage}>
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-5 py-5 sm:px-7 sm:py-6">
              {error && (
                <p role="alert" className="mb-5 border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
                  {error}
                </p>
              )}
              <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_18rem]">
                <div className="space-y-6">
                  <section className="space-y-4">
                    <div>
                      <h3 className="text-sm font-semibold">Informações do produto</h3>
                      <p className="mt-0.5 text-xs text-muted-foreground">Nome, categoria e identificação na loja.</p>
                    </div>
                    <div className="grid gap-4 sm:grid-cols-2">
                      <div className="space-y-1.5 sm:col-span-2">
                        <Label>Nome do produto *</Label>
                        <Input
                          autoFocus
                          value={form.name}
                          onChange={(e) => {
                            const name = e.target.value;
                            setForm((f) => ({ ...f, name, slug: isNew ? slugify(name) : f.slug }));
                          }}
                          placeholder="Ex.: Vestido midi floral"
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label>Endereço do produto</Label>
                        <Input value={form.slug} onChange={(e) => setForm((f) => ({ ...f, slug: e.target.value }))} />
                        <p className="text-[0.6875rem] text-muted-foreground">Gerado pelo nome; você pode editar.</p>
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
                          className="h-10 w-full border border-border bg-card px-3 text-sm"
                        >
                          <option value="roupas">Roupas</option>
                          <option value="calcados">Calçados</option>
                        </select>
                      </div>
                      <div className="space-y-1.5">
                        <Label>Público</Label>
                        <select
                          value={form.audience}
                          onChange={(e) => setForm((f) => ({ ...f, audience: e.target.value as "feminino" | "masculino" | "infantil" | "unissex" }))}
                          className="h-10 w-full border border-border bg-card px-3 text-sm"
                        >
                          <option value="feminino">Feminino</option>
                          <option value="masculino">Masculino</option>
                          <option value="infantil">Infantil</option>
                          <option value="unissex">Unissex</option>
                        </select>
                      </div>
                    </div>
                  </section>

                  <section className="space-y-4 border-t border-border pt-5">
                    <div>
                      <h3 className="text-sm font-semibold">Preço e estoque</h3>
                      <p className="mt-0.5 text-xs text-muted-foreground">Informe valores em reais e unidades disponíveis.</p>
                    </div>
                    <div className="grid gap-4 sm:grid-cols-3">
                      <div className="space-y-1.5">
                        <Label>Preço (R$) *</Label>
                        <Input type="number" min="0.01" step="0.01" value={(form.priceCents / 100).toString()} onChange={(e) => setForm((f) => ({ ...f, priceCents: Math.round(Number(e.target.value) * 100) }))} />
                      </div>
                      <div className="space-y-1.5">
                        <Label>Preço promocional anterior</Label>
                        <Input type="number" min="0.01" step="0.01" value={form.compareAtCents ? (form.compareAtCents / 100).toString() : ""} onChange={(e) => setForm((f) => ({ ...f, compareAtCents: e.target.value ? Math.round(Number(e.target.value) * 100) : null }))} placeholder="Opcional" />
                      </div>
                      <div className="space-y-1.5">
                        <Label>Estoque *</Label>
                        <Input type="number" min="0" step="1" value={form.stock} onChange={(e) => setForm((f) => ({ ...f, stock: Number(e.target.value) }))} />
                      </div>
                    </div>
                  </section>

                  <section className="space-y-4 border-t border-border pt-5">
                    <div>
                      <h3 className="text-sm font-semibold">Variações e descrição</h3>
                      <p className="mt-0.5 text-xs text-muted-foreground">Ajude a cliente a encontrar a peça certa.</p>
                    </div>
                    <div className="grid gap-4 sm:grid-cols-2">
                      <div className="space-y-1.5">
                        <Label>Tamanhos</Label>
                        <Input value={sizesText} onChange={(e) => setSizesText(e.target.value)} placeholder="P, M, G" />
                      </div>
                      <div className="space-y-1.5">
                        <Label>Cores</Label>
                        <Input value={colorsText} onChange={(e) => setColorsText(e.target.value)} placeholder="Preto, off-white" />
                      </div>
                      <div className="space-y-1.5 sm:col-span-2">
                        <Label>Descrição</Label>
                        <textarea value={form.description} onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))} rows={4} placeholder="Descreva o material, o caimento e os detalhes da peça." className="w-full border border-border bg-card px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring" />
                      </div>
                    </div>
                  </section>

                  <section className="flex flex-wrap gap-x-6 gap-y-3 border-t border-border pt-5">
                    {[
                      { key: "isActive" as const, label: "Ativo na loja" },
                      { key: "isNew" as const, label: "Selo Novo" },
                      { key: "isSale" as const, label: "Selo Promoção" },
                    ].map((c) => (
                      <label key={c.key} className="flex items-center gap-2 text-sm">
                        <input type="checkbox" checked={form[c.key]} onChange={(e) => setForm((f) => ({ ...f, [c.key]: e.target.checked }))} className="h-4 w-4 accent-[var(--primary)]" />
                        {c.label}
                      </label>
                    ))}
                  </section>
                </div>

                <aside className="space-y-4 lg:border-l lg:border-border lg:pl-6">
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-sm font-semibold">Fotos do produto *</h3>
                      <span className="text-xs text-muted-foreground">{productImages.length}/8</span>
                    </div>
                    <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
                      Adicione até 8 fotos. A foto principal aparece primeiro no catálogo.
                    </p>
                  </div>
                  <input ref={imageInputRef} type="file" multiple accept="image/jpeg,image/png,image/webp,image/avif" onChange={onImagesSelected} className="sr-only" aria-label="Escolher fotos do produto" />
                  <div
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={onImagesDrop}
                    onClick={() => !uploadingImage && imageInputRef.current?.click()}
                    onKeyDown={(e) => {
                      if ((e.key === "Enter" || e.key === " ") && !uploadingImage) imageInputRef.current?.click();
                    }}
                    role="button"
                    tabIndex={uploadingImage ? -1 : 0}
                    aria-label="Adicionar fotos do produto"
                    className={cn(
                      "flex min-h-32 flex-col items-center justify-center gap-2 border border-dashed border-border bg-secondary/40 px-4 py-5 text-center transition-colors",
                      !uploadingImage && "cursor-pointer hover:border-accent-strong hover:bg-secondary/70",
                    )}
                  >
                    {uploadingImage ? (
                      <>
                        <LoaderCircle className="h-6 w-6 animate-spin text-accent-strong" />
                        <span className="text-sm font-medium">Enviando foto {imageProgress.done + 1} de {imageProgress.total}…</span>
                      </>
                    ) : (
                      <>
                        <ImagePlus className="h-7 w-7 text-accent-strong" />
                        <span className="text-sm font-medium text-foreground">Arraste as fotos até aqui</span>
                        <span className="text-xs text-muted-foreground">ou clique para procurar no dispositivo</span>
                      </>
                    )}
                  </div>
                  <Button type="button" variant="outline" className="w-full" onClick={() => imageInputRef.current?.click()} disabled={uploadingImage || productImages.length >= 8}>
                    {uploadingImage ? <LoaderCircle className="mr-2 h-4 w-4 animate-spin" /> : <Upload className="mr-2 h-4 w-4" />}
                    {productImages.length > 0 ? "Adicionar mais fotos" : "Escolher fotos"}
                  </Button>
                  <p className="text-center text-[0.6875rem] leading-relaxed text-muted-foreground">JPG, PNG, WEBP ou AVIF · até 8 MB por foto</p>
                  {(productImages.length > 0 || pendingImages.length > 0) && (
                    <div className="grid grid-cols-2 gap-3">
                      {productImages.map((url, index) => (
                        <div key={`${url}-${index}`} className="group relative overflow-hidden border border-border bg-card">
                          <button type="button" onClick={() => setPrimaryImage(url)} disabled={uploadingImage} className="block w-full text-left disabled:cursor-default">
                            <div className="relative aspect-[4/5] bg-secondary">
                              <img src={url} alt={`Foto ${index + 1} do produto`} className="h-full w-full object-cover" />
                              {form.imageUrl === url && (
                                <span className="absolute top-2 left-2 bg-primary px-2 py-1 text-[0.625rem] font-medium text-primary-foreground">Principal</span>
                              )}
                            </div>
                            <span className="block truncate px-2 py-2 text-center text-[0.6875rem] text-muted-foreground">
                              {form.imageUrl === url ? "Foto de capa" : "Usar como capa"}
                            </span>
                          </button>
                          <button
                            type="button"
                            onClick={() => removeProductImage(url)}
                            disabled={uploadingImage}
                            aria-label={`Remover foto ${index + 1}`}
                            title="Remover foto"
                            className="absolute top-2 right-2 flex h-7 w-7 items-center justify-center bg-background/90 text-foreground shadow transition-colors hover:bg-destructive hover:text-destructive-foreground disabled:hidden"
                          >
                            <X className="h-4 w-4" />
                          </button>
                        </div>
                      ))}
                      {pendingImages.map((image) => (
                        <div key={image.id} className="relative aspect-[4/5] overflow-hidden border border-border bg-secondary">
                          <img src={image.src} alt={`Enviando ${image.name}`} className="h-full w-full object-cover opacity-60" />
                          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-foreground/35 text-white">
                            <LoaderCircle className="h-6 w-6 animate-spin" />
                            <span className="max-w-full truncate px-2 text-[0.6875rem]">{image.name}</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                  {form.imageUrl && !uploadingImage && <p className="flex items-center justify-center gap-1.5 text-xs text-emerald-700"><Check className="h-3.5 w-3.5" /> Fotos prontas para salvar</p>}
                </aside>
              </div>
            </div>

            <div className="flex flex-wrap justify-end gap-2 border-t border-border px-5 py-4 sm:px-7">
              <Button variant="outline" onClick={close} disabled={busy || uploadingImage}>Cancelar</Button>
              <Button onClick={() => void save()} disabled={busy || uploadingImage || !form.name || !form.imageUrl || form.priceCents <= 0}>
                {busy ? "Salvando…" : isNew ? "Adicionar produto" : "Salvar alterações"}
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
