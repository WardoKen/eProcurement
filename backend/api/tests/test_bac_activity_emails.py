"""Emails to the BAC Secretariat when there is new activity waiting for it.

* An End User submits a PR, a supplier registers, a supplier submits a
  quotation, or a supplier uploads (or replaces) a completed RFQ: every
  active BAC admin with an email address is emailed.
* BACNotificationSettings turns each alert off, or all of them via the
  master switch. The pre-existing supplier-changes alert follows its toggle.
* A failing mail server never blocks the save that triggered the email.
"""
import json
from unittest.mock import patch

from django.core import mail
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase, override_settings

from api.models import (
    BACNotificationSettings, Category, PurchaseRequest, PurchaseRequestItem, RFQ, Role, Supplier, User,
)
from api.tests.document_helpers import registration_details
from api.tests.test_authorization import _login_as

_PDF_BYTES = b'%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n'


def _pdf(name):
    return SimpleUploadedFile(name, _PDF_BYTES, content_type='application/pdf')


@override_settings(EMAIL_BACKEND='django.core.mail.backends.locmem.EmailBackend')
class BacActivityEmailTestCase(TestCase):
    def setUp(self):
        admin_role = Role.objects.get_or_create(name='admin')[0]
        User.objects.create(username='bac', password_hash='x', role=admin_role, email='bac@ctu.edu.ph', is_active=True)
        User.objects.create(username='bac-head', password_hash='x', role=admin_role, email='head@ctu.edu.ph', is_active=True)
        # Not emailed: inactive, or no email address.
        User.objects.create(username='old-bac', password_hash='x', role=admin_role, email='old@ctu.edu.ph', is_active=False)
        User.objects.create(username='bac-noemail', password_hash='x', role=admin_role, email='', is_active=True)

    def _settings(self, **values):
        BACNotificationSettings.objects.filter(key='global').update(**values)

    def _bac_emails(self):
        return [m for m in mail.outbox if 'bac@ctu.edu.ph' in m.to]

    def assertOneBacEmail(self, subject_part):
        bac = self._bac_emails()
        self.assertEqual(len(bac), 1, [m.subject for m in mail.outbox])
        self.assertEqual(sorted(bac[0].to), ['bac@ctu.edu.ph', 'head@ctu.edu.ph'])
        self.assertIn(subject_part, bac[0].subject)
        return bac[0]


class NewPurchaseRequestEmailTests(BacActivityEmailTestCase):
    def setUp(self):
        super().setUp()
        role = Role.objects.get_or_create(name='buyer')[0]
        self.buyer = User.objects.create(
            username='requestor9', password_hash='x', role=role, is_active=True,
            full_name='Ana Cruz', email='requestor9@ctu.edu.ph',
        )

    def _submit(self):
        _login_as(self.client, 'buyer', user=self.buyer)
        payload = {
            'entityName': 'CTU-Tuburan Campus', 'officeSection': 'ICT Office',
            'purpose': 'Replacement printers for the registrar', 'grand_total': '12500.50',
            'submittedBy': 'requestor9', 'prNumberMode': 'automatic',
        }
        return self.client.post('/api/pr/', data=json.dumps({'fields': payload}), content_type='application/json')

    def test_submitted_pr_emails_the_bac(self):
        response = self._submit()

        self.assertEqual(response.status_code, 201, response.content)
        email = self.assertOneBacEmail(f"Reference #{response.json()['id']}")
        self.assertIn('waiting for BAC review', email.body)
        self.assertIn('ICT Office', email.body)
        self.assertIn('PHP 12,500.50', email.body)
        self.assertIn('Submitted by: Ana Cruz', email.body)
        # The End User still gets their own "received" confirmation.
        self.assertTrue(any(m.to == ['requestor9@ctu.edu.ph'] for m in mail.outbox))

    def test_signatures_the_detector_could_not_read_are_listed(self):
        response = self._submit()
        pr = PurchaseRequest.objects.get(id=response.json()['id'])
        mail.outbox.clear()

        from api import bac_emails
        bac_emails.new_purchase_request(pr, self.buyer, signatures_to_verify=['Approved By'])

        email = self.assertOneBacEmail('New Purchase Request')
        self.assertIn('Verify them by hand', email.body)
        self.assertIn('  - Approved By', email.body)

    def test_toggle_off_sends_nothing_to_the_bac(self):
        self._settings(notify_new_pr=False)
        self.assertEqual(self._submit().status_code, 201)
        self.assertEqual(self._bac_emails(), [])

    def test_master_switch_off_sends_nothing_to_the_bac(self):
        self._settings(enabled=False)
        self.assertEqual(self._submit().status_code, 201)
        self.assertEqual(self._bac_emails(), [])

    def test_mail_failure_does_not_block_the_submission(self):
        with patch('django.core.mail.EmailMessage.send', side_effect=OSError('SMTP down')):
            response = self._submit()
        self.assertEqual(response.status_code, 201)
        self.assertEqual(PurchaseRequest.objects.count(), 1)


