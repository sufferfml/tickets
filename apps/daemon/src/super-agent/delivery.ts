import type { AgentTurn } from "@deskfleet/protocol/agent"
import type { StoredSuperTicket } from "./state.ts"

export interface RoundDeliveryEvaluation {
  delivered: boolean
  summary: string
  evidence: string[]
  humanChecks: string[]
  /** If not delivered, explains why the card stays in `in_progress` (e.g. waiting for user input or incomplete). */
  pendingReason?: string
  waitingForInput?: boolean
}

export type RoundDeliveryEvaluator = (input: {
  ticket: StoredSuperTicket
  turn: AgentTurn
  finalText: string
  unboundedOutcome?: boolean
}) => RoundDeliveryEvaluation

const waitingForHumanPattern = /(?:请确认|请你确认|请先确认|需要你(?:确认|选择|提供|决定)|等待你(?:确认|回复|提供|决定)|请告知|请提供|请你(?:选择|决定)|请选择|还未确定|尚未决定|which option|please confirm|waiting for your|need your (?:input|decision|confirmation)|before (?:i|we) (?:proceed|continue)|let me know (?:which|how|whether))/iu
const incompleteProgressPattern = /^(?:进度更新|阶段进展|尚未完成|未完成|仍在|blocked|in progress|partial update)/iu
const unresolvedBlockerPattern = /(?:尚未完成|暂未完成|还没完成|无法继续|已被阻塞|被阻塞|等待.*?(?:确认|决定|回复|授权|提供)|not yet (?:complete|completed|finished|done)|still in progress|cannot proceed (?:until|without)|blocked (?:on|by|waiting))/iu
const verificationEvidencePattern = /(?:test|tests|passed|vitest|node --test|tsc|typecheck|build|commit|verified|fixed|implemented|resolved|验证|通过|测试|修复|改动|新增|已完成)/iu

/**
 * Evaluate whether a completed Worker turn satisfies delivery criteria for the ticket's current round
 * and extract structured `{ summary, evidence, humanChecks }` before moving the ticket to Completed.
 *
 * - Never treats an unbounded/empty outcome or explicit question/blocker as delivered.
 * - Extracts bulleted evidence and human check items cleanly against `latestAcceptance ?? scope`.
 */
export function evaluateRoundDelivery(input: {
  ticket: StoredSuperTicket
  turn: AgentTurn
  finalText: string
  unboundedOutcome?: boolean
}): RoundDeliveryEvaluation {
  const { ticket, turn, finalText, unboundedOutcome } = input
  const trimmed = finalText.trim()

  if (turn.state !== "completed") {
    return {
      delivered: false,
      summary: trimmed || `Turn ended in state ${turn.state}.`,
      evidence: [],
      humanChecks: [],
      pendingReason: `Worker turn ended with state "${turn.state}".`,
    }
  }

  const isSilentCompletedFallback = trimmed === "The worker finished its turn. Its session contains the execution details."
  if (!trimmed || unboundedOutcome || isSilentCompletedFallback) {
    return {
      delivered: false,
      summary: trimmed || "Worker exited without a final delivery boundary.",
      evidence: [],
      humanChecks: [],
      pendingReason: "Worker turn ended without a verifiable delivery summary.",
      waitingForInput: true,
    }
  }

  if (incompleteProgressPattern.test(trimmed)) {
    return {
      delivered: false,
      summary: trimmed.slice(0, 500),
      evidence: [],
      humanChecks: [],
      pendingReason: "Output indicates work is still incomplete.",
    }
  }

  const lines = trimmed.split(/\r?\n/u).map(line => line.trim()).filter(Boolean)
  const checksHeading = /^(?:#{1,4}\s*)?(?:待(?:人|用户)?检查|待验收|待确认|人工检查|验收检查项|human checks?|to verify|manual checks?)\s*[:：]?$/iu
  const evidenceHeading = /^(?:#{1,4}\s*)?(?:证据|验证|测试|改动|变更|evidence|verification|checks? passed|changes?)\s*[:：]?$/iu
  const nonCheckLines: string[] = []
  let scanSection: "none" | "evidence" | "checks" = "none"
  for (const line of lines) {
    if (evidenceHeading.test(line)) { scanSection = "evidence"; continue }
    if (checksHeading.test(line)) { scanSection = "checks"; continue }
    if (scanSection !== "checks") nonCheckLines.push(line)
  }
  const waitingLine = nonCheckLines.find(line => waitingForHumanPattern.test(line))
  if (waitingLine) {
    return {
      delivered: false,
      summary: trimmed.slice(0, 500),
      evidence: [],
      humanChecks: [],
      pendingReason: waitingLine.slice(0, 500),
      waitingForInput: true,
    }
  }
  const blockerLine = nonCheckLines.find(line => unresolvedBlockerPattern.test(line))
  if (blockerLine) {
    return {
      delivered: false,
      summary: trimmed.slice(0, 500),
      evidence: [],
      humanChecks: [],
      pendingReason: blockerLine.slice(0, 500),
      waitingForInput: waitingForHumanPattern.test(trimmed),
    }
  }

  const evidence: string[] = []
  const humanChecks: string[] = []
  let mode: "none" | "evidence" | "checks" = "none"

  for (const line of lines) {
    if (evidenceHeading.test(line)) {
      mode = "evidence"
      continue
    }
    if (checksHeading.test(line)) {
      mode = "checks"
      continue
    }
    const bulletMatch = /^(?:[-*•]|\d+[.)、])\s*(.+)$/u.exec(line)
    if (bulletMatch) {
      const content = bulletMatch[1]!.trim()
      if (mode === "checks") {
        humanChecks.push(content)
      } else if (mode === "evidence") {
        evidence.push(content)
      } else if (verificationEvidencePattern.test(content)) {
        evidence.push(content)
      }
      continue
    }
    const inlineEvidence = /^(?:证据|验证|evidence)\s*[:：]\s*(.+)$/iu.exec(line)
    if (inlineEvidence) {
      evidence.push(inlineEvidence[1]!.trim())
      continue
    }
    const inlineCheck = /^(?:待(?:人|用户)?检查|待验收|human check)\s*[:：]\s*(.+)$/iu.exec(line)
    if (inlineCheck) {
      humanChecks.push(inlineCheck[1]!.trim())
      continue
    }
  }

  const summary = lines[0]!.slice(0, 400)
  const acceptance = ticket.latestAcceptance || ticket.scope
  if (!evidence.length) {
    const verificationLines = nonCheckLines.filter(line => verificationEvidencePattern.test(line))
    if (verificationLines.length) {
      evidence.push(...verificationLines.slice(0, 3).map(line => line.slice(0, 300)))
    }
  }
  if (!evidence.length) {
    return {
      delivered: false,
      summary,
      evidence: [],
      humanChecks: [],
      pendingReason: "Worker output did not include verifiable delivery evidence for this round.",
      waitingForInput: true,
    }
  }
  if (!humanChecks.length && acceptance) {
    humanChecks.push(`核对验收条件：${acceptance.slice(0, 200)}`)
  }

  return {
    delivered: true,
    summary,
    evidence: evidence.slice(0, 8),
    humanChecks: humanChecks.slice(0, 6),
  }
}
