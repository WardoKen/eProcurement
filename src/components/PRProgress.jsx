// "Progress by category": one compact row per category group of a Purchase
// Request (shown when it has more than one). Used on the End User's Live
// Status and on the BAC's PR list row. Data: lib/prProgress.js.
import { ArrowRight } from 'lucide-react'
import { PROGRESS_STEPS, hasCategoryBreakdown, progressTone, stepIndex } from '../lib/prProgress'

function StepDots({ status, label }) {
  const current = stepIndex(status)
  return (
    <span className="pr-group-steps" role="img" aria-label={`${label}: step ${current + 1} of ${PROGRESS_STEPS.length}`}>
      {PROGRESS_STEPS.map((step, index) => (
        <span key={step.key} className={`pr-group-step${index < current ? ' is-done' : index === current ? ' is-current' : ''}`} />
      ))}
    </span>
  )
}

export default function CategoryProgress({ progress, onOpenMatching, headingLevel = 3 }) {
  if (!hasCategoryBreakdown(progress)) return null
  const Heading = `h${headingLevel}`
  return (
    <section className="pr-category-progress" aria-label="Progress by category">
      <Heading className="pr-category-progress-title">Progress by category</Heading>
      <ul>
        {progress.groups.map((group) => (
          <li key={group.category} className="pr-group-row">
            <span className="pr-group-name">
              <strong>{group.category}</strong>
              <span className="supplier-subtext">{group.item_count} {group.item_count === 1 ? 'item' : 'items'}</span>
            </span>
            <span className="pr-group-status">
              <span className={`status-badge ${progressTone(group.status)}`}>{group.status_label}</span>
              <StepDots status={group.status} label={group.category} />
            </span>
            <span className="pr-group-counts">
              <span>{group.rfqs_issued} RFQ{group.rfqs_issued === 1 ? '' : 's'} issued</span>
              <span>{group.responses_received} {group.responses_received === 1 ? 'response' : 'responses'}</span>
            </span>
            {onOpenMatching && group.categorized && (
              <button type="button" className="link-like pr-group-link" onClick={() => onOpenMatching(group)}
                aria-label={`Open supplier matching for ${group.category}`}>
                Open matching <ArrowRight size={13} aria-hidden="true" />
              </button>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}
