/**
 * How the overviews hold each part they load: one part failing leaves the
 * others alone, so a failure is a state and not an exception.
 * @module @lyteboat/studio-web/client/studio-load-state
 */

/** One part: on its way, failed, or here. */
export type StudioLoad<T> = { state: 'loading' } | { state: 'failed' } | { state: 'ready'; data: T }

/** The settled state of `request`; it never rejects. */
export function studioLoadOf<T>(request: Promise<T>): Promise<StudioLoad<T>> {
  return request.then(data => ({ state: 'ready', data }), () => ({ state: 'failed' }))
}
