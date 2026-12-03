"""The audit trail, soft delete and account deactivation.

* AuditLog is append-only and hash-chained; tampering is detected.
* PRs, suppliers and draft RFQs are soft-deleted with a reason, hidden from
  lists, matching and reports, and can be restored.
* Deactivated accounts cannot sign in; deactivated suppliers are not
  matched and get no RFQs, while their history stays visible.
* The important actions write an audit entry with the right actor, record
  and changes, and never a password, hash or token.
"""
import csv
import io
import json
from unittest.mock import patch

from django.core.management import call_command
from django.db import connection
from django.test import TestCase

from api import audit
from api.models import (
    AuditLog, Category, PRNumberFormat, PurchaseRequest, PurchaseRequestItem, Quotation, RFQ, Role, Supplier,
    SupplierDocument, User,
)
from api.tests.test_authorization import _login_as
from api.tests.test_category_grouped_matching import make_eligible_supplier
from api.views import hash_password
from api.tests.document_helpers import details_field

REASON = 'Uploaded twice by mistake, keeping the other copy'


def _json(client, method, url, body=None):
    return getattr(client, method)(url, data=json.dumps(body or {}), content_type='application/json')


def _entries(**filters):
    return list(AuditLog.objects.filter(**filters).order_by('id'))


class AuditLogImmutabilityTests(TestCase):
    def setUp(self):
        self.admin = _login_as(self.client, 'admin')
        self.entry = audit.record(None, AuditLog.ACTION_UPDATED, entity_type=audit.ENTITY_SETTINGS,
                                  entity_label='PR number format', actor=self.admin,
                                  changes={'prefix': {'before': '', 'after': 'CTU'}})

    def test_entries_cannot_be_updated_or_deleted(self):
        self.entry.reason = 'tampered'
        with self.assertRaises(PermissionError):
            self.entry.save()
        with self.assertRaises(PermissionError):
            self.entry.delete()
        with self.assertRaises(PermissionError):
            AuditLog.objects.filter(id=self.entry.id).update(reason='tampered')
        with self.assertRaises(PermissionError):
            AuditLog.objects.all().delete()
        self.assertEqual(AuditLog.objects.get(id=self.entry.id).reason, '')

    def test_chain_verifies(self):
        audit.record(None, AuditLog.ACTION_EXPORTED, entity_type=audit.ENTITY_REPORT, entity_label='RFQ report')
        result = audit.verify_audit_chain()
        self.assertTrue(result['ok'])
        self.assertEqual(result['count'], AuditLog.objects.count())

        out = io.StringIO()
        call_command('verify_audit_log', stdout=out)
        self.assertIn('Verified', out.getvalue())

    def test_editing_a_row_in_the_database_breaks_the_chain_at_that_row(self):
        second = audit.record(None, AuditLog.ACTION_EXPORTED, entity_type=audit.ENTITY_REPORT, entity_label='RFQ report')
        audit.record(None, AuditLog.ACTION_EXPORTED, entity_type=audit.ENTITY_REPORT, entity_label='PR report')
        with connection.cursor() as cursor:
            cursor.execute('UPDATE audit_log SET entity_label = %s WHERE id = %s', ['Changed by hand', second.id])

        result = audit.verify_audit_chain()
        self.assertFalse(result['ok'])
        self.assertEqual(result['broken']['id'], second.id)

        with self.assertRaises(SystemExit):
            call_command('verify_audit_log', stdout=io.StringIO())

    def test_removing_a_row_breaks_the_chain_at_the_next_row(self):
        second = audit.record(None, AuditLog.ACTION_EXPORTED, entity_type=audit.ENTITY_REPORT, entity_label='a')
        third = audit.record(None, AuditLog.ACTION_EXPORTED, entity_type=audit.ENTITY_REPORT, entity_label='b')
        with connection.cursor() as cursor:
            cursor.execute('DELETE FROM audit_log WHERE id = %s', [second.id])
        result = audit.verify_audit_chain()
        self.assertFalse(result['ok'])
        self.assertEqual(result['broken']['id'], third.id)

    def test_sensitive_values_are_never_stored(self):
        entry = audit.record(None, AuditLog.ACTION_UPDATED, entity_type=audit.ENTITY_USER, changes={
            'password': 'hunter2-secret',
            'password_hash': hash_password('hunter2-secret'),
            'reset_token': 'abc123',
            'GEMINI_API_KEY': 'key-value',
            'nested': {'new_password': 'x', 'full_name': 'Ana Reyes'},
            'value': hash_password('another'),
        })
        stored = json.dumps(AuditLog.objects.get(id=entry.id).changes)
        for secret in ('hunter2-secret', 'abc123', 'key-value'):
            self.assertNotIn(secret, stored)
        self.assertNotIn(':', json.loads(stored)['value'])
        self.assertIn('Ana Reyes', stored)


