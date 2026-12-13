import { DynamicModule, Module } from '@nestjs/common';

export type MessageErrorHandler = (
  channel: unknown,
  message: unknown,
  error: unknown,
) => void | Promise<void>;

export interface RabbitSubscribeConfig {
  exchange: string;
  routingKey: string;
  queue: string;
  queueOptions?: unknown;
  errorHandler?: MessageErrorHandler;
}

export const RabbitSubscribe = (_config: RabbitSubscribeConfig) => {
  return () => undefined;
};

export class AmqpConnection {
  connected = false;

  publish(): Promise<true> {
    return Promise.resolve(true);
  }
}

@Module({})
export class RabbitMQModule {
  static forRootAsync(_: unknown): DynamicModule {
    return {
      module: RabbitMQModule,
      global: true,
      providers: [AmqpConnection],
      exports: [AmqpConnection],
    };
  }
}
