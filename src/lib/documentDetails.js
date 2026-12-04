// Structured eligibility documents: the shared helpers behind
// components/DocumentDetails.jsx (the field config, client-side checks and the
// BAC's field-by-field comparison). The fields per document type come from the
// backend (api/document_fields.py, served by GET /api/document-fields/).
import React from 'react'
import { apiFetch } from './apiClient'
import { isValidTin, parseTin } from './tin'

export const FLAG_META = {
  expired: { label: 'Expired', className: 'doc-flag doc-flag--expired' },
  expiring_soon: { label: 'Expiring soon', className: 'doc-flag doc-flag--expiring' },
  no_validity_date: { label: 'No validity date', className: 'doc-flag doc-flag--missing' },
}

export function useDocumentFieldConfig(apiBase) {
  const [config, setConfig] = React.useState(null)
  const [error, setError] = React.useState('')
  React.useEffect(() => {
    let alive = true
    apiFetch(`${apiBase.replace(/\/$/, '')}/api/document-fields/`)
      .then((response) => {
        if (!response.ok) throw new Error()
        return response.json()
      })
      .then((data) => { if (alive) setConfig(data.documents || {}) })
      .catch(() => { if (alive) setError('The document detail fields could not be loaded. Refresh the page to try again.') })
    return () => { alive = false }
  }, [apiBase])
  return { config, error }
}

const todayIso = () => {
  const now = new Date()
  return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10)
}

// What a detail input keeps of what was typed or pasted: an RDO code is 2-3
// digits and an optional letter ("083A"); any other text field is cut at its
// max_length. The TIN has its own grouped input (components/DocumentDetails.jsx).
export function sanitizeDetailValue(field, raw) {
  const value = String(raw ?? '')
  if (field?.format === 'rdo_code') {
    const cleaned = value.toUpperCase().replace(/[^0-9A-Z]/g, '')
    const digits = cleaned.match(/^\d{0,3}/)[0]
    const letter = digits.length >= 2 ? (cleaned.slice(digits.length).match(/^[A-Z]/)?.[0] || '') : ''
    return digits + letter
  }
  return field?.max_length ? value.slice(0, field.max_length) : value
}

// The same checks the backend makes, so most problems show before submitting.
// The backend stays the authority.
export function detailProblems(spec, values = {}, label = 'Document') {
  if (!spec) return {}
  const problems = {}
  const today = todayIso()
  spec.fields.forEach((field) => {
    const value = String(values[field.key] || '').trim()
    if (!value) {
      if (field.required) problems[field.key] = `${label}: ${field.label} is required.`
      return
    }
    if (field.format === 'tin' || field.key === 'tin') {
      if (/[^\d\s-]/.test(value) || !isValidTin(parseTin(value))) {
        problems[field.key] = `${label}: Enter a 9-digit TIN, with an optional 3- or 5-digit branch code, e.g. 123-456-789-000.`
      }
    } else if (field.format === 'rdo_code' && !/^\d{2,3}[A-Za-z]?$/.test(value)) {
      problems[field.key] = `${label}: Enter the RDO code as on the form, e.g. 081 or 083A.`
    } else if (field.max_length && value.length > field.max_length) {
      problems[field.key] = `${label}: ${field.label} must be ${field.max_length} characters or fewer.`
    }
  })
  const startKey = ['date_issued', 'date_registered'].find((key) => values[key])
  const start = startKey ? values[startKey] : ''
  const startLabel = startKey ? spec.fields.find((field) => field.key === startKey)?.label : ''
  if (start && start > today && !problems[startKey]) problems[startKey] = `${label}: ${startLabel} cannot be in the future.`
  const until = values.valid_until
  if (until && !problems.valid_until) {
    if (start && until <= start) problems.valid_until = `${label}: Valid until must be after the ${startLabel.toLowerCase()}.`
    else if (until < today) problems.valid_until = `${label}: This document expired on ${until}. Upload the renewed document instead.`
  }
  return problems
}

export const formatValue = (field, value) => {
  if (!value) return '(blank)'
  if (field?.type === 'date') {
    const date = new Date(`${value}T00:00:00`)
    return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString('en-PH', { year: 'numeric', month: 'short', day: 'numeric' })
  }
  return value
}

export const LEGACY_DETAILS_NOTE = 'Uploaded before document details were required'

// ─── The BAC's check ────────────────────────────────────────────────────────

// The fields the BAC must compare: those the supplier filled in.
export const checkedFields = (spec, document) => (spec && document.has_details
  ? spec.fields.filter((field) => String(document.details?.[field.key] || '').trim())
  : [])

// Saved checks with this session's unsaved changes on top.
export function effectiveChecks(document, draft) {
  const checks = { ...(document.field_checks || {}) }
  Object.entries(draft?.field_checks || {}).forEach(([key, check]) => { checks[key] = { ...checks[key], ...check } })
  if (draft?.valid_until && draft.valid_until !== document.valid_until) {
    checks.valid_until = { result: 'match', note: `Corrected by the BAC to ${draft.valid_until}.` }
  }
  return checks
}

export function unmatchedFields(spec, document, draft) {
  const checks = effectiveChecks(document, draft)
  return checkedFields(spec, document).filter((field) => checks[field.key]?.result !== 'match')
}

// "Mayor's Permit: Valid until does not match the document (note)." per mismatch.
export function complianceRemarkLines(documents, drafts, config) {
  const lines = []
  documents.forEach((document) => {
    const spec = config?.[document.doc_type]
    if (!spec || document.superseded) return
    const checks = effectiveChecks(document, drafts[document.id])
    checkedFields(spec, document).forEach((field) => {
      const check = checks[field.key]
      if (check?.result === 'mismatch') {
        const note = check.note?.trim() ? ` (${check.note.trim().replace(/\.$/, '')})` : ''
        lines.push(`${spec.label}: ${field.label} does not match the document${note}.`)
      }
    })
  })
  return lines
}
