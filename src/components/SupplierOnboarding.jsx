// Suppliers the BAC Secretariat adds itself from PhilGEPS: one at a time
// (AddSupplierModal) or by CSV (ImportSuppliersModal), and the public page a
// supplier opens from the invitation email to claim the account
// (SupplierInvitePage). Backend: api/supplier_onboarding.py.
//
// Nothing here verifies documents or approves anyone: an added supplier is
// Pending Review until it uploads its documents and the BAC approves it,
// exactly like a self-registered one.
import React from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { CheckCircle, Download, FileUp, Mail, Search, Upload, X, XCircle } from 'lucide-react'
import Modal from './ui/Modal'
import { FieldError, RequiredLegend, RequiredMark } from './ui/FormParts'
import { apiFetch } from '../lib/apiClient'
import { BUSINESS_TYPES } from '../lib/supplierOnboarding'

const trimBase = (apiBaseUrl) => apiBaseUrl.replace(/\/$/, '')

// ── Add one supplier ───────────────────────────────────────────────────────

const EMPTY_SUPPLIER = {
  company_name: '', email: '', contact_person: '', contact_phone: '', business_type: 'Sole Proprietorship',
  tin: '', philgeps_no: '', business_address: '', goods_services: '',
}

// A searchable checklist: the category list is long (160+ PhilGEPS-style names).
function CategoryChecklist({ categories, selected, onChange, invalid, describedBy }) {
  const [query, setQuery] = React.useState('')
  const term = query.trim().toLowerCase()
  const visible = term ? categories.filter((category) => category.name.toLowerCase().includes(term)) : categories
  const toggle = (name) => onChange(selected.includes(name) ? selected.filter((item) => item !== name) : [...selected, name])

  return (
    <div className={`onboard-categories${invalid ? ' is-invalid' : ''}`}>
      {selected.length > 0 && (
        <ul className="onboard-category-chips" aria-label="Selected categories">
          {selected.map((name) => (
            <li key={name}>
              <span>{name}</span>
              <button type="button" onClick={() => toggle(name)} aria-label={`Remove ${name}`}><X size={12} aria-hidden="true" /></button>
            </li>
          ))}
        </ul>
      )}
      <div className="onboard-category-search">
        <Search size={14} aria-hidden="true" />
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search categories"
          aria-label="Search categories"
          aria-describedby={describedBy}
        />
      </div>
      <div className="onboard-category-list" role="group" aria-label="Categories">
        {visible.length === 0 ? (
          <span className="supplier-subtext">{categories.length ? 'No category matches your search.' : 'Loading categories…'}</span>
        ) : visible.map((category) => (
          <label key={category.id} className="onboard-category-option">
            <input type="checkbox" checked={selected.includes(category.name)} onChange={() => toggle(category.name)} />
            <span>{category.name}</span>
          </label>
        ))}
      </div>
    </div>
  )
}

