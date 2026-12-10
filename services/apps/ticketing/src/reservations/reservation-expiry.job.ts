import {
  BeforeApplicationShutdown,
  Injectable,
  OnApplicationBootstrap,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PeriodicTask } from '@app/common';
import { ReservationsService } from './reservations.service';

@Injectable()
export class ReservationExpiryJob
  implements OnApplicationBootstrap, BeforeApplicationShutdown
{
  private readonly task: PeriodicTask;

  constructor(reservations: ReservationsService, config: ConfigService) {
    this.task = new PeriodicTask(
      'ReservationExpiry',
      config.get<number>('RESERVATION_SWEEP_SECONDS', 15) * 1000,
      () => reservations.expireDue(),
    );
  }

  onApplicationBootstrap(): void {
    this.task.start();
  }

  async beforeApplicationShutdown(): Promise<void> {
    await this.task.stop();
  }
}
