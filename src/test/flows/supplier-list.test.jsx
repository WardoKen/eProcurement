// The admin Suppliers list: quick tabs and summary cards, the attention
// column, the row "⋯" menu and the "More filters" popover.
import { describe, expect, it } from 'vitest'
import { screen, within } from '@testing-library/react'
import { installApi, openMoreFilters, openRowMenu, renderAt, showSupplierTab, signIn } from '../harness'
import { adminUser, supplierRow } from '../fixtures'

const blocked = {
  can_approve: false, can_reject: false,
  reasons: {
    approve: "Review the documents before approving: every required document must be verified. Not yet verified: Mayor's Permit.",
    reject: 'Review the documents before rejecting: reject the document that does not match its details first.',
  },
}
const quiet = { decision: { can_approve: false, can_reject: false, reasons: {} } }
const row = (id, company_name, extra) => ({ ...supplierRow, id, company_name, status: 'Approved', attention: [], ...quiet, ...extra })

const suppliers = [
  row(1, 'New Registration Trading', { status: 'Pending Review', decision: blocked, attention: [
    { code: 'to_verify', level: 'warning', message: '6 documents to verify', count: 6 },
  ] }),
  row(2, 'Lapsed Permit Supplies', { attention: [
    { code: 'expired', level: 'danger', message: "Mayor's Permit expired (Dec 31, 2025)" },
    { code: 'profile_change', level: 'info', message: '1 profile change to review', count: 1 },
    { code: 'no_validity_date', level: 'muted', message: 'No validity date: Business Permit' },
  ] }),
  row(3, 'Soon Expiring Trading', { attention: [
    { code: 'expiring_soon', level: 'warning', message: 'Tax Clearance expires in 17 days' },
  ] }),
  row(4, 'Edited Profile Corp', { attention: [
    { code: 'profile_change', level: 'info', message: '2 profile changes to review', count: 2 },
  ] }),
  row(5, 'Quiet Hardware'),
  row(6, 'Undated Office Supply', { attention: [
    { code: 'no_validity_date', level: 'muted', message: "No validity date: Mayor's Permit" },
  ] }),
  row(7, 'Ready Decision Trading', { status: 'Pending Review', decision: { can_approve: true, can_reject: false, reasons: { reject: blocked.reasons.reject } }, attention: [
    { code: 'to_verify', level: 'warning', message: 'Documents reviewed: ready for your decision', count: 0 },
  ] }),
]

const routes = (list = suppliers) => ({
  'GET /api/admin/dashboard-summary/': { json: {} },
  'GET /api/pr/list/': { json: [] },
  'GET /api/suppliers/': { json: list },
})

const names = () => [...document.querySelectorAll('#supplier-list-panel .supplier-name')].map((node) => node.textContent)
const tab = (name) => screen.getByRole('tab', { name: new RegExp(`^${name}`, 'i') })
const card = (name) => within(screen.getByRole('list', { name: /supplier summary/i })).getByRole('button', { name: new RegExp(name, 'i') })

async function openSuppliers(user) {
  await user.click(screen.getAllByRole('button', { name: /^suppliers/i })[0])
  await screen.findByText('New Registration Trading', { selector: '.supplier-name' })
}

