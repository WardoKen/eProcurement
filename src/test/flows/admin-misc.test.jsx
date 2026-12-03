// Process 11 (reporting dashboard), plus the remaining Admin forms: End User
// accounts, PR numbering and PR notification settings. Also the End User
// Live Status load.
import { describe, expect, it } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import { installApi, renderAt, signIn } from '../harness'
import { adminUser, buyerUser, dashboardSummary, numberedPr, supplierRow } from '../fixtures'

const baseRoutes = {
  'GET /api/admin/dashboard-summary/': { json: dashboardSummary },
  'GET /api/pr/list/': { json: [numberedPr] },
  'GET /api/suppliers/': { json: [supplierRow] },
}

const bacSettings = {
  enabled: true, notify_new_pr: true, notify_new_supplier: true, notify_supplier_changes: true,
  notify_quotation_submitted: true, notify_completed_rfq: true, recipient_count: 1,
}

describe('admin dashboard', () => {
  it('loads the summary, recent PRs and registrations without writing anything', async () => {
    signIn(adminUser)
    const api = installApi(baseRoutes)
    renderAt('/admin')

    // RFQ response rate 2 of 5 = 40%.
    const kpis = await screen.findByRole('list', { name: 'Key figures' })
    expect(within(kpis).getByText('RFQ response rate').closest('li')).toHaveTextContent('40%')
    expect((await screen.findAllByText('Acme Supplies, Inc.')).length).toBeGreaterThan(0)
    const gets = new Set(api.calls.map((call) => `${call.method} ${call.path}`))
    expect(gets).toEqual(new Set([
      'GET /api/admin/dashboard-summary/',
      'GET /api/pr/list/',
      'GET /api/suppliers/',
    ]))
  })

  it('shows zero/empty states when there is no data', async () => {
    signIn(adminUser)
    installApi({
      'GET /api/admin/dashboard-summary/': { json: {} },
      'GET /api/pr/list/': { json: [] },
      'GET /api/suppliers/': { json: [] },
    })
    renderAt('/admin')

    expect(await screen.findByText(/no suppliers registered yet/i)).toBeInTheDocument()
    expect(screen.getByText(/no purchase requests found/i)).toBeInTheDocument()
  })
})

