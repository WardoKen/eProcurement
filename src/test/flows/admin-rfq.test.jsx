// Processes 6–7: category-based supplier matching, RFQ generation and email
// distribution, manual RFQ for unregistered suppliers.
import { describe, expect, it } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import { acceptConfirmation, installApi, renderAt, signIn } from '../harness'
import { adminUser, numberedPr, prDetails, supplierMatch } from '../fixtures'

const savedRfq = (body, status = 'draft') => ({
  id: 9,
  rfq_no: 'RFQ-2026-001',
  quotation_no: '2026-021',
  status,
  category: body.category,
  subject: body.subject,
  message: body.message,
  abc: '₱2,000.00',
  quotation_basis: body.quotation_basis,
  mode_of_procurement: body.mode_of_procurement,
  additional_notes: body.additional_notes,
  pdf_url: '/media/rfq-9.pdf',
  supplier: { id: 7 },
  selection_type: body.selection_type,
})

const routes = {
  'GET /api/admin/dashboard-summary/': { json: {} },
  'GET /api/suppliers/': { json: [] },
  'GET /api/pr/list/': { json: [numberedPr] },
  'GET /api/procurement-modes/': { json: { modes: ['Small Value Procurement', 'Shopping', 'Negotiated Procurement', 'Competitive Bidding'] } },
  'GET /api/pr/43/supplier-match/': { json: supplierMatch },
  'GET /api/pr/43/details/': { json: { ...prDetails, pr_no: '2026-11-001' } },
  'GET /api/pr/43/rfq/': { json: { rfqs: [] } },
  'POST /api/pr/43/rfq/': ({ body }) => ({ json: savedRfq(body) }),
  'PATCH /api/pr/43/rfq/': ({ body }) => ({ json: savedRfq(body, body.send ? 'sent' : 'draft') }),
  'POST /api/pr/43/manual-rfq/': ({ body }) => ({ json: { id: 31, manual_supplier_name: body.manual_supplier_name, quotation_no: '2026-022' } }),
  'GET /api/suppliers/search/': { json: { results: [], has_more: false } },
}

const otherSuppliers = [
  // Already category-matched: must not be repeated under Other Suppliers.
  { id: 7, company_name: 'Acme Supplies, Inc.', status: 'Approved', categories: ['IT Equipment'] },
  { id: 12, company_name: 'Bisaya Computer Center', status: 'Approved', categories: ['Office Supplies'], products_services: 'Laptops, printers and toner', contact_person: 'Ana Cruz', email: 'ana@bcc.ph' },
]

async function openMatching(user) {
  await user.click(screen.getAllByRole('button', { name: /^purchase requests/i })[0])
  await user.click(await screen.findByRole('button', { name: /continue matching/i }))
  await screen.findByText(/category-matched vendors/i)
}

