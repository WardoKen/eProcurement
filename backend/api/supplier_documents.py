"""Supplier documents as the API shows them, plus the BAC's field checks.

``document_payload`` is what the Company Profile and the BAC review screen
read for each document: the declared details, the validity flag, the BAC's
field-by-field checks and (for the BAC only) the warnings: TIN or name
differing from the profile, and the same document number used by another
supplier. Warnings never block anyone.
"""
import json

from . import document_fields
from .document_fields import document_label, identifier_group, identifier_key, spec_for
from .models import SupplierDocument

CHECK_MATCH = 'match'
CHECK_MISMATCH = 'mismatch'
CHECK_RESULTS = (CHECK_MATCH, CHECK_MISMATCH)
MAX_NOTE_LENGTH = 500


def parse_details_field(raw):
    """A JSON object posted as a form field; {} when absent or malformed."""
    if not raw:
        return {}
    try:
        value = json.loads(raw) if isinstance(raw, str) else raw
    except (TypeError, ValueError):
        return None
    return value if isinstance(value, (dict, list)) else None


def apply_details(document, cleaned):
    document.details = cleaned
    document.valid_until = document_fields.parse_date(cleaned.get('valid_until'))


def _display_identifier(doc_type, details):
    spec = spec_for(doc_type)
    values = [str(details.get(key) or '').strip() for key in spec.identifier]
    if len(values) == 2:
        return f'{values[0]} ({values[1]})'
    return values[0]


def duplicate_warnings(document):
    """Other suppliers' current documents with the same identifier."""
    key = identifier_key(document.doc_type, document.details)
    if key is None:
        return []
    group = identifier_group(document.doc_type)
    types = [doc_type for doc_type in document_fields.DOCUMENT_SPECS if identifier_group(doc_type) == group]
    others = (
        SupplierDocument.objects
        .filter(doc_type__in=types, superseded_by__isnull=True, supplier__is_deleted=False)
        .exclude(supplier_id=document.supplier_id)
        .select_related('supplier')
        .order_by('supplier__company_name')
    )
    spec = spec_for(document.doc_type)
    shown = _display_identifier(document.doc_type, document.details)
    warnings, seen = [], set()
    for other in others:
        if other.supplier_id in seen or identifier_key(other.doc_type, other.details) != key:
            continue
        seen.add(other.supplier_id)
        warnings.append({
            'code': 'possible_duplicate',
            'field': spec.identifier[0],
            'message': f'{spec.identifier_label} {shown} is also used by {other.supplier.company_name}',
            'other_supplier_id': other.supplier_id,
            'other_supplier_name': other.supplier.company_name,
        })
    return warnings


def document_payload(document, request, *, for_admin, on_date):
    spec = spec_for(document.doc_type)
    payload = {
        'id': document.id,
        'doc_type': document.doc_type,
        'document_label': document_label(document.doc_type),
        'original_name': document.original_name,
        'filename': document.filename,
        'verification_status': document.verification_status,
        'uploaded_at': document.uploaded_at.isoformat(),
        'file_url': request.build_absolute_uri(f'/uploads/{document.filename}'),
        # Replaced by a later upload of the same document; kept for the record.
        'superseded': document.superseded_by_id is not None,
        'superseded_at': document.superseded_at.isoformat() if document.superseded_at else None,
        'replaced_by': document.superseded_by_id,
        'details': document.details or {},
        'has_details': bool(document.details),
        # Uploaded before details were asked for (decision B).
        'details_required': spec is not None,
        'valid_until': document.valid_until.isoformat() if document.valid_until else None,
        'validity_flag': document_fields.validity_flag(document, on_date),
        'expires': bool(spec and spec.expires),
    }
    if for_admin:
        payload['field_checks'] = document.field_checks or {}
        payload['warnings'] = (
            document_fields.consistency_warnings(document, document.supplier) + duplicate_warnings(document)
            if document.details else []
        )
    return payload


def checked_fields(document):
    """The declared fields the BAC must compare before verifying."""
    spec = spec_for(document.doc_type)
    if spec is None or not document.details:
        return []
    return [item.key for item in spec.fields if str(document.details.get(item.key) or '').strip()]


def unmatched_fields(document, field_checks):
    return [key for key in checked_fields(document)
            if (field_checks.get(key) or {}).get('result') != CHECK_MATCH]


def read_review(document, raw, today):
    """Validate the BAC's review of one document: field checks and a
    corrected validity date. Returns ``(review, error)``."""
    if not isinstance(raw, dict):
        return None, 'Invalid document review.'
    allowed = set(checked_fields(document))
    checks = {}
    for key, check in (raw.get('field_checks') or {}).items():
        if key not in allowed or not isinstance(check, dict):
            continue
        result = str(check.get('result') or '').strip().lower()
        if not result:
            # The BAC took back a "Doesn't match": the field is unchecked again.
            checks[key] = None
            continue
        if result not in CHECK_RESULTS:
            continue
        note = str(check.get('note') or '').strip()
        if len(note) > MAX_NOTE_LENGTH:
            return None, f'Notes must be {MAX_NOTE_LENGTH} characters or fewer.'
        checks[key] = {'result': result, 'note': note}

    corrected = None
    if raw.get('valid_until'):
        corrected = document_fields.parse_date(raw.get('valid_until'))
        if corrected is None:
            return None, f'Enter the corrected validity date of the {document_label(document.doc_type)} as a date.'
    return {'field_checks': checks, 'valid_until': corrected}, None


def merged_checks(document, review, actor_name, now):
    """The document's field checks after this review; unchanged entries keep
    who checked them and when."""
    merged = dict(document.field_checks or {})
    for key, check in review['field_checks'].items():
        if check is None:
            merged.pop(key, None)
            continue
        previous = merged.get(key) or {}
        if previous.get('result') == check['result'] and previous.get('note', '') == check['note']:
            continue
        merged[key] = {**check, 'checked_by': actor_name, 'checked_at': now.isoformat()}
    corrected = review['valid_until']
    if corrected and corrected != document.valid_until and 'valid_until' in checked_fields(document):
        # The BAC read the date off the file, so the corrected value matches it.
        declared = (document.details or {}).get('valid_until') or '(blank)'
        merged['valid_until'] = {
            'result': CHECK_MATCH,
            'note': f'Corrected by the BAC from {declared} to {corrected.isoformat()}.',
            'checked_by': actor_name, 'checked_at': now.isoformat(),
        }
    return merged


def checks_summary(checks):
    return {key: f"{value.get('result')}{': ' + value['note'] if value.get('note') else ''}"
            for key, value in (checks or {}).items()}

