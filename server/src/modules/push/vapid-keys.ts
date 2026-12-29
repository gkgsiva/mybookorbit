import { createECDH, hkdfSync } from 'node:crypto';

export interface VapidKeys {
  publicKey: string;
  privateKey: string;
}

/**
 * The key pair push services know this server by. It is derived from the server's secret, so it
 * survives restarts and restores without being stored. When the secret changes, devices subscribe
 * again the next time the app opens on them.
 */
export function deriveVapidKeys(secret: string): VapidKeys {
  const privateKey = Buffer.from(hkdfSync('sha256', secret, 'bookorbit', 'web-push-vapid-v1', 32));
  const curve = createECDH('prime256v1');
  curve.setPrivateKey(privateKey);
  return { publicKey: curve.getPublicKey('base64url'), privateKey: privateKey.toString('base64url') };
}
