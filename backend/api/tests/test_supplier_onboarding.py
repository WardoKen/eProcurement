"""Suppliers the BAC adds itself (encoded one at a time or imported from CSV)
and the invitation that lets each supplier claim their account.

Emails use Django's in-memory test backend (``mail.outbox``); a failed send
is simulated by patching the shared ``send_with_retry`` helper.
"""
import json
import re
from datetime import timedelta
from unittest import mock

from django.core import mail
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase
from django.utils import timezone

from api.models import (
    Category, PurchaseRequest, PurchaseRequestItem, Role, Supplier, SupplierCategory,
    SupplierChangeLog, SupplierDocument, SupplierInvitation, User,
)
from api.views import verify_password

HEADER = 'company_name,email,contact_person,contact_phone,business_type,tin,philgeps_no,business_address,goods_services,categories'
REQUIRED_DOCS = ('mayor_permit', 'business_permit', 'philgeps_registration', 'bir_registration', 'tax_clearance')


def _login_as(client, role_name):
    role = Role.objects.get_or_create(name=role_name)[0]
    user = User.objects.create(
        username=f'test-{role_name}-{User.objects.count()}', password_hash='x', role=role, is_active=True,
    )
    session = client.session
    session['user_id'] = user.id
    session['role'] = role_name
    session['username'] = user.username
    session.save()
    return user


def _csv(*lines, bom=False, name='suppliers.csv'):
    text = '\n'.join([HEADER, *lines]) + '\n'
    data = text.encode('utf-8')
    if bom:
        data = b'\xef\xbb\xbf' + data
    return SimpleUploadedFile(name, data, content_type='text/csv')


def _token_from_last_email():
    match = re.search(r'/supplier-invite/([A-Za-z0-9_\-]+)', mail.outbox[-1].body)
    return match.group(1)


class OnboardingTestCase(TestCase):
    def setUp(self):
        self.office = Category.objects.get_or_create(name='Office Supplies')[0]
        self.it = Category.objects.get_or_create(name='Information Technology')[0]
        self.admin = _login_as(self.client, 'admin')

    def encode(self, **overrides):
        payload = {
            'company_name': 'Cebu Office Depot', 'email': 'sales@cebuoffice.ph',
            'contact_person': 'Maria Santos', 'contact_phone': '0917 123 4567',
            'business_type': 'Corporation', 'tin': '123-456-789-000', 'philgeps_no': 'PG-2024-0001',
            'business_address': 'Cebu City', 'goods_services': 'Bond paper and office supplies',
            'categories': ['Office Supplies'],
        }
        payload.update(overrides)
        return self.client.post('/api/admin/suppliers/encode/', data=json.dumps(payload), content_type='application/json')

    def import_csv(self, upload, dry_run=False):
        url = '/api/admin/suppliers/import/' + ('?dry_run=1' if dry_run else '')
        return self.client.post(url, {'file': upload})


