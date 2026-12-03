"""What needs the BAC's attention on each supplier, for the Suppliers list.

``attention_items`` gives one supplier's items, most urgent first, in this
order (also the list's "Needs attention first" sort):

  1. expired        a document's validity date has passed
  2. to_verify      documents (or a renewal) waiting for the BAC's review,
                    or a pending registration with nothing left to verify
  3. duplicate      another supplier uses the same document number
  4. profile_change profile changes the BAC has not decided on yet
  5. expiring_soon  a document expires within 30 days
  6. no_validity_date  a document has no validity date (shown, never counted)

Everything is computed from rows the caller already loaded, so the list stays
at a fixed number of queries however many suppliers there are.
"""
from . import document_fields, eligibility
from .document_fields import document_label, identifier_group, identifier_key, spec_for

PENDING_STATUSES = {'Pending Review', 'Pending'}
DECIDABLE_STATUSES = {'Pending Review', 'Pending', 'For Compliance'}

PRIORITY = ['expired', 'to_verify', 'duplicate', 'profile_change', 'expiring_soon', 'no_validity_date']
RANK = {code: index for index, code in enumerate(PRIORITY)}
NO_ATTENTION_RANK = len(PRIORITY)
LEVELS = {
    'expired': 'danger', 'to_verify': 'warning', 'duplicate': 'warning',
    'profile_change': 'info', 'expiring_soon': 'warning', 'no_validity_date': 'muted',
}
# Shown in the list but not a reason to act now (not counted, not "needs attention").
NOT_COUNTED = {'no_validity_date'}


def format_date(value):
    """'Dec 31, 2025' for a date or an ISO date string."""
    if not value:
        return ''
    if isinstance(value, str):
        value = document_fields.parse_date(value)
        if value is None:
            return ''
    return f'{value:%b} {value.day}, {value.year}'


def _plural(count, word):
    return f'{count} {word}{"" if count == 1 else "s"}'


def _expires_in(days):
    if days <= 0:
        return 'expires today'
    if days == 1:
        return 'expires tomorrow'
    return f'expires in {days} days'


def _item(code, message, **extra):
    return {'code': code, 'level': LEVELS[code], 'message': message, **extra}


def current_documents(documents):
    """The supplier's documents that are not replaced by a later upload, newest first."""
    return sorted((d for d in documents if d.superseded_by_id is None),
                  key=lambda d: (d.uploaded_at, d.id), reverse=True)


def duplicate_index(documents_by_supplier, deleted_ids=()):
    """``{(identifier group, normalized number): {supplier ids}}`` over current
    documents of suppliers that are not deleted. One pass over loaded rows."""
    index = {}
    for supplier_id, documents in documents_by_supplier.items():
        if supplier_id in deleted_ids:
            continue
        for document in current_documents(documents):
            key = identifier_key(document.doc_type, document.details)
            if key is not None:
                index.setdefault((identifier_group(document.doc_type), key), set()).add(supplier_id)
    return index


def registration_blockers(business_type, documents, status_of=None):
    """``(approve problem, reject problem)``; '' when the decision is allowed.

    Approving needs the newest current document of every required type
    verified; rejecting needs at least one current document rejected.
    ``status_of`` lets a caller count decisions not saved yet.
    """
    from types import SimpleNamespace

    status_of = status_of or (lambda document: document.verification_status)
    current = current_documents(documents)
    not_verified = []
    for doc_type in eligibility.required_document_types(SimpleNamespace(business_type=business_type)):
        newest = next((d for d in current if d.doc_type == doc_type), None)
        if newest is None or status_of(newest) != 'Verified':
            not_verified.append(document_label(doc_type))
    approve = ('Review the documents before approving: every required document must be verified. '
               f'Not yet verified: {", ".join(not_verified)}.') if not_verified else ''
    reject = '' if any(status_of(d) == 'Rejected' for d in current) else (
        'Review the documents before rejecting: reject the document that does not match its details first.')
    return approve, reject


