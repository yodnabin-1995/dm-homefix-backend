import { IsOptional, IsString, IsIn, IsInt, Min, Max, MaxLength, IsArray } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';

export class UpdateProfileDto {
  // ── Identity ────────────────────────────────────────────────────
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  firstName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  lastName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(20)
  phone?: string;

  @ApiPropertyOptional({ description: 'One-line professional tagline, max 100 chars' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  tagline?: string;

  @ApiPropertyOptional({ enum: ['en', 'am'] })
  @IsOptional()
  @IsIn(['en', 'am'])
  preferredLanguage?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(255)
  serviceLocation?: string;

  // ── Professional ────────────────────────────────────────────────
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(255)
  specialization?: string;

  @ApiPropertyOptional({ type: [String], description: 'Up to 3 secondary skills' })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  secondarySkills?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(50)
  yearsOfExperience?: number;

  @ApiPropertyOptional({ description: 'Hourly rate in ETB' })
  @IsOptional()
  @IsInt()
  @Min(0)
  hourlyRate?: number;

  @ApiPropertyOptional({ enum: ['AVAILABLE', 'APPOINTMENT', 'UNAVAILABLE'] })
  @IsOptional()
  @IsIn(['AVAILABLE', 'APPOINTMENT', 'UNAVAILABLE'])
  availability?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(255)
  serviceRadius?: string;

  // ── About ───────────────────────────────────────────────────────
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  bio?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  whyChooseMe?: string;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  languages?: string[];

  // ── Portfolio & Work History ─────────────────────────────────────
  @ApiPropertyOptional({ type: [String], description: 'Up to 6 portfolio photo URLs' })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  portfolioUrls?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(255)
  previousEmployer?: string;

  // ── Social ──────────────────────────────────────────────────────
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  facebookUrl?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  linkedinUrl?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  telegramHandle?: string;

  // ── Internal (avatar key from MinIO) ────────────────────────────
  @ApiPropertyOptional({ description: 'MinIO object key for profile avatar' })
  @IsOptional()
  @IsString()
  avatarKey?: string;
}