class NewSupplierEmailTests(BacActivityEmailTestCase):
    def setUp(self):
        super().setUp()
        import tempfile
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        override = override_settings(BASE_DIR=self._tmp.name)
        override.enable()
        self.addCleanup(override.disable)
        Role.objects.get_or_create(name='supplier')
        self.category = Category.objects.create(name='Office Supplies')

    def _register(self):
        data = {
            'companyName': 'Acme Supply', 'businessType': 'Sole Proprietorship', 'businessAddress': '123 Main',
            'contactPerson': 'Jane Doe', 'contactNumber': '+63 917 123 4567', 'email': 'jane@example.com',
            'productsServices': 'Office supplies', 'category_ids': str(self.category.id),
            'mayor_permit': _pdf('mayor.pdf'), 'business_permit': _pdf('business.pdf'),
            'philgeps_registration': _pdf('philgeps.pdf'), 'bir_registration': _pdf('bir.pdf'),
            'tax_clearance': _pdf('tax.pdf'), 'dti_registration': _pdf('dti.pdf'),
            'document_details': registration_details(),
        }
        return self.client.post('/api/suppliers/register', data=data, format='multipart')

    def test_registration_emails_the_bac(self):
        response = self._register()

        self.assertEqual(response.status_code, 201, response.content)
        email = self.assertOneBacEmail('New supplier registration: Acme Supply')
        self.assertIn('Pending Review', email.body)
        self.assertIn('Contact person: Jane Doe', email.body)
        self.assertIn('Categories: Office Supplies', email.body)
        self.assertIn('Documents uploaded: 6', email.body)

    def test_toggle_off_sends_nothing(self):
        self._settings(notify_new_supplier=False)
        self.assertEqual(self._register().status_code, 201)
        self.assertEqual(self._bac_emails(), [])

    def test_failed_registration_sends_nothing(self):
        data = {'companyName': 'Acme Supply'}
        response = self.client.post('/api/suppliers/register', data=data, format='multipart')
        self.assertEqual(response.status_code, 400)
        self.assertEqual(self._bac_emails(), [])


