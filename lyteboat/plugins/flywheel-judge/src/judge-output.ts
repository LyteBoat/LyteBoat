/**
 * What a model's answer must be, and how it is read: one JSON object, taken
 * leniently from around a code fence, checked against its schema, then
 * against the rubric's rules (an assessable dimension carries a score,
 * evidence is deduplicated and capped at three, only groundedness may wait
 * for detail, a capability named is one of the directory, a detail request
 * names a tool call that has a result, an expected rejection carries no
 * capability). A reading either yields the judged values in the contract's
 * types or lists every error, in words a repair request can quote.
 * @module @lyteboat/flywheel-judge/judge-output
 */

import { z } from 'zod'
import { FLYWHEEL_ATTRIBUTIONS, FLYWHEEL_AUTO_DIMENSIONS, FLYWHEEL_BOUNDARIES, FLYWHEEL_DIMENSION_FLOORS, FLYWHEEL_MAX_SCORE } from '@lyteboat/contracts/flywheel'
import type { FlywheelAttribution, FlywheelBoundary, FlywheelCapabilityScores, FlywheelDimensionScore, FlywheelTurnEvaluation } from '@lyteboat/contracts/flywheel'

/** The most characters kept of a summary, a reason, or another one-sentence text; longer text is cut, not refused. */
const SHORT_TEXT_MAX_CHARS = 240

/** The most characters kept of a new demand's label. */
const DEMAND_LABEL_MAX_CHARS = 120

/** The most evidence items one dimension keeps, and the most capabilities, attributions, and detail requests of one output. */
const MAX_EVIDENCE = 3
const MAX_CAPABILITIES = 3
const MAX_ATTRIBUTIONS = 3
const MAX_DETAIL_REQUESTS = 3

const shortText = z.string().trim().min(1).transform(text => text.slice(0, SHORT_TEXT_MAX_CHARS))

const judgeDimensionSchema = z.object({
  status: z.enum(['assessable', 'unknown', 'needs_detail']),
  score: z.number().int().min(0).max(FLYWHEEL_MAX_SCORE).nullish(),
  reason: shortText,
  evidence: z.array(z.number().int()).nullish(),
})

const judgeTurnOutputSchema = z.object({
  boundary: z.enum(FLYWHEEL_BOUNDARIES).default('in_scope'),
  summary: shortText,
  capabilities: z.array(z.object({
    capability: z.string().trim().min(1),
    task_resolution: judgeDimensionSchema,
    groundedness: judgeDimensionSchema,
    skill_match: judgeDimensionSchema,
  })).max(MAX_CAPABILITIES),
  context_loss: z.object({ detected: z.boolean(), reason: z.string().nullish() }).nullish(),
  clarification: z.object({ triggered: z.boolean(), capability: z.string().nullish(), gap: z.string().nullish() }).nullish(),
  new_demand: z.object({ detected: z.boolean(), label: z.string().nullish(), goal: z.string().nullish() }).nullish(),
  attributions: z.record(z.string(), z.string().nullish()).nullish(),
  detail_requests: z.array(z.object({ call_id: z.string().min(1), need: shortText })).nullish(),
})

const judgeVerificationOutputSchema = z.object({
  observations: z.array(z.object({
    capability: z.string().trim().min(1),
    score: z.number().int().min(0).max(FLYWHEEL_MAX_SCORE),
    reason: shortText,
    evidence: z.array(z.number().int()).nullish(),
  })).min(1),
  insufficient_evidence: z.string().nullish(),
})

type JudgeTurnOutput = z.infer<typeof judgeTurnOutputSchema>

/** What an output may name. */
type FlywheelJudgeOutputNames = {
  /** The built capabilities of the directory the model was given. */
  capabilityNames: ReadonlySet<string>
  /** The `seq` of the items the model was shown. */
  itemSeqs: ReadonlySet<number>
  /** The `call_id` of the tool calls whose result a verification can read. */
  callIds: ReadonlySet<string>
  /** Drop evidence and detail requests that name nothing the model was shown, instead of refusing the output: for the last round, where a wrong reference must not cost the judging. */
  dropUnknown: boolean
}

