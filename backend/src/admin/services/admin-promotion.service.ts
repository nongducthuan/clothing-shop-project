import { BadRequestException, Injectable, InternalServerErrorException, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';

export interface PromotionPayload {
  name?: string;
  name_vi?: string | null;
  name_en?: string | null;
  buy_product_id?: number | string;
  buy_quantity?: number | string;
  gift_product_id?: number | string;
  gift_quantity?: number | string;
  start_date?: string | Date;
  end_date?: string | Date;
  max_gift_per_order?: number | string | null;
  total_gift_limit?: number | string | null;
  priority?: number | string;
  is_stackable?: boolean | string;
}

function getPrismaErrorCode(error: unknown): string | null {
  if (typeof error !== 'object' || error === null || !('code' in error)) return null;
  return typeof error.code === 'string' ? error.code : null;
}

@Injectable()
export class AdminPromotionService {
  constructor(private readonly prisma: PrismaService) {}

  async getAdminPromotions() {
    try {
      return await this.prisma.buyXGetYPromotion.findMany({
        where: { is_active: true },
        orderBy: { created_at: 'desc' },
      });
    } catch (error) {
      console.error('Error fetching admin promotions:', error);
      throw new InternalServerErrorException({ success: false, message: 'Server error' });
    }
  }

  private parseDate(value: string | Date | undefined, fieldName: string): Date {
    const date = new Date(value as string | Date);
    if (!value || Number.isNaN(date.getTime())) {
      throw new BadRequestException({ success: false, message: `Invalid ${fieldName}` });
    }
    return date;
  }

  private validateDateRange(startDate: Date, endDate: Date) {
    if (startDate >= endDate) {
      throw new BadRequestException({ success: false, message: 'start_date must be before end_date' });
    }
  }

  private validatePromotionConstraints(payload: PromotionPayload, requireQuantities = false) {
    // B-4: treat empty string as missing so Number("") === 0 is never persisted
    const buyQtyRaw = payload.buy_quantity;
    if (requireQuantities || (buyQtyRaw != null && buyQtyRaw !== '')) {
      const buyQty = Number(buyQtyRaw);
      if (buyQtyRaw == null || buyQtyRaw === '' || !Number.isSafeInteger(buyQty) || buyQty <= 0 || buyQty > 2_147_483_647) {
        throw new BadRequestException({ success: false, message: 'buy_quantity must be greater than 0' });
      }
    }
    const giftQtyRaw = payload.gift_quantity;
    if (requireQuantities || (giftQtyRaw != null && giftQtyRaw !== '')) {
      const giftQty = Number(giftQtyRaw);
      if (giftQtyRaw == null || giftQtyRaw === '' || !Number.isSafeInteger(giftQty) || giftQty <= 0 || giftQty > 2_147_483_647) {
        throw new BadRequestException({ success: false, message: 'gift_quantity must be greater than 0' });
      }
    }
    // B-5: empty optional fields must become null, not 0
    if (payload.max_gift_per_order != null && payload.max_gift_per_order !== '') {
      const maxGift = Number(payload.max_gift_per_order);
      if (!Number.isSafeInteger(maxGift) || maxGift <= 0 || maxGift > 2_147_483_647) {
        throw new BadRequestException({ success: false, message: 'max_gift_per_order must be greater than 0' });
      }
    }
    if (payload.total_gift_limit != null && payload.total_gift_limit !== '') {
      const totalLimit = Number(payload.total_gift_limit);
      if (!Number.isSafeInteger(totalLimit) || totalLimit < 0 || totalLimit > 2_147_483_647) {
        throw new BadRequestException({ success: false, message: 'total_gift_limit must be a non-negative integer' });
      }
    }
    if (payload.priority != null && payload.priority !== '') {
      const priority = Number(payload.priority);
      if (!Number.isSafeInteger(priority) || priority < -2_147_483_648 || priority > 2_147_483_647) {
        throw new BadRequestException({ success: false, message: 'priority must be a valid integer' });
      }
    }
    if (payload.is_stackable !== undefined && payload.is_stackable !== null &&
      typeof payload.is_stackable !== 'boolean' && payload.is_stackable !== 'true' && payload.is_stackable !== 'false') {
      throw new BadRequestException({ success: false, message: 'is_stackable must be true or false' });
    }
  }

  private parseProductId(value: number | string | undefined, fieldName: string): number {
    const productId = Number(value);
    if (!Number.isSafeInteger(productId) || productId <= 0 || productId > 2_147_483_647) {
      throw new BadRequestException({ success: false, message: `${fieldName} must be a positive integer` });
    }
    return productId;
  }

  private parsePromotionId(value: string): number {
    const id = Number(value);
    if (!Number.isSafeInteger(id) || id <= 0 || id > 2_147_483_647) {
      throw new BadRequestException({ success: false, message: 'Invalid promotion ID' });
    }
    return id;
  }

  async createPromotion(payload: PromotionPayload) {
    try {
      // B-4/B-5: require buy/gift quantities on create
      this.validatePromotionConstraints(payload, true);
      const buyProductId = this.parseProductId(payload.buy_product_id, 'buy_product_id');
      const giftProductId = this.parseProductId(payload.gift_product_id, 'gift_product_id');
      const startDate = this.parseDate(payload.start_date, 'start_date');
      const endDate = this.parseDate(payload.end_date, 'end_date');
      this.validateDateRange(startDate, endDate);

      // B-6: require at least one name field
      const baseName = payload.name || payload.name_vi || payload.name_en;
      if (!baseName || !String(baseName).trim()) {
        throw new BadRequestException({ success: false, message: 'Promotion name is required' });
      }
      const requiredProductIds = [...new Set([buyProductId, giftProductId])];
      const activeProducts = await this.prisma.product.findMany({
        where: { id: { in: requiredProductIds }, is_active: true, category: { is_active: true } },
        select: { id: true },
      });
      if (activeProducts.length !== requiredProductIds.length) {
        throw new BadRequestException({ success: false, message: 'The selected buy or gift product does not exist or is inactive.' });
      }
      const newPromotion = await this.prisma.buyXGetYPromotion.create({
        data: {
          name: baseName as string,
          name_vi: payload.name_vi || baseName || null,
          name_en: payload.name_en || baseName || null,
          buy_product_id: buyProductId,
          buy_quantity: Number(payload.buy_quantity),
          gift_product_id: giftProductId,
          gift_quantity: Number(payload.gift_quantity),
          start_date: startDate,
          end_date: endDate,
          // B-5: empty string optional fields → null, not 0
          max_gift_per_order: (payload.max_gift_per_order != null && payload.max_gift_per_order !== '') ? Number(payload.max_gift_per_order) : null,
          total_gift_limit: (payload.total_gift_limit != null && payload.total_gift_limit !== '') ? Number(payload.total_gift_limit) : null,
          priority: payload.priority != null ? Number(payload.priority) : 0,
          is_stackable: payload.is_stackable === true || payload.is_stackable === 'true',
          status: 'active',
        },
      });
      return { success: true, message: 'Created successfully', id: newPromotion.id };
    } catch (error) {
      if (error instanceof BadRequestException || error instanceof NotFoundException) throw error;
      if (getPrismaErrorCode(error) === 'P2003') {
        throw new BadRequestException({ success: false, message: 'The selected buy or gift product does not exist.' });
      }
      console.error('Error creating promotion:', error);
      throw new InternalServerErrorException({ success: false, message: 'Server error' });
    }
  }

  async updatePromotion(id: string, payload: PromotionPayload) {
    try {
      const promotionId = this.parsePromotionId(id);
      this.validatePromotionConstraints(payload);
      const buyProductId = payload.buy_product_id !== undefined
        ? this.parseProductId(payload.buy_product_id, 'buy_product_id')
        : undefined;
      const giftProductId = payload.gift_product_id !== undefined
        ? this.parseProductId(payload.gift_product_id, 'gift_product_id')
        : undefined;
      const startDate = payload.start_date !== undefined ? this.parseDate(payload.start_date, 'start_date') : undefined;
      const endDate = payload.end_date !== undefined ? this.parseDate(payload.end_date, 'end_date') : undefined;
      const baseName = payload.name || payload.name_vi || payload.name_en;
      await this.prisma.$transaction(async (tx) => {
        // Serialize admin edits with order-time gift reservations before reading history.
        const lock = await tx.buyXGetYPromotion.updateMany({
          where: { id: promotionId },
          data: { total_gifts_issued: { increment: 0 } },
        });
        if (lock.count === 0) throw new NotFoundException({ success: false, message: 'Promotion not found.' });
        const existing = await tx.buyXGetYPromotion.findUnique({ where: { id: promotionId } });
        if (!existing) throw new NotFoundException({ success: false, message: 'Promotion not found.' });

        this.validateDateRange(startDate ?? existing.start_date, endDate ?? existing.end_date);
        const nextTotalGiftLimit = payload.total_gift_limit !== undefined
          ? (payload.total_gift_limit != null && payload.total_gift_limit !== '' ? Number(payload.total_gift_limit) : null)
          : existing.total_gift_limit;
        if (nextTotalGiftLimit !== null && nextTotalGiftLimit < existing.total_gifts_issued) {
          throw new BadRequestException({ success: false, message: 'total_gift_limit cannot be lower than gifts already issued.' });
        }

        const orderItemCount = await tx.orderItem.count({ where: { promotion_id: promotionId } });
        if (orderItemCount > 0 && (
          (buyProductId ?? existing.buy_product_id) !== existing.buy_product_id ||
          (giftProductId ?? existing.gift_product_id) !== existing.gift_product_id ||
          (payload.buy_quantity != null && payload.buy_quantity !== '' && Number(payload.buy_quantity) !== existing.buy_quantity) ||
          (payload.gift_quantity != null && payload.gift_quantity !== '' && Number(payload.gift_quantity) !== existing.gift_quantity)
        )) {
          throw new BadRequestException({
            success: false,
            message: 'Promotion product and quantity terms cannot change after the promotion has been used in an order.',
          });
        }

        await tx.buyXGetYPromotion.update({
          where: { id: promotionId },
          data: {
            name: baseName || undefined,
            name_vi: payload.name_vi !== undefined ? (payload.name_vi || baseName || null) : undefined,
            name_en: payload.name_en !== undefined ? (payload.name_en || baseName || null) : undefined,
            ...(buyProductId !== undefined && { buy_product_id: buyProductId }),
            ...(payload.buy_quantity != null && payload.buy_quantity !== '' && { buy_quantity: Number(payload.buy_quantity) }),
            ...(giftProductId !== undefined && { gift_product_id: giftProductId }),
            ...(payload.gift_quantity != null && payload.gift_quantity !== '' && { gift_quantity: Number(payload.gift_quantity) }),
            ...(startDate !== undefined && { start_date: startDate }),
            ...(endDate !== undefined && { end_date: endDate }),
            ...(payload.max_gift_per_order !== undefined && {
              max_gift_per_order: (payload.max_gift_per_order != null && payload.max_gift_per_order !== '') ? Number(payload.max_gift_per_order) : null,
            }),
            ...(payload.total_gift_limit !== undefined && { total_gift_limit: nextTotalGiftLimit }),
            ...(payload.priority !== undefined && { priority: payload.priority != null ? Number(payload.priority) : 0 }),
            ...(payload.is_stackable !== undefined && {
              is_stackable: payload.is_stackable === true || payload.is_stackable === 'true',
            }),
          },
        });
      });
      return { success: true, message: 'Updated successfully' };
    } catch (error) {
      if (error instanceof BadRequestException || error instanceof NotFoundException) throw error;
      if (getPrismaErrorCode(error) === 'P2025') throw new NotFoundException({ success: false, message: 'Promotion not found.' });
      if (getPrismaErrorCode(error) === 'P2003') {
        throw new BadRequestException({ success: false, message: 'The selected buy or gift product does not exist.' });
      }
      console.error('Error updating promotion:', error);
      throw new InternalServerErrorException({ success: false, message: 'Server error' });
    }
  }

  async deletePromotion(id: string) {
    try {
      const promotionId = this.parsePromotionId(id);
      await this.prisma.buyXGetYPromotion.update({
        where: { id: promotionId },
        data: { is_active: false },
      });
      return { success: true, message: 'Deleted successfully' };
    } catch (error) {
      if (error instanceof BadRequestException || error instanceof NotFoundException) throw error;
      if (getPrismaErrorCode(error) === 'P2025') throw new NotFoundException({ success: false, message: 'Promotion not found.' });
      console.error('Error deleting promotion:', error);
      throw new InternalServerErrorException({ success: false, message: 'Server error' });
    }
  }
}
