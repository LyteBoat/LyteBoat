/**
 * Waiting for SQLite's write lock without blocking the process. node:sqlite
 * waits for a lock synchronously, so the connection's own busy timeout is
 * kept short ({@link SQLITE_BUSY_TIMEOUT_MS}) and a statement that still
 * finds the database locked is tried again after an asynchronous pause.
 * @module @lyteboat/datasource-sql/sqlite-busy-retry
 */

import { setTimeout as sleep } from 'node:timers/promises'

/** How long one attempt blocks the process waiting for a lock. */
export const SQLITE_BUSY_TIMEOUT_MS = 20

const SQLITE_BUSY = 5
const RETRY_PAUSE_MIN_MS = 20
const RETRY_PAUSE_SPREAD_MS = 30

// SQLite's primary result code is the low byte of the extended code node:sqlite reports as `errcode`.
function sqliteResultCode(error: unknown): number | undefined {
  if (!(error instanceof Error)) return undefined
  const { errcode } = error as Error & { errcode?: unknown }
  return typeof errcode === 'number' ? errcode & 0xff : undefined
}

/**
 * Run one statement, again while another connection holds the lock it needs.
 * @param attempt - runs the statement; it has no effect when it throws.
 * @param lockWaitMs - how long to keep trying.
 * @returns what `attempt` returned.
 * @throws the last busy error once `lockWaitMs` have passed, and any other error at once.
 */
export async function retryWhileSqliteBusy<T>(attempt: () => T | Promise<T>, lockWaitMs: number): Promise<T> {
  const deadline = Date.now() + lockWaitMs
  for (;;) {
    try {
      return await attempt()
    } catch (error) {
      if (sqliteResultCode(error) !== SQLITE_BUSY) throw error
      if (Date.now() >= deadline) throw new Error(`lyteboat datasource sql: the database stayed locked for ${String(lockWaitMs)} ms`, { cause: error })
    }
    await sleep(RETRY_PAUSE_MIN_MS + Math.random() * RETRY_PAUSE_SPREAD_MS)
  }
}
