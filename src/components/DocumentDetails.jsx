// Structured eligibility documents: the details a supplier declares for each
// document, the validity badges, and the BAC's field-by-field check.
//
// The fields per document type come from the backend
// (api/document_fields.py, served by GET /api/document-fields/ and inside the
// supplier profile), so this file never lists them itself. Shared helpers: lib/documentDetails.js.
import { AlertTriangle, Check, ExternalLink, X } from 'lucide-react'
import { FieldError, RequiredMark } from './ui/FormParts'
import GroupedDigitsInput from './ui/GroupedDigitsInput'
import {
  FLAG_META, LEGACY_DETAILS_NOTE, checkedFields, effectiveChecks, formatValue, sanitizeDetailValue,
} from '../lib/documentDetails'
import { TIN_EXAMPLE, formatTin, parseTin } from '../lib/tin'

export function DocumentFlagBadge({ code, title }) {
  const meta = FLAG_META[code]
  if (!meta) return null
  return <span className={meta.className} title={title}>{meta.label}</span>
}

// One badge per distinct flag code.
export function DocumentFlagBadges({ codes = [] }) {
  const unique = [...new Set(codes)].filter((code) => FLAG_META[code])
  if (unique.length === 0) return null
  return (
    <span className="doc-flag-list">
      {unique.map((code) => <DocumentFlagBadge key={code} code={code} />)}
    </span>
  )
}

