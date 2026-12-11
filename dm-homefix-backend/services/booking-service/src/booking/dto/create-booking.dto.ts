import { IsString, IsDateString, MaxLength, IsOptional, IsArray } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CreateBookingDto {
  @ApiProperty({ description: 'Service category name (e.g., "Plumbing", "Electrical")' })
  @IsString()
  @MaxLength(255)
  serviceCategoryId: string;

  @ApiProperty() @IsString() @MaxLength(500) problemDescription: string;
  @ApiProperty() @IsString() @MaxLength(255) location: string;
  @ApiProperty() @IsDateString() preferredSchedule: string;

  @ApiPropertyOptional({
    description: 'Photo URLs of the problem (uploaded via POST /bookings/upload-image)',
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  imageUrls?: string[];

  @ApiPropertyOptional({ description: 'Customer-preferred technician ID' })
  @IsOptional()
  @IsString()
  preferredTechnicianId?: string;

  @ApiPropertyOptional() @IsOptional() @IsString() idempotencyKey?: string;
}
