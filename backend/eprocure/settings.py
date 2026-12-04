import os
import sys
from pathlib import Path

from dotenv import load_dotenv

load_dotenv()

BASE_DIR = Path(__file__).resolve().parent.parent

SECRET_KEY = os.getenv('DJANGO_SECRET_KEY', 'django-insecure-change-this')
DEBUG = os.getenv('DJANGO_DEBUG', 'True').lower() in ('1', 'true', 'yes')

ALLOWED_HOSTS = os.getenv('DJANGO_ALLOWED_HOSTS', '127.0.0.1,localhost').split(',')

# Render ends HTTPS at its proxy and forwards plain HTTP, marking the original
# scheme in X-Forwarded-Proto. Trusting that header lets build_absolute_uri()
# return https:// upload links, which an https frontend can embed without the
# browser blocking them as mixed content.
SECURE_PROXY_SSL_HEADER = ('HTTP_X_FORWARDED_PROTO', 'https')

INSTALLED_APPS = [
    'django.contrib.admin',
    'django.contrib.auth',
    'django.contrib.contenttypes',
    'django.contrib.sessions',
    'django.contrib.messages',
    'django.contrib.staticfiles',
    'corsheaders',
    'api',
]

MIDDLEWARE = [
    'corsheaders.middleware.CorsMiddleware',
    'django.middleware.security.SecurityMiddleware',
    'django.contrib.sessions.middleware.SessionMiddleware',
    'django.middleware.common.CommonMiddleware',
    'django.middleware.csrf.CsrfViewMiddleware',
    'django.contrib.auth.middleware.AuthenticationMiddleware',
    'django.contrib.messages.middleware.MessageMiddleware',
    'django.middleware.clickjacking.XFrameOptionsMiddleware',
]

ROOT_URLCONF = 'eprocure.urls'

TEMPLATES = [
    {
        'BACKEND': 'django.template.backends.django.DjangoTemplates',
        'DIRS': [str(BASE_DIR / 'api' / 'rfq' / 'templates')],
        'APP_DIRS': True,
        'OPTIONS': {
            'context_processors': [
                'django.template.context_processors.debug',
                'django.template.context_processors.request',
                'django.contrib.auth.context_processors.auth',
                'django.contrib.messages.context_processors.messages',
            ],
        },
    },
]

WSGI_APPLICATION = 'eprocure.wsgi.application'

USE_SQLITE = os.getenv('DJANGO_USE_SQLITE', '1') in ('1', 'true', 'yes')

if USE_SQLITE:
    DATABASES = {
        'default': {
            'ENGINE': 'django.db.backends.sqlite3',
            'NAME': str(BASE_DIR / 'db.sqlite3'),
        }
    }
else:
    DATABASES = {
        'default': {
            'ENGINE': os.getenv('DJANGO_DB_ENGINE', 'django.db.backends.mysql'),
            'NAME': os.getenv('DB_NAME', 'eprocure'),
            'USER': os.getenv('DB_USER', 'root'),
            'PASSWORD': os.getenv('DB_PASSWORD', ''),
            'HOST': os.getenv('DB_HOST', 'localhost'),
            'PORT': os.getenv('DB_PORT', '3306'),
            'OPTIONS': {
                'init_command': "SET sql_mode='STRICT_TRANS_TABLES'",
                # Railway's public TCP proxy can take several seconds to pass
                # on MySQL's greeting; a short client default drops the
                # connection mid-handshake ("Lost connection ... reading
                # initial communication packet").
                'connect_timeout': int(os.getenv('DB_CONNECT_TIMEOUT', '30')),
            },
            # Reuse a connection across requests instead of paying the slow
            # handshake every time.
            'CONN_MAX_AGE': int(os.getenv('DB_CONN_MAX_AGE', '60')),
            'CONN_HEALTH_CHECKS': True,
        }
    }

AUTH_PASSWORD_VALIDATORS = []

LANGUAGE_CODE = 'en-us'
TIME_ZONE = 'UTC'
USE_I18N = True
USE_TZ = True

# Uploaded files are also kept in this S3 bucket when it is set, so they
# survive a host whose disk is wiped on redeploy (see api/file_store.py).
# Uses the same AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY as Textract. Tests
# never touch S3.
_RUNNING_TESTS = 'test' in sys.argv[1:2] or 'pytest' in sys.modules
UPLOADS_S3_BUCKET = '' if _RUNNING_TESTS else os.getenv('AWS_STORAGE_BUCKET_NAME', '').strip()
UPLOADS_S3_REGION = os.getenv('AWS_S3_REGION') or os.getenv('AWS_REGION') or ''
UPLOADS_S3_PREFIX = os.getenv('AWS_S3_PREFIX', 'uploads/')