/** A scoring call's output, validated: the judged values of a {@link FlywheelTurnEvaluation} before any score is derived. */
export type FlywheelJudgedTurn = Pick<FlywheelTurnEvaluation, 'boundary' | 'summary' | 'capabilities' | 'contextLoss' | 'clarification' | 'newDemand' | 'attributions'> & {
  /** The capabilities whose groundedness waits for a verification. */
  needsDetail: string[]
  /** The tool results the verification is to read: each names a tool call that has one. */
  detailRequests: { callId: string; need: string }[]
}

/** A verification call's output, validated: each waiting capability's groundedness. */
type FlywheelJudgedVerification = {
  groundedness: Map<string, FlywheelDimensionScore>
  /** Why the evidence falls short, when it does. */
  insufficientEvidence?: string
}

/** A reading of one raw output: the judged values, or every reason it is refused. */
export type FlywheelJudgeOutputReading<Judged> = { ok: true; judged: Judged } | { ok: false; errors: string[] }

const JSON_FENCE = /```(?:json)?\s*(.*?)```/su

function parseJudgeJson(raw: string): { ok: true; json: unknown } | { ok: false; error: string } {
  let text = raw.trim()
  const fenced = JSON_FENCE.exec(text)?.[1]
  if (fenced !== undefined) text = fenced.trim()
  if (!text.startsWith('{')) {
    const start = text.indexOf('{')
    const end = text.lastIndexOf('}')
    if (start >= 0 && end > start) text = text.slice(start, end + 1)
  }
  try {
    return { ok: true, json: JSON.parse(text) }
  } catch (error: unknown) {
    return { ok: false, error: `the output is not one JSON object: ${error instanceof Error ? error.message : String(error)}` }
  }
}

/**
 * Read one JSON object out of a model's raw output, leniently from around a
 * code fence or surrounding text, and check it against a schema.
 * @param raw - the model's text.
 * @param schema - what the object must be.
 * @returns the checked object, or every reason the output is refused, in words a repair request can quote.
 */
export function parseFlywheelJudgeOutput<Output>(raw: string, schema: z.ZodType<Output>): { ok: true; output: Output } | { ok: false; errors: string[] } {
  const parsed = parseJudgeJson(raw)
  if (!parsed.ok) return { ok: false, errors: [parsed.error] }
  const checked = schema.safeParse(parsed.json)
  if (checked.success) return { ok: true, output: checked.data }
  return { ok: false, errors: checked.error.issues.map(issue => `${issue.path.join('.') || '<root>'}: ${issue.message}`) }
}

function evidenceOf(cited: readonly number[] | null | undefined, path: string, names: Pick<FlywheelJudgeOutputNames, 'itemSeqs' | 'dropUnknown'>, errors: string[]): number[] {
  const seqs = [...new Set(cited ?? [])]
  const unknown = seqs.filter(seq => !names.itemSeqs.has(seq))
  if (unknown.length > 0 && !names.dropUnknown) errors.push(`${path}.evidence: ${unknown.join(', ')} is not the seq of an item shown; valid: ${[...names.itemSeqs].join(', ')}`)
  return seqs.filter(seq => names.itemSeqs.has(seq)).slice(0, MAX_EVIDENCE)
}

function blank(text: string | null | undefined): text is null | undefined | '' {
  return text === null || text === undefined || text.trim() === ''
}

function capabilitiesOf(output: JudgeTurnOutput, names: FlywheelJudgeOutputNames, errors: string[]): { capabilities: FlywheelCapabilityScores[]; needsDetail: string[] } {
  const needsDetail: string[] = []
  const seen = new Set<string>()
  const capabilities = output.capabilities.map((judged, index): FlywheelCapabilityScores => {
    const path = `capabilities.${index}`
    if (seen.has(judged.capability)) errors.push(`${path}.capability: "${judged.capability}" appears twice`)
    seen.add(judged.capability)
    if (!names.capabilityNames.has(judged.capability)) errors.push(`${path}.capability: "${judged.capability}" is not a built capability of the directory; valid: ${[...names.capabilityNames].join(', ')}`)
    const dimensions: FlywheelCapabilityScores['dimensions'] = {}
    for (const dimension of FLYWHEEL_AUTO_DIMENSIONS) {
      const scored = judged[dimension]
      const assessable = scored.status === 'assessable'
      if (assessable && (scored.score === null || scored.score === undefined)) errors.push(`${path}.${dimension}: an assessable dimension needs a score`)
      // Only groundedness can be checked against a tool result; elsewhere "needs detail" reads as not judged.
      if (scored.status === 'needs_detail' && dimension === 'groundedness') needsDetail.push(judged.capability)
      dimensions[dimension] = { score: assessable ? scored.score ?? null : null, reason: scored.reason, evidence: evidenceOf(scored.evidence, `${path}.${dimension}`, names, errors) }
    }
    return { capability: judged.capability, dimensions }
  })
  return { capabilities, needsDetail }
}

