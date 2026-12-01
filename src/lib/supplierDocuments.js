// Documents a supplier must upload to register. This is the one frontend copy of
// the list: the registration form, the How it works page and the FAQ all read
// from it. Keys and requirements mirror REQUIRED_UPLOAD_KEYS and
// BUSINESS_DOCUMENT_KEYS in backend/api/supplier_registration.py.

export const SUPPLIER_REQUIRED_DOCUMENTS = [
  { key: 'mayor_permit', label: "Mayor's Permit", hint: 'Current-year permit from your city or municipality' },
  { key: 'business_permit', label: 'Business Permit', hint: 'Valid business permit for the current year' },
  { key: 'philgeps_registration', label: 'PhilGEPS Registration', hint: 'PhilGEPS Certificate of Registration' },
  { key: 'bir_registration', label: 'BIR Registration', hint: 'BIR Certificate of Registration (Form 2303)' },
  { key: 'tax_clearance', label: 'Tax Clearance', hint: 'Valid tax clearance issued by the BIR' },
]

// The one extra document that depends on the business type. "Others" needs none.
export const BUSINESS_TYPE_DOCUMENTS = {
  'Sole Proprietorship': { key: 'dti_registration', label: 'DTI Registration', hint: 'DTI Business Name Registration certificate' },
  'Corporation': { key: 'sec_registration', label: 'SEC Registration', hint: 'SEC Certificate of Incorporation' },
  'Partnership': { key: 'sec_registration', label: 'SEC Registration', hint: 'SEC Certificate of Registration' },
  'Cooperative': { key: 'cda_registration', label: 'CDA Registration', hint: 'CDA Certificate of Registration' },
  'Others': null,
}

export function getBusinessTypeDocument(businessType) {
  return BUSINESS_TYPE_DOCUMENTS[businessType] || null
}

// Every document a supplier of this business type must upload, in form order.
export function getRequiredSupplierDocuments(businessType) {
  const businessDoc = getBusinessTypeDocument(businessType)
  return businessDoc ? [...SUPPLIER_REQUIRED_DOCUMENTS, businessDoc] : SUPPLIER_REQUIRED_DOCUMENTS
}

// How the business-type rule reads in public copy (process page and FAQ).
export const BUSINESS_TYPE_DOCUMENT_RULE =
  'DTI Registration for a sole proprietorship, SEC Registration for a corporation or partnership, or CDA Registration for a cooperative'

// Extra supporting documents a supplier may attach; the backend enforces the
// same cap (MAX_OTHER_ELIGIBILITY_FILES in supplier_registration.py).
export const MAX_OTHER_ELIGIBILITY_FILES = 10
