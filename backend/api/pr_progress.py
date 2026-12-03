"""Purchase Request progress per category group: the one source of truth.

A PR's items can belong to several procurement categories. The BAC matches
suppliers and issues RFQs per category, so each category group moves on its
own. ``compute`` returns, for one PR::

    {'overall_status', 'overall_label', 'qualifier', 'step_dates',
     'step_reach', 'groups': [...]}

Group steps, in order (STEPS): Under BAC Review -> Supplier Matching ->
RFQ Sent -> Supplier Response -> Completed.

  - Under BAC Review   the PR is not numbered yet, or the group has no category
                       (items without one form the "Uncategorized" group)
  - Supplier Matching  the group has a category, no RFQ sent for it yet
  - RFQ Sent           an RFQ for the group was sent (drafts and deleted RFQs
                       never count), no response yet
  - Supplier Response  a supplier answered one of the group's RFQs (uploaded the
                       completed RFQ, or quoted through the portal)
  - Completed          the BAC marked the PR Completed (stored status
                       ``approved``). Completion is a BAC decision for the whole
                       PR, so every group completes together; nothing here
                       ever completes a PR on its own.

The overall status is the least advanced group; when groups differ the label
adds the furthest step only some reached, e.g. "Supplier Matching · RFQ sent
for 1 of 2 categories". A PR not yet numbered is "Submitted"; a rejected PR is
"Rejected".

``PurchaseRequest.status`` stays what it always stored: the review and the
BAC's decision (uploaded, in_review, matched, approved, rejected). RFQ Sent and
Supplier Response were never stored; they are computed here, and
``stored_status_for_items`` is the one rule for matched / in_review.

Step dates come only from recorded timestamps: the PR's creation, the audit
trail (numbering, category assignment, completion), RFQ ``sent_at`` and the
response's ``submitted_at`` (or the portal quotation's creation). A step that
was reached without a recorded date has ``None``; dates are never invented.
"""
from django.db.models import Q

from .models import AuditLog, PurchaseRequest, PurchaseRequestItem, Quotation, RFQ

STEPS = ['under_review', 'supplier_matching', 'rfq_sent', 'supplier_response', 'completed']
RANK = {step: index for index, step in enumerate(STEPS)}
LABELS = {
    'submitted': 'Submitted',
    'under_review': 'Under BAC Review',
    'supplier_matching': 'Supplier Matching',
    'rfq_sent': 'RFQ Sent',
    'supplier_response': 'Supplier Response',
    'completed': 'Completed',
    'rejected': 'Rejected',
}
UNCATEGORIZED = 'Uncategorized'
RESPONDED_STATUSES = (RFQ.STATUS_QUOTATION_RECEIVED, RFQ.STATUS_COMPLETED)


def stored_status_for_items(items):
    """``matched`` once every (non-deleted) item has a category, else ``in_review``."""
    items = list(items)
    categorized = bool(items) and all((item.category or '').strip() for item in items)
    return PurchaseRequest.STATUS_MATCHED if categorized else PurchaseRequest.STATUS_IN_REVIEW


def _iso(value):
    return value.isoformat() if value else None


def _responded(rfq):
    return bool(rfq.submitted_pdf) or rfq.status in RESPONDED_STATUSES


def _qualifier(step, reached, total):
    if step == 'supplier_matching':
        return f'{reached} of {total} item groups categorized'
    phrase = {'rfq_sent': 'RFQ sent', 'supplier_response': 'response received', 'completed': 'completed'}[step]
    return f'{phrase} for {reached} of {total} categories'


def _audit_dates(rows):
    """From a PR's audit rows: (numbered_at, completed_at, {item id: category assigned at})."""
    numbered_at = completed_at = None
    item_category_at = {}
    for row in sorted(rows, key=lambda r: r.created_at):
        changes = row.changes or {}
        if (changes.get('pr_no') or {}).get('after'):
            numbered_at = numbered_at or row.created_at
        after_status = (changes.get('status') or {}).get('after')
        if row.action == AuditLog.ACTION_APPROVED or after_status == PurchaseRequest.STATUS_APPROVED:
            completed_at = row.created_at  # the latest completion counts
        for key, change in changes.items():
            parts = key.split(' ')
            if len(parts) == 3 and parts[0] == 'item' and parts[2] == 'category' and isinstance(change, dict):
                try:
                    item_id = int(parts[1])
                except ValueError:
                    continue
                item_category_at[item_id] = (change.get('after'), row.created_at)
    return numbered_at, completed_at, item_category_at


