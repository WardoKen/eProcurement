// Process 2: document eligibility verification and supplier approval.
import { describe, expect, it } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import { installApi, openRowMenu, renderAt, reviewDocument, signIn } from '../harness'
import { adminUser, supplierProfile, supplierRow } from '../fixtures'

const routes = {
  'GET /api/admin/dashboard-summary/': { json: {} },
  'GET /api/pr/list/': { json: [] },
  'GET /api/suppliers/': { json: [supplierRow] },
  'GET /api/suppliers/7/profile/': { json: supplierProfile },
  'PATCH /api/suppliers/7/status/': ({ body }) => ({
    json: {
      remarks: body.remarks,
      documents: Object.entries(body.document_statuses).map(([id, status]) => ({ id: Number(id), verification_status: status })),
    },
  }),
  'DELETE /api/suppliers/7/': { json: {} },
}

async function openSupplierReview(user) {
  await user.click(screen.getAllByRole('button', { name: /^vendors/i })[0])
  await user.click(await screen.findByRole('button', { name: /^review acme supplies/i }))
  return screen.findByRole('dialog', { name: /acme supplies/i })
}

// The decision dialog's confirming button ("Confirm", "Confirm Rejection", ...).
async function confirmDecision(user) {
  const buttons = await screen.findAllByRole('button', { name: /^confirm/i })
  await user.click(buttons[buttons.length - 1])
}

