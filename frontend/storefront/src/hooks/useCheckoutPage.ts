import { useState, useEffect, useMemo, useRef, type ChangeEvent } from "react";
import { useNavigate, useLocation } from "@/lib/router";
import { CartContext } from "@/context/CartContext";
import { AuthContext } from "@shop/shared/context/AuthContext";
import { useLanguage } from "@shop/shared/context/LanguageContext";
import API from "@shop/shared/services/apiClient";
import { getImageUrl } from "@shop/shared/utils/imageUtils";
import {
  extractProvince,
  calculateShippingFee,
  FREE_SHIPPING_THRESHOLD,
} from "@shop/shared/utils/shippingUtils";
import { calculateMembershipDiscount, getDiscountableSubtotal } from "@shop/shared/utils/checkoutPricing";
import { formatCurrency } from "@shop/shared/utils/currencyUtils";
import { extractApiErrorMessage, buildMinOrderValueMessage } from "@shop/shared/utils/apiErrorUtils";
import { useRequiredContext } from "@shop/shared/hooks/useRequiredContext";
import { useCartRefresh } from "./useCartRefresh";
import type { CartItem } from "@shop/shared/types";

export interface CheckoutGift {
  giftProductId: number;
  quantity: number;
  color_id: number | null;
  size_id: number | null;
  promoId: number;
  promoName?: string;
  promo?: { is_stackable?: boolean; buy_product_id?: number };
}

export interface CheckoutGiftDetail {
  id: number;
  name: string;
  price: number | string;
  image_url?: string;
  colors?: Array<{
    id: number;
    color_name?: string;
    color_name_vi?: string;
    color_name_en?: string;
    image_url?: string;
    sizes?: Array<{ id: number; size: string; stock: number }>;
  }>;
  [key: string]: unknown;
}

interface CheckoutRouteState {
  appliedVoucher?: { id: number; discount_amount: number; code?: string } | null;
  earnedGifts?: CheckoutGift[];
}

const CHECKOUT_STATE_KEY = "clothing-checkout-state";

const readSavedCheckoutState = (): CheckoutRouteState | null => {
  if (typeof window === "undefined") return null;
  try {
    const raw = sessionStorage.getItem(CHECKOUT_STATE_KEY);
    return raw ? (JSON.parse(raw) as CheckoutRouteState) : null;
  } catch {
    return null;
  }
};

const useGeolocation = () => {
  const [isLocating, setIsLocating] = useState(false);
  const [locationError, setLocationError] = useState("");
  const { t, translateApiMessage } = useLanguage();

  const getAddressFromCoords = async (lat: number, lon: number) => {
    const response = await fetch(
      `https://nominatim.openstreetmap.org/reverse?lat=${lat}&lon=${lon}&format=json&accept-language=vi`,
      { headers: { "Accept-Language": "vi", "User-Agent": "ClothingShopApp/1.0" } }
    );

    if (response.status === 429) throw new Error("Too many requests. Please try again later.");
    if (!response.ok) throw new Error("Location API Error");

    const data = await response.json();
    const addr = data.address || {};
    const parts = [
      addr.house_number && addr.road ? `${addr.house_number} ${addr.road}` : addr.road,
      addr.suburb || addr.quarter || addr.village || addr.neighbourhood,
      addr.district || addr.county || addr.city_district,
      addr.city || addr.town || addr.state || addr.province,
    ];

    return parts.filter(Boolean).join(", ");
  };

  const fetchCurrentLocation = (onSuccess: (address: string) => void) => {
    setIsLocating(true);
    setLocationError("");

    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        try {
          const address = await getAddressFromCoords(pos.coords.latitude, pos.coords.longitude);
          onSuccess(address);
        } catch (err: unknown) {
          const error = err as Error;
          setLocationError(translateApiMessage(error.message) || error.message);
        } finally {
          setIsLocating(false);
        }
      },
      async () => {
        // Fallback to IP Geolocation if GPS is denied
        try {
          const ipRes = await fetch("https://ipapi.co/json/");
          if (!ipRes.ok) {
            throw new Error("IP Geolocation service failed");
          }
          const ipData = await ipRes.json();
          if (!ipData || typeof ipData.latitude !== "number" || typeof ipData.longitude !== "number") {
            throw new Error("Invalid IP Geolocation data");
          }
          const address = await getAddressFromCoords(ipData.latitude, ipData.longitude);
          onSuccess(address);
        } catch {
          setLocationError(t("checkout.location_error", "Could not determine location. Please enter manually."));
        } finally {
          setIsLocating(false);
        }
      },
      { timeout: 5000 }
    );
  };

  return { fetchCurrentLocation, isLocating, locationError };
};