describe('supplier list views', () => {
  it('opens on Needs attention, with counts on every tab and card', async () => {
    signIn(adminUser)
    installApi(routes())
    const { user } = renderAt('/admin')
    await openSuppliers(user)

    expect(tab('Needs attention')).toHaveAttribute('aria-selected', 'true')
    // A missing validity date is shown but does not count as needing attention.
    expect(names()).toEqual(['New Registration Trading', 'Lapsed Permit Supplies', 'Soon Expiring Trading', 'Edited Profile Corp', 'Ready Decision Trading'])
    expect(tab('Needs attention')).toHaveTextContent('5')
    expect(tab('Pending review')).toHaveTextContent('2')
    expect(tab('Expired documents')).toHaveTextContent('1')
    expect(tab('Expiring soon')).toHaveTextContent('1')
    expect(tab('All')).toHaveTextContent('7')
    expect(card('documents to verify')).toHaveTextContent('1')
    expect(card('profile changes to review')).toHaveTextContent('2')

    await user.click(tab('Expiring soon'))
    expect(names()).toEqual(['Soon Expiring Trading'])
    await user.click(tab('Pending review'))
    expect(names()).toEqual(['New Registration Trading', 'Ready Decision Trading'])
    await showSupplierTab(user, 'All')
    expect(names()).toHaveLength(7)
  })

  it('applies a summary card as a filter and toggles it off again', async () => {
    signIn(adminUser)
    installApi(routes())
    const { user } = renderAt('/admin')
    await openSuppliers(user)

    await user.click(card('profile changes to review'))
    expect(card('profile changes to review')).toHaveAttribute('aria-pressed', 'true')
    expect(names()).toEqual(['Lapsed Permit Supplies', 'Edited Profile Corp'])
    await user.click(card('documents to verify'))
    expect(names()).toEqual(['New Registration Trading'])
    await user.click(card('expired documents'))
    expect(names()).toEqual(['Lapsed Permit Supplies'])
    await user.click(card('expired documents'))
    expect(tab('Needs attention')).toHaveAttribute('aria-selected', 'true')
    expect(names()).toHaveLength(5)
  })

  it('a card with nothing in it is muted', async () => {
    signIn(adminUser)
    installApi(routes([row(5, 'Quiet Hardware'), row(1, 'New Registration Trading', { status: 'Pending Review', attention: [{ code: 'to_verify', level: 'warning', message: '6 documents to verify', count: 6 }] })]))
    const { user } = renderAt('/admin')
    await openSuppliers(user)
    expect(card('expired documents')).toHaveClass('is-zero')
    expect(card('documents to verify')).not.toHaveClass('is-zero')
  })

  it('says when nothing needs attention, and shows everyone on request', async () => {
    signIn(adminUser)
    installApi(routes([row(5, 'Quiet Hardware'), row(6, 'Undated Office Supply', suppliers[5])]))
    const { user } = renderAt('/admin')
    await user.click(screen.getAllByRole('button', { name: /^suppliers/i })[0])

    expect(await screen.findByText(/nothing needs attention right now/i)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /show all suppliers/i }))
    expect(names()).toEqual(['Quiet Hardware', 'Undated Office Supply'])
    const quietRow = screen.getByText('Quiet Hardware', { selector: '.supplier-name' }).closest('[role="listitem"]')
    expect(within(quietRow).getByText('Up to date')).toBeInTheDocument()
  })
})

describe('supplier row', () => {
  it('shows one status pill, the subtitle and the most urgent item with "+N more"', async () => {
    signIn(adminUser)
    installApi(routes([row(2, 'Lapsed Permit Supplies', {
      ...suppliers[1], business_type: 'Corporation', categories: ['Office Supplies', 'Janitorial Supplies', 'IT Equipment', 'Furniture'],
    })]))
    const { user } = renderAt('/admin')
    await user.click(screen.getAllByRole('button', { name: /^suppliers/i })[0])
    const item = (await screen.findByText('Lapsed Permit Supplies', { selector: '.supplier-name' })).closest('[role="listitem"]')

    expect(within(item).getByText('Corporation · Office Supplies, Janitorial Supplies +2 more')).toBeInTheDocument()
    expect(within(item).getByText('Approved')).toBeInTheDocument()
    expect(within(item).queryByText('sales@acme.ph')).not.toBeInTheDocument()
    expect(within(item).getByText("Mayor's Permit expired (Dec 31, 2025)")).toBeInTheDocument()
    const more = within(item).getByRole('button', { name: /2 more for lapsed permit supplies/i })
    await user.click(more)
    const popover = within(item).getByRole('dialog', { name: /needs attention/i })
    expect(within(popover).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      "Mayor's Permit expired (Dec 31, 2025)", '1 profile change to review', 'No validity date: Business Permit',
    ])
    await user.keyboard('{Escape}')
    expect(within(item).queryByRole('dialog')).not.toBeInTheDocument()
    expect(more).toHaveFocus()
  })

  it('search still matches the contact and email it no longer shows', async () => {
    signIn(adminUser)
    installApi(routes([row(5, 'Quiet Hardware', { email: 'orders@quiet.ph', contact_person: 'Lina Santos' }), row(4, 'Edited Profile Corp', suppliers[3])]))
    const { user } = renderAt('/admin')
    await user.click(screen.getAllByRole('button', { name: /^suppliers/i })[0])
    await showSupplierTab(user, 'All')
    await user.type(screen.getByLabelText(/search suppliers/i), 'lina santos')
    expect(names()).toEqual(['Quiet Hardware'])
    await user.clear(screen.getByLabelText(/search suppliers/i))
    await user.type(screen.getByLabelText(/search suppliers/i), 'orders@quiet')
    expect(names()).toEqual(['Quiet Hardware'])
  })
})

