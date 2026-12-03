import { Fragment, useCallback, useEffect, useId, useRef, useState } from 'react'
import {
  AlertTriangle, ChevronDown, ChevronRight, Download, History, LoaderCircle, RefreshCw, Search, ShieldCheck, ShieldAlert,
} from 'lucide-react'
import Modal from './ui/Modal'
import { FieldError, RequiredMark } from './ui/FormParts'
import { DateRangeFields } from './ui/TableParts'
import { apiFetch } from '../lib/apiClient'
import { exportQuery } from '../lib/dateRange'
import {
  ACTION_TONE, MIN_REASON_LENGTH, changeRows, formatWhen, reasonProblem, roleLabel,
} from '../lib/audit'

// The BAC's audit trail (GET /api/audit/...), the History panel shown on PR,
// supplier and End User account views, and the reason dialog every delete,
// restore, deactivate and reactivate goes through. All read-only: nothing
// here can change or remove an audit entry.

const api = (apiBaseUrl, path) => `${apiBaseUrl.replace(/\/$/, '')}${path}`

// Asks for the reason a delete/deactivation needs (MIN_REASON_LENGTH or more
// characters) and states what will happen. `reasonOptional` is for restores.
export function ReasonDialog({
  title, children, consequence, confirmLabel, tone = 'danger', busy = false, error = '',
  reasonOptional = false, reasonLabel = 'Reason', onConfirm, onCancel,
}) {
  const titleId = useId()
  const bodyId = useId()
  const fieldId = useId()
  const errorId = useId()
  const [reason, setReason] = useState('')
  const [touched, setTouched] = useState(false)
  const textRef = useRef(null)
  const problem = reasonOptional ? '' : reasonProblem(reason)
  const shownProblem = touched ? problem : ''

  const submit = (event) => {
    event.preventDefault()
    setTouched(true)
    if (problem) {
      textRef.current?.focus()
      return
    }
    onConfirm(reason.trim())
  }

  return (
    <Modal
      role="alertdialog"
      labelledBy={titleId}
      describedBy={bodyId}
      onClose={busy ? undefined : onCancel}
      dismissible={!busy}
      className={`modal-content confirm-dialog reason-dialog tone-${tone}`}
      initialFocusRef={textRef}
    >
      <form onSubmit={submit} noValidate>
        <div className="modal-header">
          <h3 id={titleId}>{title}</h3>
        </div>
        <div className="modal-body" id={bodyId}>
          {children}
          {consequence && (
            <p className="confirm-consequence">
              <AlertTriangle size={16} aria-hidden="true" />
              <span>{consequence}</span>
            </p>
          )}
          <label className="form-field reason-field" htmlFor={fieldId}>
            <span>{reasonLabel}{reasonOptional ? ' (optional)' : <RequiredMark />}</span>
            <textarea
              id={fieldId}
              ref={textRef}
              rows={3}
              value={reason}
              maxLength={1000}
              required={!reasonOptional}
              aria-required={!reasonOptional || undefined}
              aria-invalid={shownProblem ? true : undefined}
              aria-describedby={shownProblem ? errorId : undefined}
              onChange={(event) => setReason(event.target.value)}
              // Leaving a half-written reason flags it; an empty box is only
              // flagged once the confirm button is pressed, never on opening.
              onBlur={() => { if (reason.trim()) setTouched(true) }}
              placeholder={reasonOptional ? 'Why it is being restored' : `At least ${MIN_REASON_LENGTH} characters. This is kept in the audit trail.`}
            />
          </label>
          <FieldError id={errorId}>{shownProblem}</FieldError>
          {error && <div className="alert alert-error" role="alert">{error}</div>}
        </div>
        <div className="modal-actions">
          <button type="button" className="btn btn-secondary" onClick={onCancel} disabled={busy}>Cancel</button>
          <button
            type="submit"
            className={`btn ${tone === 'danger' ? 'btn-danger' : 'btn-primary'}`}
            disabled={busy}
            aria-busy={busy || undefined}
          >
            {busy ? `${confirmLabel}…` : confirmLabel}
          </button>
        </div>
      </form>
    </Modal>
  )
}

export function ChangesTable({ changes }) {
  const rows = changeRows(changes)
  if (rows.length === 0) return <p className="audit-no-changes">No field changes recorded for this action.</p>
  return (
    <table className="enterprise-table audit-changes-table">
      <thead>
        <tr><th scope="col">Field</th><th scope="col">Before</th><th scope="col">After</th></tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.field}>
            <th scope="row">{row.label}</th>
            {row.pair ? (
              <>
                <td className="audit-before">{row.before}</td>
                <td className="audit-after">{row.after}</td>
              </>
            ) : (
              <td colSpan={2}>{row.value}</td>
            )}
          </tr>
        ))}
      </tbody>
    </table>
  )
}