export function useCheckoutPage() {
  const navigate = useNavigate();
  const routeLocation = useLocation();
  const { cart, setCart, clearCart } = useRequiredContext(CartContext, 'CartContext');
  useCartRefresh(cart, setCart);
  const { user, discount, tier } = useRequiredContext(AuthContext, 'AuthContext');
  const { t, language, translateApiMessage } = useLanguage();
  const { fetchCurrentLocation, isLocating, locationError } = useGeolocation();

  const [statusMessage, setStatusMessage] = useState("");
  const [shippingAddress, setShippingAddress] = useState("");
  const [paymentMethod, setPaymentMethod] = useState("cod");
  const [guestInfo, setGuestInfo] = useState({ name: "", phone: "", email: "" });
  const [giftDetails, setGiftDetails] = useState<Record<number, CheckoutGiftDetail>>({});
  const fetchedGiftIdsRef = useRef<Set<number>>(new Set());
  // F-5: clear redirect timer on unmount
  const redirectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    return () => {
      if (redirectTimerRef.current) clearTimeout(redirectTimerRef.current);
    };
  }, []);

  const routeState = routeLocation.state as CheckoutRouteState | null;
  const savedCheckoutState = useMemo(() => readSavedCheckoutState(), []);
  const [appliedVoucher, setAppliedVoucher] = useState<CheckoutRouteState["appliedVoucher"]>(
    () => routeState?.appliedVoucher ?? savedCheckoutState?.appliedVoucher ?? null
  );
  const earnedGifts = useMemo(
    () => routeState?.earnedGifts ?? savedCheckoutState?.earnedGifts ?? [],
    [routeState, savedCheckoutState]
  );

  useEffect(() => {
    if (typeof window === "undefined") return;
    if (routeState) {
      setAppliedVoucher(routeState.appliedVoucher ?? null);
    }
  }, [routeState]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      sessionStorage.setItem(CHECKOUT_STATE_KEY, JSON.stringify({ appliedVoucher, earnedGifts }));
    } catch { /* Storage may be unavailable. */ }
  }, [appliedVoucher, earnedGifts]);

  useEffect(() => {
    earnedGifts.forEach((gift) => {
      if (!fetchedGiftIdsRef.current.has(gift.giftProductId)) {
        fetchedGiftIdsRef.current.add(gift.giftProductId);
        API.get(`/products/${gift.giftProductId}`)
          .then((res) => {
            const product = res.data?.data || res.data;
            setGiftDetails((prev) => ({ ...prev, [gift.giftProductId]: product }));
          })
          .catch((err) => {
            fetchedGiftIdsRef.current.delete(gift.giftProductId);
            console.error("Gift fetch error:", err);
          });
      }
    });
  }, [earnedGifts]);

  const subtotal = useMemo(() =>
    cart.reduce((sum, item) => sum + Number(item.price) * (item.quantity ?? 1), 0),
  [cart]);

  const blockedDiscountProductIds = useMemo(() => new Set(
    earnedGifts
      .filter(gift => gift.promo?.is_stackable === false)
      .map(gift => Number(gift.promo?.buy_product_id))
  ), [earnedGifts]);
  const membershipDiscount = user
    ? calculateMembershipDiscount(cart, discount, blockedDiscountProductIds)
    : 0;

  const appliedVoucherCode = appliedVoucher?.code;
  useEffect(() => {
    if (!appliedVoucherCode || cart.length === 0) return;
    let cancelled = false;
    API.post("/vouchers/apply", {
      code: appliedVoucherCode,
      orderTotal: subtotal - membershipDiscount,
      subtotal,
      membershipDiscountableSubtotal: getDiscountableSubtotal(cart, blockedDiscountProductIds),
      cartItems: cart.map(item => ({
        ...item,
        block_other_discounts: blockedDiscountProductIds.has(Number(item.id)),
      })),
    })
      .then((res) => {
        if (cancelled) return;
        if (res.data?.success && res.data?.data) {
          setAppliedVoucher(res.data.data);
        } else {
          setAppliedVoucher(null);
        }
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        const payload = (error as { response?: { data?: unknown } }).response?.data;
        if (payload) setAppliedVoucher(null);
      });
    return () => { cancelled = true; };
  }, [appliedVoucherCode, subtotal, membershipDiscount, cart, blockedDiscountProductIds]);

  const voucherDiscount = appliedVoucher ? Number(appliedVoucher.discount_amount) : 0;
  const subtotalAfterDiscount = Math.max(0, subtotal - membershipDiscount - voucherDiscount);

  const shippingFee = useMemo(() => {
    const province = extractProvince(shippingAddress);
    const totalItemQuantity = cart.reduce((sum, item) => sum + (item.quantity ?? 1), 0);
    return calculateShippingFee(province, totalItemQuantity, subtotalAfterDiscount);
  }, [shippingAddress, cart, subtotalAfterDiscount]);

  const isFreeShipping = subtotalAfterDiscount >= FREE_SHIPPING_THRESHOLD;

  const finalTotal = subtotalAfterDiscount + (shippingFee || 0);

  const resolveItemImage = (itemOrPath: CartItem | string | null | undefined) => {
    if (!itemOrPath) return getImageUrl(null);
    if (typeof itemOrPath === 'string') return getImageUrl(itemOrPath);
    const rawUrl = itemOrPath.color_image || itemOrPath.image_url;
    return getImageUrl(rawUrl);
  };

  const handleGuestChange = (e: ChangeEvent<HTMLInputElement>) => {
    const { name, value } = e.target;
    setGuestInfo(prev => ({ ...prev, [name]: value }));
  };

  const validateForm = () => {
    const hasUnavailableItems = cart.some((item) =>
      typeof item.stock === "number" && Number.isFinite(item.stock) &&
      (item.stock <= 0 || (item.quantity ?? 1) > item.stock)
    );
    if (hasUnavailableItems) {
      return t("checkout.error_unavailable_items", "Some items in your cart are out of stock or exceed available stock. Please update your cart.");
    }
    if (!shippingAddress.trim()) return t("checkout.error_address", "Please enter a shipping address.");
    if (!user) {
      if (!guestInfo.name || !guestInfo.phone || !guestInfo.email) return t("checkout.error_contact", "Please fill in all contact information.");
      if (!guestInfo.email.includes("@")) return t("checkout.invalid_email", "Invalid email format.");
    }
    return null;
  };

  const [isStatusSuccess, setIsStatusSuccess] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const submittingRef = useRef(false); // chặn đồng bộ, không chờ re-render

  const handleSubmitOrder = async () => {
    // Chặn bấm đúp / gửi trùng: mỗi request tạo một đơn, trừ kho và tốn lượt voucher.
    if (submittingRef.current) return;
    const error = validateForm();
    if (error) {
      setIsStatusSuccess(false);
      setStatusMessage(error);
      return;
    }

    submittingRef.current = true;
    setIsSubmitting(true);
    try {
      const itemsPayload = [
        ...cart.map(p => ({
          product_id: p.id,
          color_id: p.color_id,
          size_id: p.size_id,
          quantity: p.quantity || 1,
          price: p.price,
          is_gift: false
        })),
        ...earnedGifts.map(gift => {
          const detail = giftDetails[gift.giftProductId];
          let chosenColorId = gift.color_id || null;
          let chosenSizeId = gift.size_id || null;

          if ((!chosenColorId || !chosenSizeId) && detail && detail.colors && detail.colors.length > 0) {
            if (chosenColorId && !chosenSizeId) {
              const selectedColor = detail.colors.find(c => c.id === chosenColorId);
              // F-3: prefer a size with enough stock for gift.quantity
              const availableForColor = selectedColor?.sizes?.find(s => s.stock >= gift.quantity)
                || selectedColor?.sizes?.find(s => s.stock > 0);
              if (availableForColor) {
                chosenSizeId = availableForColor.id;
              } else {
                chosenColorId = null;
              }
            }
            if (!chosenColorId || !chosenSizeId) {
              for (const c of detail.colors) {
                // F-3: prefer a size with enough stock for gift.quantity
                const availableSize = c.sizes?.find(s => s.stock >= gift.quantity)
                  || c.sizes?.find(s => s.stock > 0);
                if (availableSize) {
                  chosenColorId = c.id;
                  chosenSizeId = availableSize.id;
                  break;
                }
              }
            }
          }
          return {
            product_id: gift.giftProductId,
            color_id: chosenColorId,
            size_id: chosenSizeId,
            quantity: gift.quantity,
            price: 0,
            is_gift: true,
            promotion_id: gift.promoId
          };
        })
      ];

      const orderData = {
        user_id: user?.id || null,
        voucher_id: appliedVoucher?.id || null,
        address: shippingAddress,
        phone: user?.phone || guestInfo.phone,
        name: user?.name || guestInfo.name,
        email: user?.email || guestInfo.email,
        payment_method: paymentMethod,
        items: itemsPayload,
      };

      const token = localStorage.getItem("token");
      const headers = token ? { Authorization: `Bearer ${token}` } : {};
      const res = await API.post("/orders", orderData, { headers });

      if (res.data?.guestOrderAccessToken) {
        sessionStorage.setItem("guestOrderAccessToken", res.data.guestOrderAccessToken);
      }

      if (res.data.payUrl) {
        setIsStatusSuccess(true);
        setStatusMessage(t("checkout.redirecting", "Redirecting to payment gateway..."));
        try { sessionStorage.removeItem(CHECKOUT_STATE_KEY); } catch { /* Storage may be unavailable. */ }
        clearCart(); // Clear cart synchronously in localStorage before external redirect
        window.location.href = res.data.payUrl;
      } else {
        try { sessionStorage.removeItem(CHECKOUT_STATE_KEY); } catch { /* Storage may be unavailable. */ }
        clearCart();
        setIsStatusSuccess(true);
        setStatusMessage(t("checkout.success", "Order placed successfully!"));
        redirectTimerRef.current = setTimeout(() => navigate(user ? "/profile?tab=orders" : "/order"), 2000);
      }
    } catch (err) {
      setIsStatusSuccess(false);
      const apiError = err as { response?: { data?: { error?: string; message?: string; errors?: Array<{ message?: string }> } }; message?: string };
      const data = apiError.response?.data;
      // Lỗi ngưỡng đơn tối thiểu (có số tiền) hiển thị riêng; còn lại ưu tiên lỗi field
      // đầu tiên (đã dịch qua api_msg.*) để khách biết chính xác sai ở đâu.
      const minOrderMsg = buildMinOrderValueMessage(data, t, formatPrice);
      if (minOrderMsg) {
        setStatusMessage(minOrderMsg);
        return;
      }
      setStatusMessage(
        `Error: ${extractApiErrorMessage(data, translateApiMessage, data?.error || apiError.message || '')}`
      );
    } finally {
      // Thành công thì giỏ đã trống/đang chuyển trang; lỗi thì cho phép thử lại.
      submittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  const formatPrice = (n: number | string) => formatCurrency(n, language);

  return {
    state: {
      cart, user, tier, discount,
      statusMessage, isStatusSuccess, isSubmitting, shippingAddress, paymentMethod, guestInfo,
      appliedVoucher, earnedGifts, giftDetails,
      subtotal, membershipDiscount, voucherDiscount,
      subtotalAfterDiscount, shippingFee, isFreeShipping, finalTotal,
      isLocating, locationError
    },
    actions: {
      setShippingAddress, setPaymentMethod, handleGuestChange,
      handleSubmitOrder, fetchCurrentLocation, navigate
    },
    helpers: {
      getImageUrl: resolveItemImage, formatPrice
    }
  };
}
