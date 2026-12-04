"""AI category suggestions (api/ai_categorizer.py and GET /api/pr/<id>/ai-categories/).

The Gemini client is always replaced with a mock: these tests never call the
real API and never need a real key.
"""
import json
import os
from unittest import mock

from django.test import TestCase

from api import ai_categorizer
from api.models import Category, PurchaseRequest, PurchaseRequestItem, Role, User


def _login_as(client, role_name):
    role = Role.objects.get_or_create(name=role_name)[0]
    user = User.objects.create(
        username=f'test-{role_name}-{User.objects.count()}',
        password_hash='x',
        role=role,
        is_active=True,
    )
    session = client.session
    session['user_id'] = user.id
    session['role'] = role_name
    session['username'] = user.username
    session.save()
    return user


def _fake_client(reply=None, error=None):
    """A stand-in for genai.Client whose generate_content returns ``reply``
    (serialised to JSON unless it is already a string) or raises ``error``."""
    client = mock.MagicMock()
    if error is not None:
        client.models.generate_content.side_effect = error
    else:
        text = reply if isinstance(reply, str) else json.dumps(reply)
        client.models.generate_content.return_value = mock.MagicMock(text=text)
    return client


class AICategorySuggestionTests(TestCase):
    url = '/api/pr/{}/ai-categories/'

    def setUp(self):
        # Migrations seed categories; this test uses its own active set.
        Category.objects.update(is_active=False)
        for name, active in (('IT Equipment', True), ('Janitorial Supplies', True), ('Retired Category', False)):
            Category.objects.update_or_create(name=name, defaults={'is_active': active})
        self.pr = PurchaseRequest.objects.create(entity_name='CTU', purpose='Lab and cleaning supplies')
        self.laptop = PurchaseRequestItem.objects.create(purchase_request=self.pr, item_description='Laptop, 16GB RAM')
        self.mop = PurchaseRequestItem.objects.create(purchase_request=self.pr, item_description='Mop with handle')

        env = mock.patch.dict(os.environ, {'GEMINI_API_KEY': 'test-key', 'GEMINI_MODEL': 'test-model'})
        env.start()
        self.addCleanup(env.stop)

    def _get(self, client_mock):
        with mock.patch.object(ai_categorizer, '_make_client', return_value=client_mock) as make_client:
            response = self.client.get(self.url.format(self.pr.id))
        return response, make_client

    def test_valid_suggestions_are_returned(self):
        _login_as(self.client, 'admin')
        fake = _fake_client([
            {'item_id': self.laptop.id, 'category': 'IT Equipment', 'confidence': 'high', 'reason': 'A laptop is computer hardware.'},
            {'item_id': self.mop.id, 'category': 'Janitorial Supplies', 'confidence': 'medium', 'reason': 'Cleaning tool.'},
        ])

        response, make_client = self._get(fake)

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {
            'available': True,
            'suggestions': {
                str(self.laptop.id): {'category': 'IT Equipment', 'confidence': 'high', 'reason': 'A laptop is computer hardware.'},
                str(self.mop.id): {'category': 'Janitorial Supplies', 'confidence': 'medium', 'reason': 'Cleaning tool.'},
            },
        })
        make_client.assert_called_once_with('test-key')
        # One request for the whole PR, with structured JSON output; the prompt
        # offers only the active categories.
        fake.models.generate_content.assert_called_once()
        fake.close.assert_called_once()
        kwargs = fake.models.generate_content.call_args.kwargs
        self.assertEqual(kwargs['model'], 'test-model')
        config = kwargs['config']
        self.assertEqual(config.response_mime_type, 'application/json')
        self.assertEqual(config.temperature, 0)
        self.assertEqual(
            config.response_schema['items']['required'],
            ['item_id', 'category', 'confidence', 'reason'],
        )
        self.assertIn('- IT Equipment\n- Janitorial Supplies\n', kwargs['contents'])
        self.assertNotIn('Retired Category', kwargs['contents'])
        self.assertIn('Laptop, 16GB RAM', kwargs['contents'])
        self.assertIn('Mop with handle', kwargs['contents'])

    def test_invented_categories_and_unknown_item_ids_are_dropped(self):
        _login_as(self.client, 'admin')
        fake = _fake_client([
            {'item_id': self.laptop.id, 'category': 'Spaceships', 'confidence': 'high', 'reason': 'Invented.'},
            {'item_id': self.mop.id, 'category': 'Retired Category', 'confidence': 'high', 'reason': 'Inactive.'},
            {'item_id': 999999, 'category': 'IT Equipment', 'confidence': 'high', 'reason': 'Not in this PR.'},
            {'item_id': self.mop.id, 'category': 'Janitorial Supplies', 'confidence': 'low', 'reason': 'Cleaning tool.'},
        ])

        response, _ = self._get(fake)

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {
            'available': True,
            'suggestions': {
                str(self.mop.id): {'category': 'Janitorial Supplies', 'confidence': 'low', 'reason': 'Cleaning tool.'},
            },
        })

    def test_missing_key_returns_unavailable_without_calling_the_api(self):
        _login_as(self.client, 'admin')
        fake = _fake_client([])
        with mock.patch.dict(os.environ, {'GEMINI_API_KEY': ''}):
            response, make_client = self._get(fake)

        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertFalse(payload['available'])
        self.assertEqual(payload['suggestions'], {})
        self.assertTrue(payload['message'])
        make_client.assert_not_called()

    def test_client_exception_returns_unavailable(self):
        _login_as(self.client, 'admin')
        with self.assertLogs('api.ai_categorizer', level='WARNING'):
            response, _ = self._get(_fake_client(error=ConnectionError('network down')))

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()['available'], False)
        self.assertEqual(response.json()['suggestions'], {})

    def test_quota_error_returns_unavailable(self):
        _login_as(self.client, 'admin')
        quota_error = Exception('RESOURCE_EXHAUSTED')
        quota_error.code = 429
        with self.assertLogs('api.ai_categorizer', level='WARNING'):
            response, _ = self._get(_fake_client(error=quota_error))

        self.assertEqual(response.json()['available'], False)
        self.assertIn('quota', response.json()['message'].lower())

    def test_invalid_json_returns_unavailable(self):
        _login_as(self.client, 'admin')
        with self.assertLogs('api.ai_categorizer', level='WARNING'):
            response, _ = self._get(_fake_client('not json at all'))

        self.assertEqual(response.json()['available'], False)

    def test_past_bac_decisions_are_given_as_examples(self):
        _login_as(self.client, 'admin')
        older = PurchaseRequest.objects.create(entity_name='CTU')
        PurchaseRequestItem.objects.create(purchase_request=older, item_description='Desktop computer set', category='IT Equipment')
        PurchaseRequestItem.objects.create(purchase_request=older, item_description='Old item', category='Retired Category')
        fake = _fake_client([])

        self._get(fake)

        prompt = fake.models.generate_content.call_args.kwargs['contents']
        self.assertIn('"Desktop computer set" -> IT Equipment', prompt)
        self.assertNotIn('Old item', prompt)

    def test_missing_pr_returns_404(self):
        _login_as(self.client, 'admin')
        response = self.client.get(self.url.format(999999))
        self.assertEqual(response.status_code, 404)

    def test_endpoint_requires_admin(self):
        response, _ = self._get(_fake_client([]))
        self.assertEqual(response.status_code, 401)

        _login_as(self.client, 'buyer')
        response, make_client = self._get(_fake_client([]))
        self.assertEqual(response.status_code, 403)
        make_client.assert_not_called()

    def test_alternative_category_is_kept_when_valid(self):
        _login_as(self.client, 'admin')
        fake = _fake_client([
            {
                'item_id': self.laptop.id, 'category': 'IT Equipment', 'confidence': 'medium',
                'reason': 'Computer hardware.',
                'alternative_category': 'janitorial  supplies', 'alternative_reason': 'Unlikely, but allowed.',
            },
        ])

        response, _ = self._get(fake)

        self.assertEqual(response.json()['suggestions'], {
            str(self.laptop.id): {
                'category': 'IT Equipment', 'confidence': 'medium', 'reason': 'Computer hardware.',
                'alternative_category': 'Janitorial Supplies', 'alternative_reason': 'Unlikely, but allowed.',
            },
        })
        schema = fake.models.generate_content.call_args.kwargs['config'].response_schema['items']
        self.assertIn('alternative_category', schema['properties'])
        self.assertIn('alternative_reason', schema['properties'])
        self.assertNotIn('alternative_category', schema['required'])

    def test_alternative_category_is_dropped_when_invalid_or_same_as_main(self):
        _login_as(self.client, 'admin')
        fake = _fake_client([
            {
                'item_id': self.laptop.id, 'category': 'IT Equipment', 'confidence': 'high', 'reason': 'Laptop.',
                'alternative_category': 'Spaceships', 'alternative_reason': 'Invented.',
            },
            {
                'item_id': self.mop.id, 'category': 'Janitorial Supplies', 'confidence': 'high', 'reason': 'Mop.',
                'alternative_category': 'JANITORIAL SUPPLIES', 'alternative_reason': 'Same as the main one.',
            },
        ])

        response, _ = self._get(fake)

        self.assertEqual(response.json()['suggestions'], {
            str(self.laptop.id): {'category': 'IT Equipment', 'confidence': 'high', 'reason': 'Laptop.'},
            str(self.mop.id): {'category': 'Janitorial Supplies', 'confidence': 'high', 'reason': 'Mop.'},
        })

    def test_retired_alternative_category_is_dropped(self):
        _login_as(self.client, 'admin')
        fake = _fake_client([
            {
                'item_id': self.laptop.id, 'category': 'IT Equipment', 'confidence': 'high', 'reason': 'Laptop.',
                'alternative_category': 'Retired Category', 'alternative_reason': 'Inactive.',
            },
        ])

        response, _ = self._get(fake)

        self.assertNotIn('alternative_category', response.json()['suggestions'][str(self.laptop.id)])

    def test_ampersand_and_and_are_treated_as_equal(self):
        _login_as(self.client, 'admin')
        Category.objects.update_or_create(name='Audio and Visual Equipment', defaults={'is_active': True})
        Category.objects.update_or_create(name='Parts & Peripheral', defaults={'is_active': True})
        fake = _fake_client([
            {
                'item_id': self.laptop.id, 'category': 'Parts and Peripheral', 'confidence': 'high', 'reason': 'Parts.',
                'alternative_category': 'Audio & Visual  Equipment', 'alternative_reason': 'Has a screen.',
            },
            # Close is not enough: anything else still has to match exactly.
            {'item_id': self.mop.id, 'category': 'Audio-Visual Equipment', 'confidence': 'high', 'reason': 'Hyphen.'},
        ])

        response, _ = self._get(fake)

        self.assertEqual(response.json()['suggestions'], {
            str(self.laptop.id): {
                'category': 'Parts & Peripheral', 'confidence': 'high', 'reason': 'Parts.',
                'alternative_category': 'Audio and Visual Equipment', 'alternative_reason': 'Has a screen.',
            },
        })