const ActionBadge = ({ entry }) => (
  <span className={`audit-action audit-action--${ACTION_TONE[entry.action] || 'neutral'}`}>{entry.action_label}</span>
)

const actorText = (entry) => (entry.actor_username
  ? `${entry.actor_username} (${roleLabel(entry.actor_role)})`
  : roleLabel(entry.actor_role))

// Every audit entry about one record, newest first.
export function RecordHistory({ apiBaseUrl, entityType, entityId }) {
  const [state, setState] = useState({ loading: true, error: '', entries: [] })

  useEffect(() => {
    let cancelled = false
    apiFetch(api(apiBaseUrl, `/api/audit/history/${entityType}/${entityId}/`))
      .then(async (response) => {
        const body = await response.json().catch(() => ({}))
        if (!response.ok) throw new Error(body.message || 'Could not load the history.')
        if (!cancelled) setState({ loading: false, error: '', entries: body.results || [] })
      })
      .catch((error) => {
        if (!cancelled) setState({ loading: false, error: error.message || 'Could not load the history.', entries: [] })
      })
    return () => { cancelled = true }
  }, [apiBaseUrl, entityType, entityId])

  if (state.loading) {
    return <p className="audit-history-status" aria-busy="true"><LoaderCircle size={16} className="spin" aria-hidden="true" /> Loading history…</p>
  }
  if (state.error) return <div className="alert alert-error" role="alert">{state.error}</div>
  if (state.entries.length === 0) {
    return <p className="audit-history-status">No audit entries yet. Actions from now on are recorded here.</p>
  }
  return (
    <ol className="audit-history" aria-label="Audit history">
      {state.entries.map((entry) => (
        <li key={entry.id} className="audit-history-entry">
          <div className="audit-history-head">
            <ActionBadge entry={entry} />
            <span className="audit-history-record">{entry.entity_label}</span>
            <time dateTime={entry.created_at}>{formatWhen(entry.created_at)}</time>
          </div>
          <p className="audit-history-actor">By {actorText(entry)}</p>
          {entry.reason && <p className="audit-reason"><strong>Reason:</strong> {entry.reason}</p>}
          {Object.keys(entry.changes || {}).length > 0 && (
            <details className="audit-history-details">
              <summary>Changes</summary>
              <ChangesTable changes={entry.changes} />
            </details>
          )}
        </li>
      ))}
    </ol>
  )
}

export function RecordHistoryModal({ apiBaseUrl, entityType, entityId, title, onClose }) {
  const titleId = useId()
  return (
    <Modal onClose={onClose} labelledBy={titleId} className="modal-content modal-md audit-history-modal">
      <div className="modal-header">
        <h3 id={titleId}><History size={18} aria-hidden="true" /> {title}</h3>
        <button type="button" className="btn-sm btn-secondary" onClick={onClose}>Close</button>
      </div>
      <div className="modal-body">
        <RecordHistory apiBaseUrl={apiBaseUrl} entityType={entityType} entityId={entityId} />
      </div>
    </Modal>
  )
}

const EMPTY_FILTERS = { search: '', user: '', role: '', action: '', entity_type: '', range: { from: '', to: '' } }

