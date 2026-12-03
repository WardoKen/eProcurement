"""Suppliers the BAC Secretariat adds itself, from what it knows on PhilGEPS.

The BAC encodes one supplier at a time or imports a CSV. Either way the
supplier is created as ``Pending Review`` with no documents and no login, and
is emailed a one-time invitation to claim the account (choose a username and
password). After signing in, the supplier completes the Company Profile and
uploads the required documents; the BAC verifies them and approves the
account exactly as for a self-registered supplier. Nothing here marks a
document verified or approves anyone, so supplier matching (Approved with all
required documents Verified) is unaffected.

Self-registration (``views.supplier_register``) does not use this module.
"""
import csv
import hashlib
import io
import logging
import re
import secrets
from datetime import timedelta

from django.conf import settings
from django.core.mail import EmailMessage
from django.db import transaction
from django.utils import timezone

from . import audit
from .mail import send_with_retry
from .models import AuditLog, Category, Supplier, SupplierCategory, SupplierChangeLog, SupplierInvitation, User
from .supplier_registration import (
    BUSINESS_DOCUMENT_KEYS, REQUIRED_DOCUMENTS, REQUIRED_UPLOAD_KEYS,
    get_required_business_document_key, sanitize_text,
)

logger = logging.getLogger(__name__)

INVITATION_TTL = timedelta(days=7)
MAX_IMPORT_ROWS = 500
# 500 rows of supplier details fit comfortably; this only stops a wrong file.
MAX_IMPORT_BYTES = 2 * 1024 * 1024

# CSV template columns, in order. Also the field names of the encode form.
IMPORT_COLUMNS = [
    'company_name', 'email', 'contact_person', 'contact_phone', 'business_type',
    'tin', 'philgeps_no', 'business_address', 'goods_services', 'categories',
]
REQUIRED_COLUMNS = ['company_name', 'email', 'business_type', 'categories']
FIELD_LABELS = {
    'company_name': 'Company name',
    'email': 'Email',
    'contact_person': 'Contact person',
    'contact_phone': 'Contact phone',
    'business_type': 'Business type',
    'tin': 'TIN',
    'philgeps_no': 'PhilGEPS number',
    'business_address': 'Business address',
    'goods_services': 'Goods/services',
    'categories': 'Categories',
}
# Column limits of the Supplier model.
MAX_LENGTHS = {'company_name': 255, 'email': 255, 'contact_person': 255, 'contact_phone': 50, 'tin': 100, 'philgeps_no': 100}
BUSINESS_TYPES = list(BUSINESS_DOCUMENT_KEYS)
EMAIL_PATTERN = re.compile(r'^[^@\s]+@[^@\s]+\.[^@\s]+$')
MIN_PASSWORD_LENGTH = 8

FOOTER = 'This is an automated notification from eProcure. Please do not reply to this email.'


class ImportFileError(Exception):
    """The uploaded file cannot be read as an import at all (not row errors)."""


# ── Validation ────────────────────────────────────────────────────────────


def _key(value):
    """Case-, space- and hyphen-insensitive form used to compare identifiers."""
    return re.sub(r'[\s\-]+', '', str(value or '')).lower()


def _name_key(value):
    return ' '.join(str(value or '').split()).lower()


def active_categories_by_key():
    return {_name_key(category.name): category for category in Category.objects.filter(is_active=True)}


def split_categories(value):
    """Category names from a list, or from CSV text separated by ";"."""
    parts = value if isinstance(value, (list, tuple)) else str(value or '').split(';')
    names = []
    for part in parts:
        name = sanitize_text(part)
        if name and _name_key(name) not in {_name_key(n) for n in names}:
            names.append(name)
    return names