class AuditEndpointsTests(TestCase):
    def setUp(self):
        self.admin = _login_as(self.client, 'admin')
        audit.record(None, AuditLog.ACTION_DELETED, entity_type=audit.ENTITY_PR, entity_id=7,
                     entity_label='PR 2026-12-001', reason=REASON, actor=self.admin)
        audit.record(None, AuditLog.ACTION_LOGIN, entity_type=audit.ENTITY_USER, entity_label='someone')

    def test_admin_only(self):
        for role in ('buyer', 'supplier'):
            client = self.client_class()
            _login_as(client, role)
            for url in ('/api/audit/', '/api/audit/export/', '/api/audit/verify/', '/api/audit/history/purchase_request/7/'):
                self.assertEqual(client.get(url).status_code, 403, url)
        anonymous = self.client_class()
        self.assertEqual(anonymous.get('/api/audit/').status_code, 401)

    def test_list_filters_search_and_pages(self):
        body = self.client.get('/api/audit/', {'search': '2026-12-001'}).json()
        self.assertEqual(body['count'], 1)
        row = body['results'][0]
        self.assertEqual(row['action'], 'deleted')
        self.assertEqual(row['reason'], REASON)
        self.assertTrue(row['highlight_reason'])
        self.assertEqual(row['actor_username'], self.admin.username)

        self.assertEqual(self.client.get('/api/audit/', {'action': 'login'}).json()['count'], 1)
        self.assertEqual(self.client.get('/api/audit/', {'role': 'none'}).json()['count'], 1)
        paged = self.client.get('/api/audit/', {'page_size': 1, 'page': 2}).json()
        self.assertEqual((paged['page'], paged['num_pages'], len(paged['results'])), (2, 2, 1))

    def test_csv_export_works_and_is_itself_logged(self):
        response = self.client.get('/api/audit/export/', {'action': 'deleted'})
        self.assertEqual(response.status_code, 200)
        rows = list(csv.reader(io.StringIO(b''.join(response.streaming_content).decode('utf-8'))))
        self.assertEqual(rows[0][0], 'Date/time')
        self.assertEqual(len(rows), 2)
        self.assertIn(REASON, rows[1])
        exported = AuditLog.objects.filter(action='exported').last()
        self.assertEqual(exported.entity_label, 'Audit trail (CSV)')
        self.assertEqual(exported.changes['filters'], {'action': 'deleted'})

    def test_integrity_check(self):
        body = self.client.get('/api/audit/verify/').json()
        self.assertEqual(body, {'ok': True, 'count': 2})

    def test_record_history(self):
        body = self.client.get('/api/audit/history/purchase_request/7/').json()
        self.assertEqual([row['entity_label'] for row in body['results']], ['PR 2026-12-001'])
        self.assertEqual(self.client.get('/api/audit/history/nonsense/7/').status_code, 404)