class EncodeSupplierTests(OnboardingTestCase):
    def test_encode_creates_pending_supplier_and_sends_invitation(self):
        response = self.encode()

        self.assertEqual(response.status_code, 201, response.content)
        self.assertTrue(response.json()['invitation_sent'])
        supplier = Supplier.objects.get(id=response.json()['id'])
        self.assertEqual(supplier.status, 'Pending Review')
        self.assertEqual(supplier.source, Supplier.SOURCE_BAC_ENCODED)
        self.assertEqual(supplier.philgeps_no, 'PG-2024-0001')
        self.assertEqual(supplier.products_services, 'Bond paper and office supplies')
        self.assertEqual(list(supplier.supplier_categories.values_list('category__name', flat=True)), ['Office Supplies'])
        self.assertFalse(supplier.documents.exists())
        self.assertFalse(supplier.login_accounts.exists())
        events = list(supplier.change_logs.values_list('event_type', flat=True))
        self.assertEqual(events, [SupplierChangeLog.EVENT_ADDED_BY_BAC, SupplierChangeLog.EVENT_INVITATION_SENT])

        self.assertEqual(len(mail.outbox), 1)
        self.assertEqual(mail.outbox[0].to, ['sales@cebuoffice.ph'])
        self.assertIn('/supplier-invite/', mail.outbox[0].body)
        self.assertIn('SEC Registration', mail.outbox[0].body)  # the Corporation's business document
        invitation = SupplierInvitation.objects.get(supplier=supplier)
        self.assertEqual(invitation.created_by, self.admin)
        self.assertAlmostEqual(invitation.expires_at - invitation.created_at, timedelta(days=7), delta=timedelta(seconds=5))
        # Only the digest is stored, never the raw token.
        self.assertNotIn(invitation.token_hash, mail.outbox[0].body)

    def test_missing_fields_and_unknown_values_are_rejected(self):
        response = self.encode(company_name='', email='not-an-email', business_type='Foundation', categories=['Spaceships'])

        self.assertEqual(response.status_code, 400)
        field_errors = response.json()['field_errors']
        self.assertEqual(set(field_errors), {'company_name', 'email', 'business_type', 'categories'})
        self.assertFalse(Supplier.objects.exists())
        self.assertEqual(len(mail.outbox), 0)

    def test_at_least_one_category_is_required(self):
        response = self.encode(categories=[])
        self.assertEqual(response.status_code, 400)
        self.assertIn('categories', response.json()['field_errors'])

    def test_business_type_and_categories_match_case_insensitively(self):
        response = self.encode(business_type='sole proprietorship', categories=['  office   SUPPLIES '])
        self.assertEqual(response.status_code, 201)
        supplier = Supplier.objects.get()
        self.assertEqual(supplier.business_type, 'Sole Proprietorship')
        self.assertTrue(supplier.supplier_categories.filter(category=self.office).exists())

    def test_failed_invitation_email_keeps_the_supplier(self):
        with mock.patch('api.supplier_onboarding.send_with_retry', side_effect=OSError('smtp down')):
            response = self.encode()
        self.assertEqual(response.status_code, 201)
        self.assertFalse(response.json()['invitation_sent'])
        supplier = Supplier.objects.get()
        self.assertIn('could not be delivered', supplier.change_logs.get(event_type=SupplierChangeLog.EVENT_INVITATION_SENT).note)


class DuplicateTests(OnboardingTestCase):
    def setUp(self):
        super().setUp()
        self.existing = Supplier.objects.create(
            company_name='Existing Trading', email='Sales@Existing.ph', tin='111 222 333 000', philgeps_no='pg-9999',
        )

    def assert_duplicate(self, field, **overrides):
        response = self.encode(**overrides)
        self.assertEqual(response.status_code, 409, response.content)
        self.assertIn('Existing Trading', response.json()['message'])
        self.assertIn(field, response.json()['field_errors'])
        self.assertEqual(Supplier.objects.count(), 1)

    def test_duplicate_email_is_rejected(self):
        self.assert_duplicate('email', email='  sales@EXISTING.ph ')

    def test_duplicate_tin_is_rejected(self):
        self.assert_duplicate('tin', tin='111-222-333-000')

    def test_duplicate_philgeps_number_is_rejected(self):
        self.assert_duplicate('philgeps_no', philgeps_no='PG 9999')

    def test_blank_tin_and_philgeps_are_not_duplicates(self):
        Supplier.objects.create(company_name='No IDs', email='noids@example.com')
        response = self.encode(tin='', philgeps_no='')
        self.assertEqual(response.status_code, 201)


