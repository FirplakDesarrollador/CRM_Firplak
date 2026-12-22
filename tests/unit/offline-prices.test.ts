import { describe, expect, it } from "vitest";
import {
  channelBook,
  defaultBook,
  marketCurrency,
  marketOf,
  priceFor,
  priceIndex,
  type PricedAccount,
} from "@/lib/offline/prices";
import type { OfflineBook } from "@/lib/offline/types";

const books: OfflineBook[] = [
  { id: "book-client-1", name: "Lista Especial Constructora", market: "Nacional", channel: null, currency: "COP", is_client_list: true },
  { id: "book-const", name: "Lista Constructores", market: "Nacional", channel: "Canal Constructores", currency: "COP", is_client_list: false },
  { id: "book-gen", name: "Lista General Nacional", market: "Nacional", channel: null, currency: "COP", is_client_list: false },
  { id: "book-intl", name: "Exportación USD", market: "Internacional", channel: "Canal Distribución", currency: "USD", is_client_list: false },
];

const index = priceIndex([
  ["book-client-1", "prod-a", 90000],
  ["book-const", "prod-a", 100000],
  ["book-const", "prod-b", 120000],
  ["book-gen", "prod-c", 150000],
  ["book-intl", "prod-a", 45],
]);

describe("offline/prices.ts — resolución de listas de precios y fallback por canal", () => {
  it("normaliza mercado y moneda por defecto", () => {
    expect(marketOf("Internacional")).toBe("Internacional");
    expect(marketOf("Nacional")).toBe("Nacional");
    expect(marketOf(null)).toBe("Nacional");
    expect(marketCurrency("Internacional")).toBe("USD");
    expect(marketCurrency(undefined)).toBe("COP");
  });

  it("prioriza la lista propia del cliente y hace fallback a la lista de su canal si falta el producto", () => {
    const account: PricedAccount = {
      market: "Nacional",
      industry: "Canal Constructores",
      price_book_id: "book-client-1",
    };

    const ownPrice = priceFor(account, "prod-a", books, index);
    expect(ownPrice?.unit_price).toBe(90000);
    expect(ownPrice?.source).toBe("lista");
    expect(ownPrice?.book.id).toBe("book-client-1");

    const channelFallback = priceFor(account, "prod-b", books, index);
    expect(channelFallback?.unit_price).toBe(120000);
    expect(channelFallback?.source).toBe("canal");
    expect(channelFallback?.book.id).toBe("book-const");

    expect(priceFor(account, "prod-inexistente", books, index)).toBeNull();
  });

  it("usa la lista general Nacional cuando el canal no tiene lista propia", () => {
    const account: PricedAccount = {
      market: "Nacional",
      industry: "Canal B2C",
      price_book_id: null,
    };

    expect(channelBook(account, books)?.id).toBe("book-gen");
    const result = priceFor(account, "prod-c", books, index);
    expect(result?.unit_price).toBe(150000);
    expect(result?.currency).toBe("COP");
  });

  it("en mercado Internacional cotiza en USD sin caer a lista general Nacional", () => {
    const intlDist: PricedAccount = {
      market: "Internacional",
      industry: "Canal Distribución",
      price_book_id: "book-client-1", // lista COP no aplica a mercado Internacional
    };
    expect(defaultBook(intlDist, books)?.id).toBe("book-intl");
    expect(priceFor(intlDist, "prod-a", books, index)?.unit_price).toBe(45);

    const intlOther: PricedAccount = {
      market: "Internacional",
      industry: "Canal Constructores",
      price_book_id: null,
    };
    expect(defaultBook(intlOther, books)).toBeNull();
  });
});