class RelatedCategoriesTests(TestCase):
    url = '/api/categories/related/'

    def test_only_groups_with_two_active_categories_are_returned(self):
        _login_as(self.client, 'admin')
        Category.objects.update(is_active=False)
        for name in (
            'Audio and Visual Equipment', 'Photographic Equipment',
            'Information Technology', 'Information Technology Parts and Peripheral',
            'Drugs and Medicines',  # its partner is inactive
        ):
            Category.objects.update_or_create(name=name, defaults={'is_active': True})

        response = self.client.get(self.url)

        self.assertEqual(response.status_code, 200)
        # Names come back spelled as in the DB ("and", not the config's "&").
        self.assertEqual(response.json(), {'groups': [
            ['Audio and Visual Equipment', 'Photographic Equipment'],
            ['Information Technology', 'Information Technology Parts and Peripheral'],
        ]})

    def test_seeded_categories_cover_every_configured_group(self):
        from api.related_categories import RELATED_CATEGORY_GROUPS, related_category_groups

        self.assertEqual(len(related_category_groups()), len(RELATED_CATEGORY_GROUPS))

    def test_endpoint_requires_admin(self):
        self.assertEqual(self.client.get(self.url).status_code, 401)
        _login_as(self.client, 'buyer')
        self.assertEqual(self.client.get(self.url).status_code, 403)
