import {
  Controller, Post, Param, Body, UseGuards, Req,
  UseInterceptors, UploadedFile, ParseUUIDPipe, BadRequestException,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import { StorageService, STORAGE_BUCKETS } from '../../storage/storage.service';
import { JwtAuthGuard } from '../guards/jwt-auth.guard';
import { RolesGuard } from '../guards/roles.guard';
import { Roles } from '../decorators/roles.decorator';
import { IsString } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import { v4 as uuidv4 } from 'uuid';

class PresignDto {
  @ApiProperty() @IsString() objectKey: string;
}

const ALLOWED_MIME = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
const MAX_SIZE_BYTES = 10 * 1024 * 1024;

@ApiTags('verification-documents')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('verification')
export class UploadController {
  constructor(private storage: StorageService) {}

  /** Upload a verification document — returns objectKey stored in MinIO private bucket */
  @Post('applications/:id/documents')
  @Roles('TECHNICIAN')
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Upload a verification document (image or PDF, max 10 MB)' })
  @UseInterceptors(FileInterceptor('document', { limits: { fileSize: MAX_SIZE_BYTES } }))
  async uploadDocument(
    @Param('id', ParseUUIDPipe) applicationId: string,
    @Req() req: { user: { sub: string; role: string } },
    @UploadedFile() file: Express.Multer.File,
  ) {
    if (!file) throw new BadRequestException('No file provided. Field name must be "document".');
    if (!ALLOWED_MIME.includes(file.mimetype)) {
      throw new BadRequestException('Only JPEG, PNG, WebP and PDF files are allowed');
    }
    const ext = file.originalname.split('.').pop() ?? 'bin';
    const objectKey = `${req.user.sub}/${applicationId}/${uuidv4()}.${ext}`;

    await this.storage.uploadFile(
      STORAGE_BUCKETS.VERIFICATION_DOCS,
      objectKey,
      file.buffer,
      file.mimetype,
      { uploadedBy: req.user.sub, applicationId },
    );
    return { objectKey, url: objectKey };
  }

  /** Upload without an application ID — used during the create flow before draft exists */
  @Post('upload')
  @Roles('TECHNICIAN', 'ADMIN')
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Upload a document before application draft is created' })
  @UseInterceptors(FileInterceptor('document', { limits: { fileSize: MAX_SIZE_BYTES } }))
  async uploadBeforeDraft(
    @Req() req: { user: { sub: string; role: string } },
    @UploadedFile() file: Express.Multer.File,
  ) {
    if (!file) throw new BadRequestException('No file provided. Field name must be "document".');
    if (!ALLOWED_MIME.includes(file.mimetype)) {
      throw new BadRequestException('Only JPEG, PNG, WebP and PDF files are allowed');
    }
    const ext = file.originalname.split('.').pop() ?? 'bin';
    const objectKey = `${req.user.sub}/pending/${uuidv4()}.${ext}`;

    await this.storage.uploadFile(
      STORAGE_BUCKETS.VERIFICATION_DOCS,
      objectKey,
      file.buffer,
      file.mimetype,
      { uploadedBy: req.user.sub },
    );
    // Return both objectKey and a pre-signed URL valid for 24h
    const url = await this.storage.getPresignedUrl(
      STORAGE_BUCKETS.VERIFICATION_DOCS,
      objectKey,
      86400,
    );
    return { objectKey, url };
  }

  /** Get a 1-hour pre-signed URL for admin/technician to view a document */
  @Post('documents/presign')
  @Roles('TECHNICIAN', 'ADMIN')
  @ApiOperation({ summary: 'Get a pre-signed URL to view a verification document' })
  @ApiBody({ type: PresignDto })
  async presign(@Body() body: PresignDto) {
    const url = await this.storage.getPresignedUrl(
      STORAGE_BUCKETS.VERIFICATION_DOCS,
      body.objectKey,
      3600,
    );
    return { url, expiresInSeconds: 3600 };
  }
}
