import React from 'react'
import { apiFetch } from '../lib/apiClient'

// Which activities email the BAC Secretariat. Every active admin account with
// an email address receives them.
const BAC_ALERTS = [
  ['notify_new_pr', 'New Purchase Request submitted', 'An End User submits a PR for review.'],
  ['notify_new_supplier', 'New supplier registration', 'A supplier registers and is waiting for approval.'],
  ['notify_supplier_changes', 'Supplier profile changes', "A supplier's own changes send their account back to review."],
  ['notify_quotation_submitted', 'Quotation submitted', 'A supplier submits a quotation online.'],
  ['notify_completed_rfq', 'Completed RFQ uploaded', 'A supplier uploads or replaces a completed, signed RFQ.'],
]

export default function BacNotificationSettings({ apiBaseUrl }) {
  const endpoint = `${apiBaseUrl.replace(/\/$/, '')}/api/admin/bac-notification-settings/`
  const [draft, setDraft] = React.useState(null)
  const [loading, setLoading] = React.useState(true)
  const [saving, setSaving] = React.useState(false)
  const [error, setError] = React.useState('')
  const [message, setMessage] = React.useState('')

  React.useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const res = await apiFetch(endpoint)
        if (!res.ok) throw new Error('Failed to load BAC notification settings')
        const data = await res.json()
        if (!cancelled) setDraft(data)
      } catch (err) {
        if (!cancelled) setError(err?.message || 'Failed to load BAC notification settings')
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => { cancelled = true }
  }, [endpoint])

  const handleSave = async (event) => {
    event.preventDefault()
    setSaving(true)
    setError('')
    setMessage('')
    try {
      const body = Object.fromEntries(
        ['enabled', ...BAC_ALERTS.map(([field]) => field)].map((field) => [field, draft[field]]),
      )
      const res = await apiFetch(endpoint, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok) throw new Error(data?.message || 'Failed to save BAC notification settings')
      setDraft(data)
      setMessage('BAC notification settings saved.')
    } catch (err) {
      setError(err?.message || 'Failed to save BAC notification settings')
    } finally {
      setSaving(false)
    }
  }

  const toggle = (field) => (event) => {
    const { checked } = event.target
    setDraft((prev) => ({ ...prev, [field]: checked }))
  }

  return (
    <section className="card buyer-account-panel">
      <div className="panel-header">
        <div>
          <h2>BAC Secretariat Emails</h2>
          <p className="supplier-subtext">Email the BAC when there is new activity waiting for it. Sent to every active admin account with an email address.</p>
        </div>
      </div>
      {loading && !draft ? (
        <div className="dashboard-empty-state"><span>Loading BAC notification settings...</span></div>
      ) : !draft ? (
        <div className="alert alert-error" role="alert">{error || 'Unable to load BAC notification settings.'}</div>
      ) : (
        <form className="buyer-account-form" onSubmit={handleSave}>
          {draft.recipient_count === 0 && (
            <div className="alert alert-warning" role="status">
              No active admin account has an email address, so these emails have no one to go to.
            </div>
          )}
          <div className="settings-toggle-list">
            <label className="settings-toggle-row">
              <input type="checkbox" checked={draft.enabled} onChange={toggle('enabled')} />
              <span>
                <span className="settings-toggle-label">Enable BAC activity emails</span>
                <small className="settings-toggle-hint">Master switch. Turn off to stop every email below.</small>
              </span>
            </label>
          </div>

          <hr className="settings-toggle-divider" />

          <div className="settings-toggle-list">
            <span className="form-field-label">Email the BAC when</span>
            {BAC_ALERTS.map(([field, label, hint]) => (
              <label key={field} className={`settings-toggle-row ${!draft.enabled ? 'is-disabled' : ''}`}>
                <input type="checkbox" disabled={!draft.enabled} checked={draft[field]} onChange={toggle(field)} />
                <span>
                  <span className="settings-toggle-label">{label}</span>
                  <small className="settings-toggle-hint">{hint}</small>
                </span>
              </label>
            ))}
          </div>

          {error && <div className="alert alert-error" role="alert">{error}</div>}
          {message && <div className="alert alert-success" role="status">{message}</div>}
          <div className="form-actions">
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? 'Saving...' : 'Save BAC Notification Settings'}
            </button>
          </div>
        </form>
      )}
    </section>
  )
}