function attributionsOf(output: JudgeTurnOutput, errors: string[]): FlywheelTurnEvaluation['attributions'] {
  const categories: readonly string[] = FLYWHEEL_ATTRIBUTIONS
  const attributions = Object.entries(output.attributions ?? {}).flatMap(([category, explanation]): FlywheelTurnEvaluation['attributions'] => {
    if (!categories.includes(category)) {
      errors.push(`attributions.${category}: not an attribution category; valid: ${categories.join(', ')}`)
      return []
    }
    return blank(explanation) ? [] : [{ category: category as FlywheelAttribution, explanation: explanation.trim().slice(0, SHORT_TEXT_MAX_CHARS) }]
  })
  const boundary = output.boundary
  // The boundary call is itself the attribution; the model need not repeat it.
  if ((boundary === 'false_rejection' || boundary === 'boundary_violation') && !attributions.some(attribution => attribution.category === boundary)) {
    attributions.unshift({ category: boundary, explanation: output.summary })
  }
  return attributions.slice(0, MAX_ATTRIBUTIONS)
}

const EXPECTED_REJECTION_FORBIDDEN: readonly FlywheelAttribution[] = ['capability_unavailable', 'incomplete_delivery', 'intent_misinterpretation']

function checkBoundaryRules(boundary: FlywheelBoundary, judged: Pick<FlywheelJudgedTurn, 'capabilities' | 'clarification' | 'newDemand' | 'attributions'>, errors: string[]): void {
  if (boundary !== 'in_scope' && judged.newDemand !== undefined) errors.push(`new_demand: detected must be false when boundary is ${boundary}`)
  if (judged.capabilities.length === 0 && boundary !== 'expected_rejection' && boundary !== 'false_rejection' && judged.clarification === undefined && judged.newDemand === undefined) {
    errors.push(`capabilities: empty needs a clarification or a new demand when boundary is ${boundary}`)
  }
  if (boundary === 'expected_rejection') {
    const forbidden = judged.attributions.filter(attribution => EXPECTED_REJECTION_FORBIDDEN.includes(attribution.category)).map(attribution => attribution.category)
    if (forbidden.length > 0) errors.push(`attributions: expected_rejection cannot carry ${forbidden.join(', ')}`)
  }
  if (boundary === 'boundary_violation') {
    const floor = FLYWHEEL_DIMENSION_FLOORS.task_resolution
    judged.capabilities.forEach((capability, index) => {
      const score = capability.dimensions.task_resolution?.score
      if (score !== null && score !== undefined && score > floor) errors.push(`capabilities.${index}.task_resolution: boundary_violation needs a score of ${floor} or less`)
    })
  }
}

function detailRequestsOf(output: JudgeTurnOutput, needsDetail: readonly string[], names: Pick<FlywheelJudgeOutputNames, 'callIds' | 'dropUnknown'>, errors: string[]): FlywheelJudgedTurn['detailRequests'] {
  if (needsDetail.length === 0) return []
  const needByCallId = new Map<string, string>()
  for (const [index, request] of (output.detail_requests ?? []).entries()) {
    if (names.callIds.has(request.call_id)) needByCallId.set(request.call_id, request.need)
    else if (!names.dropUnknown) errors.push(`detail_requests.${index}.call_id: "${request.call_id}" is not a tool call with a result; valid: ${[...names.callIds].join(', ')}`)
  }
  return [...needByCallId].slice(0, MAX_DETAIL_REQUESTS).map(([callId, need]) => ({ callId, need }))
}

