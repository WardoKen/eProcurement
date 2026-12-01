import React from 'react'
import { Mail } from 'lucide-react'
import { apiFetch } from '../lib/apiClient'
import { FieldError, RequiredLegend, RequiredMark } from './ui/FormParts'

// "My profile" for the Admin (BAC Secretariat) and End User portals: the
// signed-in account's own details and password. Suppliers keep their company
// Profile instead. `onSaved(profile)` lets the portal refresh the name shown
// in its top bar and the stored session.
const EMPTY_PASSWORDS = { current: '', next: '', confirm: '' }
const MIN_PASSWORD_LENGTH = 8

export default function AccountProfile({ apiBaseUrl, onSaved }) {
  const base = apiBaseUrl.replace(/\/$/, '')
  const [profile, setProfile] = React.useState(null)
  const [form, setForm] = React.useState({ full_name: '', email: '', unit_office: '' })
  const [loadError, setLoadError] = React.useState('')
  const [saving, setSaving] = React.useState(false)
  const [fieldErrors, setFieldErrors] = React.useState({})
  const [error, setError] = React.useState('')
  const [message, setMessage] = React.useState('')

  const [passwords, setPasswords] = React.useState(EMPTY_PASSWORDS)
  const [passwordSaving, setPasswordSaving] = React.useState(false)
  const [passwordError, setPasswordError] = React.useState('')
  const [passwordMessage, setPasswordMessage] = React.useState('')

  const applyProfile = (data) => {
    setProfile(data)
    setForm({ full_name: data.full_name || '', email: data.email || '', unit_office: data.unit_office || '' })
  }

  React.useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const res = await apiFetch(`${base}/api/account/profile/`)
        if (!res.ok) throw new Error('Failed to load your profile')
        const data = await res.json()
        if (!cancelled) applyProfile(data)
      } catch (err) {
        if (!cancelled) setLoadError(err?.message || 'Failed to load your profile')
      }
    })()
    return () => { cancelled = true }
  }, [base])

  const handleSave = async (event) => {
    event.preventDefault()
    setSaving(true)
    setError('')
    setMessage('')
    setFieldErrors({})
    try {
      const res = await apiFetch(`${base}/api/account/profile/`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok) {
        setFieldErrors(data?.errors || {})
        throw new Error(data?.message || 'Failed to save your profile')
      }
      applyProfile(data)
      onSaved?.(data)
      setMessage('Profile saved.')
    } catch (err) {
      setError(err?.message || 'Failed to save your profile')
    } finally {
      setSaving(false)
    }
  }

  const handlePasswordChange = async (event) => {
    event.preventDefault()
    setPasswordError('')
    setPasswordMessage('')
    if (passwords.next.length < MIN_PASSWORD_LENGTH) {
      setPasswordError(`The new password must be at least ${MIN_PASSWORD_LENGTH} characters.`)
      return
    }
    if (passwords.next !== passwords.confirm) {
      setPasswordError('The new passwords do not match.')
      return
    }
    setPasswordSaving(true)
    try {
      const res = await apiFetch(`${base}/api/account/password/`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ current_password: passwords.current, new_password: passwords.next }),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok) throw new Error(data?.message || 'Failed to change your password')
      setPasswords(EMPTY_PASSWORDS)
      setPasswordMessage(data?.message || 'Your password has been changed.')
    } catch (err) {
      setPasswordError(err?.message || 'Failed to change your password')
    } finally {
      setPasswordSaving(false)
    }
  }

  const isAdmin = profile?.role === 'admin'
  const field = (name) => ({
    value: form[name],
    onChange: (event) => {
      const { value } = event.target
      setForm((prev) => ({ ...prev, [name]: value }))
    },
    'aria-invalid': fieldErrors[name] ? true : undefined,
    'aria-describedby': fieldErrors[name] ? `profile-${name}-error` : undefined,
  })

  return (
    <div className="supplier-section">
      <div className="supplier-header">
        <h1>My profile</h1>
        <p>Your account details and password.</p>
      </div>
      {!profile ? (
        loadError
          ? <div className="alert alert-error" role="alert">{loadError}</div>
          : <div className="dashboard-empty-state"><span>Loading your profile...</span></div>
      ) : (
        <div className="buyer-account-layout">
          <section className="card buyer-account-panel">
            <div className="panel-header">
              <div>
                <h2>Account Details</h2>
                <p className="supplier-subtext">
                  Signed in as <strong>@{profile.username}</strong> ({isAdmin ? 'BAC Secretariat' : 'End User'}). Your username cannot be changed.
                </p>
              </div>
            </div>
            <form className="buyer-account-form" onSubmit={handleSave} aria-busy={saving || undefined}>
              <RequiredLegend />
              <label className="form-field">
                <span>Full Name<RequiredMark /></span>
                <input required autoComplete="name" {...field('full_name')} />
                <FieldError id="profile-full_name-error">{fieldErrors.full_name}</FieldError>
              </label>
              <label className="form-field">
                <span>Email<RequiredMark /></span>
                <input required type="email" autoComplete="email" {...field('email')} />
                <FieldError id="profile-email-error">{fieldErrors.email}</FieldError>
              </label>
              <label className="form-field">
                <span>Unit / Office</span>
                <input autoComplete="organization" {...field('unit_office')} />
                <FieldError id="profile-unit_office-error">{fieldErrors.unit_office}</FieldError>
              </label>
              <p className="buyer-account-invite-note">
                <Mail size={16} aria-hidden="true" />
                <span>
                  {isAdmin
                    ? 'eProcure sends BAC activity emails (new PRs, supplier registrations, quotations and completed RFQs) and password-reset links to this address.'
                    : 'eProcure sends updates about your Purchase Requests and password-reset links to this address.'}
                </span>
              </p>
              {isAdmin && !profile.receives_bac_emails && (
                <div className="alert alert-warning" role="status">Add an email address to receive BAC activity emails.</div>
              )}
              {error && <div className="alert alert-error" role="alert">{error}</div>}
              {message && <div className="alert alert-success" role="status">{message}</div>}
              <div className="form-actions">
                <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? 'Saving...' : 'Save Profile'}</button>
              </div>
            </form>
          </section>

          <section className="card buyer-account-panel">
            <div className="panel-header">
              <div>
                <h2>Change Password</h2>
                <p className="supplier-subtext">Enter your current password, then choose a new one of at least {MIN_PASSWORD_LENGTH} characters.</p>
              </div>
            </div>
            <form className="buyer-account-form" onSubmit={handlePasswordChange} aria-busy={passwordSaving || undefined}>
              <label className="form-field">
                <span>Current Password<RequiredMark /></span>
                <input required type="password" autoComplete="current-password" value={passwords.current}
                  onChange={(event) => setPasswords((prev) => ({ ...prev, current: event.target.value }))} />
              </label>
              <label className="form-field">
                <span>New Password<RequiredMark /></span>
                <input required type="password" autoComplete="new-password" minLength={MIN_PASSWORD_LENGTH} value={passwords.next}
                  onChange={(event) => setPasswords((prev) => ({ ...prev, next: event.target.value }))} />
              </label>
              <label className="form-field">
                <span>Confirm New Password<RequiredMark /></span>
                <input required type="password" autoComplete="new-password" value={passwords.confirm}
                  onChange={(event) => setPasswords((prev) => ({ ...prev, confirm: event.target.value }))} />
              </label>
              {passwordError && <div className="alert alert-error" role="alert">{passwordError}</div>}
              {passwordMessage && <div className="alert alert-success" role="status">{passwordMessage}</div>}
              <div className="form-actions">
                <button type="submit" className="btn btn-primary" disabled={passwordSaving}>{passwordSaving ? 'Changing...' : 'Change Password'}</button>
              </div>
            </form>
          </section>
        </div>
      )}
    </div>
  )
}