describe('vendor matching and RFQ distribution', () => {
  it('saves, then sends, an RFQ to a category-matched vendor', async () => {
    signIn(adminUser)
    const api = installApi(routes)
    const { user } = renderAt('/admin')
    await openMatching(user)

    await user.click(screen.getByRole('button', { name: /request quotation/i }))
    const mode = await waitFor(() => {
      const input = document.querySelector('input[list="procurement-mode-options"]')
      if (!input) throw new Error('mode input not rendered')
      return input
    })
    // The email is written automatically: no subject/message to fill in.
    expect(await screen.findByRole('heading', { name: /email to vendor/i })).toBeInTheDocument()
    expect(screen.queryByLabelText(/rfq message/i)).not.toBeInTheDocument()
    await user.type(mode, 'Small Value Procurement')
    await user.click(screen.getByRole('button', { name: /^save rfq/i }))

    await waitFor(() => expect(api.find('POST', '/api/pr/43/rfq/')).toHaveLength(1))
    expect(api.find('POST', '/api/pr/43/rfq/')[0].body).toMatchSnapshot('save body')
    expect(api.find('PATCH', '/api/pr/43/rfq/')).toHaveLength(0)

    await user.click(await screen.findByRole('button', { name: /send rfq to vendor/i }))
    await acceptConfirmation(user)

    await waitFor(() => expect(api.find('PATCH', '/api/pr/43/rfq/')).toHaveLength(1))
    const sendBody = api.find('PATCH', '/api/pr/43/rfq/')[0].body
    expect(sendBody).toMatchObject({ send: true, preview: false, rfq_id: 9, supplier_id: 7 })
    expect(sendBody).toMatchSnapshot('send body')
  })

  it('cancelling the send confirmation sends nothing', async () => {
    signIn(adminUser)
    const api = installApi(routes)
    const { user } = renderAt('/admin')
    await openMatching(user)
    await user.click(screen.getByRole('button', { name: /request quotation/i }))
    await screen.findByRole('heading', { name: /email to vendor/i })
    await user.type(document.querySelector('input[list="procurement-mode-options"]'), 'Shopping')
    await user.click(screen.getByRole('button', { name: /^save rfq/i }))
    await waitFor(() => expect(api.find('POST', '/api/pr/43/rfq/')).toHaveLength(1))

    window.confirm.mockImplementation(() => false)
    await user.click(await screen.findByRole('button', { name: /send rfq to vendor/i }))
    const dialog = screen.queryByRole('alertdialog')
    if (dialog) await user.click(within(dialog).getByRole('button', { name: /cancel/i }))

    expect(api.find('PATCH', '/api/pr/43/rfq/')).toHaveLength(0)
  })

  it('lists other registered vendors on open, searches them, and selects one as a manual BAC selection', async () => {
    signIn(adminUser)
    const api = installApi({
      ...routes,
      'GET /api/suppliers/search/': { json: { results: otherSuppliers, has_more: false } },
    })
    const { user } = renderAt('/admin')
    await openMatching(user)

    // Listed without a search: approved suppliers only, matched ones left out.
    const card = (await screen.findByRole('heading', { name: 'Bisaya Computer Center' })).closest('article')
    expect(within(card).getByText(/laptops, printers and toner/i)).toBeInTheDocument()
    expect(screen.getAllByRole('heading', { name: /acme supplies, inc\./i })).toHaveLength(1)
    expect(api.calls.some((c) => c.path === '/api/suppliers/search/?approved_only=1')).toBe(true)

    // Search covers products and services, not only the company name.
    await user.type(screen.getByRole('searchbox', { name: /search vendors/i }), 'laptop')
    await waitFor(() => expect(api.calls.some((c) => c.path === '/api/suppliers/search/?q=laptop&approved_only=1')).toBe(true))

    await user.click(within(card).getByRole('button', { name: /select vendor/i }))
    await screen.findByRole('heading', { name: /email to vendor/i })
    await user.type(document.querySelector('input[list="procurement-mode-options"]'), 'Shopping')
    await user.click(screen.getByRole('button', { name: /^save rfq/i }))
    await waitFor(() => expect(api.find('POST', '/api/pr/43/rfq/')).toHaveLength(1))
    expect(api.find('POST', '/api/pr/43/rfq/')[0].body).toMatchObject({ supplier_id: 12, selection_type: 'manual_bac' })
  })

  it('issues a manual RFQ to an unregistered vendor', async () => {
    signIn(adminUser)
    const api = installApi(routes)
    const { user } = renderAt('/admin')
    await openMatching(user)

    await user.click(screen.getByRole('button', { name: /add unregistered vendor/i }))
    const dialog = await screen.findByRole('dialog', { name: /add unregistered vendor/i })
    expect(within(dialog).getByText('IT Equipment')).toBeInTheDocument()

    // Empty fields are reported beside each field; nothing is sent.
    await user.click(within(dialog).getByRole('button', { name: /create rfq/i }))
    expect(within(dialog).getByLabelText(/company \/ vendor name/i)).toHaveAttribute('aria-invalid', 'true')
    expect(within(dialog).getByText('Enter a mode of procurement.')).toBeInTheDocument()
    expect(api.find('POST', '/api/pr/43/manual-rfq/')).toHaveLength(0)

    await user.type(within(dialog).getByLabelText(/company \/ vendor name/i), "Juan's Aircon Services")
    await user.type(within(dialog).getByLabelText(/mode of procurement/i), 'Shopping')
    expect(within(dialog).queryByText('Enter a mode of procurement.')).not.toBeInTheDocument()
    await user.click(within(dialog).getByRole('radio', { name: /per line item/i }))
    await user.click(within(dialog).getByRole('button', { name: /create rfq/i }))
    await acceptConfirmation(user)

    await waitFor(() => expect(api.find('POST', '/api/pr/43/manual-rfq/')).toHaveLength(1))
    expect(api.find('POST', '/api/pr/43/manual-rfq/')[0].body).toEqual({
      manual_supplier_name: "Juan's Aircon Services",
      category: 'IT Equipment',
      mode_of_procurement: 'Shopping',
      quotation_basis: 'LINE',
    })
  })
})