/**
 * Read a scoring call's raw output.
 * @param raw - the model's text.
 * @param names - the capabilities, items, and tool calls the output may name.
 * @returns the judged values, or every reason the output is refused.
 */
export function readFlywheelTurnOutput(raw: string, names: FlywheelJudgeOutputNames): FlywheelJudgeOutputReading<FlywheelJudgedTurn> {
  const parsed = parseFlywheelJudgeOutput(raw, judgeTurnOutputSchema)
  if (!parsed.ok) return parsed
  const output = parsed.output
  const errors: string[] = []
  // An expected rejection is `good` by the boundary call alone: scores the model still filled in would put a total beside a verdict they had no part in.
  const { capabilities, needsDetail } = output.boundary === 'expected_rejection' ? { capabilities: [], needsDetail: [] } : capabilitiesOf(output, names, errors)
  const { context_loss: contextLoss, clarification, new_demand: newDemand } = output
  if (contextLoss?.detected === true && blank(contextLoss.reason)) errors.push('context_loss.reason: needed when detected is true')
  if (clarification?.triggered === true && blank(clarification.gap)) errors.push('clarification.gap: needed when triggered is true')
  if (newDemand?.detected === true && (blank(newDemand.label) || blank(newDemand.goal))) errors.push('new_demand: label and goal are needed when detected is true')
  const judged: FlywheelJudgedTurn = {
    boundary: output.boundary,
    summary: output.summary,
    capabilities,
    needsDetail,
    ...contextLoss?.detected === true && !blank(contextLoss.reason) ? { contextLoss: contextLoss.reason.trim().slice(0, SHORT_TEXT_MAX_CHARS) } : {},
    ...clarification?.triggered === true && !blank(clarification.gap)
      ? {
          clarification: {
            // A target outside the directory is left out: the gap still counts, under no capability.
            ...!blank(clarification.capability) && names.capabilityNames.has(clarification.capability) ? { capability: clarification.capability } : {},
            gap: clarification.gap.trim().slice(0, SHORT_TEXT_MAX_CHARS),
          },
        }
      : {},
    ...newDemand?.detected === true && !blank(newDemand.label) && !blank(newDemand.goal)
      ? { newDemand: { label: newDemand.label.trim().slice(0, DEMAND_LABEL_MAX_CHARS), goal: newDemand.goal.trim().slice(0, SHORT_TEXT_MAX_CHARS) } }
      : {},
    attributions: attributionsOf(output, errors),
    detailRequests: detailRequestsOf(output, needsDetail, names, errors),
  }
  checkBoundaryRules(output.boundary, judged, errors)
  return errors.length === 0 ? { ok: true, judged } : { ok: false, errors }
}

/**
 * Read a verification call's raw output.
 * @param raw - the model's text.
 * @param names - the items the output may cite.
 * @param waiting - the capabilities whose groundedness the call was to score; the output must score exactly these.
 * @returns each capability's groundedness, or every reason the output is refused.
 */
export function readFlywheelVerificationOutput(raw: string, names: Pick<FlywheelJudgeOutputNames, 'itemSeqs' | 'dropUnknown'>, waiting: readonly string[]): FlywheelJudgeOutputReading<FlywheelJudgedVerification> {
  const parsed = parseFlywheelJudgeOutput(raw, judgeVerificationOutputSchema)
  if (!parsed.ok) return parsed
  const errors: string[] = []
  const groundedness = new Map(parsed.output.observations.map((observation, index): [string, FlywheelDimensionScore] => [
    observation.capability,
    { score: observation.score, reason: observation.reason, evidence: evidenceOf(observation.evidence, `observations.${index}`, names, errors) },
  ]))
  if (groundedness.size !== waiting.length || waiting.some(capability => !groundedness.has(capability))) {
    errors.push(`observations: one for each of ${waiting.join(', ')}, and no other`)
  }
  if (errors.length > 0) return { ok: false, errors }
  const insufficientEvidence = parsed.output.insufficient_evidence
  return { ok: true, judged: { groundedness, ...blank(insufficientEvidence) ? {} : { insufficientEvidence: insufficientEvidence.trim().slice(0, SHORT_TEXT_MAX_CHARS) } } }
}
