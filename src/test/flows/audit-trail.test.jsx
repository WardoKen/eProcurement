// The audit trail: the BAC's Audit Trail screen, "Show deleted" with Restore on
// the PR and supplier lists, supplier deactivation and per-record History.
import { describe, expect, it } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import { installApi, openMoreFilters, openRowMenu, renderAt, showSupplierTab, signIn } from '../harness'
import { adminUser, numberedPr, supplierProfile, supplierRow, unnumberedPr } from '../fixtures'

const deleteEntry = {
  id: 12,
  created_at: '2026-12-01T09:30:00+08:00',
  actor_username: 'bac',
  actor_role: 'admin',
  action: 'deleted',
  action_label: 'Deleted',
  entity_type: 'purchase_request',
  entity_type_label: 'Purchase Request',
  entity_id: 42,
  entity_label: 'PR 2026-11-001',
  reason: 'Duplicate of an earlier upload',
  highlight_reason: true,
  changes: { is_deleted: { before: false, after: true } },
  ip_address: '127.0.0.1',
  user_agent: 'test',
}
const editEntry = {
  ...deleteEntry,
  id: 11,
  action: 'updated',
  action_label: 'Updated',
  reason: '',
  highlight_reason: false,
  changes: { purpose: { before: 'Laptops', after: 'Laptops for the faculty room' } },
}
const auditPage = {
  results: [deleteEntry, editEntry],
  count: 2,
  page: 1,
  page_size: 25,
  num_pages: 1,
  options: {
    actions: [{ value: 'deleted', label: 'Deleted' }, { value: 'updated', label: 'Updated' }],
    entity_types: [{ value: 'purchase_request', label: 'Purchase Request' }],
    roles: [{ value: 'admin', label: 'BAC (admin)' }],
  },
}

const baseRoutes = {
  'GET /api/admin/dashboard-summary/': { json: {} },
  'GET /api/pr/list/': { json: [] },
  'GET /api/suppliers/': { json: [] },
}

async function openAuditTrail(user) {
  await user.click(screen.getAllByRole('button', { name: /^audit trail/i })[0])
  return screen.findByRole('heading', { name: 'Audit Trail', level: 1 })
}

