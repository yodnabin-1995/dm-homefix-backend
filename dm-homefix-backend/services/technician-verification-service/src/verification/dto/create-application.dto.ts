import { IsString, IsInt, Min, Max, IsArray, IsOptional, MaxLength } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CreateApplicationDto {
  @ApiProperty({ description: 'Short professional bio' })
  @IsString()
  @MaxLength(1000)
  bio: string;

  @ApiProperty({ description: 'Years of experience (0-50)' })
  @IsInt()
  @Min(0)
  @Max(50)
  experienceYears: number;

  @ApiProperty({ type: [String], description: 'Service categories e.g. ["Plumbing","Electrical"]' })
  @IsArray()
  @IsString({ each: true })
  serviceCategories: string[];

  @ApiProperty({ description: 'Service area in Debre Markos e.g. Kebele 05' })
  @IsString()
  @MaxLength(255)
  serviceArea: string;

  @ApiPropertyOptional({ description: 'Phone number for contact' })
  @IsOptional()
  @IsString()
  phoneNumber?: string;

  @ApiPropertyOptional({
    description: 'MinIO key of uploaded national ID document (combined front+back or just front)',
  })
  @IsOptional()
  @IsString()
  nationalIdUrl?: string;

  @ApiPropertyOptional({ description: 'MinIO key of national ID front side' })
  @IsOptional()
  @IsString()
  nationalIdFrontUrl?: string;

  @ApiPropertyOptional({ description: 'MinIO key of national ID back side' })
  @IsOptional()
  @IsString()
  nationalIdBackUrl?: string;

  @ApiPropertyOptional({ description: 'MinIO key of uploaded trade/vocational certificate' })
  @IsOptional()
  @IsString()
  certificateUrl?: string;

  @ApiPropertyOptional({ description: 'MinIO key of uploaded profile/face photo' })
  @IsOptional()
  @IsString()
  profilePhotoUrl?: string;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  documentRefs?: string[];
}
