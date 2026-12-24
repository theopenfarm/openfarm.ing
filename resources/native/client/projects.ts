/** Farms found in projects on this computer, and taking a farm off the app without losing changes it still owes. */

import type { FarmProfileStore } from './profiles'
import type { LocalDiscoverySnapshot } from '../desktop-sync'
import { flushOfflineMutations, pendingOfflineMutationCount } from './offline'
import { defaultProfile, FarmProfile, keepToken, loadProfiles, REFRESH_KEY_PREFIX, refreshTokenOf, refreshTokens, saveStore, secureStorage, secureToken, tokensInTransit, writeSecure, writeSecureToken } from './profiles'
import { farmFetch } from './session'
import { deleteLocalProject, fetchLocalDiscoverySnapshot, forgetLocalProjectTokens, notifyOtherWindows, saveDesktopDiscoverySettings } from '../desktop-sync'

/**
 * Forget a holding on this device and end its session on the server. The
 * holding is gone from this device when this returns; the message it resolves
 * to says what the server confirmed.
 */
export async function removeProfile(id: string): Promise<string> {
  const store = loadProfiles()
  const removed = store.profiles.find(p => p.id === id)
  store.profiles = store.profiles.filter(p => p.id !== id)
  if (store.profiles.length === 0)
    store.profiles = [defaultProfile()]
  if (!store.profiles.some(p => p.id === store.activeId))
    store.activeId = store.profiles[0]!.id
  tokensInTransit.delete(id)
  saveStore(store)
  // Kept in memory until the session is ended, in case its token ran out.
  refreshTokens.set(id, refreshTokenOf(id))
  const cleared = secureStorage()
    ? Promise.all([writeSecureToken(id, ''), writeSecure(`${REFRESH_KEY_PREFIX}${id}`, '')]).then(done => done.every(Boolean))
    : Promise.resolve(true)
  void deleteLocalProject(id)
  notifyOtherWindows({ type: 'of:sync', reason: 'remove' })
  if (!removed)
    return 'This holding was already removed.'

  const notes = ['Signed out and removed from this device.']
  if (!await cleared)
    notes.push('Its token could not be deleted from the keychain.')
  if (removed.token) {
    // A queued abort needs this sign-in, so send it before ending the session.
    const { remaining } = await flushOfflineMutations(removed)
    if (remaining > 0)
      notes.push(`${remaining === 1 ? 'One queued action' : `${remaining} queued actions`} never reached the server and will be sent only if you sign in to this holding again. If a herding flight should stop, stop it with the controller or the emergency stop.`)
    if (removed.token.startsWith('of_live_'))
      notes.push('The API key itself still works. Revoke it in the web console if nothing else uses it.')
    else if (!await revokeSession(removed))
      notes.push('The server did not confirm that the session ended. Sign out your other sessions in the web console.')
  }
  refreshTokens.delete(id)
  return notes.join(' ')
}

async function revokeSession(profile: FarmProfile): Promise<boolean> {
  const res = await farmFetch(profile, '/api/auth/sign-out', { method: 'POST' }).catch(() => null)
  return res?.ok === true
}

export async function syncLocalFarmProjects(forceRescan = false): Promise<{ store: FarmProfileStore, snapshot: LocalDiscoverySnapshot }> {
  const snapshot = await fetchLocalDiscoverySnapshot(forceRescan)
  const store = loadProfiles()
  if (snapshot.agentAvailable && snapshot.profiles.length > 0) {
    const byId = new Map<string, FarmProfile>()
    for (const p of snapshot.profiles) {
      const known = store.profiles.find(item => item.id === p.id)
      byId.set(p.id, {
        ...(known?.farmId ? { farmId: known.farmId } : {}),
        ...(known?.farms ? { farms: known.farms } : {}),
        id: p.id,
        name: p.name,
        url: p.url,
        token: p.token || '',
        farm: p.farm,
        source: p.source,
        localPath: p.localPath,
        updatedAt: p.updatedAt,
      })
    }
    for (const local of store.profiles) {
      // One read from a project's `.env` lasts as long as the scan finds it,
      // or until what waits to be sent with its token has gone.
      const gone = local.source === 'env' && !byId.has(local.id) && pendingOfflineMutationCount(local) === 0
      if (gone) {
        tokensInTransit.delete(local.id)
        void writeSecureToken(local.id, '')
      }
      else if (local.source === 'saved' || local.token) {
        byId.set(local.id, local)
      }
    }
    const prevActive = store.profiles.find(p => p.id === store.activeId)
    store.profiles = [...byId.values()]
    if (
      !store.profiles.some(p => p.id === store.activeId)
      || (prevActive?.source === 'default' && snapshot.activeProfileId && byId.has(snapshot.activeProfileId))
    )
      store.activeId = snapshot.activeProfileId || store.profiles[0]!.id
    // A token the agent found goes to the keychain as a new sign-in's does.
    const found = secureStorage() ? store.profiles.filter(p => p.token && secureToken(p.id) !== p.token) : []
    for (const p of found)
      tokensInTransit.set(p.id, p.token)
    saveStore(store)
    for (const p of found)
      void keepToken(p.id, p.token)
    // Earlier versions also left saved tokens in the desktop agent's own file.
    // Clear them there once this store has them.
    const agentTokens = snapshot.profiles.filter(p => p.source === 'saved' && p.token)
    if (agentTokens.length > 0) {
      const kept = loadProfiles().profiles
      if (agentTokens.every(p => kept.find(k => k.id === p.id)?.token))
        void forgetLocalProjectTokens()
    }
  }
  return { store, snapshot }
}

export async function updateDiscoverySettings(input: {
  autoScan?: boolean
  scanRoots?: string[]
  refreshIntervalSec?: number
  resetRoots?: boolean
}): Promise<{ store: FarmProfileStore, snapshot: LocalDiscoverySnapshot }> {
  await saveDesktopDiscoverySettings(input)
  return syncLocalFarmProjects()
}
