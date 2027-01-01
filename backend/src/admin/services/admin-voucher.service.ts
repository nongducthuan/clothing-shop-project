import { BadRequestException, Injectable, InternalServerErrorException, NotFoundException } from '@nestjs/common';
import { ApplyScope, Gender, Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { getErrorMessage } from '../../utils/errorMessage';

export interface VoucherPayload {
  code?: string;
  discount_percent?: string | number;
  max_discount_amount?: string | number;
  min_order_value?: string | number;
  usage_limit?: string | number;
  start_date?: string | Date | null;
  end_date?: string | Date | null;
  apply_scope?: string;
  productIds?: number[];
  categoryIds?: number[];
}

@Injectable()
export class AdminVoucherService {
  constructor(private readonly prisma: PrismaService) {}

  private parseApplyScope(value: unknown): ApplyScope {
    if (value === ApplyScope.all || value === ApplyScope.category || value === ApplyScope.product) return value;
    throw new BadRequestException({ success: false, message: 'Invalid apply scope' });
  }

  private validateScopeTargets(applyScope: ApplyScope, payload: VoucherPayload) {
    if (applyScope === ApplyScope.category && (!Array.isArray(payload.categoryIds) || payload.categoryIds.length === 0)) {
      throw new BadRequestException({ success: false, message: 'Vui lòng chọn ít nhất một danh mục!' });
    }
    if (applyScope === ApplyScope.product && (!Array.isArray(payload.productIds) || payload.productIds.length === 0)) {
      throw new BadRequestException({ success: false, message: 'Vui lòng chọn ít nhất một sản phẩm!' });
    }
  }

  private validateVoucherConstraints(payload: VoucherPayload, requireDiscount = false, allowExhaustedUsageLimit = false) {
    if (requireDiscount || (payload.discount_percent != null && payload.discount_percent !== '')) {
      const discount = Number(payload.discount_percent);
      if (payload.discount_percent == null || payload.discount_percent === '' || !Number.isFinite(discount) || discount <= 0 || discount > 100) {
        throw new BadRequestException({ success: false, message: 'Phần trăm giảm giá phải từ 1 đến 100%!' });
      }
    }
    if (payload.min_order_value != null && payload.min_order_value !== '') {
      const minVal = Number(payload.min_order_value);
      if (!Number.isFinite(minVal) || minVal < 0) {
        throw new BadRequestException({ success: false, message: 'Giá trị đơn tối thiểu không được âm!' });
      }
    }
    if (payload.max_discount_amount != null && payload.max_discount_amount !== '') {
      const maxDiscount = Number(payload.max_discount_amount);
      if (!Number.isFinite(maxDiscount) || maxDiscount < 0) {
        throw new BadRequestException({ success: false, message: 'Mức giảm tối đa không được âm!' });
      }
    }
    if (payload.usage_limit != null && payload.usage_limit !== '') {
      const limit = Number(payload.usage_limit);
      // B-8: float usage_limit would fail Prisma Int field → require integer
      const minimumLimit = allowExhaustedUsageLimit ? 0 : 1;
      if (!Number.isSafeInteger(limit) || limit < minimumLimit || limit > 2_147_483_647) {
        throw new BadRequestException({
          success: false,
          message: allowExhaustedUsageLimit
            ? 'Lượt sử dụng còn lại phải là số nguyên không âm!'
            : 'Lượt sử dụng tối đa phải là số nguyên từ 1 trở lên!',
        });
      }
    }
  }

  private parseOptionalDate(value: string | Date | null | undefined, label: string): Date | null {
    if (!value) return null;
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) {
      throw new BadRequestException({ success: false, message: `${label} không hợp lệ!` });
    }
    return parsed;
  }

  private validateDateRange(start: Date | null | undefined, end: Date | null | undefined) {
    if (start && end && !Number.isNaN(start.getTime()) && !Number.isNaN(end.getTime()) && start >= end) {
      throw new BadRequestException({ success: false, message: 'Thời gian bắt đầu phải trước thời gian kết thúc!' });
    }
  }

  private parsePositiveIdList(ids: number[], label: string): number[] {
    const parsed = ids.map((raw) => {
      const id = Number(raw);
      if (!Number.isSafeInteger(id) || id <= 0 || id > 2_147_483_647) {
        throw new BadRequestException({ success: false, message: `Invalid ${label} ID.` });
      }
      return id;
    });
    return [...new Set(parsed)];
  }

  private isDuplicateCodeError(error: Prisma.PrismaClientKnownRequestError): boolean {
    const target = error.meta?.target;
    if (Array.isArray(target)) return target.includes('code');
    return typeof target === 'string' && target.includes('code');
  }

  private relationData(payload: VoucherPayload, voucherId: number) {
    if (payload.apply_scope === 'category' && payload.categoryIds?.length) {
      return this.parsePositiveIdList(payload.categoryIds, 'category')
        .map((categoryId) => ({ voucher_id: voucherId, category_id: categoryId }));
    }
    if (payload.apply_scope === 'product' && payload.productIds?.length) {
      return this.parsePositiveIdList(payload.productIds, 'product')
        .map((productId) => ({ voucher_id: voucherId, product_id: productId }));
    }
    return [];
  }

  async create(payload: VoucherPayload) {
    try {
      const applyScope = this.parseApplyScope(payload.apply_scope);
      this.validateScopeTargets(applyScope, payload);
      this.validateVoucherConstraints(payload, true);
      const code = typeof payload.code === 'string' ? payload.code.trim() : '';
      if (!code) {
        throw new BadRequestException({ success: false, message: 'Mã voucher không được để trống!' });
      }
      const startDate = this.parseOptionalDate(payload.start_date, 'Thời gian bắt đầu');
      const endDate = this.parseOptionalDate(payload.end_date, 'Thời gian kết thúc');
      this.validateDateRange(startDate, endDate);

      await this.prisma.$transaction(async (tx) => {
        const voucher = await tx.voucher.create({
          data: {
            code,
            discount_percent: payload.discount_percent != null && payload.discount_percent !== '' ? Number(payload.discount_percent) : null,
            max_discount_amount: payload.max_discount_amount != null && payload.max_discount_amount !== '' ? Number(payload.max_discount_amount) : null,
            min_order_value: payload.min_order_value != null && payload.min_order_value !== '' ? Number(payload.min_order_value) : 0,
            usage_limit: payload.usage_limit != null && payload.usage_limit !== '' ? Number(payload.usage_limit) : null,
            start_date: startDate,
            end_date: endDate,
            apply_scope: applyScope,
            status: true,
          },
        });
        const data = this.relationData(payload, voucher.id);
        if (payload.apply_scope === 'category' && data.length) await tx.voucherCategory.createMany({ data: data as never, skipDuplicates: true });
        if (payload.apply_scope === 'product' && data.length) await tx.productVoucher.createMany({ data: data as never, skipDuplicates: true });
      });
      return { success: true, message: 'Voucher Created Successfully!' };
    } catch (error) {
      if (error instanceof BadRequestException) throw error;
      console.error('BACKEND ERROR:', getErrorMessage(error));
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        if (this.isDuplicateCodeError(error)) {
          throw new BadRequestException({ success: false, message: 'Mã voucher này đã tồn tại. Vui lòng nhập mã khác!' });
        }
        throw new BadRequestException({ success: false, message: 'Dữ liệu liên kết voucher bị trùng lặp.' });
      }
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2003') {
        throw new BadRequestException({ success: false, message: 'Sản phẩm hoặc danh mục được chọn không tồn tại.' });
      }
      throw new InternalServerErrorException({ success: false, message: 'Server error creating voucher' });
    }
  }

  async update(id: string, payload: VoucherPayload) {
    try {
      const applyScope = this.parseApplyScope(payload.apply_scope);
      this.validateScopeTargets(applyScope, payload);
      this.validateVoucherConstraints(payload, true, true);
      const code = typeof payload.code === 'string' ? payload.code.trim() : '';
      if (!code) {
        throw new BadRequestException({ success: false, message: 'Mã voucher không được để trống!' });
      }
      const startDate = payload.start_date !== undefined ? this.parseOptionalDate(payload.start_date, 'Thời gian bắt đầu') : undefined;
      const endDate = payload.end_date !== undefined ? this.parseOptionalDate(payload.end_date, 'Thời gian kết thúc') : undefined;

      const discountPercent = payload.discount_percent != null && payload.discount_percent !== '' ? Number(payload.discount_percent) : null;
      const maxDiscountAmount = payload.max_discount_amount != null && payload.max_discount_amount !== '' ? Number(payload.max_discount_amount) : null;
      const voucherId = Number(id);
      if (!Number.isInteger(voucherId) || voucherId <= 0) {
        throw new BadRequestException({ success: false, message: 'Invalid voucher ID.' });
      }

      await this.prisma.$transaction(async (tx) => {
        // Lock the voucher row before checking its order history. This prevents an
        // order from applying the old terms while an admin changes displayed terms.
        const lockResult = await tx.voucher.updateMany({
          where: { id: voucherId },
          data: { used_count: { increment: 0 } },
        });
        if (lockResult.count === 0) {
          throw new NotFoundException({ success: false, message: 'Voucher not found.' });
        }
        const existing = await tx.voucher.findUnique({ where: { id: voucherId } });
        if (!existing) throw new NotFoundException({ success: false, message: 'Voucher not found.' });
        this.validateDateRange(
          startDate !== undefined ? startDate : existing.start_date,
          endDate !== undefined ? endDate : existing.end_date,
        );
        const hasOrders = await tx.order.count({ where: { voucher_id: voucherId } }) > 0;
        if (hasOrders && (
          existing.code !== code ||
          (existing.discount_percent === null ? null : Number(existing.discount_percent)) !== discountPercent ||
          (existing.max_discount_amount === null ? null : Number(existing.max_discount_amount)) !== maxDiscountAmount
        )) {
          throw new BadRequestException({
            success: false,
            message: 'Voucher code and displayed discount terms cannot change after the voucher has been used in an order.',
          });
        }

        await tx.voucher.update({
          where: { id: voucherId },
          data: {
            code,
            discount_percent: discountPercent,
            max_discount_amount: maxDiscountAmount,
            min_order_value: payload.min_order_value != null && payload.min_order_value !== '' ? Number(payload.min_order_value) : 0,
            usage_limit: payload.usage_limit != null && payload.usage_limit !== '' ? Number(payload.usage_limit) : null,
            ...(startDate !== undefined && { start_date: startDate }),
            ...(endDate !== undefined && { end_date: endDate }),
            apply_scope: applyScope,
          },
        });
        await tx.voucherCategory.deleteMany({ where: { voucher_id: voucherId } });
        await tx.productVoucher.deleteMany({ where: { voucher_id: voucherId } });
        const data = this.relationData(payload, voucherId);
        if (payload.apply_scope === 'category' && data.length) await tx.voucherCategory.createMany({ data: data as never, skipDuplicates: true });
        if (payload.apply_scope === 'product' && data.length) await tx.productVoucher.createMany({ data: data as never, skipDuplicates: true });
      });
      return { success: true, message: 'Voucher updated successfully!' };
    } catch (error) {
      if (error instanceof BadRequestException) throw error;
      if (error instanceof NotFoundException) throw error;
      console.error('UPDATE VOUCHER ERROR:', getErrorMessage(error));
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        if (this.isDuplicateCodeError(error)) {
          throw new BadRequestException({ success: false, message: 'Mã voucher (code) này đã tồn tại. Vui lòng nhập mã khác!' });
        }
        throw new BadRequestException({ success: false, message: 'Dữ liệu liên kết voucher bị trùng lặp.' });
      }
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2003') {
        throw new BadRequestException({ success: false, message: 'Sản phẩm hoặc danh mục được chọn không tồn tại.' });
      }
      throw new InternalServerErrorException({ success: false, message: 'Server error updating voucher' });
    }
  }

  async findAll(includeDeleted: boolean) {
    try {
      const vouchers = await this.prisma.voucher.findMany({
        where: includeDeleted ? undefined : { status: true },
        orderBy: { created_at: 'desc' },
        include: {
          product_vouchers: { select: { product_id: true } },
          voucher_categories: { select: { category_id: true } },
        },
      });
      const data = vouchers.map(({ product_vouchers, voucher_categories, ...voucher }) => ({
        ...voucher,
        productIds: product_vouchers.map((entry) => entry.product_id),
        categoryIds: voucher_categories.map((entry) => entry.category_id),
      }));
      return { success: true, data };
    } catch (error) {
      throw new InternalServerErrorException({ success: false, message: getErrorMessage(error) });
    }
  }

  async toggleStatus(id: string, status: unknown) {
    try {
      const voucherId = Number(id);
      if (!Number.isInteger(voucherId) || voucherId <= 0) {
        throw new BadRequestException({ success: false, message: 'Invalid voucher ID.' });
      }
      // B-7: Boolean(Number("true")) === false. Parse boolean properly.
      let boolStatus: boolean;
      if (typeof status === 'boolean') {
        boolStatus = status;
      } else if (status === 'true' || status === '1' || status === 1) {
        boolStatus = true;
      } else if (status === 'false' || status === '0' || status === 0) {
        boolStatus = false;
      } else {
        throw new BadRequestException({ success: false, message: 'Invalid status value. Use true or false.' });
      }
      const result = await this.prisma.voucher.updateMany({ where: { id: voucherId }, data: { status: boolStatus } });
      if (result.count === 0) throw new NotFoundException({ success: false, message: 'Voucher not found.' });
      return { success: true, message: 'Voucher status updated successfully!' };
    } catch (error) {
      if (error instanceof BadRequestException || error instanceof NotFoundException) throw error;
      throw new InternalServerErrorException({ success: false, message: getErrorMessage(error) });
    }
  }

  async remove(id: string) {
    try {
      const voucherId = Number(id);
      if (!Number.isInteger(voucherId) || voucherId <= 0) {
        throw new BadRequestException({ success: false, message: 'Invalid voucher ID.' });
      }
      let codeReleased = false;
      await this.prisma.$transaction(async (tx) => {
        const lockResult = await tx.voucher.updateMany({ where: { id: voucherId }, data: { status: false } });
        if (lockResult.count === 0) {
          throw new NotFoundException({ success: false, message: 'Voucher not found or already deleted!' });
        }
        const voucher = await tx.voucher.findUnique({ where: { id: voucherId } });
        if (!voucher) throw new NotFoundException({ success: false, message: 'Voucher not found or already deleted!' });
        const hasOrders = await tx.order.count({ where: { voucher_id: voucherId } }) > 0;
        if (!hasOrders) {
          const codeBase = `__deleted_${voucher.id}_${Date.now()}`;
          let releasedCode = codeBase;
          let suffix = 1;
          while (await tx.voucher.findUnique({ where: { code: releasedCode }, select: { id: true } })) {
            releasedCode = `${codeBase}_${suffix++}`;
          }
          await tx.voucher.update({ where: { id: voucherId }, data: { code: releasedCode } });
          codeReleased = true;
        }
      });
      return {
        success: true,
        message: codeReleased
          ? 'Voucher deleted successfully! The code has been released for reuse.'
          : 'Voucher disabled successfully. Its code was kept for existing order history.',
      };
    } catch (error) {
      if (error instanceof NotFoundException) throw error;
      if (error instanceof BadRequestException) throw error;
      console.error('Remove Voucher Error:', error);
      throw new InternalServerErrorException({ success: false, message: 'System error while deleting voucher.' });
    }
  }

  async getDetails(id: string) {
    try {
      const voucherId = Number(id);
      if (!Number.isInteger(voucherId) || voucherId <= 0) throw new BadRequestException({ success: false, message: 'Invalid voucher ID.' });
      const voucher = await this.prisma.voucher.findUnique({
        where: { id: voucherId },
        include: { product_vouchers: { include: { product: true } }, voucher_categories: { include: { category: true } } },
      });
      if (!voucher) throw new NotFoundException({ success: false, message: 'Voucher not found' });
      let details: Array<{ name: string; name_vi: string | null; name_en: string | null; gender: Gender }> = [];
      if (voucher.apply_scope === 'product') details = voucher.product_vouchers.map((entry) => ({ name: entry.product.name, name_vi: entry.product.name_vi, name_en: entry.product.name_en, gender: entry.product.gender }));
      if (voucher.apply_scope === 'category') details = voucher.voucher_categories.map((entry) => ({ name: entry.category.name, name_vi: entry.category.name_vi, name_en: entry.category.name_en, gender: entry.category.gender }));
      return { success: true, details };
    } catch (error) {
      if (error instanceof BadRequestException || error instanceof NotFoundException) throw error;
      throw new InternalServerErrorException({ success: false, error: getErrorMessage(error) });
    }
  }
}
