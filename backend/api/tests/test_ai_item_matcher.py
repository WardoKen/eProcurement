"""AI item-level supplier matching (api/ai_item_matcher.py) in Supplier Matching.

The Gemini client is always replaced with a mock: these tests never call the
real API and never need a real key.
"""
import json
import os
import threading
import time
from datetime import timedelta
from unittest import mock

from django.test import TestCase
from django.utils import timezone

from api import ai_item_matcher
from api.models import (
    Category, ItemMatchCache, PurchaseRequest, PurchaseRequestItem, RFQ, RFQItem, Role, User,
)
from api.tests.test_category_grouped_matching import _login_as, make_eligible_supplier


def _fake_client(reply=None, error=None):
    client = mock.MagicMock()
    if error is not None:
        client.models.generate_content.side_effect = error
    else:
        text = reply if isinstance(reply, str) else json.dumps(reply)
        client.models.generate_content.return_value = mock.MagicMock(text=text)
    return client


def _quota_error():
    error = Exception('RESOURCE_EXHAUSTED')
    error.code = 429
    return error


class AIItemMatchingTests(TestCase):
    def setUp(self):
        admin_role = Role.objects.get_or_create(name='admin')[0]
        _login_as(self.client, 'admin', user=User.objects.create(username='bac', password_hash='x', role=admin_role))
        self.av = Category.objects.get_or_create(name='Audio and Visual Equipment')[0]
        self.pr = PurchaseRequest.objects.create(
            entity_name='CTU', pr_no='2026-12-006', status=PurchaseRequest.STATUS_MATCHED, grand_total=0,
        )
        self.tripod = self._item('Tripod, aluminum, professional video type, with fluid head')
        self.mic = self._item('Wireless Lavalier Microphone System, UHF dual channel')

        self.media = make_eligible_supplier('Media Gear', self.av)
        self.media.products_services = 'Video tripods and monopods\nWireless microphones\nLED video lights'
        self.media.tin = '123-456-789-000'
        self.media.contact_phone = '+63 917 555 0101'
        self.media.business_address = '12 Secret Street, Cebu City'
        self.media.contact_person = 'Juana Dela Cruz'
        self.media.save()
        self.registered_only = make_eligible_supplier('Office Plus', self.av)
        self.registered_only.products_services = 'Photocopiers\nPaper shredders'
        self.registered_only.save()

        env = mock.patch.dict(os.environ, {'GEMINI_API_KEY': 'test-key', 'GEMINI_MODEL': 'test-model'})
        env.start()
        self.addCleanup(env.stop)
        no_wait = mock.patch.object(ai_item_matcher, 'RATE_LIMIT_RETRY_SECONDS', 0)
        no_wait.start()
        self.addCleanup(no_wait.stop)

    def _item(self, description, category=None, pr=None):
        return PurchaseRequestItem.objects.create(
            purchase_request=pr or self.pr, item_description=description, category=category or self.av.name,
            quantity=1, unit_cost=100, total_cost=100, unit='unit',
        )

    def _match(self, client_mock):
        with mock.patch.object(ai_item_matcher, '_make_client', return_value=client_mock) as make_client:
            response = self.client.get(f'/api/pr/{self.pr.id}/supplier-match/')
        self.assertEqual(response.status_code, 200)
        return response.json(), make_client

    def _good_reply(self):
        return [
            {'supplier_id': self.media.id, 'item_id': self.tripod.id, 'level': 'direct',
             'evidence': 'Video tripods', 'reason': 'Lists video tripods.'},
            {'supplier_id': self.media.id, 'item_id': self.mic.id, 'level': 'family',
             'evidence': 'wireless MICROPHONES', 'reason': 'Lists wireless microphones.'},
            {'supplier_id': self.registered_only.id, 'item_id': self.tripod.id, 'level': 'none',
             'evidence': '', 'reason': 'Sells office machines.'},
            {'supplier_id': self.registered_only.id, 'item_id': self.mic.id, 'level': 'none',
             'evidence': '', 'reason': 'Sells office machines.'},
        ]

    def _by_name(self, payload):
        return {s['company_name']: s for s in payload['groups'][0]['suppliers']}

    def test_valid_matches_are_returned_with_coverage_and_score(self):
        payload, _ = self._match(_fake_client(self._good_reply()))

        group = payload['groups'][0]
        self.assertEqual(group['item_match_source'], 'ai')
        self.assertEqual([s['company_name'] for s in group['suppliers']], ['Media Gear', 'Office Plus'])
        media = self._by_name(payload)['Media Gear']
        self.assertEqual(media['match_source'], 'ai')
        self.assertEqual(
            (media['items_covered'], media['items_direct'], media['items_total'], media['coverage_percentage']),
            (2, 1, 2, 100),
        )
        self.assertEqual(media['item_matches'], [
            {'item_id': self.tripod.id, 'item_description': self.tripod.item_description,
             'level': 'direct', 'evidence': 'Video tripods', 'reason': 'Lists video tripods.'},
            {'item_id': self.mic.id, 'item_description': self.mic.item_description,
             'level': 'family', 'evidence': 'wireless MICROPHONES', 'reason': 'Lists wireless microphones.'},
        ])
        fit = media['score_breakdown'][0]
        self.assertEqual(fit['factor'], 'Item fit')
        self.assertEqual(fit['points'], 30.0)  # (1 + 0.5) / 2 of 40
        self.assertEqual(fit['explanation'], 'Can likely supply 2 of 2 items (1 direct, 1 same product family).')

        office = self._by_name(payload)['Office Plus']
        self.assertEqual((office['items_covered'], office['coverage_percentage']), (0, 0))
        self.assertEqual(office['score_breakdown'][0]['points'], 0)
        self.assertEqual(office['score_breakdown'][0]['explanation'], 'No evidence it can supply the 2 requested items.')

    def test_request_is_one_structured_call_per_group(self):
        fake = _fake_client(self._good_reply())
        self._match(fake)

        fake.models.generate_content.assert_called_once()
        fake.close.assert_called_once()
        kwargs = fake.models.generate_content.call_args.kwargs
        self.assertEqual(kwargs['model'], 'test-model')
        self.assertEqual(kwargs['config'].temperature, 0)
        self.assertEqual(kwargs['config'].response_mime_type, 'application/json')
        self.assertEqual(
            kwargs['config'].response_schema['items']['required'],
            ['supplier_id', 'item_id', 'level', 'evidence', 'reason'],
        )

    def test_invented_evidence_is_downgraded_to_none(self):
        reply = self._good_reply()
        # Office Plus never mentions tripods; the category name is not evidence either.
        reply[2] = {'supplier_id': self.registered_only.id, 'item_id': self.tripod.id, 'level': 'direct',
                    'evidence': 'Professional tripods', 'reason': 'Invented.'}
        reply[3] = {'supplier_id': self.registered_only.id, 'item_id': self.mic.id, 'level': 'family',
                    'evidence': 'Audio and Visual Equipment', 'reason': 'Registered in the category.'}
        payload, _ = self._match(_fake_client(reply))

        office = self._by_name(payload)['Office Plus']
        self.assertEqual([m['level'] for m in office['item_matches']], ['none', 'none'])
        self.assertEqual([m['evidence'] for m in office['item_matches']], ['', ''])
        self.assertEqual(office['items_covered'], 0)

    def test_unknown_ids_are_dropped(self):
        reply = self._good_reply() + [
            {'supplier_id': 999999, 'item_id': self.tripod.id, 'level': 'direct', 'evidence': 'x', 'reason': 'Unknown supplier.'},
            {'supplier_id': self.media.id, 'item_id': 999999, 'level': 'direct', 'evidence': 'Video tripods', 'reason': 'Unknown item.'},
        ]
        payload, _ = self._match(_fake_client(reply))

        group = payload['groups'][0]
        self.assertEqual({s['id'] for s in group['suppliers']}, {self.media.id, self.registered_only.id})
        for supplier in group['suppliers']:
            self.assertEqual([m['item_id'] for m in supplier['item_matches']], [self.tripod.id, self.mic.id])

    def test_missing_pairs_count_as_none(self):
        payload, _ = self._match(_fake_client(self._good_reply()[:1]))
        media = self._by_name(payload)['Media Gear']
        self.assertEqual([m['level'] for m in media['item_matches']], ['direct', 'none'])

    def test_ineligible_suppliers_are_never_sent(self):
        unverified = make_eligible_supplier('Hidden Sounds', self.av)
        unverified.products_services = 'Tripods'
        unverified.save()
        unverified.documents.filter(doc_type='tax_clearance').update(verification_status='Pending')
        fake = _fake_client(self._good_reply())

        payload, _ = self._match(fake)

        prompt = fake.models.generate_content.call_args.kwargs['contents']
        self.assertNotIn('Hidden Sounds', prompt)
        self.assertNotIn(f'"supplier_id": {unverified.id},', prompt)
        self.assertIn('Media Gear', prompt)
        self.assertEqual([s['company_name'] for s in payload['groups'][0]['excluded_suppliers']], ['Hidden Sounds'])

    def test_no_sensitive_supplier_fields_in_the_request(self):
        fake = _fake_client(self._good_reply())
        self._match(fake)

        prompt = fake.models.generate_content.call_args.kwargs['contents']
        for value in (self.media.tin, self.media.email, self.media.contact_phone,
                      self.media.business_address, self.media.contact_person, 'tax_clearance.pdf'):
            self.assertNotIn(value, prompt)
        suppliers = json.loads(prompt.split('Suppliers (JSON):\n', 1)[1])
        self.assertEqual(set(suppliers[0]), {
            'supplier_id', 'name', 'goods_services', 'products_services', 'registered_categories', 'past_items',
        })

    def test_past_rfq_items_are_sent_but_not_from_the_current_pr(self):
        older = PurchaseRequest.objects.create(entity_name='CTU', pr_no='2026-10-001', grand_total=0)
        old_item = self._item('Shotgun microphone with windscreen', pr=older)
        rfq = RFQ.objects.create(
            purchase_request=older, supplier=self.media, category=self.av, subject='RFQ', message='Quote',
            status=RFQ.STATUS_QUOTATION_RECEIVED, sent_at=timezone.now() - timedelta(days=40),
            submitted_at=timezone.now() - timedelta(days=35),
        )
        RFQItem.objects.create(rfq=rfq, purchase_request_item=old_item)
        current = RFQ.objects.create(
            purchase_request=self.pr, supplier=self.media, category=self.av, subject='RFQ', message='Quote',
            status=RFQ.STATUS_QUOTATION_RECEIVED, sent_at=timezone.now(), submitted_at=timezone.now(),
        )
        RFQItem.objects.create(rfq=current, purchase_request_item=self.tripod)
        fake = _fake_client(self._good_reply())

        self._match(fake)

        suppliers = json.loads(fake.models.generate_content.call_args.kwargs['contents'].split('Suppliers (JSON):\n', 1)[1])
        media = next(s for s in suppliers if s['supplier_id'] == self.media.id)
        self.assertEqual(media['past_items'], ['Shotgun microphone with windscreen'])

    def test_cache_hit_makes_no_second_call(self):
        fake = _fake_client(self._good_reply())
        first, _ = self._match(fake)
        second, make_client = self._match(fake)

        self.assertEqual(fake.models.generate_content.call_count, 1)
        make_client.assert_not_called()
        self.assertEqual(ItemMatchCache.objects.filter(purchase_request=self.pr).count(), 1)
        self.assertEqual(second['groups'][0]['suppliers'], first['groups'][0]['suppliers'])

        # Changed supplier data is a new input: asked again.
        self.registered_only.products_services = 'Photocopiers\nTripods'
        self.registered_only.save()
        self._match(fake)
        self.assertEqual(fake.models.generate_content.call_count, 2)

    def test_api_failure_falls_back_to_keywords(self):
        with self.assertLogs('api.ai_item_matcher', level='WARNING') as logs:
            payload, _ = self._match(_fake_client(error=ConnectionError('network down')))

        self.assertIn("category 'Audio and Visual Equipment' (model test-model)", logs.output[0])
        group = payload['groups'][0]
        self.assertEqual(group['item_match_source'], 'keyword')
        media = self._by_name(payload)['Media Gear']
        self.assertEqual(media['match_source'], 'keyword')
        self.assertEqual([m['level'] for m in media['item_matches']], ['direct', 'direct'])
        self.assertEqual([m['evidence'] for m in media['item_matches']], ['Video tripods and monopods', 'Wireless microphones'])
        self.assertIn('Based on keyword matching', media['score_breakdown'][0]['explanation'])
        office = self._by_name(payload)['Office Plus']
        self.assertEqual(office['items_covered'], 0)
        # A fallback is not cached: the AI is tried again next time.
        self.assertFalse(ItemMatchCache.objects.exists())

    def test_invalid_json_falls_back_to_keywords(self):
        with self.assertLogs('api.ai_item_matcher', level='WARNING'):
            payload, _ = self._match(_fake_client('not json'))
        self.assertEqual(payload['groups'][0]['item_match_source'], 'keyword')

    def test_quota_error_is_retried_once(self):
        fake = mock.MagicMock()
        fake.models.generate_content.side_effect = [_quota_error(), mock.MagicMock(text=json.dumps(self._good_reply()))]
        payload, _ = self._match(fake)

        self.assertEqual(fake.models.generate_content.call_count, 2)
        self.assertEqual(payload['groups'][0]['item_match_source'], 'ai')

    def test_repeated_quota_error_falls_back_to_keywords(self):
        fake = _fake_client(error=_quota_error())
        with self.assertLogs('api.ai_item_matcher', level='WARNING') as logs:
            payload, _ = self._match(fake)

        self.assertEqual(fake.models.generate_content.call_count, 2)
        self.assertIn('quota', logs.output[0])
        self.assertEqual(payload['groups'][0]['item_match_source'], 'keyword')

    def test_no_key_uses_keywords_without_calling_the_api(self):
        with mock.patch.dict(os.environ, {'GEMINI_API_KEY': ''}):
            payload, make_client = self._match(_fake_client(self._good_reply()))
        make_client.assert_not_called()
        self.assertEqual(payload['groups'][0]['item_match_source'], 'keyword')

    def test_at_most_three_group_requests_at_a_time(self):
        for n in range(5):
            category = Category.objects.get_or_create(name=f'Group {n}')[0]
            self._item(f'Item for group {n}', category=category.name)
            supplier = make_eligible_supplier(f'Supplier{n} Trading', category)
            supplier.products_services = f'Item for group {n}'
            supplier.save()
        lock, state = threading.Lock(), {'active': 0, 'peak': 0}

        def slow_reply(**kwargs):
            with lock:
                state['active'] += 1
                state['peak'] = max(state['peak'], state['active'])
            time.sleep(0.05)
            with lock:
                state['active'] -= 1
            return mock.MagicMock(text='[]')

        fake = mock.MagicMock()
        fake.models.generate_content.side_effect = slow_reply
        self._match(fake)

        self.assertEqual(fake.models.generate_content.call_count, 6)
        self.assertLessEqual(state['peak'], ai_item_matcher.MAX_PARALLEL_REQUESTS)


