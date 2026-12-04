"""HTTP options for the Gemini client, shared by the AI modules.

Google refuses Gemini API calls from some hosting regions with "User location
is not supported for the API use", the deployed backend's Render servers in
Singapore among them. There, GEMINI_PROXY_URL points the client at the
relay in the frontend's Vercel project (api/gemini.js), which runs in the US
and passes the request on to Google unchanged.

Settings (environment):
    GEMINI_PROXY_URL     the relay, e.g. https://<frontend>/api/gemini. Unset
                         or empty means calling Google directly.
    GEMINI_PROXY_SECRET  the shared secret the relay requires; the same value
                         must be set in the Vercel project.
"""
import os

PROXY_SECRET_HEADER = 'x-proxy-secret'


def http_options(timeout_ms):
    from google.genai import types

    proxy_url = (os.getenv('GEMINI_PROXY_URL') or '').strip()
    if not proxy_url:
        return types.HttpOptions(timeout=timeout_ms)
    secret = (os.getenv('GEMINI_PROXY_SECRET') or '').strip()
    return types.HttpOptions(
        timeout=timeout_ms,
        base_url=proxy_url,
        headers={PROXY_SECRET_HEADER: secret},
    )
