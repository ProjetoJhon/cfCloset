import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

// Carrinho no navegador. Guarda APENAS {productId, qty, size} — nunca preço.
// O preço exibido e cobrado vem sempre do servidor (catalog.resolveCart), então
// editar o localStorage não muda quanto o cliente paga.
export interface CartLine {
  productId: string;
  qty: number;
  size: string;
}

interface CartContextValue {
  lines: CartLine[];
  count: number;
  add: (line: CartLine) => void;
  setQty: (productId: string, size: string, qty: number) => void;
  remove: (productId: string, size: string) => void;
  clear: () => void;
  isOpen: boolean;
  openCart: () => void;
  closeCart: () => void;
}

const CartContext = createContext<CartContextValue | null>(null);
const STORAGE_KEY = "cf-closet-cart-v1";

function readStored(): CartLine[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (l): l is CartLine =>
          l && typeof l.productId === "string" && typeof l.qty === "number" && l.qty > 0,
      )
      .map((l) => ({ productId: l.productId, qty: Math.min(l.qty, 20), size: String(l.size ?? "") }));
  } catch {
    return [];
  }
}

export function CartProvider({ children }: { children: ReactNode }) {
  const [lines, setLines] = useState<CartLine[]>(() => readStored());
  const [isOpen, setIsOpen] = useState(false);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(lines));
    } catch {
      // Modo privado / cota cheia: o carrinho continua válido nesta sessão.
    }
  }, [lines]);

  const add = useCallback((line: CartLine) => {
    setLines((prev) => {
      const i = prev.findIndex((l) => l.productId === line.productId && l.size === line.size);
      if (i === -1) return [...prev, { ...line, qty: Math.min(line.qty, 20) }];
      const next = [...prev];
      next[i] = { ...next[i], qty: Math.min(next[i].qty + line.qty, 20) };
      return next;
    });
    setIsOpen(true);
  }, []);

  const setQty = useCallback((productId: string, size: string, qty: number) => {
    setLines((prev) =>
      qty <= 0
        ? prev.filter((l) => !(l.productId === productId && l.size === size))
        : prev.map((l) =>
            l.productId === productId && l.size === size ? { ...l, qty: Math.min(qty, 20) } : l,
          ),
    );
  }, []);

  const remove = useCallback((productId: string, size: string) => {
    setLines((prev) => prev.filter((l) => !(l.productId === productId && l.size === size)));
  }, []);

  const clear = useCallback(() => setLines([]), []);

  const value = useMemo<CartContextValue>(
    () => ({
      lines,
      count: lines.reduce((s, l) => s + l.qty, 0),
      add,
      setQty,
      remove,
      clear,
      isOpen,
      openCart: () => setIsOpen(true),
      closeCart: () => setIsOpen(false),
    }),
    [lines, add, setQty, remove, clear, isOpen],
  );

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

export function useCart(): CartContextValue {
  const ctx = useContext(CartContext);
  if (!ctx) throw new Error("useCart precisa estar dentro de <CartProvider>");
  return ctx;
}
