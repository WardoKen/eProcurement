"""The system-wide audit trail (``AuditLog``).

Every important action goes through ``record()``: it copies the actor's
name and role, the client's IP address and browser, and appends the entry
to a SHA-256 hash chain. Each entry's ``row_hash`` covers its own fields
plus the previous entry's hash, so editing or removing an entry breaks
``verify_audit_chain()`` at that entry.

Values that could unlock an account - passwords, password hashes, tokens,
API keys, secrets - are removed from ``changes`` before anything is stored.
"""
import datetime
import decimal
import hashlib
import json
import re

from django.db import transaction
from django.utils import timezone

from .models import (
    AuditChainHead, AuditLog, PurchaseRequest, PurchaseRequestItem, Quotation, RFQ, Supplier,
    SupplierDocument, User,
)

A = AuditLog  # action constants, e.g. audit.A.ACTION_DELETED

# Keys whose values are never written to the audit log.
SENSITIVE_KEY = re.compile(r'pass(word)?|pwd|token|secret|api[_-]?key|credential|session|otp', re.IGNORECASE)
# A stored password hash (``salt:derived`` hex, see views.hash_password).
PASSWORD_HASH_VALUE = re.compile(r'^[0-9a-f]{32}:[0-9a-f]{64}$')
REDACTED = '[removed]'

MAX_USER_AGENT = 500
MIN_REASON_LENGTH = 10

ENTITY_PR = 'purchase_request'
ENTITY_PR_ITEM = 'pr_item'
ENTITY_SUPPLIER = 'supplier'
ENTITY_SUPPLIER_DOCUMENT = 'supplier_document'
ENTITY_RFQ = 'rfq'
ENTITY_QUOTATION = 'quotation'
ENTITY_USER = 'user'
ENTITY_SETTINGS = 'settings'
ENTITY_REPORT = 'report'
ENTITY_AUDIT_LOG = 'audit_log'

ENTITY_LABELS = {
    ENTITY_PR: 'Purchase Request',
    ENTITY_PR_ITEM: 'PR item',
    ENTITY_SUPPLIER: 'Supplier',
    ENTITY_SUPPLIER_DOCUMENT: 'Supplier document',
    ENTITY_RFQ: 'RFQ',
    ENTITY_QUOTATION: 'Quotation',
    ENTITY_USER: 'User account',
    ENTITY_SETTINGS: 'Settings',
    ENTITY_REPORT: 'Report',
    ENTITY_AUDIT_LOG: 'Audit log',
}


def pr_label(pr) -> str:
    return f'PR {pr.pr_no}' if (pr.pr_no or '').strip() else f'PR #{pr.id} (not yet numbered)'


def rfq_label(rfq) -> str:
    return f'RFQ {rfq.rfq_no}' if rfq.rfq_no else f'Draft RFQ #{rfq.id}'


def describe(obj):
    """(entity_type, entity_id, entity_label) for a model instance."""
    if isinstance(obj, PurchaseRequest):
        return ENTITY_PR, obj.id, pr_label(obj)
    if isinstance(obj, PurchaseRequestItem):
        return ENTITY_PR_ITEM, obj.id, f'Item #{obj.id} of PR #{obj.purchase_request_id}'
    if isinstance(obj, Supplier):
        return ENTITY_SUPPLIER, obj.id, obj.company_name
    if isinstance(obj, SupplierDocument):
        return ENTITY_SUPPLIER_DOCUMENT, obj.id, f'{obj.doc_type} - {obj.supplier.company_name}'
    if isinstance(obj, RFQ):
        return ENTITY_RFQ, obj.id, rfq_label(obj)
    if isinstance(obj, Quotation):
        return ENTITY_QUOTATION, obj.id, f'Quotation #{obj.id} - {obj.supplier.company_name}'
    if isinstance(obj, User):
        return ENTITY_USER, obj.id, obj.username
    raise TypeError(f'No audit description for {type(obj).__name__}')


def _plain(value):
    """``value`` as plain JSON data, with sensitive keys and values removed."""
    if isinstance(value, dict):
        return {
            str(key): (REDACTED if SENSITIVE_KEY.search(str(key)) else _plain(item))
            for key, item in value.items()
        }
    if isinstance(value, (list, tuple, set, frozenset)):
        items = [_plain(item) for item in value]
        return sorted(items, key=str) if isinstance(value, (set, frozenset)) else items
    if value is None or isinstance(value, (bool, int, float)):
        return value
    if isinstance(value, decimal.Decimal):
        return str(value)
    if isinstance(value, (datetime.datetime, datetime.date)):
        return value.isoformat()
    text = str(value)
    return REDACTED if PASSWORD_HASH_VALUE.match(text) else text


def clean_changes(changes):
    if not changes:
        return {}
    # Round-trip through JSON so the hash is computed over exactly what the
    # database will hand back.
    return json.loads(json.dumps(_plain(changes)))


