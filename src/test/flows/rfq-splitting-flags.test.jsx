// RFQs and responses: possible-contract-splitting flags and filter.
import { describe, expect, it } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import { installApi, renderAt, signIn } from '../harness'
import { adminUser, dashboardSummary, supplierRow } from '../fixtures'

const baseRoutes = {
  'GET /api/admin/dashboard-summary/': { json: dashboardSummary },
  'GET /api/pr/list/': { json: [] },
  'GET /api/suppliers/': { json: [supplierRow] },
}

const rfq = (overrides) => ({
  id: 1, rfq_no: 'RFQ-A', status: 'sent', has_response: false, sent_at: '2026-11-20T08:00:00Z',
  supplier: { company_name: 'Acme Corp' }, splitting_flag: null, ...overrides,
})

const group = (id, prNo, rfqs) => {
  const flagged = rfqs.filter((row) => row.splitting_flag).length
  return {
    purchase_request: { id, pr_no: prNo, category: 'Office Supplies', created_at: '2026-11-20T08:00:00Z' },
    rfq_summary: { sent: rfqs.length, responses_received: 0, awaiting_response: rfqs.length, category_count: 1, splitting_flag_count: flagged, status: 'awaiting_responses' },
    categories: [{ category: 'Office Supplies', item_count: 1, rfq_count: rfqs.length, response_count: 0, splitting_flag_count: flagged, rfqs }],
    rfqs,
  }
}

const flaggedRfq = rfq({
  id: 2, rfq_no: 'RFQ-B',
  splitting_flag: { kind: 'flagged', combined_total: 2500000, ceiling: 2000000, related_pr_nos: ['2026-11-001'], advise_competitive_bidding: false },
  splitting_review: { justification: 'Separate requirement approved in a later APP revision.', justified_by: 'bac', justified_at: '2026-11-20T08:00:00Z', check: {} },
})
const linkedRfq = rfq({ id: 1, rfq_no: 'RFQ-A', splitting_flag: { kind: 'linked', flagged_by: [{ pr_id: 11, pr_no: '2026-11-002' }] } })
const plainRfq = rfq({ id: 3, rfq_no: 'RFQ-C' })

describe('RFQs and responses: possible contract splitting', () => {
  it('flags PRs, categories and RFQs, and filters to them', async () => {
    signIn(adminUser)
    const api = installApi({
      ...baseRoutes,
      'GET /api/rfqs/responses/': ({ path }) => ({
        json: {
          purchase_requests: path.includes('status=splitting')
            ? [group(11, '2026-11-002', [flaggedRfq]), group(10, '2026-11-001', [linkedRfq])]
            : [group(11, '2026-11-002', [flaggedRfq]), group(10, '2026-11-001', [linkedRfq]), group(12, '2026-11-003', [plainRfq])],
        },
      }),
    })
    const { user } = renderAt('/admin')
    await user.click(screen.getAllByRole('button', { name: /rfqs and responses/i })[0])

    // PR headers carry the flag; the unrelated PR does not.
    const flaggedHeader = await screen.findByRole('button', { name: /2026-11-002/ })
    expect(within(flaggedHeader).getByText(/possible splitting/i)).toBeInTheDocument()
    expect(within(screen.getByRole('button', { name: /2026-11-001/ })).getByText(/possible splitting/i)).toBeInTheDocument()
    expect(within(screen.getByRole('button', { name: /2026-11-003/ })).queryByText(/possible splitting/i)).not.toBeInTheDocument()

    // Expanded: the earlier PR's RFQ names the PR that was flagged.
    await user.click(screen.getByRole('button', { name: /2026-11-001/ }))
    expect(await screen.findByText('Linked to 2026-11-002')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Possible Splitting' }))
    await waitFor(() => expect(api.calls.some((call) => call.path.includes('status=splitting'))).toBe(true))
    await waitFor(() => expect(screen.queryByRole('button', { name: /2026-11-003/ })).not.toBeInTheDocument())
  })

  it('shows why an earlier PR is linked on its RFQ record', async () => {
    signIn(adminUser)
    installApi({
      ...baseRoutes,
      'GET /api/rfqs/responses/': { json: { purchase_requests: [group(10, '2026-11-001', [linkedRfq])] } },
    })
    const { user } = renderAt('/admin')
    await user.click(screen.getAllByRole('button', { name: /rfqs and responses/i })[0])
    await user.click(await screen.findByRole('button', { name: /2026-11-001/ }))
    await user.click(screen.getByRole('button', { name: 'View RFQ' }))

    expect(await screen.findByText(/part of a possible contract splitting/i)).toBeInTheDocument()
    expect(screen.getByText(/counted when 2026-11-002 was flagged/i)).toBeInTheDocument()
  })

  it('says when nothing has been flagged', async () => {
    signIn(adminUser)
    installApi({
      ...baseRoutes,
      'GET /api/rfqs/responses/': ({ path }) => ({ json: { purchase_requests: path.includes('status=splitting') ? [] : [group(12, '2026-11-003', [plainRfq])] } }),
    })
    const { user } = renderAt('/admin')
    await user.click(screen.getAllByRole('button', { name: /rfqs and responses/i })[0])
    await user.click(await screen.findByRole('button', { name: 'Possible Splitting' }))

    expect(await screen.findByText('No RFQs have been flagged for possible contract splitting.')).toBeInTheDocument()
  })
})
