/**
 * The role grants, in the system drawer's 用户 tab (admins only): a searchable,
 * filterable table of 50 a page, and a form that grants a role or changes one.
 * Nobody edits or deletes their own row, and the last admin can be neither
 * demoted nor deleted; the server enforces both, the panel only shows them.
 * @module @lyteboat/studio-web/client/studio-users-panel
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import type { StudioGrant, StudioRole } from '@lyteboat/contracts/studio'
import { studioApi, studioErrorMessage } from './studio-api-client.ts'
import { STUDIO_ROLE_LABELS, useStudioAuth } from './studio-auth-context.tsx'
import { useStudioReading } from './studio-call-state.ts'
import { useStudioConfirm } from './studio-confirm-dialog.tsx'
import { PlusIcon } from './studio-icons.tsx'
import { StudioModal } from './studio-modal.tsx'
import { StudioSearchBox } from './studio-search-box.tsx'

const STUDIO_ROLE_OPTIONS: readonly StudioRole[] = ['admin', 'editor', 'viewer']
const USERS_PAGE_SIZE = 50

/** A select's value as a role; `undefined` for the filter's `all`. */
function studioRoleOf(value: string): StudioRole | undefined {
  return STUDIO_ROLE_OPTIONS.find(role => role === value)
}

/** One page of grants and the conditions that select it. */
function useStudioGrants(reloadKey: number, onTotalChange: (total: number) => void) {
  const [query, setQuery] = useState('')
  const [role, setRole] = useState<StudioRole | undefined>(undefined)
  const [offset, setOffset] = useState(0)
  const { answer, error, loading, reload } = useStudioReading(useCallback(
    () => studioApi.users({ text: query.trim(), role, limit: USERS_PAGE_SIZE, offset }),
    [offset, query, role],
  ))

  const reloadedKey = useRef(reloadKey)
  useEffect(() => {
    if (reloadedKey.current === reloadKey) return
    reloadedKey.current = reloadKey
    void reload()
  }, [reloadKey, reload])
  useEffect(() => { if (answer !== null) onTotalChange(answer.total) }, [answer, onTotalChange])

  return {
    grants: answer?.users ?? [],
    total: answer?.total ?? 0,
    adminCount: answer?.adminCount ?? 0,
    error, loading, reload, query, role, offset, setOffset,
    search: (text: string) => { setQuery(text); setOffset(0) },
    filter: (next: StudioRole | undefined) => { setRole(next); setOffset(0) },
  }
}

type StudioGrantsState = ReturnType<typeof useStudioGrants>

interface StudioGrantDraft {
  mode: 'create' | 'edit'
  userId: string
  role: StudioRole
}

function StudioGrantRow({ grant, selected, lastAdmin, busy, edit, remove }: { grant: StudioGrant; selected: boolean; lastAdmin: boolean; busy: boolean; edit(): void; remove(): void }) {
  const { user } = useStudioAuth()
  return (
    <tr className={selected ? 'selected' : ''}>
      <td><code>{grant.userId}</code></td>
      <td><span className="badge">{STUDIO_ROLE_LABELS[grant.role]}</span></td>
      <td>{grant.updatedBy === '' ? '系统' : grant.updatedBy}</td>
      <td>{new Date(grant.updatedAt).toLocaleString()}</td>
      <td>
        <div className="button-row">
          {grant.userId === user?.userId ? <span className="badge">当前用户</span> : (
            <>
              <button className="action-button" onClick={edit} type="button">编辑</button>
              <button className="action-button" disabled={lastAdmin || busy} onClick={remove} title={lastAdmin ? '至少要保留一个管理员' : '删除授权'} type="button">删除</button>
            </>
          )}
        </div>
      </td>
    </tr>
  )
}

function StudioGrantsPager({ state }: { state: StudioGrantsState }) {
  const { total, offset, loading, setOffset } = state
  const pageEnd = Math.min(offset + state.grants.length, total)
  return (
    <div className="users-pagination">
      <span>{total === 0 ? '共 0 条' : `第 ${String(offset + 1)}–${String(pageEnd)} 条，共 ${String(total)} 条`}</span>
      <div className="button-row">
        <button className="action-button" disabled={offset === 0 || loading} onClick={() => setOffset(Math.max(0, offset - USERS_PAGE_SIZE))} type="button">上一页</button>
        <button className="action-button" disabled={pageEnd >= total || loading} onClick={() => setOffset(offset + USERS_PAGE_SIZE)} type="button">下一页</button>
      </div>
    </div>
  )
}

function StudioGrantForm({ draft, lastAdmin, busy, error, change, save, cancel }: { draft: StudioGrantDraft; lastAdmin: boolean; busy: boolean; error: string | null; change(draft: StudioGrantDraft): void; save(): void; cancel(): void }) {
  return (
    <StudioModal
      footer={(
        <>
          <button className="action-button" onClick={cancel} type="button">取消</button>
          <button className="action-button action-button-primary" disabled={busy || draft.userId.trim() === ''} onClick={save} type="button">{busy ? '保存中…' : '保存'}</button>
        </>
      )}
      onClose={cancel}
      title={draft.mode === 'create' ? '授权' : '修改角色'}
    >
      <div className="users-form">
        {error !== null && <div className="feedback-banner feedback-banner-error" role="alert">{error}</div>}
        <label className="form-field">
          <span>登录名</span>
          <input disabled={draft.mode === 'edit'} onChange={event => change({ ...draft, userId: event.target.value })} value={draft.userId} />
        </label>
        <label className="form-field">
          <span>角色</span>
          <select disabled={lastAdmin} onChange={event => change({ ...draft, role: studioRoleOf(event.target.value) ?? draft.role })} value={draft.role}>
            {STUDIO_ROLE_OPTIONS.map(role => <option key={role} value={role}>{STUDIO_ROLE_LABELS[role]}</option>)}
          </select>
        </label>
        {lastAdmin && <div className="feedback-banner">至少要保留一个管理员</div>}
      </div>
    </StudioModal>
  )
}