class DuplicateIndex:
    """Existing suppliers by normalised email, TIN and PhilGEPS number, plus
    the rows already accepted from the same file."""

    FIELDS = (('email', 'email'), ('tin', 'TIN'), ('philgeps_no', 'PhilGEPS number'))

    def __init__(self):
        self.existing = {field: {} for field, _ in self.FIELDS}
        # Deleted suppliers count too: restore one instead of adding it twice.
        for supplier in Supplier.all_objects.only('id', 'company_name', 'email', 'tin', 'philgeps_no', 'is_deleted'):
            for field, _ in self.FIELDS:
                key = _key(getattr(supplier, field))
                if key:
                    self.existing[field].setdefault(key, supplier)
        self.in_file = {field: {} for field, _ in self.FIELDS}

    def errors_for(self, cleaned, row_number=None):
        errors = []
        for field, label in self.FIELDS:
            key = _key(cleaned.get(field))
            if not key:
                continue
            match = self.existing[field].get(key)
            if match is not None:
                deleted = ' (deleted - restore it instead)' if match.is_deleted else ''
                errors.append((field, f'Same {label} as existing supplier "{match.company_name}" (#{match.id}){deleted}.'))
            elif row_number is not None and key in self.in_file[field]:
                errors.append((field, f'Same {label} as row {self.in_file[field][key]} of this file.'))
        return errors

    def remember(self, cleaned, row_number):
        for field, _ in self.FIELDS:
            key = _key(cleaned.get(field))
            if key:
                self.in_file[field].setdefault(key, row_number)


def clean_supplier_data(data, categories_by_key):
    """Validate one supplier (a form submission or a CSV row).

    Returns ``(cleaned, errors)``; ``errors`` is a list of ``(field, message)``.
    Duplicates are checked separately (``DuplicateIndex``).
    """
    cleaned = {field: sanitize_text(data.get(field)) for field in IMPORT_COLUMNS if field != 'categories'}
    cleaned['email'] = cleaned['email'].lower()
    errors = []

    for field in ('company_name', 'email', 'business_type'):
        if not cleaned[field]:
            errors.append((field, f'{FIELD_LABELS[field]} is required.'))
    if cleaned['email'] and not EMAIL_PATTERN.fullmatch(cleaned['email']):
        errors.append(('email', f'"{cleaned["email"]}" is not a valid email address.'))
    if cleaned['business_type']:
        canonical = next((name for name in BUSINESS_TYPES if name.lower() == cleaned['business_type'].lower()), None)
        if canonical:
            cleaned['business_type'] = canonical
        else:
            errors.append(('business_type', f'Unknown business type "{cleaned["business_type"]}". Use one of: {", ".join(BUSINESS_TYPES)}.'))
    for field, limit in MAX_LENGTHS.items():
        if len(cleaned[field]) > limit:
            errors.append((field, f'{FIELD_LABELS[field]} is too long (at most {limit} characters).'))

    category_names = split_categories(data.get('categories'))
    matched, unknown = [], []
    for name in category_names:
        category = categories_by_key.get(_name_key(name))
        if category is None:
            unknown.append(name)
        elif category not in matched:
            matched.append(category)
    if unknown:
        errors.append(('categories', 'Unknown category: ' + ', '.join(f'"{name}"' for name in unknown) + '.'))
    elif not matched:
        errors.append(('categories', 'At least one category is required.'))
    cleaned['categories'] = matched
    return cleaned, errors


# ── Creating suppliers ────────────────────────────────────────────────────


def _log(supplier, event_type, note, *, by_user=None, by_role='admin', changed_at=None):
    return SupplierChangeLog.objects.create(
        supplier=supplier, event_type=event_type, note=note,
        changed_by=by_user, changed_by_username=getattr(by_user, 'username', '') or '',
        changed_by_role=by_role, changed_at=changed_at or timezone.now(),
    )


