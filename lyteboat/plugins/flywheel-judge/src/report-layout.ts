/**
 * How one day's material is laid out for the model that writes the daily
 * report: Markdown, the coverage first (the report must say how many turns it
 * covers), then the totals, the funnel, the capabilities by quadrant, the
 * turned-away turns, the handoffs, the new demands, the transitions, and the
 * sample turns as a table, one row per sample under its quote mark. The text
 * is held to a character limit by leaving out samples from the end, whole
 * rows only; the statistics before them always stay.
 * @module @lyteboat/flywheel-judge/report-layout
 */

import { FLYWHEEL_LOW_SCORE_BELOW } from '@lyteboat/contracts/flywheel'
import type {
  FlywheelBottleneckReason, FlywheelCapabilityQuadrant, FlywheelDailyReportMaterial, FlywheelDailyReportSample, FlywheelInsightAlignment,
  FlywheelInsightCapability, FlywheelVerdict,
} from '@lyteboat/contracts/flywheel'
import { FLYWHEEL_REPORT_UNKNOWN } from './report-prompt.ts'

/** A day's material as the model reads it. */
type FlywheelReportLayout = {
  /** The user message. */
  text: string
  /** The marks of the samples the text lists. */
  shownRefs: string[]
  /** How many samples were left out to fit the limit. */
  droppedSamples: number
}

/** The most rows of the transitions table, and of each list of question excerpts. */
const MAX_TRANSITION_ROWS = 10
const MAX_EXCERPTS = 3

const NONE = '无'
const NO_SCORE = '暂无'

/** The quadrants whose capabilities had turns, with the heading each is listed under. */
const USED_QUADRANTS = [
  ['core_value', '核心价值（命中，各项指标没有越线）'],
  ['bottleneck', '瓶颈（命中，均分、低分占比或澄清占比越线）'],
] as const satisfies readonly (readonly [FlywheelCapabilityQuadrant, string])[]

const BOTTLENECK_REASONS: Readonly<Record<FlywheelBottleneckReason, string>> = {
  low_mean: '均分低',
  low_rate: '低分占比高',
  clarification_rate: '澄清占比高',
}

const VERDICTS: Readonly<Record<FlywheelVerdict, string>> = { good: '好', fair: '一般', bad: '差', uncertain: '存疑' }

const scoreText = (score: number | null): string => score === null ? NO_SCORE : String(Number(score.toFixed(2)))

const rateText = (rate: number): string => `${String(Math.round(rate * 100))}%`

/** Every way a text breaks a line; a user's words must stay on the line the layout gives them. */
const LINE_BREAKS = /\r\n|[\r\n\u2028\u2029]/gu

const onOneLine = (text: string): string => text.replaceAll(LINE_BREAKS, ' ')

function tableCell(text: string): string {
  return onOneLine(text.replaceAll('\\', '\\\\').replaceAll('|', '\\|'))
}

const tableRow = (cells: readonly string[]): string => `| ${cells.map(tableCell).join(' | ')} |`

function table(header: readonly string[], rows: readonly (readonly string[])[]): string[] {
  return [tableRow(header), `|${header.map(() => '---').join('|')}|`, ...rows.map(tableRow)]
}

function capabilityRow(capability: FlywheelInsightCapability): string[] {
  const { scores } = capability
  return [
    capability.kind === 'candidate' ? `${capability.name}（新需求）` : capability.name,
    String(scores.totalCount),
    scoreText(scores.mean),
    String(scores.lowCount),
    `${String(capability.clarificationCount)}（${rateText(capability.clarificationRate)}）`,
    String(capability.contextLossCount),
    capability.bottleneckReasons.map(reason => BOTTLENECK_REASONS[reason]).join('、') || NONE,
  ]
}

