import {
  BadRequestException,
  ConflictException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, SizeEnum } from '../../generated/prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { getErrorMessage } from '../../utils/errorMessage';
import type { ColorPayload, SizePayload } from './admin-catalog.types';

@Injectable()
export class AdminProductVariantService {
  constructor(private readonly prisma: PrismaService) {}

  private parseId(value: string, fieldName: string): number {
    const id = Number(value);
    if (!Number.isSafeInteger(id) || id <= 0 || id > 2_147_483_647) {
      throw new BadRequestException({ message: `Invalid ${fieldName}` });
    }
    return id;
  }

  async addColor(productId: string, payload: ColorPayload) {
    try {
      const { color_name, color_name_vi, color_name_en, color_code, image_url } = payload;
      const numericProductId = this.parseId(productId, 'product id');
      const baseName = (color_name || color_name_vi || color_name_en || '').trim();
      if (!baseName) {
        throw new BadRequestException({ message: 'Color name is required' });
      }
      if (baseName.length > 50 || [color_name_vi, color_name_en].some((name) => typeof name === 'string' && name.length > 50)) {
        throw new BadRequestException({ message: 'Color names must be 50 characters or fewer' });
      }
      if (!image_url || !String(image_url).trim() || String(image_url).length > 512) {
        throw new BadRequestException({ message: 'Color image_url is required' });
      }
      if (color_code != null && color_code.length > 10) throw new BadRequestException({ message: 'Color code must be 10 characters or fewer' });
      const color = await this.prisma.productColor.create({
        data: {
          product_id: numericProductId,
          color_name: baseName,
          color_name_vi: color_name_vi || baseName || null,
          color_name_en: color_name_en || baseName || null,
          color_code,
          image_url: String(image_url),
        },
      });
      return { id: color.id };
    } catch (error) {
      if (error instanceof BadRequestException) throw error;
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2003') {
        throw new NotFoundException({ message: 'Product not found' });
      }
      console.error(error);
      throw new InternalServerErrorException({ message: 'Server error' });
    }
  }

  async removeColor(id: string) {
    try {
      const colorId = this.parseId(id, 'color id');
      const orderItemCount = await this.prisma.orderItem.count({ where: { color_id: colorId } });
      if (orderItemCount > 0) {
        throw new BadRequestException({ message: 'Cannot delete color because existing orders reference it.' });
      }
      await this.prisma.productColor.delete({ where: { id: colorId } });
      return { message: 'Color deleted successfully' };
    } catch (error) {
      if (error instanceof BadRequestException) throw error;
      if (error instanceof NotFoundException) throw error;
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') {
        throw new NotFoundException({ message: 'Color not found' });
      }
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2003') {
        throw new ConflictException({ message: 'Color is still referenced by existing records.' });
      }
      console.error(error);
      throw new InternalServerErrorException({ message: 'Server error' });
    }
  }

  async addSize(colorId: string, payload: SizePayload) {
    try {
      const { size, stock, increment } = payload;
      const stockNumber = Number(stock);
      if (!size || typeof size !== 'string' || !Object.values(SizeEnum).includes(size as SizeEnum)) {
        throw new BadRequestException({ message: 'Invalid size. Must be one of: XS, S, M, L, XL, XXL' });
      }
      const numericColorId = this.parseId(colorId, 'color id');
      if (!Number.isSafeInteger(stockNumber) || stockNumber < 0 || stockNumber > 2_147_483_647) {
        throw new BadRequestException({ message: 'Stock must be a non-negative integer' });
      }

      return await this.prisma.$transaction(async (tx) => {
        const existing = await tx.productSize.findFirst({
          where: {
            color_id: numericColorId,
            size: size as Prisma.ProductSizeWhereInput['size'],
          },
        });

        if (existing) {
          if (increment) {
            if (existing.stock + stockNumber > 2_147_483_647) {
              throw new BadRequestException({ message: 'Stock exceeds the supported maximum' });
            }
            await tx.productSize.update({
              where: { id: existing.id },
              data: { stock: { increment: stockNumber } },
            });
            return { id: existing.id };
          }
          throw new BadRequestException({ message: 'Size already exists' });
        }

        const newSize = await tx.productSize.create({
          data: {
            color_id: numericColorId,
            size: size as Prisma.ProductSizeUncheckedCreateInput['size'],
            stock: stockNumber,
          },
        });
        return { id: newSize.id };
      });
    } catch (error) {
      if (error instanceof BadRequestException) throw error;
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new BadRequestException({ message: 'Size already exists' });
      }
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2003') {
        throw new NotFoundException({ message: 'Color not found' });
      }
      console.error(error);
      throw new InternalServerErrorException({ message: getErrorMessage(error, 'Server error') });
    }
  }

  async removeSize(id: string) {
    try {
      const sizeId = this.parseId(id, 'size id');
      const orderItemCount = await this.prisma.orderItem.count({ where: { size_id: sizeId } });
      if (orderItemCount > 0) {
        throw new BadRequestException({ message: 'Cannot delete size because existing orders reference it.' });
      }
      await this.prisma.productSize.delete({ where: { id: sizeId } });
      return { message: 'Size deleted successfully' };
    } catch (error) {
      if (error instanceof BadRequestException) throw error;
      if (error instanceof NotFoundException) throw error;
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') {
        throw new NotFoundException({ message: 'Size not found' });
      }
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2003') {
        throw new ConflictException({ message: 'Size is still referenced by existing records.' });
      }
      console.error(error);
      throw new InternalServerErrorException({ message: 'Server error' });
    }
  }

  async updateSize(id: string, stock: number | string) {
    const sizeId = this.parseId(id, 'size id');
    const stockValue = Number(stock);
    if (!Number.isSafeInteger(stockValue) || stockValue < 0 || stockValue > 2_147_483_647) {
      throw new BadRequestException({ message: 'Stock must be a non-negative integer' });
    }

    try {
      const existing = await this.prisma.productSize.findUnique({ where: { id: sizeId } });
      if (!existing) {
        throw new NotFoundException({ message: 'Size not found' });
      }
      return await this.prisma.productSize.update({
        where: { id: sizeId },
        data: { stock: stockValue },
      });
    } catch (error) {
      if (error instanceof NotFoundException) throw error;
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') {
        throw new NotFoundException({ message: 'Size not found' });
      }
      console.error(error);
      throw new InternalServerErrorException({ message: 'Server error' });
    }
  }

  async getInventory() {
    try {
      const inventory = await this.prisma.product.findMany({
        where: { is_active: true },
        select: {
          id: true,
          name: true,
          colors: {
            select: {
              color_name: true,
              sizes: { select: { size: true, stock: true } },
            },
          },
        },
      });

      const flattenedInventory: Array<{
        product_id: number;
        product_name: string;
        color_name: string;
        size: SizeEnum;
        stock: number;
      }> = [];

      for (const product of inventory) {
        for (const color of product.colors) {
          for (const size of color.sizes) {
            flattenedInventory.push({
              product_id: product.id,
              product_name: product.name,
              color_name: color.color_name,
              size: size.size,
              stock: size.stock,
            });
          }
        }
      }
      return { success: true, inventory: flattenedInventory };
    } catch (error) {
      console.error('Error fetching inventory:', error);
      throw new InternalServerErrorException({
        success: false,
        message: 'Failed to fetch inventory',
      });
    }
  }
}