def create_supplier(cleaned, *, source, admin_user, note, request=None):
    """Create a Pending Review supplier with its categories and log it.
    Call inside a transaction."""
    category_names = [category.name for category in cleaned['categories']]
    supplier = Supplier.objects.create(
        company_name=cleaned['company_name'],
        email=cleaned['email'],
        contact_person=cleaned['contact_person'],
        contact_phone=cleaned['contact_phone'],
        business_type=cleaned['business_type'],
        tin=cleaned['tin'],
        philgeps_no=cleaned['philgeps_no'],
        business_address=cleaned['business_address'],
        # As in self-registration: goods_services lists the categories and
        # products_services is the free-text description.
        goods_services=','.join(category_names),
        products_services=cleaned['goods_services'],
        status='Pending Review',
        source=source,
    )
    for category in cleaned['categories']:
        SupplierCategory.objects.get_or_create(supplier=supplier, category=category)
    _log(supplier, SupplierChangeLog.EVENT_ADDED_BY_BAC, note, by_user=admin_user)
    audit.record(request, AuditLog.ACTION_CREATED, supplier, actor=admin_user, reason=note, changes={
        **{field: value for field, value in cleaned.items() if field != 'categories'},
        'categories': category_names,
        'source': source,
    })
    return supplier


# ── Invitations ───────────────────────────────────────────────────────────


def _hash(raw_token):
    return hashlib.sha256(raw_token.encode('utf-8')).hexdigest()


def issue_invitation(supplier, admin_user):
    """A fresh invitation for ``supplier``; earlier open ones stop working.
    Returns ``(invitation, raw_token)``. The raw token is never stored."""
    raw_token = secrets.token_urlsafe(32)
    now = timezone.now()
    with transaction.atomic():
        SupplierInvitation.objects.filter(
            supplier=supplier, accepted_at__isnull=True, revoked_at__isnull=True,
        ).update(revoked_at=now)
        invitation = SupplierInvitation.objects.create(
            supplier=supplier, email=supplier.email, token_hash=_hash(raw_token),
            created_by=admin_user, expires_at=now + INVITATION_TTL,
        )
    return invitation, raw_token


def required_document_labels(business_type):
    keys = list(REQUIRED_UPLOAD_KEYS)
    business_key = get_required_business_document_key(business_type)
    if business_key:
        keys.append(business_key)
    return [REQUIRED_DOCUMENTS.get(key, key) for key in keys]


def send_invitation_email(supplier, raw_token):
    """Email the claim link. Returns whether the mail server accepted it; a
    failure is logged, never raised, so the supplier record is kept and the
    BAC can resend."""
    link = f'{settings.FRONTEND_ORIGIN}/supplier-invite/{raw_token}'
    documents = required_document_labels(supplier.business_type)
    email = EmailMessage(
        subject=f'Claim your eProcure supplier account: {supplier.company_name}',
        body='\n'.join([
            f'Good day, {supplier.contact_person or supplier.company_name}.',
            '',
            f'The BAC Secretariat has added {supplier.company_name} to eProcure, its online procurement '
            'system, using your PhilGEPS registration details. To receive Requests for Quotation (RFQs) '
            'through eProcure, claim your supplier account by choosing a username and password:',
            link,
            '',
            'The link can be used once and expires in 7 days.',
            '',
            'After you sign in, complete your Company Profile and upload these documents:',
            *[f'  - {label}' for label in documents],
            '',
            'The BAC Secretariat verifies your documents before approving your account. Until then you '
            'will not be matched to procurement opportunities or receive RFQs.',
            '',
            f'Afterwards, sign in at {settings.FRONTEND_ORIGIN}/login.',
            'If the link has expired, ask the BAC Secretariat to send a new invitation.',
            'If you were not expecting this email, you can ignore it.',
            '',
            FOOTER,
        ]),
        from_email=settings.DEFAULT_FROM_EMAIL,
        to=[supplier.email],
    )
    try:
        return send_with_retry(email)
    except Exception:
        logger.exception('Failed to send supplier invitation (supplier %s)', supplier.id)
        return False


