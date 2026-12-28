import { ServiceUnavailableException } from '@nestjs/common';

import type { RequestUser } from '../../common/types/request-user';
import type { AppSettingsService } from '../app-settings/app-settings.service';
import type { HelperMailbox } from '../cloud-storage/helper-mailbox.service';
import { MamSettingsController } from './mam-settings.controller';
import { MamSwitch } from './mam-switch.service';

describe('MamSwitch', () => {
  let stored: string | null;
  const settings = {
    getValue: vi.fn(() => Promise.resolve(stored)),
    setValue: vi.fn((_key: string, value: string) => {
      stored = value;
      return Promise.resolve();
    }),
  };
  const mailbox = { enabled: vi.fn() };
  const mamSwitch = new MamSwitch(settings as unknown as AppSettingsService, mailbox as unknown as HelperMailbox);
  const controller = new MamSettingsController(mamSwitch);
  const user = { id: 7 } as RequestUser;

  beforeEach(() => {
    stored = null;
    settings.setValue.mockClear();
    mailbox.enabled.mockReturnValue(true);
  });

  it('is off until it is turned on, and can be turned off again', async () => {
    expect(await controller.state()).toEqual({ available: true, enabled: false });
    expect(await controller.set({ enabled: true }, user)).toEqual({ available: true, enabled: true });
    expect(await mamSwitch.enabled()).toBe(true);
    expect(await controller.set({ enabled: false }, user)).toEqual({ available: true, enabled: false });
  });

  it('stays off without S3 storage', async () => {
    mailbox.enabled.mockReturnValue(false);
    await expect(controller.set({ enabled: true }, user)).rejects.toThrow(ServiceUnavailableException);
    expect(settings.setValue).not.toHaveBeenCalled();
    stored = 'true';
    expect(await controller.state()).toEqual({ available: false, enabled: false });
  });
});