describe('item-level vendor matching', () => {
  const itemMatch = (group, source) => ({
    ...supplierMatch,
    item_count: 2,
    groups: [{
      ...supplierMatch.groups[0],
      item_count: 2,
      item_match_source: source,
      items: [
        { id: 100, item_description: 'Laptop, 16GB RAM', quantity: 2, unit: 'pc', category: 'IT Equipment' },
        { id: 101, item_description: 'Wireless mouse', quantity: 2, unit: 'pc', category: 'IT Equipment' },
      ],
      suppliers: group,
    }],
  })
  const acme = {
    id: 7, company_name: 'Acme Supplies, Inc.', status: 'Approved', match_score: 72,
    items_covered: 1, items_direct: 1, items_total: 2, coverage_percentage: 50, match_source: 'ai',
    item_matches: [
      { item_id: 100, item_description: 'Laptop, 16GB RAM', level: 'direct', evidence: 'Laptops', reason: 'Lists laptops.' },
      { item_id: 101, item_description: 'Wireless mouse', level: 'none', evidence: '', reason: 'No mouse or peripherals listed.' },
    ],
  }
  const beta = {
    id: 8, company_name: 'Beta Office', status: 'Approved', match_score: 40,
    items_covered: 0, items_direct: 0, items_total: 2, coverage_percentage: 0, match_source: 'ai',
    item_matches: [
      { item_id: 100, item_description: 'Laptop, 16GB RAM', level: 'none', evidence: '', reason: 'Sells photocopiers.' },
      { item_id: 101, item_description: 'Wireless mouse', level: 'family', evidence: 'Computer accessories', reason: 'Same product family.' },
    ],
  }

  it('shows real coverage and the item matches per vendor, selecting no one', async () => {
    signIn(adminUser)
    const api = installApi({ ...routes, 'GET /api/pr/43/supplier-match/': { json: itemMatch([acme, beta], 'ai') } })
    const { user } = renderAt('/admin')
    await openMatching(user)

    const cards = screen.getAllByRole('article')
    expect(cards[0]).toHaveTextContent('Coverage: 1 of 2 items')
    expect(cards[1]).toHaveTextContent('Coverage: 0 of 2 items')
    expect(screen.queryByText(/AI matching unavailable/)).not.toBeInTheDocument()

    await user.click(within(cards[0]).getByText('Item matches'))
    const acmeList = within(cards[0]).getByRole('list')
    const rows = within(acmeList).getAllByRole('listitem')
    expect(rows[0]).toHaveTextContent('Laptop, 16GB RAM')
    expect(rows[0]).toHaveTextContent('Direct')
    expect(rows[0]).toHaveTextContent('Laptops - Lists laptops.')
    expect(rows[1]).toHaveTextContent('No evidence')
    expect(rows[1]).toHaveTextContent('No mouse or peripherals listed.')
    await user.click(within(cards[1]).getByText('Item matches'))
    expect(within(cards[1]).getAllByRole('listitem')[1]).toHaveTextContent('Same family')

    // Nothing is selected or sent on the BAC's behalf.
    expect(within(cards[0]).getByRole('button', { name: /request quotation/i })).toBeEnabled()
    expect(api.mutations()).toHaveLength(0)
  })

  it('says when keyword matching was used instead of AI', async () => {
    signIn(adminUser)
    installApi({
      ...routes,
      'GET /api/pr/43/supplier-match/': { json: itemMatch([{ ...acme, match_source: 'keyword' }], 'keyword') },
    })
    const { user } = renderAt('/admin')
    await openMatching(user)

    expect(screen.getByRole('note')).toHaveTextContent('AI matching unavailable - showing keyword matches.')
  })
})

