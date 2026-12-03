// The Suppliers list: what needs the BAC's attention on each row, the quick
// tabs and summary cards, and the "More filters" badge.
//
// The items come from the server (GET /api/suppliers/ `attention`, built by
// backend/api/supplier_attention.py, most urgent first). A row from an older
// server without `attention` is read from its document flags, status and
// change count instead, so the list still works mid-deploy.

// Shown in grey, never counted as needing attention.
const NOT_COUNTED = new Set(['no_validity_date'])
const PENDING_STATUSES = new Set(['Pending Review', 'Pending'])
const DECIDABLE_STATUSES = new Set(['Pending Review', 'Pending', 'For Compliance'])

const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`

function legacyAttention(row) {
  if (row.is_deleted || row.is_active === false) return []
  const flags = row.document_flags || []
  const fromFlags = (code, level, fallback) => {
    const matching = flags.filter((flag) => flag.code === code)
    if (matching.length) return matching.map((flag) => ({ code, level, message: flag.message || fallback }))
    return (row.document_flag_codes || []).includes(code) ? [{ code, level, message: fallback }] : []
  }
  const items = [...fromFlags('expired', 'danger', 'A document has expired')]
  if (PENDING_STATUSES.has(row.status || 'Pending Review')) {
    items.push({ code: 'to_verify', level: 'warning', message: 'Registration to review' })
  }
  if (row.new_change_count > 0) {
    items.push({ code: 'profile_change', level: 'info', message: `${plural(row.new_change_count, 'profile change')} to review`, count: row.new_change_count })
  }
  items.push(...fromFlags('expiring_soon', 'warning', 'A document expires soon'))
  items.push(...fromFlags('no_validity_date', 'muted', 'No validity date recorded'))
  return items
}

export function attentionItems(row) {
  return Array.isArray(row.attention) ? row.attention : legacyAttention(row)
}

export function needsAttention(row) {
  return attentionItems(row).some((item) => !NOT_COUNTED.has(item.code))
}

const hasItem = (row, code, test = () => true) => attentionItems(row).some((item) => item.code === code && test(item))

// Each quick tab and summary card is one of these views.
const VIEW_TESTS = {
  attention: needsAttention,
  pending: (row) => !row.is_deleted && PENDING_STATUSES.has(row.status || 'Pending Review'),
  to_verify: (row) => hasItem(row, 'to_verify', (item) => item.count !== 0),
  expired: (row) => hasItem(row, 'expired'),
  expiring: (row) => hasItem(row, 'expiring_soon'),
  profile_change: (row) => hasItem(row, 'profile_change'),
  all: () => true,
}

export const SUPPLIER_TABS = [
  ['attention', 'Needs attention'],
  ['pending', 'Pending review'],
  ['expired', 'Expired documents'],
  ['expiring', 'Expiring soon'],
  ['all', 'All'],
]

export const SUPPLIER_SUMMARY_CARDS = [
  ['pending', 'Pending review'],
  ['to_verify', 'Documents to verify'],
  ['expired', 'Expired documents'],
  ['expiring', 'Expiring in 30 days'],
  ['profile_change', 'Profile changes to review'],
]

export const inSupplierView = (row, view) => (VIEW_TESTS[view] || VIEW_TESTS.all)(row)

// Counts for every view, from the rows already loaded (no extra request).
export function countSupplierViews(rows) {
  return Object.fromEntries(Object.keys(VIEW_TESTS).map((view) => [view, rows.filter(VIEW_TESTS[view]).length]))
}

export const DEFAULT_SUPPLIER_FILTERS = {
  status: 'all', source: 'all', dateRange: { from: '', to: '' }, showDeleted: false, sort: null,
}

// How many "More filters" differ from their default (the badge).
export function activeFilterCount({ status, source, dateRange, showDeleted, sort }) {
  return [status !== 'all', source !== 'all', Boolean(dateRange?.from || dateRange?.to), Boolean(showDeleted), Boolean(sort)]
    .filter(Boolean).length
}

// One pill per row: the account state wins over the registration status.
export function supplierStatusPill(row) {
  if (row.is_deleted) return { label: 'Deleted', className: 'tone-danger' }
  if (row.is_active === false) return { label: 'Deactivated', className: 'tone-neutral' }
  const status = row.status || 'Pending Review'
  if (status === 'Approved') return { label: 'Approved', className: 'tone-success' }
  if (status === 'Rejected') return { label: 'Rejected', className: 'tone-danger' }
  if (status === 'For Compliance') return { label: 'For compliance', className: 'status-review' }
  return { label: 'Pending review', className: 'status-review' }
}

// "Corporation · Office Supplies, Janitorial Supplies +2 more"
export function supplierSubtitle(row, shown = 2) {
  const categories = row.categories || []
  const list = categories.slice(0, shown).join(', ')
  const more = categories.length > shown ? ` +${categories.length - shown} more` : ''
  return [row.business_type, list && `${list}${more}`].filter(Boolean).join(' · ')
}

// Self-registered is the usual case, so only BAC-added suppliers get a tag.
export const SOURCE_TAGS = { bac_encoded: 'Encoded by BAC', bac_imported: 'Imported' }

// Approve / Reject in the row menu: only while the registration is undecided,
// and only once the documents allow it (the review screen's own rule).
export function rowDecision(row) {
  if (row.is_deleted || row.is_active === false || !DECIDABLE_STATUSES.has(row.status || 'Pending Review')) return null
  const decision = row.decision || {}
  const reasons = decision.reasons || {}
  return {
    approve: decision.can_approve ? '' : (reasons.approve || 'Review the documents before approving.'),
    reject: decision.can_reject ? '' : (reasons.reject || 'Review the documents before rejecting.'),
  }
}
