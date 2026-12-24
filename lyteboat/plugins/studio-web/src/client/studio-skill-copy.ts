/**
 * How the skills page says a skill's facts: who may invoke it, when its file
 * changed, how the agent picks its skills, and what a hot-fix of a released
 * agent does.
 * @module @lyteboat/studio-web/client/studio-skill-copy
 */

import type { StudioSkillRouting, StudioSkillSummary } from '@lyteboat/contracts/studio'

const STUDIO_ROUTING_MODE_TEXT: Readonly<Record<StudioSkillRouting['mode'], string>> = { dynamic: '模型按描述挑选', full: '全部载入', off: '不加载技能' }

/** The one-word policy on a skill's card: `auto` when the model may pick it, `manual` when only the user may, `off` when nobody may. */
export function studioSkillPolicy({ modelInvocable, userInvocable }: Pick<StudioSkillSummary, 'modelInvocable' | 'userInvocable'>): 'auto' | 'manual' | 'off' {
  if (modelInvocable) return 'auto'
  return userInvocable ? 'manual' : 'off'
}

/** Who may invoke a skill, spelled out. */
export function studioSkillInvokers({ modelInvocable, userInvocable }: Pick<StudioSkillSummary, 'modelInvocable' | 'userInvocable'>): string {
  if (modelInvocable && userInvocable) return '模型和用户'
  if (modelInvocable) return '模型'
  return userInvocable ? '用户' : '都不能'
}

/** The line over the skills list; it names the router's model only when it is not the agent's own. */
export function studioSkillRoutingText({ mode, provider, model }: StudioSkillRouting): string {
  const router = [provider, model].filter(part => part !== undefined).join('/')
  return `路由：${STUDIO_ROUTING_MODE_TEXT[mode]}${router === '' ? '' : ` · ${router}`}`
}

/** A moment as the pages write one, in the browser's time zone: `2026-12-20 14:32:42`. */
export function studioSkillUpdatedText(epochMs: number): string {
  const date = new Date(epochMs)
  const pad = (part: number): string => String(part).padStart(2, '0')
  return `${String(date.getFullYear())}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

/** What the confirmation before a hot-fix says when the agent has a release lock. */
export function studioSkillHotFixWarning(releaseVersion: string): string {
  return `这个智能体有发布锁（v${releaseVersion}）。保存后目录内容和锁不一致：左栏会显示「偏离发布」，按锁上线的 serve 重启时会拒绝它。技能正文在 serve 里下次调用时生效，名称和描述要等 serve 重启。这次修改会写进审计记录。`
}
