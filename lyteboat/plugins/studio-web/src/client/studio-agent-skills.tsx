/**
 * An agent's skills: the list beside the chosen skill's SKILL.md and
 * diagnostics. An admin can hot-fix a skill that has a file: the whole
 * SKILL.md, saved against the version read (`If-Match`), after a confirmation
 * when the agent has a release lock the change departs from. `?skill=<name>`
 * opens a skill; without it the first one is open.
 * @module @lyteboat/studio-web/client/studio-agent-skills
 */

import { useCallback, useEffect, useState, type Dispatch, type SetStateAction } from 'react'
import { useSearchParams } from 'react-router-dom'
import type { StudioAgent, StudioSkillDetail, StudioSkillDiagnosticsAnswer, StudioSkillSummary } from '@lyteboat/contracts/studio'
import { studioApi, studioErrorCode, studioErrorMessage } from './studio-api-client.ts'
import { useStudioAuth } from './studio-auth-context.tsx'
import { useStudioCall } from './studio-call-state.ts'
import { StudioCollapsedRail, useStudioRailCollapse } from './studio-collapsible-rail.tsx'
import { useStudioConfirm } from './studio-confirm-dialog.tsx'
import './studio-lyteboat-agent.css'
import { useStudioShell } from './studio-shell.tsx'
import { studioSkillHotFixWarning } from './studio-skill-copy.ts'
import { StudioSkillEditor, StudioSkillView, type StudioSkillDetailTab } from './studio-skill-detail.tsx'
import { StudioSkillList } from './studio-skill-list.tsx'

/** The banner over a skill's detail. */
interface StudioSkillFeedback {
  text: string
  failed: boolean
}

/** A hot-fix under way: the skill, the text being edited, and the version of the file it replaces. */
interface StudioSkillHotFix {
  name: string
  draft: string
  sha256: string
}

const STUDIO_SKILL_CHANGED_SINCE_READ = '文件打开之后被改过，没有保存。先复制改动，取消后再编辑，就是新的文件。'

/** What a hot-fix of this skill starts from; null when it has no file to replace. */
function studioHotFixSource(detail: StudioSkillDetail | null): StudioSkillHotFix | null {
  return detail?.file !== undefined && detail.sha256 !== undefined ? { name: detail.name, draft: detail.file, sha256: detail.sha256 } : null
}

/** One skill, mounted per skill, so its tab and its diagnostics start fresh. */
function StudioSkillPane({ agent, skill, hotFix, setHotFix, setFeedback, onSaved }: {
  agent: StudioAgent
  skill: StudioSkillSummary
  hotFix: StudioSkillHotFix | null
  setHotFix: Dispatch<SetStateAction<StudioSkillHotFix | null>>
  setFeedback(feedback: StudioSkillFeedback | null): void
  onSaved(skill: StudioSkillDetail): void
}) {
  const { name } = skill
  const { user } = useStudioAuth()
  const confirm = useStudioConfirm()
  const detail = useStudioCall(useCallback(() => studioApi.skill(agent.id, name), [agent.id, name]))
  const [tab, setTab] = useState<StudioSkillDetailTab>('skill')
  const [report, setReport] = useState<StudioSkillDiagnosticsAnswer | null>(null)
  const [diagnosing, setDiagnosing] = useState(false)
  const [saving, setSaving] = useState(false)

  const diagnose = async (): Promise<void> => {
    setDiagnosing(true)
    setFeedback(null)
    try {
      setReport(await studioApi.diagnoseSkill(agent.id, name))
      setTab('diagnostics')
    } catch (error: unknown) {
      setFeedback({ text: `技能 ${name} 诊断失败：${studioErrorMessage(error)}`, failed: true })
    } finally {
      setDiagnosing(false)
    }
  }

  const save = async ({ draft, sha256 }: StudioSkillHotFix): Promise<void> => {
    if (agent.release !== undefined) {
      const confirmed = await confirm({ title: '热修已发布的智能体', message: studioSkillHotFixWarning(agent.release.version), tone: 'danger', confirmLabel: '保存' })
      if (!confirmed) return
    }
    setSaving(true)
    setFeedback(null)
    try {
      const answer = await studioApi.updateSkill(agent.id, name, { file: draft }, sha256)
      detail.setAnswer(answer.skill)
      // The checks were made on the file just replaced.
      setReport(null)
      setTab('skill')
      // Another skill may be open, or being edited, by the time the save is done.
      setHotFix(current => current?.name === name ? null : current)
      setFeedback({ text: `已保存技能 ${answer.skill.name}`, failed: false })
      onSaved(answer.skill)
    } catch (error: unknown) {
      const changed = studioErrorCode(error) === 'precondition_failed'
      setFeedback({ text: `技能 ${name}：${changed ? STUDIO_SKILL_CHANGED_SINCE_READ : studioErrorMessage(error)}`, failed: true })
      // The draft stays in the editor; the next edit starts from the file as it is now.
      if (changed) {
        await studioApi.skill(agent.id, name).then(detail.setAnswer, (readError: unknown) => {
          setFeedback({ text: `技能 ${name}：文件打开之后被改过，新文件没有读到，请刷新页面：${studioErrorMessage(readError)}`, failed: true })
        })
      }
    } finally {
      setSaving(false)
    }
  }

  if (hotFix !== null) {
    return <StudioSkillEditor draft={hotFix.draft} onCancel={() => setHotFix(null)} onDraft={draft => setHotFix({ ...hotFix, draft })} onSave={() => void save(hotFix)} saving={saving} />
  }
  const source = user?.role === 'admin' ? studioHotFixSource(detail.answer) : null
  return (
    <StudioSkillView
      detail={detail.answer}
      diagnostics={{ report, running: diagnosing, onDiagnose: () => void diagnose() }}
      error={detail.error}
      onEdit={source === null ? null : () => setHotFix(source)}
      onTab={setTab}
      skill={skill}
      tab={tab}
    />
  )
}