class ImportTests(OnboardingTestCase):
    def test_template_has_the_import_columns(self):
        response = self.client.get('/api/admin/suppliers/import-template/')
        self.assertEqual(response.status_code, 200)
        self.assertIn('attachment', response['Content-Disposition'])
        self.assertEqual(response.content.decode('utf-8-sig').strip(), HEADER)

    def test_dry_run_reports_every_error_type_and_saves_nothing(self):
        Supplier.objects.create(company_name='Existing Trading', email='taken@example.com')
        upload = _csv(
            'Good Co,good@example.com,Ana,0917,Corporation,100-200,PG-1,Cebu,Paper,Office Supplies;information technology',  # row 2
            ',nocompany@example.com,,,Corporation,,,,,Office Supplies',          # row 3: missing company name
            'Bad Email Co,bad-email,,,Corporation,,,,,Office Supplies',          # row 4: invalid email
            'Odd Type Co,odd@example.com,,,Foundation,,,,,Office Supplies',       # row 5: unknown business type
            'Odd Cat Co,cat@example.com,,,Corporation,,,,,Office Supplies;Rockets',  # row 6: unknown category
            'Copy Co,GOOD@example.com,,,Corporation,,,,,Office Supplies',        # row 7: duplicate of row 2
            'Taken Co,taken@example.com,,,Corporation,,,,,Office Supplies',      # row 8: existing supplier
        )
        response = self.import_csv(upload, dry_run=True)

        self.assertEqual(response.status_code, 200, response.content)
        data = response.json()
        self.assertTrue(data['dry_run'])
        self.assertEqual((data['total_rows'], data['valid_count'], data['error_count']), (7, 1, 6))
        rows = {row['row']: row for row in data['rows']}
        self.assertEqual(rows[2]['status'], 'ok')
        self.assertEqual(rows[2]['categories'], ['Office Supplies', 'Information Technology'])
        self.assertIn('Company name is required.', rows[3]['errors'])
        self.assertIn('not a valid email', ' '.join(rows[4]['errors']))
        self.assertIn('Unknown business type', ' '.join(rows[5]['errors']))
        self.assertIn('Unknown category: "Rockets"', ' '.join(rows[6]['errors']))
        self.assertIn('row 2 of this file', ' '.join(rows[7]['errors']))
        self.assertIn('existing supplier "Existing Trading"', ' '.join(rows[8]['errors']))
        self.assertEqual(Supplier.objects.count(), 1)
        self.assertFalse(SupplierInvitation.objects.exists())
        self.assertEqual(len(mail.outbox), 0)

    def test_import_saves_only_valid_rows_and_invites_them(self):
        upload = _csv(
            'Alpha Supply,alpha@example.com,Ana,,Corporation,,,,,Office Supplies',
            'Broken Co,broken,,,Corporation,,,,,Office Supplies',
            'Beta Tech,beta@example.com,Ben,,Sole Proprietorship,,PG-77,,,Information Technology',
        )
        response = self.import_csv(upload)

        self.assertEqual(response.status_code, 200, response.content)
        data = response.json()
        self.assertEqual(data['created'], 2)
        self.assertEqual(data['skipped_count'], 1)
        self.assertEqual(data['skipped'][0]['row'], 3)
        self.assertEqual((data['invitations_sent'], data['invitations_failed']), (2, 0))
        created = Supplier.objects.order_by('company_name')
        self.assertEqual([s.company_name for s in created], ['Alpha Supply', 'Beta Tech'])
        for supplier in created:
            self.assertEqual(supplier.source, Supplier.SOURCE_BAC_IMPORTED)
            self.assertEqual(supplier.status, 'Pending Review')
        self.assertEqual(len(mail.outbox), 2)

    def test_failed_invitations_are_counted(self):
        upload = _csv('Alpha Supply,alpha@example.com,,,Corporation,,,,,Office Supplies')
        with mock.patch('api.supplier_onboarding.send_with_retry', side_effect=OSError('smtp down')):
            data = self.import_csv(upload).json()
        self.assertEqual((data['created'], data['invitations_sent'], data['invitations_failed']), (1, 0, 1))

    def test_excel_bom_is_handled(self):
        upload = _csv('Ñino Trading,nino@example.com,,,Corporation,,,,,Office Supplies', bom=True)
        data = self.import_csv(upload).json()
        self.assertEqual(data['created'], 1)
        self.assertEqual(Supplier.objects.get().company_name, 'Ñino Trading')

    def test_file_problems_are_reported_without_saving(self):
        cases = [
            (SimpleUploadedFile('suppliers.xlsx', b'PK\x03\x04', content_type='application/vnd.ms-excel'), 'Only CSV'),
            (SimpleUploadedFile('suppliers.csv', HEADER.encode('cp1252') + b'\nCaf\xe9,a@b.ph,,,Others,,,,,Office Supplies\n'), 'UTF-8'),
            (SimpleUploadedFile('suppliers.csv', b'company_name,email\nA,a@b.ph\n'), 'missing these columns'),
            (_csv(), 'no suppliers'),
            (_csv(*[f'Co {n},co{n}@example.com,,,Others,,,,,Office Supplies' for n in range(501)]), 'more than 500'),
        ]
        for upload, message in cases:
            with self.subTest(message=message):
                response = self.import_csv(upload, dry_run=True)
                self.assertEqual(response.status_code, 400)
                self.assertIn(message, response.json()['message'])
        self.assertFalse(Supplier.objects.exists())

    def test_import_accepts_exactly_500_rows(self):
        rows = [f'Co {n},co{n}@example.com,,,Others,,,,,Office Supplies' for n in range(500)]
        data = self.import_csv(_csv(*rows), dry_run=True).json()
        self.assertEqual(data['valid_count'], 500)


