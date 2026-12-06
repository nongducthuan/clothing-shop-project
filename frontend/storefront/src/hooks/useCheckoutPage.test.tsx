// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";

const { mockGet } = vi.hoisted(() => ({ mockGet: vi.fn() }));

vi.mock("@/lib/router", () => ({
  useLocation: () => ({ state: null }),
  useNavigate: () => vi.fn(),
}));
vi.mock("@/hooks/useCartRefresh", () => ({ useCartRefresh: () => undefined }));
vi.mock("@shop/shared/context/LanguageContext", () => ({
  useLanguage: () => ({
    t: (_key: string, fallback?: string) => fallback ?? _key,
    language: "en",
    translateApiMessage: (message?: string) => message ?? "",
    getLocalizedText: (item: Record<string, unknown>) => String(item.name ?? ""),
  }),
}));
vi.mock("@shop/shared/services/apiClient", () => ({
  default: { get: mockGet, post: vi.fn() },
}));

import { AuthContext, type AuthContextType } from "@shop/shared/context/AuthContext";
import { CartContext, type CartContextType } from "@/context/CartContext";
import { useCheckoutPage } from "./useCheckoutPage";

const savedGift = {
  promoId: 15,
  promoName: "Old offer",
  giftProductId: 22,
  quantity: 1,
  color_id: null,
  size_id: null,
};

function wrapper({ children }: { children: ReactNode }) {
  const cart = [{ id: 11, name: "Shirt", price: 100, quantity: 1 }];
  return (
    <CartContext.Provider value={{ cart, setCart: vi.fn(), clearCart: vi.fn() } as unknown as CartContextType}>
      <AuthContext.Provider value={{ user: null, discount: 0, tier: "" } as unknown as AuthContextType}>
        {children}
      </AuthContext.Provider>
    </CartContext.Provider>
  );
}

beforeEach(() => {
  sessionStorage.clear();
  vi.clearAllMocks();
  sessionStorage.setItem("clothing-checkout-state", JSON.stringify({ earnedGifts: [savedGift] }));
  mockGet.mockImplementation((url: string) => {
    if (url === "/promotions") return Promise.reject(new Error("offline"));
    return Promise.resolve({ data: { id: 22, name: "Old gift", colors: [] } });
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("useCheckoutPage promotion loading", () => {
  it("clears saved gift offers if current promotions cannot be loaded", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { result } = renderHook(() => useCheckoutPage(), { wrapper });

    await waitFor(() => {
      expect(result.current.state.earnedGifts).toEqual([]);
    });

    expect(mockGet).toHaveBeenCalledWith("/promotions");
  });
});
