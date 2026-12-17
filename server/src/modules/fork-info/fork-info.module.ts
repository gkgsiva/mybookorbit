import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';

import { forkInfoConfig } from './fork-info.config';
import { ForkInfoController } from './fork-info.controller';
import { ForkInfoService } from './fork-info.service';

/** Fork feature: the About this build page. See CHANGELOG.md. */
@Module({
  imports: [ConfigModule.forFeature(forkInfoConfig)],
  controllers: [ForkInfoController],
  providers: [ForkInfoService],
})
export class ForkInfoModule {}
