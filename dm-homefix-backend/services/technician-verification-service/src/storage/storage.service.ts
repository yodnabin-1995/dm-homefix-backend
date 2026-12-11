import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as Minio from 'minio';

export const STORAGE_BUCKETS = {
  VERIFICATION_DOCS: 'verification-docs',
  PROFILE_IMAGES: 'profile-images',
} as const;

@Injectable()
export class StorageService implements OnModuleInit {
  private readonly logger = new Logger(StorageService.name);
  private readonly internalClient: Minio.Client; // internal ops (minio hostname)
  private readonly presignClient: Minio.Client; // presigning (localhost → browser-safe)
  private readonly region: string;

  constructor(private config: ConfigService) {
    this.region = config.get('MINIO_REGION', 'us-east-1');

    const port = parseInt(config.get('MINIO_PORT', '9000'), 10);
    const useSSL = config.get('MINIO_USE_SSL', 'false') === 'true';
    const accessKey = config.get('MINIO_ACCESS_KEY', 'dmhomefix');
    const secretKey = config.get('MINIO_SECRET_KEY', 'dmhomefix_dev');

    // Internal client — Docker hostname for container-to-container ops
    this.internalClient = new Minio.Client({
      endPoint: config.get('MINIO_ENDPOINT', 'minio'),
      port,
      useSSL,
      accessKey,
      secretKey,
    });

    // Presign client — uses 'localhost' as endPoint.
    // In the tv-service container, 'localhost' is mapped to host-gateway via extra_hosts,
    // so it reaches the host machine's MinIO on port 9000.
    // The signed URL will contain 'localhost:9000' which the browser can open directly.
    this.presignClient = new Minio.Client({
      endPoint: 'localhost',
      port,
      useSSL,
      accessKey,
      secretKey,
    });
  }

  async onModuleInit() {
    try {
      await this.ensureBuckets();
    } catch (err) {
      this.logger.warn(`MinIO not reachable on startup — will retry on first use. Error: ${err}`);
    }
  }

  private async ensureBuckets() {
    for (const bucket of Object.values(STORAGE_BUCKETS)) {
      const exists = await this.internalClient.bucketExists(bucket);
      if (!exists) {
        await this.internalClient.makeBucket(bucket, this.region);
        this.logger.log(`Created MinIO bucket: ${bucket}`);
      }
    }
    this.logger.log('MinIO buckets ready');
  }

  async uploadFile(
    bucket: string,
    objectKey: string,
    buffer: Buffer,
    mimeType: string,
    metadata?: Record<string, string>,
  ): Promise<string> {
    await this.internalClient.putObject(bucket, objectKey, buffer, buffer.length, {
      'Content-Type': mimeType,
      ...metadata,
    });
    return objectKey;
  }

  /**
   * Returns a presigned URL using localhost:9000 so the browser can open it directly.
   * The presign client connects through the host-gateway mapping, signs with
   * Host: localhost:9000 — which matches what the browser sends.
   */
  async getPresignedUrl(bucket: string, objectKey: string, expirySeconds = 3600): Promise<string> {
    return this.presignClient.presignedGetObject(bucket, objectKey, expirySeconds);
  }

  async deleteFile(bucket: string, objectKey: string): Promise<void> {
    await this.internalClient.removeObject(bucket, objectKey);
  }

  async fileExists(bucket: string, objectKey: string): Promise<boolean> {
    try {
      await this.internalClient.statObject(bucket, objectKey);
      return true;
    } catch {
      return false;
    }
  }

  /** Stream object directly via internal client — no presigned URL needed */
  async getObjectStream(bucket: string, objectKey: string): Promise<NodeJS.ReadableStream> {
    return this.internalClient.getObject(bucket, objectKey);
  }
}
