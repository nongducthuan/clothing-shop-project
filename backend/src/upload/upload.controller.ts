import {
  BadRequestException,
  Controller,
  HttpCode,
  Post,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import multer from 'multer';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { AdminGuard } from '../common/guards/admin.guard';
import { PersistImagesInterceptor } from '../common/interceptors/persist-images.interceptor';
import { PersistedImageFile, UploadService } from './upload.service';

@UseGuards(JwtAuthGuard, AdminGuard)
@Controller('upload')
export class UploadController {
  constructor(private readonly uploadService: UploadService) {}

  @Post()
  @HttpCode(200)
  @UseInterceptors(
    FileInterceptor('image', {
      storage: multer.memoryStorage(),
      limits: { fileSize: 5 * 1024 * 1024, files: 1 },
      fileFilter: (_request, file, callback) => {
        const allowedMimeTypes = new Set(['image/jpeg', 'image/png', 'image/webp']);
        const allowedExtensions = new Set(['.jpg', '.jpeg', '.png', '.webp']);
        const extension = file.originalname.split('.').pop()?.toLowerCase();
        if (!allowedMimeTypes.has(file.mimetype) || !extension || !allowedExtensions.has(`.${extension}`)) {
          callback(new BadRequestException('Only JPEG, PNG, and WebP images are allowed.'), false);
          return;
        }
        callback(null, true);
      },
    }),
    PersistImagesInterceptor,
  )
  uploadImage(@UploadedFile() file?: PersistedImageFile) {
    return this.uploadService.buildUploadResponse(file);
  }
}
