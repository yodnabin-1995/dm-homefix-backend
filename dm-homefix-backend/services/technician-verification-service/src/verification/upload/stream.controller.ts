import { Controller, Get, Query, Res } from '@nestjs/common';
import { Response } from 'express';
import { JwtService } from '@nestjs/jwt';
import { ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { StorageService, STORAGE_BUCKETS } from '../../storage/storage.service';

/**
 * Standalone controller with NO class-level guards.
 * Token is validated manually so the browser can open it in a new tab
 * (browsers can't send Authorization headers for new tab navigation).
 */
@ApiTags('verification-documents')
@Controller('verification/documents')
export class StreamController {
  constructor(
    private storage: StorageService,
    private jwt: JwtService,
  ) {}

  @Get('stream')
  @ApiOperation({
    summary: 'Stream a verification document (JWT via query param for browser tabs)',
  })
  @ApiQuery({ name: 'key', required: true, description: 'MinIO object key' })
  @ApiQuery({ name: 'token', required: true, description: 'JWT access token' })
  async stream(
    @Query('key') objectKey: string,
    @Query('token') token: string,
    @Res() res: Response,
  ) {
    // Validate inputs
    if (!objectKey || !token) {
      res.status(400).json({ message: 'Missing key or token' });
      return;
    }

    // Manually verify JWT
    try {
      const payload = this.jwt.verify(token) as { role?: string };
      if (!payload?.role || !['ADMIN', 'TECHNICIAN'].includes(payload.role)) {
        res.status(403).json({ message: 'Forbidden: insufficient role' });
        return;
      }
    } catch {
      res.status(401).json({ message: 'Invalid or expired token' });
      return;
    }

    // Stream file from MinIO via internal client
    try {
      const stream = await this.storage.getObjectStream(
        STORAGE_BUCKETS.VERIFICATION_DOCS,
        objectKey,
      );
      const ext = objectKey.split('.').pop()?.toLowerCase() ?? 'bin';
      const mimeMap: Record<string, string> = {
        png: 'image/png',
        jpg: 'image/jpeg',
        jpeg: 'image/jpeg',
        webp: 'image/webp',
        pdf: 'application/pdf',
      };
      res.setHeader('Content-Type', mimeMap[ext] ?? 'application/octet-stream');
      res.setHeader('Content-Disposition', `inline; filename="${objectKey.split('/').pop()}"`);
      res.setHeader('Cache-Control', 'private, max-age=300');
      (stream as NodeJS.ReadableStream).pipe(res);
    } catch {
      res.status(404).json({ message: 'Document not found' });
    }
  }
}
