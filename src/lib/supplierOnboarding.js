// Labels for suppliers the BAC adds itself (encoded or imported) and their
// invitations. Values mirror Supplier.SOURCE_CHOICES and
// supplier_onboarding.invitation_summary in the backend.
import { BUSINESS_TYPE_DOCUMENTS } from './supplierDocuments'

export const BUSINESS_TYPES = Object.keys(BUSINESS_TYPE_DOCUMENTS)

export const SUPPLIER_SOURCE_LABELS = {
  self_registered: 'Self-registered',
  bac_encoded: 'Encoded by BAC',
  bac_imported: 'Imported by BAC',
}

export const INVITATION_STATUS_META = {
  pending: { label: 'Invitation pending', className: 'status-review' },
  accepted: { label: 'Invitation accepted', className: 'tone-success' },
  expired: { label: 'Invitation expired', className: 'tone-danger' },
}