export function AddSupplierModal({ apiBaseUrl, onClose, onAdded }) {
  const [form, setForm] = React.useState(EMPTY_SUPPLIER)
  const [selectedCategories, setSelectedCategories] = React.useState([])
  const [categories, setCategories] = React.useState([])
  const [fieldErrors, setFieldErrors] = React.useState({})
  const [error, setError] = React.useState('')
  const [saving, setSaving] = React.useState(false)
  const base = trimBase(apiBaseUrl)

  React.useEffect(() => {
    apiFetch(`${base}/api/categories/`)
      .then((response) => (response.ok ? response.json() : []))
      .then((data) => setCategories(Array.isArray(data) ? data : []))
      .catch(() => setCategories([]))
  }, [base])

  const update = (field) => (event) => {
    setForm((current) => ({ ...current, [field]: event.target.value }))
    if (fieldErrors[field]) setFieldErrors((current) => ({ ...current, [field]: '' }))
  }

  const handleSubmit = async (event) => {
    event.preventDefault()
    const nextErrors = {}
    if (!form.company_name.trim()) nextErrors.company_name = 'Company name is required.'
    if (!form.email.trim()) nextErrors.email = 'Email is required.'
    else if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(form.email.trim())) nextErrors.email = 'Enter a valid email address.'
    if (!selectedCategories.length) nextErrors.categories = 'Select at least one category.'
    setFieldErrors(nextErrors)
    setError('')
    if (Object.keys(nextErrors).length) {
      event.currentTarget.querySelector('[aria-invalid="true"]')?.focus()
      return
    }

    setSaving(true)
    try {
      const response = await apiFetch(`${base}/api/admin/suppliers/encode/`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...form, categories: selectedCategories }),
      })
      const result = await response.json().catch(() => ({}))
      if (!response.ok) {
        setFieldErrors(result.field_errors || {})
        setError(result.message || 'The supplier could not be added.')
        return
      }
      onAdded(result)
    } catch {
      setError('Unable to reach the server. Please try again.')
    } finally {
      setSaving(false)
    }
  }

  const field = (name, label, { required = false, type = 'text', placeholder, autoComplete = 'off', full = false } = {}) => (
    <label className={`form-field${full ? ' onboard-full' : ''}`}>
      <span>{label}{required && <RequiredMark />}</span>
      <input
        type={type}
        value={form[name]}
        onChange={update(name)}
        placeholder={placeholder}
        autoComplete={autoComplete}
        required={required}
        aria-invalid={fieldErrors[name] ? true : undefined}
        aria-describedby={fieldErrors[name] ? `onboard-${name}-error` : undefined}
      />
      <FieldError id={`onboard-${name}-error`}>{fieldErrors[name]}</FieldError>
    </label>
  )

  return (
    <Modal labelledBy="add-supplier-title" className="modal-content modal-md onboard-modal" onClose={onClose} dismissible={!saving}>
      <div className="modal-header">
        <h3 id="add-supplier-title">Add supplier</h3>
        <button type="button" className="modal-close" onClick={onClose} aria-label="Close add supplier" disabled={saving}>×</button>
      </div>
      <form onSubmit={handleSubmit} noValidate aria-busy={saving || undefined}>
        <div className="modal-body">
          <p className="supplier-subtext">Encode a supplier the BAC knows from PhilGEPS. They are emailed an invitation to claim the account, then upload their documents for BAC verification.</p>
          <RequiredLegend />
          <div className="onboard-form-grid">
            {field('company_name', 'Company name', { required: true, placeholder: 'e.g. Cebu Office Depot, Inc.', full: true })}
            {field('email', 'Email', { required: true, type: 'email', placeholder: 'sales@company.ph' })}
            <label className="form-field">
              <span>Business type<RequiredMark /></span>
              <select
                value={form.business_type}
                onChange={update('business_type')}
                aria-invalid={fieldErrors.business_type ? true : undefined}
                aria-describedby={fieldErrors.business_type ? 'onboard-business_type-error' : undefined}
              >
                {BUSINESS_TYPES.map((type) => <option key={type}>{type}</option>)}
              </select>
              <FieldError id="onboard-business_type-error">{fieldErrors.business_type}</FieldError>
            </label>
            {field('contact_person', 'Contact person', { placeholder: 'Full name' })}
            {field('contact_phone', 'Contact phone', { type: 'tel', placeholder: '0917 123 4567' })}
            {field('tin', 'TIN', { placeholder: '123-456-789-000' })}
            {field('philgeps_no', 'PhilGEPS registration no.', { placeholder: 'From the PhilGEPS certificate' })}
            {field('business_address', 'Business address', { placeholder: 'Street, City, Province', full: true })}
            <label className="form-field onboard-full">
              <span>Goods / services</span>
              <textarea rows={2} value={form.goods_services} onChange={update('goods_services')} placeholder="What the supplier offers" />
            </label>
            <div className="form-field onboard-full">
              <span id="onboard-categories-label">Categories<RequiredMark /></span>
              <CategoryChecklist
                categories={categories}
                selected={selectedCategories}
                onChange={(next) => { setSelectedCategories(next); if (fieldErrors.categories) setFieldErrors((current) => ({ ...current, categories: '' })) }}
                invalid={Boolean(fieldErrors.categories)}
                describedBy={fieldErrors.categories ? 'onboard-categories-error' : 'onboard-categories-label'}
              />
              <FieldError id="onboard-categories-error">{fieldErrors.categories}</FieldError>
            </div>
          </div>
          <p className="buyer-account-invite-note">
            <Mail size={16} aria-hidden="true" />
            <span>The supplier starts as Pending Review with no documents. They are not matched to PRs or sent RFQs until the BAC verifies their documents and approves the account.</span>
          </p>
          {error && <div className="alert alert-error" role="alert">{error}</div>}
        </div>
        <div className="modal-actions">
          <button type="button" className="btn btn-outline" onClick={onClose} disabled={saving}>Cancel</button>
          <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? 'Adding supplier…' : 'Add supplier and send invitation'}</button>
        </div>
      </form>
    </Modal>
  )
}

