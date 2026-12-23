/**
 * Which page of a list is shown: a page past the end (a filter or a deletion
 * shortened the list) falls back to the last one.
 * @module @lyteboat/studio-web/client/studio-evals-paging
 */

import { useState } from 'react'

const STUDIO_EVAL_DEFAULT_PAGE_SIZE = 25

/** The rows of the page shown, and what the list's footer needs. */
interface StudioEvalsPaging<T> {
  rows: T[]
  footer: { total: number; page: number; perPage: number; onPage(page: number): void; onPerPage(perPage: number): void }
  /** Back to the first page, for a filter that changes what the pages hold. */
  toFirstPage(): void
}

/** Page through `items`, starting at the first page with 25 rows. */
export function useStudioEvalsPaging<T>(items: readonly T[]): StudioEvalsPaging<T> {
  const [page, setPage] = useState(1)
  const [perPage, setPerPage] = useState(STUDIO_EVAL_DEFAULT_PAGE_SIZE)
  const current = Math.min(page, Math.max(1, Math.ceil(items.length / perPage)))
  return {
    rows: items.slice((current - 1) * perPage, current * perPage),
    footer: { total: items.length, page: current, perPage, onPage: setPage, onPerPage: setPerPage },
    toFirstPage: () => setPage(1),
  }
}
