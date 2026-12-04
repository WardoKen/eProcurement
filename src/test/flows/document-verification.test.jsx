// Structured supplier document verification: declared details on upload, the
// BAC's field-by-field check, validity badges, excluded suppliers and renewal.
import { describe, expect, it } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import { fillDocumentDetails, installApi, pdfFile, renderAt, signIn } from '../harness'
import {
  adminUser, documentFieldsResponse, numberedPr, prDetails, sampleDetails, supplierMatch, supplierProfile,
  supplierRow, supplierUser,
} from '../fixtures'

const documentFields = documentFieldsResponse.documents

const permit = {
  id: 1, doc_type: 'mayor_permit', original_name: 'permit.pdf', filename: 'permit.pdf', verification_status: 'Pending',
  file_url: '/media/permit.pdf', uploaded_at: '2026-11-20T00:00:00Z', superseded: false,
  details: sampleDetails.mayor_permit, has_details: true, valid_until: '2099-12-31', validity_flag: null, expires: true,
  field_checks: {}, warnings: [],
}
const legacyBir = {
  id: 2, doc_type: 'bir_registration', original_name: 'bir.pdf', filename: 'bir.pdf', verification_status: 'Pending',
  file_url: '/media/bir.pdf', uploaded_at: '2025-03-01T00:00:00Z', superseded: false,
  details: {}, has_details: false, valid_until: null, validity_flag: null, expires: false, field_checks: {}, warnings: [],
}

const adminRoutes = (documents) => ({
  'GET /api/admin/dashboard-summary/': { json: {} },
  'GET /api/pr/list/': { json: [] },
  'GET /api/suppliers/': { json: [supplierRow] },
  'GET /api/suppliers/7/profile/': { json: { ...supplierProfile, documents, document_fields: documentFields } },
  'PATCH /api/suppliers/7/status/': ({ body }) => ({ json: { remarks: body.remarks, documents } }),
})

async function openSupplierReview(user) {
  await user.click(screen.getAllByRole('button', { name: /^vendors/i })[0])
  await user.click(await screen.findByRole('button', { name: /^review acme supplies/i }))
  return screen.findByRole('dialog', { name: /acme supplies/i })
}

async function openCheck(user, review, index = 0) {
  await user.click(within(review).getAllByRole('button', { name: /^review /i })[index])
  return screen.findByRole('dialog', { name: /review document/i })
}