describe('end user accounts', () => {
  it('creates an End User account', async () => {
    signIn(adminUser)
    const api = installApi({
      ...baseRoutes,
      'GET /api/buyer-accounts/': { json: [] },
      'POST /api/register/': { json: { success: true, welcome_email_sent: true, email: 'ana@ctu.edu.ph' } },
    })
    const { user } = renderAt('/admin')
    await user.click(screen.getAllByRole('button', { name: /end user accounts/i })[0])

    // No password fields: the End User sets their own from the setup email.
    expect(await screen.findByText(/one-time link to set their own password/i)).toBeInTheDocument()
    expect(screen.queryByLabelText(/password/i)).not.toBeInTheDocument()

    await user.type(screen.getByPlaceholderText('End User name'), ' Ana Cruz ')
    await user.type(screen.getByPlaceholderText('enduser.username'), 'ana.cruz')
    await user.type(screen.getByPlaceholderText('enduser@office.edu'), 'ana@ctu.edu.ph')
    await user.type(screen.getByPlaceholderText('Procurement Office'), 'ICT Office')
    await user.click(screen.getByRole('button', { name: /create end user account/i }))

    await waitFor(() => expect(api.find('POST', '/api/register/')).toHaveLength(1))
    expect(api.find('POST', '/api/register/')[0].body).toEqual({
      username: 'ana.cruz',
      fullName: 'Ana Cruz',
      email: 'ana@ctu.edu.ph',
      unitOffice: 'ICT Office',
      role: 'buyer',
    })
    expect(await screen.findByText('End User account created. A setup email was sent to ana@ctu.edu.ph.')).toBeInTheDocument()
  })

  it('tells the admin when the setup email could not be sent', async () => {
    signIn(adminUser)
    installApi({
      ...baseRoutes,
      'GET /api/buyer-accounts/': { json: [] },
      'POST /api/register/': { status: 201, json: { success: true, welcome_email_sent: false, email: 'ana@ctu.edu.ph' } },
    })
    const { user } = renderAt('/admin')
    await user.click(screen.getAllByRole('button', { name: /end user accounts/i })[0])

    await user.type(await screen.findByPlaceholderText('End User name'), 'Ana Cruz')
    await user.type(screen.getByPlaceholderText('enduser.username'), 'ana.cruz')
    await user.type(screen.getByPlaceholderText('enduser@office.edu'), 'ana@ctu.edu.ph')
    await user.type(screen.getByPlaceholderText('Procurement Office'), 'ICT Office')
    await user.click(screen.getByRole('button', { name: /create end user account/i }))

    expect(await screen.findByText(/the setup email to ana@ctu\.edu\.ph could not be sent/i)).toBeInTheDocument()
  })

  it('deactivates an account with a reason instead of deleting it', async () => {
    signIn(adminUser)
    const account = { id: 5, full_name: 'Ana Cruz', username: 'ana.cruz', email: 'ana@ctu.edu.ph', unit_office: 'ICT Office', is_active: true }
    const api = installApi({
      ...baseRoutes,
      'GET /api/buyer-accounts/': { json: [account] },
      'POST /api/users/5/deactivate/': { json: { ...account, is_active: false, deactivation_reason: 'Transferred to another campus' } },
    })
    const { user } = renderAt('/admin')
    await user.click(screen.getAllByRole('button', { name: /end user accounts/i })[0])

    await user.click(await screen.findByRole('button', { name: /deactivate account ana\.cruz/i }))
    expect(screen.queryByRole('button', { name: /^delete/i })).not.toBeInTheDocument()
    const dialog = await screen.findByRole('alertdialog', { name: /deactivate end user account/i })

    // A reason is required: too short is refused without calling the server.
    await user.type(within(dialog).getByRole('textbox'), 'moved')
    await user.click(within(dialog).getByRole('button', { name: /deactivate account/i }))
    expect(await within(dialog).findByText(/at least 10 characters/i)).toBeInTheDocument()
    expect(api.find('POST', '/api/users/5/deactivate/')).toHaveLength(0)

    await user.clear(within(dialog).getByRole('textbox'))
    await user.type(within(dialog).getByRole('textbox'), 'Transferred to another campus')
    await user.click(within(dialog).getByRole('button', { name: /deactivate account/i }))

    await waitFor(() => expect(api.find('POST', '/api/users/5/deactivate/')).toHaveLength(1))
    expect(api.find('POST', '/api/users/5/deactivate/')[0].body).toEqual({ reason: 'Transferred to another campus' })
    expect(api.find('DELETE', '/api/buyer-accounts/5/')).toHaveLength(0)
  })
})