def invite(supplier, admin_user, *, resend=False, request=None):
    """Issue an invitation, email it and log the outcome. Returns whether it was sent."""
    _, raw_token = issue_invitation(supplier, admin_user)
    sent = send_invitation_email(supplier, raw_token)
    action = 'Invitation resent' if resend else 'Invitation sent'
    note = f'{action} to {supplier.email}.' if sent else f'{action} to {supplier.email}, but the email could not be delivered.'
    _log(supplier, SupplierChangeLog.EVENT_INVITATION_SENT, note, by_user=admin_user)
    audit.record(request, AuditLog.ACTION_SENT, supplier, actor=admin_user, entity_label=f'Invitation - {supplier.company_name}',
                 changes={'invitation_to': supplier.email, 'resend': resend, 'email_delivered': sent})
    return sent


def log_invitation_accepted(supplier, user):
    _log(
        supplier, SupplierChangeLog.EVENT_INVITATION_ACCEPTED,
        f'Account claimed with the username "{user.username}".', by_user=user, by_role='supplier',
    )


def invitation_summary(invitation, now=None):
    """What the supplier list shows: pending, accepted or expired."""
    if invitation is None:
        return None
    now = now or timezone.now()
    if invitation.accepted_at:
        status = 'accepted'
    elif invitation.expires_at <= now:
        status = 'expired'
    else:
        status = 'pending'
    return {
        'status': status,
        'sent_at': invitation.created_at,
        'expires_at': invitation.expires_at,
        'accepted_at': invitation.accepted_at,
        'email': invitation.email,
    }


def latest_invitations(supplier_ids=None):
    """``{supplier_id: newest non-revoked invitation}`` in one query."""
    queryset = SupplierInvitation.objects.filter(revoked_at__isnull=True).order_by('supplier_id', '-created_at', '-id')
    if supplier_ids is not None:
        queryset = queryset.filter(supplier_id__in=supplier_ids)
    latest = {}
    for invitation in queryset:
        latest.setdefault(invitation.supplier_id, invitation)
    return latest


INVITATION_MESSAGES = {
    'invalid': 'This invitation link is not valid. Check that you copied the whole link from the email.',
    'expired': 'This invitation has expired. Ask the BAC Secretariat to send you a new one.',
    'used': 'This invitation has already been used. Sign in with the username and password you chose.',
    'replaced': 'This invitation was replaced by a newer one. Use the link in the most recent email from the BAC Secretariat.',
}


def find_invitation(raw_token, *, for_update=False):
    """``(invitation, problem)``: problem is None when the link can be used,
    otherwise a key of INVITATION_MESSAGES."""
    raw_token = str(raw_token or '').strip()
    if not raw_token:
        return None, 'invalid'
    queryset = SupplierInvitation.objects.select_related('supplier')
    if for_update:
        queryset = queryset.select_for_update()
    invitation = queryset.filter(token_hash=_hash(raw_token)).first()
    if invitation is None:
        return None, 'invalid'
    if invitation.accepted_at:
        return invitation, 'used'
    if invitation.revoked_at:
        return invitation, 'replaced'
    if invitation.expires_at <= timezone.now():
        return invitation, 'expired'
    return invitation, None


def validate_account(username, password, confirm_password):
    """Same rules as supplier self-registration. ``{field: message}``."""
    errors = {}
    if not username:
        errors['username'] = 'Username is required.'
    elif len(username) > 255:
        errors['username'] = 'Username is too long.'
    elif User.objects.filter(username__iexact=username).exists():
        errors['username'] = 'This username is already taken. Please choose another.'
    if len(password) < MIN_PASSWORD_LENGTH:
        errors['password'] = f'Password must be at least {MIN_PASSWORD_LENGTH} characters long.'
    elif password != confirm_password:
        errors['confirm_password'] = 'Passwords do not match.'
    return errors


# ── CSV import ────────────────────────────────────────────────────────────


def template_csv():
    buffer = io.StringIO()
    csv.writer(buffer).writerow(IMPORT_COLUMNS)
    return buffer.getvalue()