describe('Audit Trail screen', () => {
  it('lists entries with the delete reason in the main row and the changes on expand', async () => {
    signIn(adminUser)
    const api = installApi({ ...baseRoutes, 'GET /api/audit/': { json: auditPage } })
    const { user } = renderAt('/admin')
    await openAuditTrail(user)

    const deleteRow = (await screen.findByText('Duplicate of an earlier upload')).closest('tr')
    expect(deleteRow).toHaveTextContent('PR 2026-11-001')
    expect(deleteRow).toHaveTextContent('Deleted')

    await user.click(screen.getByRole('button', { name: /show details of entry 11/i }))
    expect(await screen.findByText('Laptops for the faculty room')).toBeInTheDocument()

    // Read-only: viewing the trail never writes.
    expect(api.mutations()).toHaveLength(0)
  })

  it('runs the integrity check and reports the result', async () => {
    signIn(adminUser)
    installApi({
      ...baseRoutes,
      'GET /api/audit/': { json: auditPage },
      'GET /api/audit/verify/': { json: { ok: true, count: 2 } },
    })
    const { user } = renderAt('/admin')
    await openAuditTrail(user)

    await user.click(screen.getByRole('button', { name: /integrity check/i }))
    expect(await screen.findByText(/verified - 2 entries/i)).toBeInTheDocument()
  })

  it('names the first broken entry when the chain was tampered with', async () => {
    signIn(adminUser)
    installApi({
      ...baseRoutes,
      'GET /api/audit/': { json: auditPage },
      'GET /api/audit/verify/': { json: { ok: false, count: 2, broken: { id: 11, action: 'updated', entity_label: 'PR 2026-11-001', created_at: editEntry.created_at, problem: 'Its contents no longer match its hash.' } } },
    })
    const { user } = renderAt('/admin')
    await openAuditTrail(user)

    await user.click(screen.getByRole('button', { name: /integrity check/i }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/integrity check failed at entry #11/i)
  })

  it('exports the filtered trail as CSV', async () => {
    signIn(adminUser)
    const api = installApi({
      ...baseRoutes,
      'GET /api/audit/': { json: auditPage },
      'GET /api/audit/export/': { json: {} },
    })
    const { user } = renderAt('/admin')
    await openAuditTrail(user)

    await user.selectOptions(await screen.findByLabelText('Action'), 'deleted')
    await user.click(screen.getByRole('button', { name: /export csv/i }))

    await waitFor(() => expect(api.calls.some((call) => call.path.startsWith('/api/audit/export/'))).toBe(true))
    const exportCall = api.calls.find((call) => call.path.startsWith('/api/audit/export/'))
    expect(exportCall.path).toContain('action=deleted')
  })
})

describe('deleted Purchase Requests', () => {
  const deletedPr = {
    ...numberedPr, id: 50, pr_no: '2026-11-009', is_deleted: true,
    deleted_at: '2026-12-01T09:30:00+08:00', deleted_by: 'bac', delete_reason: 'Duplicate of an earlier upload',
  }
  const routes = {
    ...baseRoutes,
    'GET /api/pr/list/': ({ path }) => ({ json: path.includes('show_deleted=1') ? [unnumberedPr, deletedPr] : [unnumberedPr] }),
    'POST /api/pr/50/restore/': { json: { ...deletedPr, is_deleted: false } },
    'GET /api/audit/history/purchase_request/50/': { json: { results: [{ ...deleteEntry, entity_id: 50, entity_label: 'PR 2026-11-009' }] } },
  }

  async function showDeleted(user) {
    await user.click(screen.getAllByRole('button', { name: /^purchase requests/i })[0])
    await screen.findByText(/awaiting pr number/i)
    expect(screen.queryByText('2026-11-009')).not.toBeInTheDocument()
    await user.click(screen.getByRole('checkbox', { name: /show deleted/i }))
    return (await screen.findByText(/duplicate of an earlier upload/i)).closest('tr')
  }

  it('are hidden until "Show deleted", then show who deleted them and why', async () => {
    signIn(adminUser)
    installApi(routes)
    const { user } = renderAt('/admin')
    const row = await showDeleted(user)

    expect(row).toHaveTextContent('2026-11-009')
    expect(row).toHaveTextContent(/deleted/i)
    expect(row).toHaveTextContent('bac')
  })

  it('restore posts to the restore endpoint and the row leaves the deleted list', async () => {
    signIn(adminUser)
    const api = installApi(routes)
    const { user } = renderAt('/admin')
    const row = await showDeleted(user)

    await user.click(within(row).getByRole('button', { name: /^restore/i }))
    const dialog = await screen.findByRole('alertdialog', { name: /restore purchase request/i })
    await user.type(within(dialog).getByRole('textbox'), 'Deleted by mistake')
    await user.click(within(dialog).getByRole('button', { name: /^restore purchase request/i }))

    await waitFor(() => expect(api.find('POST', '/api/pr/50/restore/')).toHaveLength(1))
    expect(api.find('POST', '/api/pr/50/restore/')[0].body).toEqual({ reason: 'Deleted by mistake' })
    await waitFor(() => expect(screen.queryByText(/duplicate of an earlier upload/i)).not.toBeInTheDocument())
  })

  it('History shows the record\'s audit entries', async () => {
    signIn(adminUser)
    const api = installApi(routes)
    const { user } = renderAt('/admin')
    const row = await showDeleted(user)

    await user.click(within(row).getByRole('button', { name: /^history of/i }))
    const history = await screen.findByRole('list', { name: 'Audit history' })
    expect(await within(history).findByText(/duplicate of an earlier upload/i)).toBeInTheDocument()
    expect(api.find('GET', '/api/audit/history/purchase_request/50/')).toHaveLength(1)
  })
})

describe('supplier delete, restore and deactivation', () => {
  const deletedSupplier = {
    ...supplierRow, id: 9, company_name: 'Gone Trading', is_deleted: true,
    deleted_at: '2026-12-01T09:30:00+08:00', deleted_by: 'bac', delete_reason: 'Registered twice by mistake',
  }
  const routes = {
    ...baseRoutes,
    'GET /api/suppliers/': ({ path }) => ({ json: path.includes('show_deleted=1') ? [supplierRow, deletedSupplier] : [supplierRow] }),
    'GET /api/suppliers/7/profile/': { json: supplierProfile },
    'POST /api/suppliers/9/restore/': { json: {} },
    'POST /api/suppliers/7/deactivate/': { json: { is_active: false, deactivated_at: '2026-12-02T10:00:00+08:00', deactivated_by: 'bac', deactivation_reason: 'Business permit expired' } },
    'GET /api/audit/history/supplier/7/': { json: { results: [] } },
  }

  it('shows deleted suppliers with the reason and restores them', async () => {
    signIn(adminUser)
    const api = installApi(routes)
    const { user } = renderAt('/admin')
    await user.click(screen.getAllByRole('button', { name: /^suppliers/i })[0])
    await screen.findByText('Acme Supplies, Inc.', { selector: '.supplier-name' })
    expect(screen.queryByText('Gone Trading')).not.toBeInTheDocument()

    const filters = await openMoreFilters(user)
    await user.click(within(filters).getByRole('checkbox', { name: /show deleted/i }))
    // Deleted suppliers never need attention: they show under All.
    await showSupplierTab(user, 'All')
    expect(await screen.findByText(/registered twice by mistake/i)).toBeInTheDocument()

    const menu = await openRowMenu(user, 'Gone Trading')
    expect(within(menu).queryByRole('menuitem', { name: /delete|deactivate|approve|reject/i })).not.toBeInTheDocument()
    await user.click(within(menu).getByRole('menuitem', { name: /^restore/i }))
    const dialog = await screen.findByRole('alertdialog', { name: /restore supplier/i })
    await user.click(within(dialog).getByRole('button', { name: /^restore supplier/i }))

    await waitFor(() => expect(api.find('POST', '/api/suppliers/9/restore/')).toHaveLength(1))
  })

  it('deactivating a supplier requires a reason and marks it deactivated', async () => {
    signIn(adminUser)
    const api = installApi(routes)
    const { user } = renderAt('/admin')
    await user.click(screen.getAllByRole('button', { name: /^suppliers/i })[0])
    await user.click(await screen.findByRole('button', { name: /^review acme supplies/i }))
    const review = await screen.findByRole('dialog', { name: /acme supplies/i })

    await user.click(within(review).getByRole('button', { name: /deactivate supplier/i }))
    const dialog = await screen.findByRole('alertdialog', { name: /deactivate supplier/i })
    await user.click(within(dialog).getByRole('button', { name: /^deactivate supplier/i }))
    expect(await within(dialog).findByText(/enter a reason/i)).toBeInTheDocument()
    expect(api.find('POST', '/api/suppliers/7/deactivate/')).toHaveLength(0)

    await user.type(within(dialog).getByRole('textbox'), 'Business permit expired')
    await user.click(within(dialog).getByRole('button', { name: /^deactivate supplier/i }))

    await waitFor(() => expect(api.find('POST', '/api/suppliers/7/deactivate/')).toHaveLength(1))
    expect(api.find('POST', '/api/suppliers/7/deactivate/')[0].body).toEqual({ reason: 'Business permit expired' })
    expect(await within(review).findByRole('button', { name: /reactivate supplier/i })).toBeInTheDocument()
  })
})