describe('PR settings', () => {
  it('saves the PR numbering format', async () => {
    signIn(adminUser)
    const format = { prefix: '', date_granularity: 'year_month', separator: '-', sequence_digits: 3, reset_period: 'monthly', next_sequence: 4 }
    const api = installApi({
      ...baseRoutes,
      'GET /api/admin/pr-number-format/': { json: format },
      'PATCH /api/admin/pr-number-format/': ({ body }) => ({ json: { ...format, ...body } }),
    })
    const { user } = renderAt('/admin')
    await user.click(screen.getAllByRole('button', { name: /pr numbering/i })[0])

    await user.type(await screen.findByPlaceholderText('e.g. CTU'), 'CTU')
    await user.click(screen.getByRole('button', { name: /save pr numbering settings/i }))

    await waitFor(() => expect(api.find('PATCH', '/api/admin/pr-number-format/')).toHaveLength(1))
    expect(api.find('PATCH', '/api/admin/pr-number-format/')[0].body).toEqual({
      prefix: 'CTU', date_granularity: 'year_month', separator: '-', sequence_digits: 3, reset_period: 'monthly',
    })
  })

  it('saves the PR notification settings', async () => {
    signIn(adminUser)
    const settings = { enabled: true, notify_submitted: true, notify_in_review: true, notify_matched: true, notify_approved: true, notify_rejected: true, mute_automatic_transitions: false }
    const api = installApi({
      ...baseRoutes,
      'GET /api/admin/pr-notification-settings/': { json: settings },
      'PATCH /api/admin/pr-notification-settings/': ({ body }) => ({ json: body }),
      'GET /api/admin/bac-notification-settings/': { json: bacSettings },
    })
    const { user } = renderAt('/admin')
    await user.click(screen.getAllByRole('button', { name: /email notifications/i })[0])

    await user.click(await screen.findByRole('checkbox', { name: /^matched$/i }))
    await user.click(screen.getByRole('button', { name: /save pr notification settings/i }))

    await waitFor(() => expect(api.find('PATCH', '/api/admin/pr-notification-settings/')).toHaveLength(1))
    expect(api.find('PATCH', '/api/admin/pr-notification-settings/')[0].body).toEqual({ ...settings, notify_matched: false })
  })

  it('saves the BAC Secretariat email settings', async () => {
    signIn(adminUser)
    const api = installApi({
      ...baseRoutes,
      'GET /api/admin/pr-notification-settings/': { json: { enabled: true, notify_submitted: true, notify_in_review: true, notify_matched: true, notify_approved: true, notify_rejected: true, mute_automatic_transitions: false } },
      'GET /api/admin/bac-notification-settings/': { json: bacSettings },
      'PATCH /api/admin/bac-notification-settings/': ({ body }) => ({ json: { ...body, recipient_count: 1 } }),
    })
    const { user } = renderAt('/admin')
    await user.click(screen.getAllByRole('button', { name: /email notifications/i })[0])

    await user.click(await screen.findByRole('checkbox', { name: /quotation submitted/i }))
    await user.click(screen.getByRole('button', { name: /save bac notification settings/i }))

    await waitFor(() => expect(api.find('PATCH', '/api/admin/bac-notification-settings/')).toHaveLength(1))
    const editable = Object.fromEntries(Object.entries(bacSettings).filter(([key]) => key !== 'recipient_count'))
    expect(api.find('PATCH', '/api/admin/bac-notification-settings/')[0].body).toEqual({ ...editable, notify_quotation_submitted: false })
    expect(await screen.findByText('BAC notification settings saved.')).toBeInTheDocument()
  })

  it('warns when no admin account has an email address for BAC emails', async () => {
    signIn(adminUser)
    installApi({
      ...baseRoutes,
      'GET /api/admin/pr-notification-settings/': { json: { enabled: true, notify_submitted: true, notify_in_review: true, notify_matched: true, notify_approved: true, notify_rejected: true, mute_automatic_transitions: false } },
      'GET /api/admin/bac-notification-settings/': { json: { ...bacSettings, recipient_count: 0 } },
    })
    const { user } = renderAt('/admin')
    await user.click(screen.getAllByRole('button', { name: /email notifications/i })[0])

    expect(await screen.findByText(/no active admin account has an email address/i)).toBeInTheDocument()
  })
})

