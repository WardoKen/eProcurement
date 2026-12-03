// RFQs and responses holds both kinds of RFQ: registered suppliers' RFQs by
// PR, and the manual RFQs issued to unregistered suppliers (its own tab).
import { describe, expect, it } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import { installApi, renderAt, signIn } from '../harness'
import { adminUser, dashboardSummary } from '../fixtures'

const routes = {
  'GET /api/admin/dashboard-summary/': { json: dashboardSummary },
  'GET /api/pr/list/': { json: [] },
  'GET /api/suppliers/': { json: [] },
  'GET /api/rfqs/responses/': { json: { purchase_requests: [] } },
  'GET /api/manual-rfqs/': { json: { rfqs: [
    { id: 31, manual_supplier_name: "Juan's Hardware", quotation_no: '2026-022', status: 'sent' },
  ] } },
}

describe('RFQs and responses', () => {
  it('shows Manual RFQs as a tab instead of a separate page', async () => {
    signIn(adminUser)
    const api = installApi(routes)
    const { user } = renderAt('/admin')

    expect(screen.queryByRole('button', { name: /^manual rfqs/i })).not.toBeInTheDocument()
    await user.click(screen.getAllByRole('button', { name: /^rfqs and responses/i })[0])

    const tabs = await screen.findByRole('tablist', { name: 'RFQs' })
    const registered = within(tabs).getByRole('tab', { name: 'Registered suppliers' })
    expect(registered).toHaveAttribute('aria-selected', 'true')
    expect(api.find('GET', '/api/manual-rfqs/')).toHaveLength(0)

    await user.click(within(tabs).getByRole('tab', { name: 'Manual RFQs' }))
    const panel = screen.getByRole('tabpanel', { name: 'Manual RFQs' })
    expect(await within(panel).findByText("Juan's Hardware")).toBeInTheDocument()
    await waitFor(() => expect(api.find('GET', '/api/manual-rfqs/')).toHaveLength(1))

    // Arrow keys move between the tabs.
    within(tabs).getByRole('tab', { name: 'Manual RFQs' }).focus()
    await user.keyboard('{ArrowRight}')
    expect(registered).toHaveAttribute('aria-selected', 'true')
    expect(registered).toHaveFocus()
  })
})
