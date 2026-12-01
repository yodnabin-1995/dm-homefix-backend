import { IsString, IsDateString, MaxLength, IsOptional } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
export class CreateBookingDto {
  @ApiProperty({ description: 'Service category ID or name' })
  @IsString() @MaxLength(255)
  serviceCategoryId: string;

  @ApiProperty() @IsString() @MaxLength(500) problemDescription: string;
  @ApiProperty() @IsString() @MaxLength(255) location: string;
  @ApiProperty() @IsDateString() preferredSchedule: string;
  @ApiPropertyOptional() @IsOptional() @IsString() idempotencyKey?: string;
}
