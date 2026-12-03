"""Whether a supplier's documents make it eligible: the one rule.

Used by supplier matching, RFQ creation, the supplier's opportunities, the
supplier list badges and both dashboards, so they always agree.

For each required document type the newest VERIFIED document counts (a newer
upload still Pending, such as a renewal, never cancels it). A supplier is
ineligible when a required type has no verified document, or when that
document's validity date has passed. Expiry is computed here, at check time;
nothing runs on a schedule and nothing is written. The account status and
RFQs already sent are never touched by it.
"""
from django.utils import timezone

from . import document_fields
from .document_fields import EXPIRING_SOON_DAYS, document_label
from .supplier_registration import REQUIRED_UPLOAD_KEYS, get_required_business_document_key

VERIFIED = 'Verified'
FLAG_MESSAGES = {
    'expired': 'Expired',
    'expiring_soon': 'Expiring soon',
    'no_validity_date': 'No validity date recorded',
}


def today():
    return timezone.localdate()


def required_document_types(supplier):
    required = list(REQUIRED_UPLOAD_KEYS)
    business_key = get_required_business_document_key(supplier.business_type)
    if business_key:
        required.append(business_key)
    return required


def _newest_first(documents):
    return sorted(documents, key=lambda d: (d.uploaded_at, d.id), reverse=True)


def _flag(document, code, required):
    label = document_label(document.doc_type)
    if document.doc_type == 'other_eligibility' and (document.details or {}).get('document_title'):
        label = document.details['document_title']
    valid_until = document.valid_until.isoformat() if document.valid_until else None
    if code == 'expired':
        message = f'Expired: {label} (valid until {valid_until})'
    elif code == 'expiring_soon':
        message = f'Expiring soon: {label} (valid until {valid_until})'
    else:
        message = f'No validity date recorded: {label}'
    return {
        'code': code, 'label': FLAG_MESSAGES[code], 'message': message,
        'doc_type': document.doc_type, 'document_label': label, 'document_id': document.id,
        'valid_until': valid_until, 'required': required,
    }


def document_state(supplier, on_date=None, documents=None):
    """The supplier's document eligibility on ``on_date`` (default: today).

    ``documents`` may be passed (e.g. prefetched); otherwise they are read.
    Deleted documents are never included (the default manager hides them).
    """
    on_date = on_date or today()
    if documents is None:
        documents = list(supplier.documents.all())
    required = required_document_types(supplier)

    verified_by_type = {}
    for document in _newest_first(documents):
        if document.verification_status == VERIFIED:
            verified_by_type.setdefault(document.doc_type, document)

    missing, reasons, flags = [], [], []
    for doc_type in required:
        document = verified_by_type.get(doc_type)
        if document is None:
            missing.append(doc_type)
            reasons.append(f'Missing verified: {document_label(doc_type)}')
            continue
        code = document_fields.validity_flag(document, on_date)
        if code:
            flag = _flag(document, code, required=True)
            flags.append(flag)
            if code == 'expired':
                reasons.append(flag['message'])

    # Optional documents (decision C): their expiry is shown, never excluding.
    for document in documents:
        if document.doc_type == 'other_eligibility' and document.superseded_by_id is None \
                and document.verification_status != 'Rejected':
            code = document_fields.validity_flag(document, on_date)
            if code:
                flags.append(_flag(document, code, required=False))

    expired = [flag for flag in flags if flag['code'] == 'expired' and flag['required']]
    satisfied = len(required) - len(missing) - len(expired)
    return {
        'eligible': not missing and not expired,
        'reasons': reasons,
        'missing_documents': missing,
        'required_documents': required,
        'flags': flags,
        'flag_codes': sorted({flag['code'] for flag in flags}),
        'compliance_percentage': round(satisfied / len(required) * 100) if required else 100,
    }


def ineligible_message(state):
    """The backend error for an RFQ to an ineligible supplier."""
    return 'This supplier is not eligible for new RFQs: ' + '; '.join(state['reasons']) + '.'


def expiring_documents(suppliers, on_date=None, days=EXPIRING_SOON_DAYS):
    """Verified, current documents of the given suppliers that expire within
    ``days`` (or already have), soonest first. Feeds the admin dashboard."""
    on_date = on_date or today()
    rows = []
    for supplier in suppliers:
        state = document_state(supplier, on_date, list(supplier.documents.all()))
        for flag in state['flags']:
            if flag['code'] in ('expired', 'expiring_soon'):
                rows.append({**flag, 'supplier_id': supplier.id, 'company_name': supplier.company_name})
    rows.sort(key=lambda row: (row['valid_until'] or '', row['company_name']))
    return rows

