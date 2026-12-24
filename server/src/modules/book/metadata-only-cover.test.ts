vi.mock('dns/promises', () => ({ lookup: vi.fn() }));
vi.mock('undici', async (importOriginal) => ({ ...(await importOriginal<typeof import('undici')>()), fetch: vi.fn() }));

import { lookup } from 'dns/promises';
import sharp from 'sharp';
import { fetch as undiciFetch } from 'undici';

import { forgetDispatchers } from '../../common/utils/safe-fetch';
import { MetadataOnlyBookService } from './metadata-only-book.service';

const publicAnswer = [{ address: '93.184.216.34', family: 4 }] as never;
const url = 'https://covers.example/book.png';

describe('metadata-only cover downloads', () => {
  const fetchMock = vi.mocked(undiciFetch);
  const lookupMock = vi.mocked(lookup);
  const coverStore = { saveExtracted: vi.fn() };
  const service = new MetadataOnlyBookService({} as never, {} as never, coverStore as never);

  const finish = (coverUrl: string) =>
    service.finishCreate({ libraryId: 7, title: 'Book', authors: ['Author'], coverUrl }, { bookId: 42, outcome: 'added' });

  beforeEach(() => {
    vi.resetAllMocks();
    lookupMock.mockResolvedValue(publicAnswer);
    coverStore.saveExtracted.mockResolvedValue(true);
  });

  afterEach(() => {
    vi.useRealTimers();
    forgetDispatchers();
  });

  it('saves a real public HTTPS image through a pinned, manual-redirect request', async () => {
    const bytes = await sharp({ create: { width: 2, height: 3, channels: 3, background: '#ffffff' } })
      .png()
      .toBuffer();
    fetchMock.mockResolvedValueOnce(new Response(bytes) as never);

    await finish(url);

    expect(coverStore.saveExtracted).toHaveBeenCalledWith(42, 'ebook', bytes, { origin: 'provider', overwrite: true });
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fetchMock.mock.calls[0]![1]).toMatchObject({
      redirect: 'manual',
      dispatcher: expect.anything(),
      signal: expect.any(AbortSignal),
      headers: { Accept: 'image/*' },
    });
  });

  it('follows a public redirect and saves the resulting image', async () => {
    const bytes = await sharp({ create: { width: 2, height: 3, channels: 3, background: '#ffffff' } })
      .jpeg()
      .toBuffer();
    fetchMock
      .mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: 'https://cdn.example/book.jpg' } }) as never)
      .mockResolvedValueOnce(new Response(bytes) as never);

    await finish(url);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(lookupMock).toHaveBeenCalledTimes(2);
    expect(coverStore.saveExtracted).toHaveBeenCalledWith(42, 'ebook', bytes, { origin: 'provider', overwrite: true });
  });

  it.each([
    ['unsupported scheme', 'file:///etc/passwd'],
    ['localhost', 'http://localhost/cover'],
    ['loopback', 'http://127.0.0.1/cover'],
    ['private IPv4', 'http://10.1.2.3/cover'],
    ['private IPv6', 'http://[fd00::1]/cover'],
    ['link-local IPv6', 'http://[fe80::1]/cover'],
    ['cloud metadata', 'http://169.254.169.254/latest/meta-data/'],
  ])('refuses %s without connecting', async (_label, target) => {
    await finish(target);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(coverStore.saveExtracted).not.toHaveBeenCalled();
  });

  it('refuses a public URL redirecting to an internal address', async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: 'http://127.0.0.1/secret' } }) as never);
    await finish(url);
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(coverStore.saveExtracted).not.toHaveBeenCalled();
  });

  it('refuses DNS answers containing a private address', async () => {
    lookupMock.mockResolvedValue([
      { address: '93.184.216.34', family: 4 },
      { address: '192.168.1.2', family: 4 },
    ] as never);
    await finish(url);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(coverStore.saveExtracted).not.toHaveBeenCalled();
  });

  it('refuses a DNS failure', async () => {
    lookupMock.mockRejectedValue(new Error('DNS unavailable'));
    await finish(url);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(coverStore.saveExtracted).not.toHaveBeenCalled();
  });

  it('rejects an oversized streaming response without saving it', async () => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(20 * 1024 * 1024));
        controller.enqueue(new Uint8Array(1));
        controller.close();
      },
    });
    fetchMock.mockResolvedValueOnce(new Response(body) as never);
    await finish(url);
    expect(coverStore.saveExtracted).not.toHaveBeenCalled();
  });

  it('rejects an oversized declared response before reading it', async () => {
    fetchMock.mockResolvedValueOnce(new Response('body', { headers: { 'content-length': String(20 * 1024 * 1024 + 1) } }) as never);
    await finish(url);
    expect(coverStore.saveExtracted).not.toHaveBeenCalled();
  });

  it('rejects invalid image bytes', async () => {
    fetchMock.mockResolvedValueOnce(new Response('not an image', { headers: { 'content-type': 'image/png' } }) as never);
    await finish(url);
    expect(coverStore.saveExtracted).not.toHaveBeenCalled();
  });

  it('times out a request that does not respond', async () => {
    vi.useFakeTimers();
    fetchMock.mockImplementation(() => new Promise(() => {}));
    const pending = finish(url);
    await vi.advanceTimersByTimeAsync(10_000);
    await pending;
    expect(fetchMock.mock.calls[0]![1]?.signal?.aborted).toBe(true);
    expect(coverStore.saveExtracted).not.toHaveBeenCalled();
  });

  it('times out a stalled response body', async () => {
    vi.useFakeTimers();
    const body = new ReadableStream<Uint8Array>({ pull: () => new Promise(() => {}) });
    fetchMock.mockResolvedValueOnce(new Response(body) as never);
    const pending = finish(url);
    await vi.advanceTimersByTimeAsync(10_000);
    await pending;
    expect(fetchMock.mock.calls[0]![1]?.signal?.aborted).toBe(true);
    expect(coverStore.saveExtracted).not.toHaveBeenCalled();
  });

  it('times out DNS and never connects if DNS answers after the deadline', async () => {
    vi.useFakeTimers();
    let resolveLookup: (value: typeof publicAnswer) => void = () => undefined;
    lookupMock.mockImplementation(() => new Promise((resolve) => (resolveLookup = resolve)) as never);
    const pending = finish(url);
    await vi.advanceTimersByTimeAsync(10_000);
    await pending;
    resolveLookup(publicAnswer);
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(coverStore.saveExtracted).not.toHaveBeenCalled();
  });

  it('does not download a cover for a reused book', async () => {
    await service.finishCreate({ libraryId: 7, title: 'Book', authors: ['Author'], coverUrl: url }, { bookId: 42, outcome: 'reused' });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
