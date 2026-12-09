import { Global, Module } from '@nestjs/common';
import { DATABASE_CLIENT } from '@app/common';
import { PrismaService } from './prisma.service';

@Global()
@Module({
  providers: [
    PrismaService,
    { provide: DATABASE_CLIENT, useExisting: PrismaService },
  ],
  exports: [PrismaService, DATABASE_CLIENT],
})
export class DatabaseModule {}
