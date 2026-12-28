/**
 * The link from a figure of the 业务洞察 page to the turns behind it: 「明细」
 * at the end of a row, or the figure itself. It is a real link, so it opens
 * in a new tab like any other.
 * @module @lyteboat/studio-web/client/studio-insight-detail-link
 */

import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'

/**
 * @param to - the path of 对话明细 or 问题 with the conditions of the figure.
 * @param children - the link's text; 「明细」 when absent.
 */
export function StudioInsightDetailLink({ to, children = '明细' }: { to: string; children?: ReactNode }) {
  return <Link className="flywheel-link studio-flywheel-detail-link" to={to}>{children}</Link>
}
