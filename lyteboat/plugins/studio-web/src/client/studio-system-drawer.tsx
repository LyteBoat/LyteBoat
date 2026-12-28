/**
 * The system drawer, opened from the top bar's gear and by `/system` and
 * `/users`: where the Studio runs (with why the flywheel is not shown, when
 * its database cannot be used), the environment variables (their secrets
 * masked by the server, filterable by name), and, for admins behind a sign-in,
 * the role grants.
 * @module @lyteboat/studio-web/client/studio-system-drawer
 */

import { useMemo, useState } from 'react'
import type { StudioSystemAnswer } from '@lyteboat/contracts/studio'
import { studioApi } from './studio-api-client.ts'
import { useStudioReading } from './studio-call-state.ts'
import { studioFlywheelGateNotice } from './studio-flywheel-score-gate.ts'
import { SearchIcon } from './studio-icons.tsx'
import { StudioSideDrawer, StudioSideDrawerTabs } from './studio-side-drawer.tsx'
import { studioTextMatches } from './studio-text-filter.ts'
import { StudioUsersPanel } from './studio-users-panel.tsx'

/** The drawer's tabs. */
export type StudioSystemDrawerTab = 'runtime' | 'env' | 'users'

type StudioSystemValue = string | number | readonly string[] | undefined

type StudioSystemRow = readonly [label: string, value: StudioSystemValue]

function StudioSystemValueCell({ value }: { value: StudioSystemValue }) {
  if (value === undefined || value === '') return '—'
  if (typeof value === 'string' || typeof value === 'number') return value
  if (value.length === 0) return '—'
  return (
    <div className="sys-path-list">
      {value.map((item, index) => <span className="sys-path-item" key={index}>{item}</span>)}
    </div>
  )
}

