/**
 * The Evals pages' small widgets: a run's status pill, the score bar, the
 * filter chip, the breadcrumbs of a detail page, the pagination footer of a
 * list, a row of a card's key and value, and the empty, failed, and error
 * states.
 * @module @lyteboat/studio-web/client/studio-evals-primitives
 */

import type { ReactNode } from 'react'
import type { StudioEvalRunStatus } from '@lyteboat/contracts/studio'
import './studio-lyteboat-evals.css'

const STUDIO_EVAL_STATUS_PILLS: Readonly<Record<StudioEvalRunStatus, { pill: string; label: string; hint?: string }>> = {
  running: { pill: 'evals-pill-info', label: '运行中' },
  passed: { pill: 'evals-pill-ok', label: '通过' },
  failed: { pill: 'evals-pill-err', label: '未通过' },
  error: { pill: 'evals-pill-err', label: '失败' },
  stopped: { pill: 'evals-pill-err', label: '已取消' },
  interrupted: { pill: 'evals-pill-warn', label: '已中断', hint: '运行时 Studio 重启过，没有等到结果' },
  incomplete: { pill: 'evals-pill-warn', label: '不完整', hint: '运行目录里没有结果文件' },
}

const STUDIO_EVAL_PAGE_SIZES = [25, 50, 100] as const
const STUDIO_EVAL_PAGE_BUTTONS = 5

/** A run's status; `reason` says why it broke. */
export function StudioEvalsStatusPill({ status, reason }: { status: StudioEvalRunStatus; reason?: string | undefined }) {
  const { pill, label, hint } = STUDIO_EVAL_STATUS_PILLS[status]
  return (
    <span className={`evals-pill ${pill}`} title={reason ?? hint}>
      <span className="evals-pill-dot" />
      {label}
    </span>
  )
}

/** A share (0 to 1) as a bar and a percentage. */
export function StudioEvalsScoreBar({ value }: { value: number }) {
  return (
    <div className="evals-score-row">
      <div className="evals-score-bar" style={{ width: 120 }}>
        {value > 0 && <div className="evals-score-bar-fill" style={{ width: `${String(value * 100)}%` }} />}
      </div>
      <span className="evals-score-num">{Math.round(value * 100)}%</span>
    </div>
  )
}

/** A filter chip; the active one is inked. */
export function StudioEvalsFilterChip({ active, onClick, children }: { active: boolean; onClick(): void; children: ReactNode }) {
  return <button className={`evals-filter-chip ${active ? 'active' : ''}`} onClick={onClick} type="button">{children}</button>
}

/** One step of a detail page's breadcrumbs; the last has no action. */
interface StudioEvalsCrumb {
  label: string
  onClick?: () => void
}

/** The breadcrumbs over a detail page's title. */
export function StudioEvalsCrumbs({ items }: { items: readonly StudioEvalsCrumb[] }) {
  return (
    <nav aria-label="路径" className="evals-crumbs">
      {items.map((item, index) => (
        <span key={item.label} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          {index > 0 && <span className="evals-crumbs-sep">/</span>}
          {item.onClick === undefined
            ? <span className="evals-mono-sm">{item.label}</span>
            : <button onClick={item.onClick} type="button">{item.label}</button>}
        </span>
      ))}
    </nav>
  )
}

/** A list's footer: the rows shown, the page size, and the first five pages. */
export function StudioEvalsPagination({ total, page, perPage, onPage, onPerPage }: {
  total: number
  page: number
  perPage: number
  onPage(page: number): void
  onPerPage(perPage: number): void
}) {
  const pages = Math.max(1, Math.ceil(total / perPage))
  const start = total === 0 ? 0 : (page - 1) * perPage + 1
  const end = Math.min(page * perPage, total)
  const buttons = Array.from({ length: Math.min(pages, STUDIO_EVAL_PAGE_BUTTONS) }, (_, index) => index + 1)
  return (
    <div className="evals-pagination">
      <span className="evals-pagination-left">第 {start}–{end} 条，共 {total} 条</span>
      <div className="evals-pagination-right">
        <label className="evals-pagination-per">
          <span>每页</span>
          <select onChange={event => onPerPage(Number(event.target.value))} value={perPage}>
            {STUDIO_EVAL_PAGE_SIZES.map(size => <option key={size} value={size}>{size}</option>)}
          </select>
        </label>
        <div className="evals-pagination-pages">
          <button aria-label="上一页" className="evals-pagination-page" disabled={page <= 1} onClick={() => onPage(page - 1)} type="button">‹</button>
          {buttons.map(item => (
            <button aria-label={`第 ${String(item)} 页`} className={`evals-pagination-page ${item === page ? 'active' : ''}`} key={item} onClick={() => onPage(item)} type="button">{item}</button>
          ))}
          <button aria-label="下一页" className="evals-pagination-page" disabled={page >= pages} onClick={() => onPage(page + 1)} type="button">›</button>
        </div>
      </div>
    </div>
  )
}

/** A line of a card's key and value; `title` holds what the value cuts. */
export function StudioEvalsConfigRow({ name, mono = false, title, children }: { name: string; mono?: boolean; title?: string | undefined; children: ReactNode }) {
  return (
    <div className="evals-config-row">
      <span>{name}</span>
      <span className={mono ? 'evals-mono-sm' : ''} title={title}>{children}</span>
    </div>
  )
}

/** An empty or loading state: a title, a detail, and an action. */
export function StudioEvalsEmpty({ title, detail, children }: { title: string; detail?: string; children?: ReactNode }) {
  return (
    <div className="evals-empty">
      <strong>{title}</strong>
      {detail !== undefined && <span>{detail}</span>}
      {children}
    </div>
  )
}

/** A reading that failed before it ever answered, with a retry. */
export function StudioEvalsLoadFailed({ error, onRetry }: { error: string; onRetry(): void }) {
  return (
    <StudioEvalsEmpty detail={error} title="载入失败">
      <button className="btn btn-sm" onClick={onRetry} style={{ marginTop: 8 }} type="button">重试</button>
    </StudioEvalsEmpty>
  )
}

/** A failure, said where it happened. */
export function StudioEvalsErrorCallout({ label, message }: { label: string; message: string }) {
  return (
    <div className="evals-callout evals-callout-error studio-evals-notice" role="alert">
      <span className="evals-callout-icon">✕</span>
      <div className="evals-callout-body">
        <span className="evals-callout-label">{label}</span>
        <span>{message}</span>
      </div>
    </div>
  )
}
