import { createWriteStream } from 'fs';
import { rename, rm } from 'fs/promises';
import { connect, type Socket } from 'net';

import type { DccOffer } from './irc-proto';

export type IrcFailReason = 'error' | 'timeout' | 'flood' | 'offline' | 'refused' | 'stalled' | 'transfer' | 'disconnected' | 'bad_file';

export class IrcJobError extends Error {
  constructor(
    message: string,
    readonly reason: IrcFailReason = 'error',
  ) {
    super(message);
    this.name = 'IrcJobError';
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function open(host: string, port: number): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const socket = connect({ host, port, timeout: 30_000 }, () => {
      socket.off('error', reject);
      resolve(socket);
    });
    socket.once('error', reject);
    socket.once('timeout', () => {
      socket.destroy();
      reject(new Error('timed out'));
    });
  });
}

/**
 * Receives a DCC SEND: connects to the sender, saves the bytes at path and acknowledges them as
 * DCC asks (the total so far, 4 bytes big-endian). Returns the bytes received.
 */
export async function receiveDcc(offer: DccOffer, path: string, stallTimeoutMs: number, onProgress?: (received: number) => void): Promise<number> {
  if (offer.passive) throw new IrcJobError('The bot offered a passive (reverse) DCC transfer, which is not supported.', 'transfer');
  if (!offer.host) throw new IrcJobError(`Invalid DCC address: ${offer.addr}`, 'transfer');

  let socket: Socket | null = null;
  for (let attempt = 0; attempt < 2 && !socket; attempt++) {
    try {
      socket = await open(offer.host, offer.port);
    } catch (err) {
      if (attempt)
        throw new IrcJobError(`Cannot connect to the bot for the transfer: ${err instanceof Error ? err.message : String(err)}`, 'transfer');
      await sleep(2000);
    }
  }
  const sock = socket!;
  const part = `${path}.part`;
  const file = createWriteStream(part);
  let received = 0;
  try {
    await new Promise<void>((resolve, reject) => {
      const ack = Buffer.alloc(4);
      sock.setNoDelay(true);
      sock.setTimeout(stallTimeoutMs);
      sock.on('timeout', () => reject(new IrcJobError('Transfer stalled.', 'stalled')));
      sock.on('error', (err) => reject(new IrcJobError(`Transfer failed: ${err.message}`, 'transfer')));
      file.on('error', (err) => reject(new IrcJobError(`Cannot write file: ${err.message}`, 'transfer')));
      sock.on('data', (data: Buffer) => {
        received += data.length;
        if (!file.write(data)) {
          sock.pause();
          file.once('drain', () => sock.resume());
        }
        onProgress?.(received);
        ack.writeUInt32BE(received % 2 ** 32);
        if (!sock.destroyed) sock.write(ack);
        if (offer.size && received >= offer.size) resolve();
      });
      sock.on('end', () => resolve());
      sock.on('close', () => resolve());
    });
    await new Promise<void>((resolve, reject) => file.end((err?: Error | null) => (err ? reject(err) : resolve())));
  } catch (err) {
    file.destroy();
    await rm(part, { force: true });
    throw err;
  } finally {
    sock.destroy();
  }
  if (offer.size && received < offer.size) {
    await rm(part, { force: true });
    throw new IrcJobError(`Transfer interrupted (${received} of ${offer.size} bytes).`, 'transfer');
  }
  await rename(part, path);
  return received;
}
