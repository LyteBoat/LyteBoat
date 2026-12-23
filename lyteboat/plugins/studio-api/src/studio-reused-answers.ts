/**
 * Answers a Studio endpoint makes once and gives again for a while, so pages
 * that poll or open together do not read the same files over and over.
 * @module @lyteboat/studio-api/studio-reused-answers
 */

/** How long figures drawn from serve's turn metrics are reused. */
export const STUDIO_FIGURES_REUSE_MS = 30_000

/** An answer reused while it is younger than `ms`, per key. */
export class StudioReusedAnswers<T> {
  private readonly answers = new Map<string, { at: number; answer: Promise<T> }>()

  constructor(private readonly ms: number) {}

  get(key: string, make: () => Promise<T>): Promise<T> {
    const now = Date.now()
    for (const [old, { at }] of this.answers) if (now - at >= this.ms) this.answers.delete(old)
    const reused = this.answers.get(key)
    if (reused !== undefined) return reused.answer
    const answer = make()
    this.answers.set(key, { at: now, answer })
    // A failed answer is not reused: the next call tries again.
    answer.catch(() => { this.answers.delete(key) })
    return answer
  }
}