class KeywordMatcherTests(TestCase):
    def _profile(self, products, categories=('Audio and Visual Equipment',), goods=''):
        return {1: {
            'id': 1, 'name': 'X', 'goods_services': goods or ','.join(categories),
            'products_services': ai_item_matcher.product_lines(products),
            'registered_categories': list(categories), 'past_items': [],
        }}

    def test_direct_family_and_none(self):
        items = [(10, 'LED Video Light Kit, bi-color, 60W'), (11, 'LED Wall Display, indoor'), (12, 'Paper shredder')]
        result = ai_item_matcher.keyword_matches(items, self._profile('LED video lights\nTripods'))[1]
        self.assertEqual(result[10]['level'], 'direct')
        self.assertEqual(result[10]['evidence'], 'LED video lights')
        self.assertEqual(result[11]['level'], 'family')
        self.assertEqual(result[12]['level'], 'none')

    def test_category_names_in_goods_services_are_not_evidence(self):
        items = [(10, 'Audio mixer, 8 channel')]
        result = ai_item_matcher.keyword_matches(items, self._profile(''))[1]
        self.assertEqual(result[10]['level'], 'none')

    def test_older_single_line_text_is_split_into_entries(self):
        self.assertEqual(ai_item_matcher.product_lines('Toner, SSD; keyboards'), ['Toner', 'SSD', 'keyboards'])
        self.assertEqual(ai_item_matcher.product_lines('Toner cartridges\nSSD, NVMe'), ['Toner cartridges', 'SSD, NVMe'])
