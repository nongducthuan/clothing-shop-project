import {
  BadRequestException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../prisma/prisma.service';

const DEFAULT_PAGE_SIZE = 50;
const MAX_PAGE_SIZE = 100;
const GENDERS = ['male', 'female', 'unisex'] as const;

export interface AdminProductQuery {
  search?: string;
  gender?: string;
  category_ids?: string;
  category_id?: string;
  page?: string;
  limit?: string;
}

export interface AdminProductPayload {
  name?: string;
  name_vi?: string | null;
  name_en?: string | null;
  description?: string | null;
  description_vi?: string | null;
  description_en?: string | null;
  price?: string | number;
  import_price?: string | number;
  image_url?: string | null;
  gender?: string;
  category_id?: string | number;
}

@Injectable()
export class AdminProductService {
  constructor(private readonly prisma: PrismaService) {}

  private buildWhere(query: AdminProductQuery): Prisma.ProductWhereInput {
    const where: Prisma.ProductWhereInput = { is_active: true };
    const search = typeof query.search === 'string' ? query.search.trim() : '';
    if (search) {
      where.OR = [
        { name: { contains: search, mode: 'insensitive' } },
        { name_vi: { contains: search, mode: 'insensitive' } },
        { name_en: { contains: search, mode: 'insensitive' } },
      ];
    }

    const gender = typeof query.gender === 'string' ? query.gender.trim().toLowerCase() : '';
    if (gender && gender !== 'all') {
      if (!GENDERS.includes(gender as (typeof GENDERS)[number])) {
        throw new BadRequestException({ message: 'Invalid gender filter' });
      }
      where.gender = gender as Prisma.ProductWhereInput['gender'];
    }

    const categoryTokens = [query.category_ids, query.category_id]
      .filter((value): value is string => typeof value === 'string' && value.trim() !== '')
      .flatMap((value) => value.split(',').map((token) => token.trim()).filter((token) => token && token.toLowerCase() !== 'all'));
    const categoryIds = categoryTokens.map((value) => {
      const id = Number(value);
      if (!Number.isSafeInteger(id) || id <= 0 || id > 2_147_483_647) {
        throw new BadRequestException({ message: 'Invalid category filter' });
      }
      return id;
    });
    const uniqueCategoryIds = Array.from(new Set(categoryIds));
    if (uniqueCategoryIds.length) where.category_id = { in: uniqueCategoryIds };
    return where;
  }

  private parseProductId(value: string): number {
    const id = Number(value);
    if (!Number.isSafeInteger(id) || id <= 0 || id > 2_147_483_647) {
      throw new BadRequestException({ message: 'Invalid product id' });
    }
    return id;
  }

  private async validateGenderAndCategory(gender: unknown, categoryId: unknown) {
    if (typeof gender !== 'string' || !GENDERS.includes(gender as (typeof GENDERS)[number])) {
      throw new BadRequestException({ message: 'Invalid gender. Must be one of: male, female, unisex' });
    }
    const id = Number(categoryId);
    if (!Number.isInteger(id) || id <= 0) throw new BadRequestException({ message: 'Invalid category id' });
    const category = await this.prisma.category.findUnique({ where: { id }, select: { gender: true, is_active: true } });
    if (!category || !category.is_active) throw new BadRequestException({ message: 'Category not found' });
    if (category.gender !== gender) throw new BadRequestException({ message: 'Product gender must match category gender' });
  }

  async getProducts(query: AdminProductQuery) {
    try {
      const isPaginated = query.page !== undefined;
      const where = this.buildWhere(query);
      const page = Math.max(1, Number(query.page) || 1);
      const limit = Math.min(MAX_PAGE_SIZE, Math.max(1, Number(query.limit) || DEFAULT_PAGE_SIZE));
      const products = await this.prisma.product.findMany({
        where,
        include: { category: true, colors: { include: { sizes: true } } },
        orderBy: [{ gender: 'asc' }, { id: 'desc' }],
        ...(isPaginated ? { skip: (page - 1) * limit, take: limit } : {}),
      });
      const formattedProducts = products.map((product) => {
        const totalStock = product.colors.reduce((acc, color) => acc + color.sizes.reduce((sum, size) => sum + size.stock, 0), 0);
        return {
          ...product,
          category_name: product.category?.name,
          category_name_vi: product.category?.name_vi,
          category_name_en: product.category?.name_en,
          total_stock: totalStock,
          unit_profit: Number(product.price) - Number(product.import_price),
        };
      });
      if (!isPaginated) return formattedProducts;
      const totalProducts = await this.prisma.product.count({ where });
      return { data: formattedProducts, currentPage: page, totalPages: Math.max(1, Math.ceil(totalProducts / limit)), totalProducts };
    } catch (error) {
      if (error instanceof BadRequestException) throw error;
      console.error(error);
      throw new InternalServerErrorException({ message: 'Server error fetching products' });
    }
  }

  private parsePrice(value: unknown, fieldName: string): number {
    const num = Number(value);
    if (value === undefined || value === null || value === '' || !Number.isFinite(num) || num < 0) {
      throw new BadRequestException({ message: `Invalid ${fieldName}` });
    }
    return num;
  }

  async addProduct(payload: AdminProductPayload) {
    try {
      await this.validateGenderAndCategory(payload.gender, payload.category_id);
      const baseName = payload.name || payload.name_vi || payload.name_en;
      if (!baseName) throw new BadRequestException({ message: 'Product name is required' });
      const price = this.parsePrice(payload.price, 'price');
      const importPrice =
        payload.import_price !== undefined && payload.import_price !== null && payload.import_price !== ''
          ? this.parsePrice(payload.import_price, 'import_price')
          : 0;
      const baseDescription = payload.description || payload.description_vi || payload.description_en || '';
      const product = await this.prisma.product.create({
        data: {
          name: baseName,
          name_vi: payload.name_vi || baseName || null,
          name_en: payload.name_en || baseName || null,
          description: baseDescription,
          description_vi: payload.description_vi || baseDescription || null,
          description_en: payload.description_en || baseDescription || null,
          price,
          import_price: importPrice,
          image_url: payload.image_url || null,
          gender: payload.gender as never,
          category_id: Number(payload.category_id),
        },
      });
      return { id: product.id, message: 'Product added successfully' };
    } catch (error) {
      if (error instanceof BadRequestException) throw error;
      console.error(error);
      throw new InternalServerErrorException({ message: 'Server error adding product' });
    }
  }

  async editProduct(id: string, payload: AdminProductPayload) {
    try {
      const productId = this.parseProductId(id);
      if (payload.gender !== undefined || payload.category_id !== undefined) {
        const existing = (payload.gender === undefined || payload.category_id === undefined)
          ? await this.prisma.product.findUnique({ where: { id: productId }, select: { gender: true, category_id: true } })
          : null;
        if ((payload.gender === undefined || payload.category_id === undefined) && !existing) {
          throw new NotFoundException({ message: 'Product not found' });
        }
        await this.validateGenderAndCategory(
          payload.gender ?? existing?.gender,
          payload.category_id ?? existing?.category_id,
        );
      }
      const price = payload.price !== undefined ? this.parsePrice(payload.price, 'price') : undefined;
      const importPrice =
        payload.import_price !== undefined ? this.parsePrice(payload.import_price, 'import_price') : undefined;
      const baseName = payload.name || payload.name_vi || payload.name_en;
      const baseDescription = payload.description !== undefined ? payload.description : (payload.description_vi || payload.description_en);
      await this.prisma.product.update({
        where: { id: productId },
        data: {
          name: baseName || undefined,
          name_vi: payload.name_vi !== undefined ? (payload.name_vi || baseName || null) : undefined,
          name_en: payload.name_en !== undefined ? (payload.name_en || baseName || null) : undefined,
          description: baseDescription !== undefined ? (baseDescription || '') : undefined,
          description_vi: payload.description_vi !== undefined ? (payload.description_vi || baseDescription || null) : undefined,
          description_en: payload.description_en !== undefined ? (payload.description_en || baseDescription || null) : undefined,
          ...(price !== undefined && { price }),
          ...(importPrice !== undefined && { import_price: importPrice }),
          ...(payload.image_url !== undefined && { image_url: payload.image_url || null }),
          ...(payload.gender !== undefined && { gender: payload.gender as never }),
          ...(payload.category_id !== undefined && { category_id: Number(payload.category_id) }),
        },
      });
      return { affected: 1 };
    } catch (error) {
      if (error instanceof BadRequestException || error instanceof NotFoundException) throw error;
      // B-11: map Prisma P2025 (record not found) to 404 instead of 500
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') {
        throw new NotFoundException({ message: 'Product not found' });
      }
      console.error(error);
      throw new InternalServerErrorException({ message: 'Server error editing product' });
    }
  }

  async removeProduct(id: string) {
    try {
      const productId = this.parseProductId(id);
      await this.prisma.product.update({ where: { id: productId }, data: { is_active: false } });
      return { affected: 1 };
    } catch (error) {
      if (error instanceof BadRequestException) throw error;
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') {
        throw new NotFoundException({ message: 'Product not found' });
      }
      console.error(error);
      throw new InternalServerErrorException({ message: 'Server error deleting product' });
    }
  }

  async getProductDetail(id: string) {
    try {
      const productId = this.parseProductId(id);
      const product = await this.prisma.product.findUnique({
        where: { id: productId }, include: { colors: { include: { sizes: true } } },
      });
      if (!product) throw new NotFoundException({ message: 'Not found' });
      return product;
    } catch (error) {
      if (error instanceof BadRequestException || error instanceof NotFoundException) throw error;
      console.error(error);
      throw new InternalServerErrorException({ message: 'Server error' });
    }
  }
}