function StudioSystemGroup({ title, rows }: { title: string; rows: readonly StudioSystemRow[] }) {
  return (
    <section className="system-drawer-group">
      <h3>{title}</h3>
      <table className="sys-kv-table">
        <tbody>
          {rows.map(([label, value]) => (
            <tr key={label}>
              <td>{label}</td>
              <td><StudioSystemValueCell value={value} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  )
}

function mebibytes(value: StudioSystemValue): string | undefined {
  return typeof value === 'number' ? `${(value / 1024 / 1024).toLocaleString(undefined, { maximumFractionDigits: 0 })} MiB` : undefined
}

/** @param flywheelNotice - why the flywheel is not shown, when an operator can do something about it. */
function StudioRuntimePanel({ system: { os, runtime, lyteboat, properties }, flywheelNotice }: { system: StudioSystemAnswer; flywheelNotice: string | null }) {
  const uptime = runtime['uptimeSeconds']
  return (
    <div className="system-drawer-groups">
      <StudioSystemGroup
        rows={[
          ['系统', os['type']],
          ['内核版本', os['release']],
          ['版本', os['version']],
          ['架构', os['machine']],
          ['处理器', os['arch']],
          ['主机名', os['hostname']],
        ]}
        title="操作系统"
      />
      <StudioSystemGroup
        rows={[
          ['版本', runtime['node']],
          ['V8 版本', runtime['v8']],
          ['平台', os['platform']],
          ['可执行文件路径', runtime['execPath']],
          ['进程号', runtime['pid']],
          ['运行时长', uptime === undefined ? undefined : `${String(uptime)} 秒`],
        ]}
        title="Node 运行时"
      />
      <StudioSystemGroup
        rows={[
          ['CPU 核数', properties['cpuCount']],
          ['字节序', properties['endianness']],
          ['总内存', mebibytes(properties['totalMemoryBytes'])],
          ['可用内存', mebibytes(properties['freeMemoryBytes'])],
          ['工作目录', properties['cwd']],
          ['Node 启动参数', properties['execArgv']],
        ]}
        title="系统属性"
      />
      <StudioSystemGroup
        rows={[
          ['版本', lyteboat.version],
          ['dsh 基线', lyteboat.dshBase],
          ['内核扩展', lyteboat.extensions],
          ['数据目录', lyteboat.home],
          ['智能体目录', lyteboat.agentRoots],
          ...flywheelNotice === null ? [] : [['飞轮不可用', flywheelNotice] as const],
        ]}
        title="Lyteboat"
      />
    </div>
  )
}

function StudioEnvironmentPanel({ env }: { env: StudioSystemAnswer['env'] }) {
  const [filter, setFilter] = useState('')
  const shown = useMemo(() => env.filter(entry => studioTextMatches(filter, [entry.name])), [env, filter])
  return (
    <>
      <div className="filter-bar system-drawer-env-bar">
        <div className="search">
          <SearchIcon />
          <input aria-label="按变量名过滤" onChange={event => setFilter(event.target.value)} placeholder="按变量名过滤" value={filter} />
        </div>
        {filter.trim() !== '' && <span className="system-drawer-env-count">{shown.length} / {env.length}</span>}
      </div>
      <table className="sys-env-table">
        <tbody>
          {shown.length === 0
            ? <tr><td className="sys-env-empty" colSpan={2}>没有匹配的环境变量</td></tr>
            : shown.map(entry => <tr key={entry.name}><td>{entry.name}</td><td>{entry.value}</td></tr>)}
        </tbody>
      </table>
    </>
  )
}

/** @param showUsers - whether the user may manage the grants; without it `/users` opens the runtime tab. */
export function StudioSystemDrawer({ initialTab, showUsers, onClose }: { initialTab: StudioSystemDrawerTab; showUsers: boolean; onClose(): void }) {
  const { answer: system, error, loading, reload } = useStudioReading(studioApi.system)
  // The drawer stands outside the pages' shell context, so it asks for the gate itself; a reload asks again.
  const { answer: flywheelGate, reload: reloadFlywheelGate } = useStudioReading(studioApi.flywheelGate)
  const [tab, setTab] = useState<StudioSystemDrawerTab>(initialTab === 'users' && !showUsers ? 'runtime' : initialTab)
  const [usersTotal, setUsersTotal] = useState<number | undefined>(undefined)
  const [usersReloadKey, setUsersReloadKey] = useState(0)
  const onUsers = tab === 'users'

  return (
    <StudioSideDrawer
      headerActions={(
        <button className="action-button" disabled={!onUsers && loading} onClick={() => { if (onUsers) setUsersReloadKey(key => key + 1); else void Promise.all([reload(), reloadFlywheelGate()]) }} type="button">刷新</button>
      )}
      onClose={onClose}
      tabs={(
        <StudioSideDrawerTabs<StudioSystemDrawerTab>
          active={tab}
          label="系统"
          onChange={setTab}
          tabs={[
            { id: 'runtime', label: '运行环境' },
            { id: 'env', label: '环境变量', count: system?.env.length },
            ...(showUsers ? [{ id: 'users' as const, label: '用户', count: usersTotal }] : []),
          ]}
        />
      )}
      title="系统"
      width={880}
    >
      <div aria-labelledby={`side-drawer-tab-${tab}`} className="system-drawer-panel" id={`side-drawer-panel-${tab}`} role="tabpanel">
        {showUsers && <div hidden={!onUsers}><StudioUsersPanel onTotalChange={setUsersTotal} reloadKey={usersReloadKey} /></div>}
        {!onUsers && loading && system === null && <div className="empty-surface">载入中…</div>}
        {!onUsers && !loading && error !== null && <div className="empty-surface">载入失败：{error}</div>}
        {tab === 'runtime' && system !== null && <StudioRuntimePanel flywheelNotice={studioFlywheelGateNotice(flywheelGate)} system={system} />}
        {tab === 'env' && system !== null && <StudioEnvironmentPanel env={system.env} />}
      </div>
    </StudioSideDrawer>
  )
}