class PRSoftDeleteTests(TestCase):
    def setUp(self):
        self.admin = _login_as(self.client, 'admin')
        self.category = Category.objects.get_or_create(name='Office Supplies')[0]
        self.pr = PurchaseRequest.objects.create(
            entity_name='CTU', pr_no='2026-12-001', status=PurchaseRequest.STATUS_MATCHED,
            category=self.category.name, grand_total=500,
        )
        PurchaseRequestItem.objects.create(purchase_request=self.pr, item_description='Bond paper',
                                           quantity=5, unit_cost=100, total_cost=500, category=self.category.name)
        self.supplier = make_eligible_supplier('Cebu Office Depot', self.category)

    def _delete(self, reason=REASON):
        return _json(self.client, 'delete', f'/api/pr/{self.pr.id}/', {'reason': reason})

    def test_reason_is_required(self):
        for reason in ('', 'too short'):
            response = self._delete(reason)
            self.assertEqual(response.status_code, 400)
            self.assertIn('reason', response.json()['errors'])
        self.assertTrue(PurchaseRequest.objects.filter(id=self.pr.id).exists())

    def test_delete_hides_the_pr_everywhere_and_restore_brings_it_back(self):
        self.pr.is_posted = True
        self.pr.save(update_fields=['is_posted'])
        draft = RFQ.objects.create(purchase_request=self.pr, supplier=self.supplier, subject='s', message='m')

        self.assertEqual(self._delete().status_code, 200)

        self.pr.refresh_from_db()
        self.assertTrue(self.pr.is_deleted)
        self.assertEqual((self.pr.deleted_by_id, self.pr.delete_reason), (self.admin.id, REASON))
        self.assertTrue(RFQ.all_objects.get(id=draft.id).is_deleted)
        self.assertEqual(self.client.get('/api/pr/list/').json(), [])
        self.assertEqual(self.client.get(f'/api/pr/{self.pr.id}/supplier-match/').status_code, 404)
        self.assertNotIn('2026-12-001', self.client.get('/api/public/opportunities/').content.decode())
        summary = self.client.get('/api/admin/dashboard-summary/').json()
        self.assertEqual(summary['total_purchase_requests'], 0)
        supplier_client = self.client_class()
        _login_as(supplier_client, 'supplier', supplier=self.supplier)
        self.assertEqual(supplier_client.get(f'/api/suppliers/{self.supplier.id}/rfqs/').json()['rfqs'], [])
        self.assertNotIn('2026-12-001', supplier_client.get(f'/api/suppliers/{self.supplier.id}/opportunities/').content.decode())

        shown = self.client.get('/api/pr/list/', {'show_deleted': '1'}).json()
        self.assertEqual(len(shown), 1)
        self.assertEqual((shown[0]['is_deleted'], shown[0]['delete_reason'], shown[0]['deleted_by']),
                         (True, REASON, self.admin.username))

        entry = AuditLog.objects.get(action='deleted', entity_type='purchase_request')
        self.assertEqual((entry.entity_id, entry.reason, entry.actor_user_id), (self.pr.id, REASON, self.admin.id))
        self.assertEqual(entry.changes['draft_rfqs_hidden'], [f'Draft RFQ #{draft.id}'])

        self.assertEqual(_json(self.client, 'post', f'/api/pr/{self.pr.id}/restore/').status_code, 200)
        self.assertEqual(len(self.client.get('/api/pr/list/').json()), 1)
        self.assertFalse(RFQ.all_objects.get(id=draft.id).is_deleted)
        self.assertTrue(AuditLog.objects.filter(action='restored', entity_id=self.pr.id).exists())

    def test_pr_with_a_sent_rfq_cannot_be_deleted(self):
        RFQ.objects.create(purchase_request=self.pr, supplier=self.supplier, subject='s', message='m',
                           rfq_no='RFQ-2026-12-001:01', status=RFQ.STATUS_SENT)
        response = self._delete()
        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.json()['message'], "This PR already has RFQs sent to suppliers and can't be deleted.")
        self.assertFalse(PurchaseRequest.all_objects.get(id=self.pr.id).is_deleted)

    def test_pr_with_a_received_quotation_cannot_be_deleted(self):
        Quotation.objects.create(supplier=self.supplier, purchase_request=self.pr, quoted_amount=100,
                                 status=Quotation.STATUS_SUBMITTED)
        self.assertEqual(self._delete().status_code, 409)

    def test_deleted_pr_number_is_never_reused(self):
        self._delete()
        with self.assertRaises(Exception):
            PurchaseRequest.objects.create(entity_name='CTU', pr_no='2026-12-001')

    def test_models_refuse_a_hard_delete(self):
        with self.assertRaises(PermissionError):
            self.pr.delete()


class DraftRFQDeleteTests(TestCase):
    def setUp(self):
        self.admin = _login_as(self.client, 'admin')
        self.category = Category.objects.get_or_create(name='Office Supplies')[0]
        self.pr = PurchaseRequest.objects.create(entity_name='CTU', pr_no='2026-12-002')
        self.supplier = make_eligible_supplier('Cebu Office Depot', self.category)

    def test_only_drafts_can_be_deleted_and_restored(self):
        draft = RFQ.objects.create(purchase_request=self.pr, supplier=self.supplier, subject='s', message='m')
        sent = RFQ.objects.create(purchase_request=self.pr, supplier=self.supplier, subject='s', message='m',
                                  rfq_no='RFQ-2026-12-002:01', status=RFQ.STATUS_SENT)

        self.assertEqual(_json(self.client, 'delete', f'/api/rfqs/{draft.id}/', {'reason': 'short'}).status_code, 400)
        self.assertEqual(_json(self.client, 'delete', f'/api/rfqs/{draft.id}/', {'reason': REASON}).status_code, 200)
        self.assertEqual(_json(self.client, 'delete', f'/api/rfqs/{sent.id}/', {'reason': REASON}).status_code, 409)
        self.assertEqual(self.client.get(f'/api/pr/{self.pr.id}/rfq/').json()['rfqs'][0]['id'], sent.id)
        self.assertEqual(_json(self.client, 'post', f'/api/rfqs/{draft.id}/restore/').status_code, 200)
        self.assertEqual(len(self.client.get(f'/api/pr/{self.pr.id}/rfq/').json()['rfqs']), 2)


