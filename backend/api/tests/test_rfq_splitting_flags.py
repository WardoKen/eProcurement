"""Possible-contract-splitting flags on the RFQ Management screen and export.

* An RFQ issued despite the splitting warning (it carries the BAC's
  justification) is flagged ``flagged``.
* The earlier PRs counted in that warning - same office and category - are
  flagged ``linked`` and name the PR that was flagged.
* RFQs for other categories on those PRs, and unrelated PRs, are not flagged.
* ``status=splitting`` lists only flagged and linked RFQs, on screen and in
  the CSV export, which also gains a "Possible Splitting" column.
"""
import csv
from datetime import timedelta

from django.test import TestCase
from django.utils import timezone

from api.models import Category, PurchaseRequest, PurchaseRequestItem, RFQ, Supplier
from api.rfq import procurement_checks
from api.tests.test_authorization import _csv_body, _login_as

SVP = 'Small Value Procurement'


class SplittingFlagTests(TestCase):
    def setUp(self):
        _login_as(self.client, 'admin')
        self.supplies = Category.objects.create(name='Office Supplies')
        self.it = Category.objects.create(name='IT Equipment')
        self.supplier = Supplier.objects.create(company_name='Acme Corp', email='acme@example.com', status='Approved')
        now = timezone.now()

        # Earlier PR: ₱1.5M of office supplies plus some IT equipment.
        self.earlier = self._pr('2026-11-001', 'ICT Office', [(self.supplies, 1_500_000), (self.it, 80_000)])
        self.earlier_rfq = self._rfq('RFQ-A', self.earlier, self.supplies, now - timedelta(days=10))
        self.earlier_it_rfq = self._rfq('RFQ-A-IT', self.earlier, self.it, now - timedelta(days=10))

        # Later PR, same office (different spacing/case) and category: ₱1M -> ₱2.5M combined.
        self.later = self._pr('2026-11-002', '  ict   office', [(self.supplies, 1_000_000)])
        check = procurement_checks.find_possible_splitting(self.later, self.supplies, SVP)
        self.assertIsNotNone(check)
        self.later_rfq = self._rfq('RFQ-B', self.later, self.supplies, now)
        self.later_rfq.splitting_justification = 'Separate requirement approved in a later APP revision.'
        self.later_rfq.splitting_justified_by_username = 'bac'
        self.later_rfq.splitting_justified_at = now
        self.later_rfq.splitting_check = {k: v for k, v in check.items() if k != 'message'}
        self.later_rfq.save()

        # Another office: never flagged.
        self.other = self._pr('2026-11-003', 'Registrar', [(self.supplies, 1_900_000)])
        self.other_rfq = self._rfq('RFQ-C', self.other, self.supplies, now)

    def _pr(self, pr_no, office, items):
        pr = PurchaseRequest.objects.create(entity_name='CTU', pr_no=pr_no, office_section=office,
                                            grand_total=sum(amount for _, amount in items))
        for category, amount in items:
            PurchaseRequestItem.objects.create(purchase_request=pr, item_description=category.name, quantity=1,
                                               unit_cost=amount, total_cost=amount, category=category.name)
        return pr

    def _rfq(self, rfq_no, pr, category, sent_at):
        return RFQ.objects.create(
            rfq_no=rfq_no, purchase_request=pr, category=category, supplier=self.supplier,
            subject='RFQ', message='m', mode_of_procurement=SVP, status=RFQ.STATUS_SENT, sent_at=sent_at,
        )

    def _flags(self, query=''):
        response = self.client.get(f'/api/rfqs/responses/?group_by=pr{query}')
        self.assertEqual(response.status_code, 200)
        groups = response.json()['purchase_requests']
        flags = {rfq['rfq_no']: rfq['splitting_flag'] for group in groups for rfq in group['rfqs']}
        return groups, flags

    def test_flagged_and_linked_rfqs(self):
        groups, flags = self._flags()

        self.assertEqual(flags['RFQ-B']['kind'], 'flagged')
        self.assertEqual(flags['RFQ-B']['combined_total'], 2_500_000.0)
        self.assertEqual(flags['RFQ-B']['related_pr_nos'], ['2026-11-001'])
        self.assertEqual(flags['RFQ-A'], {'kind': 'linked', 'flagged_by': [{'pr_id': self.later.id, 'pr_no': '2026-11-002'}]})
        # Same PR, other category; and another office.
        self.assertIsNone(flags['RFQ-A-IT'])
        self.assertIsNone(flags['RFQ-C'])

        by_pr = {group['purchase_request']['pr_no']: group for group in groups}
        self.assertEqual(by_pr['2026-11-001']['rfq_summary']['splitting_flag_count'], 1)
        self.assertEqual(by_pr['2026-11-003']['rfq_summary']['splitting_flag_count'], 0)
        categories = {c['category']: c['splitting_flag_count'] for c in by_pr['2026-11-001']['categories']}
        self.assertEqual(categories, {'Office Supplies': 1, 'IT Equipment': 0})

    def test_linked_flag_lists_each_flagged_pr_once(self):
        # The flagged PR was sent to a second supplier, with its own justification.
        second = Supplier.objects.create(company_name='Beta Corp', email='beta@example.com', status='Approved')
        RFQ.objects.create(
            rfq_no='RFQ-B2', purchase_request=self.later, category=self.supplies, supplier=second,
            subject='RFQ', message='m', mode_of_procurement=SVP, status=RFQ.STATUS_SENT, sent_at=timezone.now(),
            splitting_justification=self.later_rfq.splitting_justification, splitting_check=self.later_rfq.splitting_check,
        )
        _, flags = self._flags()
        self.assertEqual(len(flags['RFQ-A']['flagged_by']), 1)

    def test_splitting_filter(self):
        _, flags = self._flags('&status=splitting')
        self.assertEqual(set(flags), {'RFQ-A', 'RFQ-B'})

    def test_splitting_filter_with_nothing_flagged(self):
        RFQ.objects.update(splitting_justification='', splitting_check=None)
        _, flags = self._flags('&status=splitting')
        self.assertEqual(flags, {})

    def test_export_column_and_filter(self):
        response = self.client.get('/api/admin/export/rfqs/?status=splitting')
        self.assertEqual(response.status_code, 200)
        header, *rows = list(csv.reader(_csv_body(response).splitlines()))
        by_rfq = {row[0]: dict(zip(header, row)) for row in rows}

        self.assertEqual(set(by_rfq), {'RFQ-A', 'RFQ-B'})
        self.assertEqual(by_rfq['RFQ-B']['Possible Splitting'], 'Flagged (justified)')
        self.assertEqual(by_rfq['RFQ-B']['Splitting Justified By'], 'bac')
        self.assertEqual(by_rfq['RFQ-A']['Possible Splitting'], 'Linked to 2026-11-002')
