import {
  BadRequestException,
  HttpException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import type { BannerPayload } from './admin-catalog.types';

function parseBannerId(id: string): number {
  const bannerId = Number(id);
  if (!Number.isSafeInteger(bannerId) || bannerId <= 0 || bannerId > 2_147_483_647) {
    throw new BadRequestException({ message: 'Invalid banner id' });
  }
  return bannerId;
}

function isPrismaNotFound(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'P2025';
}

@Injectable()
export class AdminBannerService {
  constructor(private readonly prisma: PrismaService) {}

  async getBanners() {
    try {
      return await this.prisma.banner.findMany({ orderBy: { id: 'desc' } });
    } catch (error) {
      console.error(error);
      throw new InternalServerErrorException({ message: 'Server error' });
    }
  }

  async addBanner(payload: BannerPayload) {
    try {
      const { image_url, title, title_vi, title_en, subtitle, subtitle_vi, subtitle_en } = payload ?? {};
      const cleanImageUrl = typeof image_url === 'string' ? image_url.trim() : '';
      if (!cleanImageUrl) {
        throw new BadRequestException({ message: 'Banner image URL is required' });
      }
      const cleanTitle = (title ?? title_vi ?? title_en ?? '').toString().trim();
      if (!cleanTitle) {
        throw new BadRequestException({ message: 'Banner title is required' });
      }
      const cleanTitleVi = typeof title_vi === 'string' && title_vi.trim() ? title_vi.trim() : cleanTitle;
      const cleanTitleEn = typeof title_en === 'string' && title_en.trim() ? title_en.trim() : cleanTitle;
      const cleanSubtitle = typeof subtitle === 'string' ? subtitle.trim() : '';
      const banner = await this.prisma.banner.create({
        data: {
          image_url: cleanImageUrl,
          title: cleanTitle,
          title_vi: cleanTitleVi,
          title_en: cleanTitleEn,
          subtitle: cleanSubtitle,
          subtitle_vi: (typeof subtitle_vi === 'string' && subtitle_vi.trim()) ? subtitle_vi.trim() : (cleanSubtitle || null),
          subtitle_en: (typeof subtitle_en === 'string' && subtitle_en.trim()) ? subtitle_en.trim() : (cleanSubtitle || null),
        },
      });
      return { id: banner.id, message: 'Banner added successfully' };
    } catch (error) {
      if (error instanceof HttpException) throw error;
      console.error(error);
      throw new InternalServerErrorException({ message: 'Server error' });
    }
  }

  async editBanner(id: string, payload: BannerPayload) {
    const bannerId = parseBannerId(id);
    try {
      const { image_url, title, title_vi, title_en, subtitle, subtitle_vi, subtitle_en } = payload ?? {};
      if (image_url !== undefined && (typeof image_url !== 'string' || !image_url.trim())) {
        throw new BadRequestException({ message: 'Banner image URL is required' });
      }
      const baseTitle = (title ?? title_vi ?? title_en)?.toString().trim();
      await this.prisma.banner.update({
        where: { id: bannerId },
        data: {
          image_url: typeof image_url === 'string' ? image_url.trim() : undefined,
          title: baseTitle || undefined,
          title_vi: title_vi !== undefined ? (title_vi?.trim() || baseTitle || null) : undefined,
          title_en: title_en !== undefined ? (title_en?.trim() || baseTitle || null) : undefined,
          subtitle: subtitle !== undefined ? (subtitle?.trim() || '') : undefined,
          subtitle_vi: subtitle_vi !== undefined ? (subtitle_vi?.trim() || null) : undefined,
          subtitle_en: subtitle_en !== undefined ? (subtitle_en?.trim() || null) : undefined,
        },
      });
      return { message: 'Banner updated successfully' };
    } catch (error) {
      if (error instanceof HttpException) throw error;
      if (isPrismaNotFound(error)) throw new NotFoundException({ message: 'Banner not found' });
      console.error(error);
      throw new InternalServerErrorException({ message: 'Server error' });
    }
  }

  async removeBanner(id: string) {
    const bannerId = parseBannerId(id);
    try {
      await this.prisma.banner.delete({ where: { id: bannerId } });
      return { message: 'Banner deleted successfully' };
    } catch (error) {
      if (error instanceof HttpException) throw error;
      if (isPrismaNotFound(error)) throw new NotFoundException({ message: 'Banner not found' });
      console.error(error);
      throw new InternalServerErrorException({ message: 'Server error' });
    }
  }
}
