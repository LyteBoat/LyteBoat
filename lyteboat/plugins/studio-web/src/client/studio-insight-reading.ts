/**
 * How the 业务洞察 page and its tabs hold what they read: a reading that the
 * page's refresh repeats, and that asks for nothing until what it depends on
 * is known. As every reading, it keeps its last answer while the next one
 * runs and when it fails.
 * @module @lyteboat/studio-web/client/studio-insight-reading
 */

import { useCallback, useEffect, useRef } from 'react'
import { useStudioReading } from './studio-call-state.ts'

/**
 * @param read - the reading, memoized on what it asks for; null while it cannot be asked yet, which answers null.
 * @param refreshKey - a change of it reads again.
 * @returns the reading's state.
 */
export function useStudioInsightReading<T>(read: (() => Promise<T>) | null, refreshKey: number): ReturnType<typeof useStudioReading<T | null>> {
  const reading = useStudioReading(useCallback(async (): Promise<T | null> => (read === null ? null : await read()), [read]))
  const { reload } = reading
  const readKey = useRef(refreshKey)

  useEffect(() => {
    if (readKey.current === refreshKey) return
    readKey.current = refreshKey
    void reload()
  }, [refreshKey, reload])

  return reading
}