// ── CSV import ─────────────────────────────────────────────────────────────

export function ImportSuppliersModal({ apiBaseUrl, onClose, onImported, onDownloadTemplate }) {
  const [file, setFile] = React.useState(null)
  const [preview, setPreview] = React.useState(null)
  const [result, setResult] = React.useState(null)
  const [busy, setBusy] = React.useState('')
  const [error, setError] = React.useState('')
  const [errorsOnly, setErrorsOnly] = React.useState(false)
  const fileInputRef = React.useRef(null)
  const base = trimBase(apiBaseUrl)

  const send = async (dryRun) => {
    const body = new FormData()
    body.append('file', file)
    const response = await apiFetch(`${base}/api/admin/suppliers/import/${dryRun ? '?dry_run=1' : ''}`, { method: 'POST', body })
    const data = await response.json().catch(() => ({}))
    if (!response.ok) throw new Error(data.message || 'The file could not be imported.')
    return data
  }

  const checkFile = async () => {
    if (!file) { setError('Choose a CSV file first.'); return }
    setBusy('check')
    setError('')
    try {
      setPreview(await send(true))
      setErrorsOnly(false)
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy('')
    }
  }

  const confirmImport = async () => {
    setBusy('import')
    setError('')
    try {
      const data = await send(false)
      setResult(data)
      onImported(data)
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy('')
    }
  }

  const chooseAnother = () => {
    setFile(null)
    setPreview(null)
    setError('')
    if (fileInputRef.current) fileInputRef.current.value = ''
  }

  const rows = preview ? (errorsOnly ? preview.rows.filter((row) => row.status === 'error') : preview.rows) : []

  return (
    <Modal labelledBy="import-suppliers-title" className="modal-content modal-lg onboard-modal onboard-import-modal" onClose={onClose} dismissible={!busy}>
      <div className="modal-header">
        <h3 id="import-suppliers-title">Import suppliers</h3>
        <button type="button" className="modal-close" onClick={onClose} aria-label="Close import suppliers" disabled={Boolean(busy)}>×</button>
      </div>

      {result ? (
        <>
          <div className="modal-body" role="status">
            <p className="onboard-result-headline">
              <CheckCircle size={20} aria-hidden="true" />
              {result.created} {result.created === 1 ? 'supplier' : 'suppliers'} imported.
            </p>
            <dl className="onboard-result-facts">
              <div><dt>Invitations sent</dt><dd>{result.invitations_sent}</dd></div>
              <div><dt>Invitations not delivered</dt><dd>{result.invitations_failed}</dd></div>
              <div><dt>Rows skipped</dt><dd>{result.skipped_count}</dd></div>
            </dl>
            {result.invitations_failed > 0 && (
              <p className="supplier-subtext">Use “Resend invitation” on those suppliers once the email problem is fixed.</p>
            )}
            {result.skipped.length > 0 && (
              <ul className="onboard-skipped">
                {result.skipped.map((row) => (
                  <li key={row.row}><strong>Row {row.row}</strong>{row.company_name ? ` (${row.company_name})` : ''}: {row.errors.join(' ')}</li>
                ))}
              </ul>
            )}
          </div>
          <div className="modal-actions">
            <button type="button" className="btn btn-primary" onClick={onClose}>Done</button>
          </div>
        </>
      ) : !preview ? (
        <>
          <div className="modal-body">
            <ol className="onboard-steps">
              <li>
                Download the template and fill in one supplier per row. Separate several categories with a semicolon (;).
                <div>
                  <button type="button" className="btn-sm btn-secondary" onClick={onDownloadTemplate}>
                    <Download size={14} aria-hidden="true" /> Download CSV template
                  </button>
                </div>
              </li>
              <li>In Excel, save it as <strong>CSV UTF-8 (Comma delimited)</strong>. Up to 500 suppliers per file.</li>
              <li>
                Upload it. The file is checked first; nothing is saved until you confirm.
                <label className="form-field onboard-file-field">
                  <span>CSV file</span>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".csv,text/csv"
                    onChange={(event) => { setFile(event.target.files?.[0] || null); setError('') }}
                  />
                </label>
              </li>
            </ol>
            {error && <div className="alert alert-error" role="alert">{error}</div>}
          </div>
          <div className="modal-actions">
            <button type="button" className="btn btn-outline" onClick={onClose} disabled={Boolean(busy)}>Cancel</button>
            <button type="button" className="btn btn-primary" onClick={checkFile} disabled={!file || Boolean(busy)}>
              <FileUp size={16} aria-hidden="true" /> {busy === 'check' ? 'Checking file…' : 'Check file'}
            </button>
          </div>
        </>
      ) : (
        <>
          <div className="modal-body">
            <p className="onboard-preview-summary" role="status">
              <strong>{preview.valid_count}</strong> of {preview.total_rows} {preview.total_rows === 1 ? 'row is' : 'rows are'} ready to import.
              {preview.error_count > 0 && <> <strong className="onboard-error-count">{preview.error_count}</strong> with errors will be skipped.</>}
            </p>
            {preview.error_count > 0 && (
              <label className="onboard-errors-only">
                <input type="checkbox" checked={errorsOnly} onChange={(event) => setErrorsOnly(event.target.checked)} />
                Show only rows with errors
              </label>
            )}
            <div className="table-shell onboard-preview-table" tabIndex={0} role="region" aria-label="Import preview">
              <table className="data-table">
                <thead>
                  <tr>
                    <th scope="col">Row</th>
                    <th scope="col">Company</th>
                    <th scope="col">Email</th>
                    <th scope="col">Business type</th>
                    <th scope="col">Categories</th>
                    <th scope="col">Check</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.row} className={row.status === 'error' ? 'onboard-row-error' : undefined}>
                      <td>{row.row}</td>
                      <td>{row.company_name || '—'}</td>
                      <td>{row.email || '—'}</td>
                      <td>{row.business_type || '—'}</td>
                      <td>{row.categories.join(', ') || '—'}</td>
                      <td>
                        {row.status === 'ok' ? (
                          <span className="onboard-check-ok"><CheckCircle size={14} aria-hidden="true" /> Ready</span>
                        ) : (
                          <ul className="onboard-check-errors">
                            {row.errors.map((message) => (
                              <li key={message}><XCircle size={14} aria-hidden="true" /> {message}</li>
                            ))}
                          </ul>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="supplier-subtext">Each imported supplier is emailed an invitation and starts as Pending Review. No documents are marked verified.</p>
            {error && <div className="alert alert-error" role="alert">{error}</div>}
          </div>
          <div className="modal-actions">
            <button type="button" className="btn btn-outline" onClick={chooseAnother} disabled={Boolean(busy)}>Choose another file</button>
            <button type="button" className="btn btn-primary" onClick={confirmImport} disabled={preview.valid_count === 0 || Boolean(busy)}>
              <Upload size={16} aria-hidden="true" />
              {busy === 'import'
                ? 'Importing…'
                : `Import ${preview.valid_count} ${preview.valid_count === 1 ? 'supplier' : 'suppliers'}`}
            </button>
          </div>
        </>
      )}
    </Modal>
  )
}

// ── Claim the account (public, from the invitation email) ──────────────────

export function SupplierInvitePage() {
  const { token = '' } = useParams()
  const navigate = useNavigate()
  const apiBaseUrl = trimBase(import.meta.env.VITE_API_BASE_URL || 'http://127.0.0.1:8000')
  const [invitation, setInvitation] = React.useState(null)
  const [loadError, setLoadError] = React.useState('')
  const [form, setForm] = React.useState({ username: '', password: '', confirm_password: '' })
  const [fieldErrors, setFieldErrors] = React.useState({})
  const [error, setError] = React.useState('')
  const [submitting, setSubmitting] = React.useState(false)

  React.useEffect(() => {
    let cancelled = false
    apiFetch(`${apiBaseUrl}/api/supplier-invitations/${encodeURIComponent(token)}/`)
      .then(async (response) => {
        const data = await response.json().catch(() => ({}))
        if (cancelled) return
        if (response.ok) setInvitation(data)
        else setLoadError(data.message || 'This invitation link is not valid.')
      })
      .catch(() => { if (!cancelled) setLoadError('Unable to reach the server. Please try again.') })
    return () => { cancelled = true }
  }, [apiBaseUrl, token])

  const update = (name) => (event) => {
    setForm((current) => ({ ...current, [name]: event.target.value }))
    if (fieldErrors[name]) setFieldErrors((current) => ({ ...current, [name]: '' }))
  }

  const handleSubmit = async (event) => {
    event.preventDefault()
    const nextErrors = {}
    if (!form.username.trim()) nextErrors.username = 'Choose a username.'
    if (form.password.length < 8) nextErrors.password = 'Password must be at least 8 characters long.'
    else if (form.password !== form.confirm_password) nextErrors.confirm_password = 'Passwords do not match.'
    setFieldErrors(nextErrors)
    setError('')
    if (Object.keys(nextErrors).length) {
      document.getElementById(`invite-${Object.keys(nextErrors)[0]}`)?.focus()
      return
    }
    setSubmitting(true)
    try {
      const response = await apiFetch(`${apiBaseUrl}/api/supplier-invitations/${encodeURIComponent(token)}/accept/`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...form, username: form.username.trim() }),
      })
      const result = await response.json().catch(() => ({}))
      if (response.ok) {
        navigate('/login?role=supplier&invite=accepted')
        return
      }
      if (result.reason) {
        // Expired, used or replaced while the page was open.
        setInvitation(null)
        setLoadError(result.message)
        return
      }
      setFieldErrors(result.field_errors || {})
      setError(result.field_errors ? '' : (result.message || 'Your account could not be created.'))
    } catch {
      setError('Unable to reach the server. Please try again.')
    } finally {
      setSubmitting(false)
    }
  }

  const passwordField = (name, label, hint) => (
    <div className="form-field">
      <label htmlFor={`invite-${name}`}>{label}<RequiredMark /></label>
      <input
        id={`invite-${name}`}
        type="password"
        autoComplete="new-password"
        value={form[name]}
        onChange={update(name)}
        required
        aria-invalid={fieldErrors[name] ? true : undefined}
        aria-describedby={fieldErrors[name] ? `invite-${name}-error` : hint ? `invite-${name}-hint` : undefined}
      />
      {hint && <p className="field-hint" id={`invite-${name}-hint`}>{hint}</p>}
      <FieldError id={`invite-${name}-error`}>{fieldErrors[name]}</FieldError>
    </div>
  )

  return (
    <div className="login-page">
      <div className="login-container">
        <div className="login-form-container">
          <h2>Claim your supplier account</h2>
          {loadError ? (
            <>
              <div className="alert alert-error" role="alert">{loadError}</div>
              <div className="form-actions login-actions">
                <button type="button" className="btn-login" onClick={() => navigate('/login?role=supplier')}>Go to sign in</button>
              </div>
            </>
          ) : !invitation ? (
            <p className="login-form-intro" role="status">Checking your invitation…</p>
          ) : (
            <>
              <p className="login-form-intro">
                The BAC Secretariat added <strong>{invitation.company_name}</strong> to eProcure. Choose a username and
                password for the account. After you sign in, complete your Company Profile and upload your documents,
                including your PhilGEPS Registration certificate, for BAC verification.
              </p>
              <p className="supplier-subtext">Invitation for {invitation.email}</p>
              <form className="login-form" onSubmit={handleSubmit} noValidate aria-busy={submitting || undefined}>
                <div className="form-field">
                  <label htmlFor="invite-username">Username<RequiredMark /></label>
                  <input
                    id="invite-username"
                    autoComplete="username"
                    value={form.username}
                    onChange={update('username')}
                    required
                    aria-invalid={fieldErrors.username ? true : undefined}
                    aria-describedby={fieldErrors.username ? 'invite-username-error' : undefined}
                  />
                  <FieldError id="invite-username-error">{fieldErrors.username}</FieldError>
                </div>
                {passwordField('password', 'Password', 'At least 8 characters.')}
                {passwordField('confirm_password', 'Confirm password')}
                {error && <div className="alert alert-error" role="alert">{error}</div>}
                <div className="form-actions login-actions">
                  <button type="submit" className="btn-login" disabled={submitting}>{submitting ? 'Creating account…' : 'Create account'}</button>
                </div>
              </form>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