class InvitationTests(OnboardingTestCase):
    def setUp(self):
        super().setUp()
        self.encode()
        self.supplier = Supplier.objects.get()
        self.token = _token_from_last_email()
        # The supplier is not signed in.
        self.client.logout()

    def accept(self, token=None, **overrides):
        body = {'username': 'cebuoffice', 'password': 'strong-pass-1', 'confirm_password': 'strong-pass-1'}
        body.update(overrides)
        return self.client.post(
            f'/api/supplier-invitations/{token or self.token}/accept/', data=json.dumps(body), content_type='application/json',
        )

    def test_valid_link_names_the_company(self):
        response = self.client.get(f'/api/supplier-invitations/{self.token}/')
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()['company_name'], 'Cebu Office Depot')
        self.assertEqual(response.json()['email'], 'sales@cebuoffice.ph')

    def test_accept_creates_a_linked_supplier_login(self):
        response = self.accept()

        self.assertEqual(response.status_code, 200, response.content)
        user = User.objects.get(username='cebuoffice')
        self.assertEqual(user.role.name, 'supplier')
        self.assertEqual(user.supplier, self.supplier)
        self.assertTrue(verify_password('strong-pass-1', user.password_hash))
        invitation = SupplierInvitation.objects.get(supplier=self.supplier)
        self.assertIsNotNone(invitation.accepted_at)
        accepted = self.supplier.change_logs.get(event_type=SupplierChangeLog.EVENT_INVITATION_ACCEPTED)
        self.assertEqual((accepted.changed_by, accepted.changed_by_role), (user, 'supplier'))
        # Claiming the account is not a profile change awaiting review.
        listing = self._admin_list()
        self.assertEqual(listing['new_change_count'], 0)
        self.assertEqual(listing['invitation']['status'], 'accepted')

        # The new login works and is bound to the supplier.
        login = self.client.post('/api/login/', data=json.dumps({'username': 'cebuoffice', 'password': 'strong-pass-1', 'role': 'supplier'}), content_type='application/json')
        self.assertEqual(login.status_code, 200, login.content)
        self.assertEqual(login.json()['user']['supplier_id'], self.supplier.id)

    def _admin_list(self):
        _login_as(self.client, 'admin')
        rows = self.client.get('/api/suppliers/').json()
        self.client.logout()
        return next(row for row in rows if row['id'] == self.supplier.id)

    def test_password_rules_match_registration(self):
        short = self.accept(password='short', confirm_password='short')
        self.assertEqual(short.status_code, 400)
        self.assertIn('password', short.json()['field_errors'])
        mismatch = self.accept(confirm_password='something-else')
        self.assertIn('confirm_password', mismatch.json()['field_errors'])
        no_username = self.accept(username='')
        self.assertIn('username', no_username.json()['field_errors'])
        Role.objects.get_or_create(name='buyer')
        User.objects.create(username='TakenName', password_hash='x', role=Role.objects.get(name='buyer'))
        taken = self.accept(username='takenname')
        self.assertIn('already taken', taken.json()['field_errors']['username'])
        self.assertFalse(self.supplier.login_accounts.exists())
        self.assertIsNone(SupplierInvitation.objects.get().accepted_at)

    def test_used_link_is_rejected(self):
        self.assertEqual(self.accept().status_code, 200)
        again = self.accept(username='second-account')
        self.assertEqual(again.status_code, 410)
        self.assertEqual(again.json()['reason'], 'used')
        self.assertEqual(self.client.get(f'/api/supplier-invitations/{self.token}/').status_code, 410)
        self.assertEqual(User.objects.filter(supplier=self.supplier).count(), 1)

    def test_expired_link_is_rejected(self):
        SupplierInvitation.objects.update(expires_at=timezone.now() - timedelta(minutes=1))
        detail = self.client.get(f'/api/supplier-invitations/{self.token}/')
        self.assertEqual(detail.status_code, 410)
        self.assertEqual(detail.json()['reason'], 'expired')
        self.assertEqual(self.accept().status_code, 410)
        self.assertFalse(self.supplier.login_accounts.exists())
        self.assertEqual(self._admin_list()['invitation']['status'], 'expired')

    def test_unknown_token_is_invalid(self):
        response = self.client.get('/api/supplier-invitations/not-a-real-token/')
        self.assertEqual(response.status_code, 404)
        self.assertEqual(response.json()['reason'], 'invalid')

    def test_resend_invalidates_the_old_link(self):
        _login_as(self.client, 'admin')
        response = self.client.post(f'/api/admin/suppliers/{self.supplier.id}/resend-invitation/')
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.json()['invitation']['status'], 'pending')
        new_token = _token_from_last_email()
        self.assertNotEqual(new_token, self.token)
        self.client.logout()

        old = self.accept()
        self.assertEqual(old.status_code, 410)
        self.assertEqual(old.json()['reason'], 'replaced')
        self.assertEqual(self.accept(token=new_token).status_code, 200)

    def test_resend_is_refused_once_the_account_is_claimed(self):
        self.accept()
        _login_as(self.client, 'admin')
        response = self.client.post(f'/api/admin/suppliers/{self.supplier.id}/resend-invitation/')
        self.assertEqual(response.status_code, 409)

    def test_resend_is_refused_for_self_registered_suppliers(self):
        self_registered = Supplier.objects.create(company_name='Own Signup', email='own@example.com')
        _login_as(self.client, 'admin')
        response = self.client.post(f'/api/admin/suppliers/{self_registered.id}/resend-invitation/')
        self.assertEqual(response.status_code, 409)


