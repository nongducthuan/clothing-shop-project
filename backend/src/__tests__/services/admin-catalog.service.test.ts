import { BadRequestException, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AdminCatalogService } from '../../admin/services/admin-catalog.service';
import { AdminBannerService } from '../../admin/services/admin-banner.service';
import { AdminProductVariantService } from '../../admin/services/admin-product-variant.service';
import { AdminCategoryService } from '../../admin/services/admin-category.service';
import { AdminMembershipService } from '../../admin/services/admin-membership.service';

const prismaMock = {
  banner: { findMany: jest.fn(), create: jest.fn(), update: jest.fn(), delete: jest.fn() },
  category: { findUnique: jest.fn(), update: jest.fn() },
  productColor: { create: jest.fn(), delete: jest.fn() },
  productSize: { findFirst: jest.fn(), create: jest.fn(), update: jest.fn(), delete: jest.fn(), findUnique: jest.fn() },
  product: { findMany: jest.fn(), count: jest.fn() },
  membership: { findMany: jest.fn(), create: jest.fn(), update: jest.fn() },
  user: { updateMany: jest.fn() },
  $transaction: jest.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb(prismaMock)),
};
const prisma = prismaMock as unknown as PrismaService;
const service = new AdminCatalogService(
  new AdminBannerService(prisma),
  new AdminProductVariantService(prisma),
  new AdminCategoryService(prisma),
  new AdminMembershipService(prisma),
);

beforeEach(() => jest.clearAllMocks());

describe('AdminCatalogService', () => {
  it('creates banners with canonical/localized title fallbacks', async () => {
    prismaMock.banner.create.mockResolvedValue({ id: 14 });
    await expect(service.addBanner({
      image_url: '/banner.jpg',
      title_vi: 'Khuyến mãi',
      subtitle: 'Sale',
    })).resolves.toEqual({ id: 14, message: 'Banner added successfully' });
    expect(prismaMock.banner.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        title: 'Khuyến mãi',
        title_vi: 'Khuyến mãi',
        title_en: 'Khuyến mãi',
      }),
    }));
  });

  it('returns the prior validation errors for invalid size input', async () => {
    await expect(service.addSize('2', { size: '', stock: 3 })).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.addSize('2', { size: 'M', stock: -1 })).rejects.toBeInstanceOf(BadRequestException);
    expect(prismaMock.productSize.findFirst).not.toHaveBeenCalled();
  });

  it('prevents duplicate size creation unless increment was requested', async () => {
    prismaMock.productSize.findFirst.mockResolvedValue({ id: 4, stock: 7 });
    await expect(service.addSize('2', { size: 'M', stock: 2 })).rejects.toBeInstanceOf(BadRequestException);
    prismaMock.productSize.update.mockResolvedValue({ id: 4, stock: 9 });
    await expect(service.addSize('2', { size: 'M', stock: 2, increment: true })).resolves.toEqual({ id: 4 });
    expect(prismaMock.productSize.update).toHaveBeenCalledWith({
      where: { id: 4 },
      data: { stock: { increment: 2 } },
    });
  });

  it('returns 404 when updating a size that does not exist', async () => {
    prismaMock.productSize.findUnique.mockResolvedValue(null);
    await expect(service.updateSize('404', 10)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('sets stock to an absolute non-negative integer', async () => {
    prismaMock.productSize.findUnique.mockResolvedValue({ id: 3 });
    prismaMock.productSize.update.mockResolvedValue({ id: 3, stock: 11 });
    await expect(service.updateSize('3', 11)).resolves.toEqual({ id: 3, stock: 11 });
    expect(prismaMock.productSize.update).toHaveBeenCalledWith({
      where: { id: 3 },
      data: { stock: 11 },
    });
  });

  it('flattens nested products, colors and sizes for the inventory response', async () => {
    prismaMock.product.findMany.mockResolvedValue([{
      id: 7,
      name: 'T-shirt',
      colors: [{ color_name: 'Black', sizes: [{ size: 'M', stock: 5 }] }],
    }]);
    await expect(service.getInventory()).resolves.toEqual({
      success: true,
      inventory: [{
        product_id: 7,
        product_name: 'T-shirt',
        color_name: 'Black',
        size: 'M',
        stock: 5,
      }],
    });
  });

  it('blocks changing category gender when products with a different gender exist', async () => {
    prismaMock.category.findUnique.mockResolvedValue({ id: 5, gender: 'male' });
    prismaMock.product.count.mockResolvedValue(2);

    await expect(service.updateCategory('5', { name: 'Shirts', gender: 'unisex' }))
      .rejects.toBeInstanceOf(BadRequestException);

    expect(prismaMock.category.update).not.toHaveBeenCalled();
  });

  it('recalculates user memberships when a membership tier is deleted', async () => {
    prismaMock.membership.update.mockResolvedValue({ id: 2, is_active: false });
    prismaMock.membership.findMany.mockResolvedValue([
      { id: 1, min_spending: 0, is_active: true },
    ]);
    prismaMock.user.updateMany.mockResolvedValue({ count: 3 });

    await expect(service.deleteMembership('2')).resolves.toEqual({
      message: 'Membership tier deleted successfully',
    });

    expect(prismaMock.membership.update).toHaveBeenCalledWith({
      where: { id: 2 },
      data: { is_active: false },
    });
    expect(prismaMock.user.updateMany).toHaveBeenCalledWith({
      where: {
        total_spent: { gte: 0 },
        NOT: { membership_id: 1 },
      },
      data: { membership_id: 1 },
    });
  });
});
