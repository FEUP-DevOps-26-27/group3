import {
  BeforeApplicationShutdown,
  Injectable,
  OnApplicationBootstrap,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PeriodicTask } from '@app/common';
import { VenueChargesService } from './venue-charges.service';

@Injectable()
export class VenueChargeExpiryJob
  implements OnApplicationBootstrap, BeforeApplicationShutdown
{
  private readonly task: PeriodicTask;

  constructor(charges: VenueChargesService, config: ConfigService) {
    this.task = new PeriodicTask(
      'VenueChargeExpiry',
      config.get<number>('VENUE_CHARGE_SWEEP_SECONDS', 3600) * 1000,
      async () => {
        await charges.expireDue();
      },
    );
  }

  onApplicationBootstrap(): void {
    this.task.start();
  }

  async beforeApplicationShutdown(): Promise<void> {
    await this.task.stop();
  }
}
