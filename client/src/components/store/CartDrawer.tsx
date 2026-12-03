import { Link } from "wouter";
import { X, Minus, Plus, ShoppingBag, Trash2 } from "lucide-react";
import { useCart } from "@/lib/cart";
import { trpc } from "@/_core/trpc";
import { brl } from "@shared/catalog";
import { Button } from "@/components/ui/button";

export function CartDrawer() {
  const { lines, isOpen, closeCart, setQty, remove } = useCart();

  const cartQuery = trpc.catalog.resolveCart.useQuery(
    { items: lines.map((l) => ({ productId: l.productId, qty: l.qty, size: l.size })) },
    { enabled: isOpen && lines.length > 0 },
  );

  const data = cartQuery.data;
  const resolved = data?.lines ?? [];

  return (
    <>
      {isOpen && (
        <div className="fixed inset-0 z-50">
          <div className="absolute inset-0 bg-foreground/40" onClick={closeCart} />
          <aside className="absolute inset-y-0 right-0 flex w-full max-w-md flex-col bg-background shadow-2xl">
            <div className="flex h-16 items-center justify-between border-b border-border px-5">
              <h2 className="font-display text-xl">Sua sacola</h2>
              <button onClick={closeCart} aria-label="Fechar carrinho">
                <X className="h-5 w-5" />
              </button>
            </div>

            {lines.length === 0 ? (
              <div className="flex flex-1 flex-col items-center justify-center gap-4 px-8 text-center">
                <ShoppingBag className="h-10 w-10 text-muted-foreground" strokeWidth={1.25} />
                <div>
                  <p className="font-display text-lg">Sua sacola está vazia</p>
                  <p className="mt-1 text-sm text-muted-foreground">
                    Escolha uma peça nas novidades ou nas promoções para começar.
                  </p>
                </div>
                <Button asChild onClick={closeCart}>
                  <Link to="/categoria/novidades">Ver novidades</Link>
                </Button>
              </div>
            ) : (
              <>
                <div className="flex-1 overflow-y-auto px-5 py-4">
                  {cartQuery.isLoading && (
                    <p className="py-8 text-center text-sm text-muted-foreground">Carregando…</p>
                  )}
                  <ul className="divide-y divide-border">
                    {resolved.map((l) => (
                      <li key={`${l.productId}-${l.size}`} className="flex gap-3 py-4">
                        <Link to={`/produto/${l.slug}`} onClick={closeCart} className="shrink-0">
                          <img
                            src={l.imageUrl}
                            alt={l.name}
                            className="h-24 w-20 object-cover"
                          />
                        </Link>
                        <div className="flex min-w-0 flex-1 flex-col">
                          <p className="text-[0.625rem] tracking-[0.14em] text-muted-foreground uppercase">
                            {l.brand}
                          </p>
                          <Link
                            to={`/produto/${l.slug}`}
                            onClick={closeCart}
                            className="line-clamp-2 text-sm font-medium hover:text-accent-strong"
                          >
                            {l.name}
                          </Link>
                          {l.size && (
                            <p className="mt-0.5 text-xs text-muted-foreground">Tam. {l.size}</p>
                          )}
                          <div className="mt-auto flex items-center justify-between pt-2">
                            <div className="flex items-center border border-border">
                              <button
                                className="px-2 py-1"
                                onClick={() => setQty(l.productId, l.size, l.qty - 1)}
                                aria-label="Diminuir quantidade"
                              >
                                <Minus className="h-3 w-3" />
                              </button>
                              <span className="min-w-7 text-center text-xs">{l.qty}</span>
                              <button
                                className="px-2 py-1"
                                onClick={() => setQty(l.productId, l.size, l.qty + 1)}
                                aria-label="Aumentar quantidade"
                              >
                                <Plus className="h-3 w-3" />
                              </button>
                            </div>
                            <span className="text-sm font-semibold">{brl(l.lineTotalCents)}</span>
                          </div>
                        </div>
                        <button
                          onClick={() => remove(l.productId, l.size)}
                          className="self-start p-1 text-muted-foreground hover:text-destructive"
                          aria-label={`Remover ${l.name}`}
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="border-t border-border px-5 py-4">
                  <div className="flex justify-between text-sm">
                    <span className="text-muted-foreground">Subtotal</span>
                    <span className="font-semibold">{brl(data?.subtotalCents ?? 0)}</span>
                  </div>
                  <div className="mt-1 flex justify-between text-sm">
                    <span className="text-muted-foreground">Frete</span>
                    <span>
                      {data && data.shippingCents === 0 ? (
                        <span className="text-accent-strong">Grátis</span>
                      ) : (
                        brl(data?.shippingCents ?? 0)
                      )}
                    </span>
                  </div>
                  <div className="mt-3 flex justify-between border-t border-border pt-3 text-base">
                    <span>Total</span>
                    <span className="font-semibold">{brl(data?.totalCents ?? 0)}</span>
                  </div>
                  <Button asChild className="mt-4 w-full" size="lg" onClick={closeCart}>
                    <Link to="/checkout">Finalizar compra</Link>
                  </Button>
                  <button
                    onClick={closeCart}
                    className="mt-2 w-full py-2 text-xs text-muted-foreground underline"
                  >
                    Continuar comprando
                  </button>
                </div>
              </>
            )}
          </aside>
        </div>
      )}
    </>
  );
}