describe('my profile', () => {
  const adminProfile = { id: 1, username: 'bac', role: 'admin', full_name: '', email: '', unit_office: '', receives_bac_emails: false }
  const buyerProfile = { id: 2, username: 'enduser1', role: 'buyer', full_name: 'Ana Cruz', email: 'ana@ctu.edu.ph', unit_office: 'ICT Office' }

  it('lets the BAC Secretariat add the email that BAC activity emails go to', async () => {
    signIn(adminUser)
    const api = installApi({
      ...baseRoutes,
      'GET /api/account/profile/': { json: adminProfile },
      'PATCH /api/account/profile/': ({ body }) => ({ json: { ...adminProfile, ...body, receives_bac_emails: Boolean(body.email) } }),
    })
    const { user } = renderAt('/admin')
    await user.click(screen.getAllByRole('button', { name: /my profile/i })[0])

    expect(await screen.findByText(/add an email address to receive bac activity emails/i)).toBeInTheDocument()
    await user.type(screen.getByRole('textbox', { name: /full name/i }), 'Maria Santos')
    await user.type(screen.getByRole('textbox', { name: /email/i }), 'bac@ctu.edu.ph')
    await user.click(screen.getByRole('button', { name: /save profile/i }))

    await waitFor(() => expect(api.find('PATCH', '/api/account/profile/')).toHaveLength(1))
    expect(api.find('PATCH', '/api/account/profile/')[0].body).toEqual({ full_name: 'Maria Santos', email: 'bac@ctu.edu.ph', unit_office: '' })
    expect(await screen.findByText('Profile saved.')).toBeInTheDocument()
    expect(screen.queryByText(/add an email address to receive bac activity emails/i)).not.toBeInTheDocument()
    // The top bar and the stored session show the new name.
    expect(screen.getAllByText('Maria Santos').length).toBeGreaterThan(0)
    expect(JSON.parse(window.sessionStorage.getItem('eProcureUser')).full_name).toBe('Maria Santos')
  })

  it('shows field errors from the server', async () => {
    signIn(buyerUser)
    installApi({
      'GET /api/pr/list/': { json: [] },
      'GET /api/account/profile/': { json: buyerProfile },
      'PATCH /api/account/profile/': { status: 400, json: { message: 'Please correct the highlighted fields.', errors: { email: 'Another account already uses this email address.' } } },
    })
    const { user } = renderAt('/enduser')
    await user.click(screen.getAllByRole('button', { name: /my profile/i })[0])

    await user.click(await screen.findByRole('button', { name: /save profile/i }))

    expect(await screen.findByText('Another account already uses this email address.')).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: /email/i })).toHaveAttribute('aria-invalid', 'true')
  })

  it('lets an End User change their password', async () => {
    signIn(buyerUser)
    const api = installApi({
      'GET /api/pr/list/': { json: [] },
      'GET /api/account/profile/': { json: buyerProfile },
      'POST /api/account/password/': { json: { success: true, message: 'Your password has been changed.' } },
    })
    const { user } = renderAt('/enduser')
    await user.click(screen.getAllByRole('button', { name: /my profile/i })[0])

    await user.type(await screen.findByLabelText(/current password/i), 'old-password')
    await user.type(screen.getByLabelText(/^new password/i), 'new-password-123')
    await user.type(screen.getByLabelText(/confirm new password/i), 'different-123')
    await user.click(screen.getByRole('button', { name: /change password/i }))
    expect(await screen.findByText('The new passwords do not match.')).toBeInTheDocument()
    expect(api.find('POST', '/api/account/password/')).toHaveLength(0)

    await user.clear(screen.getByLabelText(/confirm new password/i))
    await user.type(screen.getByLabelText(/confirm new password/i), 'new-password-123')
    await user.click(screen.getByRole('button', { name: /change password/i }))

    await waitFor(() => expect(api.find('POST', '/api/account/password/')).toHaveLength(1))
    expect(api.find('POST', '/api/account/password/')[0].body).toEqual({ current_password: 'old-password', new_password: 'new-password-123' })
    expect(await screen.findByText('Your password has been changed.')).toBeInTheDocument()
    expect(screen.getByLabelText(/current password/i)).toHaveValue('')
  })
})

describe('end user live status', () => {
  it('loads only the signed-in End User\'s Purchase Requests', async () => {
    signIn(buyerUser)
    const api = installApi({
      'GET /api/pr/next-number/': { json: { pr_no: '2026-11-001' } },
      'GET /api/pr/list/': { json: [{ ...numberedPr, display_stage: 'supplier_matching', display_status: 'Supplier Matching' }] },
    })
    const { user } = renderAt('/enduser')

    await user.click(screen.getAllByRole('button', { name: /live status/i })[0])

    expect((await screen.findAllByText('2026-11-001')).length).toBeGreaterThan(0)
    expect(api.find('GET', '/api/pr/list/?submitted_by=enduser1')).toHaveLength(1)
  })
})