describe('row actions menu', () => {
  it('offers Approve / Reject only for pending suppliers, disabled with the reason until the documents allow it', async () => {
    signIn(adminUser)
    installApi(routes())
    const { user } = renderAt('/admin')
    await openSuppliers(user)

    let menu = await openRowMenu(user, 'New Registration Trading')
    const approve = within(menu).getByRole('menuitem', { name: /^approve registration/i })
    expect(approve).toHaveAttribute('aria-disabled', 'true')
    expect(approve).toHaveAccessibleDescription(/every required document must be verified/i)
    await user.click(approve)
    expect(screen.queryByRole('alertdialog', { name: /approve supplier/i })).not.toBeInTheDocument()
    await user.keyboard('{Escape}')
    expect(screen.getByRole('button', { name: 'More actions for New Registration Trading' })).toHaveFocus()

    // Once every document is verified, Approve opens the usual decision dialog.
    menu = await openRowMenu(user, 'Ready Decision Trading')
    expect(within(menu).getByRole('menuitem', { name: /^reject registration/i })).toHaveAttribute('aria-disabled', 'true')
    await user.click(within(menu).getByRole('menuitem', { name: /^approve registration/i }))
    expect(await screen.findByRole('alertdialog', { name: /approve supplier/i })).toBeInTheDocument()
  })

  it('has no decision for approved suppliers, and danger items for deactivate and delete', async () => {
    signIn(adminUser)
    installApi(routes())
    const { user } = renderAt('/admin')
    await openSuppliers(user)
    await showSupplierTab(user, 'All')

    const menu = await openRowMenu(user, 'Quiet Hardware')
    expect(within(menu).queryByRole('menuitem', { name: /approve|reject|restore/i })).not.toBeInTheDocument()
    expect(within(menu).getByRole('menuitem', { name: /^deactivate/i })).toHaveClass('is-danger')
    expect(within(menu).getByRole('menuitem', { name: /^delete/i })).toHaveClass('is-danger')

    // Arrow keys move through the items.
    expect(within(menu).getAllByRole('menuitem')[0]).toHaveFocus()
    await user.keyboard('{ArrowDown}')
    expect(within(menu).getAllByRole('menuitem')[1]).toHaveFocus()
    await user.keyboard('{End}')
    expect(within(menu).getByRole('menuitem', { name: /^delete/i })).toHaveFocus()

    // Deactivate is confirmed with a reason, never immediate.
    await user.click(within(menu).getByRole('menuitem', { name: /^deactivate/i }))
    expect(await screen.findByRole('alertdialog', { name: /deactivate supplier/i })).toBeInTheDocument()
  })
})

describe('more filters', () => {
  it('counts the filters in use on its badge and clears them', async () => {
    signIn(adminUser)
    installApi({ ...routes(), 'GET /api/suppliers/': ({ path }) => ({ json: path.includes('show_deleted') ? [] : suppliers }) })
    const { user } = renderAt('/admin')
    await openSuppliers(user)

    const trigger = screen.getByRole('button', { name: /^more filters/i })
    expect(trigger).not.toHaveTextContent(/\d/)
    const filters = await openMoreFilters(user)
    await user.selectOptions(within(filters).getByLabelText(/^status$/i), 'Approved')
    expect(within(trigger).getByLabelText('1 active')).toBeInTheDocument()
    await user.selectOptions(within(filters).getByLabelText(/^source$/i), 'bac_imported')
    await user.click(within(filters).getByRole('checkbox', { name: /show deleted/i }))
    expect(within(trigger).getByLabelText('3 active')).toBeInTheDocument()

    await user.click(within(filters).getByRole('button', { name: /clear filters/i }))
    expect(within(trigger).queryByLabelText(/active/)).not.toBeInTheDocument()
    expect(within(filters).getByLabelText(/^status$/i)).toHaveValue('all')
  })
})

describe('header actions', () => {
  it('keeps Add supplier as the main button and groups import and exports in one menu', async () => {
    signIn(adminUser)
    installApi(routes())
    const { user } = renderAt('/admin')
    await openSuppliers(user)

    expect(screen.getByRole('button', { name: 'Add supplier' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Export Report' })).not.toBeInTheDocument()
    const trigger = screen.getByRole('button', { name: /^import \/ export/i })
    await user.click(trigger)
    const menu = screen.getByRole('menu', { name: 'Import / Export' })
    expect(within(menu).getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['Import suppliers', 'Export Report', 'Export Change Log'])
    await user.keyboard('{Escape}')
    expect(trigger).toHaveFocus()
  })
})
