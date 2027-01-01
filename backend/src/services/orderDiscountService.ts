import type { OrderItemToSave, TxClient } from '../types/orderTypes';
import { toVnd } from '../utils/pricing';
import { MinimumOrderValueError, OrderCreationError } from './orderCreationErrors';

export async function applyMembershipDiscount(
    tx: TxClient,
    userId: number | null,
    itemsToSave: OrderItemToSave[],
    blockedProductIds: Set<number>
): Promise<{ totalMembershipDiscount: number; userMembershipPercent: number }> {
    let totalMembershipDiscount = 0;
    let userMembershipPercent = 0;

    if (userId) {
        const user = await tx.user.findUnique({ where: { id: userId }, include: { membership: true } });
        if (user?.membership?.is_active && Number(user.membership.discount_percent) > 0) {
            userMembershipPercent = Number(user.membership.discount_percent);
            let discountableSubtotal = 0;
            for (const item of itemsToSave) {
                if (!item.is_gift && !blockedProductIds.has(Number(item.product_id))) {
                    discountableSubtotal += Number(item.price) * Number(item.quantity);
                }
            }
            totalMembershipDiscount = toVnd((discountableSubtotal * userMembershipPercent) / 100);
        }
    }

    return { totalMembershipDiscount, userMembershipPercent };
}

export async function applyVoucherDiscount(
    tx: TxClient,
    voucher_id: number | string | null | undefined,
    itemsToSave: OrderItemToSave[],
    userMembershipPercent: number,
    blockedProductIds: Set<number>
): Promise<{ totalVoucherDiscount: number; eligibleProductIds: number[] }> {
    let totalVoucherDiscount = 0;
    let eligibleProductIds: number[] = [];

    if (!voucher_id) return { totalVoucherDiscount, eligibleProductIds };

    const parsedVoucherId = Number(voucher_id);
    if (!Number.isInteger(parsedVoucherId) || parsedVoucherId <= 0) {
        throw new OrderCreationError(400, 'Voucher does not exist or has been disabled.');
    }

    const voucherSnapshot = await tx.voucher.findUnique({ where: { id: parsedVoucherId } });
    if (!voucherSnapshot || !voucherSnapshot.status) throw new OrderCreationError(400, 'Voucher does not exist or has been disabled.');
    if (voucherSnapshot.usage_limit !== null && voucherSnapshot.usage_limit <= 0) throw new OrderCreationError(409, 'Voucher usage limit reached.');
    const now = new Date();
    if (voucherSnapshot.start_date && now < voucherSnapshot.start_date) throw new OrderCreationError(400, 'Voucher is not active yet.');
    if (voucherSnapshot.end_date && now > voucherSnapshot.end_date) throw new OrderCreationError(400, 'Voucher has expired.');

    // Reserve atomically before calculating eligibility so an admin update can't
    // change voucher scope or terms between reading them and creating the order.
    const voucherUpdateResult = await tx.voucher.updateMany({
        where: {
            id: parsedVoucherId,
            status: true,
            code: voucherSnapshot.code,
            start_date: voucherSnapshot.start_date,
            end_date: voucherSnapshot.end_date,
            discount_percent: voucherSnapshot.discount_percent,
            max_discount_amount: voucherSnapshot.max_discount_amount,
            min_order_value: voucherSnapshot.min_order_value,
            apply_scope: voucherSnapshot.apply_scope,
            ...(voucherSnapshot.usage_limit === null
                ? { usage_limit: null }
                : { usage_limit: { gte: 1 } }),
            AND: [
                { OR: [{ start_date: null }, { start_date: { lte: now } }] },
                { OR: [{ end_date: null }, { end_date: { gte: now } }] },
            ],
        },
        data: {
            ...(voucherSnapshot.usage_limit === null ? {} : { usage_limit: { decrement: 1 } }),
            used_count: { increment: 1 },
        },
    });
    if (voucherUpdateResult.count === 0) {
        throw new OrderCreationError(409, 'Voucher changed or was consumed by another user. Please try again.');
    }

    // Reload the relation scope after acquiring the row lock. It may have changed
    // while this order waited for an admin edit to finish.
    const voucher = await tx.voucher.findUnique({
        where: { id: parsedVoucherId },
        include: { product_vouchers: true, voucher_categories: true },
    });
    if (!voucher || !voucher.status) throw new OrderCreationError(409, 'Voucher is no longer available. Please try again.');

    const nonGiftItems = itemsToSave.filter(i => !i.is_gift);
    const goodsSubtotal = nonGiftItems.reduce((sum, i) => sum + Number(i.price) * Number(i.quantity), 0);
    if (goodsSubtotal < Number(voucher.min_order_value)) {
        throw new MinimumOrderValueError(Number(voucher.min_order_value));
    }

    let eligibleTotal = 0;
    const membershipRate = userMembershipPercent > 0 ? userMembershipPercent / 100 : 0;
    const priceAfterMembership = (gross: number) => gross * (1 - membershipRate);
    const eligibleNonGiftItems = nonGiftItems.filter(i => !blockedProductIds.has(Number(i.product_id)));

    if (voucher.apply_scope === 'all') {
        eligibleTotal = eligibleNonGiftItems.reduce((sum, i) => sum + priceAfterMembership(i.price * i.quantity), 0);
        eligibleProductIds = eligibleNonGiftItems.map(i => i.product_id);
    } else if (voucher.apply_scope === 'product') {
        const allowedIds = voucher.product_vouchers.map(pv => pv.product_id);
        const eligible = eligibleNonGiftItems.filter(i => allowedIds.includes(i.product_id));
        eligibleProductIds = eligible.map(i => i.product_id);
        eligibleTotal = eligible.reduce((sum, i) => sum + priceAfterMembership(i.price * i.quantity), 0);
    } else if (voucher.apply_scope === 'category') {
        const allowedCatIds = voucher.voucher_categories.map(vc => vc.category_id);
        const products = await tx.product.findMany({
            where: { id: { in: eligibleNonGiftItems.map(i => i.product_id) } },
            select: { id: true, category_id: true },
        });
        eligibleProductIds = products.filter(p => allowedCatIds.includes(p.category_id)).map(p => p.id);
        eligibleTotal = eligibleNonGiftItems
            .filter(i => eligibleProductIds.includes(i.product_id))
            .reduce((sum, i) => sum + priceAfterMembership(i.price * i.quantity), 0);
    }

    eligibleTotal = toVnd(eligibleTotal);
    if (eligibleTotal <= 0) throw new OrderCreationError(400, 'Voucher is not applicable to any products in this order.');

    totalVoucherDiscount = toVnd((eligibleTotal * Number(voucher.discount_percent || 0)) / 100);
    if (voucher.max_discount_amount !== null && voucher.max_discount_amount !== undefined) {
        totalVoucherDiscount = Math.min(totalVoucherDiscount, toVnd(voucher.max_discount_amount));
    }
    totalVoucherDiscount = Math.min(totalVoucherDiscount, toVnd(eligibleTotal));

    return { totalVoucherDiscount, eligibleProductIds };
}
