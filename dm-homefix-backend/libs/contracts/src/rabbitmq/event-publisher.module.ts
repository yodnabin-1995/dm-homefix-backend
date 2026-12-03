import { Module, Global } from '@nestjs/common';
import { EventPublisher } from './event-publisher.service';

/**
 * Import this module in any service that needs to publish domain events.
 * Mark as Global so it doesn't need re-importing in every sub-module.
 */
@Global()
@Module({
  providers: [EventPublisher],
  exports: [EventPublisher],
})
export class EventPublisherModule {}