describe('end user dashboard', () => {
  const myPrs = [
    { ...numberedPr, display_stage: 'under_review', display_status: 'Under BAC Review' },
    { ...numberedPr, id: 50, pr_no: '2026-10-007', display_stage: 'rfq_sent', display_status: 'RFQ Sent' },
    { ...numberedPr, id: 51, pr_no: '2026-09-003', display_stage: 'completed', display_status: 'Completed' },
  ]

  it('greets the End User by name and sums their PRs by who has them', async () => {
    signIn(buyerUser)
    installApi({ 'GET /api/pr/list/': { json: myPrs } })
    renderAt('/enduser')

    expect(await screen.findByRole('heading', { level: 1, name: '1 of your requests is out for quotation.' })).toBeInTheDocument()
    expect(screen.getByText('Ana Cruz', { selector: '.portal-head-name' })).toBeInTheDocument()
    const kpis = await screen.findByRole('list', { name: 'Key figures' })
    const tile = (label) => within(kpis).getByText(label).closest('li')
    expect(tile('Submitted')).toHaveTextContent('3PRs')
    expect(tile('With the BAC')).toHaveTextContent('1PR')
    expect(tile('Out for quotation')).toHaveTextContent('1PR')
    expect(tile('Completed')).toHaveTextContent('1PR')
    expect(screen.getByRole('table')).toHaveTextContent('2026-10-007')
  })

  it('offers a way to submit when nothing has been submitted yet', async () => {
    signIn(buyerUser)
    installApi({ 'GET /api/pr/list/': { json: [] }, 'GET /api/pr/next-number/': { json: { pr_no: '2026-11-001' } } })
    const { user } = renderAt('/enduser')

    await user.click(await screen.findByRole('button', { name: /submit your first pr/i }))
    expect(screen.getByRole('heading', { level: 1, name: 'Submit a Purchase Request' })).toBeInTheDocument()
  })

  it('the old /buyer address opens the End User portal', async () => {
    signIn(buyerUser)
    installApi({ 'GET /api/pr/list/': { json: [] } })
    renderAt('/buyer')

    await waitFor(() => expect(window.location.pathname).toBe('/enduser'))
    expect(await screen.findByRole('heading', { level: 1, name: /no purchase requests yet/i })).toBeInTheDocument()
  })

  it('groups navigation into Overview, Purchase Requests and Account', async () => {
    signIn(buyerUser)
    installApi({ 'GET /api/pr/list/': { json: [] } })
    renderAt('/enduser')

    const nav = screen.getByRole('navigation', { name: 'End user portal navigation' })
    expect(within(nav).getAllByRole('group').map((group) => group.getAttribute('aria-labelledby') && within(group).getAllByRole('button').map((b) => b.textContent.trim()))).toEqual([
      ['Dashboard'],
      ['Submit a PR', 'Live Status', 'Completed PRs'],
      ['My profile'],
    ])
    expect(within(nav).queryByRole('button', { name: 'Help & FAQ' })).not.toBeInTheDocument()
  })
})

describe('end user live status records', () => {
  it('shows each Purchase Request as a collapsible record, newest open', async () => {
    signIn(buyerUser)
    installApi({
      'GET /api/pr/next-number/': { json: { pr_no: '2026-11-001' } },
      'GET /api/pr/list/': { json: [
        { ...numberedPr, display_stage: 'supplier_matching', display_status: 'Supplier Matching' },
        { ...numberedPr, id: 50, pr_no: '2026-10-007', display_stage: 'under_review', display_status: 'Under BAC Review' },
      ] },
    })
    const { user } = renderAt('/enduser')
    await user.click(screen.getAllByRole('button', { name: /live status/i })[0])

    const newest = await screen.findByRole('button', { name: /2026-11-001/ })
    const older = screen.getByRole('button', { name: /2026-10-007/ })
    expect(newest).toHaveAttribute('aria-expanded', 'true')
    expect(older).toHaveAttribute('aria-expanded', 'false')
    expect(document.getElementById(older.getAttribute('aria-controls'))).not.toBeVisible()

    await user.click(older)
    expect(older).toHaveAttribute('aria-expanded', 'true')
    expect(document.getElementById(older.getAttribute('aria-controls'))).toBeVisible()

    await user.click(newest)
    expect(newest).toHaveAttribute('aria-expanded', 'false')
    expect(document.getElementById(newest.getAttribute('aria-controls'))).not.toBeVisible()
  })

  it('moves completed Purchase Requests out of Live Status into their own tab', async () => {
    signIn(buyerUser)
    installApi({
      'GET /api/pr/next-number/': { json: { pr_no: '2026-11-001' } },
      'GET /api/pr/list/': { json: [
        { ...numberedPr, display_stage: 'rfq_sent', display_status: 'RFQ Sent' },
        { ...numberedPr, id: 51, pr_no: '2026-09-003', display_stage: 'completed', display_status: 'Completed' },
      ] },
    })
    const { user } = renderAt('/enduser')

    await user.click(screen.getAllByRole('button', { name: /live status/i })[0])
    expect(await screen.findByRole('button', { name: /2026-11-001/ })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /2026-09-003/ })).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Completed PRs' }))
    expect(screen.getByRole('heading', { level: 1, name: 'Completed PRs' })).toBeInTheDocument()
    const done = screen.getByRole('button', { name: /2026-09-003/ })
    expect(done).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('button', { name: /2026-11-001/ })).not.toBeInTheDocument()
  })
})