def read_import_rows(uploaded_file):
    """``[(row_number, {column: value})]`` from an uploaded CSV.

    Row numbers are spreadsheet rows (the header is row 1). Blank rows are
    skipped. Raises ImportFileError for a file that cannot be imported.
    """
    if uploaded_file is None:
        raise ImportFileError('Choose a CSV file to import.')
    if not str(getattr(uploaded_file, 'name', '')).lower().endswith('.csv'):
        raise ImportFileError('Only CSV files can be imported. In Excel, use Save As > CSV UTF-8.')
    if uploaded_file.size > MAX_IMPORT_BYTES:
        raise ImportFileError(f'The file is too large (at most {MAX_IMPORT_BYTES // (1024 * 1024)} MB).')
    raw = uploaded_file.read()
    try:
        # utf-8-sig drops the byte-order mark Excel writes at the start.
        text = raw.decode('utf-8-sig')
    except UnicodeDecodeError:
        raise ImportFileError('The file is not UTF-8 text. In Excel, use Save As > CSV UTF-8 (Comma delimited).')

    reader = csv.reader(io.StringIO(text, newline=''))
    try:
        header = next(reader)
    except StopIteration:
        raise ImportFileError('The file is empty.')
    except csv.Error as exc:
        raise ImportFileError(f'The file could not be read as CSV: {exc}.')
    columns = [_name_key(name).replace(' ', '_') for name in header]
    missing = [name for name in REQUIRED_COLUMNS if name not in columns]
    if missing:
        raise ImportFileError(
            'The file is missing these columns: ' + ', '.join(missing) + '. Download the template and use its header row.'
        )

    rows = []
    try:
        for index, values in enumerate(reader, start=2):
            if not any(str(value).strip() for value in values):
                continue
            rows.append((index, {
                column: values[position] if position < len(values) else ''
                for position, column in enumerate(columns) if column in IMPORT_COLUMNS
            }))
            if len(rows) > MAX_IMPORT_ROWS:
                raise ImportFileError(f'The file has more than {MAX_IMPORT_ROWS} suppliers. Split it into smaller files.')
    except csv.Error as exc:
        raise ImportFileError(f'The file could not be read as CSV: {exc}.')
    if not rows:
        raise ImportFileError('The file has a header row but no suppliers.')
    return rows


def preview_rows(rows):
    """Validate every row. Returns a list of per-row results."""
    categories_by_key = active_categories_by_key()
    duplicates = DuplicateIndex()
    results = []
    for row_number, data in rows:
        cleaned, errors = clean_supplier_data(data, categories_by_key)
        errors += duplicates.errors_for(cleaned, row_number)
        if not errors:
            duplicates.remember(cleaned, row_number)
        results.append({
            'row': row_number,
            'status': 'error' if errors else 'ok',
            'errors': [message for _, message in errors],
            'cleaned': cleaned,
            'company_name': cleaned['company_name'],
            'email': cleaned['email'],
            'business_type': cleaned['business_type'],
            'tin': cleaned['tin'],
            'philgeps_no': cleaned['philgeps_no'],
            'categories': [category.name for category in cleaned['categories']],
        })
    return results


def import_rows(rows, admin_user, request=None):
    """Create the valid rows in one transaction, then invite each supplier.
    Rows are validated again here; a dry run is never trusted."""
    results = preview_rows(rows)
    valid = [result for result in results if result['status'] == 'ok']
    created = []
    with transaction.atomic():
        for result in valid:
            created.append(create_supplier(
                result['cleaned'], source=Supplier.SOURCE_BAC_IMPORTED, admin_user=admin_user,
                note=f'Imported by the BAC Secretariat from a CSV file (row {result["row"]}).',
                request=request,
            ))
    sent = sum(1 for supplier in created if invite(supplier, admin_user, request=request))
    return {
        'created': len(created),
        'created_ids': [supplier.id for supplier in created],
        'skipped': [
            {'row': result['row'], 'company_name': result['company_name'], 'errors': result['errors']}
            for result in results if result['status'] == 'error'
        ],
        'invitations_sent': sent,
        'invitations_failed': len(created) - sent,
    }
