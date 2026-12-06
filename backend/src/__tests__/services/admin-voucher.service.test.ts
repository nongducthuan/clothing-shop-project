import { BadRequestException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AdminVoucherService } from '../../admin/services/admin-voucher.service';

const prismaMock = {
  voucher: { findUnique: jest.fn() },
  $transaction: jest.fn(),
};

const txMock = {
  voucher: {
    updateMany: jest.fn(),
    findUnique: jest.fn(),
    update: jest.fn(),
  },
  order: { count: jest.fn() },
  voucherCategory: { deleteMany: jest.fn() },
  productVoucher: { deleteMany: jest.fn() },
};

const service = new AdminVoucherService(prismaMock as unknown as PrismaService);

beforeEach(() => {
  jest.clearAllMocks();
  prismaMock.$transaction.mockImplementation(
    async (callback: (tx: typeof txMock) => unknown) => callback(txMock),
  );
  txMock.voucher.updateMany.mockResolvedValue({ count: 1 });
  txMock.voucher.findUnique.mockResolvedValue({
    id: 7,
    start_date: new Date('2026-01-20T00:00:00.000Z'),
    end_date: new Date('2026-01-30T00:00:00.000Z'),
    code: 'SALE10',
    discount_percent: 10,
    max_discount_amount: null,
  });
  txMock.order.count.mockResolvedValue(0);
  txMock.voucher.update.mockResolvedValue({ id: 7 });
  txMock.voucherCategory.deleteMany.mockResolvedValue({ count: 0 });
  txMock.productVoucher.deleteMany.mockResolvedValue({ count: 0 });
});

describe('AdminVoucherService.update', () => {
  it('allows saving an exhausted voucher with zero remaining uses', async () => {
    await service.update('7', {
      code: 'SALE10',
      discount_percent: 10,
      usage_limit: 0,
      apply_scope: 'all',
    });

    expect(txMock.voucher.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 7 },
      data: expect.objectContaining({ usage_limit: 0 }),
    }));
  });

  it('validates a partial date update against the voucher row read under lock', async () => {
    // A stale pre-transaction read would allow Jan 1 < Jan 10, while the row
    // read after locking starts on Jan 20.
    prismaMock.voucher.findUnique.mockResolvedValue({
      start_date: new Date('2026-01-01T00:00:00.000Z'),
      end_date: new Date('2026-01-30T00:00:00.000Z'),
    });

    await expect(service.update('7', {
      code: 'SALE10',
      discount_percent: 10,
      apply_scope: 'all',
      end_date: '2026-01-10T00:00:00.000Z',
    })).rejects.toBeInstanceOf(BadRequestException);

    expect(prismaMock.voucher.findUnique).not.toHaveBeenCalled();
    expect(txMock.voucher.update).not.toHaveBeenCalled();
  });
});

describe('AdminVoucherService.create', () => {
  it('still rejects a new voucher with a zero use limit', async () => {
    await expect(service.create({
      code: 'SAVE',
      discount_percent: 10,
      usage_limit: 0,
      apply_scope: 'all',
    })).rejects.toBeInstanceOf(BadRequestException);

    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });
});