def diff(before: dict, after: dict) -> dict:
    """{field: {"before", "after"}} for the fields whose value changed."""
    changed = {}
    for field in sorted(set(before) | set(after)):
        old, new = before.get(field), after.get(field)
        if _plain(old) != _plain(new):
            changed[field] = {'before': old, 'after': new}
    return changed


def client_ip(request) -> str:
    if request is None:
        return ''
    forwarded = request.META.get('HTTP_X_FORWARDED_FOR', '')
    if forwarded:
        return forwarded.split(',')[0].strip()[:64]
    return (request.META.get('REMOTE_ADDR') or '')[:64]


def _utc_iso(moment) -> str:
    return moment.astimezone(datetime.timezone.utc).isoformat(timespec='microseconds')


def compute_hash(entry, prev_hash: str) -> str:
    payload = {
        'actor_user_id': entry.actor_user_id,
        'actor_username': entry.actor_username,
        'actor_role': entry.actor_role,
        'action': entry.action,
        'entity_type': entry.entity_type,
        'entity_id': entry.entity_id,
        'entity_label': entry.entity_label,
        'changes': entry.changes,
        'reason': entry.reason,
        'ip_address': entry.ip_address,
        'user_agent': entry.user_agent,
        'created_at': _utc_iso(entry.created_at),
        'prev_hash': prev_hash,
    }
    encoded = json.dumps(payload, sort_keys=True, separators=(',', ':'), ensure_ascii=False)
    return hashlib.sha256(encoded.encode('utf-8')).hexdigest()


def record(request, action, obj=None, *, changes=None, reason='', entity_type=None, entity_id=None,
           entity_label=None, actor=None, actor_role=None):
    """Append one audit entry. Returns the saved ``AuditLog``.

    ``obj`` is the record acted on; pass ``entity_type``/``entity_id``/
    ``entity_label`` instead (or to override) for things that are not a
    single record, such as an export. ``actor`` names the user when the
    request is not signed in yet (a login); otherwise it is the request's
    signed-in user.
    """
    if obj is not None:
        described_type, described_id, described_label = describe(obj)
        entity_type = entity_type or described_type
        entity_id = described_id if entity_id is None else entity_id
        entity_label = described_label if entity_label is None else entity_label

    user = actor if actor is not None else getattr(request, 'auth_user', None)
    if actor_role is None:
        actor_role = getattr(request, 'auth_role', None) if actor is None else None
        if actor_role is None and user is not None:
            actor_role = user.role.name
    meta = getattr(request, 'META', {}) if request is not None else {}

    entry = AuditLog(
        actor_user=user,
        actor_username=getattr(user, 'username', '') or '',
        actor_role=actor_role or '',
        action=action,
        entity_type=entity_type or '',
        entity_id=entity_id,
        entity_label=(entity_label or '')[:255],
        changes=clean_changes(changes),
        reason=(reason or '').strip(),
        ip_address=client_ip(request),
        user_agent=(meta.get('HTTP_USER_AGENT') or '')[:MAX_USER_AGENT],
    )
    with transaction.atomic():
        head, _ = AuditChainHead.objects.select_for_update().get_or_create(key='global')
        entry.created_at = timezone.now()
        entry.prev_hash = head.last_hash
        entry.row_hash = compute_hash(entry, head.last_hash)
        entry.save()
        head.last_hash = entry.row_hash
        head.last_id = entry.id
        head.save(update_fields=['last_hash', 'last_id'])
    return entry


def verify_audit_chain() -> dict:
    """Recompute every hash, oldest first.

    Returns ``{"ok": True, "count": N}`` or ``{"ok": False, "count": N,
    "broken": {...}}`` naming the first entry that does not match.
    """
    prev_hash = ''
    count = 0
    for entry in AuditLog.objects.order_by('id').iterator():
        count += 1
        problem = None
        if entry.prev_hash != prev_hash:
            problem = 'The entry before this one was changed or removed.'
        elif compute_hash(entry, entry.prev_hash) != entry.row_hash:
            problem = 'This entry was changed after it was written.'
        if problem:
            return {'ok': False, 'count': count, 'broken': {
                'id': entry.id,
                'created_at': entry.created_at.isoformat(),
                'action': entry.action,
                'entity_label': entry.entity_label,
                'problem': problem,
            }}
        prev_hash = entry.row_hash

    head = AuditChainHead.objects.filter(key='global').first()
    if head and head.last_hash and head.last_hash != prev_hash:
        return {'ok': False, 'count': count, 'broken': {
            'id': head.last_id, 'created_at': '', 'action': '', 'entity_label': '',
            'problem': 'The newest audit entries are missing.',
        }}
    return {'ok': True, 'count': count}


def reason_error(reason) -> str:
    """The message for a missing or too-short reason, or ''."""
    text = (reason or '').strip()
    if len(text) < MIN_REASON_LENGTH:
        return f'Please give a reason of at least {MIN_REASON_LENGTH} characters.'
    return ''
