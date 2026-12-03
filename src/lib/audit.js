// Shared by the Audit Trail page, the History panels and the reason dialogs.
// The backend (api/audit.py) requires the same minimum reason length.

export const MIN_REASON_LENGTH = 10

export const reasonProblem = (text) => {
  const length = String(text || '').trim().length
  if (length === 0) return 'Enter a reason.'
  if (length < MIN_REASON_LENGTH) return `The reason must be at least ${MIN_REASON_LENGTH} characters (${length} so far).`
  return ''
}

export const ROLE_LABELS = {
  admin: 'BAC',
  buyer: 'End User',
  supplier: 'Supplier',
}

export const roleLabel = (role) => ROLE_LABELS[role] || (role ? role : 'Not signed in')

// Tone for the action badge: removals and refusals stand out.
export const ACTION_TONE = {
  deleted: 'danger',
  deactivated: 'danger',
  rejected: 'danger',
  login_failed: 'danger',
  restored: 'success',
  reactivated: 'success',
  approved: 'success',
  created: 'info',
  submitted: 'info',
  sent: 'info',
  posted: 'info',
  unposted: 'warning',
  status_changed: 'warning',
}

export const formatWhen = (iso) => {
  if (!iso) return ''
  const date = new Date(iso)
  return Number.isNaN(date.getTime())
    ? String(iso)
    : date.toLocaleString('en-PH', { dateStyle: 'medium', timeStyle: 'medium' })
}

const FIELD_LABELS = {
  pr_no: 'PR number',
  is_deleted: 'Deleted',
  is_active: 'Active',
  is_posted: 'Posted',
  delete_reason: 'Delete reason',
  deleted_by: 'Deleted by',
  deleted_at: 'Deleted at',
  source_file: 'Document file',
  submitted_pdf: 'Completed RFQ file',
  verification_status: 'Verification status',
  draft_rfqs_hidden: 'Draft RFQs hidden with it',
  draft_rfqs_restored: 'Draft RFQs restored with it',
  items_added: 'Items added',
  items_removed: 'Items removed',
  was_deleted: 'Before the restore',
}

export const fieldLabel = (field) => FIELD_LABELS[field]
  || String(field).replace(/_/g, ' ').replace(/^\w/, (letter) => letter.toUpperCase())

export const displayValue = (value) => {
  if (value === null || value === undefined || value === '') return '(blank)'
  if (value === true) return 'Yes'
  if (value === false) return 'No'
  if (Array.isArray(value)) {
    if (value.length === 0) return '(none)'
    return value.map((entry) => (typeof entry === 'object' && entry !== null ? summarizeObject(entry) : String(entry))).join('; ')
  }
  if (typeof value === 'object') return summarizeObject(value)
  return String(value)
}

const summarizeObject = (value) => Object.entries(value)
  .filter(([, entry]) => entry !== '' && entry !== null && entry !== undefined)
  .map(([key, entry]) => `${fieldLabel(key)}: ${typeof entry === 'object' ? JSON.stringify(entry) : entry}`)
  .join(', ')

// `changes` as rows: a before/after pair for edited fields, a single value
// for plain facts about the action (e.g. which file was uploaded).
export const changeRows = (changes) => Object.entries(changes || {}).map(([field, value]) => {
  const isPair = value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).length === 2 && 'before' in value && 'after' in value
  return isPair
    ? { field, label: fieldLabel(field), before: displayValue(value.before), after: displayValue(value.after), pair: true }
    : { field, label: fieldLabel(field), value: displayValue(value), pair: false }
})
