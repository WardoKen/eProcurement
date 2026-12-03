"""The BAC's Audit Trail: list, record history, CSV export, integrity check.

Read-only: nothing here changes or removes an audit entry.
"""
import json

from django.core.paginator import EmptyPage, Paginator
from django.db.models import Q
from django.http import JsonResponse
from django.views.decorators.http import require_GET

from . import audit
from .auth import require_auth
from .models import AuditLog, RFQ, SupplierDocument
from .views import (
    _csv_stream_response, _local_stamp, _logs_export, _parse_date_range, _request_timezone, json_error,
)

DEFAULT_PAGE_SIZE = 25
MAX_PAGE_SIZE = 100
ACTION_LABELS = dict(AuditLog.ACTION_CHOICES)
# Actions whose reason belongs in the main row of the trail, not only in the details.
REASON_ACTIONS = {
    AuditLog.ACTION_DELETED, AuditLog.ACTION_RESTORED, AuditLog.ACTION_DEACTIVATED,
    AuditLog.ACTION_REACTIVATED, AuditLog.ACTION_REJECTED, AuditLog.ACTION_UNPOSTED,
}


def _serialize(entry):
    return {
        'id': entry.id,
        'created_at': entry.created_at,
        'actor_username': entry.actor_username,
        'actor_role': entry.actor_role,
        'action': entry.action,
        'action_label': ACTION_LABELS.get(entry.action, entry.action),
        'entity_type': entry.entity_type,
        'entity_type_label': audit.ENTITY_LABELS.get(entry.entity_type, entry.entity_type),
        'entity_id': entry.entity_id,
        'entity_label': entry.entity_label,
        'reason': entry.reason,
        'highlight_reason': entry.action in REASON_ACTIONS,
        'changes': entry.changes,
        'ip_address': entry.ip_address,
        'user_agent': entry.user_agent,
    }


def _filtered(request):
    entries = AuditLog.objects.filter(_parse_date_range(request))
    user = (request.GET.get('user') or '').strip()
    if user:
        entries = entries.filter(actor_username__icontains=user)
    role = (request.GET.get('role') or '').strip()
    if role:
        entries = entries.filter(actor_role='' if role == 'none' else role)
    action = (request.GET.get('action') or '').strip()
    if action:
        entries = entries.filter(action=action)
    entity_type = (request.GET.get('entity_type') or '').strip()
    if entity_type:
        entries = entries.filter(entity_type=entity_type)
    search = (request.GET.get('search') or '').strip()
    if search:
        q = Q(entity_label__icontains=search) | Q(reason__icontains=search) | Q(actor_username__icontains=search)
        if search.isdigit():
            q |= Q(entity_id=int(search))
        entries = entries.filter(q)
    return entries.order_by('-id')


def _page_number(value, default=1):
    try:
        return max(1, int(value))
    except (TypeError, ValueError):
        return default


@require_GET
@require_auth(role='admin')
def audit_log_list(request):
    """One page of the audit trail, newest first, with the filters applied."""
    page_size = min(MAX_PAGE_SIZE, _page_number(request.GET.get('page_size'), DEFAULT_PAGE_SIZE))
    paginator = Paginator(_filtered(request), page_size)
    try:
        page = paginator.page(_page_number(request.GET.get('page')))
    except EmptyPage:
        page = paginator.page(paginator.num_pages or 1)
    return JsonResponse({
        'results': [_serialize(entry) for entry in page.object_list],
        'count': paginator.count,
        'page': page.number,
        'page_size': page_size,
        'num_pages': paginator.num_pages,
        'options': {
            'actions': [{'value': value, 'label': label} for value, label in AuditLog.ACTION_CHOICES],
            'entity_types': [{'value': value, 'label': label} for value, label in audit.ENTITY_LABELS.items()],
            'roles': [{'value': 'admin', 'label': 'BAC (admin)'}, {'value': 'buyer', 'label': 'End User'},
                      {'value': 'supplier', 'label': 'Supplier'}, {'value': 'none', 'label': 'Not signed in'}],
        },
    })


@require_GET
@require_auth(role='admin')
def audit_record_history(request, entity_type, entity_id):
    """Every audit entry about one record, newest first. A PR's history
    includes its RFQs; a supplier's includes its documents."""
    if entity_type not in audit.ENTITY_LABELS:
        return json_error('Unknown record type', 404)
    q = Q(entity_type=entity_type, entity_id=entity_id)
    if entity_type == audit.ENTITY_PR:
        rfq_ids = list(RFQ.all_objects.filter(purchase_request_id=entity_id).values_list('id', flat=True))
        q |= Q(entity_type=audit.ENTITY_RFQ, entity_id__in=rfq_ids)
    elif entity_type == audit.ENTITY_SUPPLIER:
        document_ids = list(SupplierDocument.all_objects.filter(supplier_id=entity_id).values_list('id', flat=True))
        q |= Q(entity_type=audit.ENTITY_SUPPLIER_DOCUMENT, entity_id__in=document_ids)
    entries = AuditLog.objects.filter(q).order_by('-id')[:500]
    return JsonResponse({'results': [_serialize(entry) for entry in entries]})


@require_GET
@require_auth(role='admin')
@_logs_export('Audit trail (CSV)')
def audit_log_export(request):
    tz = _request_timezone(request)
    rows = (
        [
            _local_stamp(entry.created_at, tz, '%Y-%m-%d %H:%M:%S'),
            entry.actor_username or '(not signed in)',
            entry.actor_role,
            ACTION_LABELS.get(entry.action, entry.action),
            audit.ENTITY_LABELS.get(entry.entity_type, entry.entity_type),
            entry.entity_id if entry.entity_id is not None else '',
            entry.entity_label,
            entry.reason,
            json.dumps(entry.changes, ensure_ascii=False, sort_keys=True) if entry.changes else '',
            entry.ip_address,
            entry.id,
            entry.row_hash,
        ]
        for entry in _filtered(request).iterator()
    )
    header = ['Date/time', 'User', 'Role', 'Action', 'Record type', 'Record ID', 'Record', 'Reason',
              'Changes', 'IP address', 'Entry #', 'Entry hash']
    return _csv_stream_response('audit_trail.csv', header, rows)


@require_GET
@require_auth(role='admin')
def audit_log_verify(request):
    """Recompute the hash chain: "Verified - N entries" or the first broken entry."""
    return JsonResponse(audit.verify_audit_chain())
