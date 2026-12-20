import { useEffect, useState, useSyncExternalStore } from 'react'
import { subscribeUi, uiVersion } from '../scene/game'

/** Re-render when the shared UI state changes. */
export function useUi(): number {
  return useSyncExternalStore(subscribeUi, uiVersion)
}

/** Re-render every `ms` milliseconds (for views of the running world). */
export function useTick(ms: number): number {
  const [n, setN] = useState(0)
  useEffect(() => {
    const id = window.setInterval(() => setN(x => x + 1), ms)
    return () => window.clearInterval(id)
  }, [ms])
  return n
}