function capabilityLines(capabilities: readonly FlywheelInsightCapability[]): string[] {
  const header = ['能力', '轮次', '均分', '低分轮次', '澄清轮次（占比）', '上下文丢失', '越线原因']
  const namesOf = (quadrant: FlywheelCapabilityQuadrant): string => capabilities.filter(capability => capability.quadrant === quadrant).map(capability => capability.name).join('、') || NONE
  const lines: string[] = []
  for (const [quadrant, title] of USED_QUADRANTS) {
    const rows = capabilities.filter(capability => capability.quadrant === quadrant).toSorted((left, right) => right.scores.totalCount - left.scores.totalCount)
    lines.push(`### ${title}`, ...rows.length === 0 ? [NONE] : table(header, rows.map(capabilityRow)), '')
  }
  lines.push(`- 已建、当日没有命中：${namesOf('idle_built')}`, `- 已停用：${namesOf('disabled')}`)
  return lines
}

function excerptLine(label: string, excerpts: readonly string[]): string[] {
  return excerpts.length === 0 ? [] : [`- ${label}：${excerpts.slice(0, MAX_EXCERPTS).map(excerpt => `「${onOneLine(excerpt)}」`).join('；')}`]
}

function statisticLines(material: FlywheelDailyReportMaterial): string[] {
  const { coverage, alignment } = material
  const { totals, funnel, sessionDepth, rejections, handoffs } = alignment
  const anomalies = alignment.anomalies.map(anomaly => `${anomaly.key}（${anomaly.level}）${String(anomaly.count)} 轮`).join('；') || NONE
  return [
    `# ${material.day} ${material.agentName} 日报材料`,
    '',
    '## 覆盖情况',
    `- 请求数：${coverage.requestCount === null ? FLYWHEEL_REPORT_UNKNOWN : String(coverage.requestCount)}`,
    `- 已评价轮次：${String(coverage.evaluatedTurns)}`,
    `- 已评分轮次：${String(coverage.scoredTurns)}`,
    `- 尚未评完的轮次：${String(coverage.unfinishedTurns)}`,
    '',
    '## 总体',
    `- 均分：${scoreText(totals.mean)}（满分 5）`,
    `- 低分轮次（低于 ${String(FLYWHEEL_LOW_SCORE_BELOW)} 分）：${String(totals.lowScoreTurns)}`,
    `- 触发澄清的轮次：${String(totals.clarificationTurns)}`,
    `- 新需求轮次：${String(totals.newDemandTurns)}`,
    `- 上下文丢失轮次：${String(totals.contextLossTurns)}`,
    `- 补证失败、分数不计的轮次：${String(totals.verificationFailedTurns)}`,
    `- 会话：${String(sessionDepth.totalSessions)} 个，单轮 ${String(sessionDepth.singleTurnSessions)} 个，多轮 ${String(sessionDepth.multiTurnSessions)} 个`,
    `- 需关注的异常：${anomalies}`,
    '',
    '## 漏斗',
    '每一轮只归入一处。',
    `- 已评价 ${String(funnel.evaluatedTurns)}：被拦下 ${String(funnel.rejectedTurns)}，运行出错 ${String(funnel.runErrorTurns)}，受理 ${String(funnel.acceptedTurns)}`,
    `- 受理 ${String(funnel.acceptedTurns)}：新需求 ${String(funnel.newDemandTurns)}，没有命中已建能力 ${String(funnel.unmatchedTurns)}，命中 ${String(funnel.matchedTurns)}`,
    `- 命中 ${String(funnel.matchedTurns)}：上下文丢失 ${String(funnel.contextLossTurns)}，澄清后没有解决 ${String(funnel.clarifyingTurns)}，低分 ${String(funnel.lowScoreTurns)}，交付 ${String(funnel.deliveredTurns)}`,
    `- 交付 ${String(funnel.deliveredTurns)}：其中高质量 ${String(funnel.highQualityTurns)}`,
    '',
    '## 能力分布',
    ...capabilityLines(alignment.capabilities),
    '',
    '## 未受理',
    // The three kinds are apart and add up to the total; a new demand is counted across them.
    `- 被拦下 ${String(rejections.totalRejected)} 轮：判为误拦 ${String(rejections.falseRejectionCount)}，其余的会话首轮 ${String(rejections.misdispatchCount)}、后续轮 ${String(rejections.normalSwitchCount)}`,
    `- 被拦下的轮次里计为新需求的 ${String(rejections.newDemandCount)} 轮`,
    ...excerptLine('首轮被拦的提问', rejections.misdispatchSamples),
    ...excerptLine('后续轮被拦的提问', rejections.normalSwitchSamples),
    ...excerptLine('误拦的提问', rejections.falseRejectionSamples),
    '',
    '## 转出',
    `- 共 ${String(handoffs.totalCount)} 轮${handoffs.channels.length === 0 ? '' : `：${handoffs.channels.map(channel => `${channel.key} ${String(channel.turnCount)} 轮`).join('；')}`}`,
    '',
    '## 新需求',
    ...alignment.newDemands.length === 0 ? [NONE] : table(['需求', '轮次', '会话'], alignment.newDemands.map(demand => [demand.name, String(demand.turnCount), String(demand.sessionCount)])),
    '',
    '## 能力切换',
    ...transitionLines(alignment.transitions),
  ]
}