describe('BAC compares declared details with the document', () => {
  it('decides documents only in the side-by-side review: one Verify records every detail as matching', async () => {
    signIn(adminUser)
    const api = installApi(adminRoutes([permit]))
    const { user } = renderAt('/admin')
    const review = await openSupplierReview(user)

    // No shortcut on the card: the document has to be opened and compared.
    expect(within(review).queryByRole('button', { name: /^verify$/i })).not.toBeInTheDocument()
    expect(within(review).queryByRole('button', { name: /^reject$/i })).not.toBeInTheDocument()
    expect(within(review).getByText('Not reviewed yet')).toBeInTheDocument()

    const check = await openCheck(user, review)
    expect(within(check).getByText('MP-2026-0142')).toBeInTheDocument()
    // No per-detail Match clicks: the BAC checks the file once and verifies.
    expect(within(check).queryByRole('button', { name: /^match$/i })).not.toBeInTheDocument()
    expect(within(check).getByRole('button', { name: /reject document/i })).toBeDisabled()
    const verifyInCheck = within(check).getByRole('button', { name: /verify document/i })
    expect(verifyInCheck).toBeEnabled()

    // A detail marked Doesn't match blocks Verify until the mark is taken back.
    const mismatch = within(within(check).getByRole('group', { name: 'Valid until: compare with the document' })).getByRole('button', { name: /doesn't match/i })
    await user.click(mismatch)
    expect(verifyInCheck).toBeDisabled()
    expect(within(check).getByText(/marked doesn't match: valid until/i)).toBeInTheDocument()
    await user.click(mismatch)
    expect(mismatch).toHaveAttribute('aria-pressed', 'false')
    expect(verifyInCheck).toBeEnabled()
    await user.click(verifyInCheck)

    await user.click(within(review).getByRole('button', { name: /apply document changes/i }))
    await waitFor(() => expect(api.find('PATCH', '/api/suppliers/7/status/')).toHaveLength(1))
    const body = api.find('PATCH', '/api/suppliers/7/status/')[0].body
    expect(body.document_statuses).toEqual({ 1: 'Verified' })
    expect(body.document_reviews[1].field_checks).toEqual({
      permit_no: { result: 'match', note: '' },
      issuing_lgu: { result: 'match', note: '' },
      date_issued: { result: 'match', note: '' },
      valid_until: { result: 'match', note: '' },
    })
  })

  it('pre-fills the compliance remarks from the details marked Doesn\'t match', async () => {
    signIn(adminUser)
    const api = installApi(adminRoutes([permit]))
    const { user } = renderAt('/admin')
    const review = await openSupplierReview(user)

    const check = await openCheck(user, review)
    await user.click(within(within(check).getByRole('group', { name: 'Valid until: compare with the document' })).getByRole('button', { name: /doesn't match/i }))
    await user.type(within(check).getByLabelText('Note on Valid until'), 'Permit says Dec 31, 2026')
    await user.click(within(check).getByRole('button', { name: /^done$/i }))

    await user.click(within(review).getByRole('button', { name: /request additional documents/i }))
    const remarks = screen.getByLabelText(/review remarks/i, { selector: '#review-action-remarks' })
    expect(remarks).toHaveValue("Mayor's Permit: Valid until does not match the document (Permit says Dec 31, 2026).")
    await user.type(remarks, ' Please upload the correct permit.')
    const buttons = await screen.findAllByRole('button', { name: /^confirm/i })
    await user.click(buttons[buttons.length - 1])

    await waitFor(() => expect(api.find('PATCH', '/api/suppliers/7/status/')).toHaveLength(1))
    const body = api.find('PATCH', '/api/suppliers/7/status/')[0].body
    expect(body.status).toBe('For Compliance')
    expect(body.remarks).toMatch(/^Mayor's Permit: Valid until does not match.*Please upload the correct permit\.$/)
    expect(body.document_reviews[1].field_checks.valid_until).toEqual({ result: 'mismatch', note: 'Permit says Dec 31, 2026' })
  })

  it('shows a note instead of empty fields for documents uploaded before details were required', async () => {
    signIn(adminUser)
    installApi(adminRoutes([legacyBir]))
    const { user } = renderAt('/admin')
    const review = await openSupplierReview(user)

    expect(within(review).getByText(/uploaded before document details were required/i)).toBeInTheDocument()
    const check = await openCheck(user, review)
    expect(within(check).getByText(/uploaded before document details were required/i)).toBeInTheDocument()
    expect(within(check).queryByRole('button', { name: /^match$/i })).not.toBeInTheDocument()
    // Nothing to compare: the BAC checks the file itself and decides.
    expect(within(check).getByRole('button', { name: /verify document/i })).toBeEnabled()
    expect(within(check).getByRole('button', { name: /reject document/i })).toBeEnabled()
  })

  it('rejects a document only after a detail is marked Doesn\'t match, and gates the registration decision', async () => {
    signIn(adminUser)
    const api = installApi({
      ...adminRoutes([permit]),
      'GET /api/suppliers/7/profile/': { json: {
        ...supplierProfile, documents: [permit], document_fields: documentFields,
        document_state: { required_documents: ['mayor_permit', 'bir_registration'] },
      } },
    })
    const { user } = renderAt('/admin')

    // The list offers no direct Approve or Reject.
    await user.click(screen.getAllByRole('button', { name: /^vendors/i })[0])
    const row = (await screen.findByText('Acme Supplies, Inc.', { selector: '.supplier-name' })).closest('[role="listitem"]')
    expect(within(row).queryByRole('button', { name: /^approve$/i })).not.toBeInTheDocument()
    expect(within(row).queryByRole('button', { name: /^reject$/i })).not.toBeInTheDocument()
    await user.click(within(row).getByRole('button', { name: /^review acme supplies/i }))
    const review = await screen.findByRole('dialog', { name: /acme supplies/i })

    expect(within(review).getByRole('button', { name: /approve registration/i })).toBeDisabled()
    expect(within(review).getByText("Verify every required document first. Not yet verified: Mayor's Permit, BIR Registration.")).toBeInTheDocument()
    expect(within(review).getByRole('button', { name: /reject registration/i })).toBeDisabled()

    const check = await openCheck(user, review)
    const reject = within(check).getByRole('button', { name: /reject document/i })
    expect(reject).toBeDisabled()
    await user.click(within(within(check).getByRole('group', { name: 'Permit no.: compare with the document' })).getByRole('button', { name: /doesn't match/i }))
    expect(reject).toBeEnabled()
    await user.click(reject)

    expect(within(review).getByRole('button', { name: /reject registration/i })).toBeEnabled()
    await user.click(within(review).getByRole('button', { name: /reject registration/i }))
    await user.type(screen.getByLabelText(/review remarks/i, { selector: '#review-action-remarks' }), 'Permit number is not on the permit.')
    const buttons = await screen.findAllByRole('button', { name: /^confirm/i })
    await user.click(buttons[buttons.length - 1])

    await waitFor(() => expect(api.find('PATCH', '/api/suppliers/7/status/')).toHaveLength(1))
    const body = api.find('PATCH', '/api/suppliers/7/status/')[0].body
    expect(body.status).toBe('Rejected')
    expect(body.document_statuses).toEqual({ 1: 'Rejected' })
    expect(body.document_reviews[1].field_checks.permit_no.result).toBe('mismatch')
  })

  it('shows system flags: expiry, a reused number with a link, and a name mismatch', async () => {
    signIn(adminUser)
    installApi(adminRoutes([{
      ...permit, valid_until: '2026-12-20', validity_flag: 'expiring_soon',
      warnings: [
        { code: 'duplicate_identifier', message: 'Permit no. MP-2026-0142 is also used by Bisaya Trading', other_supplier_id: 12, other_supplier_name: 'Bisaya Trading' },
      ],
    }]))
    const { user } = renderAt('/admin')
    const review = await openSupplierReview(user)

    expect(within(review).getAllByText('Expiring soon').length).toBeGreaterThan(0)
    expect(within(review).getByText(/is also used by bisaya trading/i)).toBeInTheDocument()
    const check = await openCheck(user, review)
    const flags = within(check).getByRole('list', { name: /system flags/i })
    expect(within(flags).getByText(/expiring soon/i)).toBeInTheDocument()
    expect(within(flags).getByRole('button', { name: /open bisaya trading/i })).toBeInTheDocument()
  })
})

describe('validity badges and matching', () => {
  it('badges vendors with expired or expiring documents in the list', async () => {
    signIn(adminUser)
    installApi({
      ...adminRoutes([permit]),
      'GET /api/suppliers/': { json: [{ ...supplierRow, status: 'Approved', document_flag_codes: ['expired', 'expiring_soon'], attention: [
        { code: 'expired', level: 'danger', message: "Mayor's Permit expired (Nov 28, 2026)" },
        { code: 'expiring_soon', level: 'warning', message: 'Tax Clearance expires in 17 days' },
      ] }] },
    })
    const { user } = renderAt('/admin')
    await user.click(screen.getAllByRole('button', { name: /^vendors/i })[0])
    const row = (await screen.findByText('Acme Supplies, Inc.', { selector: '.supplier-name' })).closest('[role="listitem"]')
    // The most urgent item on the row, the rest behind "+1 more".
    expect(within(row).getByText("Mayor's Permit expired (Nov 28, 2026)")).toBeInTheDocument()
    expect(within(row).queryByText('Tax Clearance expires in 17 days')).not.toBeInTheDocument()
    await user.click(within(row).getByRole('button', { name: /1 more for acme/i }))
    expect(within(row).getByRole('dialog', { name: /needs attention/i })).toHaveTextContent('Tax Clearance expires in 17 days')
  })

  it('lists excluded vendors with the reason and flags expiring ones that still match', async () => {
    signIn(adminUser)
    const group = supplierMatch.groups[0]
    installApi({
      'GET /api/admin/dashboard-summary/': { json: {} },
      'GET /api/suppliers/': { json: [] },
      'GET /api/pr/list/': { json: [numberedPr] },
      'GET /api/procurement-modes/': { json: { modes: ['Small Value Procurement'] } },
      'GET /api/pr/43/details/': { json: { ...prDetails, pr_no: '2026-11-001' } },
      'GET /api/pr/43/rfq/': { json: { rfqs: [] } },
      'GET /api/suppliers/search/': { json: { results: [], has_more: false } },
      'GET /api/pr/43/supplier-match/': { json: { ...supplierMatch, groups: [{
        ...group,
        suppliers: [{ ...group.suppliers[0], document_flags: [{ code: 'expiring_soon', document_id: 4, message: 'Expiring soon: Tax Clearance (valid until 2026-12-20)' }] }],
        excluded_suppliers: [{ id: 15, company_name: 'Expired Permit Demo Supplies', reasons: ["Expired: Mayor's Permit (valid until 2026-11-28)"] }],
      }] } },
    })
    const { user } = renderAt('/admin')
    await user.click(screen.getAllByRole('button', { name: /^purchase requests/i })[0])
    await user.click(await screen.findByRole('button', { name: /continue matching/i }))

    expect(await screen.findByText('Expiring soon: Tax Clearance (valid until 2026-12-20)')).toBeInTheDocument()
    await user.click(screen.getByText('Excluded vendors (1)'))
    expect(screen.getByText('Expired Permit Demo Supplies')).toBeInTheDocument()
    expect(screen.getByText("Expired: Mayor's Permit (valid until 2026-11-28)")).toBeInTheDocument()
  })
})

describe('vendor side', () => {
  it('requires the detail fields at registration before continuing', async () => {
    installApi({
      'GET /api/categories/': { json: [{ id: 1, name: 'IT Equipment' }] },
      'GET /api/document-fields/': { json: documentFieldsResponse },
    })
    const { user } = renderAt('/supplier/register')
    await user.type(screen.getByLabelText(/company \/ vendor name/i), 'Acme Supplies, Inc.')
    await user.type(screen.getByLabelText(/business address/i), 'Cebu City')
    // The TIN is asked for once, with the BIR Registration in step 3.
    expect(screen.queryByLabelText(/tin/i)).not.toBeInTheDocument()
    await user.type(screen.getByLabelText(/contact person/i), 'Jo Reyes')
    await user.type(screen.getByLabelText(/email address/i), 'sales@acme.ph')
    await user.type(screen.getByLabelText(/phone number/i), '9171234567')
    await user.type(screen.getByLabelText(/^username/i), 'acme')
    await user.type(screen.getByLabelText(/^password/i), 'secret123')
    await user.type(screen.getByLabelText(/^confirm password/i), 'secret123')
    await user.click(screen.getByRole('button', { name: /^continue$/i }))
    await user.type(await screen.findByLabelText(/^products \/ services/i), 'Computers')
    await user.click(await screen.findByRole('checkbox', { name: 'IT Equipment' }))
    await user.click(screen.getByRole('button', { name: /^continue$/i }))

    await screen.findByText('0 of 6 required documents attached')
    const inputs = [...document.querySelectorAll('input[type="file"]')]
    for (const [index, name] of ['mayor.pdf', 'permit.pdf', 'philgeps.pdf', 'bir.pdf', 'tax.pdf', 'dti.pdf'].entries()) {
      await user.upload(inputs[index], pdfFile(name))
    }
    fillDocumentDetails('reg-mayor_permit', { ...sampleDetails.mayor_permit, valid_until: '2020-01-01', date_issued: '2019-01-01' })
    await user.click(screen.getByRole('button', { name: /^continue$/i }))

    expect(screen.queryByRole('button', { name: /submit registration/i })).not.toBeInTheDocument()
    expect(screen.getAllByText("Mayor's Permit: This document expired on 2020-01-01. Upload the renewed document instead.").length).toBeGreaterThan(0)
    expect(screen.getAllByText('PhilGEPS Registration: PhilGEPS registration no. is required.').length).toBeGreaterThan(0)
    expect(document.getElementById('reg-bir_registration__tin')).toHaveAttribute('aria-invalid', 'true')
  })

  it('shows a renewal banner on the dashboard and uploads a renewal with its details', async () => {
    signIn(supplierUser)
    const expiring = { ...permit, verification_status: 'Verified', valid_until: '2026-12-20', validity_flag: 'expiring_soon' }
    const api = installApi({
      'GET /api/suppliers/7/dashboard/': { json: {
        company_name: 'Acme Supplies, Inc.', verification_status: 'Approved', documents_eligible: true,
        document_renewals: [{ code: 'expiring_soon', document_id: 1, document_label: "Mayor's Permit", valid_until: '2026-12-20', required: true, renewal_pending: false }],
      } },
      'GET /api/suppliers/7/opportunities/': { json: { opportunities: [] } },
      'GET /api/suppliers/7/profile/': { json: {
        ...supplierProfile, status: 'Approved', documents: [expiring], missing_documents: [], document_fields: documentFields,
      } },
      'GET /api/categories/': { json: [] },
      'POST /api/suppliers/7/documents/resubmit/': { json: {
        success: true, supplier_status: 'Approved',
        document: { ...permit, id: 9, verification_status: 'Pending', details: { ...sampleDetails.mayor_permit, permit_no: 'MP-2027-0001' } },
      } },
    })
    const { user } = renderAt('/supplier')

    const banner = await screen.findByRole('region', { name: /renew these documents/i })
    expect(within(banner).getByText("Mayor's Permit")).toBeInTheDocument()
    await user.click(within(banner).getByRole('button', { name: /upload renewal in company profile/i }))

    const documents = await screen.findByRole('region', { name: 'Eligibility documents' })
    expect(within(documents).getByText('Expiring soon')).toBeInTheDocument()
    await user.click(within(documents).getByRole('button', { name: "Upload renewal of Mayor's Permit" }))

    const dialog = await screen.findByRole('dialog', { name: /upload renewal: mayor's permit/i })
    await user.upload(within(dialog).getByLabelText("Renewed Mayor's Permit"), pdfFile('permit-2027.pdf'))
    const renewed = { ...sampleDetails.mayor_permit, permit_no: 'MP-2027-0001', date_issued: '2026-12-01', valid_until: '2027-12-31' }
    fillDocumentDetails('renewal-mayor_permit', renewed)
    await user.click(within(dialog).getByRole('button', { name: /^upload renewal$/i }))

    await waitFor(() => expect(api.find('POST', '/api/suppliers/7/documents/resubmit/')).toHaveLength(1))
    expect(api.find('POST', '/api/suppliers/7/documents/resubmit/')[0].body).toEqual([
      ['doc_type', 'mayor_permit'], ['file', 'file:permit-2027.pdf'], ['details', JSON.stringify(renewed)],
    ])
    expect((await screen.findAllByText(/renewed mayor's permit uploaded/i)).length).toBeGreaterThan(0)
  })
})
