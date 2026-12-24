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

/**
 * What to show while the parts of a page arrive.
 * @param current - the parts showing now.
 * @param next - what has arrived of the parts now asked for.
 * @param complete - whether every part has arrived or failed.
 * @returns `next`, unless a complete older set would give way to an incomplete one.
 */
export function studioPartsShown<T>(current: T, next: T, complete: (parts: T) => boolean): T {
  return complete(next) || !complete(current) ? next : current
}
