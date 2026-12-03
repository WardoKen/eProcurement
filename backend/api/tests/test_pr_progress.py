"""Purchase Request progress per category group (api/pr_progress.py), as the
End User's Live Status, the PR detail and the BAC see it."""
import json
from datetime import date, timedelta

from django.db import connection
from django.test import TestCase
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

from api import audit
from api.models import (
    AuditLog, Category, PurchaseRequest, PurchaseRequestItem, Quotation, RFQ, Role, Supplier, User,
)
from api.tests.test_authorization import _login_as

PAPER, CHEM = 'Office Supplies', 'Agricultural Chemicals'


class PRProgressTests(TestCase):
    def setUp(self):
        role = Role.objects.get_or_create(name='buyer')[0]
        self.buyer = User.objects.create(username='buyer1', password_hash='x', role=role)
        _login_as(self.client, 'buyer', user=self.buyer)
        self.categories = {name: Category.objects.get_or_create(name=name)[0] for name in (PAPER, CHEM)}
        self.supplier_count = 0

    def _pr(self, *categories, status=PurchaseRequest.STATUS_MATCHED, pr_no='2026-12-010'):
        pr = PurchaseRequest.objects.create(
            entity_name='CTU Tuburan Campus', pr_no=pr_no, status=status, submitted_by='buyer1',
            office_section='Supply Office', date=date(2026, 12, 1), grand_total=1000,
        )
        for index, category in enumerate(categories):
            PurchaseRequestItem.objects.create(purchase_request=pr, item_description=f'Item {index}', category=category)
        return pr

    def _rfq(self, pr, category, status=RFQ.STATUS_SENT, responded=False, sent_at=None):
        self.supplier_count += 1
        rfq = RFQ.objects.create(
            purchase_request=pr, category=self.categories[category] if category else None,
            supplier=Supplier.objects.create(company_name=f'Supplier {self.supplier_count}', status='Approved'),
            subject='RFQ', message='m', status=status,
            sent_at=(sent_at or timezone.now()) if status != RFQ.STATUS_DRAFT else None,
        )
        if responded:
            rfq.submitted_pdf = 'uploads/reply.pdf'
            rfq.submitted_at = timezone.now()
            rfq.status = RFQ.STATUS_QUOTATION_RECEIVED
            rfq.save()
        return rfq

    def _record(self, pr):
        return next(r for r in self.client.get('/api/pr/list/').json() if r['id'] == pr.id)

    def _groups(self, record):
        return {g['category']: g for g in record['progress']['groups']}

    def test_single_category_pr_reads_as_before(self):
        pr = self._pr(PAPER, PAPER)
        self._rfq(pr, PAPER)
        record = self._record(pr)
        self.assertEqual(record['display_stage'], 'rfq_sent')
        self.assertEqual(record['display_status'], 'RFQ Sent')
        self.assertEqual(record['progress']['overall_label'], 'RFQ Sent')
        self.assertEqual(record['progress']['qualifier'], '')
        self.assertEqual(len(record['progress']['groups']), 1)

    def test_rfq_sent_for_one_of_two_categories(self):
        pr = self._pr(PAPER, CHEM, CHEM)
        self._rfq(pr, PAPER)
        self._rfq(pr, PAPER, status=RFQ.STATUS_DRAFT)
        record = self._record(pr)
        progress = record['progress']
        self.assertEqual(progress['overall_status'], 'supplier_matching')
        self.assertEqual(progress['overall_label'], 'Supplier Matching · RFQ sent for 1 of 2 categories')
        self.assertEqual(progress['step_reach']['rfq_sent'], 1)
        groups = self._groups(record)
        self.assertEqual((groups[PAPER]['status'], groups[PAPER]['item_count'], groups[PAPER]['rfqs_issued'],
                          groups[PAPER]['rfqs_sent'], groups[PAPER]['responses_received']), ('rfq_sent', 1, 2, 1, 0))
        self.assertEqual((groups[CHEM]['status'], groups[CHEM]['item_count'], groups[CHEM]['rfqs_sent']),
                         ('supplier_matching', 2, 0))
        # The existing totals still add up across groups.
        self.assertEqual((record['rfq_sent_count'], record['rfq_response_count']), (1, 0))

    def test_responses_for_one_group_are_not_completion(self):
        pr = self._pr(PAPER, CHEM)
        self._rfq(pr, PAPER, responded=True)
        self._rfq(pr, CHEM)
        progress = self._record(pr)['progress']
        self.assertEqual(progress['overall_status'], 'rfq_sent')
        self.assertEqual(progress['overall_label'], 'RFQ Sent · response received for 1 of 2 categories')

        # Completion is the BAC's decision for the whole PR: every group completes.
        _login_as(self.client, 'admin')
        response = self.client.patch(f'/api/pr/{pr.id}/status/', data=json.dumps({'status': 'approved'}),
                                     content_type='application/json')
        self.assertEqual(response.status_code, 200)
        progress = self._record(pr)['progress']
        self.assertEqual(progress['overall_label'], 'Completed')
        self.assertEqual({g['status'] for g in progress['groups']}, {'completed'})
        self.assertTrue(progress['step_dates']['completed'])

    def test_portal_quotation_counts_as_a_response(self):
        pr = self._pr(PAPER)
        rfq = self._rfq(pr, PAPER)
        Quotation.objects.create(supplier=rfq.supplier, purchase_request=pr, rfq=rfq, quoted_amount=10, status='submitted')
        RFQ.objects.filter(id=rfq.id).update(status=RFQ.STATUS_QUOTATION_RECEIVED)
        progress = self._record(pr)['progress']
        self.assertEqual(progress['overall_status'], 'supplier_response')
        self.assertTrue(progress['step_dates']['supplier_response'])

    def test_uncategorized_items_keep_the_pr_under_review(self):
        pr = self._pr(PAPER, None, status=PurchaseRequest.STATUS_IN_REVIEW)
        self._rfq(pr, PAPER)
        progress = self._record(pr)['progress']
        groups = {g['category']: g for g in progress['groups']}
        self.assertEqual(groups['Uncategorized']['status'], 'under_review')
        self.assertEqual(progress['overall_status'], 'under_review')
        self.assertEqual(progress['overall_label'], 'Under BAC Review · RFQ sent for 1 of 2 categories')

    def test_deleted_and_draft_rfqs_do_not_count(self):
        pr = self._pr(PAPER)
        self._rfq(pr, PAPER, status=RFQ.STATUS_DRAFT)
        deleted = self._rfq(pr, PAPER)
        deleted.soft_delete(self.buyer, 'Sent by mistake')
        progress = self._record(pr)['progress']
        self.assertEqual(progress['overall_status'], 'supplier_matching')
        self.assertEqual(progress['groups'][0]['rfqs_sent'], 0)
        self.assertEqual(progress['groups'][0]['rfqs_issued'], 1)

    def test_step_dates_come_from_recorded_timestamps(self):
        pr = self._pr(PAPER, CHEM, status=PurchaseRequest.STATUS_IN_REVIEW)
        numbered = audit.record(None, AuditLog.ACTION_UPDATED, pr, changes={'pr_no': {'before': None, 'after': pr.pr_no}})
        items = {i.category: i for i in pr.line_items.all()}
        PurchaseRequestItem.objects.filter(id=items[CHEM].id).update(category=None)

        # The BAC assigns both categories (an audited change), then sends one RFQ.
        _login_as(self.client, 'admin')
        response = self.client.post(f'/api/pr/{pr.id}/items/categories/', data=json.dumps({'assignments': [
            {'item_id': items[CHEM].id, 'category': CHEM}, {'item_id': items[PAPER].id, 'category': PAPER},
        ]}), content_type='application/json')
        self.assertEqual(response.status_code, 200)
        categorized = AuditLog.objects.filter(entity_type='purchase_request', entity_id=pr.id).latest('created_at')
        sent_at = timezone.now() - timedelta(hours=1)
        self._rfq(pr, PAPER, sent_at=sent_at)

        detail = self.client.get(f'/api/pr/{pr.id}/details/').json()['progress']
        groups = {g['category']: g for g in detail['groups']}
        self.assertEqual(detail['step_dates']['submitted'], pr.created_at.isoformat())
        self.assertEqual(detail['step_dates']['under_review'], numbered.created_at.isoformat())
        # Only the item whose category changed has an assignment entry, so the
        # PAPER group (assigned when the PR was created) has no recorded date.
        self.assertEqual(groups[CHEM]['step_dates']['supplier_matching'], categorized.created_at.isoformat())
        self.assertIsNone(groups[PAPER]['step_dates']['supplier_matching'])
        self.assertIsNone(detail['step_dates']['supplier_matching'])
        self.assertEqual(groups[PAPER]['step_dates']['rfq_sent'], sent_at.isoformat())
        # Steps not reached have no entry at all.
        self.assertNotIn('rfq_sent', groups[CHEM]['step_dates'])

    def test_category_assignment_sets_the_stored_status(self):
        pr = self._pr(None, None, status=PurchaseRequest.STATUS_IN_REVIEW)
        first, second = pr.line_items.order_by('id')
        _login_as(self.client, 'admin')
        url = f'/api/pr/{pr.id}/items/categories/'
        self.client.post(url, data=json.dumps({'assignments': [{'item_id': first.id, 'category': PAPER}]}),
                         content_type='application/json')
        pr.refresh_from_db()
        self.assertEqual(pr.status, PurchaseRequest.STATUS_IN_REVIEW)
        self.client.post(url, data=json.dumps({'assignments': [{'item_id': second.id, 'category': CHEM}]}),
                         content_type='application/json')
        pr.refresh_from_db()
        self.assertEqual(pr.status, PurchaseRequest.STATUS_MATCHED)

    def test_dashboard_counts_still_use_the_stored_status(self):
        pr = self._pr(PAPER, CHEM)
        self._rfq(pr, PAPER, responded=True)
        _login_as(self.client, 'admin')
        breakdown = {row['status']: row['count'] for row in
                     self.client.get('/api/admin/dashboard-summary/').json()['pr_status_breakdown']}
        self.assertEqual(breakdown.get('matched'), 1)
        self.assertFalse(breakdown.get('approved'))

    def test_suppliers_never_get_the_progress(self):
        pr = self._pr(PAPER)
        rfq = self._rfq(pr, PAPER)
        _login_as(self.client, 'supplier', supplier=rfq.supplier)
        detail = self.client.get(f'/api/pr/{pr.id}/details/').json()
        self.assertIsNone(detail['progress'])

    def test_list_queries_do_not_grow_with_prs(self):
        _login_as(self.client, 'admin')
        pr = self._pr(PAPER, CHEM, pr_no='2026-12-020')
        self._rfq(pr, PAPER)
        self.client.get('/api/pr/list/')
        with CaptureQueriesContext(connection) as few:
            self.client.get('/api/pr/list/')
        for index in range(4):
            more = self._pr(PAPER, CHEM, pr_no=f'2026-12-03{index}')
            self._rfq(more, CHEM, responded=True)
        with CaptureQueriesContext(connection) as many:
            self.client.get('/api/pr/list/')
        self.assertEqual(len(few), len(many))