class SupplierDeleteAndDeactivateTests(TestCase):
    def setUp(self):
        self.admin = _login_as(self.client, 'admin')
        self.category = Category.objects.get_or_create(name='Office Supplies')[0]
        self.pr = PurchaseRequest.objects.create(
            entity_name='CTU', pr_no='2026-12-003', status=PurchaseRequest.STATUS_MATCHED, category=self.category.name,
        )
        PurchaseRequestItem.objects.create(purchase_request=self.pr, item_description='Bond paper',
                                           quantity=1, unit_cost=100, total_cost=100, category=self.category.name)
        self.supplier = make_eligible_supplier('Cebu Office Depot', self.category)
        self.login = User.objects.create(username='cebuoffice', password_hash=hash_password('correct-horse'),
                                         role=Role.objects.get_or_create(name='supplier')[0], supplier=self.supplier)

    def _matched(self):
        groups = self.client.get(f'/api/pr/{self.pr.id}/supplier-match/').json()['groups']
        return [s['company_name'] for group in groups for s in group['suppliers']]

    def test_supplier_delete_needs_a_reason_and_is_restorable(self):
        self.assertEqual(_json(self.client, 'delete', f'/api/suppliers/{self.supplier.id}/').status_code, 400)
        draft = RFQ.objects.create(purchase_request=self.pr, supplier=self.supplier, subject='s', message='m')

        self.assertEqual(_json(self.client, 'delete', f'/api/suppliers/{self.supplier.id}/', {'reason': REASON}).status_code, 200)
        self.assertEqual(self._matched(), [])
        self.assertTrue(RFQ.all_objects.get(id=draft.id).is_deleted)
        self.assertEqual([s['id'] for s in self.client.get('/api/suppliers/').json()], [])
        deleted = self.client.get('/api/suppliers/', {'show_deleted': '1'}).json()
        self.assertEqual((deleted[0]['is_deleted'], deleted[0]['delete_reason']), (True, REASON))
        login = self.client_class().post('/api/login/', data=json.dumps({
            'username': 'cebuoffice', 'password': 'correct-horse', 'role': 'supplier'}), content_type='application/json')
        self.assertEqual(login.status_code, 403)

        self.assertEqual(_json(self.client, 'post', f'/api/suppliers/{self.supplier.id}/restore/').status_code, 200)
        self.assertEqual(self._matched(), ['Cebu Office Depot'])
        self.assertFalse(RFQ.all_objects.get(id=draft.id).is_deleted)

    def test_supplier_with_rfqs_awaiting_response_cannot_be_deleted(self):
        RFQ.objects.create(purchase_request=self.pr, supplier=self.supplier, subject='s', message='m',
                           rfq_no='RFQ-2026-12-003:01', status=RFQ.STATUS_SENT)
        response = _json(self.client, 'delete', f'/api/suppliers/{self.supplier.id}/', {'reason': REASON})
        self.assertEqual(response.status_code, 409)
        self.assertIn('Deactivate the supplier instead', response.json()['message'])

    def test_deactivated_supplier_keeps_history_but_is_not_matched_and_gets_no_rfqs(self):
        old_rfq = RFQ.objects.create(purchase_request=self.pr, supplier=self.supplier, subject='s', message='m',
                                     rfq_no='RFQ-2026-12-003:01', status=RFQ.STATUS_COMPLETED)
        supplier_client = self.client_class()
        _login_as(supplier_client, 'supplier', user=self.login, supplier=self.supplier)

        self.assertEqual(_json(self.client, 'post', f'/api/suppliers/{self.supplier.id}/deactivate/', {'reason': 'x'}).status_code, 400)
        response = _json(self.client, 'post', f'/api/suppliers/{self.supplier.id}/deactivate/', {'reason': 'Business permit revoked by the LGU'})
        self.assertEqual(response.status_code, 200)

        self.assertEqual(self._matched(), [])
        issue = _json(self.client, 'post', f'/api/pr/{self.pr.id}/rfq/', {'supplier_id': self.supplier.id})
        self.assertEqual(issue.status_code, 400)
        self.assertIn('deactivated', issue.json()['message'])
        # Signed-in sessions end, and a new sign-in is refused with a clear message.
        self.assertEqual(supplier_client.get(f'/api/suppliers/{self.supplier.id}/rfqs/').status_code, 401)
        login = self.client_class().post('/api/login/', data=json.dumps({
            'username': 'cebuoffice', 'password': 'correct-horse', 'role': 'supplier'}), content_type='application/json')
        self.assertEqual(login.status_code, 403)
        self.assertIn('deactivated', login.json()['message'])
        # History stays: listed, and its past RFQ still names it.
        listed = {s['id']: s for s in self.client.get('/api/suppliers/').json()}
        self.assertFalse(listed[self.supplier.id]['is_active'])
        self.assertEqual(listed[self.supplier.id]['deactivated_by'], self.admin.username)
        self.assertEqual(self.client.get(f'/api/pr/{self.pr.id}/rfq/').json()['rfqs'][0]['supplier_name'], 'Cebu Office Depot')
        self.assertEqual(RFQ.objects.get(id=old_rfq.id).supplier.company_name, 'Cebu Office Depot')
        self.assertEqual(self.client.get('/api/admin/dashboard-summary/').json()['total_suppliers'], 0)

        self.assertEqual(_json(self.client, 'post', f'/api/suppliers/{self.supplier.id}/reactivate/', {'reason': 'Permit renewed and verified'}).status_code, 200)
        self.assertEqual(self._matched(), ['Cebu Office Depot'])
        actions = [entry.action for entry in _entries(entity_type='supplier', entity_id=self.supplier.id)]
        self.assertEqual(actions[-2:], ['deactivated', 'reactivated'])