class SupplierResponseEmailTests(BacActivityEmailTestCase):
    def setUp(self):
        super().setUp()
        self.pr = PurchaseRequest.objects.create(entity_name='CTU Tuburan Campus', pr_no='2026-08-001')
        PurchaseRequestItem.objects.create(purchase_request=self.pr, item_description='Aircon unit', quantity=1, unit='unit')
        self.supplier = Supplier.objects.create(company_name='CoolTech Inc.', email='cooltech@example.com', status='Approved')
        other = Supplier.objects.create(company_name='Rival Co', email='rival@example.com', status='Approved')
        self.rfq = RFQ.objects.create(
            rfq_no='RFQ-2026-0001', purchase_request=self.pr, supplier=self.supplier,
            subject='RFQ', message='Please quote', status=RFQ.STATUS_SENT, pdf_file='rfq/RFQ-2026-0001-1.pdf',
        )
        RFQ.objects.create(
            rfq_no='RFQ-2026-0002', purchase_request=self.pr, supplier=other,
            subject='RFQ', message='Please quote', status=RFQ.STATUS_SENT,
        )

    def _quote(self):
        _login_as(self.client, 'supplier', supplier=self.supplier)
        return self.client.post(
            f'/api/suppliers/{self.supplier.id}/quotations/',
            data=json.dumps({
                'purchase_request_id': self.pr.id, 'rfq_id': self.rfq.id, 'quoted_amount': 45000,
                'estimated_delivery_days': 14, 'warranty_months': 12,
            }),
            content_type='application/json',
        )

    def _upload(self):
        _login_as(self.client, 'supplier', supplier=self.supplier)
        return self.client.post(
            f'/api/suppliers/{self.supplier.id}/rfqs/{self.rfq.id}/response/',
            data={'file': _pdf('completed.pdf')}, format='multipart',
        )

    def test_quotation_emails_the_bac(self):
        response = self._quote()

        self.assertEqual(response.status_code, 201, response.content)
        email = self.assertOneBacEmail('Quotation received: CoolTech Inc. for PR 2026-08-001')
        self.assertIn('RFQ No.: RFQ-2026-0001', email.body)
        self.assertIn('Quoted amount: PHP 45,000.00', email.body)
        self.assertIn('Delivery: 14 day(s)', email.body)
        self.assertIn('1 of 2 RFQs issued for this PR have been answered.', email.body)
        self.assertNotIn('ready for evaluation', email.body)

    def test_quotation_toggle_off_sends_nothing(self):
        self._settings(notify_quotation_submitted=False)
        self.assertEqual(self._quote().status_code, 201)
        self.assertEqual(self._bac_emails(), [])

    def test_completed_rfq_upload_emails_the_bac(self):
        RFQ.objects.filter(rfq_no='RFQ-2026-0002').update(status=RFQ.STATUS_QUOTATION_RECEIVED)

        response = self._upload()

        self.assertEqual(response.status_code, 200, response.content)
        email = self.assertOneBacEmail('Completed RFQ received: CoolTech Inc. (RFQ-2026-0001)')
        self.assertIn('Purchase Request: 2026-08-001', email.body)
        self.assertIn('2 of 2 RFQs issued for this PR have been answered.', email.body)
        self.assertIn('ready for evaluation', email.body)

    def test_replacing_a_completed_rfq_says_so(self):
        self.assertEqual(self._upload().status_code, 200)
        mail.outbox.clear()

        self.assertEqual(self._upload().status_code, 200)

        email = self.assertOneBacEmail('Completed RFQ replaced')
        self.assertIn('replaced the completed RFQ', email.body)

    def test_completed_rfq_alert_retries_a_dropped_connection(self):
        import smtplib
        from django.core.mail import EmailMessage

        real_send = EmailMessage.send
        attempts = []

        def flaky_send(message, *args, **kwargs):
            attempts.append(message.subject)
            if len(attempts) == 1:
                raise smtplib.SMTPServerDisconnected('Connection unexpectedly closed')
            return real_send(message, *args, **kwargs)

        with patch('django.core.mail.EmailMessage.send', flaky_send), patch('api.mail.time.sleep'):
            self.assertEqual(self._upload().status_code, 200)

        self.assertOneBacEmail('Completed RFQ received')
        self.assertEqual(len(attempts), 2)

    def test_completed_rfq_toggle_off_sends_nothing(self):
        self._settings(notify_completed_rfq=False)
        self.assertEqual(self._upload().status_code, 200)
        self.assertEqual(self._bac_emails(), [])


class SupplierChangesToggleTests(BacActivityEmailTestCase):
    def test_supplier_changes_alert_follows_its_toggle(self):
        from api import bac_emails

        supplier = Supplier.objects.create(company_name='Acme', email='acme@example.com', status='Pending Review')
        self.assertTrue(bac_emails.supplier_changes(supplier, []))
        self._settings(notify_supplier_changes=False)
        mail.outbox.clear()
        self.assertFalse(bac_emails.supplier_changes(supplier, []))
        self.assertEqual(mail.outbox, [])


class BacNotificationSettingsEndpointTests(BacActivityEmailTestCase):
    URL = '/api/admin/bac-notification-settings/'

    def test_admin_reads_defaults_and_recipient_count(self):
        _login_as(self.client, 'admin')
        body = self.client.get(self.URL).json()
        self.assertEqual(body, {
            'enabled': True, 'notify_new_pr': True, 'notify_new_supplier': True, 'notify_supplier_changes': True,
            'notify_quotation_submitted': True, 'notify_completed_rfq': True, 'recipient_count': 2,
        })

    def test_admin_updates_a_toggle(self):
        _login_as(self.client, 'admin')
        response = self.client.patch(self.URL, data=json.dumps({'notify_new_pr': False}), content_type='application/json')
        self.assertEqual(response.status_code, 200)
        self.assertFalse(response.json()['notify_new_pr'])
        self.assertFalse(BACNotificationSettings.objects.get(key='global').notify_new_pr)

    def test_non_boolean_is_rejected(self):
        _login_as(self.client, 'admin')
        response = self.client.patch(self.URL, data=json.dumps({'enabled': 'no'}), content_type='application/json')
        self.assertEqual(response.status_code, 400)

    def test_non_admins_are_refused(self):
        for role in ('buyer', 'supplier'):
            _login_as(self.client, role)
            self.assertIn(self.client.get(self.URL).status_code, (401, 403))
