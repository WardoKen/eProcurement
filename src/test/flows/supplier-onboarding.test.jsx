// Suppliers the BAC adds itself (one at a time or by CSV import), their
// invitations, the public claim page, and the first document uploads.
import { describe, expect, it } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import { acceptConfirmation, fillDocumentDetails, installApi, openMoreFilters, pdfFile, renderAt, showSupplierTab, signIn } from '../harness'
import { adminUser, documentFieldsResponse, sampleDetails, supplierRow, supplierUser } from '../fixtures'

const categories = [{ id: 1, name: 'Office Supplies' }, { id: 2, name: 'Information Technology' }]
const csvFile = () => new File(['company_name,email,business_type,categories\nA,a@b.ph,Others,Office Supplies\n'], 'suppliers.csv', { type: 'text/csv' })

const adminRoutes = (overrides = {}) => ({
  'GET /api/admin/dashboard-summary/': { json: {} },
  'GET /api/pr/list/': { json: [] },
  'GET /api/suppliers/': { json: [supplierRow] },
  'GET /api/categories/': { json: categories },
  ...overrides,
})

async function openSuppliers(user) {
  await user.click(screen.getAllByRole('button', { name: /^suppliers/i })[0])
  await screen.findByText('Acme Supplies, Inc.', { selector: '.supplier-name' })
}

