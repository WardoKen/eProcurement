"""Test fixtures for supplier eligibility documents.

An Approved supplier is only eligible for matching and new RFQs with every
required document verified and unexpired (api/eligibility.py), so tests that
create suppliers directly give them documents with this helper.
"""
from datetime import date, timedelta

from django.utils import timezone

from api.eligibility import required_document_types
from api.models import SupplierDocument

TODAY = timezone.localdate


def sample_details(doc_type, *, valid_until=None, issued=None, suffix='001'):
    """Declared details that pass validation for one document type."""
    today = TODAY()
    issued = issued or today - timedelta(days=60)
    valid_until = valid_until or today + timedelta(days=365)
    return {
        'mayor_permit': {'permit_no': f'MP-{suffix}', 'issuing_lgu': 'Tuburan', 'date_issued': issued.isoformat(),
                         'valid_until': valid_until.isoformat()},
        'business_permit': {'permit_no': f'BP-{suffix}', 'issuing_lgu': 'Tuburan', 'date_issued': issued.isoformat(),
                            'valid_until': valid_until.isoformat()},
        'philgeps_registration': {'registration_no': f'PG-{suffix}', 'valid_until': valid_until.isoformat()},
        'bir_registration': {'tin': '123-456-789-000', 'rdo_code': '081', 'registered_name': 'Acme Supplies',
                             'date_registered': issued.isoformat()},
        'tax_clearance': {'reference_no': f'TC-{suffix}', 'date_issued': issued.isoformat(),
                          'valid_until': valid_until.isoformat()},
        'dti_registration': {'registration_no': f'DTI-{suffix}', 'registered_name': 'Acme Supplies',
                             'date_registered': issued.isoformat(), 'valid_until': valid_until.isoformat()},
        'sec_registration': {'registration_no': f'SEC-{suffix}', 'registered_name': 'Acme Supplies',
                             'date_registered': issued.isoformat()},
        'cda_registration': {'registration_no': f'CDA-{suffix}', 'registered_name': 'Acme Supplies',
                             'date_registered': issued.isoformat()},
        'other_eligibility': {'document_title': 'ISO 9001 certificate'},
    }.get(doc_type, {})


def verify_documents(*suppliers, valid_until=None, status='Verified', with_details=True):
    """Give each supplier one document of every required type."""
    for supplier in suppliers:
        for doc_type in required_document_types(supplier):
            details = sample_details(doc_type, valid_until=valid_until, suffix=str(supplier.id)) if with_details else {}
            SupplierDocument.objects.create(
                supplier=supplier, doc_type=doc_type, filename=f'{doc_type}-{supplier.id}.pdf',
                original_name=f'{doc_type}.pdf', verification_status=status, details=details,
                valid_until=date.fromisoformat(details['valid_until']) if details.get('valid_until') else None,
            )
    return suppliers


def all_match(document):
    """A field_checks review marking every declared field as Match."""
    return {key: {'result': 'match', 'note': ''} for key, value in (document.details or {}).items() if value}


def registration_details(business_document='dti_registration', other_count=0):
    """The ``document_details`` form field of a valid registration."""
    import json
    keys = ['mayor_permit', 'business_permit', 'philgeps_registration', 'bir_registration', 'tax_clearance']
    if business_document:
        keys.append(business_document)
    details = {key: sample_details(key) for key in keys}
    details['other_eligibility'] = [{'document_title': f'Certificate {index + 1}'} for index in range(other_count)]
    return json.dumps(details)


def details_field(doc_type='mayor_permit', **overrides):
    """The ``details`` form field of a valid resubmission or renewal."""
    import json
    return json.dumps({**sample_details(doc_type), **overrides})
