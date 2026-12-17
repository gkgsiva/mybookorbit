import { describe, expect, it, vi } from 'vitest';

import { isTransientDbError, withDbRetry } from './release-retry';

const noSleep = () => Promise.resolve();

describe('release retry', () => {
  it('treats pg connect timeouts as transient', () => {
    expect(isTransientDbError(new Error('Connection terminated due to connection timeout'))).toBe(true);
    expect(isTransientDbError(Object.assign(new Error('connect failed'), { code: 'ECONNRESET' }))).toBe(true);
    expect(isTransientDbError(new Error('relation "books" does not exist'))).toBe(false);
  });

  it('retries transient failures and then succeeds', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const run = vi.fn().mockRejectedValueOnce(new Error('Connection terminated due to connection timeout')).mockResolvedValueOnce('ok');
    await expect(withDbRetry('release', run, { sleep: noSleep })).resolves.toBe('ok');
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('does not retry other errors and gives up after the last attempt', async () => {
    const syntax = vi.fn().mockRejectedValue(new Error('syntax error'));
    await expect(withDbRetry('release', syntax, { sleep: noSleep })).rejects.toThrow('syntax error');
    expect(syntax).toHaveBeenCalledTimes(1);

    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const timeout = vi.fn().mockRejectedValue(new Error('Connection terminated due to connection timeout'));
    await expect(withDbRetry('release', timeout, { attempts: 3, sleep: noSleep })).rejects.toThrow('connection timeout');
    expect(timeout).toHaveBeenCalledTimes(3);
  });
});
