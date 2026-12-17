import { Controller, Get } from '@nestjs/common';

import type { ForkInfoResponse } from '@bookorbit/types';

import { ForkInfoService } from './fork-info.service';

/** Not user-owned data: the build and its changelog are the same for every signed-in user. */
@Controller('fork-info')
export class ForkInfoController {
  constructor(private readonly service: ForkInfoService) {}

  @Get()
  info(): ForkInfoResponse {
    return this.service.info();
  }
}
