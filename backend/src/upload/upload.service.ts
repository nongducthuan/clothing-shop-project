import { BadRequestException, Injectable } from '@nestjs/common';

export type PersistedImageFile = { filename?: string };

@Injectable()
export class UploadService {
  buildUploadResponse(file?: PersistedImageFile) {
    if (!file?.filename) {
      throw new BadRequestException({ message: 'No image file provided.' });
    }
    return {
      url: `/uploads/${file.filename}`,
      filename: file.filename,
    };
  }
}