/** The grants' changes: the open form, the change on its way, and what the last one did. */
function useStudioGrantChanges(state: StudioGrantsState) {
  const confirm = useStudioConfirm()
  const [draft, setDraft] = useState<StudioGrantDraft | null>(null)
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [feedback, setFeedback] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [formError, setFormError] = useState<string | null>(null)

  function open(next: StudioGrantDraft | null): void {
    setDraft(next)
    setSelectedUserId(next?.mode === 'edit' ? next.userId : null)
    setFeedback(null)
    setFormError(null)
  }

  async function save(grant: StudioGrantDraft): Promise<void> {
    setBusy(true)
    setFormError(null)
    try {
      const saved = await studioApi.grant({ userId: grant.userId.trim(), role: grant.role })
      setDraft(null)
      setFeedback(`已保存 ${saved.userId} 的角色`)
      setSelectedUserId(saved.userId)
      if (state.offset === 0) await state.reload()
      else state.setOffset(0)
    } catch (nextError: unknown) {
      setFormError(studioErrorMessage(nextError))
    } finally {
      setBusy(false)
    }
  }

  async function remove(grant: StudioGrant): Promise<void> {
    if (!await confirm({ title: '删除授权', message: `删除 ${grant.userId} 的角色授权？删除后要重新授权才能恢复。`, tone: 'danger', confirmLabel: '删除' })) return
    setBusy(true)
    setFeedback(null)
    setError(null)
    try {
      await studioApi.revoke(grant.userId)
      setFeedback(`已删除 ${grant.userId} 的角色授权`)
      setSelectedUserId(null)
      // The last row of the last page is gone: show the page before it.
      if (state.offset > 0 && state.grants.length === 1) state.setOffset(state.offset - USERS_PAGE_SIZE)
      else await state.reload()
    } catch (nextError: unknown) {
      setError(studioErrorMessage(nextError))
    } finally {
      setBusy(false)
    }
  }

  // A refused removal's reason stands until the list is read again.
  useEffect(() => { if (state.loading) setError(null) }, [state.loading])

  return { draft, setDraft, selectedUserId, busy, feedback, error, formError, open, save, remove }
}

/**
 * @param reloadKey - bumped by the drawer's 刷新; a new value reads the page again.
 * @param onTotalChange - told how many grants match, for the tab's count.
 */
export function StudioUsersPanel({ reloadKey, onTotalChange }: { reloadKey: number; onTotalChange(total: number): void }) {
  const state = useStudioGrants(reloadKey, onTotalChange)
  const changes = useStudioGrantChanges(state)
  const { draft } = changes
  const { grants, loading } = state
  const error = changes.error ?? (loading ? null : state.error)
  const isLastAdmin = (grant: StudioGrant | undefined): boolean => grant?.role === 'admin' && state.adminCount <= 1
  const selected = grants.find(grant => grant.userId === changes.selectedUserId) ?? grants[0]

  return (
    <section className="users-panel">
      {changes.feedback !== null && <div className="feedback-banner">{changes.feedback}</div>}
      <div className="workspace-surface users-table-panel">
        <StudioSearchBox label="搜索登录名" onChange={state.search} placeholder="搜索登录名" value={state.query}>
          <select aria-label="按角色筛选" className="field-input users-role-filter" onChange={event => state.filter(studioRoleOf(event.target.value))} value={state.role ?? 'all'}>
            <option value="all">全部角色</option>
            {STUDIO_ROLE_OPTIONS.map(role => <option key={role} value={role}>{STUDIO_ROLE_LABELS[role]}</option>)}
          </select>
          <button aria-haspopup="dialog" className="action-button action-button-primary users-grant-button" onClick={() => changes.open({ mode: 'create', userId: '', role: 'viewer' })} type="button"><PlusIcon />授权</button>
        </StudioSearchBox>

        {loading && <div className="empty-surface">载入中…</div>}
        {error !== null && <div className="feedback-banner feedback-banner-error">{error}</div>}
        {!loading && error === null && grants.length === 0 && <div className="empty-surface">暂无角色授权</div>}
        {!loading && grants.length > 0 && (
          <div className="users-table-shell">
            <table className="users-table">
              <thead><tr><th>登录名</th><th>角色</th><th>修改人</th><th>修改时间</th><th>操作</th></tr></thead>
              <tbody>
                {grants.map(grant => (
                  <StudioGrantRow
                    busy={changes.busy}
                    edit={() => changes.open({ mode: 'edit', userId: grant.userId, role: grant.role })}
                    grant={grant}
                    key={grant.userId}
                    lastAdmin={isLastAdmin(grant)}
                    remove={() => void changes.remove(grant)}
                    selected={grant.userId === selected?.userId}
                  />
                ))}
              </tbody>
            </table>
          </div>
        )}
        <StudioGrantsPager state={state} />
      </div>

      {draft !== null && (
        <StudioGrantForm
          busy={changes.busy}
          cancel={() => changes.open(null)}
          change={changes.setDraft}
          draft={draft}
          error={changes.formError}
          lastAdmin={draft.mode === 'edit' && isLastAdmin(grants.find(grant => grant.userId === draft.userId))}
          save={() => void changes.save(draft)}
        />
      )}
    </section>
  )
}
