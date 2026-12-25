import { offlineDelete, offlineGet, offlineGetAllKeys, offlinePut } from './offline-db'
import { ownedKey } from './offline-owner'

/**
 * Earlier versions kept one list for everyone on the device, keyed by file id alone. Those records
 * go to the first user who signs in afterwards; the book files themselves stay where they are.
 */
export async function claimUnownedRecords(userId: number): Promise<void> {
  for (const store of ['books', 'progress'] as const) {
    const keys = await offlineGetAllKeys(store)
    for (const fileId of keys) {
      if (typeof fileId !== 'number') continue
      const key = ownedKey(userId, fileId)
      if ((await offlineGet(store, key)) === undefined) await offlinePut(store, key, await offlineGet(store, fileId))
      await offlineDelete(store, fileId)
    }
  }
}
