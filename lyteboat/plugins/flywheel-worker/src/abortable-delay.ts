/**
 * A wait that ends early when its signal aborts, for the worker's loops.
 * @module @lyteboat/flywheel-worker/abortable-delay
 */

/**
 * @param delayMs - how long to wait.
 * @param signal - ends the wait when it aborts.
 * @returns once the time passed or the signal aborted, whichever is first; it never rejects.
 */
export function abortableDelay(delayMs: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve()
    const wake = (): void => {
      clearTimeout(timer)
      signal.removeEventListener('abort', wake)
      resolve()
    }
    const timer = setTimeout(wake, delayMs)
    signal.addEventListener('abort', wake, { once: true })
  })
}
