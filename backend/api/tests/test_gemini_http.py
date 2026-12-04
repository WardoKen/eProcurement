"""The Gemini client goes through the US relay only when GEMINI_PROXY_URL is set."""
import os
from unittest import mock

from django.test import SimpleTestCase

from api import gemini_http


class GeminiHttpOptionsTests(SimpleTestCase):
    def test_without_a_proxy_the_client_calls_google_directly(self):
        with mock.patch.dict(os.environ, {'GEMINI_PROXY_URL': '', 'GEMINI_PROXY_SECRET': 'unused'}):
            options = gemini_http.http_options(5000)
        self.assertEqual(options.timeout, 5000)
        self.assertIsNone(options.base_url)
        self.assertFalse(options.headers)

    def test_with_a_proxy_the_client_calls_the_relay_with_the_secret(self):
        env = {'GEMINI_PROXY_URL': ' https://example.vercel.app/api/gemini ', 'GEMINI_PROXY_SECRET': 's3cret'}
        with mock.patch.dict(os.environ, env):
            options = gemini_http.http_options(5000)
        self.assertEqual(options.timeout, 5000)
        self.assertEqual(options.base_url, 'https://example.vercel.app/api/gemini')
        self.assertEqual(options.headers, {'x-proxy-secret': 's3cret'})

    def test_the_sdk_sends_requests_under_the_relay_path(self):
        from google import genai

        env = {'GEMINI_PROXY_URL': 'https://example.vercel.app/api/gemini', 'GEMINI_PROXY_SECRET': 's3cret'}
        with mock.patch.dict(os.environ, env):
            client = genai.Client(api_key='test-key', http_options=gemini_http.http_options(5000))
        request = client._api_client._build_request('post', 'models/test-model:generateContent', {})
        # The relay (api/gemini.js) accepts v1 and v1beta, whichever the SDK uses.
        self.assertRegex(request.url, r'^https://example\.vercel\.app/api/gemini/v1(beta)?/models/test-model:generateContent$')
        self.assertEqual(request.headers['x-proxy-secret'], 's3cret')
        self.assertEqual(request.headers['x-goog-api-key'], 'test-key')
