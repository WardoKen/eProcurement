// Purchase Request progress per category group: the End User's Live Status
// and the BAC's PR list (progress computed by backend/api/pr_progress.py).
import { describe, expect, it } from 'vitest'
import { screen, within } from '@testing-library/react'
import { installApi, renderAt, signIn } from '../harness'
import { adminUser, buyerUser, numberedPr, prDetails, supplierMatch } from '../fixtures'

const group = (category, status, extra = {}) => ({
  category, categorized: true, item_count: 2, status,
  status_label: { supplier_matching: 'Supplier Matching', rfq_sent: 'RFQ Sent', supplier_response: 'Supplier Response' }[status],
  step_dates: {}, rfqs_issued: 0, rfqs_sent: 0, responses_received: 0, ...extra,
})

// Two categories: RFQs sent for one, the other still in Supplier Matching.
const twoCategoryProgress = {
  overall_status: 'supplier_matching',
  overall_label: 'Supplier Matching · RFQ sent for 1 of 2 categories',
  qualifier: 'RFQ sent for 1 of 2 categories',
  step_dates: { submitted: '2026-12-01T08:00:00Z', under_review: '2026-12-01T09:00:00Z', supplier_matching: null },
  step_reach: { under_review: 2, supplier_matching: 2, rfq_sent: 1, supplier_response: 0, completed: 0 },
  group_count: 2,
  groups: [
    group('IT Equipment', 'rfq_sent', { rfqs_issued: 3, rfqs_sent: 3 }),
    group('Office Supplies', 'supplier_matching', { item_count: 1 }),
  ],
}

const twoCategoryPr = {
  ...numberedPr, status: 'matched', category: 'IT Equipment, Office Supplies', office_section: 'ICT Office',
  display_stage: 'supplier_matching', display_status: 'Supplier Matching', progress: twoCategoryProgress,
}

const singleCategoryPr = {
  ...numberedPr, id: 44, pr_no: '2026-11-002', status: 'matched', display_stage: 'rfq_sent', display_status: 'RFQ Sent',
  progress: {
    overall_status: 'rfq_sent', overall_label: 'RFQ Sent', qualifier: '', group_count: 1,
    step_dates: { submitted: '2026-12-01T08:00:00Z', under_review: '2026-12-01T09:00:00Z', supplier_matching: '2026-12-01T10:00:00Z', rfq_sent: '2026-12-02T10:00:00Z' },
    step_reach: { under_review: 1, supplier_matching: 1, rfq_sent: 1, supplier_response: 0, completed: 0 },
    groups: [group('IT Equipment', 'rfq_sent', { rfqs_issued: 1, rfqs_sent: 1 })],
  },
}

async function openLiveStatus(user) {
  await user.click(screen.getAllByRole('button', { name: /live status/i })[0])
}

const card = (prNo) => screen.getAllByText(prNo)[0].closest('article')
const step = (scope, label) => within(within(scope).getByRole('list', { name: /purchase request progress/i }))
  .getByText(label).closest('li')

