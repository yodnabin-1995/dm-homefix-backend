import { IsDateString } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class RescheduleRequestDto {
  @ApiProperty({ description: 'Proposed new date/time (ISO 8601)' })
  @IsDateString()
  proposedTime: string;
}
