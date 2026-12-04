"""The details a supplier declares for each eligibility document.

One entry per document type: the fields shown beside the upload, how each is
validated, which field(s) identify the document (for the duplicate-number
warning) and whether the document expires. The registration form, the Company
Profile and the BAC review screen all render from this config (served by
``config_payload``), so a field is added or changed here only.
"""
import re
from dataclasses import dataclass
from datetime import date, timedelta
from typing import Callable, Optional

from .supplier_registration import REQUIRED_DOCUMENTS

TEXT = 'text'
DATE = 'date'
MAX_TEXT_LENGTH = 200

# Input formats the frontend enforces while typing (components/DocumentDetails.jsx);
# the validators below enforce the same on the server.
TIN_FORMAT = 'tin'
RDO_FORMAT = 'rdo_code'

# A 9-digit TIN, optionally followed by a 3-digit (older "000") or 5-digit
# (newer "00000") branch code: the same rule as the profile TIN (src/lib/tin.js).
TIN_LENGTHS = (9, 12, 14)
# "123-456-789-00000": 14 digits and 3 separators.
TIN_MAX_LENGTH = 17
RDO_MAX_LENGTH = 4


def _tin_problem(value):
    digits = re.sub(r'[\s-]', '', value)
    if not digits.isdigit() or len(digits) not in TIN_LENGTHS:
        return 'Enter a 9-digit TIN, with an optional 3- or 5-digit branch code, e.g. 123-456-789-000.'
    return ''


def _rdo_problem(value):
    if not re.fullmatch(r'[0-9]{2,3}[A-Za-z]?', value.strip()):
        return 'Enter the RDO code as on the form, e.g. 081 or 083A.'
    return ''


@dataclass(frozen=True)
class Field:
    key: str
    label: str
    type: str = TEXT
    required: bool = True
    validator: Optional[Callable[[str], str]] = None
    hint: str = ''
    # Most characters a text field takes; the input stops accepting more.
    max_length: int = MAX_TEXT_LENGTH
    # How the input filters what is typed: '' (free text), TIN_FORMAT or RDO_FORMAT.
    format: str = ''


@dataclass(frozen=True)
class DocumentSpec:
    fields: tuple
    # Fields that together identify the document, for the duplicate warning.
    identifier: tuple = ()
    # Short name of the identifier in warnings: "PhilGEPS no. 12345 ...".
    identifier_label: str = ''
    expires: bool = True
    # A required name that should match the company name.
    has_registered_name: bool = False


def _permit():
    return DocumentSpec(
        fields=(
            Field('permit_no', 'Permit no.'),
            Field('issuing_lgu', 'Issuing LGU', hint='City or municipality that issued the permit'),
            Field('date_issued', 'Date issued', DATE),
            Field('valid_until', 'Valid until', DATE),
        ),
        identifier=('permit_no', 'issuing_lgu'),
        identifier_label='Permit no.',
    )


