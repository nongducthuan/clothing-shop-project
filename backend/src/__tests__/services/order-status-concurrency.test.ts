import { changeOrderStatusLogicTx, isOrderServiceError, updateGiftPromotionQuota, updateOrderStatusByAdmin } from '../../services/orderStatusService';
import { toVietnamReportDate } from '../../services/orderStatusFinancialService';
import type { PrismaClient } from '../../generated/prisma/client';
import type { TxClient } from '../../types/orderTypes';

function buildTx(overrides: { updateCount?: number; voucher?: Record<string, unknown> | null; order?: Record<string, unknown> } = {}) {
  const order = {
    id: 10,
    status: 'Pending',
    payment_status: 'Unpaid',
    total_price: 100000,
    user_id: null,
    voucher_id: 9,
    delivered_at: null,
    items: [],
    ...overrides.order,
  };
  const tx = {
    order: {
      findUnique: jest.fn().mockResolvedValue(order),
      updateMany: jest.fn().mockResolvedValue({ count: overrides.updateCount ?? 1 }),
    },
    voucher: {
      findUnique: jest.fn().mockResolvedValue(overrides.voucher === undefined ? { id: 9, usage_limit: 3, used_count: 1 } : overrides.voucher),
      update: jest.fn().mockResolvedValue({}),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    productSize: { findUnique: jest.fn(), update: jest.fn(), updateMany: jest.fn() },
    buyXGetYPromotion: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    paymentStatusLog: {
      create: jest.fn().mockResolvedValue({}),
      findFirst: jest.fn().mockResolvedValue(null),
    },
    revenue: { findUnique: jest.fn(), update: jest.fn(), create: jest.fn() },
    user: { findUnique: jest.fn(), update: jest.fn() },
    membership: { findFirst: jest.fn() },
  };
  return tx;
}

describe('changeOrderStatusLogicTx concurrency guard', () => {
  it('compares-and-swaps on the status and payment status it read', async () => {
    const tx = buildTx();
    await changeOrderStatusLogicTx(tx as unknown as TxClient, 10, 'Confirmed');
    expect(tx.order.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 10, status: 'Pending', payment_status: 'Unpaid' },
    }));
  });

  it('aborts with a 409 when another request already changed the order (so the transaction rolls back)', async () => {
    const tx = buildTx({ updateCount: 0 });
    const error = await changeOrderStatusLogicTx(tx as unknown as TxClient, 10, 'Cancelled').catch((e: unknown) => e);
    expect(isOrderServiceError(error)).toBe(true);
    expect((error as { httpStatus: number }).httpStatus).toBe(409);
  });

  it('does not let an undo operation overwrite a state that changed after its caller checked it', async () => {
    const tx = buildTx({ order: { status: 'Return_Approved', payment_status: 'Refunded' } });
    const error = await changeOrderStatusLogicTx(tx as unknown as TxClient, 10, 'Delivered', {
      isUndo: true,
      skipFinancial: true,
      skipStock: true,
      expectedStatuses: ['Return_Requested'],
    }).catch((e: unknown) => e);

    expect(isOrderServiceError(error)).toBe(true);
    expect((error as { httpStatus: number }).httpStatus).toBe(409);
    expect(tx.order.updateMany).not.toHaveBeenCalled();
  });
});