class AccountDeactivationTests(TestCase):
    def setUp(self):
        self.admin = _login_as(self.client, 'admin')
        self.buyer = User.objects.create(username='enduser1', password_hash=hash_password('correct-horse'),
                                         role=Role.objects.get_or_create(name='buyer')[0], email='e@example.com')

    def _sign_in(self):
        return self.client_class().post('/api/login/', data=json.dumps({
            'username': 'enduser1', 'password': 'correct-horse', 'role': 'buyer'}), content_type='application/json')

    def test_deactivated_user_cannot_sign_in_and_can_be_reactivated(self):
        url = f'/api/users/{self.buyer.id}/deactivate/'
        self.assertEqual(_json(self.client, 'post', url, {'reason': ''}).status_code, 400)
        self.assertEqual(_json(self.client, 'post', url, {'reason': 'Transferred to another campus'}).status_code, 200)

        response = self._sign_in()
        self.assertEqual(response.status_code, 403)
        self.assertIn('deactivated', response.json()['message'])
        failed = AuditLog.objects.filter(action='login_failed').last()
        self.assertEqual(failed.changes, {'username': 'enduser1', 'why': 'account deactivated'})

        account = next(a for a in self.client.get('/api/buyer-accounts/').json() if a['id'] == self.buyer.id)
        self.assertEqual((account['is_active'], account['deactivation_reason']), (False, 'Transferred to another campus'))

        reactivate = _json(self.client, 'post', f'/api/users/{self.buyer.id}/reactivate/', {'reason': 'Returned to this campus'})
        self.assertEqual(reactivate.status_code, 200)
        self.assertEqual(self._sign_in().status_code, 200)

    def test_wrong_password_does_not_reveal_deactivation(self):
        _json(self.client, 'post', f'/api/users/{self.buyer.id}/deactivate/', {'reason': 'Transferred to another campus'})
        response = self.client_class().post('/api/login/', data=json.dumps({
            'username': 'enduser1', 'password': 'wrong-password', 'role': 'buyer'}), content_type='application/json')
        self.assertEqual(response.status_code, 401)

    def test_admin_cannot_deactivate_themselves_or_supplier_logins(self):
        self.assertEqual(_json(self.client, 'post', f'/api/users/{self.admin.id}/deactivate/', {'reason': REASON}).status_code, 409)
        supplier_login = User.objects.create(username='s1', password_hash='x', role=Role.objects.get_or_create(name='supplier')[0])
        self.assertEqual(_json(self.client, 'post', f'/api/users/{supplier_login.id}/deactivate/', {'reason': REASON}).status_code, 404)

    def test_only_admins_can_deactivate(self):
        client = self.client_class()
        _login_as(client, 'buyer')
        self.assertEqual(_json(client, 'post', f'/api/users/{self.buyer.id}/deactivate/', {'reason': REASON}).status_code, 403)