def decision_summary(status, business_type, documents):
    """Whether the list's menu may offer Approve / Reject, and why not."""
    if (status or 'Pending Review') not in DECIDABLE_STATUSES:
        return {'can_approve': False, 'can_reject': False, 'reasons': {}}
    approve, reject = registration_blockers(business_type, documents)
    return {
        'can_approve': not approve, 'can_reject': not reject,
        'reasons': {key: value for key, value in (('approve', approve), ('reject', reject)) if value},
    }


def attention_items(supplier, documents, state, new_change_count, duplicates, names, on_date):
    """The items for one supplier row (a dict from the list's ``values()``).

    ``state`` is ``eligibility.document_state`` for these documents,
    ``duplicates`` comes from ``duplicate_index`` and ``names`` maps supplier
    ids to company names.
    """
    if supplier['is_deleted'] or not supplier['is_active']:
        return []
    status = supplier['status'] or 'Pending Review'
    items = []
    current = current_documents(documents)
    # A rejected registration's documents no longer decide anything.
    check_validity = status != 'Rejected'

    if check_validity:
        for flag in state['flags']:
            if flag['code'] == 'expired':
                items.append(_item('expired', f'{flag["document_label"]} expired ({format_date(flag["valid_until"])})',
                                   doc_type=flag['doc_type'], date=flag['valid_until']))

    pending = [d for d in current if d.verification_status not in ('Verified', 'Rejected')]
    if pending:
        replaced = {d.superseded_by_id for d in documents if d.superseded_by_id}
        renewals = [d for d in pending if d.id in replaced]
        if len(renewals) == len(pending) and status not in PENDING_STATUSES:
            message = (f'Renewal to verify: {document_label(renewals[0].doc_type)}' if len(renewals) == 1
                       else f'{len(renewals)} renewals to verify')
        else:
            message = f'{_plural(len(pending), "document")} to verify'
        items.append(_item('to_verify', message, count=len(pending)))
    elif status in PENDING_STATUSES and current:
        # Nothing left to verify, so the registration waits on the BAC's decision.
        # (With no documents at all it waits on the supplier instead.)
        items.append(_item('to_verify', 'Documents reviewed: ready for your decision', count=0))

    seen_groups = set()
    for document in current:
        key = identifier_key(document.doc_type, document.details)
        group = identifier_group(document.doc_type)
        if key is None or group in seen_groups:
            continue
        others = sorted(duplicates.get((group, key), set()) - {supplier['id']})
        if others:
            seen_groups.add(group)
            spec = spec_for(document.doc_type)
            other = names.get(others[0], 'another supplier')
            more = f' and {_plural(len(others) - 1, "other")}' if len(others) > 1 else ''
            items.append(_item('duplicate', f'Possible duplicate {spec.identifier_label} (also used by {other}{more})',
                               doc_type=document.doc_type, other_supplier_id=others[0]))

    if new_change_count:
        items.append(_item('profile_change', f'{_plural(new_change_count, "profile change")} to review',
                           count=new_change_count))

    if check_validity:
        for code in ('expiring_soon', 'no_validity_date'):
            for flag in state['flags']:
                if flag['code'] != code:
                    continue
                if code == 'expiring_soon':
                    days = (document_fields.parse_date(flag['valid_until']) - on_date).days
                    message = f'{flag["document_label"]} {_expires_in(days)}'
                else:
                    message = f'No validity date: {flag["document_label"]}'
                items.append(_item(code, message, doc_type=flag['doc_type'], date=flag['valid_until']))

    items.sort(key=lambda item: RANK[item['code']])  # stable: keeps document order within a code
    return items


def attention_rank(items):
    """The list's sort key: the rank of the most urgent counted item."""
    counted = [RANK[item['code']] for item in items if item['code'] not in NOT_COUNTED]
    return min(counted) if counted else NO_ATTENTION_RANK


def needs_attention(items):
    return any(item['code'] not in NOT_COUNTED for item in items)
