import os
import re
import uuid
from pathlib import Path
from typing import Dict, List, Optional

from django.conf import settings

from . import file_store

REQUIRED_DOCUMENTS = {
    'mayor_permit': "Mayor's Permit",
    'business_permit': 'Business Permit',
    'philgeps_registration': 'PhilGEPS Registration',
    'bir_registration': 'BIR Registration',
    'tax_clearance': 'Tax Clearance',
    'dti_registration': 'DTI Registration',
    'sec_registration': 'SEC Registration',
    'cda_registration': 'CDA Registration',
}

REQUIRED_UPLOAD_KEYS = [
    'mayor_permit',
    'business_permit',
    'philgeps_registration',
    'bir_registration',
    'tax_clearance',
]

# Optional keys may carry several files each (repeat the form field).
OPTIONAL_UPLOAD_KEYS = ['other_eligibility']
MAX_OTHER_ELIGIBILITY_FILES = 10
BUSINESS_DOCUMENT_KEYS = {
    'Sole Proprietorship': 'dti_registration',
    'Corporation': 'sec_registration',
    'Partnership': 'sec_registration',
    'Cooperative': 'cda_registration',
    'Others': None,
}

MAX_UPLOAD_SIZE = 10 * 1024 * 1024
ALLOWED_EXTENSIONS = {'.pdf', '.jpg', '.jpeg', '.png'}
ALLOWED_MIME_TYPES = {'application/pdf', 'image/jpeg', 'image/png'}


def sanitize_text(value: object) -> str:
    if value is None:
        return ''
    return re.sub(r'\s+', ' ', str(value)).strip()


def clean_product_lines(value: object) -> str:
    """Products/services as one entry per line: each line trimmed with single
    spaces, blank lines dropped. Older single-line text stays as it was."""
    if value is None:
        return ''
    lines = (re.sub(r'\s+', ' ', line).strip() for line in str(value).splitlines())
    return '\n'.join(line for line in lines if line)


def get_required_business_document_key(business_type: str) -> Optional[str]:
    return BUSINESS_DOCUMENT_KEYS.get(sanitize_text(business_type), None)


def is_supported_file(file_obj) -> bool:
    """Backwards-compatible boolean check, delegating to the shared validator."""
    from .file_validation import UploadKind, FileValidationError, validate_upload

    if not file_obj:
        return False
    try:
        validate_upload(file_obj, UploadKind.SUPPLIER_REQUIREMENT)
    except FileValidationError:
        return False
    return True


def is_valid_phone_number(value: str) -> bool:
    """Accept local (0917 123 4567) and international (+63 917 123 4567,
    +1 415 555 0123) numbers: digits with optional leading "+", spaces,
    hyphens or brackets, and 7-15 digits in all (the E.164 maximum)."""
    if not value or not re.fullmatch(r'\+?[0-9][0-9\s\-()]*', value):
        return False
    return 7 <= len(re.sub(r'\D', '', value)) <= 15


def validate_supplier_payload(payload: Dict[str, object], files: Dict[str, object], categories: List[str]) -> List[str]:
    errors: List[str] = []
    company_name = sanitize_text(payload.get('companyName'))
    business_type = sanitize_text(payload.get('businessType')) or 'Sole Proprietorship'
    business_address = sanitize_text(payload.get('businessAddress'))
    contact_person = sanitize_text(payload.get('contactPerson'))
    contact_number = sanitize_text(payload.get('contactNumber'))
    email = sanitize_text(payload.get('email'))
    products_services = clean_product_lines(payload.get('productsServices'))
    category_values = [sanitize_text(item) for item in (payload.get('categories') or []) if sanitize_text(item)]

    if not company_name:
        errors.append('Company Name is required')
    if not business_address:
        errors.append('Business Address is required')
    if not contact_person:
        errors.append('Contact Person is required')
    if not is_valid_phone_number(contact_number):
        errors.append('Phone number must be valid')
    if not email or not re.fullmatch(r'^[^@\s]+@[^@\s]+\.[^@\s]+$', email):
        errors.append('Email address must be valid')
    if not products_services:
        errors.append('Products or services description is required')
    if not category_values:
        errors.append('At least one category must be selected')

    business_document_key = get_required_business_document_key(business_type)
    if business_document_key and not files.get(business_document_key):
        errors.append(f'{REQUIRED_DOCUMENTS.get(business_document_key, "Required document")} is required')

    for key in REQUIRED_UPLOAD_KEYS:
        if not files.get(key):
            errors.append(f'{REQUIRED_DOCUMENTS.get(key, key)} is required')

    other_files = files.get('other_eligibility') or []
    if isinstance(other_files, list) and len(other_files) > MAX_OTHER_ELIGIBILITY_FILES:
        errors.append(f'You can attach up to {MAX_OTHER_ELIGIBILITY_FILES} other eligibility documents')

    from .file_validation import UploadKind, FileValidationError, validate_upload

    for key, file_obj in files.items():
        candidates = file_obj if isinstance(file_obj, list) else [file_obj]
        for item in candidates:
            if item is None:
                continue
            label = REQUIRED_DOCUMENTS.get(key) or getattr(item, 'name', None) or key
            try:
                validate_upload(item, UploadKind.SUPPLIER_REQUIREMENT, field=label)
            except FileValidationError as exc:
                errors.append(exc.message)

    return errors


def _save_supplier_upload(uploaded_file) -> str:
    upload_dir = Path(settings.BASE_DIR) / 'uploads'
    upload_dir.mkdir(parents=True, exist_ok=True)

    original_name = Path(getattr(uploaded_file, 'name', 'upload.bin') or 'upload.bin').name
    safe_name = f"{uuid.uuid4().hex}_{original_name}"
    safe_name = re.sub(r'[^A-Za-z0-9._-]+', '_', safe_name)
    destination = upload_dir / safe_name

    with destination.open('wb') as handle:
        for chunk in uploaded_file.chunks():
            handle.write(chunk)
    file_store.push(destination)

    return safe_name


def build_supplier_registration_context() -> Dict[str, object]:
    return {
        'required_documents': REQUIRED_DOCUMENTS,
        'required_upload_keys': REQUIRED_UPLOAD_KEYS,
        'business_document_keys': BUSINESS_DOCUMENT_KEYS,
        'max_upload_size': MAX_UPLOAD_SIZE,
        'allowed_extensions': sorted(ALLOWED_EXTENSIONS),
    }
