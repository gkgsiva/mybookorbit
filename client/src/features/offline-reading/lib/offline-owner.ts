/**
 * Whose kept books and positions the device store reads and writes. Several people can use one
 * browser, and the server cannot say who is reading while it is out of reach, so the last signed-in
 * user is remembered until they sign out.
 */
const STORAGE_KEY = 'bookorbit-offline-owner'

let owner: number | null | undefined
const listeners = new Set<() => void>()

function readStored(): number | null {
  try {
    const id = Number(localStorage.getItem(STORAGE_KEY))
    return Number.isInteger(id) && id > 0 ? id : null
  } catch {
    return null
  }
}

function change(next: number | null): void {
  if (next === offlineOwner()) return
  owner = next
  try {
    if (next === null) localStorage.removeItem(STORAGE_KEY)
    else localStorage.setItem(STORAGE_KEY, String(next))
  } catch {
    // Without localStorage the owner is known only while the page stays open.
  }
  for (const listener of listeners) listener()
}

export function offlineOwner(): number | null {
  if (owner === undefined) owner = readStored()
  return owner
}

export function setOfflineOwner(userId: number): void {
  change(userId)
}

export function clearOfflineOwner(): void {
  change(null)
}

export function onOfflineOwnerChange(listener: () => void): void {
  listeners.add(listener)
}

export function ownerPrefix(userId: number): string {
  return `${userId}:`
}

export function ownedKey(userId: number, fileId: number): string {
  return `${ownerPrefix(userId)}${fileId}`
}
