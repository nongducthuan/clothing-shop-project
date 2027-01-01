import { useState, useEffect, useMemo, useRef } from "react";
import { AuthContext } from "@shop/shared/context/AuthContext";
import { useNavigate, useSearchParams } from "@/lib/router";
import { buildLoginPath } from "@shop/shared/utils/redirectUtils";
import { getImageUrl } from "@shop/shared/utils/imageUtils";
import { useToast } from "@shop/shared/context/ToastContext";
import { useLanguage } from "@shop/shared/context/LanguageContext";
import { formatCurrency as formatCurrencyUtil } from "@shop/shared/utils/currencyUtils";
import { TIER_CONFIG } from "@shop/shared/constants/tierConfig";
import API from "@shop/shared/services/apiClient";
import { useBuyAgain } from "./useBuyAgain";
import { useOrderActions } from "./useOrderActions";
import { useProfileSettings } from "./useProfileSettings";
import { useProfileOrders } from "./useProfileOrders";
import { useRequiredContext } from "@shop/shared/hooks/useRequiredContext";
import { useReturnRequestForm } from "./useReturnRequestForm";
import type { ProfileOrder } from "./profileTypes";

/**
 * Trang Profile của khách. Hook này chỉ ghép các hook con lại:
 * - useProfileSettings    : cập nhật số điện thoại + đổi mật khẩu
 * - useProfileOrders      : danh sách đơn hàng
 * - useReturnRequestForm  : modal + form đổi trả
 * - useBuyAgain / useOrderActions: mua lại, huỷ đơn, thanh toán lại (dùng chung với trang tra cứu)
 * và giữ phần điều phối: tab đang mở, kết quả thanh toán trả về từ cổng, tiến độ hạng thành viên.
 */