describe('vendor verification', () => {
  it('marks vendors with profile changes the BAC has not reviewed in the list', async () => {
    signIn(adminUser)
    installApi({
      ...routes,
      'GET /api/suppliers/': { json: [
        { ...supplierRow, status: 'Approved', new_change_count: 2, last_change_at: '2026-12-01T10:00:00Z' },
        { ...supplierRow, id: 8, company_name: 'Beta Trading', new_change_count: 0 },
      ] },
    })
    const { user } = renderAt('/admin')
    await user.click(screen.getAllByRole('button', { name: /^vendors/i })[0])

    const acme = (await screen.findByText('Acme Supplies, Inc.', { selector: '.supplier-name' })).closest('[role="listitem"]')
    // Unreviewed changes are an attention item on the row.
    expect(within(acme).getByText('2 profile changes to review')).toBeInTheDocument()
    const beta = screen.getByText('Beta Trading', { selector: '.supplier-name' }).closest('[role="listitem"]')
    expect(within(beta).queryByText(/profile change/)).not.toBeInTheDocument()
  })

  it('approve sends status, no remarks and per-document decisions', async () => {
    signIn(adminUser)
    const api = installApi(routes)
    const { user } = renderAt('/admin')
    const review = await openSupplierReview(user)

    // Approval waits for the documents to be reviewed.
    expect(within(review).queryByRole('button', { name: /^verify/i })).not.toBeInTheDocument()
    await reviewDocument(user, review, 'BIR Registration', 'Verify')
    await reviewDocument(user, review, 'Tax Clearance', 'Verify')
    await user.click(within(review).getByRole('button', { name: /approve registration/i }))
    // An approval asks for no remarks.
    const dialog = await screen.findByRole('alertdialog', { name: /approve vendor/i })
    expect(within(dialog).queryByLabelText(/review remarks/i)).not.toBeInTheDocument()
    await confirmDecision(user)

    await waitFor(() => expect(api.find('PATCH', '/api/suppliers/7/status/')).toHaveLength(1))
    expect(api.find('PATCH', '/api/suppliers/7/status/')[0].body).toEqual({
      status: 'Approved',
      remarks: '',
      document_statuses: { 1: 'Verified', 2: 'Verified' },
      document_reviews: {},
    })
  })

  it('tells the admin whether the approval email went out', async () => {
    for (const [sent, expected] of [
      [true, /acme supplies, inc\. approved\. an approval email was sent to sales@acme\.ph/i],
      [false, /approved, but the approval email to sales@acme\.ph could not be sent/i],
    ]) {
      signIn(adminUser)
      installApi({
        ...routes,
        'PATCH /api/suppliers/7/status/': { json: { remarks: '', documents: [], approval_email_sent: sent, email: 'sales@acme.ph' } },
      })
      const { user, unmount } = renderAt('/admin')
      const review = await openSupplierReview(user)
      await user.click(within(review).getByRole('button', { name: /approve registration/i }))
      await confirmDecision(user)

      expect(await screen.findByText(expected)).toBeInTheDocument()
      unmount()
    }
  })

  it('reject is blocked without remarks, then sends them', async () => {
    signIn(adminUser)
    const api = installApi(routes)
    const { user } = renderAt('/admin')
    const review = await openSupplierReview(user)

    expect(within(review).getByRole('button', { name: /reject registration/i })).toBeDisabled()
    await reviewDocument(user, review, 'BIR Registration', 'Reject')
    await user.click(within(review).getByRole('button', { name: /reject registration/i }))
    await confirmDecision(user)
    expect(api.find('PATCH', '/api/suppliers/7/status/')).toHaveLength(0)
    expect((await screen.findAllByText(/remarks are required/i)).length).toBeGreaterThan(0)

    await user.type(screen.getByLabelText(/review remarks/i, { selector: '#review-action-remarks' }), 'Business permit is expired.')
    await confirmDecision(user)

    await waitFor(() => expect(api.find('PATCH', '/api/suppliers/7/status/')).toHaveLength(1))
    expect(api.find('PATCH', '/api/suppliers/7/status/')[0].body).toEqual({
      status: 'Rejected',
      remarks: 'Business permit is expired.',
      document_statuses: { 1: 'Rejected' },
      document_reviews: {},
    })
  })

  it('request additional documents sends For Compliance', async () => {
    signIn(adminUser)
    const api = installApi(routes)
    const { user } = renderAt('/admin')
    const review = await openSupplierReview(user)

    await user.click(within(review).getByRole('button', { name: /request additional documents/i }))
    await user.type(screen.getByLabelText(/review remarks/i, { selector: '#review-action-remarks' }), 'Upload a current BIR 2303.')
    await confirmDecision(user)

    await waitFor(() => expect(api.find('PATCH', '/api/suppliers/7/status/')).toHaveLength(1))
    expect(api.find('PATCH', '/api/suppliers/7/status/')[0].body).toEqual({
      status: 'For Compliance',
      remarks: 'Upload a current BIR 2303.',
      document_statuses: {},
      document_reviews: {},
    })
  })

  it('writes remarks only in the decision dialog, fresh each time, and shows the last ones read-only', async () => {
    signIn(adminUser)
    const api = installApi({
      ...routes,
      'GET /api/suppliers/7/profile/': { json: { ...supplierProfile, review_remarks: 'Upload a clearer permit.' } },
    })
    const { user } = renderAt('/admin')
    const review = await openSupplierReview(user)

    // No remarks box beside the review: remarks belong to a decision.
    expect(within(review).queryByRole('textbox', { name: /review remarks/i })).not.toBeInTheDocument()
    expect(within(review).getByText('Last remarks sent to the vendor')).toBeInTheDocument()
    expect(within(review).getByText('Upload a clearer permit.')).toBeInTheDocument()

    await user.click(within(review).getByRole('button', { name: /request additional documents/i }))
    const dialogRemarks = screen.getByLabelText(/review remarks/i, { selector: '#review-action-remarks' })
    expect(dialogRemarks).toHaveValue('')
    await user.type(dialogRemarks, 'Upload a current BIR 2303.')
    await user.click(screen.getByRole('button', { name: /^cancel$/i }))

    // Cancelled text is not carried into the next decision.
    await user.click(within(review).getByRole('button', { name: /request additional documents/i }))
    expect(screen.getByLabelText(/review remarks/i, { selector: '#review-action-remarks' })).toHaveValue('')
    await user.type(screen.getByLabelText(/review remarks/i, { selector: '#review-action-remarks' }), 'Upload a current BIR 2303.')
    const buttons = await screen.findAllByRole('button', { name: /^confirm/i })
    await user.click(buttons[buttons.length - 1])
    await waitFor(() => expect(api.find('PATCH', '/api/suppliers/7/status/')).toHaveLength(1))

    // The next decision starts empty again.
    expect(api.find('PATCH', '/api/suppliers/7/status/')[0].body.remarks).toBe('Upload a current BIR 2303.')
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    await user.click(within(review).getByRole('button', { name: /request additional documents/i }))
    expect(screen.getByLabelText(/review remarks/i, { selector: '#review-action-remarks' })).toHaveValue('')
  })

  it('apply document changes keeps the current status and the last remarks', async () => {
    signIn(adminUser)
    const api = installApi({
      ...routes,
      'GET /api/suppliers/7/profile/': { json: { ...supplierProfile, review_remarks: 'Upload a clearer permit.' } },
    })
    const { user } = renderAt('/admin')
    const review = await openSupplierReview(user)

    await reviewDocument(user, review, 'Tax Clearance', 'Verify')
    await user.click(within(review).getByRole('button', { name: /apply document changes/i }))

    await waitFor(() => expect(api.find('PATCH', '/api/suppliers/7/status/')).toHaveLength(1))
    expect(api.find('PATCH', '/api/suppliers/7/status/')[0].body).toEqual({
      status: 'Pending Review',
      remarks: 'Upload a clearer permit.',
      document_statuses: { 2: 'Verified' },
      document_reviews: {},
    })
  })

  it('delete account requires a reason', async () => {
    signIn(adminUser)
    const api = installApi(routes)
    const { user } = renderAt('/admin')
    await user.click(screen.getAllByRole('button', { name: /^vendors/i })[0])

    await screen.findByText('Acme Supplies, Inc.', { selector: '.supplier-name' })
    const menu = await openRowMenu(user, 'Acme Supplies, Inc.')
    await user.click(within(menu).getByRole('menuitem', { name: /^delete/i }))
    expect(api.find('DELETE', '/api/suppliers/7/')).toHaveLength(0)
    const dialog = await screen.findByRole('alertdialog', { name: /delete vendor/i })
    await user.type(within(dialog).getByRole('textbox'), 'Registered twice')
    await user.click(within(dialog).getByRole('button', { name: /^delete vendor/i }))

    await waitFor(() => expect(api.find('DELETE', '/api/suppliers/7/')).toHaveLength(1))
    expect(api.find('DELETE', '/api/suppliers/7/')[0].body).toEqual({ reason: 'Registered twice' })
  })

  it('shows the change log, marking what changed since the last BAC decision', async () => {
    const changeLog = [
      // Newest first: the supplier's category change after approval...
      { id: 4, event_type: 'status_changed', field_name: 'status', field_label: 'Status', old_value: 'Approved', new_value: 'Pending Review', note: 'Category change sent the account back for BAC review.', changed_by: 'acme', changed_by_role: 'supplier', changed_at: '2026-11-18T09:00:00+00:00' },
      { id: 3, event_type: 'categories_changed', field_name: 'categories', field_label: 'Categories', old_value: 'IT Equipment', new_value: 'IT Equipment, Janitorial', note: 'Added: Janitorial', changed_by: 'acme', changed_by_role: 'supplier', changed_at: '2026-11-18T09:00:00+00:00' },
      { id: 2, event_type: 'field_edit', field_name: 'contact_person', field_label: 'Contact Person', old_value: 'Rep', new_value: 'New Rep', note: '', changed_by: 'acme', changed_by_role: 'supplier', changed_at: '2026-11-18T09:00:00+00:00' },
      // ...and the BAC's approval before it.
      { id: 1, event_type: 'status_changed', field_name: 'status', field_label: 'Status', old_value: 'Pending Review', new_value: 'Approved', note: '', changed_by: 'bac', changed_by_role: 'admin', changed_at: '2026-11-10T09:00:00+00:00' },
    ]
    signIn(adminUser)
    installApi({ ...routes, 'GET /api/suppliers/7/profile/': { json: { ...supplierProfile, change_log: changeLog } } })
    const { user } = renderAt('/admin')
    const review = await openSupplierReview(user)

    expect(await within(review).findByText(/1 new since last bac decision/i)).toBeInTheDocument()
    const entries = within(review).getAllByRole('listitem').filter((item) => item.classList.contains('supplier-log-entry'))
    expect(entries).toHaveLength(2)
    // The supplier's change set is one entry, flagged New.
    expect(entries[0]).toHaveClass('is-new')
    expect(entries[0]).toHaveTextContent('acme (Vendor)')
    expect(entries[0]).toHaveTextContent(/contact person\s*rep\s*→?\s*changed to\s*new rep/i)
    expect(entries[0]).toHaveTextContent('Added: Janitorial')
    expect(entries[0]).toHaveTextContent(/approved.*pending review/i)
    // The BAC's own approval is history, not new.
    expect(entries[1]).not.toHaveClass('is-new')
    expect(entries[1]).toHaveTextContent('bac (BAC)')
  })
})
