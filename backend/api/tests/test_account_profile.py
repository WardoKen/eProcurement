"""The signed-in Admin or End User's own profile and password.

* GET returns the account's details; PATCH updates full name, email and
  unit/office. Username and role cannot be changed.
* Email must be valid and unused by any other account.
* Changing the password needs the current one, and the new one must be long
  enough and different.
* Suppliers (who have their own company Profile) and anonymous visitors are
  refused.
"""
import json

from django.test import TestCase

from api.models import Role, User
from api.tests.test_authorization import _login_as
from api.views import hash_password, verify_password

PROFILE_URL = '/api/account/profile/'
PASSWORD_URL = '/api/account/password/'


class AccountProfileTests(TestCase):
    def setUp(self):
        role = Role.objects.get_or_create(name='buyer')[0]
        self.user = User.objects.create(
            username='enduser1', password_hash=hash_password('old-password'), role=role, is_active=True,
            full_name='Ana Cruz', email='ana@ctu.edu.ph', unit_office='ICT Office',
        )
        _login_as(self.client, 'buyer', user=self.user)

    def _patch(self, **fields):
        return self.client.patch(PROFILE_URL, data=json.dumps(fields), content_type='application/json')

    def test_reads_own_profile(self):
        self.assertEqual(self.client.get(PROFILE_URL).json(), {
            'id': self.user.id, 'username': 'enduser1', 'role': 'buyer',
            'full_name': 'Ana Cruz', 'email': 'ana@ctu.edu.ph', 'unit_office': 'ICT Office',
        })

    def test_updates_name_email_and_office(self):
        response = self._patch(full_name='  Ana  M. Cruz ', email='ana.cruz@ctu.edu.ph', unit_office='Registrar')

        self.assertEqual(response.status_code, 200, response.content)
        self.user.refresh_from_db()
        self.assertEqual(self.user.full_name, 'Ana M. Cruz')
        self.assertEqual(self.user.email, 'ana.cruz@ctu.edu.ph')
        self.assertEqual(self.user.unit_office, 'Registrar')

    def test_username_and_role_cannot_be_changed(self):
        self._patch(username='someone-else', role='admin', full_name='Ana Cruz')
        self.user.refresh_from_db()
        self.assertEqual(self.user.username, 'enduser1')
        self.assertEqual(self.user.role.name, 'buyer')

    def test_invalid_or_blank_values_are_rejected(self):
        response = self._patch(email='not-an-email', full_name='  ')
        self.assertEqual(response.status_code, 400)
        self.assertEqual(set(response.json()['errors']), {'email', 'full_name'})
        self.user.refresh_from_db()
        self.assertEqual(self.user.email, 'ana@ctu.edu.ph')

    def test_email_used_by_another_account_is_rejected(self):
        User.objects.create(username='other', password_hash='x', role=self.user.role, email='Taken@ctu.edu.ph')
        response = self._patch(email='taken@CTU.edu.ph')
        self.assertEqual(response.status_code, 400)
        self.assertIn('already uses', response.json()['errors']['email'])

    def test_admin_profile_says_whether_it_gets_bac_emails(self):
        admin_role = Role.objects.get_or_create(name='admin')[0]
        admin = User.objects.create(username='bac', password_hash='x', role=admin_role, is_active=True)
        _login_as(self.client, 'admin', user=admin)

        self.assertFalse(self.client.get(PROFILE_URL).json()['receives_bac_emails'])
        response = self._patch(email='bac@ctu.edu.ph')
        self.assertTrue(response.json()['receives_bac_emails'])

    def test_suppliers_and_anonymous_visitors_are_refused(self):
        _login_as(self.client, 'supplier')
        self.assertEqual(self.client.get(PROFILE_URL).status_code, 403)
        self.client.logout()
        self.assertEqual(self.client.get(PROFILE_URL).status_code, 401)


class AccountPasswordTests(TestCase):
    def setUp(self):
        role = Role.objects.get_or_create(name='admin')[0]
        self.user = User.objects.create(
            username='bac', password_hash=hash_password('old-password'), role=role, is_active=True,
        )
        _login_as(self.client, 'admin', user=self.user)

    def _post(self, current, new):
        return self.client.post(
            PASSWORD_URL, data=json.dumps({'current_password': current, 'new_password': new}),
            content_type='application/json',
        )

    def _password_is(self, password):
        self.user.refresh_from_db()
        return verify_password(password, self.user.password_hash)

    def test_changes_the_password(self):
        response = self._post('old-password', 'new-password-123')
        self.assertEqual(response.status_code, 200, response.content)
        self.assertTrue(self._password_is('new-password-123'))

    def test_wrong_current_password_is_rejected(self):
        response = self._post('guess', 'new-password-123')
        self.assertEqual(response.status_code, 400)
        self.assertIn('incorrect', response.json()['message'])
        self.assertTrue(self._password_is('old-password'))

    def test_short_or_unchanged_password_is_rejected(self):
        self.assertEqual(self._post('old-password', 'short').status_code, 400)
        self.assertEqual(self._post('old-password', 'old-password').status_code, 400)
        self.assertTrue(self._password_is('old-password'))

    def test_suppliers_are_refused(self):
        _login_as(self.client, 'supplier')
        self.assertEqual(self._post('x', 'new-password-123').status_code, 403)