describe('assign categories', () => {
  it('assigns a category per item with the labelled combobox and saves the assignments', async () => {
    signIn(adminUser)
    const api = installApi({
      ...routes,
      'GET /api/pr/list/': { json: [{ ...numberedPr, category: '' }] },
      'GET /api/categories/': { json: [{ id: 3, name: 'IT Equipment' }, { id: 4, name: 'Janitorial Services' }] },
      'GET /api/pr/43/items/': { json: [
        { id: 100, item_description: 'Laptop', quantity: 2, unit_cost: 1000, category: '' },
        { id: 101, item_description: 'Mop', quantity: 5, unit_cost: 50, category: 'Janitorial Services' },
      ] },
      'POST /api/pr/43/items/categories/': { json: { ok: true } },
    })
    const { user } = renderAt('/admin')
    await user.click(screen.getAllByRole('button', { name: /^purchase requests/i })[0])
    await user.click(await screen.findByRole('button', { name: /select categories/i }))

    const first = await screen.findByRole('combobox', { name: 'Category for item 1' })
    await user.click(first)
    await user.type(first, 'IT')
    const listbox = screen.getByRole('listbox', { name: 'Category for item 1' })
    expect(first).toHaveAttribute('aria-controls', listbox.id)
    await user.keyboard('{Enter}')
    await user.click(screen.getByRole('button', { name: /save categories and continue/i }))

    await waitFor(() => expect(api.find('POST', '/api/pr/43/items/categories/')).toHaveLength(1))
    expect(api.find('POST', '/api/pr/43/items/categories/')[0].body).toEqual({
      assignments: [
        { item_id: 100, category: 'IT Equipment' },
        { item_id: 101, category: 'Janitorial Services' },
      ],
    })
  })

  it('does not save while an item has no category', async () => {
    signIn(adminUser)
    const api = installApi({
      ...routes,
      'GET /api/pr/list/': { json: [{ ...numberedPr, category: '' }] },
      'GET /api/categories/': { json: [{ id: 3, name: 'IT Equipment' }] },
      'GET /api/pr/43/items/': { json: [{ id: 100, item_description: 'Laptop', quantity: 2, unit_cost: 1000, category: '' }] },
    })
    const { user } = renderAt('/admin')
    await user.click(screen.getAllByRole('button', { name: /^purchase requests/i })[0])
    await user.click(await screen.findByRole('button', { name: /select categories/i }))
    await user.click(await screen.findByRole('button', { name: /save categories and continue/i }))

    expect(await screen.findByRole('alert')).toHaveTextContent(/1 item still need a category/i)
    expect(screen.getByRole('combobox', { name: 'Category for item 1' })).toHaveAttribute('aria-invalid', 'true')
    expect(api.mutations()).toHaveLength(0)
  })

  const aiRoutes = {
    ...routes,
    'GET /api/pr/list/': { json: [{ ...numberedPr, category: '' }] },
    'GET /api/categories/': { json: [{ id: 3, name: 'IT Equipment' }, { id: 4, name: 'Janitorial Services' }] },
    'GET /api/pr/43/items/': { json: [
      { id: 100, item_description: 'Laptop', quantity: 2, unit_cost: 1000, category: '' },
      { id: 101, item_description: 'Mop', quantity: 5, unit_cost: 50, category: 'Janitorial Services' },
    ] },
  }

  async function openAssignCategories(user) {
    await user.click(screen.getAllByRole('button', { name: /^purchase requests/i })[0])
    await user.click(await screen.findByRole('button', { name: /select categories/i }))
    await screen.findByRole('combobox', { name: 'Category for item 1' })
  }

  it('shows an AI-suggested category beside each dropdown without applying it', async () => {
    signIn(adminUser)
    const api = installApi({
      ...aiRoutes,
      'GET /api/pr/43/ai-categories/': { json: { available: true, suggestions: {
        100: { category: 'IT Equipment', confidence: 'high', reason: 'A laptop is computer hardware.' },
        101: { category: 'IT Equipment', confidence: 'low', reason: 'Guess.' },
      } } },
      'POST /api/pr/43/items/categories/': { json: { ok: true } },
    })
    const { user } = renderAt('/admin')
    await openAssignCategories(user)

    // Loaded automatically, with no button to press.
    expect(api.find('GET', '/api/pr/43/ai-categories/')).toHaveLength(1)
    const useLaptop = await screen.findByRole('button', { name: 'Use suggested category IT Equipment for item 1' })
    expect(useLaptop).toHaveTextContent(/IT Equipment/)
    expect(useLaptop).toHaveTextContent(/high/)
    expect(screen.getByText('A laptop is computer hardware.')).toBeInTheDocument()
    // A suggestion is only shown: nothing is filled in or overwritten.
    expect(screen.getByRole('combobox', { name: 'Category for item 1' })).toHaveValue('')
    expect(screen.getByRole('combobox', { name: 'Category for item 2' })).toHaveValue('Janitorial Services')
    expect(screen.getByRole('button', { name: 'Use suggested category IT Equipment for item 2' })).toBeEnabled()

    // The BAC clicks the suggestion to use it.
    await user.click(useLaptop)
    expect(screen.getByRole('combobox', { name: 'Category for item 1' })).toHaveValue('IT Equipment')
    expect(screen.getByRole('button', { name: 'Item 1 uses the suggested category IT Equipment' })).toBeDisabled()

    await user.click(screen.getByRole('button', { name: /save categories and continue/i }))
    await waitFor(() => expect(api.find('POST', '/api/pr/43/items/categories/')).toHaveLength(1))
    expect(api.find('POST', '/api/pr/43/items/categories/')[0].body).toEqual({
      assignments: [
        { item_id: 100, category: 'IT Equipment' },
        { item_id: 101, category: 'Janitorial Services' },
      ],
    })
  })

  it('falls back to manual assignment when AI suggestions are unavailable', async () => {
    signIn(adminUser)
    const api = installApi({
      ...aiRoutes,
      'GET /api/pr/43/ai-categories/': { json: { available: false, message: 'not configured', suggestions: {} } },
      'POST /api/pr/43/items/categories/': { json: { ok: true } },
    })
    const { user } = renderAt('/admin')
    await openAssignCategories(user)

    expect(await screen.findByText('Suggestions are unavailable right now. Please assign categories manually.')).toBeInTheDocument()
    expect(screen.queryByRole('columnheader', { name: 'Suggestion' })).not.toBeInTheDocument()

    // Manual assignment still works.
    const first = screen.getByRole('combobox', { name: 'Category for item 1' })
    await user.click(first)
    await user.type(first, 'IT')
    await user.keyboard('{Enter}')
    await user.click(screen.getByRole('button', { name: /save categories and continue/i }))
    await waitFor(() => expect(api.find('POST', '/api/pr/43/items/categories/')).toHaveLength(1))
  })

  it('"Also fits" shows a valid second category and uses it when clicked', async () => {
    signIn(adminUser)
    installApi({
      ...aiRoutes,
      'GET /api/pr/43/ai-categories/': { json: { available: true, suggestions: {
        100: {
          category: 'IT Equipment', confidence: 'medium', reason: 'Computer hardware.',
          alternative_category: 'Janitorial Services', alternative_reason: 'Unlikely.',
        },
        // Not a known category: no link is shown for it.
        101: {
          category: 'Janitorial Services', confidence: 'high', reason: 'Cleaning tool.',
          alternative_category: 'Spaceships', alternative_reason: 'Invented.',
        },
      } } },
    })
    const { user } = renderAt('/admin')
    await openAssignCategories(user)

    const alsoFits = await screen.findByRole('button', { name: 'Also fits: use Janitorial Services for item 1' })
    expect(alsoFits).toHaveTextContent('Also fits: Janitorial Services')
    expect(screen.queryByText(/Also fits: Spaceships/)).not.toBeInTheDocument()

    await user.click(alsoFits)
    expect(screen.getByRole('combobox', { name: 'Category for item 1' })).toHaveValue('Janitorial Services')
    expect(alsoFits).toBeDisabled()
  })

  const relatedRoutes = {
    ...routes,
    'GET /api/pr/list/': { json: [{ ...numberedPr, category: '' }] },
    'GET /api/categories/': { json: [
      { id: 1, name: 'Audio and Visual Equipment' },
      { id: 2, name: 'Photographic Equipment' },
      { id: 3, name: 'IT Equipment' },
      { id: 4, name: 'Janitorial Services' },
    ] },
    'GET /api/categories/related/': { json: { groups: [['Audio and Visual Equipment', 'Photographic Equipment']] } },
    'GET /api/pr/43/items/': { json: [
      { id: 100, item_description: 'Projector', quantity: 1, unit_cost: 30000, category: 'Audio and Visual Equipment' },
      { id: 101, item_description: 'Digital camera', quantity: 1, unit_cost: 40000, category: '' },
      { id: 102, item_description: 'Laptop', quantity: 1, unit_cost: 50000, category: 'IT Equipment' },
    ] },
    'POST /api/pr/43/items/categories/': { json: { ok: true } },
  }

  it('offers to keep related categories together and changes only the related items', async () => {
    signIn(adminUser)
    const api = installApi({
      ...relatedRoutes,
      // The camera counts under its AI suggestion until a category is chosen.
      'GET /api/pr/43/ai-categories/': { json: { available: true, suggestions: {
        101: { category: 'Photographic Equipment', confidence: 'high', reason: 'A camera.' },
        102: { category: 'IT Equipment', confidence: 'high', reason: 'A laptop.' },
      } } },
    })
    const { user } = renderAt('/admin')
    await openAssignCategories(user)

    const notice = await screen.findByRole('region', { name: 'Related categories' })
    expect(notice).toHaveTextContent(
      'These items fall under 2 related categories (Audio and Visual Equipment, Photographic Equipment). '
      + 'Keeping them under one category lets you send a single RFQ.',
    )
    expect(within(notice).getAllByRole('button').map((button) => button.textContent)).toEqual([
      'Use Audio and Visual Equipment for all',
      'Use Photographic Equipment for all',
    ])
    // Nothing is saved by the notice itself.
    expect(api.mutations()).toHaveLength(0)

    await user.click(within(notice).getByRole('button', { name: 'Use Photographic Equipment for all' }))
    expect(screen.getByRole('combobox', { name: 'Category for item 1' })).toHaveValue('Photographic Equipment')
    expect(screen.getByRole('combobox', { name: 'Category for item 2' })).toHaveValue('Photographic Equipment')
    expect(screen.getByRole('combobox', { name: 'Category for item 3' })).toHaveValue('IT Equipment')
    // The related items now share one category, so the notice goes away.
    expect(screen.queryByRole('region', { name: 'Related categories' })).not.toBeInTheDocument()
    expect(api.mutations()).toHaveLength(0)

    await user.click(screen.getByRole('button', { name: /save categories and continue/i }))
    await waitFor(() => expect(api.find('POST', '/api/pr/43/items/categories/')).toHaveLength(1))
    expect(api.find('POST', '/api/pr/43/items/categories/')[0].body).toEqual({
      assignments: [
        { item_id: 100, category: 'Photographic Equipment' },
        { item_id: 101, category: 'Photographic Equipment' },
        { item_id: 102, category: 'IT Equipment' },
      ],
    })
  })

  it('shows no keep-together notice when the categories are not related', async () => {
    signIn(adminUser)
    installApi({
      ...relatedRoutes,
      'GET /api/pr/43/ai-categories/': { json: { available: true, suggestions: {
        101: { category: 'Janitorial Services', confidence: 'low', reason: 'Guess.' },
      } } },
    })
    const { user } = renderAt('/admin')
    await openAssignCategories(user)

    // Audio and Visual Equipment, Janitorial Services and IT Equipment are not a related group.
    await screen.findByRole('button', { name: 'Use suggested category Janitorial Services for item 2' })
    expect(screen.queryByRole('region', { name: 'Related categories' })).not.toBeInTheDocument()
  })

  it('a failed AI request shows the same fallback message', async () => {
    signIn(adminUser)
    installApi({ ...aiRoutes, 'GET /api/pr/43/ai-categories/': { status: 500, json: {} } })
    const { user } = renderAt('/admin')
    await openAssignCategories(user)

    expect(await screen.findByText('Suggestions are unavailable right now. Please assign categories manually.')).toBeInTheDocument()
  })

  it('possible contract splitting asks for a justification before the RFQ is issued', async () => {
    const splitting = {
      mode: 'Small Value Procurement', office_section: 'ICT Office', category: 'IT Equipment', year: 2026,
      ceiling: 2000000, combined_total: 2400000, advise_competitive_bidding: false,
      this_pr: { pr_id: 43, pr_no: '2026-11-001', amount: 900000 },
      related: [{ pr_id: 40, pr_no: '2026-10-007', amount: 1500000, issued_at: '2026-10-20T08:00:00Z', rfq_no: 'RFQ-2026-10-007:01' }],
    }
    const justification = 'Separate request: the second laboratory was approved mid-year.'
    signIn(adminUser)
    const api = installApi({
      ...routes,
      'PATCH /api/pr/43/rfq/': ({ body }) => (body.splitting_justification
        ? { json: { ...savedRfq(body, 'sent'), splitting_review: { justification: body.splitting_justification, justified_by: 'bac', justified_at: '2026-11-19T08:00:00Z', check: splitting } } }
        : { status: 409, json: { success: false, code: 'possible_contract_splitting', message: 'Possible contract splitting: 1 other Purchase Request from ICT Office for IT Equipment was already issued under Small Value Procurement in 2026.', min_justification_length: 20, splitting } }),
    })
    const { user } = renderAt('/admin')
    await openMatching(user)
    await user.click(screen.getByRole('button', { name: /request quotation/i }))
    await screen.findByRole('heading', { name: /email to vendor/i })
    await user.type(document.querySelector('input[list="procurement-mode-options"]'), 'Small Value Procurement')
    await user.click(screen.getByRole('button', { name: /^save rfq/i }))
    await waitFor(() => expect(api.find('POST', '/api/pr/43/rfq/')).toHaveLength(1))

    await user.click(await screen.findByRole('button', { name: /send rfq to vendor/i }))
    await acceptConfirmation(user)

    // Refused: the warning lists the related PR and the combined total.
    const dialog = await screen.findByRole('alertdialog', { name: /possible contract splitting/i })
    expect(dialog).toHaveTextContent('2026-10-007')
    expect(dialog).toHaveTextContent('₱2,400,000.00')
    expect(api.find('PATCH', '/api/pr/43/rfq/')).toHaveLength(1)

    // Too short: refused in the form, nothing sent.
    const field = within(dialog).getByLabelText(/justification/i)
    await user.type(field, 'short')
    await user.click(within(dialog).getByRole('button', { name: /issue with justification/i }))
    expect(within(dialog).getByText('Enter at least 20 characters (5 so far).')).toBeInTheDocument()
    expect(field).toHaveAttribute('aria-invalid', 'true')
    expect(api.find('PATCH', '/api/pr/43/rfq/')).toHaveLength(1)

    await user.clear(field)
    await user.type(field, justification)
    await user.click(within(dialog).getByRole('button', { name: /issue with justification/i }))

    await waitFor(() => expect(api.find('PATCH', '/api/pr/43/rfq/')).toHaveLength(2))
    expect(api.find('PATCH', '/api/pr/43/rfq/')[1].body).toMatchObject({ send: true, splitting_justification: justification })
    // The record shows who justified it.
    expect(await screen.findByText(/issued despite possible contract splitting/i)).toBeInTheDocument()
    expect(screen.getByText(justification)).toBeInTheDocument()
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  })
})