DOCUMENT_SPECS = {
    'mayor_permit': _permit(),
    'business_permit': _permit(),
    'philgeps_registration': DocumentSpec(
        fields=(
            Field('registration_no', 'PhilGEPS registration no.'),
            Field('valid_until', 'Valid until', DATE),
        ),
        identifier=('registration_no',),
        identifier_label='PhilGEPS no.',
    ),
    'bir_registration': DocumentSpec(
        fields=(
            Field('tin', 'TIN', validator=_tin_problem, hint='e.g. 123-456-789-000',
                  max_length=TIN_MAX_LENGTH, format=TIN_FORMAT),
            Field('rdo_code', 'RDO code', validator=_rdo_problem, hint='e.g. 081 or 083A',
                  max_length=RDO_MAX_LENGTH, format=RDO_FORMAT),
            Field('registered_name', 'Registered name'),
            Field('date_registered', 'Date registered', DATE),
        ),
        identifier=('tin',),
        identifier_label='TIN',
        expires=False,
        has_registered_name=True,
    ),
    'tax_clearance': DocumentSpec(
        fields=(
            Field('reference_no', 'Reference no.'),
            Field('date_issued', 'Date issued', DATE),
            Field('valid_until', 'Valid until', DATE),
        ),
        identifier=('reference_no',),
        identifier_label='Tax clearance no.',
    ),
    'dti_registration': DocumentSpec(
        fields=(
            Field('registration_no', 'DTI registration no.'),
            Field('registered_name', 'Registered business name'),
            Field('date_registered', 'Date registered', DATE),
            Field('valid_until', 'Valid until', DATE),
        ),
        identifier=('registration_no',),
        identifier_label='DTI no.',
        has_registered_name=True,
    ),
    'sec_registration': DocumentSpec(
        fields=(
            Field('registration_no', 'SEC registration no.'),
            Field('registered_name', 'Registered name'),
            Field('date_registered', 'Date registered', DATE),
        ),
        identifier=('registration_no',),
        identifier_label='SEC no.',
        expires=False,
        has_registered_name=True,
    ),
    'cda_registration': DocumentSpec(
        fields=(
            Field('registration_no', 'CDA registration no.'),
            Field('registered_name', 'Registered name'),
            Field('date_registered', 'Date registered', DATE),
        ),
        identifier=('registration_no',),
        identifier_label='CDA no.',
        expires=False,
        has_registered_name=True,
    ),
    'other_eligibility': DocumentSpec(
        fields=(
            Field('document_title', 'Document title', hint='e.g. ISO 9001 certificate'),
            Field('reference_no', 'Reference no.', required=False),
            Field('valid_until', 'Valid until', DATE, required=False),
        ),
    ),
}

# The date a document's validity is counted from, when it has one.
START_DATE_KEYS = ('date_issued', 'date_registered')
EXPIRING_SOON_DAYS = 30


def spec_for(doc_type):
    return DOCUMENT_SPECS.get(doc_type)


def document_label(doc_type):
    return REQUIRED_DOCUMENTS.get(doc_type) or {
        'other_eligibility': 'Other eligibility document',
        'other_eligibility_requirement': 'Other eligibility document',
    }.get(doc_type, str(doc_type).replace('_', ' ').title())


def field_label(doc_type, key):
    spec = spec_for(doc_type)
    for item in (spec.fields if spec else ()):
        if item.key == key:
            return item.label
    return key.replace('_', ' ').capitalize()


def config_payload():
    """The config as JSON for the frontend."""
    return {
        doc_type: {
            'label': document_label(doc_type),
            'expires': spec.expires,
            'identifier': list(spec.identifier),
            'fields': [
                {
                    'key': f.key, 'label': f.label, 'type': f.type, 'required': f.required, 'hint': f.hint,
                    **({} if f.type == DATE else {'max_length': f.max_length, 'format': f.format}),
                }
                for f in spec.fields
            ],
        }
        for doc_type, spec in DOCUMENT_SPECS.items()
    }


def _parse_date(value):
    try:
        return date.fromisoformat(str(value).strip())
    except (TypeError, ValueError):
        return None


def parse_date(value):
    return _parse_date(value) if value else None


def validate_details(doc_type, raw, today):
    """Check one document's declared details.

    Returns ``(cleaned, errors)``: ``cleaned`` holds only the configured fields
    (trimmed, dates as ISO strings); ``errors`` maps a field key to a message.
    Document types without a config accept anything and store nothing.
    """
    spec = spec_for(doc_type)
    if spec is None:
        return {}, {}
    raw = raw if isinstance(raw, dict) else {}
    label = document_label(doc_type)
    cleaned, errors = {}, {}
    for item in spec.fields:
        value = str(raw.get(item.key) or '').strip()
        if not value:
            if item.required:
                errors[item.key] = f'{label}: {item.label} is required.'
            continue
        if item.type == DATE:
            parsed = _parse_date(value)
            if parsed is None:
                errors[item.key] = f'{label}: {item.label} must be a date.'
                continue
            value = parsed.isoformat()
        else:
            if len(value) > item.max_length:
                errors[item.key] = f'{label}: {item.label} must be {item.max_length} characters or fewer.'
                continue
            problem = item.validator(value) if item.validator else ''
            if problem:
                errors[item.key] = f'{label}: {problem}'
                continue
        cleaned[item.key] = value

    start_key = next((key for key in START_DATE_KEYS if key in cleaned), None)
    start = _parse_date(cleaned[start_key]) if start_key else None
    if start and start > today:
        errors[start_key] = f'{label}: {field_label(doc_type, start_key)} cannot be in the future.'
    valid_until = _parse_date(cleaned.get('valid_until')) if cleaned.get('valid_until') else None
    if valid_until and start and valid_until <= start:
        errors['valid_until'] = f'{label}: Valid until must be after the {field_label(doc_type, start_key).lower()}.'
    elif valid_until and valid_until < today:
        errors['valid_until'] = (
            f'This {label} expired on {valid_until.isoformat()}. Upload the renewed document instead.'
        )
    return cleaned, errors


