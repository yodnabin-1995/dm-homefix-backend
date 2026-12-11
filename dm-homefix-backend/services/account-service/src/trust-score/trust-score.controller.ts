import { Controller, Get, Param, ParseUUIDPipe, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { TrustScoreEngine } from './trust-score.engine';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';

@ApiTags('trust-score')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('trust-score')
export class TrustScoreController {
  constructor(private engine: TrustScoreEngine) {}

  @Get(':accountId/breakdown')
  @ApiOperation({ summary: 'Get trust score breakdown for a user (admin/internal)' })
  getBreakdown(@Param('accountId', ParseUUIDPipe) accountId: string) {
    return this.engine.getScoreBreakdown(accountId);
  }

  @Get(':accountId/history')
  @ApiOperation({ summary: 'Get trust score change history for a user' })
  async getHistory(@Param('accountId', ParseUUIDPipe) accountId: string) {
    // Direct prisma query delegated to engine's prisma instance via a small helper
    return (this.engine as any).prisma.trustScoreHistory.findMany({
      where:   { accountId },
      orderBy: { createdAt: 'desc' },
      take:    50,
    });
  }
}