# Tests never call the real Gemini API, even when .env holds a key: the AI
# modules read GEMINI_API_KEY at call time, and tests that need it patch it.
if _RUNNING_TESTS:
    os.environ['GEMINI_API_KEY'] = ''

STATIC_URL = '/static/'
STATIC_ROOT = BASE_DIR / 'staticfiles'
DEFAULT_AUTO_FIELD = 'django.db.models.BigAutoField'

EMAIL_BACKEND = os.getenv('EMAIL_BACKEND', 'django.core.mail.backends.console.EmailBackend')
EMAIL_HOST = os.getenv('EMAIL_HOST', '')
EMAIL_PORT = int(os.getenv('EMAIL_PORT', '587'))
EMAIL_HOST_USER = os.getenv('EMAIL_HOST_USER', '')
EMAIL_HOST_PASSWORD = os.getenv('EMAIL_HOST_PASSWORD', '')
EMAIL_USE_TLS = os.getenv('EMAIL_USE_TLS', '1').lower() in ('1', 'true', 'yes')
DEFAULT_FROM_EMAIL = os.getenv('DEFAULT_FROM_EMAIL', 'BAC Secretariat <no-reply@eprocure.local>')
# Seconds to wait on the SMTP server, so an unreachable mail server cannot
# hang the request that sends (e.g. approving a supplier).
EMAIL_TIMEOUT = int(os.getenv('EMAIL_TIMEOUT', '15'))

# The app's warnings and errors (a failed email, an OCR outage) go to the
# console and to backend/logs/eprocure.log, so a missed email can still be
# explained after the server restarts. The file rotates at 1 MB, keeping 3.
LOG_DIR = BASE_DIR / 'logs'
LOG_DIR.mkdir(exist_ok=True)
LOGGING = {
    'version': 1,
    'disable_existing_loggers': False,
    'formatters': {
        'timestamped': {'format': '{asctime} {levelname} {name}: {message}', 'style': '{'},
    },
    'handlers': {
        'console': {'class': 'logging.StreamHandler', 'formatter': 'timestamped'},
        'file': {
            'class': 'logging.handlers.RotatingFileHandler',
            'filename': LOG_DIR / 'eprocure.log',
            'maxBytes': 1_000_000,
            'backupCount': 3,
            'encoding': 'utf-8',
            'formatter': 'timestamped',
        },
    },
    'loggers': {
        # Test runs fail emails on purpose; they stay out of the real log file.
        'api': {
            'handlers': ['console'] if 'test' in sys.argv[1:2] else ['console', 'file'],
            'level': 'WARNING', 'propagate': False,
        },
    },
}

CORS_ALLOW_ALL_ORIGINS = False
CORS_ALLOWED_ORIGINS = [
    origin.strip()
    for origin in os.getenv('FRONTEND_ORIGIN', 'http://localhost:5173,http://127.0.0.1:5173').split(',')
    if origin.strip()
]
# The frontend origin links (e.g. the password-reset email) are built against -
# the first entry of the same FRONTEND_ORIGIN env var CORS reads above, so
# there is exactly one source of truth for "where the frontend is hosted".
FRONTEND_ORIGIN = CORS_ALLOWED_ORIGINS[0] if CORS_ALLOWED_ORIGINS else 'http://localhost:5173'
# The frontend sends the session cookie via ``credentials: 'include'`` on every
# request, so the browser must see it as an allowed, credentialed origin -
# CORS_ALLOW_ALL_ORIGINS (the previous "*") cannot be combined with credentials.
CORS_ALLOW_CREDENTIALS = True
CORS_ALLOW_HEADERS = [
    'accept',
    'authorization',
    'content-type',
    'user-agent',
    'x-csrftoken',
    'x-requested-with',
]

# The frontend (Vercel) and backend (Render) are on different domains in
# production, so the session cookie must be sendable cross-site: that needs
# SameSite=None, which in turn requires Secure. Default to that unconditionally
# (not just in production) rather than switching on DEBUG, because the local
# dev setup (VITE_API_BASE_URL=http://127.0.0.1:8000, Vite serving the
# frontend on http://localhost:5173) already has the backend and frontend on
# different hostnames, which browsers treat as cross-site regardless of DEBUG
# - a Lax cookie would silently never be sent back on those fetch() calls.
# Secure still works over plain HTTP here because Chrome/Firefox/Safari treat
# loopback origins (localhost and 127.0.0.1) as secure contexts. Override via
# env if the deployment needs something else.
SESSION_COOKIE_SAMESITE = os.getenv('SESSION_COOKIE_SAMESITE', 'None')
SESSION_COOKIE_SECURE = os.getenv('SESSION_COOKIE_SECURE', 'true').lower() in ('1', 'true', 'yes')
CSRF_COOKIE_SAMESITE = SESSION_COOKIE_SAMESITE
CSRF_COOKIE_SECURE = SESSION_COOKIE_SECURE
