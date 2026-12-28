import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';

import type { MamSwitchState } from '@bookorbit/types';

import { AppSettingsService } from '../app-settings/app-settings.service';
import { HelperMailbox } from '../cloud-storage/helper-mailbox.service';

const SETTING_KEY = 'mam_downloads_enabled';

/** Off until an administrator turns it on. While it is off, nothing is asked of the helper. */
@Injectable()
export class MamSwitch {
  private readonly logger = new Logger(MamSwitch.name);

  constructor(
    private readonly settings: AppSettingsService,
    private readonly mailbox: HelperMailbox,
  ) {}

  /** Requests to the helper go through the bucket, so there is nothing to turn on without one. */
  available(): boolean {
    return this.mailbox.enabled();
  }

  async enabled(): Promise<boolean> {
    return this.available() && (await this.settings.getValue(SETTING_KEY)) === 'true';
  }

  async state(): Promise<MamSwitchState> {
    return { available: this.available(), enabled: await this.enabled() };
  }

  async set(enabled: boolean, userId: number): Promise<MamSwitchState> {
    if (enabled && !this.available()) throw new ServiceUnavailableException('MyAnonamouse downloads need S3 storage');
    await this.settings.setValue(SETTING_KEY, String(enabled));
    this.logger.log(`[mam_download.switch] [end] userId=${userId} enabled=${enabled} - MyAnonamouse downloads switched`);
    return this.state();
  }
}
