import { DynamicModule, Injectable, Module } from '@nestjs/common';
import { DiscoveryModule } from '@nestjs/core';
import type { ReadinessCheck } from '../health/readiness-check';
import { MESSAGING_OPTIONS, type MessagingOptions } from './messaging.options';
import { MessagingService } from './messaging.service';

/** Readiness check: the service is not ready while RabbitMQ is unreachable. */
@Injectable()
export class BrokerReadinessCheck implements ReadinessCheck {
  readonly name = 'broker';

  constructor(private readonly messaging: MessagingService) {}

  isReady(): Promise<boolean> {
    return Promise.resolve(this.messaging.isConnected());
  }
}

/**
 * RabbitMQ messaging (design doc, section 4.3). Global, so any provider can
 * inject `MessagingService` to publish and declare `@OnMessage` handlers.
 * Add `BrokerReadinessCheck` to `HealthModule.forRoot({ checks })`.
 */
@Module({})
export class MessagingModule {
  static forRoot(options: MessagingOptions): DynamicModule {
    return {
      module: MessagingModule,
      global: true,
      imports: [DiscoveryModule],
      providers: [
        { provide: MESSAGING_OPTIONS, useValue: options },
        MessagingService,
      ],
      exports: [MessagingService],
    };
  }
}
