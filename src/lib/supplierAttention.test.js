import { describe, expect, it } from 'vitest'
import {
  activeFilterCount, attentionItems, countSupplierViews, needsAttention, rowDecision, supplierStatusPill, supplierSubtitle,
} from './supplierAttention'

describe('attention items', () => {
  it('uses the server items as given', () => {
    const attention = [{ code: 'expired', level: 'danger', message: 'x' }]
    expect(attentionItems({ attention })).toBe(attention)
  })

  it('reads an older row (no `attention`) in the same priority order', () => {
    const row = {
      status: 'Pending Review', new_change_count: 1,
      document_flags: [
        { code: 'no_validity_date', message: 'No validity date recorded: Business Permit' },
        { code: 'expiring_soon', message: 'Expiring soon: Tax Clearance' },
        { code: 'expired', message: "Expired: Mayor's Permit" },
      ],
    }
    expect(attentionItems(row).map((item) => item.code)).toEqual(['expired', 'to_verify', 'profile_change', 'expiring_soon', 'no_validity_date'])
    expect(attentionItems({ ...row, is_deleted: true })).toEqual([])
  })

  it('does not count a missing validity date as needing attention', () => {
    expect(needsAttention({ attention: [{ code: 'no_validity_date', level: 'muted', message: '' }] })).toBe(false)
    expect(needsAttention({ attention: [{ code: 'expiring_soon', level: 'warning', message: '' }] })).toBe(true)
  })

  it('counts every view from the loaded rows', () => {
    const counts = countSupplierViews([
      { status: 'Pending Review', attention: [{ code: 'to_verify', count: 3 }] },
      { status: 'Pending Review', attention: [{ code: 'to_verify', count: 0 }] },
      { status: 'Approved', attention: [{ code: 'expired' }, { code: 'profile_change' }] },
      { status: 'Approved', attention: [] },
      { status: 'Pending Review', is_deleted: true, attention: [] },
    ])
    expect(counts).toEqual({ attention: 3, pending: 2, to_verify: 1, expired: 1, expiring: 0, profile_change: 1, all: 5 })
  })
})

describe('row labels and menu rules', () => {
  it('shows one pill, the account state first', () => {
    expect(supplierStatusPill({ status: 'Approved', is_deleted: true }).label).toBe('Deleted')
    expect(supplierStatusPill({ status: 'Approved', is_active: false }).label).toBe('Deactivated')
    expect(supplierStatusPill({ status: 'For Compliance' }).label).toBe('For compliance')
    expect(supplierStatusPill({}).label).toBe('Pending review')
  })

  it('lists two categories and how many more', () => {
    expect(supplierSubtitle({ business_type: 'Sole Proprietorship', categories: ['A', 'B', 'C'] })).toBe('Sole Proprietorship · A, B +1 more')
    expect(supplierSubtitle({ business_type: 'Corporation', categories: [] })).toBe('Corporation')
  })

  it('offers a decision only on undecided, active, not deleted registrations', () => {
    const decision = { can_approve: true, can_reject: false, reasons: { reject: 'Reject a document first.' } }
    expect(rowDecision({ status: 'Pending Review', decision })).toEqual({ approve: '', reject: 'Reject a document first.' })
    expect(rowDecision({ status: 'Approved', decision })).toBeNull()
    expect(rowDecision({ status: 'Pending Review', is_deleted: true, decision })).toBeNull()
    expect(rowDecision({ status: 'Pending Review', is_active: false, decision })).toBeNull()
  })

  it('counts the More filters in use', () => {
    const none = { status: 'all', source: 'all', dateRange: { from: '', to: '' }, showDeleted: false, sort: null }
    expect(activeFilterCount(none)).toBe(0)
    expect(activeFilterCount({ ...none, dateRange: { from: '2026-01-01', to: '2026-02-01' }, sort: { key: 'name' } })).toBe(2)
  })
})
