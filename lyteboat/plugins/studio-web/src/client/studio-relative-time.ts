/**
 * How long ago a moment was: 刚刚, then minutes, hours, or days. Only a list
 * ordered by age says it this way; elsewhere a moment is written in full.
 * @module @lyteboat/studio-web/client/studio-relative-time
 */

/**
 * @param epochMs - the moment, in milliseconds since the epoch.
 * @returns `刚刚`, `12 分钟前`, `3 小时前`, or `2 天前`.
 */
export function formatStudioRelativeTime(epochMs: number): string {
  const minutes = Math.floor((Date.now() - epochMs) / 60_000)
  if (minutes < 1) return '刚刚'
  if (minutes < 60) return `${String(minutes)} 分钟前`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${String(hours)} 小时前`
  return `${String(Math.floor(hours / 24))} 天前`
}
