import { ServiceUnavailableException } from '@nestjs/common';

import type { RequestUser } from '../../common/types/request-user';
import type { MamDownloadsService } from './mam-downloads.service';
import type { MamSearchService } from './mam-search.service';
import { MamController } from './mam.controller';

const user = { id: 7 } as RequestUser;

describe('MamController', () => {
  const downloads = { enabled: vi.fn(), status: vi.fn(), start: vi.fn(), chooseFile: vi.fn(), stop: vi.fn() };
  const searches = { start: vi.fn(), get: vi.fn() };
  const controller = new MamController(downloads as unknown as MamDownloadsService, searches as unknown as MamSearchService);

  beforeEach(() => vi.resetAllMocks());

  it('passes requests on, with a wedge only when it was asked for', async () => {
    downloads.enabled.mockReturnValue(true);
    downloads.status.mockResolvedValue(null);
    await controller.search(1, { query: 'dune' }, user);
    await controller.searchResult(1, 's1', user);
    expect(await controller.status(1, user)).toEqual({ download: null });
    await controller.start(1, { searchId: 's1', torrentId: 5 }, user);
    await controller.start(1, { searchId: 's1', torrentId: 5, useWedge: true }, user);
    await controller.chooseFile(1, { path: 'a.epub' }, user);
    await controller.stop(1, user);
    expect(searches.start).toHaveBeenCalledWith(1, 'dune', user);
    expect(searches.get).toHaveBeenCalledWith(1, 's1', user);
    expect(downloads.start.mock.calls.map((call) => call[3] as boolean)).toEqual([false, true]);
    expect(downloads.chooseFile).toHaveBeenCalledWith(1, 'a.epub', user);
    expect(downloads.stop).toHaveBeenCalledWith(1, user);
  });

  it('refuses everything while it is not set up', async () => {
    downloads.enabled.mockReturnValue(false);
    expect(() => controller.search(1, {}, user)).toThrow(ServiceUnavailableException);
    await expect(controller.status(1, user)).rejects.toThrow(ServiceUnavailableException);
  });
});
