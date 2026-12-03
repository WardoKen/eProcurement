// Purchase Request progress per category group. The server computes it
// (backend/api/pr_progress.py) and sends it as `progress` on PR records.

export const PROGRESS_STEPS = [
  { key: 'under_review', label: 'Under BAC Review' },
  { key: 'supplier_matching', label: 'Supplier Matching' },
  { key: 'rfq_sent', label: 'RFQ Sent' },
  { key: 'supplier_response', label: 'Supplier Response' },
  { key: 'completed', label: 'Completed' },
]

export const stepIndex = (key) => PROGRESS_STEPS.findIndex((step) => step.key === key)

// "1 of 2 categories" for a step only some groups reached; '' otherwise.
export function partialReach(progress, stepKey) {
  const total = progress?.group_count || 0
  const reached = progress?.step_reach?.[stepKey] || 0
  return total > 1 && reached > 0 && reached < total ? `${reached} of ${total} categories` : ''
}

export const hasCategoryBreakdown = (progress) => (progress?.groups?.length || 0) > 1

export function progressTone(stage) {
  if (stage === 'rejected') return 'tone-danger'
  if (stage === 'completed') return 'tone-success'
  if (stage === 'supplier_matching' || stage === 'rfq_sent' || stage === 'supplier_response') return 'tone-progress'
  if (stage === 'submitted') return 'tone-neutral'
  return 'status-review'
}