// The detail inputs for one document. `errors` maps a field key to a message.
export function DocumentDetailFields({ idPrefix, spec, values = {}, errors = {}, onChange, title }) {
  if (!spec) return null
  return (
    <fieldset className="doc-detail-fields">
      <legend>{title || 'Document details'}</legend>
      <div className="doc-detail-grid">
        {spec.fields.map((field) => {
          const id = `${idPrefix}__${field.key}`
          const error = errors[field.key]
          const set = (value) => onChange({ ...values, [field.key]: value })
          const shared = {
            id,
            required: field.required,
            'aria-invalid': error ? true : undefined,
            'aria-describedby': [field.hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(' ') || undefined,
          }
          return (
            <label key={field.key} className="form-field" htmlFor={id}>
              <span>{field.label}{field.required ? <RequiredMark /> : <span className="optional-tag"> (optional)</span>}</span>
              {field.format === 'tin' ? (
                // Digits only, at most 14, grouped as 123-456-789-000 while typing.
                <GroupedDigitsInput
                  {...shared}
                  inputMode="numeric"
                  autoComplete="off"
                  placeholder={`e.g. ${TIN_EXAMPLE}`}
                  digits={parseTin(values[field.key])}
                  format={formatTin}
                  parse={(raw) => ({ digits: parseTin(raw) })}
                  onChange={({ digits }) => set(formatTin(digits))}
                />
              ) : field.type === 'date' ? (
                <input {...shared} type="date" value={values[field.key] || ''} onChange={(event) => set(event.target.value)} />
              ) : (
                <input
                  {...shared}
                  type="text"
                  value={values[field.key] || ''}
                  maxLength={field.max_length || undefined}
                  autoCapitalize={field.format === 'rdo_code' ? 'characters' : undefined}
                  onChange={(event) => set(sanitizeDetailValue(field, event.target.value))}
                />
              )}
              {field.hint && <span className="field-hint" id={`${id}-hint`}>{field.hint}</span>}
              <FieldError id={`${id}-error`}>{error}</FieldError>
            </label>
          )
        })}
      </div>
    </fieldset>
  )
}

// Read-only list of what the supplier declared.
export function DeclaredDetails({ spec, document }) {
  if (!spec) return null
  if (!document.has_details) return <p className="doc-legacy-note">{LEGACY_DETAILS_NOTE}.</p>
  const fields = spec.fields.filter((field) => document.details?.[field.key])
  return (
    <dl className="doc-declared">
      {fields.map((field) => (
        <div key={field.key}>
          <dt>{field.label}</dt>
          <dd>{formatValue(field, document.details[field.key])}</dd>
        </div>
      ))}
      {document.valid_until && document.details?.valid_until !== document.valid_until && (
        <div>
          <dt>Valid until (corrected by the BAC)</dt>
          <dd>{formatValue({ type: 'date' }, document.valid_until)}</dd>
        </div>
      )}
    </dl>
  )
}

// Right-hand side of the side-by-side check: each declared field with a
// Doesn't match toggle and a note, the system flags, and the validity
// correction. Verifying the document marks every unflagged field as matching.
export function DocumentCheckPanel({ spec, document, draft, onDraftChange, onOpenSupplier }) {
  const checks = effectiveChecks(document, draft)
  const fields = checkedFields(spec, document)
  const setCheck = (key, patch) => {
    const current = { result: checks[key]?.result || '', note: checks[key]?.note || '', ...(draft?.field_checks?.[key] || {}) }
    onDraftChange({ ...draft, field_checks: { ...(draft?.field_checks || {}), [key]: { ...current, ...patch } } })
  }
  const warnings = document.warnings || []
  const flag = document.validity_flag

  return (
    <div className="doc-check-panel">
      {(flag || warnings.length > 0) && (
        <ul className="doc-check-flags" aria-label="System flags">
          {flag && (
            <li className={`doc-check-flag doc-check-flag--${flag}`}>
              <AlertTriangle size={14} aria-hidden="true" />
              <span>{FLAG_META[flag].label}{document.valid_until ? ` (valid until ${formatValue({ type: 'date' }, document.valid_until)})` : ''}</span>
            </li>
          )}
          {warnings.map((warning) => (
            <li key={`${warning.code}-${warning.message}`} className="doc-check-flag doc-check-flag--warning">
              <AlertTriangle size={14} aria-hidden="true" />
              <span>
                {warning.message}
                {warning.other_supplier_id && onOpenSupplier && (
                  <>
                    {' '}
                    <button type="button" className="link-like" onClick={() => onOpenSupplier(warning.other_supplier_id)}>
                      Open {warning.other_supplier_name} <ExternalLink size={12} aria-hidden="true" />
                    </button>
                  </>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}

      {fields.length === 0 ? (
        <p className="doc-legacy-note">
          {LEGACY_DETAILS_NOTE}. There are no declared details to compare; check the file itself before verifying.
        </p>
      ) : (
        <ol className="doc-check-list">
          {fields.map((field) => {
            const check = checks[field.key] || {}
            const noteId = `doc-${document.id}-${field.key}-note`
            return (
              <li key={field.key} className={`doc-check-row${check.result ? ` is-${check.result}` : ''}`}>
                <div className="doc-check-field">
                  <span className="doc-check-label">{field.label}</span>
                  <strong>{formatValue(field, document.details[field.key])}</strong>
                </div>
                <div className="doc-check-buttons" role="group" aria-label={`${field.label}: compare with the document`}>
                  {check.result === 'match' && (
                    <span className="doc-check-matched"><Check size={13} aria-hidden="true" /> Matches</span>
                  )}
                  {/* Only a problem is marked; Verify document records the rest as matching. */}
                  <button type="button" className={`btn-sm doc-check-btn mismatch${check.result === 'mismatch' ? ' selected' : ''}`}
                    aria-pressed={check.result === 'mismatch'}
                    onClick={() => setCheck(field.key, { result: check.result === 'mismatch' ? '' : 'mismatch' })}>
                    <X size={13} aria-hidden="true" /> Doesn&apos;t match
                  </button>
                </div>
                <label className="doc-check-note" htmlFor={noteId}>
                  <span className="sr-only">Note on {field.label}</span>
                  <input id={noteId} type="text" value={check.note || ''} maxLength={500}
                    placeholder={check.result === 'mismatch' ? 'What the document says (optional)' : 'Note (optional)'}
                    onChange={(event) => setCheck(field.key, { note: event.target.value })} />
                </label>
              </li>
            )
          })}
        </ol>
      )}

      {spec?.expires && (
        <label className="form-field doc-check-correct" htmlFor={`doc-${document.id}-valid-until`}>
          <span>Correct the validity date</span>
          <span className="field-hint">Only if the vendor typed it wrong. The correction is recorded in the audit trail.</span>
          <input id={`doc-${document.id}-valid-until`} type="date"
            value={draft?.valid_until ?? document.valid_until ?? ''}
            onChange={(event) => onDraftChange({ ...draft, valid_until: event.target.value || undefined })} />
        </label>
      )}
    </div>
  )
}