describe('undoing a cancellation', () => {
  it('consumes the voucher use again', async () => {
    const tx = buildTx({ order: { status: 'Cancelled' } });
    await changeOrderStatusLogicTx(tx as unknown as TxClient, 10, 'Pending', { isUndo: true });
    expect(tx.voucher.updateMany).toHaveBeenCalledWith({
      where: { id: 9, usage_limit: { gte: 1 } },
      data: { usage_limit: { decrement: 1 }, used_count: { increment: 1 } },
    });
  });

  it('refuses to restore the order when the voucher has run out meanwhile', async () => {
    const tx = buildTx({ order: { status: 'Cancelled' } });
    tx.voucher.updateMany.mockResolvedValue({ count: 0 });
    const error = await changeOrderStatusLogicTx(tx as unknown as TxClient, 10, 'Pending', { isUndo: true }).catch((e: unknown) => e);
    expect((error as { httpStatus: number }).httpStatus).toBe(409);
    expect(tx.order.updateMany).not.toHaveBeenCalled();
  });

  it('only bumps the counter for unlimited vouchers', async () => {
    const tx = buildTx({ order: { status: 'Cancelled' }, voucher: { id: 9, usage_limit: null, used_count: 4 } });
    await changeOrderStatusLogicTx(tx as unknown as TxClient, 10, 'Pending', { isUndo: true });
    expect(tx.voucher.update).toHaveBeenCalledWith({ where: { id: 9 }, data: { used_count: { increment: 1 } } });
    expect(tx.voucher.updateMany).not.toHaveBeenCalled();
  });

  it('restores payment_status to Paid when undoing an auto-refunded cancellation', async () => {
    const tx = buildTx({ order: { status: 'Cancelled', payment_status: 'Refunded' } });
    tx.paymentStatusLog.findFirst.mockResolvedValue({
      from_status: 'Paid',
      note: 'Auto: Confirmed -> Cancelled',
    });

    await changeOrderStatusLogicTx(tx as unknown as TxClient, 10, 'Pending', { isUndo: true });

    expect(tx.order.updateMany).toHaveBeenCalledWith({
      where: { id: 10, status: 'Cancelled', payment_status: 'Refunded' },
      data: { status: 'Pending', payment_status: 'Paid' },
    });
    expect(tx.paymentStatusLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        order_id: 10,
        from_status: 'Refunded',
        to_status: 'Paid',
      }),
    });
  });

  it('blocks undoing a cancellation when the order was manually marked Refunded', async () => {
    const tx = buildTx({ order: { status: 'Cancelled', payment_status: 'Refunded' } });
    tx.paymentStatusLog.findFirst.mockResolvedValue({
      from_status: 'Paid',
      note: 'Admin manual update',
    });

    const error = await changeOrderStatusLogicTx(tx as unknown as TxClient, 10, 'Pending', { isUndo: true }).catch((e: unknown) => e);
    expect((error as { httpStatus: number }).httpStatus).toBe(409);
    expect(tx.order.updateMany).not.toHaveBeenCalled();
  });

  it('passes expectedStatuses in updateOrderStatusByAdmin so concurrent status changes cannot slip through', async () => {
    const tx = buildTx({ order: { status: 'Cancelled', payment_status: 'Unpaid' } });
    const db = {
      order: { findUnique: jest.fn().mockResolvedValue({ status: 'Pending', user_id: null }) },
      $transaction: jest.fn(async (cb: (client: TxClient) => unknown) => cb(tx as unknown as TxClient)),
    };

    const error = await updateOrderStatusByAdmin(10, 'Confirmed', db as unknown as PrismaClient).catch((e: unknown) => e);
    expect((error as { httpStatus: number }).httpStatus).toBe(409);
    expect(tx.order.updateMany).not.toHaveBeenCalled();
  });
});

describe('toVietnamReportDate', () => {
  it('buckets UTC instants into Vietnam local calendar date (Asia/Ho_Chi_Minh)', () => {
    // 2026-01-10 18:00 UTC == 2026-01-11 01:00 ICT
    expect(toVietnamReportDate(new Date('2026-01-10T18:00:00.000Z')).toISOString()).toBe('2026-01-11T00:00:00.000Z');
    // 2026-01-10 16:59 UTC == 2026-01-10 23:59 ICT
    expect(toVietnamReportDate(new Date('2026-01-10T16:59:00.000Z')).toISOString()).toBe('2026-01-10T00:00:00.000Z');
  });
});

describe('gift promotion quota on order status changes', () => {
  function makeGiftQuotaTx(issued: number, limit: number | null) {
    return {
      buyXGetYPromotion: {
        findUnique: jest.fn().mockResolvedValue({ total_gifts_issued: issued, total_gift_limit: limit }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
    } as unknown as TxClient & {
      buyXGetYPromotion: {
        findUnique: jest.Mock;
        updateMany: jest.Mock;
      };
    };
  }

  const giftItems = [
    { is_gift: true, promotion_id: 7, quantity: 2 },
    { is_gift: true, promotion_id: 7, quantity: 1 },
    { is_gift: false, promotion_id: null, quantity: 4 },
  ];

  it('releases a cancelled order gift allowance once per promotion', async () => {
    const tx = makeGiftQuotaTx(8, 10);
    await updateGiftPromotionQuota(tx, giftItems, 'release');

    expect(tx.buyXGetYPromotion.updateMany).toHaveBeenCalledWith({
      where: { id: 7, total_gifts_issued: 8, total_gift_limit: 10 },
      data: { total_gifts_issued: { decrement: 3 } },
    });
  });

  it('reserves the quota again when a cancelled order is restored', async () => {
    const tx = makeGiftQuotaTx(7, 10);
    await updateGiftPromotionQuota(tx, giftItems, 'reserve');

    expect(tx.buyXGetYPromotion.updateMany).toHaveBeenCalledWith({
      where: { id: 7, total_gifts_issued: 7, total_gift_limit: 10 },
      data: { total_gifts_issued: { increment: 3 } },
    });
  });

  it('rejects restoring the order when other orders have consumed the quota', async () => {
    const tx = makeGiftQuotaTx(9, 10);
    await expect(updateGiftPromotionQuota(tx, giftItems, 'reserve')).rejects.toMatchObject({
      httpStatus: 409,
      name: 'OrderServiceError',
    });
    expect(tx.buyXGetYPromotion.updateMany).not.toHaveBeenCalled();
  });
});