# ─── Comparisons ──────────────────────────────────────────────────────────────

# Only legal-form suffixes are ignored; words such as "Trading" or
# "Enterprises" are part of the name and still compared.
LEGAL_SUFFIXES = {'inc', 'incorporated', 'corp', 'corporation', 'co', 'company', 'ltd', 'limited', 'opc'}


def normalize_name(value):
    words = re.sub(r'[^0-9a-z]+', ' ', str(value or '').lower()).split()
    while words and words[-1] in LEGAL_SUFFIXES:
        words.pop()
    return ' '.join(words)


def normalize_tin(value):
    return re.sub(r'\D', '', str(value or ''))


def format_tin(value):
    """A TIN grouped the way the profile shows it: 123-456-789-000."""
    digits = normalize_tin(value)
    head = [digits[start:start + 3] for start in (0, 3, 6) if digits[start:start + 3]]
    branch = digits[9:]
    return '-'.join(head + ([branch] if branch else []))


def normalize_identifier(value):
    return re.sub(r'[\s-]', '', str(value or '')).upper()


def identifier_key(doc_type, details):
    """The normalized identifier of a document, or None if incomplete."""
    spec = spec_for(doc_type)
    if not spec or not spec.identifier or not details:
        return None
    parts = [normalize_identifier(details.get(key)) for key in spec.identifier]
    return tuple(parts) if all(parts) else None


# Permits from the Mayor's office go by either name; they share numbers.
IDENTIFIER_GROUPS = {'mayor_permit': 'permit', 'business_permit': 'permit'}


def identifier_group(doc_type):
    return IDENTIFIER_GROUPS.get(doc_type, doc_type)


def consistency_warnings(document, supplier):
    """Differences the BAC should look at; they never block the supplier."""
    details = document.details or {}
    warnings = []
    label = document_label(document.doc_type)
    if document.doc_type == 'bir_registration' and details.get('tin') and supplier.tin:
        if normalize_tin(details['tin']) != normalize_tin(supplier.tin):
            warnings.append({
                'code': 'tin_mismatch', 'field': 'tin',
                'message': f'TIN on the {label} ({details["tin"]}) differs from the profile TIN ({supplier.tin}).',
            })
    spec = spec_for(document.doc_type)
    if spec and spec.has_registered_name and details.get('registered_name'):
        if normalize_name(details['registered_name']) != normalize_name(supplier.company_name):
            warnings.append({
                'code': 'name_mismatch', 'field': 'registered_name',
                'message': (f'Registered name on the {label} ("{details["registered_name"]}") differs from '
                            f'the company name ("{supplier.company_name}").'),
            })
    return warnings


def validity_flag(document, today):
    """'expired', 'expiring_soon', 'no_validity_date' or None for one document."""
    spec = spec_for(document.doc_type)
    if not spec or not spec.expires:
        return None
    if document.valid_until is None:
        # Optional validity (other eligibility documents) is never flagged as missing.
        required = any(f.key == 'valid_until' and f.required for f in spec.fields)
        return 'no_validity_date' if required else None
    if document.valid_until < today:
        return 'expired'
    if document.valid_until <= today + timedelta(days=EXPIRING_SOON_DAYS):
        return 'expiring_soon'
    return None