describe('dashboard KPI tiles', () => {
  it('labels each figure with its unit', async () => {
    signIn(adminUser)
    installApi({ ...baseRoutes, 'GET /api/pr/list/': { json: [numberedPr, { ...numberedPr, id: 50, pr_no: '' }] } })
    renderAt('/admin')

    const kpis = await screen.findByRole('list', { name: 'Key figures' })
    const tile = (label) => within(kpis).getByText(label).closest('li')
    expect(tile('Purchase Requests')).toHaveTextContent('4PRs')
    expect(tile('Purchase Requests')).toHaveTextContent('1 awaiting a PR number')
    expect(tile('Registered suppliers')).toHaveTextContent('2 approved')
    expect(tile('RFQs sent')).toHaveTextContent('5RFQs')
    expect(tile('RFQ response rate')).toHaveTextContent('40%')
  })

  it('lists the work waiting on the BAC with a way to act on each item', async () => {
    signIn(adminUser)
    installApi({ ...baseRoutes, 'GET /api/pr/list/': { json: [numberedPr, { ...numberedPr, id: 50, pr_no: '' }] } })
    const { user } = renderAt('/admin')

    const queue = await screen.findByRole('region', { name: 'Waiting on the BAC' })
    expect(within(queue).getByText('1 Purchase Request needs a PR number')).toBeInTheDocument()
    expect(within(queue).getByText('1 supplier is waiting for evaluation')).toBeInTheDocument()
    // 5 RFQs sent, 2 with a quotation.
    expect(within(queue).getByText('3 RFQs are still awaiting a quotation')).toBeInTheDocument()

    await user.click(within(queue).getByRole('button', { name: 'Review PRs' }))
    expect(screen.getByRole('heading', { level: 1, name: 'Purchase Requests' })).toBeInTheDocument()
  })

  it('reads as "nothing yet" on an empty system', async () => {
    signIn(adminUser)
    installApi({
      'GET /api/admin/dashboard-summary/': { json: {} },
      'GET /api/pr/list/': { json: [] },
      'GET /api/suppliers/': { json: [] },
    })
    renderAt('/admin')

    const kpis = await screen.findByRole('list', { name: 'Key figures' })
    expect(within(kpis).getByText('No Purchase Requests submitted yet.')).toBeInTheDocument()
    expect(within(kpis).getByText('Available once RFQs are sent.')).toBeInTheDocument()
  })

  it('supplier dashboard shows a retryable error instead of silent zeros', async () => {
    signIn({ role: 'supplier', username: 'acme', supplier_id: 7, supplier_status: 'Approved' })
    const api = installApi({
      'GET /api/suppliers/7/dashboard/': { status: 500, json: {} },
      'GET /api/suppliers/7/opportunities/': { json: { opportunities: [] } },
    })
    const { user } = renderAt('/supplier')

    expect(await screen.findByText(/dashboard figures could not be loaded/i)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /try again/i }))
    await waitFor(() => expect(api.find('GET', '/api/suppliers/7/dashboard/')).toHaveLength(2))
  })
})