export function AuditTrailPage({ apiBaseUrl, onDownload }) {
  const [filters, setFilters] = useState(EMPTY_FILTERS)
  const [appliedSearch, setAppliedSearch] = useState({ search: '', user: '' })
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(25)
  const [data, setData] = useState({ results: [], count: 0, num_pages: 1, options: null })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [expanded, setExpanded] = useState(() => new Set())
  const [integrity, setIntegrity] = useState(null)
  const [checking, setChecking] = useState(false)
  const [exportError, setExportError] = useState('')
  const ids = { search: useId(), user: useId(), role: useId(), action: useId(), entity: useId(), size: useId() }

  // Typing in the text boxes waits a moment before asking the server.
  useEffect(() => {
    const timer = setTimeout(() => {
      setAppliedSearch({ search: filters.search, user: filters.user })
      setPage(1)
    }, 300)
    return () => clearTimeout(timer)
  }, [filters.search, filters.user])

  const queryParams = useCallback(() => ({
    search: appliedSearch.search,
    user: appliedSearch.user,
    role: filters.role,
    action: filters.action,
    entity_type: filters.entity_type,
    date_from: filters.range.from,
    date_to: filters.range.to,
  }), [appliedSearch, filters.role, filters.action, filters.entity_type, filters.range])

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const query = exportQuery({ ...queryParams(), page: String(page), page_size: String(pageSize) })
      const response = await apiFetch(api(apiBaseUrl, `/api/audit/${query}`))
      const body = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(body.message || 'Could not load the audit trail.')
      setData(body)
    } catch (loadError) {
      setError(loadError.message || 'Could not load the audit trail.')
    } finally {
      setLoading(false)
    }
  }, [apiBaseUrl, page, pageSize, queryParams])

  useEffect(() => {
    // The loader is shared with the Refresh button, so it sets its own loading state.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load()
  }, [load])

  const setFilter = (key, value) => {
    setFilters((previous) => ({ ...previous, [key]: value }))
    if (key !== 'search' && key !== 'user') setPage(1)
  }

  const toggle = (id) => setExpanded((previous) => {
    const next = new Set(previous)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return next
  })

  const runIntegrityCheck = async () => {
    setChecking(true)
    try {
      const response = await apiFetch(api(apiBaseUrl, '/api/audit/verify/'))
      const body = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(body.message || 'The integrity check could not run.')
      setIntegrity(body)
    } catch (checkError) {
      setIntegrity({ failedToRun: true, message: checkError.message })
    } finally {
      setChecking(false)
    }
  }

  const exportCsv = () => {
    setExportError('')
    const stamp = new Date().toISOString().slice(0, 10)
    onDownload(`/api/audit/export/${exportQuery(queryParams())}`, `audit_trail_${stamp}.csv`, setExportError)
  }

  const options = data.options || { actions: [], entity_types: [], roles: [] }
  const filtered = Object.entries(filters).some(([key, value]) => (key === 'range' ? value.from || value.to : value))

  return (
    <div className="supplier-section audit-trail">
      <div className="supplier-header">
        <h1>Audit Trail</h1>
        <p>
          Every important action, who did it and when. Entries can never be edited or removed, and each one is
          chained to the one before it, so any change made outside eProcure is detected by the integrity check.
        </p>
      </div>

      <div className="audit-trail-actions">
        <button type="button" className="btn btn-secondary" onClick={runIntegrityCheck} disabled={checking} aria-busy={checking || undefined}>
          {checking ? <LoaderCircle size={16} className="spin" aria-hidden="true" /> : <ShieldCheck size={16} aria-hidden="true" />}
          {checking ? 'Checking…' : 'Integrity check'}
        </button>
        <button type="button" className="btn btn-secondary" onClick={exportCsv}>
          <Download size={16} aria-hidden="true" /> Export CSV
        </button>
        <button type="button" className="btn-sm btn-secondary" onClick={load} disabled={loading}>
          <RefreshCw size={14} aria-hidden="true" /> Refresh
        </button>
      </div>

      <div aria-live="polite">
        {integrity && !integrity.failedToRun && integrity.ok && (
          <div className="alert alert-success audit-integrity" role="status">
            <ShieldCheck size={18} aria-hidden="true" />
            <span><strong>Verified - {integrity.count} {integrity.count === 1 ? 'entry' : 'entries'}.</strong> No entry has been changed or removed.</span>
          </div>
        )}
        {integrity && !integrity.failedToRun && !integrity.ok && (
          <div className="alert alert-error audit-integrity" role="alert">
            <ShieldAlert size={18} aria-hidden="true" />
            <span>
              <strong>Integrity check failed at entry #{integrity.broken.id}.</strong>{' '}
              {integrity.broken.problem}
              {integrity.broken.entity_label && ` (${integrity.broken.action} - ${integrity.broken.entity_label}, ${formatWhen(integrity.broken.created_at)})`}
            </span>
          </div>
        )}
        {integrity?.failedToRun && <div className="alert alert-error" role="alert">{integrity.message}</div>}
      </div>
      {exportError && <div className="alert alert-error" role="alert">{exportError}</div>}

      <div className="data-toolbar audit-toolbar">
        <div className="data-toolbar-search">
          <label htmlFor={ids.search}>Search records</label>
          <div className="supplier-search-box">
            <Search size={16} aria-hidden="true" />
            <input
              id={ids.search}
              type="search"
              value={filters.search}
              onChange={(event) => setFilter('search', event.target.value)}
              placeholder="PR number, supplier name or reason"
            />
          </div>
        </div>
        <div className="data-toolbar-field">
          <label htmlFor={ids.user}>User</label>
          <input id={ids.user} type="search" value={filters.user} onChange={(event) => setFilter('user', event.target.value)} placeholder="Username" />
        </div>
        <div className="data-toolbar-field">
          <label htmlFor={ids.role}>Role</label>
          <select id={ids.role} value={filters.role} onChange={(event) => setFilter('role', event.target.value)}>
            <option value="">All roles</option>
            {options.roles.map((role) => <option key={role.value} value={role.value}>{role.label}</option>)}
          </select>
        </div>
        <div className="data-toolbar-field">
          <label htmlFor={ids.action}>Action</label>
          <select id={ids.action} value={filters.action} onChange={(event) => setFilter('action', event.target.value)}>
            <option value="">All actions</option>
            {options.actions.map((action) => <option key={action.value} value={action.value}>{action.label}</option>)}
          </select>
        </div>
        <div className="data-toolbar-field">
          <label htmlFor={ids.entity}>Record type</label>
          <select id={ids.entity} value={filters.entity_type} onChange={(event) => setFilter('entity_type', event.target.value)}>
            <option value="">All record types</option>
            {options.entity_types.map((type) => <option key={type.value} value={type.value}>{type.label}</option>)}
          </select>
        </div>
        <DateRangeFields value={filters.range} onChange={(range) => setFilter('range', range)} />
        {filtered && (
          <button type="button" className="btn-sm btn-secondary audit-clear" onClick={() => { setFilters(EMPTY_FILTERS); setPage(1) }}>
            Clear filters
          </button>
        )}
        <p className="data-toolbar-count" aria-live="polite">
          {loading ? 'Loading…' : `${data.count} ${data.count === 1 ? 'entry' : 'entries'}`}
        </p>
      </div>

      {error && <div className="alert alert-error" role="alert">{error}</div>}

      <div className="table-scroll audit-table-wrap" aria-busy={loading || undefined}>
        <table className="data-table audit-table">
          <caption className="sr-only">Audit trail, newest first. Expand a row to see the changes.</caption>
          <thead>
            <tr>
              <th scope="col"><span className="sr-only">Details</span></th>
              <th scope="col">Date and time</th>
              <th scope="col">User</th>
              <th scope="col">Role</th>
              <th scope="col">Action</th>
              <th scope="col">Record</th>
              <th scope="col">Reason</th>
            </tr>
          </thead>
          <tbody>
            {!loading && data.results.length === 0 && (
              <tr><td colSpan={7} className="audit-empty">{filtered ? 'No entries match these filters.' : 'No audit entries yet.'}</td></tr>
            )}
            {data.results.map((entry) => {
              const open = expanded.has(entry.id)
              const detailsId = `audit-entry-${entry.id}`
              return (
                <Fragment key={entry.id}>
                  <tr className={`audit-row${entry.highlight_reason ? ' audit-row--flagged' : ''}`}>
                    <td>
                      <button
                        type="button"
                        className="audit-expand"
                        aria-expanded={open}
                        aria-controls={detailsId}
                        aria-label={`${open ? 'Hide' : 'Show'} details of entry ${entry.id}`}
                        onClick={() => toggle(entry.id)}
                      >
                        {open ? <ChevronDown size={16} aria-hidden="true" /> : <ChevronRight size={16} aria-hidden="true" />}
                      </button>
                    </td>
                    <td><time dateTime={entry.created_at}>{formatWhen(entry.created_at)}</time></td>
                    <td>{entry.actor_username || <span className="audit-muted">Not signed in</span>}</td>
                    <td>{roleLabel(entry.actor_role)}</td>
                    <td><ActionBadge entry={entry} /></td>
                    <td>
                      <span className="audit-record-type">{entry.entity_type_label}</span>
                      <span className="audit-record-label">{entry.entity_label}</span>
                    </td>
                    <td className={entry.highlight_reason ? 'audit-reason-cell audit-reason-cell--flagged' : 'audit-reason-cell'}>
                      {entry.reason || <span className="audit-muted">-</span>}
                    </td>
                  </tr>
                  {open && (
                    <tr className="audit-details-row" id={detailsId}>
                      <td colSpan={7}>
                        <ChangesTable changes={entry.changes} />
                        <p className="audit-meta">
                          Entry #{entry.id}
                          {entry.ip_address && ` · IP ${entry.ip_address}`}
                          {entry.user_agent && ` · ${entry.user_agent}`}
                        </p>
                      </td>
                    </tr>
                  )}
                </Fragment>
              )
            })}
          </tbody>
        </table>
      </div>

      {data.count > 0 && (
        <nav className="ds-pagination" aria-label="Audit trail pages">
          <span>Page {data.page || page} of {data.num_pages || 1}</span>
          <div className="ds-pagination-controls">
            <label htmlFor={ids.size} className="sr-only">Entries per page</label>
            <select id={ids.size} value={pageSize} onChange={(event) => { setPageSize(Number(event.target.value)); setPage(1) }}>
              {[25, 50, 100].map((size) => <option key={size} value={size}>{size} per page</option>)}
            </select>
            <button type="button" className="btn-sm btn-secondary" onClick={() => setPage(page - 1)} disabled={page <= 1 || loading}>
              Previous
            </button>
            <button type="button" className="btn-sm btn-secondary" onClick={() => setPage(page + 1)} disabled={page >= (data.num_pages || 1) || loading}>
              Next
            </button>
          </div>
        </nav>
      )}
    </div>
  )
}
