import { BadRequestException, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AdminPromotionService } from '../../admin/services/admin-promotion.service';

const prismaMock = {
  buyXGetYPromotion: {
    findMany: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
  },
  product: {
    findMany: jest.fn(),
  },
  $transaction: jest.fn(),
};
const txMock = {
  buyXGetYPromotion: {
    findUnique: jest.fn(),
    updateMany: jest.fn(),
    update: jest.fn(),
  },
  orderItem: { count: jest.fn() },
};
const service = new AdminPromotionService(prismaMock as unknown as PrismaService);

beforeEach(() => {
  jest.clearAllMocks();
  prismaMock.$transaction.mockImplementation(async (callback: (tx: typeof txMock) => unknown) => callback(txMock));
});

describe('AdminPromotionService', () => {
  it('lists active promotions newest first', async () => {
    prismaMock.buyXGetYPromotion.findMany.mockResolvedValue([]);
    await expect(service.getAdminPromotions()).resolves.toEqual([]);
    expect(prismaMock.buyXGetYPromotion.findMany).toHaveBeenCalledWith({
      where: { is_active: true },
      orderBy: { created_at: 'desc' },
    });
  });

  it('creates a promotion and preserves the localized-name fallbacks', async () => {
    prismaMock.product.findMany.mockResolvedValue([{ id: 1 }, { id: 3 }]);
    prismaMock.buyXGetYPromotion.create.mockResolvedValue({ id: 17 });
    await expect(service.createPromotion({
      name_vi: 'Mua hai tặng một',
      buy_product_id: '1',
      buy_quantity: '2',
      gift_product_id: '3',
      gift_quantity: '1',
      start_date: '2026-11-20T00:00:00.000Z',
      end_date: '2026-12-20T00:00:00.000Z',
    })).resolves.toEqual({ success: true, message: 'Created successfully', id: 17 });

    expect(prismaMock.buyXGetYPromotion.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        name: 'Mua hai tặng một',
        name_vi: 'Mua hai tặng một',
        name_en: 'Mua hai tặng một',
        buy_product_id: 1,
        buy_quantity: 2,
        gift_product_id: 3,
        gift_quantity: 1,
        status: 'active',
      }),
    }));
  });

  it('rejects promotion when start_date >= end_date', async () => {
    await expect(service.createPromotion({
      name: 'Invalid',
      buy_product_id: 1,
      buy_quantity: 1,
      gift_product_id: 2,
      gift_quantity: 1,
      start_date: '2026-12-20T00:00:00.000Z',
      end_date: '2026-11-20T00:00:00.000Z',
    })).rejects.toThrow();
    expect(prismaMock.buyXGetYPromotion.create).not.toHaveBeenCalled();
  });

  it('rejects promotion when buy_quantity or gift_quantity is non-positive', async () => {
    await expect(service.createPromotion({
      name: 'Invalid Qty',
      buy_product_id: 1,
      buy_quantity: 0,
      gift_product_id: 2,
      gift_quantity: 1,
      start_date: '2026-11-20T00:00:00.000Z',
      end_date: '2026-12-20T00:00:00.000Z',
    })).rejects.toThrow('buy_quantity must be greater than 0');

    await expect(service.createPromotion({
      name: 'Invalid Gift Qty',
      buy_product_id: 1,
      buy_quantity: 1,
      gift_product_id: 2,
      gift_quantity: 0,
      start_date: '2026-11-20T00:00:00.000Z',
      end_date: '2026-12-20T00:00:00.000Z',
    })).rejects.toThrow('gift_quantity must be greater than 0');
  });

  it('partial updatePromotion omits undefined numeric/date fields instead of writing NaN', async () => {
    txMock.buyXGetYPromotion.updateMany.mockResolvedValue({ count: 1 });
    txMock.buyXGetYPromotion.findUnique.mockResolvedValue({
      id: 9,
      start_date: new Date('2026-01-01T00:00:00.000Z'),
      end_date: new Date('2027-01-01T00:00:00.000Z'),
      total_gifts_issued: 0,
      total_gift_limit: null,
      buy_product_id: 1,
      gift_product_id: 3,
      buy_quantity: 2,
      gift_quantity: 1,
    });
    txMock.orderItem.count.mockResolvedValue(0);
    txMock.buyXGetYPromotion.update.mockResolvedValue({ id: 9 });
    await expect(service.updatePromotion('9', { name: 'Updated name' })).resolves.toEqual({
      success: true,
      message: 'Updated successfully',
    });
    const updateArg = txMock.buyXGetYPromotion.update.mock.calls[0][0];
    expect(updateArg.data.buy_product_id).toBeUndefined();
    expect(updateArg.data.start_date).toBeUndefined();
    expect(updateArg.data.end_date).toBeUndefined();
  });

  it('rejects creating a promotion when buy or gift product is inactive or missing', async () => {
    prismaMock.product.findMany.mockResolvedValue([{ id: 1 }]);
    await expect(service.createPromotion({
      name_vi: 'Mua một tặng một',
      buy_product_id: 1,
      buy_quantity: 1,
      gift_product_id: 999,
      gift_quantity: 1,
      start_date: '2026-11-20T00:00:00.000Z',
      end_date: '2026-12-20T00:00:00.000Z',
    })).rejects.toBeInstanceOf(BadRequestException);
    expect(prismaMock.buyXGetYPromotion.create).not.toHaveBeenCalled();
  });

  it('returns 404 when updating a promotion that does not exist', async () => {
    txMock.buyXGetYPromotion.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.updatePromotion('999', { name: 'Missing' })).rejects.toBeInstanceOf(NotFoundException);
  });

  it('soft deletes a promotion', async () => {
    prismaMock.buyXGetYPromotion.update.mockResolvedValue({ id: 9, is_active: false });
    await expect(service.deletePromotion('9')).resolves.toEqual({
      success: true,
      message: 'Deleted successfully',
    });
    expect(prismaMock.buyXGetYPromotion.update).toHaveBeenCalledWith({
      where: { id: 9 },
      data: { is_active: false },
    });
  });
});