class ActionLoggingTests(TestCase):
    """Each important action writes an entry with the right actor, record and changes."""

    def setUp(self):
        self.admin = _login_as(self.client, 'admin')

    def test_sign_in_failure_and_sign_out(self):
        buyer = User.objects.create(username='enduser2', password_hash=hash_password('correct-horse'),
                                    role=Role.objects.get_or_create(name='buyer')[0])
        client = self.client_class()
        client.post('/api/login/', data=json.dumps({'username': 'enduser2', 'password': 'nope-nope', 'role': 'buyer'}),
                    content_type='application/json', HTTP_USER_AGENT='TestBrowser/1.0', REMOTE_ADDR='10.1.2.3')
        client.post('/api/login/', data=json.dumps({'username': 'enduser2', 'password': 'correct-horse', 'role': 'buyer'}),
                    content_type='application/json')
        client.post('/api/logout/')

        failed, login, logout = _entries(action__in=['login_failed', 'login', 'logout'])
        self.assertEqual((failed.action, failed.actor_user_id, failed.entity_label), ('login_failed', None, 'enduser2'))
        self.assertEqual((failed.ip_address, failed.user_agent), ('10.1.2.3', 'TestBrowser/1.0'))
        self.assertNotIn('nope-nope', json.dumps(failed.changes))
        self.assertEqual((login.actor_user_id, login.actor_role, login.entity_id), (buyer.id, 'buyer', buyer.id))
        self.assertEqual((logout.action, logout.actor_user_id), ('logout', buyer.id))

    def test_password_reset_request_and_completion(self):
        buyer = User.objects.create(username='enduser3', password_hash='x', email='enduser3@example.com',
                                    role=Role.objects.get_or_create(name='buyer')[0])
        with patch('api.views._send_email'), patch('api.views.secrets.token_urlsafe', return_value='raw-token-value'):
            self.client_class().post('/api/forgot-password/', data=json.dumps({'username_or_email': 'enduser3'}),
                                     content_type='application/json')
        self.client_class().post('/api/reset-password/', data=json.dumps({
            'token': 'raw-token-value', 'new_password': 'a-brand-new-pass'}), content_type='application/json')

        stages = [entry.changes['stage'] for entry in _entries(action='password_reset', entity_id=buyer.id)]
        self.assertEqual(stages, ['link requested', 'completed from the emailed link'])
        everything = json.dumps([entry.changes for entry in AuditLog.objects.all()])
        self.assertNotIn('raw-token-value', everything)
        self.assertNotIn('a-brand-new-pass', everything)

    def test_pr_status_change_and_category_assignment(self):
        category = Category.objects.get_or_create(name='Office Supplies')[0]
        pr = PurchaseRequest.objects.create(entity_name='CTU', pr_no='2026-12-004', status=PurchaseRequest.STATUS_IN_REVIEW)
        item = PurchaseRequestItem.objects.create(purchase_request=pr, item_description='Paper', quantity=1, unit_cost=1)

        self.client.post(f'/api/pr/{pr.id}/items/categories/', data=json.dumps({
            'assignments': [{'item_id': item.id, 'category': category.name}]}), content_type='application/json')
        _json(self.client, 'patch', f'/api/pr/{pr.id}/status/', {'status': 'approved'})

        assigned, approved = _entries(entity_type='purchase_request', entity_id=pr.id)
        self.assertEqual(assigned.changes[f'item {item.id} category'], {'before': None, 'after': 'Office Supplies'})
        self.assertEqual(assigned.changes['status'], {'before': 'in_review', 'after': 'matched'})
        self.assertEqual((approved.action, approved.actor_user_id, approved.entity_label),
                         ('approved', self.admin.id, 'PR 2026-12-004'))

    def test_pr_edit_records_before_and_after_and_soft_deletes_removed_items(self):
        pr = PurchaseRequest.objects.create(entity_name='CTU', purpose='Old purpose')
        keep = PurchaseRequestItem.objects.create(purchase_request=pr, item_description='Paper', quantity=1, unit_cost=10)
        drop = PurchaseRequestItem.objects.create(purchase_request=pr, item_description='Ink', quantity=1, unit_cost=5)

        response = _json(self.client, 'patch', f'/api/pr/{pr.id}/edit/', {
            'entity_name': 'CTU', 'purpose': 'New purpose', 'reason': 'Corrected the purpose',
            'items': [{'id': keep.id, 'item_description': 'Paper', 'quantity': 2, 'unit_cost': 10}],
        })
        self.assertEqual(response.status_code, 200, response.content)

        entry = AuditLog.objects.get(action='updated', entity_id=pr.id)
        self.assertEqual(entry.reason, 'Corrected the purpose')
        self.assertEqual(entry.changes['purpose'], {'before': 'Old purpose', 'after': 'New purpose'})
        self.assertEqual(entry.changes['items_removed'][0]['item_description'], 'Ink')
        removed = PurchaseRequestItem.all_objects.get(id=drop.id)
        self.assertEqual((removed.is_deleted, removed.delete_reason), (True, 'Corrected the purpose'))
        self.assertEqual(list(pr.line_items.values_list('id', flat=True)), [keep.id])

    def test_settings_change_and_report_export(self):
        _json(self.client, 'patch', '/api/admin/pr-number-format/', {'prefix': 'CTU'})
        _json(self.client, 'patch', '/api/admin/bac-notification-settings/', {'notify_new_pr': False})
        b''.join(self.client.get('/api/admin/export/suppliers/').streaming_content)

        number_format, notifications = _entries(entity_type='settings')
        self.assertEqual(number_format.entity_label, 'PR number format')
        self.assertEqual(number_format.changes, {'prefix': {'before': PRNumberFormat().prefix, 'after': 'CTU'}})
        self.assertEqual(notifications.changes, {'notify_new_pr': {'before': True, 'after': False}})
        exported = AuditLog.objects.get(action='exported')
        self.assertEqual(exported.entity_label, 'Supplier report (CSV)')

    def test_supplier_decision_and_document_verification(self):
        supplier = Supplier.objects.create(company_name='Mandaue TechWorks', email='m@example.com')
        document = SupplierDocument.objects.create(supplier=supplier, doc_type='mayor_permit', filename='m.pdf')

        _json(self.client, 'patch', f'/api/suppliers/{supplier.id}/status/', {
            'status': 'For Compliance', 'remarks': 'Upload a current permit',
            'document_statuses': {str(document.id): 'Rejected'},
        })

        decision = AuditLog.objects.get(entity_type='supplier', entity_id=supplier.id)
        self.assertEqual((decision.action, decision.reason), ('status_changed', 'Upload a current permit'))
        self.assertEqual(decision.changes['status'], {'before': 'Pending Review', 'after': 'For Compliance'})
        verified = AuditLog.objects.get(entity_type='supplier_document', entity_id=document.id)
        self.assertEqual(verified.changes['verification_status'], {'before': 'Pending', 'after': 'Rejected'})

    def test_resubmitted_document_keeps_the_old_one_as_superseded(self):
        from django.core.files.uploadedfile import SimpleUploadedFile

        supplier = Supplier.objects.create(company_name='Tuburan Clean', email='t@example.com', status='For Compliance')
        old = SupplierDocument.objects.create(supplier=supplier, doc_type='mayor_permit', filename='old.pdf')
        client = self.client_class()
        _login_as(client, 'supplier', supplier=supplier)
        response = client.post(f'/api/suppliers/{supplier.id}/documents/resubmit/', {
            'doc_type': 'mayor_permit', 'details': details_field(),
            'file': SimpleUploadedFile('new.pdf', b'%PDF-1.4\n%%EOF\n', content_type='application/pdf'),
        })
        self.assertEqual(response.status_code, 200, response.content)

        old.refresh_from_db()
        new_id = response.json()['document']['id']
        self.assertEqual(old.superseded_by_id, new_id)
        self.assertEqual(SupplierDocument.objects.filter(supplier=supplier).count(), 2)
        created = AuditLog.objects.get(entity_type='supplier_document', entity_id=new_id)
        self.assertEqual((created.action, created.actor_role, created.changes['replaces']), ('created', 'supplier', ['old.pdf']))
