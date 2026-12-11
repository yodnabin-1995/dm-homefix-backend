import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as Minio from 'minio';
import { v4 as uuidv4 } from 'uuid';

export const BOOKING_IMAGES_BUCKET = 'booking-images';

@Injectable()
export class BookingStorageService implements OnModuleInit {
  private readonly logger = new Logger(BookingStorageService.name);
  private readonly client: Minio.Client;
  private readonly region: string;
  private readonly publicHost: string;
  private readonly port: string;
  private readonly ssl: boolean;

  constructor(private config: ConfigService) {
    this.region = config.get('MINIO_REGION', 'us-east-1');
    this.publicHost = config.get('MINIO_PUBLIC_HOST', 'localhost');
    this.port = config.get('MINIO_PORT', '9000');
    this.ssl = config.get('MINIO_USE_SSL', 'false') === 'true';

    this.client = new Minio.Client({
      endPoint: config.get('MINIO_ENDPOINT', 'minio'),
      port: parseInt(this.port, 10),
      useSSL: this.ssl,
      accessKey: config.get('MINIO_ACCESS_KEY', 'dmhomefix'),
      secretKey: config.get('MINIO_SECRET_KEY', 'dmhomefix_dev'),
    });
  }

  async onModuleInit() {
    try {
      const exists = await this.client.bucketExists(BOOKING_IMAGES_BUCKET);
      if (!exists) {
        await this.client.makeBucket(BOOKING_IMAGES_BUCKET, this.region);
        // Public read policy so customers and technicians can view images
        await this.client.setBucketPolicy(
          BOOKING_IMAGES_BUCKET,
          JSON.stringify({
            Version: '2012-10-17',
            Statement: [
              {
                Effect: 'Allow',
                Principal: { AWS: ['*'] },
                Action: ['s3:GetObject'],
                Resource: [`arn:aws:s3:::${BOOKING_IMAGES_BUCKET}/*`],
              },
            ],
          }),
        );
        this.logger.log(`Created public bucket: ${BOOKING_IMAGES_BUCKET}`);
      }
    } catch (err) {
      this.logger.warn(`MinIO init warning: ${err}`);
    }
  }

  async uploadImage(customerId: string, buffer: Buffer, mimeType: string): Promise<string> {
    const ext = mimeType.split('/')[1] || 'jpg';
    const objectKey = `bookings/${customerId}/${uuidv4()}.${ext}`;
    await this.client.putObject(BOOKING_IMAGES_BUCKET, objectKey, buffer, buffer.length, {
      'Content-Type': mimeType,
    });
    return this.getPublicUrl(objectKey);
  }

  getPublicUrl(objectKey: string): string {
    const proto = this.ssl ? 'https' : 'http';
    return `${proto}://${this.publicHost}:${this.port}/${BOOKING_IMAGES_BUCKET}/${objectKey}`;
  }
}