describe('end user live status by category', () => {
  it('shows the overall status, "1 of 2 categories" on a step some reached, and a row per category', async () => {
    signIn(buyerUser)
    installApi({ 'GET /api/pr/list/': { json: [twoCategoryPr] }, 'GET /api/pr/next-number/': { json: { pr_no: '2026-11-009' } } })
    const { user } = renderAt('/enduser')
    await openLiveStatus(user)
    await screen.findAllByText('2026-11-001')
    const record = card('2026-11-001')

    expect(within(record).getAllByText('Supplier Matching · RFQ sent for 1 of 2 categories').length).toBeGreaterThan(0)
    expect(step(record, 'RFQ Sent')).toHaveTextContent('1 of 2 categories')
    expect(step(record, 'Supplier Response')).not.toHaveTextContent('of 2 categories')
    // Reached steps show their date, or say none was recorded; later steps show nothing.
    expect(step(record, 'Under BAC Review')).toHaveTextContent('December 1, 2026')
    expect(step(record, 'Supplier Matching')).toHaveTextContent('Date not recorded')
    expect(step(record, 'RFQ Sent')).not.toHaveTextContent(/Date not recorded|2026/)

    const rows = within(within(record).getByRole('region', { name: 'Progress by category' })).getAllByRole('listitem')
    expect(rows).toHaveLength(2)
    expect(rows[0]).toHaveTextContent('IT Equipment')
    expect(rows[0]).toHaveTextContent('RFQ Sent')
    expect(rows[0]).toHaveTextContent('3 RFQs issued')
    expect(rows[0]).toHaveTextContent('0 responses')
    expect(rows[1]).toHaveTextContent('Office Supplies')
    expect(rows[1]).toHaveTextContent('1 item')
    expect(rows[1]).toHaveTextContent('Supplier Matching')
    // The End User never gets a link into the BAC's matching.
    expect(within(record).queryByRole('button', { name: /open supplier matching/i })).not.toBeInTheDocument()
  })

  it('a single-category PR looks as before: no qualifier and no category section', async () => {
    signIn(buyerUser)
    installApi({ 'GET /api/pr/list/': { json: [singleCategoryPr] }, 'GET /api/pr/next-number/': { json: { pr_no: '2026-11-009' } } })
    const { user } = renderAt('/enduser')
    await openLiveStatus(user)
    await screen.findAllByText('2026-11-002')
    const record = card('2026-11-002')

    expect(within(record).getAllByText('RFQ Sent').length).toBeGreaterThan(0)
    expect(within(record).queryByText(/of \d categories/)).not.toBeInTheDocument()
    expect(within(record).queryByRole('region', { name: 'Progress by category' })).not.toBeInTheDocument()
    expect(step(record, 'RFQ Sent')).toHaveTextContent('December 2, 2026')
  })

  it('lists the requesting office once in the expanded details', async () => {
    signIn(buyerUser)
    installApi({ 'GET /api/pr/list/': { json: [twoCategoryPr] }, 'GET /api/pr/next-number/': { json: { pr_no: '2026-11-009' } },
      'GET /api/pr/43/changes/': { json: { changed_count: 0, editors: [], items: [], fields: [] } } })
    const { user } = renderAt('/enduser')
    await openLiveStatus(user)
    await screen.findAllByText('2026-11-001')
    const record = card('2026-11-001')
    await user.click(within(record).getByRole('button', { name: /view details/i }))
    expect(within(record).getAllByText('Requesting Office')).toHaveLength(1)
  })
})

describe('BAC purchase request list by category', () => {
  const routes = {
    'GET /api/admin/dashboard-summary/': { json: {} },
    'GET /api/suppliers/': { json: [] },
    'GET /api/pr/list/': { json: [twoCategoryPr] },
    'GET /api/pr/43/supplier-match/': { json: supplierMatch },
    'GET /api/pr/43/details/': { json: { ...prDetails, pr_no: '2026-11-001' } },
    'GET /api/pr/43/rfq/': { json: { rfqs: [] } },
    'GET /api/procurement-modes/': { json: { modes: ['Small Value Procurement'] } },
    'GET /api/suppliers/search/': { json: { results: [], has_more: false } },
  }

  it('shows the overall label on the row and opens matching for one category', async () => {
    signIn(adminUser)
    installApi(routes)
    const { user } = renderAt('/admin')
    await user.click(screen.getAllByRole('button', { name: /^purchase requests/i })[0])
    const table = await screen.findByRole('table', { name: /numbered purchase requests/i })

    expect(within(table).getByText('Supplier Matching · RFQ sent for 1 of 2 categories')).toBeInTheDocument()
    await user.click(within(table).getByRole('button', { name: /show progress of 2026-11-001/i }))
    const progress = within(table).getByRole('region', { name: 'Progress by category' })
    expect(within(progress).getAllByRole('listitem')).toHaveLength(2)

    await user.click(within(progress).getByRole('button', { name: 'Open supplier matching for IT Equipment' }))
    expect(await screen.findByRole('heading', { level: 1, name: /supplier matching/i })).toBeInTheDocument()
    // The chosen category's group starts open.
    expect(await screen.findByRole('button', { name: /it equipment/i, expanded: true })).toBeInTheDocument()
  })
})
