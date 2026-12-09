import { IsUUID, IsString, IsIn, IsOptional, MaxLength } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class SendNotificationDto {
  @ApiProperty()
  @IsUUID()
  recipientId: string;

  @ApiProperty({ enum: ['in-app', 'email', 'sms'] })
  @IsIn(['in-app', 'email', 'sms'])
  channel: string;

  @ApiProperty({ enum: ['en', 'am'] })
  @IsIn(['en', 'am'])
  language: string;

  @ApiPropertyOptional({
    enum: ['BOOKING', 'PAYMENT', 'VERIFICATION', 'REVIEW', 'JOB', 'SYSTEM', 'GENERAL'],
    default: 'GENERAL',
  })
  @IsOptional()
  @IsIn(['BOOKING', 'PAYMENT', 'VERIFICATION', 'REVIEW', 'JOB', 'SYSTEM', 'GENERAL'])
  type?: string;

  @ApiProperty()
  @IsString()
  @MaxLength(200)
  subject: string;

  @ApiProperty()
  @IsString()
  @MaxLength(2000)
  body: string;
}