function transitionLines(transitions: FlywheelInsightAlignment['transitions']): string[] {
  if (transitions.length === 0) return [NONE]
  // The switches that cost the most score come first; one without a baseline has nothing to compare.
  const worstFirst = transitions.toSorted((left, right) => (left.baselineDelta ?? 0) - (right.baselineDelta ?? 0)).slice(0, MAX_TRANSITION_ROWS)
  return table(
    ['从', '到', '轮次', '切换后均分', '首问均分', '差值', '上下文丢失'],
    worstFirst.map(transition => [
      transition.fromName, transition.toName, String(transition.scores.totalCount), scoreText(transition.scores.mean), scoreText(transition.targetBaseline.mean),
      scoreText(transition.baselineDelta), String(transition.contextLossCount),
    ]),
  )
}

function sampleRow(sample: FlywheelDailyReportSample): string {
  const flags = [
    ...sample.contextLost ? ['上下文丢失'] : [],
    ...sample.clarification ? ['触发澄清'] : [],
    ...sample.newDemand === undefined ? [] : [`新需求：${sample.newDemand}`],
  ]
  return tableRow([
    sample.ref,
    sample.questionExcerpt,
    sample.capabilityName ?? NONE,
    scoreText(sample.score),
    VERDICTS[sample.verdict],
    sample.boundary,
    flags.join('、') || '常规',
    sample.attributions.join('、') || NONE,
    sample.summary,
  ])
}

/**
 * @param material - the day's statistics and the turns the report may quote, the most telling first.
 * @param maxChars - the limit of the text; the statistics stay even past it, and samples are left out from the end until the text fits.
 * @returns the text, the marks of the samples it lists, and how many samples were left out.
 */
export function layOutFlywheelDailyReport(material: FlywheelDailyReportMaterial, maxChars: number): FlywheelReportLayout {
  const statistics = [...statisticLines(material), '', '## 抽样轮次']
  if (material.samples.length === 0) return { text: [...statistics, NONE].join('\n'), shownRefs: [], droppedSamples: 0 }
  const head = [...statistics, ...table(['编号', '用户提问', '能力', '得分', '判定', '边界', '标记', '归因', '小结'], [])]
  const rows = material.samples.map(sampleRow)
  const textOf = (shown: number): string => {
    const dropped = rows.length - shown
    return [...head, ...rows.slice(0, shown), ...dropped === 0 ? [] : ['', `另有 ${String(dropped)} 条样本因材料长度上限没有列出。`]].join('\n')
  }
  let shown = rows.length
  while (shown > 0 && textOf(shown).length > maxChars) shown -= 1
  return { text: textOf(shown), shownRefs: material.samples.slice(0, shown).map(sample => sample.ref), droppedSamples: rows.length - shown }
}
