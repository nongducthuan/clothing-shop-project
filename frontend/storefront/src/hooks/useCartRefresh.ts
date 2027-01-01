import { useEffect, useRef, type Dispatch, type SetStateAction } from "react";
import API from "@shop/shared/services/apiClient";
import type { CartItem } from "@shop/shared/types";

/**
 * Refreshes cart item prices and variant stock once on mount so stale localStorage
 * snapshots do not survive sale changes or inventory updates.
 */
export function useCartRefresh(
  cart: CartItem[],
  setCart: Dispatch<SetStateAction<CartItem[]>>,
) {
  const hasRefreshedRef = useRef(false);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (cart.length === 0) {
      hasRefreshedRef.current = false;
      return;
    }
    if (hasRefreshedRef.current) return;
    hasRefreshedRef.current = true;
    const productIds = [...new Set(cart.map((item) => item.id))];

    const refreshCartItems = async () => {
      const [priceResult, detailResults] = await Promise.all([
        API.post("/products/prices", { productIds }).catch(() => null),
        Promise.all(
          productIds.map(async (id) => {
            try {
              const response = await API.get(`/products/${id}/options`);
              return { productId: id, colors: response.data?.data || response.data };
            } catch {
              return null;
            }
          }),
        ),
      ]);
      if (!isMountedRef.current) return;

      const rawPriceMap = priceResult?.data?.data;
      const isValidPriceMap = Boolean(
        priceResult?.data?.success &&
        rawPriceMap &&
        typeof rawPriceMap === "object" &&
        !Array.isArray(rawPriceMap),
      );
      const priceMap: Record<number, number> = isValidPriceMap ? rawPriceMap : {};
      const stockMap = new Map<string, number>();
      const refreshedProductIds = new Set<number>();
      detailResults.forEach((product: unknown) => {
        if (!product || typeof product !== "object") return;
        const record = product as {
          productId?: number;
          colors?: Array<{ id: number; sizes?: Array<{ id: number; stock: number }> }>;
        };
        if (!record.productId || !Array.isArray(record.colors)) return;
        const hasSizes = record.colors.some((color) => (color.sizes?.length ?? 0) > 0);
        if (hasSizes) {
          refreshedProductIds.add(record.productId);
        }
        record.colors.forEach((color) => {
          color.sizes?.forEach((size) => {
            const stock = Number(size.stock);
            stockMap.set(
              `${record.productId}:${color.id}:${size.id}`,
              Number.isFinite(stock) ? Math.max(0, stock) : 0,
            );
          });
        });
      });

      setCart((prev) =>
        prev.map((item) => {
          const hasFreshPrice = isValidPriceMap && Object.prototype.hasOwnProperty.call(priceMap, item.id);
          const freshPrice = hasFreshPrice ? priceMap[item.id] : undefined;
          const isInactiveProduct = isValidPriceMap && !hasFreshPrice;
          const stockKey = `${item.id}:${item.color_id}:${item.size_id}`;
          const freshStock = stockMap.get(stockKey);
          return {
            ...item,
            ...(freshPrice !== undefined && Number.isFinite(Number(freshPrice))
              ? { price: Number(freshPrice) }
              : {}),
            ...(isInactiveProduct
              ? { stock: 0 }
              : freshStock !== undefined
                ? { stock: freshStock }
                : refreshedProductIds.has(item.id)
                  ? { stock: 0 }
                  : {}),
          };
        }),
      );
    };

    void refreshCartItems().catch((error) => console.error("Cart refresh failed", error));
  }, [cart, setCart]);
}
