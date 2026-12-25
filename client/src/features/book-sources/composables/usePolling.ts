import { onScopeDispose } from 'vue'

const POLL_MS = 2000

/** Runs `poll` every two seconds until it returns false or the component goes away. */
export function usePolling(poll: () => Promise<boolean>) {
  let timer: ReturnType<typeof setTimeout> | null = null
  let run = 0

  function stop() {
    run += 1
    if (timer) clearTimeout(timer)
    timer = null
  }

  function start() {
    stop()
    const current = run
    const next = () => {
      timer = setTimeout(async () => {
        const again = await poll()
        if (again && current === run) next()
      }, POLL_MS)
    }
    next()
  }

  onScopeDispose(stop)

  return { start, stop }
}