def compute(pr, items, rfqs, quotations, audit_rows):
    """Progress for one PR from rows the caller loaded.

    ``items``: its non-deleted items. ``rfqs``: its non-deleted RFQs (with
    ``category`` and ``rfq_items`` prefetched). ``quotations``: its portal
    quotations. ``audit_rows``: its AuditLog rows.
    """
    numbered = bool((pr.pr_no or '').strip())
    numbered_at, completed_at, item_category_at = _audit_dates(audit_rows)
    completed = pr.status == PurchaseRequest.STATUS_APPROVED

    # Items by category (case-insensitive), first spelling wins for the name.
    groups, order = {}, []
    for item in sorted(items, key=lambda i: i.id):
        name = (item.category or '').strip()
        key = name.lower() or None
        if key not in groups:
            groups[key] = {'category': name or UNCATEGORIZED, 'items': [], 'rfqs': []}
            order.append(key)
        groups[key]['items'].append(item)
    categorized_keys = [key for key in order if key is not None]
    item_group = {item.id: key for key, group in groups.items() for item in group['items']}

    for rfq in rfqs:
        key = (rfq.category.name.strip().lower() if rfq.category_id and rfq.category else None)
        if key not in groups or key is None:
            # Older RFQs without a category: their items say which group, or
            # the PR's only category.
            item_keys = {item_group.get(link.purchase_request_item_id) for link in rfq.rfq_items.all()} - {None}
            if len(item_keys) == 1:
                key = item_keys.pop()
            elif len(categorized_keys) == 1:
                key = categorized_keys[0]
            else:
                continue
        groups[key]['rfqs'].append(rfq)

    quotation_at = {}
    for quotation in quotations:
        if quotation.rfq_id and quotation.status != Quotation.STATUS_DRAFT:
            quotation_at.setdefault(quotation.rfq_id, quotation.created_at)
            quotation_at[quotation.rfq_id] = min(quotation_at[quotation.rfq_id], quotation.created_at)

    result_groups = []
    for key in order:
        group = groups[key]
        sent = [r for r in group['rfqs'] if r.status != RFQ.STATUS_DRAFT]
        responded = [r for r in sent if _responded(r)]
        if not numbered or key is None:
            status = 'under_review'
        elif completed:
            status = 'completed'
        elif responded:
            status = 'supplier_response'
        elif sent:
            status = 'rfq_sent'
        else:
            status = 'supplier_matching'

        category_dates = []
        for item in group['items']:
            assigned = item_category_at.get(item.id)
            category_dates.append(assigned[1] if assigned and (assigned[0] or '').strip().lower() == key else None)
        sent_dates = [r.sent_at for r in sent if r.sent_at]
        response_dates = [d for d in (r.submitted_at or quotation_at.get(r.id) for r in responded) if d]
        dates = {
            'under_review': numbered_at,
            # When the group's last item got its category.
            'supplier_matching': max(category_dates) if key is not None and category_dates and all(category_dates) else None,
            'rfq_sent': min(sent_dates) if sent_dates else None,
            'supplier_response': min(response_dates) if response_dates else None,
            'completed': completed_at,
        }
        reached = STEPS[:RANK[status] + 1] if numbered else []
        result_groups.append({
            'category': group['category'],
            'categorized': key is not None,
            'item_count': len(group['items']),
            'status': status,
            'status_label': LABELS[status],
            'step_dates': {step: _iso(dates[step]) for step in reached},
            'rfqs_issued': len(group['rfqs']),
            'rfqs_sent': len(sent),
            'responses_received': len(responded),
        })

    total = len(result_groups)
    ranks = [RANK[g['status']] for g in result_groups]
    if pr.status == PurchaseRequest.STATUS_REJECTED:
        overall = 'rejected'
    elif not numbered or pr.status == PurchaseRequest.STATUS_UPLOADED:
        overall = 'submitted'
    elif not ranks:
        overall = 'completed' if completed else 'under_review'
    else:
        overall = STEPS[min(ranks)]

    qualifier = ''
    step_reach = {}
    if ranks and overall not in ('rejected', 'submitted'):
        for step in STEPS:
            step_reach[step] = sum(1 for rank in ranks if rank >= RANK[step])
        if max(ranks) > min(ranks):
            furthest = STEPS[max(ranks)]
            qualifier = _qualifier(furthest, step_reach[furthest], total)

    # Overall step dates: a step is reached when every group reached it, on
    # the date the last group did (None when any of them has no record).
    step_dates = {'submitted': _iso(pr.created_at)}
    if overall in RANK:
        for step in STEPS[:RANK[overall] + 1]:
            values = [g['step_dates'].get(step) for g in result_groups] or [None]
            if step == 'under_review':
                values = [_iso(numbered_at)]
            elif step == 'completed':
                values = [_iso(completed_at)]
            step_dates[step] = max(values) if all(values) else None

    return {
        'overall_status': overall,
        'overall_label': LABELS[overall] + (f' · {qualifier}' if qualifier else ''),
        'qualifier': qualifier,
        'step_dates': step_dates,
        # How many groups reached each step (for "1 of 2 categories" on the timeline).
        'step_reach': step_reach,
        'group_count': total,
        'groups': result_groups,
    }


def compute_many(prs):
    """``{pr id: progress}`` for many PRs in a fixed number of queries."""
    prs = list(prs)
    ids = [pr.id for pr in prs]
    items, rfqs, quotations, audits = {}, {}, {}, {}
    for item in PurchaseRequestItem.objects.filter(purchase_request_id__in=ids):
        items.setdefault(item.purchase_request_id, []).append(item)
    for rfq in (RFQ.objects.filter(purchase_request_id__in=ids)
                .select_related('category').prefetch_related('rfq_items')):
        rfqs.setdefault(rfq.purchase_request_id, []).append(rfq)
    for quotation in Quotation.objects.filter(purchase_request_id__in=ids, rfq__isnull=False):
        quotations.setdefault(quotation.purchase_request_id, []).append(quotation)
    for row in (AuditLog.objects.filter(entity_type='purchase_request', entity_id__in=ids)
                .filter(Q(action__in=[AuditLog.ACTION_UPDATED, AuditLog.ACTION_APPROVED, AuditLog.ACTION_STATUS_CHANGED]))
                .only('action', 'changes', 'created_at', 'entity_id')):
        audits.setdefault(row.entity_id, []).append(row)
    return {
        pr.id: compute(pr, items.get(pr.id, []), rfqs.get(pr.id, []), quotations.get(pr.id, []), audits.get(pr.id, []))
        for pr in prs
    }


def compute_one(pr):
    return compute_many([pr])[pr.id]