export function useProfilePage() {
  const { showToast } = useToast();
  const { t, language } = useLanguage();
  const { user, logout, tier, refreshUser } = useRequiredContext(AuthContext, 'AuthContext');
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const activeTab = searchParams.get("tab") === "orders" ? "orders" : "info";
  const setActiveTab = (tab: string) => {
    setSearchParams({ tab });
  };

  const { orders, setOrders, loadingOrders, selectedOrder, setSelectedOrder, fetchOrders } =
    useProfileOrders(Boolean(user) && activeTab === "orders");

  const returnForm = useReturnRequestForm(orders as ProfileOrder[], () => { fetchOrders(); });

  const [paymentModalOrder, setPaymentModalOrder] = useState<ProfileOrder | null>(null);
  const [repayLoading, setRepayLoading] = useState(false);

  const [cancellingOrderId, setCancellingOrderId] = useState<number | null>(null);

  const [buyingAgainId, setBuyingAgainId] = useState<number | null>(null);
  const [memberships, setMemberships] = useState<
    Array<{ id: number; name: string; name_vi?: string | null; name_en?: string | null; min_spending: number | string; discount_percent: number | string }>
  >([]);

  useEffect(() => {
    let active = true;
    API.get("/memberships")
      .then((res) => {
        if (!active) return;
        const rows = Array.isArray(res.data) ? res.data : [];
        setMemberships(rows);
      })
      .catch(() => {
        // Keep static TIER_CONFIG fallback if memberships cannot be loaded.
      });
    return () => {
      active = false;
    };
  }, []);

  // Cập nhật số điện thoại + đổi mật khẩu
  const settings = useProfileSettings();

  const totalSpent = Number(user?.total_spent || 0);
  const currentConfig = useMemo(() => {
    const baseStyle =
      TIER_CONFIG[tier as keyof typeof TIER_CONFIG] || {
        next: null,
        color: "text-slate-500",
        bg: "bg-slate-100",
        icon: "fa-shield-halved",
        label: tier,
      };
    if (memberships.length === 0) {
      return TIER_CONFIG[tier as keyof typeof TIER_CONFIG] || TIER_CONFIG.Normal;
    }
    const sorted = [...memberships].sort(
      (a, b) => Number(a.min_spending) - Number(b.min_spending)
    );
    const nextTier = sorted.find((m) => Number(m.min_spending) > totalSpent);
    if (!nextTier) {
      return { ...baseStyle, next: null, label: "Maximum" };
    }
    return {
      ...baseStyle,
      next: Number(nextTier.min_spending),
      label: nextTier.name,
    };
  }, [memberships, tier, totalSpent]);
  const safeProgress = useMemo(() => {
    const rawProgress = currentConfig.next ? (totalSpent / currentConfig.next) * 100 : 100;
    return Math.min(rawProgress, 100);
  }, [totalSpent, currentConfig.next]);

  const isLoggedIn = Boolean(user);
  const resultCode = searchParams.get("resultCode");
  const initActionsRef = useRef({ refreshUser, showToast, t, fetchOrders, setSearchParams });
  useEffect(() => {
    initActionsRef.current = { refreshUser, showToast, t, fetchOrders, setSearchParams };
  });

  const wasLoggedInRef = useRef(isLoggedIn);
  useEffect(() => {
    if (!isLoggedIn) {
      // Logged out while on this page → plain /login; only visitors who never had a session get a return path.
      const target = wasLoggedInRef.current ? "/login" : buildLoginPath(`/profile${window.location.search}`);
      wasLoggedInRef.current = false;
      navigate(target, { replace: true });
      return;
    }
    wasLoggedInRef.current = true;

    initActionsRef.current.refreshUser();

    if (resultCode) {
      if (resultCode === "0") {
        initActionsRef.current.showToast(initActionsRef.current.t("profile.order_paid"), "success");
        initActionsRef.current.fetchOrders();
      } else {
        initActionsRef.current.showToast(initActionsRef.current.t("profile.payment_failed"), "error");
      }
      const newParams = new URLSearchParams(window.location.search);
      newParams.delete("resultCode");
      initActionsRef.current.setSearchParams(newParams);
    }
  }, [isLoggedIn, navigate, resultCode]);

  // Buy Again + các thao tác trên đơn (dùng chung với trang tra cứu đơn của guest)
  const {
    buyAgainSuggestions, handleBuyAgain, handleConfirmBuyAgainSubstitutions, handleCloseBuyAgainModal,
  } = useBuyAgain<ProfileOrder>((order) => setBuyingAgainId(order ? order.id : null));

  const { handleRepay, handleCancelReturn, handleCancelOrder } = useOrderActions({
    setOrders,
    setRepayBusy: setRepayLoading,
    setCancelOrderBusy: (orderId) => setCancellingOrderId(orderId as number | null),
    onOrderChanged: () => { fetchOrders(); },
    // Sau repay không redirect: đóng modal rồi tải lại danh sách đơn
    onRepaySuccess: () => {
      setPaymentModalOrder(null);
      fetchOrders();
    },
    messages: {
      repaySuccess: t("profile.repay_success", "Cập nhật phương thức thanh toán thành công!"),
      repayError: t("profile.repay_error", "Không thể xử lý yêu cầu thanh toán lúc này."),
    },
  });

  const handleOpenPaymentModal = (order: ProfileOrder) => {
    setPaymentModalOrder(order);
  };

  const handleClosePaymentModal = () => {
    setPaymentModalOrder(null);
  };

  const formatCurrency = (val: string | number | null | undefined) => formatCurrencyUtil(val, language);
  const getImgUrl = (path: string | null | undefined) => getImageUrl(path);

  return {
    state: {
      user, tier, phone: settings.phone, activeTab, orders, loadingOrders, selectedOrder,
      showReturnModal: returnForm.showReturnModal, returnOrderId: returnForm.returnOrderId,
      returnOrder: returnForm.returnOrder, returnData: returnForm.returnData,
      currentConfig, totalSpent, safeProgress,
      currentPassword: settings.currentPassword, newPassword: settings.newPassword,
      confirmPassword: settings.confirmPassword, isChangingPassword: settings.isChangingPassword,
      paymentModalOrder, repayLoading, cancellingOrderId, buyingAgainId, buyAgainSuggestions
    },
    actions: {
      setActiveTab, setPhone: settings.setPhone, logout, setSelectedOrder,
      handleOpenPaymentModal, handleClosePaymentModal, handleRepay,
      handleOpenReturnModal: returnForm.handleOpenReturnModal,
      setShowReturnModal: returnForm.setShowReturnModal,
      handleSubmitReturn: returnForm.handleSubmitReturn,
      handleCancelReturn,
      handleReturnDataChange: returnForm.handleReturnDataChange,
      updateProfile: settings.updateProfile,
      handleCancelOrder, handleBuyAgain, handleConfirmBuyAgainSubstitutions, handleCloseBuyAgainModal,
      setCurrentPassword: settings.setCurrentPassword, setNewPassword: settings.setNewPassword,
      setConfirmPassword: settings.setConfirmPassword, changePassword: settings.changePassword
    },
    helpers: {
      formatCurrency, getImgUrl
    }
  };
}