/** The 技能 section of an agent's workspace. */
export function StudioAgentSkills({ agent }: { agent: StudioAgent }) {
  const { refreshAgents } = useStudioShell()
  const list = useStudioCall(useCallback(() => studioApi.skills(agent.id), [agent.id]))
  const [searchParams] = useSearchParams()
  const requested = searchParams.get('skill')
  const [chosen, setChosen] = useState(requested)
  const [hotFix, setHotFix] = useState<StudioSkillHotFix | null>(null)
  const [feedback, setFeedback] = useState<StudioSkillFeedback | null>(null)
  const [query, setQuery] = useState('')
  const [collapsed, toggleCollapsed] = useStudioRailCollapse('agent-skills')

  const select = useCallback((name: string) => {
    setChosen(name)
    setHotFix(null)
    setFeedback(null)
  }, [])
  useEffect(() => {
    if (requested !== null) select(requested)
  }, [requested, select])

  if (list.error !== null) return <div className="empty-surface">{list.error}</div>
  if (list.answer === null) return <div className="empty-surface">载入中…</div>
  const { skills, routing } = list.answer
  const selected = skills.find(skill => skill.name === chosen) ?? skills[0]
  const saved = (skill: StudioSkillDetail): void => {
    list.setAnswer(current => current === null ? null : { ...current, skills: current.skills.map(item => item.name === skill.name ? skill : item) })
    // The rail's 「偏离发布」 badge follows the files.
    void refreshAgents()
  }

  return (
    <section className={`workspace-split ${collapsed ? 'list-collapsed' : ''}`}>
      {collapsed
        ? <StudioCollapsedRail count={skills.length} label="技能" onExpand={toggleCollapsed} />
        : <StudioSkillList activeName={hotFix === null ? selected?.name ?? null : null} onCollapse={toggleCollapsed} onQuery={setQuery} onSelect={select} query={query} routing={routing} skills={skills} />}
      <div className="workspace-surface split-detail">
        {feedback !== null && <div className={`feedback-banner ${feedback.failed ? 'feedback-banner-error' : ''}`}>{feedback.text}</div>}
        {selected === undefined
          ? <div className="empty-surface">未选择技能</div>
          : <StudioSkillPane agent={agent} hotFix={hotFix} key={selected.name} onSaved={saved} setFeedback={setFeedback} setHotFix={setHotFix} skill={selected} />}
      </div>
    </section>
  )
}
