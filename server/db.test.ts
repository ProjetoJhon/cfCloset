import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NewOrder } from "./db";

const { captured, atomic } = vi.hoisted(() => ({
  captured: [] as { table: unknown; values: any }[],
  atomic: vi.fn(),
}));

vi.mock("./_core/db", () => ({
  db: {
    insert: vi.fn((table: unknown) => ({
      values: (values: unknown) => {
        captured.push({ table, values });
        return { returning: async () => [values] };
      },
    })),
  },
  atomic,
  isUniqueViolation: vi.fn(),
}));

const { createOrder } = await import("./db");

beforeEach(() => {
  captured.length = 0;
  atomic.mockReset();
  atomic.mockImplementation(async (build: (d: unknown) => unknown[]) => {
    const fake = {
      insert: (table: unknown) => ({
        values: (values: unknown) => {
          captured.push({ table, values });
          return {
            returning: async () => (Array.isArray(values) ? values : [values]),
          };
        },
      }),
    };
    return Promise.all(build(fake));
  });
});

function orderInput(): NewOrder {
  return {
    userId: "11111111-1111-4111-8111-111111111111",
    subtotalCents: 25_800,
    shippingCents: 1_990,
    totalCents: 27_790,
    customerName: "Maria",
    customerEmail: "maria@example.com",
    customerPhone: "11999999999",
    shipCep: "01001000",
    shipStreet: "Rua A",
    shipNumber: "10",
    shipComplement: "",
    shipDistrict: "Centro",
    shipCity: "São Paulo",
    shipState: "SP",
    items: [
      {
        productId: "22222222-2222-4222-8222-222222222222",
        name: "Vestido Midi",
        brand: "CF Closet",
        imageUrl: "/vestido.jpg",
        size: "P",
        unitPriceCents: 12_900,
        qty: 2,
      },
    ],
  };
}

describe("createOrder", () => {
  it("grava pedido e itens na mesma transação, com o mesmo id", async () => {
    const input = orderInput();
    const order = await createOrder(input);

    expect(atomic).toHaveBeenCalledTimes(1);
    expect(captured).toHaveLength(2);

    const orderValues = captured[0].values as { id: string };
    const itemValues = captured[1].values as { orderId: string }[];

    expect(order.id).toBe(orderValues.id);
    expect(orderValues.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(itemValues).toHaveLength(1);
    expect(itemValues[0].orderId).toBe(orderValues.id);
    expect(itemValues[0]).toMatchObject({ productId: input.items[0].productId, qty: 2 });
  });
});
