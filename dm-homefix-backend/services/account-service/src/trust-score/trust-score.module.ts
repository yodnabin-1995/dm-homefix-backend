import { Module, Global } from '@nestjs/common';
import { TrustScoreEngine } from './trust-score.engine';
import { TrustScoreController } from './trust-score.controller';

@Global()
@Module({
  controllers: [TrustScoreController],
  providers:   [TrustScoreEngine],
  exports:     [TrustScoreEngine],
})
export class TrustScoreModule {}