class ComplianceTests(OnboardingTestCase):
    """An imported supplier is matched only after the same verification and
    approval as a self-registered one."""

    def test_imported_supplier_is_matched_only_after_verification_and_approval(self):
        self.import_csv(_csv('Office Hub,hub@example.com,,,Others,,,,,Office Supplies'))
        supplier = Supplier.objects.get()
        pr = PurchaseRequest.objects.create(entity_name='CTU', pr_no='2026-12-001', status=PurchaseRequest.STATUS_MATCHED)
        PurchaseRequestItem.objects.create(purchase_request=pr, item_description='Bond paper', category='Office Supplies', quantity=1, unit_cost=100, total_cost=100)

        def matched_ids():
            data = self.client.get(f'/api/pr/{pr.id}/supplier-match/').json()
            return [s['id'] for group in data['groups'] for s in group['suppliers']]

        self.assertEqual(matched_ids(), [])
        self.assertEqual(SupplierDocument.objects.filter(supplier=supplier).count(), 0)

        # Documents uploaded but not yet verified: still not matched.
        documents = [
            SupplierDocument.objects.create(supplier=supplier, doc_type=key, filename=f'{key}.pdf')
            for key in REQUIRED_DOCS
        ]
        self.assertTrue(all(doc.verification_status == 'Pending' for doc in documents))
        self.assertEqual(matched_ids(), [])

        # Approved without verified documents: still not matched.
        supplier.status = 'Approved'
        supplier.save()
        self.assertEqual(matched_ids(), [])

        SupplierDocument.objects.filter(supplier=supplier).update(verification_status='Verified')
        self.assertEqual(matched_ids(), [supplier.id])

    def test_profile_lists_missing_documents_for_upload(self):
        self.encode(business_type='Sole Proprietorship')
        supplier = Supplier.objects.get()
        data = self.client.get(f'/api/suppliers/{supplier.id}/profile/').json()
        self.assertEqual(data['missing_documents'], [*REQUIRED_DOCS, 'dti_registration'])
        self.assertEqual(data['source'], Supplier.SOURCE_BAC_ENCODED)


class AdminOnlyTests(TestCase):
    endpoints = [
        ('post', '/api/admin/suppliers/encode/'),
        ('get', '/api/admin/suppliers/import-template/'),
        ('post', '/api/admin/suppliers/import/'),
        ('post', '/api/admin/suppliers/import/?dry_run=1'),
        ('post', '/api/admin/suppliers/1/resend-invitation/'),
    ]

    def test_admin_endpoints_reject_anonymous_buyer_and_supplier(self):
        for method, url in self.endpoints:
            with self.subTest(url=url, who='anonymous'):
                self.assertEqual(getattr(self.client, method)(url).status_code, 401)
        for role in ('buyer', 'supplier'):
            _login_as(self.client, role)
            for method, url in self.endpoints:
                with self.subTest(url=url, who=role):
                    self.assertEqual(getattr(self.client, method)(url).status_code, 403)
            self.client.logout()
        self.assertFalse(Supplier.objects.exists())


class SelfRegistrationUnchangedTests(TestCase):
    def test_existing_and_self_registered_suppliers_default_to_self_registered(self):
        supplier = Supplier.objects.create(company_name='Walk-in', email='walkin@example.com')
        self.assertEqual(supplier.source, Supplier.SOURCE_SELF_REGISTERED)
        self.assertEqual(supplier.philgeps_no, '')
        self.assertFalse(supplier.invitations.exists())