describe('BAC adds one supplier', () => {
  it('encodes the supplier with its categories and sends the invitation', async () => {
    signIn(adminUser)
    const api = installApi(adminRoutes({
      'POST /api/admin/suppliers/encode/': { status: 201, json: { success: true, id: 20, company_name: 'Cebu Office Depot', email: 'sales@cebuoffice.ph', invitation_sent: true } },
    }))
    const { user } = renderAt('/admin')
    await openSuppliers(user)

    await user.click(screen.getByRole('button', { name: 'Add supplier' }))
    const dialog = await screen.findByRole('dialog', { name: 'Add supplier' })
    await user.type(within(dialog).getByRole('textbox', { name: /company name/i }), 'Cebu Office Depot')
    await user.type(within(dialog).getByRole('textbox', { name: /^email/i }), 'sales@cebuoffice.ph')
    await user.selectOptions(within(dialog).getByRole('combobox', { name: /business type/i }), 'Corporation')
    await user.type(within(dialog).getByRole('textbox', { name: /philgeps/i }), 'PG-2024-0001')
    await user.type(within(dialog).getByRole('searchbox', { name: /search categories/i }), 'office')
    await user.click(await within(dialog).findByRole('checkbox', { name: 'Office Supplies' }))
    await user.click(within(dialog).getByRole('button', { name: /add supplier and send invitation/i }))

    await waitFor(() => expect(api.find('POST', '/api/admin/suppliers/encode/')).toHaveLength(1))
    expect(api.find('POST', '/api/admin/suppliers/encode/')[0].body).toEqual({
      company_name: 'Cebu Office Depot', email: 'sales@cebuoffice.ph', contact_person: '', contact_phone: '',
      business_type: 'Corporation', tin: '', philgeps_no: 'PG-2024-0001', business_address: '', goods_services: '',
      categories: ['Office Supplies'],
    })
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add supplier' })).not.toBeInTheDocument())
    // The list is reloaded to show the new supplier.
    expect(api.find('GET', '/api/suppliers/').length).toBeGreaterThan(1)
  })

  it('requires a category and shows a duplicate the server rejects', async () => {
    signIn(adminUser)
    const api = installApi(adminRoutes({
      'POST /api/admin/suppliers/encode/': { status: 409, json: {
        success: false, message: 'Same email as existing supplier "Acme Supplies, Inc." (#7).',
        field_errors: { email: 'Same email as existing supplier "Acme Supplies, Inc." (#7).' },
      } },
    }))
    const { user } = renderAt('/admin')
    await openSuppliers(user)
    await user.click(screen.getByRole('button', { name: 'Add supplier' }))
    const dialog = await screen.findByRole('dialog', { name: 'Add supplier' })
    await user.type(within(dialog).getByRole('textbox', { name: /company name/i }), 'Acme Again')
    await user.type(within(dialog).getByRole('textbox', { name: /^email/i }), 'sales@acme.ph')
    await user.click(within(dialog).getByRole('button', { name: /add supplier and send invitation/i }))

    expect(within(dialog).getByText('Select at least one category.')).toBeInTheDocument()
    expect(api.mutations()).toHaveLength(0)

    await user.click(await within(dialog).findByRole('checkbox', { name: 'Office Supplies' }))
    await user.click(within(dialog).getByRole('button', { name: /add supplier and send invitation/i }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Same email as existing supplier "Acme Supplies, Inc."')
    expect(within(dialog).getByRole('textbox', { name: /^email/i })).toHaveAttribute('aria-invalid', 'true')
  })
})

describe('BAC imports suppliers from CSV', () => {
  it('previews the file with a dry run and imports only after confirming', async () => {
    signIn(adminUser)
    const api = installApi(adminRoutes({
      'POST /api/admin/suppliers/import/?dry_run=1': { json: {
        dry_run: true, total_rows: 2, valid_count: 1, error_count: 1,
        rows: [
          { row: 2, status: 'ok', errors: [], company_name: 'Alpha Supply', email: 'alpha@example.com', business_type: 'Corporation', categories: ['Office Supplies'] },
          { row: 3, status: 'error', errors: ['"broken" is not a valid email address.'], company_name: 'Broken Co', email: 'broken', business_type: 'Corporation', categories: ['Office Supplies'] },
        ],
      } },
      'POST /api/admin/suppliers/import/': { json: {
        success: true, dry_run: false, created: 1, skipped_count: 1,
        skipped: [{ row: 3, company_name: 'Broken Co', errors: ['"broken" is not a valid email address.'] }],
        invitations_sent: 1, invitations_failed: 0,
      } },
    }))
    const { user } = renderAt('/admin')
    await openSuppliers(user)

    await user.click(screen.getByRole('button', { name: /^import \/ export/i }))
    await user.click(screen.getByRole('menuitem', { name: 'Import suppliers' }))
    const dialog = await screen.findByRole('dialog', { name: 'Import suppliers' })
    expect(within(dialog).getByRole('button', { name: /download csv template/i })).toBeInTheDocument()
    await user.upload(within(dialog).getByLabelText('CSV file'), csvFile())
    await user.click(within(dialog).getByRole('button', { name: /check file/i }))

    // The preview: nothing saved yet.
    const preview = await within(dialog).findByRole('region', { name: 'Import preview' })
    expect(within(preview).getByText('Alpha Supply')).toBeInTheDocument()
    expect(within(preview).getByText('"broken" is not a valid email address.')).toBeInTheDocument()
    expect(api.find('POST', '/api/admin/suppliers/import/?dry_run=1')[0].body).toEqual([['file', 'file:suppliers.csv']])
    expect(api.find('POST', '/api/admin/suppliers/import/')).toHaveLength(0)

    await user.click(within(dialog).getByRole('button', { name: 'Import 1 supplier' }))
    expect(await within(dialog).findByText('1 supplier imported.')).toBeInTheDocument()
    expect(api.find('POST', '/api/admin/suppliers/import/')).toHaveLength(1)
    expect(within(dialog).getByText(/Row 3/)).toBeInTheDocument()
  })

  it('shows why a file cannot be read', async () => {
    signIn(adminUser)
    installApi(adminRoutes({
      'POST /api/admin/suppliers/import/?dry_run=1': { status: 400, json: { success: false, message: 'The file is missing these columns: email.' } },
    }))
    const { user } = renderAt('/admin')
    await openSuppliers(user)
    await user.click(screen.getByRole('button', { name: /^import \/ export/i }))
    await user.click(screen.getByRole('menuitem', { name: 'Import suppliers' }))
    const dialog = await screen.findByRole('dialog', { name: 'Import suppliers' })
    await user.upload(within(dialog).getByLabelText('CSV file'), csvFile())
    await user.click(within(dialog).getByRole('button', { name: /check file/i }))

    expect(await within(dialog).findByRole('alert')).toHaveTextContent('missing these columns: email')
  })
})

describe('supplier list source and invitations', () => {
  const rows = [
    { ...supplierRow, source: 'self_registered', invitation: null },
    { ...supplierRow, id: 20, company_name: 'Cebu Office Depot', source: 'bac_imported', invitation: { status: 'expired', sent_at: '2026-11-01T00:00:00Z', expires_at: '2026-11-08T00:00:00Z', accepted_at: null } },
    { ...supplierRow, id: 21, company_name: 'Mandaue Tech', source: 'bac_encoded', invitation: { status: 'accepted', sent_at: '2026-11-01T00:00:00Z', expires_at: '2026-11-08T00:00:00Z', accepted_at: '2026-11-02T00:00:00Z' } },
  ]

  it('shows each source and invitation, filters by source and resends an invitation', async () => {
    signIn(adminUser)
    const api = installApi(adminRoutes({
      'GET /api/suppliers/': { json: rows },
      'POST /api/admin/suppliers/20/resend-invitation/': { json: {
        success: true, invitation_sent: true, email: 'sales@acme.ph',
        invitation: { status: 'pending', sent_at: '2026-12-03T00:00:00Z', expires_at: '2026-12-10T00:00:00Z', accepted_at: null },
      } },
    }))
    const { user } = renderAt('/admin')
    await openSuppliers(user)

    await showSupplierTab(user, 'All')
    const card = (name) => screen.getByText(name, { selector: '.supplier-name' }).closest('[role="listitem"]')
    // Self-registered is the usual case and gets no tag; BAC-added suppliers do.
    expect(within(card('Acme Supplies, Inc.')).queryByText('Self-registered')).not.toBeInTheDocument()
    expect(within(card('Acme Supplies, Inc.')).queryByText(/invitation/i)).not.toBeInTheDocument()
    expect(within(card('Cebu Office Depot')).getByText('Imported')).toBeInTheDocument()
    expect(within(card('Mandaue Tech')).getByText('Encoded by BAC')).toBeInTheDocument()
    expect(within(card('Cebu Office Depot')).getByText('Invitation expired')).toBeInTheDocument()
    expect(within(card('Mandaue Tech')).getByText('Invitation accepted')).toBeInTheDocument()
    expect(within(card('Mandaue Tech')).queryByRole('button', { name: /resend invitation/i })).not.toBeInTheDocument()

    const filters = await openMoreFilters(user)
    await user.selectOptions(within(filters).getByLabelText('Source'), 'bac_encoded')
    expect(screen.queryByText('Cebu Office Depot', { selector: '.supplier-name' })).not.toBeInTheDocument()
    expect(screen.getByText('Mandaue Tech', { selector: '.supplier-name' })).toBeInTheDocument()
    await user.selectOptions(within(filters).getByLabelText('Source'), 'all')
    await user.keyboard('{Escape}')

    await user.click(within(card('Cebu Office Depot')).getByRole('button', { name: /resend invitation to cebu office depot/i }))
    await acceptConfirmation(user, /^resend invitation/i)
    await waitFor(() => expect(api.find('POST', '/api/admin/suppliers/20/resend-invitation/')).toHaveLength(1))
    expect(await within(card('Cebu Office Depot')).findByText('Invitation pending')).toBeInTheDocument()
  })
})

describe('supplier claims the account', () => {
  it('shows the company, creates the login and sends the supplier to sign in', async () => {
    const api = installApi({
      'GET /api/supplier-invitations/abc123/': { json: { success: true, valid: true, company_name: 'Cebu Office Depot', email: 'sales@cebuoffice.ph' } },
      'POST /api/supplier-invitations/abc123/accept/': { json: { success: true, username: 'cebuoffice' } },
    })
    const { user } = renderAt('/supplier-invite/abc123')

    expect(await screen.findByText('Cebu Office Depot')).toBeInTheDocument()
    await user.type(screen.getByLabelText(/^username/i), 'cebuoffice')
    await user.type(screen.getByLabelText(/^password/i), 'short')
    await user.type(screen.getByLabelText(/^confirm password/i), 'short')
    await user.click(screen.getByRole('button', { name: /create account/i }))
    expect(screen.getByText('Password must be at least 8 characters long.')).toBeInTheDocument()
    expect(api.mutations()).toHaveLength(0)

    await user.clear(screen.getByLabelText(/^password/i))
    await user.type(screen.getByLabelText(/^password/i), 'strong-pass-1')
    await user.clear(screen.getByLabelText(/^confirm password/i))
    await user.type(screen.getByLabelText(/^confirm password/i), 'strong-pass-1')
    await user.click(screen.getByRole('button', { name: /create account/i }))

    await waitFor(() => expect(window.location.pathname).toBe('/login'))
    expect(api.find('POST', '/api/supplier-invitations/abc123/accept/')[0].body).toEqual({
      username: 'cebuoffice', password: 'strong-pass-1', confirm_password: 'strong-pass-1',
    })
    expect(await screen.findByText(/your supplier account is ready/i)).toBeInTheDocument()
  })

  it('explains an expired invitation', async () => {
    installApi({
      'GET /api/supplier-invitations/old/': { status: 410, json: { valid: false, reason: 'expired', message: 'This invitation has expired. Ask the BAC Secretariat to send you a new one.' } },
    })
    renderAt('/supplier-invite/old')

    expect(await screen.findByRole('alert')).toHaveTextContent('This invitation has expired')
    expect(screen.queryByLabelText(/^username/i)).not.toBeInTheDocument()
  })
})

describe('invited supplier uploads documents from the Company Profile', () => {
  it('lists the missing required documents and uploads one', async () => {
    signIn({ ...supplierUser, supplier_status: 'Pending Review' })
    const api = installApi({
      'GET /api/suppliers/7/dashboard/': { json: { company_name: 'Acme Supplies, Inc.', verification_status: 'Pending Review' } },
      'GET /api/suppliers/7/profile/': { json: {
        id: 7, company_name: 'Acme Supplies, Inc.', email: 'sales@acme.ph', status: 'Pending Review', business_type: 'Others',
        documents: [], source: 'bac_imported', missing_documents: ['mayor_permit', 'philgeps_registration'],
        document_fields: documentFieldsResponse.documents,
      } },
      'GET /api/categories/': { json: [] },
      'POST /api/suppliers/7/documents/resubmit/': { json: {
        success: true, supplier_status: 'Pending Review', review_email_sent: null,
        document: { id: 30, doc_type: 'philgeps_registration', original_name: 'philgeps.pdf', filename: 'philgeps.pdf', verification_status: 'Pending', uploaded_at: '2026-12-03T00:00:00Z', file_url: '/uploads/philgeps.pdf' },
      } },
    })
    const { user } = renderAt('/supplier')
    await user.click(screen.getAllByRole('button', { name: /^profile$/i })[0])

    const section = await screen.findByRole('region', { name: 'Documents to upload' })
    expect(within(section).getByText("Mayor's Permit")).toBeInTheDocument()
    await user.upload(within(section).getByLabelText('File for PhilGEPS Registration'), pdfFile('philgeps.pdf'))
    // The details are required before the upload is sent.
    await user.click(within(section).getByRole('button', { name: 'Upload PhilGEPS Registration' }))
    expect(await within(section).findByText('PhilGEPS Registration: PhilGEPS registration no. is required.')).toBeInTheDocument()
    expect(api.find('POST', '/api/suppliers/7/documents/resubmit/')).toHaveLength(0)

    fillDocumentDetails('missing-philgeps_registration', sampleDetails.philgeps_registration)
    await user.click(within(section).getByRole('button', { name: 'Upload PhilGEPS Registration' }))

    await waitFor(() => expect(api.find('POST', '/api/suppliers/7/documents/resubmit/')).toHaveLength(1))
    expect(api.find('POST', '/api/suppliers/7/documents/resubmit/')[0].body).toEqual([
      ['doc_type', 'philgeps_registration'], ['file', 'file:philgeps.pdf'],
      ['details', JSON.stringify(sampleDetails.philgeps_registration)],
    ])
    await waitFor(() => expect(within(section).queryByText('PhilGEPS Registration')).not.toBeInTheDocument())
    expect(within(section).getByText("Mayor's Permit")).toBeInTheDocument()
  })
})
