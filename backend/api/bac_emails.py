"""Emails that tell the BAC Secretariat about new activity waiting for it.

* ``new_purchase_request`` - an End User submitted a PR for review.
* ``new_supplier`` - a supplier registered and is Pending Review.
* ``supplier_changes`` - a supplier's own changes sent it back to review
  (the message itself is ``supplier_emails.notify_bac_of_changes``).
* ``quotation_submitted`` - a supplier submitted a quotation online.
* ``completed_rfq_uploaded`` - a supplier uploaded (or replaced) a completed RFQ.

Recipients are every active BAC admin account with an email address. Each
alert is gated by ``BACNotificationSettings`` (master switch + one flag per
alert). Each returns whether a message was handed to the mail server; a
failure is logged and never blocks the save that triggered it. Callers send
after their database transaction commits.
"""
from decimal import Decimal

from django.conf import settings

from .models import BACNotificationSettings, RFQ
from .supplier_emails import FOOTER, _send, bac_recipients, notify_bac_of_changes

GREETING = 'Good day, BAC Secretariat.'


def get_settings():
    """The single settings row (seeded by migration 0041; recreated if missing)."""
    row, _ = BACNotificationSettings.objects.get_or_create(key='global')
    return row


def is_enabled(flag):
    row = get_settings()
    return row.enabled and getattr(row, flag)


def _admin_link(label='eProcure Admin'):
    return f'{label}: {settings.FRONTEND_ORIGIN}/admin'


def _peso(value):
    try:
        return f'PHP {Decimal(str(value or 0)):,.2f}'
    except (ArithmeticError, ValueError):
        return '-'


def _shorten(text, limit=160):
    text = (text or '').strip()
    return text if len(text) <= limit else text[:limit - 3].rstrip() + '...'


def _send_to_bac(flag, subject, lines, log_context):
    if not is_enabled(flag):
        return False
    return _send(subject, [GREETING, '', *lines, '', FOOTER], bac_recipients(), log_context)


def new_purchase_request(pr, submitter=None, signatures_to_verify=()):
    """``submitter`` is the signed-in End User; ``signatures_to_verify`` the
    display names of signature boxes the detector could not read."""
    submitted_by = ''
    if submitter is not None:
        submitted_by = submitter.full_name or submitter.username
    submitted_by = submitted_by or pr.submitted_by or '-'

    details = [
        f'  Reference: #{pr.id}',
        f'  Entity: {pr.entity_name or "-"}',
    ]
    if pr.office_section:
        details.append(f'  Office/Section: {pr.office_section}')
    if pr.purpose:
        details.append(f'  Purpose: {_shorten(pr.purpose)}')
    details.append(f'  Total: {_peso(pr.grand_total)}')
    details.append(f'  Submitted by: {submitted_by}')

    lines = [
        'A new Purchase Request was submitted and is waiting for BAC review.',
        '',
        *details,
    ]
    if signatures_to_verify:
        lines += [
            '',
            'The signature check could not read these boxes. Verify them by hand before assigning the PR number:',
            *[f'  - {name}' for name in signatures_to_verify],
        ]
    lines += [
        '',
        'Review it and assign the PR number under Purchase Requests.',
        '',
        _admin_link('Purchase Requests'),
    ]
    return _send_to_bac(
        'notify_new_pr',
        f'New Purchase Request for review (Reference #{pr.id})',
        lines,
        f'BAC new-PR alert (PR {pr.id})',
    )


def new_supplier(supplier, categories=(), document_count=0):
    details = [
        f'  Company: {supplier.company_name}',
        f'  Business type: {supplier.business_type or "-"}',
        f'  Contact person: {supplier.contact_person or "-"}',
        f'  Email: {supplier.email or "-"}',
        f'  Phone: {supplier.contact_phone or "-"}',
        f'  Categories: {", ".join(categories) or "-"}',
        f'  Documents uploaded: {document_count}',
    ]
    return _send_to_bac(
        'notify_new_supplier',
        f'New supplier registration: {supplier.company_name}',
        [
            'A new supplier registered on eProcure and is Pending Review.',
            '',
            *details,
            '',
            'Check their documents and approve or reject the account in Supplier Management. '
            'The supplier receives no procurement opportunities until it is approved.',
            '',
            _admin_link('Supplier Management'),
        ],
        f'BAC new-supplier alert (supplier {supplier.id})',
    )


def supplier_changes(supplier, rows):
    if not is_enabled('notify_supplier_changes'):
        return False
    return notify_bac_of_changes(supplier, rows)


def _pr_label(pr):
    return pr.pr_no or f'Reference #{pr.id}'


def _rfq_progress(pr):
    """'2 of 3 RFQs for this PR have been answered.' - issued RFQs only."""
    issued = pr.rfqs.exclude(status=RFQ.STATUS_DRAFT)
    total = issued.count()
    if not total:
        return []
    answered = issued.filter(status__in=[RFQ.STATUS_QUOTATION_RECEIVED, RFQ.STATUS_COMPLETED]).count()
    noun = 'RFQ' if total == 1 else 'RFQs'
    verb = 'has' if total == 1 else 'have'
    line = f'{answered} of {total} {noun} issued for this PR {verb} been answered.'
    if answered >= total:
        line += ' Every RFQ is in, so the PR is ready for evaluation.'
    return ['', line]


def quotation_submitted(quotation):
    pr = quotation.purchase_request
    details = [
        f'  Supplier: {quotation.supplier.company_name}',
        f'  Purchase Request: {_pr_label(pr)}',
    ]
    if quotation.rfq_id and quotation.rfq.rfq_no:
        details.append(f'  RFQ No.: {quotation.rfq.rfq_no}')
    details.append(f'  Quoted amount: {_peso(quotation.quoted_amount)}')
    if quotation.estimated_delivery_days is not None:
        details.append(f'  Delivery: {quotation.estimated_delivery_days} day(s)')
    if quotation.warranty_months is not None:
        details.append(f'  Warranty: {quotation.warranty_months} month(s)')
    return _send_to_bac(
        'notify_quotation_submitted',
        f'Quotation received: {quotation.supplier.company_name} for PR {_pr_label(pr)}',
        [
            'A supplier submitted a quotation.',
            '',
            *details,
            *_rfq_progress(pr),
            '',
            'Review it under RFQ Responses.',
            '',
            _admin_link('RFQ Responses'),
        ],
        f'BAC quotation alert (quotation {quotation.id})',
    )


def completed_rfq_uploaded(rfq, replaced=False):
    pr = rfq.purchase_request
    rfq_label = rfq.rfq_no or f'#{rfq.id}'
    if replaced:
        subject = f'Completed RFQ replaced: {rfq.supplier.company_name} ({rfq_label})'
        intro = 'A supplier replaced the completed RFQ they had uploaded earlier. Review the new file.'
    else:
        subject = f'Completed RFQ received: {rfq.supplier.company_name} ({rfq_label})'
        intro = 'A supplier uploaded their completed, signed RFQ.'
    return _send_to_bac(
        'notify_completed_rfq',
        subject,
        [
            intro,
            '',
            f'  Supplier: {rfq.supplier.company_name}',
            f'  RFQ No.: {rfq_label}',
            f'  Purchase Request: {_pr_label(pr)}',
            *_rfq_progress(pr),
            '',
            'Review it under RFQ Responses.',
            '',
            _admin_link('RFQ Responses'),
        ],
        f'BAC completed-RFQ alert (RFQ {rfq.id})',
    )
