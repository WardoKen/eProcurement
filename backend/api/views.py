import csv
import hashlib
import json
import logging
import re
import secrets
import sys
import time
import zoneinfo
from functools import wraps
from types import SimpleNamespace
from datetime import datetime, timedelta
from pathlib import Path

from io import BytesIO

from django.http import HttpResponse, JsonResponse, StreamingHttpResponse
from django.core.mail import EmailMessage
from django.views.decorators.csrf import csrf_exempt
from django.views.decorators.http import require_GET, require_POST, require_http_methods
from django.utils import timezone
from django.utils.dateparse import parse_date
from django.template.loader import render_to_string
from django.db import IntegrityError, transaction
from django.db.models import Avg, Case, Count, Exists, F, IntegerField, Min, OuterRef, Prefetch, Q, Value, When
from django.db.models.functions import TruncMonth
from django.conf import settings
from django.utils.text import slugify
from django.core.serializers.json import DjangoJSONEncoder
from botocore.exceptions import BotoCoreError, ClientError
from xhtml2pdf import pisa

BACKEND_ROOT = Path(__file__).resolve().parent.parent
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

try:
    from ocr.ocr_service import OCRUnavailableError, TextractOCRService, as_ocr_unavailable
    from ocr.layout_parser import DocumentLayoutParser
    from ocr.purchase_request_parser import parse_purchase_request
    from ocr.form_autofill import FormAutoFillService
    from ocr.validation import ValidationService
    from ocr.debug_utils import write_debug_json
    from ocr import signature_detection
except ImportError:  # pragma: no cover
    from backend.ocr.ocr_service import OCRUnavailableError, TextractOCRService, as_ocr_unavailable
    from backend.ocr.layout_parser import DocumentLayoutParser
    from backend.ocr.purchase_request_parser import parse_purchase_request
    from backend.ocr.form_autofill import FormAutoFillService
    from backend.ocr.validation import ValidationService
    from backend.ocr.debug_utils import write_debug_json
    from backend.ocr import signature_detection

from .models import Role, Supplier, User, SupplierDocument, Category, SupplierCategory, PasswordResetToken
from .models import PurchaseRequest, PurchaseRequestItem, PRNumberSequence, PRNumberFormat, PRNotificationSettings, Quotation, Notification, RFQ, RFQItem
from .models import AuditLog, PRAuditLog, PRPostingLog, SupplierChangeLog
from .auth import require_auth
from . import ai_categorizer, ai_item_matcher, audit, bac_emails, document_fields, eligibility, file_store, pr_changes, pr_posting, related_categories, signature_review, pr_progress, supplier_attention, supplier_changes, supplier_documents, supplier_emails, supplier_onboarding, supplier_scoring
from .mail import send_with_retry
from .rfq import procurement_checks
from .file_validation import UploadKind, FileValidationError, validate_upload
from .supplier_registration import (
    REQUIRED_DOCUMENTS,
    REQUIRED_UPLOAD_KEYS,
    OPTIONAL_UPLOAD_KEYS,
    MAX_UPLOAD_SIZE,
    clean_product_lines,
    get_required_business_document_key,
    sanitize_text,
    validate_supplier_payload,
    _save_supplier_upload,
)

from api.rfq.services.rfq_generator import generate_rfq_pdf
from api.rfq.procurement_modes import (
    procurement_mode_choices,
    normalize_procurement_mode,
)

UPLOADS_DIR = Path(settings.BASE_DIR) / 'uploads'
UPLOADS_DIR.mkdir(parents=True, exist_ok=True)

logger = logging.getLogger(__name__)


_ocr_service = None


def get_ocr_service() -> TextractOCRService:
    """Return the shared Textract client, building it on first use.

    Constructed lazily (and cached) because boto3 raises NoRegionError during
    client construction: at import time that took down every endpoint in the
    app, not just PR upload. Left unset on failure so a corrected environment
    is picked up on the next request.
    """
    global _ocr_service
    if _ocr_service is None:
        _ocr_service = TextractOCRService(language='en')
    return _ocr_service


layout_parser = DocumentLayoutParser()
auto_fill_service = FormAutoFillService()
validation_service = ValidationService()


def normalize_text(value: str) -> str:
    return re.sub(r'\s+', ' ', (value or '')).strip()


# --- Signature-presence validation (uploaded PR) ---------------------------
# The signature check runs once at upload, then the derived regions + result are
# cached in a sidecar file next to the upload so "Recheck Signatures" and the
# Save guard can re-measure the document without re-running OCR/Textract.
SIGNATORY_NAME_FIELDS = {
    signature_detection.REQUESTED_BY: ('requested_by_name', 'requestedBy'),
    signature_detection.FUNDS_AVAILABLE: ('funds_available_name',),
    signature_detection.APPROVED_BY: ('approved_by_name',),
    signature_detection.TWG: ('twg_name',),
}


def _signatory_names(fields: dict) -> dict:
    names = {}
    for key, aliases in SIGNATORY_NAME_FIELDS.items():
        for alias in aliases:
            value = str((fields or {}).get(alias) or '').strip()
            if value:
                names[key] = value
                break
    return names


def _declaration_acknowledged(fields: dict) -> bool:
    """Strict check for the PR Submission Declaration acknowledgement flag.

    Only an explicit boolean ``True`` (or the string ``"true"``) counts -
    ``False`` / missing / ``None`` / anything else is treated as not acknowledged.
    """
    value = (fields or {}).get('declaration_acknowledged')
    if value is None:
        value = (fields or {}).get('declarationAcknowledged')
    if isinstance(value, bool):
        return value
    return str(value).strip().lower() == 'true'


def _sigcheck_path(filename: str) -> Path:
    safe = Path(str(filename or '')).name
    return UPLOADS_DIR / f'{safe}.sigcheck.json'


def _write_sigcheck(filename: str, regions: dict, result: dict) -> None:
    if not filename:
        return
    payload = {
        'version': signature_detection.SIDECAR_VERSION,
        'filename': Path(str(filename)).name,
        'generated_at': timezone.now().isoformat(),
        'regions': regions,
        'result': result,
    }
    try:
        with open(_sigcheck_path(filename), 'w', encoding='utf-8') as handle:
            json.dump(payload, handle)
    except OSError:
        return
    file_store.push(_sigcheck_path(filename))


def _read_sigcheck(filename: str) -> dict | None:
    if not filename:
        return None
    file_store.pull(_sigcheck_path(filename))
    try:
        with open(_sigcheck_path(filename), encoding='utf-8') as handle:
            data = json.load(handle)
    except (OSError, json.JSONDecodeError):
        return None
    if data.get('version') != signature_detection.SIDECAR_VERSION:
        return None
    return data


def _textract_path(filename: str) -> Path:
    safe = Path(str(filename or '')).name
    return UPLOADS_DIR / f'{safe}.textract.json'


def _write_textract_blocks(filename: str, blocks) -> None:
    """Keep the upload's Textract blocks so a recheck never needs OCR again.

    A scanned PR has no text layer; without these blocks a recheck could not
    find the signature boxes at all.
    """
    if not filename or not blocks:
        return
    try:
        with open(_textract_path(filename), 'w', encoding='utf-8') as handle:
            json.dump({'Blocks': blocks}, handle)
    except OSError:
        return
    file_store.push(_textract_path(filename))


def _extract_path(filename: str) -> Path:
    safe = Path(str(filename or '')).name
    return UPLOADS_DIR / f'{safe}.extract.json'


def _write_extract_sidecar(filename: str, fields: dict) -> None:
    """Keep the raw extraction from an upload so create_pr can store it in
    the PR's write-once ``original_extract_json`` (server-side, so the
    browser never supplies its own "original")."""
    if not filename:
        return
    payload = {
        'filename': Path(str(filename)).name,
        'generated_at': timezone.now().isoformat(),
        'fields': fields,
    }
    try:
        with open(_extract_path(filename), 'w', encoding='utf-8') as handle:
            json.dump(payload, handle, cls=DjangoJSONEncoder)
    except (OSError, TypeError, ValueError):
        return
    file_store.push(_extract_path(filename))


def _read_extract_sidecar(filename: str):
    if not filename:
        return None
    file_store.pull(_extract_path(filename))
    try:
        with open(_extract_path(filename), encoding='utf-8') as handle:
            data = json.load(handle)
    except (OSError, json.JSONDecodeError):
        return None
    return data if isinstance(data, dict) else None


def _read_textract_blocks(filename: str):
    if not filename:
        return None
    file_store.pull(_textract_path(filename))
    try:
        with open(_textract_path(filename), encoding='utf-8') as handle:
            data = json.load(handle)
    except (OSError, json.JSONDecodeError):
        return None
    blocks = data.get('Blocks') if isinstance(data, dict) else None
    return blocks if isinstance(blocks, list) and blocks else None


def run_signature_validation(filename: str, textract_blocks, names: dict) -> dict:
    """Analyse the uploaded document and persist the regions + result sidecar."""
    file_path = UPLOADS_DIR / Path(str(filename or '')).name
    if not file_store.pull(file_path):
        return signature_detection.blank_result(names)
    _write_textract_blocks(filename, textract_blocks)
    result = signature_detection.analyze(file_path, textract_blocks, names=names)
    _write_sigcheck(filename, result.get('regions', {}), result)
    return result


def recheck_signature_validation(filename: str, names: dict) -> dict:
    """Re-measure signatures using the cached regions, or a fresh analysis.

    A fresh analysis reuses the Textract blocks saved at upload, so a scanned
    document is located exactly as it was the first time.
    """
    file_path = UPLOADS_DIR / Path(str(filename or '')).name
    if not file_store.pull(file_path):
        return signature_detection.blank_result(names)
    sidecar = _read_sigcheck(filename)
    if sidecar and sidecar.get('regions'):
        result = signature_detection.reanalyze(file_path, sidecar['regions'], names=names)
    else:
        result = signature_detection.analyze(file_path, _read_textract_blocks(filename), names=names)
    _write_sigcheck(filename, result.get('regions', {}), result)
    return result


def _signature_confirmations(fields: dict) -> set:
    """Signatory keys the submitter confirmed by hand (from "Please confirm")."""
    raw = (fields or {}).get('signature_confirmations') or (fields or {}).get('signatureConfirmations') or []
    if not isinstance(raw, (list, tuple)):
        return set()
    return {str(key) for key in raw if str(key) in signature_detection.REQUIRED_SIGNATORIES}


def _signature_guard(filename: str, names: dict, confirmations=frozenset()):
    """The End User's submission gate (rules in ``api.signature_review``).

    Returns ``(error_payload, confirmed_keys, result)``. ``error_payload`` is
    ``None`` when the save may proceed; ``confirmed_keys`` are the "uncertain"
    boxes the submitter confirmed, to record who confirmed what; ``result`` is
    the detector output the decision was made on.

    The check re-analyses the actual document, never a value from the browser.
    A submission whose document is not on the server is refused: there is
    nothing to check, and nothing for the BAC to review.
    """
    file_path = UPLOADS_DIR / Path(str(filename or '')).name
    if not filename or not file_store.pull(file_path):
        return {
            'success': False,
            'error': (
                'The uploaded Purchase Request document could not be found. '
                'Upload the signed document again before submitting.'
            ),
            'document_missing': True,
        }, [], None
    result = recheck_signature_validation(filename, names)
    error, confirmed_keys = signature_review.check_submission(result, confirmations)
    return error, confirmed_keys, result


def extract_text_from_upload(path: Path, filename: str) -> tuple[dict, str]:
    lower_name = filename.lower()
    if lower_name.endswith('.pdf') or lower_name.endswith(('.png', '.jpg', '.jpeg', '.bmp', '.webp', '.tiff', '.tif')):
        # Client construction and the live Textract call are both AWS-facing.
        # Any config/auth fault becomes OCRUnavailableError so callers have a
        # single exception type to map onto an HTTP response.
        try:
            document = get_ocr_service().process_file(path, filename)
        except OCRUnavailableError:
            raise
        except (BotoCoreError, ClientError) as exc:
            raise (as_ocr_unavailable(exc) or OCRUnavailableError(str(exc), configured=True)) from exc
        layout = layout_parser.parse(document)
        return {
            "document": document.to_dict(),
            "layout": layout,
            "textract_blocks": document.textract_blocks,
            "textract_response": document.textract_response,
        }, 'ocr'
    return {'document': {'pages': [], 'raw_text': '', 'source': 'none', 'filename': filename}, 'layout': {'blocks': [], 'text': '', 'line_count': 0}}, 'none'


def ocr_unavailable_response(exc: OCRUnavailableError, *, filename: str = '', file_url: str | None = None):
    """503 for an OCR outage, keeping the uploaded document addressable.

    The real AWS error is logged server-side only - the client gets the
    distinction it can act on (not configured vs. rejected) without any AWS
    internals or credentials leaking into the response.
    """
    if exc.configured:
        message = (
            'The document scanning service rejected this request, so the Purchase Request '
            'could not be read automatically. Your file was uploaded - please try again '
            'shortly or contact your administrator.'
        )
        error_code = 'ocr_request_failed'
    else:
        message = (
            'Document scanning is not configured on this server, so the Purchase Request '
            'could not be read automatically. Your file was uploaded - enter the details '
            'manually or contact your administrator.'
        )
        error_code = 'ocr_not_configured'

    payload = {
        'success': False,
        'message': message,
        'error_code': error_code,
        'ocr_available': False,
    }
    if filename:
        payload['filename'] = filename
    if file_url:
        payload['fileUrl'] = file_url
    return JsonResponse(payload, status=503)


def is_purchase_request_document(document: dict, parsed: dict) -> bool:
    raw_text = str(document.get('raw_text') or '')
    normalized_text = re.sub(r'[^a-z0-9]+', ' ', raw_text.lower()).strip()
    if re.search(r'purchase request|purchase requisition', normalized_text):
        return True

    structural_terms = (
        'pr no', 'requested by', 'approved by', 'funds available',
        'item description', 'unit cost', 'quantity', 'grand total',
    )
    matched_terms = sum(term in normalized_text for term in structural_terms)
    has_items = bool(parsed.get('requested_items') or parsed.get('items'))
    has_header = bool(parsed.get('entityName') or parsed.get('prNumber') or parsed.get('fundCluster'))
    return matched_terms >= 2 and (has_items or has_header)


def get_line_value(lines: list[str], source: str, labels: list[str], fallback_pattern: str | None = None) -> str | None:
    regex = re.compile(rf"^(?:{'|'.join(map(re.escape, labels))})\s*[:\-]\s*(.+)$", re.I)
    for line in lines:
        match = regex.match(line)
        if match:
            return normalize_text(match.group(1))
    if fallback_pattern:
        fallback = re.search(fallback_pattern, source, re.I)
        if fallback:
            return normalize_text(fallback.group(1))
    return None


def get_table_description(lines: list[str]) -> str | None:
    for index, line in enumerate(lines):
        if re.search(r'\bDescription\b|\bStock No\b', line, re.I):
            for next_line in lines[index + 1:]:
                if not next_line:
                    continue
                if re.match(r'^(supplier|address|tin|date|p\.o\.|p\.r\.|mode|total|amount|place of delivery|delivery term|payment term)', next_line, re.I):
                    break
                if re.match(r'^\d+\.', next_line) or re.match(r'^units?', next_line, re.I) or re.match(r'^\S+\s+units?\s+', next_line, re.I):
                    return normalize_text(next_line)
                if re.search(r'\bclamp meter\b|\bdescription\b', next_line, re.I):
                    return normalize_text(next_line)
    return None


def extract_fields_from_text(text: str) -> dict:
    source = (text or '').replace('\r', '')
    lines = [line.strip() for line in source.splitlines() if line.strip()]
    return {
        'supplier': get_line_value(lines, source, ['supplier'], r'Supplier\s*[:\-]\s*([^\n]+)'),
        'address': get_line_value(lines, source, ['address'], r'Address\s*[:\-]\s*([^\n]+)'),
        'tin': get_line_value(lines, source, ['tin'], r'TIN\s*[:\-]\s*([^\n]+)'),
        'poNumber': get_line_value(lines, source, ['p.o. no', 'po no', 'p.o. number', 'po number'], r'P\.O\.\s*No\.\?\s*[:\-]\s*([A-Za-z0-9-]+)'),
        'date': get_line_value(lines, source, ['date'], r'Date\s*[:\-]\s*([^\n]+)'),
        'prNumber': get_line_value(lines, source, ['p.r. no', 'pr no', 'pr number'], r'P\.R\.\s*No\.\?\s*[:\-]\s*([A-Za-z0-9-]+)'),
        'modeOfProcurement': get_line_value(lines, source, ['mode of procurement'], r'Mode of Procurement\s*[:\-]?\s*([^\n]+)'),
        'placeOfDelivery': get_line_value(lines, source, ['place of delivery'], r'Place of Delivery\s*[:\-]?\s*([^\n]+)'),
        'paymentTerm': get_line_value(lines, source, ['payment term'], r'Payment Term\s*[:\-]?\s*([^\n]+)'),
        'totalAmount': (get_line_value(lines, source, ['total amount'], r'Total\s*Amount\s*[:\-]?\s*₱?\s*([0-9,\.]+)')
                        or get_line_value(lines, source, ['total'], r'Total\s*[:\-]?\s*₱?\s*([0-9,\.]+)')
                        or get_line_value(lines, source, ['amount'], r'Amount\s*[:\-]?\s*₱?\s*([0-9,\.]+)')),
        'items': (get_table_description(lines)
                  or get_line_value(lines, source, ['description'], r'Description\s*[:\-]?\s*([^\n]+)')
                  or get_line_value(lines, source, ['item', 'items'], r'Items?\s*[:\-]?\s*([^\n]+)')),
    }


def hash_password(password: str) -> str:
    salt = secrets.token_hex(16)
    derived = hashlib.pbkdf2_hmac('sha256', password.encode('utf-8'), salt.encode('utf-8'), 310000, dklen=32)
    return f"{salt}:{derived.hex()}"


def verify_password(password: str, stored_hash: str) -> bool:
    if not stored_hash or ':' not in stored_hash:
        return False
    salt, hash_value = stored_hash.split(':', 1)
    derived = hashlib.pbkdf2_hmac('sha256', password.encode('utf-8'), salt.encode('utf-8'), 310000, dklen=32)
    return secrets.compare_digest(hash_value, derived.hex())


def json_error(message: str, status: int = 400):
    return JsonResponse({'success': False, 'message': message}, status=status)


def get_pr_number_format():
    """The single admin-configurable PR numbering settings row.

    Normally seeded by migration 0026, but guard against environments where
    it is missing (same pattern as the PRNumberSequence lock row below) so
    numbering never 500s.
    """
    config, _ = PRNumberFormat.objects.get_or_create(key='global')
    return config


def _pr_number_structural_regex(config):
    """Build a regex that matches PR numbers in `config`'s current shape.

    Named groups ``year``/``month`` (only present when the format embeds
    them) and ``seq`` let callers recover the sequence number - and, where
    the date is embedded, which calendar period a given number belongs to -
    without depending on any one hardcoded format.
    """
    sep = re.escape(config.separator)
    parts = []
    if config.prefix:
        parts.append(re.escape(config.prefix))
    if config.date_granularity in (PRNumberFormat.DATE_GRANULARITY_YEAR, PRNumberFormat.DATE_GRANULARITY_YEAR_MONTH):
        parts.append(r'(?P<year>\d{4})')
    if config.date_granularity == PRNumberFormat.DATE_GRANULARITY_YEAR_MONTH:
        parts.append(r'(?P<month>\d{2})')
    parts.append(rf'(?P<seq>\d{{{config.sequence_digits}}})')
    return re.compile(rf'^{sep.join(parts)}$')


def _compose_pr_number(config, today, sequence):
    parts = []
    if config.prefix:
        parts.append(config.prefix)
    if config.date_granularity in (PRNumberFormat.DATE_GRANULARITY_YEAR, PRNumberFormat.DATE_GRANULARITY_YEAR_MONTH):
        parts.append(f'{today:%Y}')
    if config.date_granularity == PRNumberFormat.DATE_GRANULARITY_YEAR_MONTH:
        parts.append(f'{today:%m}')
    parts.append(f'{sequence:0{config.sequence_digits}d}')
    return config.separator.join(parts)


def _pr_number_pattern_description(config):
    """Human-readable shape of the current format, e.g. 'YYYY-MM-NNN'."""
    parts = []
    if config.prefix:
        parts.append(config.prefix)
    if config.date_granularity == PRNumberFormat.DATE_GRANULARITY_YEAR_MONTH:
        parts.extend(['YYYY', 'MM'])
    elif config.date_granularity == PRNumberFormat.DATE_GRANULARITY_YEAR:
        parts.append('YYYY')
    parts.append('N' * config.sequence_digits)
    return config.separator.join(parts)


def _row_matches_current_period(config, match, today, created_at):
    """Whether an existing PR number belongs to the period the sequence is
    currently counting for (per `config.reset_period`).

    Prefers the date embedded in the number itself (matching the pre-config
    behavior of scanning by the printed year/month), since that's what a
    human reading the number would expect "the current period" to mean. Only
    a format axis that isn't embedded in the number at all (e.g.
    date_granularity='none' with reset_period='yearly') falls back to the
    row's own timestamp - there is no other way to know which period such a
    number belongs to.
    """
    if config.reset_period == PRNumberFormat.RESET_NEVER:
        return True

    year_group = match.groupdict().get('year')
    if year_group is not None:
        if int(year_group) != today.year:
            return False
    elif created_at is None or created_at.year != today.year:
        return False

    if config.reset_period == PRNumberFormat.RESET_MONTHLY:
        month_group = match.groupdict().get('month')
        if month_group is not None:
            if int(month_group) != today.month:
                return False
        elif created_at is None or created_at.month != today.month:
            return False

    return True


def _highest_existing_sequence(config, today):
    regex = _pr_number_structural_regex(config)
    highest = 0
    # Deleted PRs included: their numbers stay taken.
    rows = PurchaseRequest.all_objects.exclude(pr_no__isnull=True).exclude(pr_no='').values_list('pr_no', 'created_at')
    for pr_no, created_at in rows:
        match = regex.fullmatch(pr_no or '')
        if not match:
            # Numbers generated under a since-changed format won't match the
            # current pattern - skip rather than crash, so a mid-year format
            # change never breaks generation for historical PRs.
            continue
        if not _row_matches_current_period(config, match, today, created_at):
            continue
        highest = max(highest, int(match.group('seq')))
    return highest


def next_pr_number(today=None, lock=False, config=None):
    today = today or timezone.localdate()
    config = config or get_pr_number_format()
    if lock:
        # The advisory-lock row is normally seeded by migration 0009, but guard
        # against environments where it is missing so numbering never 500s.
        PRNumberSequence.objects.get_or_create(key='global')
        PRNumberSequence.objects.select_for_update().filter(key='global').first()

    highest = _highest_existing_sequence(config, today)
    return _compose_pr_number(config, today, highest + 1)


def generate_pr_number():
    return next_pr_number(lock=True)


def validate_custom_pr_number(value, config=None):
    config = config or get_pr_number_format()
    number = str(value or '').strip()
    match = _pr_number_structural_regex(config).fullmatch(number)
    if not match:
        return None

    year = match.groupdict().get('year')
    month = match.groupdict().get('month')
    try:
        if month is not None:
            datetime.strptime(f'{year}-{month}', '%Y-%m')
        elif year is not None:
            datetime.strptime(year, '%Y')
    except ValueError:
        return None
    return number


@require_GET
@require_auth(role='buyer')
def next_pr_number_preview(request):
    return JsonResponse({'pr_no': next_pr_number()})


PR_NUMBER_SEQUENCE_DIGITS_MIN = 2
PR_NUMBER_SEQUENCE_DIGITS_MAX = 6
PR_NUMBER_MAX_PREFIX_LENGTH = 20
PR_NUMBER_MAX_SEPARATOR_LENGTH = 5


def _serialize_pr_number_format(config, today=None):
    today = today or timezone.localdate()
    next_sequence = _highest_existing_sequence(config, today) + 1
    return {
        'prefix': config.prefix,
        'date_granularity': config.date_granularity,
        'separator': config.separator,
        'sequence_digits': config.sequence_digits,
        'reset_period': config.reset_period,
        'pattern': _pr_number_pattern_description(config),
        'preview': _compose_pr_number(config, today, next_sequence),
        # Exposed so the admin settings panel can preview an unsaved edit's
        # effect on the *string shape* without re-deriving "what the next
        # sequence number is" client-side.
        'next_sequence': next_sequence,
    }


def _logs_export(label):
    """Record a successful export, with the filters it used, as "exported"."""
    def decorator(view_func):
        @wraps(view_func)
        def wrapped(request, *args, **kwargs):
            response = view_func(request, *args, **kwargs)
            if response.status_code == 200:
                audit.record(request, AuditLog.ACTION_EXPORTED, entity_type=audit.ENTITY_REPORT,
                             entity_label=label, changes={'filters': request.GET.dict()})
            return response
        return wrapped
    return decorator


def _audit_settings(request, label, before, after):
    """One audit entry for a settings save that changed something."""
    changes = audit.diff(before, after)
    if changes:
        audit.record(request, AuditLog.ACTION_UPDATED, entity_type=audit.ENTITY_SETTINGS,
                     entity_label=label, changes=changes)


@csrf_exempt
@require_http_methods(["GET", "PATCH"])
@require_auth(role='admin')
def admin_pr_number_format(request):
    """View/update the admin-configurable PR numbering settings (single row)."""
    config = get_pr_number_format()

    if request.method == 'GET':
        return JsonResponse(_serialize_pr_number_format(config))

    try:
        payload = json.loads(request.body.decode('utf-8'))
    except Exception:
        return json_error('Invalid JSON payload', 400)

    valid_granularities = {choice[0] for choice in PRNumberFormat.DATE_GRANULARITY_CHOICES}
    valid_resets = {choice[0] for choice in PRNumberFormat.RESET_PERIOD_CHOICES}

    date_granularity = payload.get('date_granularity', config.date_granularity)
    if date_granularity not in valid_granularities:
        return json_error(f"date_granularity must be one of {sorted(valid_granularities)}", 400)

    reset_period = payload.get('reset_period', config.reset_period)
    if reset_period not in valid_resets:
        return json_error(f"reset_period must be one of {sorted(valid_resets)}", 400)

    try:
        sequence_digits = int(payload.get('sequence_digits', config.sequence_digits))
    except (TypeError, ValueError):
        return json_error('sequence_digits must be an integer', 400)
    if not (PR_NUMBER_SEQUENCE_DIGITS_MIN <= sequence_digits <= PR_NUMBER_SEQUENCE_DIGITS_MAX):
        return json_error(
            f'sequence_digits must be between {PR_NUMBER_SEQUENCE_DIGITS_MIN} and {PR_NUMBER_SEQUENCE_DIGITS_MAX}',
            400,
        )

    prefix = str(payload.get('prefix', config.prefix) or '').strip()
    if len(prefix) > PR_NUMBER_MAX_PREFIX_LENGTH:
        return json_error(f'prefix must be at most {PR_NUMBER_MAX_PREFIX_LENGTH} characters', 400)

    separator = payload.get('separator', config.separator)
    separator = '' if separator is None else str(separator)
    if len(separator) > PR_NUMBER_MAX_SEPARATOR_LENGTH:
        return json_error(f'separator must be at most {PR_NUMBER_MAX_SEPARATOR_LENGTH} characters', 400)

    fields = ('prefix', 'date_granularity', 'separator', 'sequence_digits', 'reset_period')
    before = {field: getattr(config, field) for field in fields}
    config.prefix = prefix
    config.date_granularity = date_granularity
    config.separator = separator
    config.sequence_digits = sequence_digits
    config.reset_period = reset_period
    with transaction.atomic():
        config.save()
        _audit_settings(request, 'PR number format', before, {field: getattr(config, field) for field in fields})

    return JsonResponse(_serialize_pr_number_format(config))


@csrf_exempt
@require_POST
@require_auth(role='buyer')
def upload_file(request):
    file = request.FILES.get('file')
    if not file:
        return json_error('No file uploaded', 400)

    # Authoritative validation before any storage or OCR/Textract work.
    try:
        validate_upload(file, UploadKind.PR)
    except FileValidationError as exc:
        return json_error(exc.message, 400)

    filename = f"{int(time.time() * 1000)}_{file.name}"
    file_path = UPLOADS_DIR / filename
    with open(file_path, 'wb') as dest:
        for chunk in file.chunks():
            dest.write(chunk)
    file_store.push(file_path)

    # The saved file is deliberately kept on an OCR outage: the document is
    # fine, the service is not. Returning its filename/URL lets the Buyer fall
    # back to manual entry against the document they already uploaded.
    try:
        payload, source = extract_text_from_upload(file_path, file.name)
    except OCRUnavailableError as exc:
        logger.exception('Textract OCR unavailable while scanning upload %s', filename)
        return ocr_unavailable_response(
            exc,
            filename=filename,
            file_url=request.build_absolute_uri(f'/uploads/{filename}'),
        )

    write_debug_json('textract_response.json', payload.get('textract_response') or {})
    document = payload.get('document', {})
    layout = payload.get('layout', {})
    parsed = parse_purchase_request(document.get('raw_text', ''), layout, payload.get('textract_blocks') or [])
    # Date values in scanned table cells can be separated from the ``Date:``
    # label by OCR. Recover the visible date directly from the raw text.
    parsed_header = parsed.setdefault('header', {})
    if not parsed_header.get('date'):
        date_match = re.search(r'\b(\d{1,2})[\-/\.](\d{1,2})[\-/\.](\d{4})\b', document.get('raw_text', ''))
        if date_match:
            try:
                parsed_header['date'] = datetime.strptime(
                    f'{date_match.group(1)}/{date_match.group(2)}/{date_match.group(3)}', '%m/%d/%Y'
                ).date().isoformat()
            except ValueError:
                pass
    if not is_purchase_request_document(document, parsed):
        # The rejected file is kept: uploaded files are never erased.
        return json_error('This file does not appear to be a Purchase Request. Upload a PR document.', 422)

    auto_filled = auto_fill_service.populate(parsed)
    validation = validation_service.validate(parsed)
    signature_validation = run_signature_validation(
        filename, payload.get('textract_blocks') or [], _signatory_names({**auto_filled, **parsed})
    )
    response_payload = {
        'success': True,
        'fields': {**auto_filled, **parsed},
        'rawText': document.get('raw_text', ''),
        'source': source,
        'filename': filename,
        'fileUrl': request.build_absolute_uri(f'/uploads/{filename}'),
        'ocr': document,
        'validation': validation,
        'signature_validation': signature_validation,
    }
    write_debug_json('final_output.json', response_payload)
    _write_extract_sidecar(filename, response_payload['fields'])
    return JsonResponse(response_payload)


@csrf_exempt
@require_POST
@require_auth(role=('buyer', 'admin'))
def pr_recheck_signatures(request):
    """Re-run signature-presence validation for an already-uploaded PR document.

    Backs the "Recheck Signatures" action - no re-upload and no re-OCR (the
    signature regions derived at upload time are reused). Available to the
    submitting Buyer (pre-submission review) and to the BAC Secretariat
    (reviewing signature-presence results against the original document).
    """
    try:
        data = json.loads(request.body.decode('utf-8'))
    except (TypeError, json.JSONDecodeError):
        return json_error('Invalid JSON payload', 400)

    filename = str(data.get('filename') or data.get('sourceFilename') or '').strip()
    if not filename:
        return json_error('A source document filename is required.', 400)
    if not file_store.pull(UPLOADS_DIR / Path(filename).name):
        return json_error('The uploaded document could not be found. Please re-upload it.', 404)

    names = _signatory_names(data.get('fields') or data)
    result = recheck_signature_validation(filename, names)
    return JsonResponse({'success': True, 'signature_validation': result})


@csrf_exempt
@require_POST
@require_auth(role='buyer')
def pr_scan(request):
    """Accept a single PDF upload, run the extractor and return parsed JSON.

    Returns 422 when no table/items were detected so the frontend can fall back to manual entry.
    """
    f = request.FILES.get('file')
    if not f:
        return json_error('No file uploaded', 400)

    try:
        validate_upload(f, UploadKind.PR)
    except FileValidationError as exc:
        return json_error(exc.message, 400)

    filename = f"{int(time.time() * 1000)}_{f.name}"
    file_path = UPLOADS_DIR / filename
    with open(file_path, 'wb') as dest:
        for chunk in f.chunks():
            dest.write(chunk)
    file_store.push(file_path)

    try:
        payload, source = extract_text_from_upload(file_path, f.name)
        write_debug_json('textract_response.json', payload.get('textract_response') or {})
        document = payload.get('document', {})
        layout = payload.get('layout', {})

        parsed = parse_purchase_request(document.get('raw_text', ''), layout, payload.get('textract_blocks') or [])

        validation = parsed.get('validation', {})
    except OCRUnavailableError as exc:
        # Must precede the generic handler below, which would otherwise report
        # an infrastructure outage as an unparseable document (422).
        logger.exception('Textract OCR unavailable while scanning upload %s', filename)
        return ocr_unavailable_response(
            exc,
            filename=filename,
            file_url=request.build_absolute_uri(f'/uploads/{filename}'),
        )
    except ValueError as ve:
        return JsonResponse({'success': False, 'message': str(ve)}, status=422)
    except Exception as exc:
        return JsonResponse({'success': False, 'message': 'Failed to parse document'}, status=422)

    # If no items found, signal unparseable (likely scanned or table-missing)
    requested = parsed.get('requested_items') or parsed.get('items') or []
    if not requested:
        return JsonResponse({'success': False, 'message': 'No table detected or extraction produced no items'}, status=422)

    response_payload = {
        'success': True,
        'fields': parsed,
        'rawText': document.get('raw_text', ''),
        'source': source,
        'filename': filename,
        'fileUrl': request.build_absolute_uri(f'/uploads/{filename}'),
        'validation': validation,
    }
    write_debug_json('final_output.json', response_payload)
    return JsonResponse(response_payload)


@csrf_exempt
@require_POST
@require_auth(role='buyer')
def create_pr(request):
    """Create a PurchaseRequest and its line items from validated JSON (officer-confirmed).

    Expects JSON body with keys matching parser output, especially `entityName` and `requested_items`.
    """
    try:
        data = json.loads(request.body.decode('utf-8'))
    except Exception:
        return json_error('Invalid JSON payload', 400)

    fields = data.get('fields') or data or {}
    entity = normalize_text(fields.get('entityName') or fields.get('entity_name') or '')
    if not entity:
        return json_error('entityName is required', 400)

    items = fields.get('requested_items') or fields.get('line_items') or fields.get('items') or []
    numbering_mode = str(fields.get('prNumberMode') or fields.get('pr_number_mode') or 'automatic').lower()
    review_only = bool(fields.get('reviewOnly') or fields.get('review_only'))
    pr_number_config = get_pr_number_format()
    custom_pr_number = validate_custom_pr_number(fields.get('prNumber') or fields.get('pr_no'), config=pr_number_config)

    declaration_ack = _declaration_acknowledged(fields)

    # The Buyer submission path (review_only) has two independent gates, both
    # enforced here and never trusted from the browser: the required signatures
    # must be detected on the document, AND the submitter must have acknowledged
    # the Purchase Request Submission Declaration. The Admin review/edit path
    # (pr_update) is unaffected.
    if review_only:
        source_filename = str(fields.get('sourceFilename') or fields.get('source_filename') or '').strip()

        if not declaration_ack:
            return JsonResponse({
                'success': False,
                'error': 'Please acknowledge the Purchase Request Submission Declaration before submitting.',
                'declaration_required': True,
            }, status=422)

        # Guard against an accidental double-submission (double click, retry):
        # the same document just submitted by the same user is returned, not
        # duplicated.
        if source_filename:
            recent = PurchaseRequest.objects.filter(
                source_filename=source_filename,
                submitted_by=normalize_text(fields.get('submittedBy') or fields.get('submitted_by') or ''),
                created_at__gte=timezone.now() - timedelta(minutes=2),
            ).order_by('-created_at').first()
            if recent is not None:
                return JsonResponse({
                    'success': True, 'id': recent.id, 'pr_no': recent.pr_no,
                    'status': recent.status, 'duplicate': True,
                    'created_at': recent.created_at.isoformat(),
                }, status=200)

        blocked, confirmed_keys, signature_result = _signature_guard(
            source_filename, _signatory_names(fields), _signature_confirmations(fields),
        )
        if blocked is not None:
            return JsonResponse(blocked, status=422)
        checked_at = timezone.now()
        signature_confirmations = [
            signature_review.record(
                signature_result, key, request.auth_user, signature_review.ROLE_SUBMITTER, at=checked_at,
            )
            for key in confirmed_keys
        ]
        signature_check = signature_review.submission_snapshot(signature_result, at=checked_at)
    else:
        signature_confirmations = []
        signature_check = None

    if review_only:
        assigned_pr_number = None
    elif numbering_mode == 'custom':
        if not custom_pr_number:
            return json_error(f'Custom PR number must use {_pr_number_pattern_description(pr_number_config)} format', 400)
        # Deleted PRs keep their number, so it is never reused.
        if PurchaseRequest.all_objects.filter(pr_no=custom_pr_number).exists():
            return json_error('PR number is already assigned', 409)
    elif numbering_mode != 'automatic':
        return json_error('Invalid PR numbering mode', 400)

    try:
        with transaction.atomic():
            if not review_only:
                assigned_pr_number = custom_pr_number if numbering_mode == 'custom' else generate_pr_number()
            pr = PurchaseRequest.objects.create(
                entity_name=entity,
                category=normalize_text(fields.get('category') or fields.get('pr_category') or '') or None,
                fund_cluster=normalize_text(fields.get('fundCluster') or fields.get('fund_cluster') or ''),
                office_section=normalize_text(fields.get('officeSection') or fields.get('office_section') or ''),
                pr_no=assigned_pr_number,
                source_filename=normalize_text(fields.get('sourceFilename') or fields.get('source_filename') or ''),
                submitted_by=normalize_text(fields.get('submittedBy') or fields.get('submitted_by') or ''),
                responsibility_center_code=normalize_text(fields.get('responsibilityCenterCode') or fields.get('responsibility_center_code') or ''),
                date=fields.get('date') or None,
                purpose=fields.get('purpose') or '',
                requested_by=fields.get('requested_by_name') or fields.get('requestedBy') or '',
                funds_available_by=fields.get('funds_available_name') or '',
                approved_by=fields.get('approved_by_name') or '',
                twg_verified_by=fields.get('twg_name') or '',
                status=PurchaseRequest.STATUS_UPLOADED,
                grand_total=fields.get('grand_total') or 0,
                declaration_acknowledged=bool(declaration_ack),
                declaration_acknowledged_at=timezone.now() if declaration_ack else None,
                signature_confirmations=signature_confirmations,
                signature_check=signature_check,
            )

            for item in items:
                qty = item.get('quantity') or item.get('qty') or '0'
                unit_cost = item.get('unit_cost') or item.get('unitCost') or '0'
                total_cost = item.get('total_cost') or item.get('totalCost') or ''
                try:
                    from decimal import Decimal

                    qty_d = Decimal(str(qty).replace(',', '') or '0')
                    unit_cost_d = Decimal(str(unit_cost).replace(',', '') or '0')
                    total_cost_d = Decimal(str(total_cost).replace(',', '') or (qty_d * unit_cost_d))
                except Exception:
                    qty_d = 0
                    unit_cost_d = 0
                    total_cost_d = 0

                PurchaseRequestItem.objects.create(
                    purchase_request=pr,
                    stock_property_no=item.get('stock_no') or item.get('stockPropertyNumber') or '',
                    unit=item.get('unit') or '',
                    item_description=item.get('description') or item.get('item_description') or '',
                    quantity=qty_d,
                    unit_cost=unit_cost_d,
                    total_cost=total_cost_d,
                )

            # Change-history baseline, written once here and never again.
            pr.refresh_from_db()
            sidecar = _read_extract_sidecar(pr.source_filename)
            pr.original_extract_json = pr_changes.build_original_snapshot(
                pr, extraction=(sidecar or {}).get('fields'),
            )
            if pr.source_filename:
                source_path = UPLOADS_DIR / Path(pr.source_filename).name
                file_store.pull(source_path)
                pr.original_file_hash = pr_changes.file_sha256(source_path)
            pr.save(update_fields=['original_extract_json', 'original_file_hash'])
            audit.record(request, AuditLog.ACTION_CREATED, pr, changes={
                'source_file': pr.source_filename,
                'entity_name': pr.entity_name,
                'office_section': pr.office_section,
                'pr_no': pr.pr_no,
                'items': len(items),
                'grand_total': pr.grand_total,
                'declaration_acknowledged': pr.declaration_acknowledged,
            })
    except IntegrityError:
        return json_error('PR number is already assigned', 409)
    except Exception as exc:
        return json_error('Failed to save Purchase Request', 500)

    # Sent to the signed-in submitter, not whoever the payload names.
    _notify_pr_received(pr, request.auth_user)
    bac_emails.new_purchase_request(pr, request.auth_user, signatures_to_verify=[
        signature_detection.DISPLAY_NAMES.get(key, key)
        for key in (pr.signature_check or {}).get('bac_verification_keys') or []
    ])

    return JsonResponse({
        'success': True, 'id': pr.id, 'pr_no': pr.pr_no, 'status': pr.status,
        'created_at': pr.created_at.isoformat(),
        'declaration_acknowledged': pr.declaration_acknowledged,
        'signature_confirmations': pr.signature_confirmations,
    }, status=201)


@require_GET
def health(request):
    return JsonResponse({'status': 'ok', 'message': 'Backend is running'})


OPPORTUNITY_CATEGORIES = [
    'Advertising Agency Services', 'Agricultural Chemicals',
    'Agricultural Machinery and Equipment',
    'Agricultural Products (Seeds, Seedlings, Plants..)',
    'Airconditioning and Airconditioning Systems',
    'Airconditioning Maintenance Services', 'Aircraft Spare Parts',
    'Ammunitions and Explosives', 'Animal Feeds', 'Appliances',
    'Architectural Design', 'Arts and Crafts Accessories and Supplies',
    'Audio and Visual Equipment', 'Automation Equipment', 'Aviation Products',
    'Aviation Services', 'Bedclothes, Linens and Towels', 'Beverages',
    'Books, Maps and Other Publications', 'Cargo Forwarding and Hauling Services',
    'Catering Services', 'Chemical Detergents', 'Chemicals and Chemical Products',
    'Communication Equipment',
    'Communication Equipment & Parts and Accessories', 'Computer Furniture',
    'Construction Equipment', 'Construction Management Services',
    'Construction Materials and Supplies', 'Construction Projects',
    'Consulting Services', 'Corporate Giveaways', 'Dairy Products',
    'Diagnostic and Laboratory Services', 'Drugs and Medicines',
    'Editorial, Design, Graphic and Fine Art Services',
    'Educational Materials and Supplies', 'Electrical Supplies',
    'Electrical Systems and Lighting Components',
    'Electronic Parts and Components',
    'Engineering and Laboratory Testing Equipment',
    'Environmental Health/Safety Equipment', 'Events Management', 'Fertilizers',
    'Fire Fighting & Rescue and Safety Equipment', 'Fixtures', 'Flags',
    'Food Processing Equipment', 'Food Stuff', 'Freight Forwarder Services',
    'Fuels/Fuel Additives & Lubricants & Anti Corrosive', 'Furniture',
    'Furniture Parts and Accessories', 'Games and Toys',
    'Gaming Equipment and Paraphernalia', 'Garments', 'General Contractor',
    'General Engineering Services', 'General Merchandise',
    'General Repair and Maintenance Services', 'Geotechnical Instrumentation',
    'Grocery Items', 'Guns and Weapons', 'Hardware and Construction Supplies',
    'Helicopters - Parts', 'Horizontal Directional Drilling',
    'Hospital / Medical Equipment', 'Hospital / Medical Equipment Services',
    'Hotel and Lodging and Meeting Facilities', 'Hydrological Instruments',
    'Industrial Machinery and Equipment', 'Industrial pumps and compressors',
    'Industrial Safety Equipment', 'Information Technology',
    'Information Technology Parts & Peripheral',
    'Institutional food services equipment', 'Internet Services',
    'Investigative Equipment', 'IT Broadcasting and Telecommunications',
    'Janitorial Equipment', 'Janitorial Services', 'Janitorial Supplies',
    'Kitchenware', 'Laboratory Supplies and Equipment', 'Laundry Services',
    'Lease and Rental of Property or Building',
    'Lifting equipment and accessories',
    'Live Animals (Livestock, Birds, Live fish & etc..)', 'Machine Tools',
    'Mail and Cargo Transport Services', 'Mailing Supplies', 'Marine Transport',
    'Maritime Spare Parts', 'Market Research Services',
    'Medical and Dental Equipment', 'Medical Supplies and Laboratory Instrument',
    'Metal Fabrication', 'Meteorological Equipments and Instruments',
    'Microfilm Equipment', 'Microfilm Equipment - Supplies and Accesories',
    'Mining Equipment and Supplies', 'Musical Instrument Parts and Accesories',
    'Musical Instruments', 'Navigation Equipment', 'Newspapers',
    'Office Equipment', 'Office Equipment Parts and Accessories',
    'Office Equipment Supplies and Consumables', 'Office Supplies and Devices',
    'Oil/Heat Chemical Resistant Rubber', 'Ordnance Products',
    'Packaging Supplies and Materials', 'Personal Care Products',
    'Pest Control Products', 'Pest Control Services', 'Photographic Equipment',
    'Photographic Parts, Supplies and Accessories', 'Photography Services',
    'Plastic Products', 'Power Generation and Distribution Machinery',
    'Preserved or Processed Foods', 'Print and Broadcast and Aerial Advertising',
    'Printing Services', 'Printing Supplies',
    'Public Relations Programs or Services', 'Purses, handbags and bags',
    'Pyrotechnics and Fireworks', 'Quartermaster Items',
    'Radiological/Diagnostic Equipment',
    'Real Estate Developement and Maintenance', 'Reproduction Services',
    'Rice Milling Services', 'Safety and Occupational Products',
    'Sale of Property or Building', 'Security Services',
    'Security Surveillance and Detection Equipment', 'Services',
    'Signage and Accessories', 'Sporting Goods', 'Structured Cabling',
    'Sub-station Contractors', 'Surveying Instruments', 'Surveying Services',
    'Systems Integration', 'Telecommunications Engineering',
    'Telecommunications Provider', 'Textiles',
    'Timepieces and Jewelry and Gemstone Products', 'Tokens and Awards',
    'Traffic Control Systems', 'Transmission and Distribution Lines',
    'Transportation and Communications Services',
    'Travel, Food, Lodging and Entertainment Services',
    'Vehicle Parts and Accessories', 'Vehicle Repair and Maintenance',
    'Vehicles', 'Veterinary Products and Supplies', 'Video Production Services',
    'Waste Management and Recycling',
    'Water and Waste Water Treatment Supply & Disposal',
    'Water Service Connection Materials/Fittings',
    'Well Drilling and Construction Services',
]


def _posted_category_counts():
    """{category name (lowercase): number of posted PRs with an item in it}."""
    counts = {}
    rows = (
        PurchaseRequestItem.objects
        .filter(purchase_request__in=posted_prs())
        .exclude(category__isnull=True).exclude(category='')
        .values_list('category', 'purchase_request_id')
        .distinct()
    )
    for category, _ in rows:
        key = category.strip().lower()
        counts[key] = counts.get(key, 0) + 1
    return counts


@require_GET
def categories_view(request):
    categories = list(
        Category.objects.filter(is_active=True).order_by('name')
    )
    # ``count``: posted opportunities with at least one item in the category
    # (what the public Opportunities page shows for it).
    counts = _posted_category_counts()
    result = []
    for category in categories:
        result.append({'id': category.id, 'name': category.name, 'count': counts.get(category.name.strip().lower(), 0)})
    return JsonResponse(result, safe=False)


@require_GET
def public_opportunities(request):
    """Posted procurement opportunities, for the public Opportunities page.

    No sign-in. Only PRs the BAC has posted, and only what a public posting
    shows: no requester/approver names, no source document, no per-item
    estimated costs. ``?category=`` keeps PRs with an item in that category.
    """
    category = ' '.join(request.GET.get('category', '').split()).lower()
    prs = posted_prs().order_by(F('posted_at').desc(nulls_last=True), '-id').prefetch_related('line_items')
    results = []
    for pr in prs:
        items = list(pr.line_items.all())
        categories = sorted({(item.category or '').strip() for item in items if (item.category or '').strip()})
        if category and category not in {name.lower() for name in categories}:
            continue
        results.append({
            'id': pr.id,
            'pr_no': pr.pr_no or f'PR-{pr.id}',
            'entity_name': pr.entity_name,
            'office_section': pr.office_section or '',
            'purpose': pr.purpose or '',
            'categories': categories,
            'abc': float(pr.grand_total or 0),
            'posted_at': pr.posted_at.isoformat() if pr.posted_at else None,
            'items': [
                {'description': item.item_description or '', 'quantity': float(item.quantity or 0), 'unit': item.unit or ''}
                for item in items
            ],
        })
    return JsonResponse({'opportunities': results})


@csrf_exempt
@require_http_methods(['GET', 'POST'])
@require_auth(role='admin')
def pr_posting_view(request, pr_id):
    """The BAC's explicit post / unpost of a PR as a procurement opportunity.

    GET  -> posting state and history.
    POST {"action": "post"} or {"action": "unpost", "reason": "..."}.
    """
    try:
        pr = PurchaseRequest.objects.get(id=pr_id)
    except PurchaseRequest.DoesNotExist:
        return json_error('Purchase Request not found', 404)

    if request.method == 'POST':
        try:
            payload = json.loads(request.body.decode('utf-8') or '{}')
        except (TypeError, json.JSONDecodeError):
            return json_error('Invalid JSON payload', 400)
        action = str(payload.get('action') or '').strip()
        try:
            if action == 'post':
                pr_posting.post(pr, request)
            elif action == 'unpost':
                pr_posting.unpost(pr, request, payload.get('reason'))
            else:
                return json_error('action must be "post" or "unpost"', 400)
        except pr_posting.PostingError as exc:
            return json_error(str(exc), 400)
        pr.refresh_from_db()

    return JsonResponse({'success': True, **pr_posting.serialize(pr)})


@require_GET
def get_roles(request):
    roles = list(Role.objects.order_by('id').values('id', 'name', 'description'))
    return JsonResponse(roles, safe=False)


# ── End-user (buyer) facing PR progress ─────────────────────────────────────
# The buyer sees a high-level procurement status derived from the PR status and
# the RFQ lifecycle only - never supplier identities, matching scores, or
# quotations. api/pr_progress.py computes the stage, per category group too.

BUYER_PR_STAGE_DESCRIPTIONS = {
    'submitted': 'Your Purchase Request has been submitted and is queued for BAC review.',
    'under_review': 'Your Purchase Request is currently being reviewed by the BAC Secretariat.',
    'supplier_matching': 'Your Purchase Request is being matched with eligible vendors.',
    'rfq_sent': 'A Request for Quotation has been issued to qualified vendors.',
    'supplier_response': 'A vendor response to the Request for Quotation has been received.',
    'completed': 'Your Purchase Request has completed the current procurement workflow.',
    'rejected': 'Your Purchase Request was not approved by the BAC Secretariat.',
}


@require_GET
@require_auth(role=('admin', 'buyer'))
def pr_list(request):
    """Purchase Requests for the BAC (all) or an End User (only their own).

    Signed in only: these records carry requester/approver names, the source
    document link and the ABC. The public sees posted opportunities through
    ``public_opportunities`` instead.
    """
    category = request.GET.get('category', '').strip()
    submitted_by = request.GET.get('submitted_by', '').strip()
    if request.auth_role == 'buyer':
        # An End User only ever sees their own PRs, whatever they ask for.
        submitted_by = getattr(request.auth_user, 'username', '') or ''
    # "Show deleted" (BAC only) adds soft-deleted PRs, marked as such.
    show_deleted = request.auth_role == 'admin' and request.GET.get('show_deleted') in ('1', 'true')
    manager = PurchaseRequest.all_objects if show_deleted else PurchaseRequest.objects
    qs = (
        manager.order_by('-created_at')
        .annotate(items_count=Count('line_items', filter=Q(line_items__is_deleted=False)))
        .annotate(has_quotation=Exists(Quotation.objects.filter(purchase_request_id=OuterRef('pk'))))
        .annotate(assigned_category_exists=Exists(
            PurchaseRequestItem.objects
            .filter(purchase_request_id=OuterRef('pk'))
            .exclude(category__isnull=True)
            .exclude(category='')
        ))
    )
    if category:
        qs = qs.filter(category=category)
    if submitted_by:
        qs = qs.filter(submitted_by=submitted_by)
    prs = qs.values(
            'id',
            'entity_name',
            'pr_no',
            'office_section',
            'category',
            'status',
            'purpose',
            'date',
            'requested_by',
            'approved_by',
            'grand_total',
            'created_at',
            'is_posted',
            'posted_at',
            'posted_by',
            'items_count',
            'has_quotation',
            'assigned_category_exists',
            'source_filename',
            'signature_check',
            'is_deleted',
            'deleted_at',
            'deleted_by__username',
            'delete_reason',
        )
    records = list(prs)
    for record in records:
        record['deleted_by'] = record.pop('deleted_by__username') or ''

    # Progress per category group for every PR, in a fixed number of queries.
    progress_by_pr = pr_progress.compute_many(
        SimpleNamespace(id=r['id'], pr_no=r['pr_no'], status=r['status'], created_at=r['created_at'])
        for r in records
    )

    for record in records:
        if record.pop('assigned_category_exists') is False and record['status'] == PurchaseRequest.STATUS_MATCHED:
            record['status'] = PurchaseRequest.STATUS_IN_REVIEW

        # Boxes the detector could not read at submission, which the BAC has
        # to verify by hand before numbering (BAC only; gone once numbered).
        signature_check = record.pop('signature_check', None) or {}
        record['signatures_to_verify'] = [
            signature_detection.DISPLAY_NAMES.get(key, key)
            for key in signature_check.get('bac_verification_keys') or []
        ] if request.auth_role == 'admin' and not (record['pr_no'] or '').strip() else []

        source_filename = record.pop('source_filename', '') or ''
        record['source_file_url'] = (
            request.build_absolute_uri(f'/uploads/{source_filename}') if source_filename else ''
        )

        progress = progress_by_pr[record['id']]
        stage = progress['overall_status']
        record['progress'] = progress
        # Non-draft RFQs; a response is an uploaded completed RFQ or a portal quotation.
        record['rfq_sent_count'] = sum(group['rfqs_sent'] for group in progress['groups'])
        record['rfq_response_count'] = sum(group['responses_received'] for group in progress['groups'])
        record['display_stage'] = stage
        record['display_status'] = pr_progress.LABELS[stage]
        record['status_description'] = BUYER_PR_STAGE_DESCRIPTIONS[stage]
        # Recorded dates only (PR, audit trail, RFQs); None where none was recorded.
        record['stage_timestamps'] = progress['step_dates']

    return JsonResponse(records, safe=False)


PR_STATUS_LABELS = dict(PurchaseRequest.STATUS_CHOICES)

# A PR is an opportunity only when the BAC has posted it (api/pr_posting.py):
# posted, and still at a postable status.
def posted_prs():
    return PurchaseRequest.objects.filter(is_posted=True, status__in=pr_posting.POSTABLE_STATUSES)

# 'uploaded' has no toggle - it's the PR's initial state, never something a
# status change *reaches* as a transition worth muting.
_PR_STATUS_NOTIFY_FIELDS = {
    PurchaseRequest.STATUS_IN_REVIEW: 'notify_in_review',
    PurchaseRequest.STATUS_MATCHED: 'notify_matched',
    PurchaseRequest.STATUS_APPROVED: 'notify_approved',
    PurchaseRequest.STATUS_REJECTED: 'notify_rejected',
}


def get_pr_notification_settings():
    """The single admin-configurable PR notification settings row.

    Normally seeded by migration 0027, but guard against environments where
    it is missing (same pattern as get_pr_number_format) so a status update
    never 500s.
    """
    settings_row, _ = PRNotificationSettings.objects.get_or_create(key='global')
    return settings_row


def _is_status_notification_enabled(settings_row, status):
    field_name = _PR_STATUS_NOTIFY_FIELDS.get(status)
    if field_name is None:
        return True
    return getattr(settings_row, field_name)


def _notify_pr_status_change(pr, old_status, new_status, *, is_automatic=False):
    """Email the submitting End User when their PR's status changes.

    ``is_automatic`` marks calls coming from pr_items_assign_categories's
    automatic matched/in_review flip (as opposed to an explicit admin
    decision via pr_update_status) - only that path is affected by the
    ``mute_automatic_transitions`` setting.

    Best-effort only - the status update is the primary action and must
    succeed regardless of whether this notification can be sent, so every
    failure mode here (no matching user, no email on file, SMTP error) is
    logged and swallowed rather than raised.
    """
    if old_status == new_status:
        return

    notification_settings = get_pr_notification_settings()
    if not notification_settings.enabled:
        return
    if is_automatic and notification_settings.mute_automatic_transitions:
        return
    if not _is_status_notification_enabled(notification_settings, new_status):
        return

    user = _pr_submitter(pr)
    if user is None:
        return

    old_label = PR_STATUS_LABELS.get(old_status, old_status)
    new_label = PR_STATUS_LABELS.get(new_status, new_status)
    pr_label = pr.pr_no or f'#{pr.id}'
    stage = _PR_STATUS_EMAIL_STAGE.get(new_status, 'under_review')

    if new_status == PurchaseRequest.STATUS_IN_REVIEW and pr.pr_no:
        # The BAC finalizing its review is when the official number is
        # assigned - the End User needs it to follow up with the BAC.
        subject = f'PR No. {pr.pr_no} assigned: your Purchase Request is under BAC review'
        intro = [
            f'The BAC Secretariat has reviewed your Purchase Request and assigned it PR No. {pr.pr_no}.',
            'Please use this PR number whenever you follow up with the BAC.',
        ]
    else:
        subject = f'Purchase Request {pr_label} status update: {new_label}'
        intro = [f'The status of your Purchase Request {pr_label} has changed.']

    body_lines = intro + [
        '',
        f'Previous status: {old_label}',
        f'New status: {new_label}',
        BUYER_PR_STAGE_DESCRIPTIONS[stage],
    ]
    if new_status == PurchaseRequest.STATUS_REJECTED:
        body_lines.append('')
        body_lines.append(
            'This Purchase Request was rejected. Please contact the BAC Secretariat for the '
            'reason and next steps before resubmitting.'
        )
    next_step = _PR_STATUS_NEXT_STEP.get(new_status)
    if next_step:
        body_lines += ['', f'What happens next: {next_step}']

    _send_pr_email(pr, user, subject, body_lines)


# Status -> Live Status stage, for reusing that page's wording in emails.
_PR_STATUS_EMAIL_STAGE = {
    PurchaseRequest.STATUS_UPLOADED: 'submitted',
    PurchaseRequest.STATUS_IN_REVIEW: 'under_review',
    PurchaseRequest.STATUS_MATCHED: 'supplier_matching',
    PurchaseRequest.STATUS_APPROVED: 'completed',
    PurchaseRequest.STATUS_REJECTED: 'rejected',
}

_PR_STATUS_NEXT_STEP = {
    PurchaseRequest.STATUS_IN_REVIEW: 'the BAC will group the line items by category and match them with eligible vendors.',
    PurchaseRequest.STATUS_MATCHED: 'the BAC will send Requests for Quotation (RFQs) to the matched vendors.',
}


def _pr_submitter(pr):
    """The active End User account that submitted ``pr`` and has an email on
    file, or None (logged) - there is no FK, only the ``submitted_by`` username."""
    submitted_by = (pr.submitted_by or '').strip()
    if not submitted_by:
        return None
    user = User.objects.filter(username=submitted_by, is_active=True).first()
    if user is None or not user.email:
        logger.info(
            "Skipping PR email for PR %s: no active user with an email on file for submitted_by=%r",
            pr.pr_no or pr.id, submitted_by,
        )
        return None
    return user


def _send_pr_email(pr, user, subject, body_lines) -> bool:
    """Send one PR email to ``user`` in the shared layout: greeting, the
    caller's lines, the PR's details, and where to track it. Best-effort:
    failures are logged and reported as False, never raised."""
    from decimal import Decimal

    pr_label = pr.pr_no or f'#{pr.id}'
    purpose = (pr.purpose or '').strip()
    if len(purpose) > 160:
        purpose = purpose[:157].rstrip() + '...'
    details = [
        f'PR No.: {pr.pr_no or "To be assigned by the BAC"}',
        f'Reference: #{pr.id}',
        f'Entity: {pr.entity_name or "-"}',
    ]
    if pr.office_section:
        details.append(f'Office/Section: {pr.office_section}')
    if purpose:
        details.append(f'Purpose: {purpose}')
    try:
        details.append(f'Total: PHP {Decimal(str(pr.grand_total or 0)):,.2f}')
    except (ArithmeticError, ValueError):
        pass

    body = [f'Good day, {user.full_name or user.username}.', ''] + list(body_lines) + [
        '',
        'Purchase Request details',
        *[f'  {line}' for line in details],
        '',
        f'Track it any time: sign in at {settings.FRONTEND_ORIGIN}/login and open Live Status.',
        '',
        'This is an automated notification from eProcure. Please do not reply to this email.',
    ]
    email = EmailMessage(
        subject=subject,
        body='\n'.join(body),
        from_email=settings.DEFAULT_FROM_EMAIL,
        to=[user.email],
    )
    try:
        return send_with_retry(email)
    except Exception:
        logger.exception("Failed to send PR email for PR %s", pr_label)
        return False


def _notify_pr_received(pr, user):
    """Confirm to the End User who just submitted ``pr`` that the BAC has
    received it. ``user`` is the signed-in submitter. Best-effort, like the
    status emails, and gated by the same settings (enabled + notify_submitted)."""
    notification_settings = get_pr_notification_settings()
    if not (notification_settings.enabled and notification_settings.notify_submitted):
        return False
    if user is None or not user.is_active or not user.email:
        return False
    return _send_pr_email(pr, user, f'Purchase Request received by the BAC (Reference #{pr.id})', [
        'The BAC Secretariat has received your Purchase Request. It is now queued for BAC review.',
        '',
        'What happens next: the BAC will check the document and its signatures, then assign the '
        'official PR number. You will get another email when that is done.',
    ])


def _serialize_pr_notification_settings(settings_row):
    return {
        'enabled': settings_row.enabled,
        'notify_submitted': settings_row.notify_submitted,
        'notify_in_review': settings_row.notify_in_review,
        'notify_matched': settings_row.notify_matched,
        'notify_approved': settings_row.notify_approved,
        'notify_rejected': settings_row.notify_rejected,
        'mute_automatic_transitions': settings_row.mute_automatic_transitions,
    }


_PR_NOTIFICATION_BOOLEAN_FIELDS = [
    'enabled', 'notify_submitted', 'notify_in_review', 'notify_matched', 'notify_approved', 'notify_rejected',
    'mute_automatic_transitions',
]


@csrf_exempt
@require_http_methods(["GET", "PATCH"])
@require_auth(role='admin')
def admin_pr_notification_settings(request):
    """View/update the admin-configurable PR status email settings (single row)."""
    settings_row = get_pr_notification_settings()

    if request.method == 'GET':
        return JsonResponse(_serialize_pr_notification_settings(settings_row))

    try:
        payload = json.loads(request.body.decode('utf-8'))
    except Exception:
        return json_error('Invalid JSON payload', 400)

    updates = {}
    for field in _PR_NOTIFICATION_BOOLEAN_FIELDS:
        if field not in payload:
            continue
        value = payload[field]
        if not isinstance(value, bool):
            return json_error(f'{field} must be a boolean', 400)
        updates[field] = value

    before = {field: getattr(settings_row, field) for field in updates}
    for field, value in updates.items():
        setattr(settings_row, field, value)
    with transaction.atomic():
        settings_row.save()
        _audit_settings(request, 'End User email notifications', before, updates)

    return JsonResponse(_serialize_pr_notification_settings(settings_row))


_BAC_NOTIFICATION_BOOLEAN_FIELDS = [
    'enabled', 'notify_new_pr', 'notify_new_supplier', 'notify_supplier_changes',
    'notify_quotation_submitted', 'notify_completed_rfq',
]


def _serialize_bac_notification_settings(settings_row):
    data = {field: getattr(settings_row, field) for field in _BAC_NOTIFICATION_BOOLEAN_FIELDS}
    # So the settings page can warn when no BAC account would receive anything.
    data['recipient_count'] = len(supplier_emails.bac_recipients())
    return data


@csrf_exempt
@require_http_methods(["GET", "PATCH"])
@require_auth(role='admin')
def admin_bac_notification_settings(request):
    """View/update which activities email the BAC Secretariat (single row)."""
    settings_row = bac_emails.get_settings()

    if request.method == 'GET':
        return JsonResponse(_serialize_bac_notification_settings(settings_row))

    try:
        payload = json.loads(request.body.decode('utf-8'))
    except Exception:
        return json_error('Invalid JSON payload', 400)
    if not isinstance(payload, dict):
        return json_error('Invalid JSON payload', 400)

    updates = {}
    for field in _BAC_NOTIFICATION_BOOLEAN_FIELDS:
        if field not in payload:
            continue
        value = payload[field]
        if not isinstance(value, bool):
            return json_error(f'{field} must be a boolean', 400)
        updates[field] = value

    before = {field: getattr(settings_row, field) for field in updates}
    for field, value in updates.items():
        setattr(settings_row, field, value)
    with transaction.atomic():
        settings_row.save()
        _audit_settings(request, 'BAC email notifications', before, updates)

    return JsonResponse(_serialize_bac_notification_settings(settings_row))


@csrf_exempt
@require_http_methods(["PATCH"])
@require_auth(role='admin')
def pr_update_status(request, pr_id: int):
    try:
        payload = json.loads(request.body.decode('utf-8'))
    except Exception:
        return json_error('Invalid JSON payload', 400)

    status = str(payload.get('status') or '').strip()
    allowed = {choice[0] for choice in PurchaseRequest.STATUS_CHOICES}
    if status not in allowed:
        return json_error('Invalid PR status', 400)

    try:
        pr = PurchaseRequest.objects.get(id=pr_id)
    except PurchaseRequest.DoesNotExist:
        return json_error('Purchase Request not found', 404)

    old_status = pr.status
    pr.status = status
    with transaction.atomic():
        pr.save(update_fields=['status', *pr_posting.unpost_if_ineligible(pr, request)])
        if old_status != status:
            action = {
                PurchaseRequest.STATUS_APPROVED: AuditLog.ACTION_APPROVED,
                PurchaseRequest.STATUS_REJECTED: AuditLog.ACTION_REJECTED,
            }.get(status, AuditLog.ACTION_STATUS_CHANGED)
            audit.record(request, action, pr, changes={'status': {'before': old_status, 'after': status}},
                         reason=str(payload.get('reason') or '').strip())
    _notify_pr_status_change(pr, old_status, status)

    return JsonResponse({
        'success': True, 'id': pr_id, 'status': status,
        'posted_at': pr.posted_at, 'posted_by': pr.posted_by,
    })


def _pr_locked_response(pr):
    return JsonResponse({
        'success': False,
        'locked': True,
        'message': (
            f'Purchase Request {pr.pr_no} is locked: its PR number has been assigned, so its '
            'details can no longer be edited. Its change history remains viewable.'
        ),
    }, status=409)


class _PrUpdateAbort(Exception):
    """Carries an error response out of pr_update's transaction (rolling it back)."""

    def __init__(self, response):
        super().__init__()
        self.response = response


@csrf_exempt
@require_http_methods(["PATCH"])
@require_auth(role='admin')
def pr_update(request, pr_id: int):
    """BAC review/edit of an unnumbered PR, optionally assigning its number.

    Locked once ``pr_no`` is assigned (409). Every tracked field that actually
    changes gets one ``PRAuditLog`` row, and line items added or removed get
    ``item_added`` / ``item_removed`` rows - all in the same transaction as the
    save. A non-empty ``reason`` is required whenever the save changes any
    tracked data. Line items are matched to existing rows by ``id`` and updated
    in place, so their ids (and any history keyed on them) stay stable.
    """
    try:
        payload = json.loads(request.body.decode('utf-8'))
    except Exception:
        return json_error('Invalid JSON payload', 400)

    try:
        pr = PurchaseRequest.objects.get(id=pr_id)
    except PurchaseRequest.DoesNotExist:
        return json_error('Purchase Request not found', 404)

    if pr.is_locked:
        return _pr_locked_response(pr)

    entity_name = str(payload.get('entity_name') or '').strip()
    if not entity_name:
        return json_error('Entity name is required', 400)

    items = payload.get('items', [])
    if not isinstance(items, list):
        return json_error('Items must be a list', 400)

    reason = str(payload.get('reason') or '').strip()
    old_status = pr.status

    # Numbering gate (api/signature_review.py): the document is checked again,
    # and every required signature the detector did not find must be verified
    # here by the BAC - a blank box only with a note. Run before the locked
    # transaction because rendering the document is slow.
    admin_released_keys = []
    signature_result = None
    if payload.get('finalize_review'):
        signature_result = recheck_signature_validation(
            str(payload.get('source_filename') or pr.source_filename or '').strip(),
            _signatory_names({
                'requested_by_name': payload.get('requested_by'),
                'funds_available_name': payload.get('funds_available_by'),
                'approved_by_name': payload.get('approved_by'),
                'twg_name': payload.get('twg_verified_by'),
            }),
        )
        verifications = signature_review.parse_verifications(payload.get('signature_verifications'))
        blocked, admin_released_keys = signature_review.check_finalize(
            signature_result, pr.signature_confirmations, verifications,
        )
        if blocked is not None:
            return JsonResponse(blocked, status=422)

    try:
        from decimal import Decimal
        with transaction.atomic():
            pr = PurchaseRequest.objects.select_for_update().get(id=pr_id)
            if pr.is_locked:
                raise _PrUpdateAbort(_pr_locked_response(pr))

            finalize_review = bool(payload.get('finalize_review'))
            numbering_mode = str(payload.get('pr_number_mode') or 'automatic').lower()
            before_pr = pr_changes.pr_field_values(pr)
            before_source = pr.source_filename
            before_pr_no = pr.pr_no

            pr.entity_name = entity_name
            pr.source_filename = str(payload.get('source_filename') or pr.source_filename or '').strip()
            pr.category = str(payload.get('category') or '').strip() or None
            pr.fund_cluster = str(payload.get('fund_cluster') or '').strip()
            pr.office_section = str(payload.get('office_section') or '').strip()
            pr.responsibility_center_code = str(payload.get('responsibility_center_code') or '').strip()
            pr.date = payload.get('date') or None
            pr.purpose = str(payload.get('purpose') or '').strip()
            pr.requested_by = str(payload.get('requested_by') or '').strip()
            pr.funds_available_by = str(payload.get('funds_available_by') or '').strip()
            pr.approved_by = str(payload.get('approved_by') or '').strip()
            pr.twg_verified_by = str(payload.get('twg_verified_by') or '').strip()
            after_pr = pr_changes.pr_field_values(pr)
            pr_diffs = [
                (field, before_pr[field], after_pr[field])
                for field, _ in pr_changes.TRACKED_PR_FIELDS
                if before_pr[field] != after_pr[field]
            ]

            # Match submitted items to existing rows by id; anything unmatched
            # is new, and any existing row that was not submitted is removed.
            existing = {item.id: item for item in pr.line_items.select_for_update().order_by('id')}
            matched_ids = set()
            plan = []
            for raw in items:
                if not isinstance(raw, dict):
                    raise ValueError('Each item must be an object')
                quantity = Decimal(str(raw.get('quantity') or 0))
                unit_cost = Decimal(str(raw.get('unit_cost') or 0))
                values = {
                    'stock_property_no': str(raw.get('stock_property_no') or '').strip(),
                    'unit': str(raw.get('unit') or '').strip(),
                    'item_description': str(raw.get('item_description') or '').strip(),
                    'quantity': quantity,
                    'unit_cost': unit_cost,
                    'total_cost': quantity * unit_cost,
                    'category': str(raw.get('category') or '').strip() or None,
                }
                try:
                    item_id = int(raw.get('id'))
                except (TypeError, ValueError):
                    item_id = None
                target = existing.get(item_id) if item_id not in matched_ids else None
                if target is not None:
                    matched_ids.add(item_id)
                plan.append((target, values))
            removed = [item for item_id, item in existing.items() if item_id not in matched_ids]

            item_diffs = []
            for target, values in plan:
                if target is None:
                    continue
                before = pr_changes.item_field_values(target)
                for field, value in values.items():
                    setattr(target, field, value)
                after = pr_changes.item_field_values(target)
                item_diffs.extend(
                    (target.id, field, before[field], after[field])
                    for field, _ in pr_changes.TRACKED_ITEM_FIELDS
                    if before[field] != after[field]
                )
            added = [values for target, values in plan if target is None]

            has_changes = bool(pr_diffs or item_diffs or added or removed)
            if has_changes and not reason:
                raise _PrUpdateAbort(JsonResponse({
                    'success': False,
                    'reason_required': True,
                    'message': 'Enter a reason for your edits. Every change to a Purchase Request is recorded with its reason.',
                }, status=400))

            if finalize_review:
                if numbering_mode == 'custom':
                    pr_number_config = get_pr_number_format()
                    assigned_number = validate_custom_pr_number(payload.get('custom_pr_number'), config=pr_number_config)
                    if not assigned_number:
                        raise _PrUpdateAbort(json_error(f'Custom PR number must use {_pr_number_pattern_description(pr_number_config)} format', 400))
                    if PurchaseRequest.all_objects.filter(pr_no=assigned_number).exclude(id=pr.id).exists():
                        raise _PrUpdateAbort(json_error('PR number is already assigned', 409))
                else:
                    assigned_number = generate_pr_number()
                pr.pr_no = assigned_number
                pr.status = PurchaseRequest.STATUS_IN_REVIEW
                verified_at = timezone.now()
                pr.signature_confirmations = list(pr.signature_confirmations or []) + [
                    signature_review.record(
                        signature_result, key, request.auth_user, signature_review.ROLE_BAC,
                        note=verifications.get(key, ''), at=verified_at,
                    )
                    for key in admin_released_keys
                ]

            pr.grand_total = sum((values['total_cost'] for _, values in plan), Decimal('0'))
            update_fields = ['entity_name', 'source_filename', 'category', 'fund_cluster', 'office_section', 'responsibility_center_code', 'date', 'purpose', 'requested_by', 'funds_available_by', 'approved_by', 'twg_verified_by', 'grand_total']
            if finalize_review:
                update_fields.extend(['pr_no', 'status', 'signature_confirmations'])
            pr.save(update_fields=update_fields)

            user = request.auth_user
            for field, old, new in pr_diffs:
                pr_changes.log_edit(pr, user, reason, field_name=field, old_value=old, new_value=new)

            for item in removed:
                pr_changes.log_edit(
                    pr, user, reason, field_name='item', item_id=item.id,
                    old_value=pr_changes.item_summary(pr_changes.item_field_values(item)), new_value=None,
                    event_type=PRAuditLog.EVENT_ITEM_REMOVED,
                )
            # Removed items are kept, marked deleted with the edit's reason.
            removed_at = timezone.now()
            for item in removed:
                item.soft_delete(user, reason, when=removed_at)

            created_items = []
            for target, values in plan:
                if target is not None:
                    target.save()
                    continue
                created = PurchaseRequestItem.objects.create(purchase_request=pr, **values)
                created_items.append(created)
                pr_changes.log_edit(
                    pr, user, reason, field_name='item', item_id=created.id,
                    old_value=None, new_value=pr_changes.item_summary(pr_changes.item_field_values(created)),
                    event_type=PRAuditLog.EVENT_ITEM_ADDED,
                )

            for item_id, field, old, new in item_diffs:
                pr_changes.log_edit(pr, user, reason, field_name=field, item_id=item_id, old_value=old, new_value=new)

            changes = {field: {'before': old, 'after': new} for field, old, new in pr_diffs}
            if before_source != pr.source_filename:
                # A re-uploaded document: the old file is kept on disk and in storage.
                changes['source_file'] = {'before': before_source, 'after': pr.source_filename}
            for item_id, field, old, new in item_diffs:
                changes[f'item {item_id} {field}'] = {'before': old, 'after': new}
            if created_items:
                changes['items_added'] = [pr_changes.item_field_values(item) for item in created_items]
            if removed:
                changes['items_removed'] = [pr_changes.item_field_values(item) for item in removed]
            if finalize_review:
                changes['pr_no'] = {'before': before_pr_no, 'after': pr.pr_no}
                changes['status'] = {'before': old_status, 'after': pr.status}
                if admin_released_keys:
                    changes['signatures_verified_by_bac'] = list(admin_released_keys)
            if changes:
                audit.record(request, AuditLog.ACTION_UPDATED, pr, changes=changes, reason=reason)
    except _PrUpdateAbort as abort:
        return abort.response
    except (ArithmeticError, ValueError, TypeError):
        return json_error('Invalid Purchase Request values', 400)

    # Finalizing the review assigns the PR number and moves the PR to In
    # Review; tell the End User (after the transaction, so a rollback never
    # emails a number that was not kept).
    _notify_pr_status_change(pr, old_status, pr.status)

    return JsonResponse({
        'success': True, 'id': pr.id, 'pr_no': pr.pr_no, 'status': pr.status,
        'grand_total': float(pr.grand_total),
        'logged_changes': len(pr_diffs) + len(item_diffs) + len(added) + len(removed),
    })


# Roles that may read any PR's change history. 'bac_chair' is not seeded yet;
# listing it here means a BAC Chair role gets access as soon as it exists.
PR_CHANGES_STAFF_ROLES = {'admin', 'bac_chair'}


@require_GET
@require_auth()
def pr_change_history(request, pr_id: int):
    """Change history for one PR: original values, current values and every
    logged edit. Readable in every status - including after the PR number is
    assigned and the PR is locked. Restricted to the BAC (admin / BAC Chair)
    and the End User who submitted the PR; suppliers never see it.
    """
    role = request.auth_role
    if role not in PR_CHANGES_STAFF_ROLES and role != 'buyer':
        return json_error('You do not have permission to view this change history.', 403)

    try:
        pr = PurchaseRequest.objects.get(id=pr_id)
    except PurchaseRequest.DoesNotExist:
        return json_error('Purchase Request not found', 404)

    if role == 'buyer' and (pr.submitted_by or '').strip() != request.auth_user.username:
        return json_error('You do not have permission to view this change history.', 403)

    result = pr_changes.compute_changes(pr)
    return JsonResponse({
        'success': True,
        'pr_id': pr.id,
        'pr_no': pr.pr_no,
        'status': pr.status,
        'locked': pr.is_locked,
        'original_file_hash': pr.original_file_hash or None,
        'source_file_url': request.build_absolute_uri(f'/uploads/{pr.source_filename}') if pr.source_filename else '',
        **result,
    })


PR_HAS_SENT_RFQS_MESSAGE = "This PR already has RFQs sent to vendors and can't be deleted."


def _pr_delete_blocker(pr):
    """Why the PR cannot be deleted, or ''. Once any RFQ has gone out or any
    quotation came in, suppliers hold documents that refer to it."""
    if RFQ.objects.filter(purchase_request=pr).exclude(status=RFQ.STATUS_DRAFT).exists():
        return PR_HAS_SENT_RFQS_MESSAGE
    if RFQ.objects.filter(purchase_request=pr, sent_at__isnull=False).exists():
        return PR_HAS_SENT_RFQS_MESSAGE
    if Quotation.objects.filter(purchase_request=pr).exclude(status=Quotation.STATUS_DRAFT).exists():
        return "This PR already has quotations from vendors and can't be deleted."
    return ''


@csrf_exempt
@require_http_methods(["DELETE"])
@require_auth(role='admin')
def pr_delete(request, pr_id: int):
    """Soft-delete a PR: it is hidden, never removed. A reason is required.
    Its draft RFQs are hidden with it and come back when it is restored."""
    reason, problem = _read_reason(request)
    if problem:
        return problem
    with transaction.atomic():
        pr = PurchaseRequest.objects.select_for_update().filter(id=pr_id).first()
        if pr is None:
            return json_error('Purchase Request not found', 404)
        blocker = _pr_delete_blocker(pr)
        if blocker:
            return JsonResponse({'success': False, 'message': blocker, 'blocked': True}, status=409)
        deleted_at = timezone.now()
        drafts = list(RFQ.objects.filter(purchase_request=pr, status=RFQ.STATUS_DRAFT))
        for rfq in drafts:
            rfq.soft_delete(request.auth_user, reason, when=deleted_at)
        pr.soft_delete(request.auth_user, reason, when=deleted_at)
        audit.record(request, AuditLog.ACTION_DELETED, pr, reason=reason, changes={
            'is_deleted': {'before': False, 'after': True},
            **({'draft_rfqs_hidden': [audit.rfq_label(rfq) for rfq in drafts]} if drafts else {}),
        })
    return JsonResponse({'success': True, 'id': pr_id})


@csrf_exempt
@require_POST
@require_auth(role='admin')
def pr_restore(request, pr_id: int):
    """Undo a soft delete, with the draft RFQs that were hidden with it."""
    reason = _optional_reason(request)
    with transaction.atomic():
        pr = PurchaseRequest.all_objects.select_for_update().filter(id=pr_id, is_deleted=True).first()
        if pr is None:
            return json_error('Deleted Purchase Request not found', 404)
        drafts = list(RFQ.all_objects.filter(purchase_request=pr, is_deleted=True, deleted_at=pr.deleted_at))
        previous = {'deleted_at': pr.deleted_at, 'deleted_by': getattr(pr.deleted_by, 'username', ''),
                    'delete_reason': pr.delete_reason}
        for rfq in drafts:
            rfq.restore()
        pr.restore()
        audit.record(request, AuditLog.ACTION_RESTORED, pr, reason=reason, changes={
            'is_deleted': {'before': True, 'after': False},
            'was_deleted': previous,
            **({'draft_rfqs_restored': [audit.rfq_label(rfq) for rfq in drafts]} if drafts else {}),
        })
    return JsonResponse({'success': True, 'id': pr_id})


@csrf_exempt
@require_POST
@require_auth(role='admin')
def register(request):
    try:
        data = json.loads(request.body.decode('utf-8'))
    except Exception:
        return json_error('Invalid JSON payload', 400)

    username = data.get('username', '').strip()
    password = data.get('password', '').strip()
    role_name = data.get('role', 'buyer')
    full_name = data.get('fullName', '').strip()
    email = data.get('email', '').strip()
    unit_office = data.get('unitOffice', '').strip()

    if role_name not in ('admin', 'buyer', 'supplier'):
        role_name = 'buyer'

    # End User accounts are created without a password: the user receives a
    # one-time link to choose their own, so no password is ever typed by the
    # admin or sent by email. Other roles still need one up front.
    invite = role_name == 'buyer' and not password
    if not username:
        return json_error('Username is required', 400)
    if invite and not email:
        return json_error('An email address is required to send the account setup link.', 400)
    if not invite and not password:
        return json_error('Username and password are required', 400)

    role = Role.objects.filter(name=role_name).first()
    if not role:
        return json_error('Invalid role selected', 400)

    # An invited account gets a random password nobody knows until the link is used.
    password_hash = hash_password(password or secrets.token_urlsafe(32))
    raw_token = None
    try:
        with transaction.atomic():
            user = User.objects.create(
                username=username,
                password_hash=password_hash,
                full_name=full_name,
                email=email,
                unit_office=unit_office,
                role=role,
                is_active=True,
            )
            if role_name == 'buyer' and email:
                raw_token = _issue_account_setup_token(user)
            audit.record(request, AuditLog.ACTION_CREATED, user, changes={
                'username': username, 'role': role_name, 'full_name': full_name,
                'email': email, 'unit_office': unit_office,
            })
    except IntegrityError:
        return json_error('Username already exists', 409)

    welcome_email_sent = _send_end_user_welcome_email(user, raw_token) if raw_token else None

    return JsonResponse({
        'success': True, 'userId': user.id, 'role': role_name,
        'welcome_email_sent': welcome_email_sent, 'email': user.email,
    }, status=201)


# How long the set-password link in an End User's welcome email stays valid.
# Longer than a reset link (30 minutes): a new user may not read it right away.
ACCOUNT_SETUP_TOKEN_TTL = timedelta(days=3)

# Every email retries a dropped connection once (api/mail.py).
_send_email = send_with_retry


def _issue_account_setup_token(user) -> str:
    """A fresh one-time set-password link token for ``user``. Any earlier
    unused link stops working, so only the newest email's link is valid."""
    raw_token = secrets.token_urlsafe(32)
    with transaction.atomic():
        PasswordResetToken.objects.filter(user=user, used=False).update(used=True)
        PasswordResetToken.objects.create(
            user=user,
            token_hash=hashlib.sha256(raw_token.encode('utf-8')).hexdigest(),
            expires_at=timezone.now() + ACCOUNT_SETUP_TOKEN_TTL,
        )
    return raw_token


def _send_end_user_welcome_email(user, raw_token) -> bool:
    """Email a new End User their username and a one-time link to set their
    password. Best-effort: a failure is logged and reported, never raised,
    so the account still exists and the admin can follow up."""
    setup_link = f"{settings.FRONTEND_ORIGIN}/reset-password?token={raw_token}&setup=1"
    email = EmailMessage(
        subject='Your eProcure End User account is ready',
        body='\n'.join([
            f'Good day, {user.full_name or user.username}.',
            '',
            'The BAC Secretariat has created an eProcure End User account for you. You can use it to '
            'submit signed Purchase Requests and follow their progress.',
            '',
            f'Username: {user.username}',
            '',
            'Set your password using the link below. It can be used once and expires in 3 days:',
            setup_link,
            '',
            f'Afterwards, sign in at {settings.FRONTEND_ORIGIN}/login with your username and the password you chose.',
            'If the link has expired, use "Forgot password" on the sign-in page to get a new one.',
            '',
            'If you were not expecting this account, you can ignore this email.',
            '',
            'This is an automated notification from eProcure. Please do not reply to this email.',
        ]),
        from_email=settings.DEFAULT_FROM_EMAIL,
        to=[user.email],
    )
    try:
        return _send_email(email)
    except Exception:
        logger.exception('Failed to send welcome email to user %s', user.username)
        return False


ACCOUNT_PROFILE_ROLES = ('admin', 'buyer')
_PROFILE_TEXT_LIMITS = {'full_name': 255, 'unit_office': 255}


def _serialize_account_profile(user):
    data = {
        'id': user.id,
        'username': user.username,
        'role': user.role.name,
        'full_name': user.full_name,
        'email': user.email,
        'unit_office': user.unit_office,
    }
    if user.role.name == 'admin':
        # BAC activity emails go to every active admin with an email address.
        data['receives_bac_emails'] = bool(user.email)
    return data


@csrf_exempt
@require_http_methods(["GET", "PATCH"])
@require_auth(role=ACCOUNT_PROFILE_ROLES)
def account_profile(request):
    """The signed-in Admin or End User's own account details.

    Username and role are fixed. Email must be valid and not used by another
    account, since it is where setup, password-reset and notification emails
    go and ``forgot_password`` looks accounts up by it.
    """
    from django.core.exceptions import ValidationError
    from django.core.validators import validate_email

    user = request.auth_user
    if request.method == 'GET':
        return JsonResponse(_serialize_account_profile(user))

    try:
        payload = json.loads(request.body.decode('utf-8'))
    except Exception:
        return json_error('Invalid JSON payload', 400)
    if not isinstance(payload, dict):
        return json_error('Invalid JSON payload', 400)

    errors = {}
    updates = {}
    for field, limit in _PROFILE_TEXT_LIMITS.items():
        if field not in payload:
            continue
        value = sanitize_text(str(payload[field] or ''))
        if len(value) > limit:
            errors[field] = f'Must be {limit} characters or fewer.'
        else:
            updates[field] = value
    if 'full_name' in updates and not updates['full_name']:
        errors['full_name'] = 'Full name is required.'

    if 'email' in payload:
        email = str(payload['email'] or '').strip()
        if not email:
            errors['email'] = 'Email address is required.'
        else:
            try:
                validate_email(email)
            except ValidationError:
                errors['email'] = 'Enter a valid email address.'
            else:
                if User.objects.filter(email__iexact=email).exclude(id=user.id).exists():
                    errors['email'] = 'Another account already uses this email address.'
                else:
                    updates['email'] = email

    if errors:
        return JsonResponse({'success': False, 'message': 'Please correct the highlighted fields.', 'errors': errors}, status=400)

    before = {field: getattr(user, field) for field in updates}
    for field, value in updates.items():
        setattr(user, field, value)
    if updates:
        with transaction.atomic():
            user.save(update_fields=[*updates, 'updated_at'])
            changes = audit.diff(before, updates)
            if changes:
                audit.record(request, AuditLog.ACTION_UPDATED, user, changes=changes)
    return JsonResponse(_serialize_account_profile(user))


@csrf_exempt
@require_POST
@require_auth(role=ACCOUNT_PROFILE_ROLES)
def account_change_password(request):
    """Change the signed-in Admin or End User's password; the current one is
    required, so a session left open is not enough to take over the account."""
    try:
        payload = json.loads(request.body.decode('utf-8'))
    except Exception:
        return json_error('Invalid JSON payload', 400)
    if not isinstance(payload, dict):
        return json_error('Invalid JSON payload', 400)

    user = request.auth_user
    current_password = str(payload.get('current_password') or '')
    new_password = str(payload.get('new_password') or '')

    if not current_password or not new_password:
        return json_error('Enter your current password and a new password.', 400)
    if not verify_password(current_password, user.password_hash):
        return json_error('Your current password is incorrect.', 400)
    if len(new_password) < MIN_PASSWORD_LENGTH:
        return json_error(f'The new password must be at least {MIN_PASSWORD_LENGTH} characters.', 400)
    if verify_password(new_password, user.password_hash):
        return json_error('The new password must be different from your current password.', 400)

    with transaction.atomic():
        user.password_hash = hash_password(new_password)
        user.save(update_fields=['password_hash', 'updated_at'])
        audit.record(request, AuditLog.ACTION_PASSWORD_RESET, user, changes={'stage': 'changed by the account owner'})
    return JsonResponse({'success': True, 'message': 'Your password has been changed.'})


@require_GET
@require_auth(role='admin')
def buyer_account_list(request):
    accounts = User.objects.filter(role__name='buyer').select_related('role', 'deactivated_by').order_by('-created_at')
    payload = [{
        'id': account.id,
        'username': account.username,
        'full_name': account.full_name,
        'email': account.email,
        'unit_office': account.unit_office,
        'created_at': account.created_at,
        'last_login': account.last_login,
        # Never signed in: the setup email can be sent again.
        'setup_pending': account.last_login is None,
        **_deactivation_payload(account),
    } for account in accounts]
    return JsonResponse(payload, safe=False)


@csrf_exempt
@require_POST
@require_auth(role='admin')
def buyer_account_resend_setup(request, user_id: int):
    """Send an End User a new set-password link, for when the first email
    failed or the link expired. Only for accounts that have never signed in;
    after that, the user resets their own password with "Forgot password"."""
    account = User.objects.filter(id=user_id, role__name='buyer').first()
    if not account:
        return json_error('End User account not found', 404)
    if not account.is_active:
        return json_error('This account is deactivated.', 409)
    if not account.email:
        return json_error('This account has no email address to send the setup link to.', 400)
    if account.last_login is not None:
        return json_error(
            f'{account.username} has already signed in. They can use "Forgot password" on the sign-in page.',
            409,
        )

    raw_token = _issue_account_setup_token(account)
    sent = _send_end_user_welcome_email(account, raw_token)
    return JsonResponse({'success': True, 'welcome_email_sent': sent, 'email': account.email})


def _deactivation_payload(record):
    """is_active plus who deactivated the account, when and why."""
    return {
        'is_active': record.is_active,
        'deactivated_at': record.deactivated_at,
        'deactivated_by': record.deactivated_by.username if record.deactivated_by_id else '',
        'deactivation_reason': record.deactivation_reason,
    }


def _optional_reason(request):
    try:
        payload = json.loads(request.body.decode('utf-8') or '{}')
    except Exception:
        return ''
    return sanitize_text(str(payload.get('reason') or '')) if isinstance(payload, dict) else ''


def _read_reason(request):
    """The ``reason`` from a JSON body, and an error response if it is too short."""
    try:
        payload = json.loads(request.body.decode('utf-8') or '{}')
    except Exception:
        return '', json_error('Invalid JSON payload', 400)
    reason = sanitize_text(str((payload or {}).get('reason') or '')) if isinstance(payload, dict) else ''
    problem = audit.reason_error(reason)
    if problem:
        return reason, JsonResponse({'success': False, 'message': problem, 'errors': {'reason': problem}}, status=400)
    return reason, None


@csrf_exempt
@require_POST
@require_auth(role='admin')
def user_account_deactivate(request, user_id: int):
    """Deactivate an Admin or End User account; accounts are never deleted.
    Supplier logins follow their supplier (see ``supplier_deactivate``)."""
    account = User.objects.filter(id=user_id).select_related('role').first()
    if not account or account.role.name == 'supplier':
        return json_error('Account not found', 404)
    if account.id == request.auth_user.id:
        return json_error('You cannot deactivate your own account.', 409)
    if not account.is_active:
        return json_error('This account is already deactivated.', 409)
    reason, problem = _read_reason(request)
    if problem:
        return problem
    with transaction.atomic():
        account.is_active = False
        account.deactivated_at = timezone.now()
        account.deactivated_by = request.auth_user
        account.deactivation_reason = reason
        account.save(update_fields=['is_active', 'deactivated_at', 'deactivated_by', 'deactivation_reason', 'updated_at'])
        audit.record(request, AuditLog.ACTION_DEACTIVATED, account, reason=reason,
                     changes={'is_active': {'before': True, 'after': False}})
    return JsonResponse({'success': True, 'id': account.id, **_deactivation_payload(account)})


@csrf_exempt
@require_POST
@require_auth(role='admin')
def user_account_reactivate(request, user_id: int):
    account = User.objects.filter(id=user_id).select_related('role').first()
    if not account or account.role.name == 'supplier':
        return json_error('Account not found', 404)
    if account.is_active:
        return json_error('This account is already active.', 409)
    reason, problem = _read_reason(request)
    if problem:
        return problem
    with transaction.atomic():
        account.is_active = True
        account.deactivated_at = None
        account.deactivated_by = None
        account.deactivation_reason = ''
        account.save(update_fields=['is_active', 'deactivated_at', 'deactivated_by', 'deactivation_reason', 'updated_at'])
        audit.record(request, AuditLog.ACTION_REACTIVATED, account, reason=reason,
                     changes={'is_active': {'before': False, 'after': True}})
    return JsonResponse({'success': True, 'id': account.id, **_deactivation_payload(account)})


def _guess_unlinked_supplier(user):
    """For a supplier login with no ``User.supplier`` link (an account older
    than the link): the old match - the supplier's email contains the
    username, or its contact person equals the account's full name. Only
    suppliers no other login is linked to are considered."""
    candidates = Supplier.objects.filter(login_accounts__isnull=True).order_by('-created_at')
    username = (user.username or '').strip()
    supplier = candidates.filter(email__icontains=username).first() if username else None
    if supplier is None and (user.full_name or '').strip():
        supplier = candidates.filter(contact_person__iexact=user.full_name.strip()).first()
    return supplier


@csrf_exempt
@require_POST
def login_view(request):
    try:
        data = json.loads(request.body.decode('utf-8'))
    except Exception:
        return json_error('Invalid JSON payload', 400)

    username = data.get('username', '').strip()
    password = data.get('password', '').strip()
    role_name = data.get('role', 'buyer')

    if not username or not password:
        return json_error('Username and password are required', 400)

    user = User.objects.filter(username=username).select_related('role', 'supplier').first()

    def failed(message, status, why):
        # The username that was tried is kept; the password never is.
        audit.record(
            request, AuditLog.ACTION_LOGIN_FAILED, entity_type=audit.ENTITY_USER,
            entity_id=user.id if user else None, entity_label=username[:255],
            changes={'username': username[:255], 'why': why}, actor_role='',
        )
        return json_error(message, status)

    if not user or not verify_password(password, user.password_hash):
        return failed('Invalid username or password', 401, 'unknown username' if not user else 'wrong password')

    # Only after the right password, so the message never confirms that an
    # account exists to someone guessing.
    deactivated = not user.is_active or (
        user.role.name == 'supplier' and user.supplier is not None
        and (user.supplier.is_deleted or not user.supplier.is_active)
    )
    if deactivated:
        return failed(ACCOUNT_DEACTIVATED_MESSAGE, 403, 'account deactivated')

    if role_name and user.role.name != role_name:
        return failed('Role mismatch', 403, 'role mismatch')

    # Resolve which Supplier record this account represents: the account's own
    # link (``User.supplier``), set at registration. It is NEVER taken from
    # client input - a client-supplied ``supplier_id`` would let anyone bind
    # their session to another supplier's data.
    supplier_payload = None
    supplier = None
    if user.role.name == 'supplier':
        supplier = user.supplier
        if supplier is None:
            supplier = _guess_unlinked_supplier(user)
            if supplier is not None:
                # Link it now, so later profile edits cannot break the match.
                user.supplier = supplier
                user.save(update_fields=['supplier'])
        if supplier is not None:
            supplier_payload = {
                'supplier_id': supplier.id,
                'supplier_status': supplier.status,
            }

    user.last_login = timezone.now()
    user.save(update_fields=['last_login'])

    # Start a fresh session for this login (flush drops any prior anonymous
    # session data and rotates the session key) and record only what the
    # server itself resolved above.
    request.session.flush()
    request.session['user_id'] = user.id
    request.session['role'] = user.role.name
    request.session['username'] = user.username
    if supplier is not None:
        request.session['supplier_id'] = supplier.id
    audit.record(request, AuditLog.ACTION_LOGIN, user, actor=user)

    return JsonResponse({
        'success': True,
        'message': 'Login successful',
        'user': {
            'id': user.id,
            'username': user.username,
            'role': user.role.name,
            'full_name': user.full_name,
            'email': user.email,
            'unit_office': user.unit_office,
            **(supplier_payload or {}),
        },
    })


@csrf_exempt
@require_POST
def logout_view(request):
    user = User.objects.filter(id=request.session.get('user_id')).select_related('role').first()
    if user is not None:
        audit.record(request, AuditLog.ACTION_LOGOUT, user, actor=user)
    request.session.flush()
    return JsonResponse({'success': True})


# Password reset links expire quickly since they grant full account access to
# whoever holds them (e.g. from an intercepted or shared inbox) - 30 minutes
# is enough time for a real user to act on the email without leaving a
# long-lived credential lying around.
PASSWORD_RESET_TOKEN_TTL = timedelta(minutes=30)
PASSWORD_RESET_GENERIC_MESSAGE = 'If an account exists for that username or email, a password reset link has been sent.'
MIN_PASSWORD_LENGTH = 8
ACCOUNT_DEACTIVATED_MESSAGE = (
    'This account has been deactivated. Please contact the BAC Secretariat if you need access again.'
)


def _password_reset_generic_response():
    return JsonResponse({'success': True, 'message': PASSWORD_RESET_GENERIC_MESSAGE})


@csrf_exempt
@require_POST
def forgot_password(request):
    """Request a password-reset email.

    Deliberately returns the exact same response whether or not a matching,
    emailable account exists - the response (and the time it takes to
    produce, since every path here is cheap - one indexed lookup and, at
    most, one non-blocking-on-failure email send) must never let a caller
    distinguish "no such account" from "account exists but has no email on
    file" from "email sent". Confirming account existence this way is a real
    enumeration vector, not a hypothetical one.
    """
    try:
        data = json.loads(request.body.decode('utf-8'))
    except Exception:
        return json_error('Invalid JSON payload', 400)

    identifier = str(data.get('username_or_email') or '').strip()
    if not identifier:
        return _password_reset_generic_response()

    user = User.objects.filter(
        Q(username=identifier) | Q(email__iexact=identifier),
        is_active=True,
    ).first()

    if user is None or not user.email:
        return _password_reset_generic_response()

    raw_token = secrets.token_urlsafe(32)
    token_hash = hashlib.sha256(raw_token.encode('utf-8')).hexdigest()

    with transaction.atomic():
        # A fresh request supersedes any earlier one - only the newest link
        # for this user should still work.
        PasswordResetToken.objects.filter(user=user, used=False).update(used=True)
        PasswordResetToken.objects.create(
            user=user,
            token_hash=token_hash,
            expires_at=timezone.now() + PASSWORD_RESET_TOKEN_TTL,
        )
        audit.record(request, AuditLog.ACTION_PASSWORD_RESET, user, actor=user, changes={'stage': 'link requested'})

    reset_link = f"{settings.FRONTEND_ORIGIN}/reset-password?token={raw_token}"
    email = EmailMessage(
        subject='Reset your eProcure password',
        body='\n'.join([
            f'We received a request to reset the password for your eProcure account ({user.username}).',
            '',
            'Reset your password using the link below. This link expires in '
            '30 minutes and can only be used once:',
            reset_link,
            '',
            'If you did not request this, you can safely ignore this email - your password will not be changed.',
            '',
            'This is an automated notification from eProcure. Please do not reply to this email.',
        ]),
        from_email=settings.DEFAULT_FROM_EMAIL,
        to=[user.email],
    )
    try:
        _send_email(email)
    except Exception:
        logger.exception("Failed to send password reset email for user %s", user.username)

    return _password_reset_generic_response()


@csrf_exempt
@require_POST
def reset_password(request):
    """Complete a password reset from the link sent by ``forgot_password``."""
    try:
        data = json.loads(request.body.decode('utf-8'))
    except Exception:
        return json_error('Invalid JSON payload', 400)

    token = str(data.get('token') or '').strip()
    new_password = str(data.get('new_password') or '')

    if not token or not new_password:
        return json_error('A reset token and new password are required.', 400)
    if len(new_password) < MIN_PASSWORD_LENGTH:
        return json_error(f'Password must be at least {MIN_PASSWORD_LENGTH} characters long.', 400)

    token_hash = hashlib.sha256(token.encode('utf-8')).hexdigest()
    reset_token = PasswordResetToken.objects.filter(token_hash=token_hash).select_related('user').first()

    invalid_response = json_error(
        'This password reset link is invalid or has expired. Please request a new one.', 400
    )
    if reset_token is None or reset_token.used or reset_token.expires_at < timezone.now():
        return invalid_response

    user = reset_token.user
    if not user.is_active:
        return invalid_response

    with transaction.atomic():
        user.password_hash = hash_password(new_password)
        user.save(update_fields=['password_hash', 'updated_at'])
        reset_token.used = True
        reset_token.save(update_fields=['used'])
        audit.record(request, AuditLog.ACTION_PASSWORD_RESET, user, actor=user, changes={'stage': 'completed from the emailed link'})

    return JsonResponse({'success': True, 'message': 'Your password has been reset. You can now log in with your new password.'})


# Who can be matched, see opportunities and receive RFQs: approved and active.
# (Soft-deleted suppliers are already hidden by the default manager.)
ELIGIBLE_SUPPLIER = Q(status='Approved', is_active=True)


@csrf_exempt
@require_auth(role='admin')
def supplier_list_create(request):
    if request.method == 'GET':
        # "Show deleted" adds soft-deleted suppliers, marked as such.
        show_deleted = request.GET.get('show_deleted') in ('1', 'true')
        manager = Supplier.all_objects if show_deleted else Supplier.objects
        suppliers = list(
            manager.order_by('-created_at').values(
                'id',
                'company_name',
                'email',
                'status',
                'business_type',
                'tin',
                'contact_person',
                'products_services',
                'created_at',
                'source',
                'philgeps_no',
                'is_active',
                'deactivated_at',
                'deactivated_by__username',
                'deactivation_reason',
                'is_deleted',
                'deleted_at',
                'deleted_by__username',
                'delete_reason',
            )
        )
        new_changes = supplier_changes.new_change_summary()
        invitations = supplier_onboarding.latest_invitations()
        source_labels = dict(Supplier.SOURCE_CHOICES)
        now = timezone.now()
        on_date = eligibility.today()
        # Documents and categories are read once for the whole list (no
        # per-supplier queries); every field below is computed from them.
        ids = [s['id'] for s in suppliers]
        documents_by_supplier = {}
        for document in SupplierDocument.objects.filter(supplier_id__in=ids):
            documents_by_supplier.setdefault(document.supplier_id, []).append(document)
        categories_by_supplier = {}
        for supplier_id, name in (
            SupplierCategory.objects.filter(supplier_id__in=ids).order_by('supplier_id', 'id')
            .values_list('supplier_id', 'category__name')
        ):
            categories_by_supplier.setdefault(supplier_id, []).append(name)
        # Same document number used by another (not deleted) supplier.
        deleted_ids = {s['id'] for s in suppliers if s['is_deleted']}
        duplicates = supplier_attention.duplicate_index(documents_by_supplier, deleted_ids)
        names = {s['id']: s['company_name'] for s in suppliers}
        for supplier in suppliers:
            documents = documents_by_supplier.get(supplier['id'], [])
            # Expired / Expiring soon / No validity date badges, and eligibility.
            state = eligibility.document_state(
                SimpleNamespace(business_type=supplier['business_type']), on_date, documents,
            )
            supplier['document_flags'] = state['flags']
            supplier['document_flag_codes'] = state['flag_codes']
            supplier['documents_eligible'] = state['eligible']
            supplier['source_label'] = source_labels.get(supplier['source'], supplier['source'])
            # None for self-registered suppliers; otherwise pending, accepted or expired.
            supplier['invitation'] = supplier_onboarding.invitation_summary(invitations.get(supplier['id']), now)
            supplier['documents_count'] = len(documents)
            supplier['categories'] = categories_by_supplier.get(supplier['id'], [])
            count, last_at = new_changes.get(supplier['id'], (0, None))
            # Same count as the review's "N new since last BAC decision".
            supplier['new_change_count'] = count
            supplier['last_change_at'] = last_at
            supplier['deactivated_by'] = supplier.pop('deactivated_by__username') or ''
            supplier['deleted_by'] = supplier.pop('deleted_by__username') or ''
            # What the BAC has to look at, most urgent first (supplier_attention).
            attention = supplier_attention.attention_items(
                supplier, documents, state, count, duplicates, names, on_date,
            )
            supplier['attention'] = attention
            supplier['attention_rank'] = supplier_attention.attention_rank(attention)
            supplier['needs_attention'] = supplier_attention.needs_attention(attention)
            # Whether the list's menu can offer Approve / Reject, and why not.
            supplier['decision'] = supplier_attention.decision_summary(
                supplier['status'], supplier['business_type'], documents,
            )
        # Suppliers needing the BAC first, by their most urgent item, then the
        # most recent activity (latest change, else registration); then
        # everyone else, newest registration first.
        waiting = sorted(
            (s for s in suppliers if s['needs_attention']),
            key=lambda s: s['last_change_at'] or s['created_at'], reverse=True,
        )
        waiting.sort(key=lambda s: s['attention_rank'])
        return JsonResponse(waiting + [s for s in suppliers if not s['needs_attention']], safe=False)

    if request.method != 'POST':
        return JsonResponse({'success': False, 'message': 'Method not allowed'}, status=405)

    try:
        data = json.loads(request.body.decode('utf-8'))
    except Exception:
        return json_error('Invalid JSON payload', 400)

    company_name = data.get('companyName', '').strip()
    email = data.get('email', '').strip()
    contact_phone = data.get('contactPhone', '').strip()

    with transaction.atomic():
        supplier = Supplier.objects.create(
            company_name=company_name,
            email=email,
            contact_phone=contact_phone,
            status='Pending',
        )
        audit.record(request, AuditLog.ACTION_CREATED, supplier, changes={
            'company_name': company_name, 'email': email, 'contact_phone': contact_phone,
        })
    return JsonResponse({'id': supplier.id}, status=201)


@require_GET
@require_auth(role='admin')
def suppliers_search(request):
    """Manual BAC supplier search by company name.

    Separate from ``pr_supplier_match`` on purpose: this endpoint answers "does
    the BAC Secretariat know another supplier who can provide this requirement?"
    and never applies the PR procurement-category filter. It does NOT mark
    results as eligible or category-matched - the caller must treat every hit as
    an "Other Supplier" pending an explicit manual selection.

    With ``exclude_pr=<pr id>`` the PR's category-matched suppliers are removed
    from the results, so the caller can show every remaining ("other") supplier
    by default without a search term and without duplicating the category-matched
    section. A short/blank query is a browse of that list, not an error.

    Parameters:
      ``name``          company name only.
      ``q``             broad: company name, products/services, nature of
                        business, contact person or a registered category
                        name, so the BAC can find a supplier it knows carries
                        an item even when the name is not remembered.
      ``approved_only`` ``1`` drops suppliers that cannot be selected yet.
      ``offset``        skip this many results (paging, 20 per page).

    Restricted to admin/BAC users; buyers and suppliers cannot use it.
    """
    name_query = normalize_text(request.GET.get('name') or '')
    broad_query = normalize_text(request.GET.get('q') or '')
    query = name_query or broad_query

    supplier_qs = Supplier.objects.all()
    if name_query:
        # ``icontains`` gives case-insensitive partial matching on every DB
        # backend the project supports; ``normalize_text`` collapsed whitespace.
        supplier_qs = supplier_qs.filter(company_name__icontains=name_query)
    elif broad_query:
        in_category = SupplierCategory.objects.filter(
            category__name__icontains=broad_query
        ).values_list('supplier_id', flat=True)
        supplier_qs = supplier_qs.filter(
            Q(company_name__icontains=broad_query)
            | Q(products_services__icontains=broad_query)
            | Q(goods_services__icontains=broad_query)
            | Q(nature_of_business__icontains=broad_query)
            | Q(contact_person__icontains=broad_query)
            | Q(id__in=in_category)
        )
    if request.GET.get('approved_only') in ('1', 'true'):
        supplier_qs = supplier_qs.filter(ELIGIBLE_SUPPLIER)

    # Drop suppliers already registered under the PR's procurement category -
    # those belong to the category-matched section, never to "Other Suppliers".
    exclude_pr = request.GET.get('exclude_pr')
    if exclude_pr:
        try:
            pr = PurchaseRequest.objects.prefetch_related('line_items').get(id=exclude_pr)
        except (PurchaseRequest.DoesNotExist, ValueError):
            return json_error('Purchase Request not found', 404)
        pr_category_names = {item.category for item in pr.line_items.all() if item.category}
        if pr.category:
            pr_category_names.add(pr.category)
        if pr_category_names:
            in_category_ids = SupplierCategory.objects.filter(
                category__name__in=pr_category_names
            ).values_list('supplier_id', flat=True)
            supplier_qs = supplier_qs.exclude(id__in=in_category_ids)

    limit = 20
    try:
        offset = max(0, int(request.GET.get('offset') or 0))
    except ValueError:
        offset = 0
    # Approved suppliers first so the selectable ones lead the default browse,
    # then alphabetical (id breaks ties so paging is stable).
    supplier_qs = supplier_qs.annotate(
        _approved_first=Case(
            When(status='Approved', then=Value(0)),
            default=Value(1),
            output_field=IntegerField(),
        )
    ).order_by('_approved_first', 'company_name', 'id')
    matches = list(supplier_qs[offset:offset + limit + 1])
    has_more = len(matches) > limit
    matches = matches[:limit]

    results = []
    for supplier in matches:
        categories = list(
            SupplierCategory.objects.filter(supplier=supplier)
            .select_related('category')
            .values_list('category__name', flat=True)
        )
        results.append({
            'id': supplier.id,
            'company_name': supplier.company_name,
            'status': supplier.status,
            'contact_person': supplier.contact_person,
            'email': supplier.email,
            'contact_phone': supplier.contact_phone,
            'business_address': supplier.business_address,
            'business_type': supplier.business_type,
            'nature_of_business': supplier.nature_of_business,
            'products_services': supplier.products_services or supplier.goods_services,
            'categories': categories,
        })

    return JsonResponse({
        'results': results,
        'query': query,
        'count': len(results),
        'offset': offset,
        'has_more': has_more,
    })


KNOWN_SUPPLIER_STATUSES = ['Pending', 'Pending Review', 'In Review', 'For Compliance', 'Approved', 'Rejected']
KNOWN_DOCUMENT_STATUSES = ['Pending', 'Verified', 'Rejected']


def _status_breakdown(queryset, known_order, field='status'):
    """Count rows per ``field`` value, ordered with ``known_order`` first.

    Any status value present in the data but not in ``known_order`` (legacy or
    unexpected values) is appended afterwards rather than silently dropped.
    """
    counts = {row[field]: row['count'] for row in queryset.values(field).annotate(count=Count('id'))}
    breakdown = [{'status': status, 'count': counts.pop(status, 0)} for status in known_order]
    breakdown.extend({'status': status, 'count': count} for status, count in sorted(counts.items()))
    return breakdown


def _pr_monthly_volume(months=6):
    """Purchase request counts for each of the last ``months`` calendar months, oldest first."""
    now = timezone.localtime()
    year, month = now.year, now.month
    month_keys = []
    for _ in range(months):
        month_keys.append((year, month))
        month -= 1
        if month == 0:
            month, year = 12, year - 1
    month_keys.reverse()

    range_start = datetime(month_keys[0][0], month_keys[0][1], 1, tzinfo=now.tzinfo)
    counts_by_month = {
        row['month'].strftime('%Y-%m'): row['count']
        for row in (
            PurchaseRequest.objects.filter(created_at__gte=range_start)
            .annotate(month=TruncMonth('created_at'))
            .values('month')
            .annotate(count=Count('id'))
            .order_by('month')
        )
    }
    return [
        {'month': f'{year:04d}-{month:02d}', 'count': counts_by_month.get(f'{year:04d}-{month:02d}', 0)}
        for year, month in month_keys
    ]


def _rfq_stats():
    sent_rfqs = RFQ.objects.filter(sent_at__isnull=False).annotate(
        quotation_count=Count('quotations', filter=Q(quotations__is_deleted=False)))
    aggregates = sent_rfqs.aggregate(
        total_sent=Count('id'),
        # Answered = a quotation was submitted, or the supplier uploaded the
        # completed RFQ (which sets the status without a Quotation row) - the
        # same rule the Procurement Activity Summary uses.
        with_response=Count('id', filter=Q(quotation_count__gt=0) | Q(
            status__in=(RFQ.STATUS_QUOTATION_RECEIVED, RFQ.STATUS_COMPLETED))),
        avg_quotations=Avg('quotation_count'),
    )
    return {
        'total_sent': aggregates['total_sent'] or 0,
        'with_response': aggregates['with_response'] or 0,
        'avg_quotations_per_rfq': round(aggregates['avg_quotations'] or 0, 2),
    }


@require_GET
@require_auth(role='admin')
def admin_dashboard_summary(request):
    """Return live summary counts and breakdowns for the BAC administrator dashboard."""
    supplier_category_breakdown = list(
        Category.objects.annotate(
            verified_supplier_count=Count(
                'supplier_categories',
                filter=Q(
                    supplier_categories__supplier__status='Approved',
                    supplier_categories__supplier__is_active=True,
                    supplier_categories__supplier__is_deleted=False,
                ),
                distinct=True,
            )
        )
        .values('name', 'verified_supplier_count')
        .order_by('-verified_supplier_count', 'name')
    )

    # Deleted suppliers are hidden by the default manager; deactivated ones are left out too.
    suppliers = Supplier.objects.filter(is_active=True)
    # Verified documents of approved suppliers expiring within 30 days, or
    # already expired (those suppliers are out of matching until renewed).
    expiring = eligibility.expiring_documents(suppliers.filter(status='Approved').prefetch_related('documents'))
    return JsonResponse({
        'expiring_documents': {
            'days': document_fields.EXPIRING_SOON_DAYS,
            'expiring_count': sum(1 for row in expiring if row['code'] == 'expiring_soon'),
            'expired_count': sum(1 for row in expiring if row['code'] == 'expired'),
            'documents': expiring[:20],
        },
        # Legacy fields, kept for any other consumer of this endpoint.
        'pending_suppliers': suppliers.filter(status__in=['Pending', 'Pending Review']).count(),
        'under_review_suppliers': suppliers.filter(status='In Review').count(),
        'action_required_suppliers': suppliers.filter(status='For Compliance').count(),
        'total_suppliers': suppliers.count(),
        'total_purchase_requests': PurchaseRequest.objects.count(),
        'pending_purchase_requests': PurchaseRequest.objects.filter(status__in=['uploaded', 'in_review', 'matched']).count(),
        'approved_purchase_requests': PurchaseRequest.objects.filter(status='approved').count(),

        'supplier_status_breakdown': _status_breakdown(suppliers, KNOWN_SUPPLIER_STATUSES),
        'supplier_category_breakdown': [
            {'category': row['name'], 'count': row['verified_supplier_count']}
            for row in supplier_category_breakdown
        ],
        'document_status_breakdown': _status_breakdown(
            SupplierDocument.objects.filter(supplier__is_active=True, supplier__is_deleted=False),
            KNOWN_DOCUMENT_STATUSES, field='verification_status'
        ),
        'pr_status_breakdown': _status_breakdown(
            PurchaseRequest.objects, [choice[0] for choice in PurchaseRequest.STATUS_CHOICES]
        ),
        'pr_monthly_volume': _pr_monthly_volume(),
        'rfq_stats': _rfq_stats(),
    })


def _safe_parse_date(value):
    try:
        return parse_date(value or '')
    except ValueError:  # well-formed but impossible, e.g. 2026-02-30
        return None


def _request_timezone(request):
    """The viewer's IANA timezone from the ``tz`` query param (the browser sends
    it), else the server's. Calendar dates in filters and exports are read in
    this zone, so a date range means the same days the viewer saw on screen."""
    name = (request.GET.get('tz') or '').strip()
    if name:
        try:
            return zoneinfo.ZoneInfo(name)
        except (zoneinfo.ZoneInfoNotFoundError, ValueError):
            pass
    return timezone.get_current_timezone()


def _parse_date_range(request, field='created_at'):
    """Parse ``date_from``/``date_to`` (YYYY-MM-DD, inclusive) query params into a
    Q filter on the datetime ``field``, with day boundaries in the request's
    timezone. Missing or invalid bounds are ignored."""
    tz = _request_timezone(request)
    date_from = _safe_parse_date(request.GET.get('date_from'))
    date_to = _safe_parse_date(request.GET.get('date_to'))
    q = Q()
    if date_from:
        q &= Q(**{f'{field}__gte': datetime.combine(date_from, datetime.min.time(), tzinfo=tz)})
    if date_to:
        next_day = datetime.combine(date_to + timedelta(days=1), datetime.min.time(), tzinfo=tz)
        q &= Q(**{f'{field}__lt': next_day})
    return q


def _search_q(term, fields):
    """OR of case-insensitive ``icontains`` over ``fields``; empty Q for no term."""
    q = Q()
    for field in fields:
        q |= Q(**{f'{field}__icontains': term})
    return q if term else Q()


def _local_stamp(value, tz=None, fmt='%Y-%m-%d %H:%M'):
    return timezone.localtime(value, tz).strftime(fmt) if value else ''


class _Echo:
    """A file-like object that returns what it's given, for streaming CSV rows."""

    def write(self, value):
        return value


_CSV_FORMULA_PREFIXES = ('=', '+', '-', '@', '\t', '\r')


def _csv_safe(value):
    """Keep spreadsheet apps from running supplier- or user-typed text such as
    ``=HYPERLINK(...)`` as a formula: a text cell starting with a formula
    character is prefixed with an apostrophe. Numbers are left as they are."""
    if isinstance(value, str) and value.startswith(_CSV_FORMULA_PREFIXES):
        return "'" + value
    return value


def _csv_stream_response(filename, header, rows):
    writer = csv.writer(_Echo())

    def generate():
        yield writer.writerow(header)
        for row in rows:
            yield writer.writerow([_csv_safe(value) for value in row])

    response = StreamingHttpResponse(generate(), content_type='text/csv')
    response['Content-Disposition'] = f'attachment; filename="{filename}"'
    return response


def _filtered_suppliers(request):
    """Suppliers narrowed by ``status``, ``category``, ``search`` and a
    registration date range. ``status`` and ``search`` match the Supplier
    Registrations table, so an export taken with the table filtered covers the
    suppliers the table shows."""
    queryset = Supplier.objects.all()

    status = request.GET.get('status', '').strip()
    if status == 'Pending Review':
        # The table shows a blank status as "Pending Review".
        queryset = queryset.filter(Q(status='Pending Review') | Q(status='') | Q(status__isnull=True))
    elif status:
        queryset = queryset.filter(status=status)

    category = request.GET.get('category', '').strip()
    if category:
        queryset = queryset.filter(supplier_categories__category__name=category)

    source = request.GET.get('source', '').strip()
    if source in dict(Supplier.SOURCE_CHOICES):
        queryset = queryset.filter(source=source)

    queryset = queryset.filter(_search_q(request.GET.get('search', '').strip(), [
        'company_name', 'contact_person', 'email', 'business_type',
        'supplier_categories__category__name',
    ]))
    return queryset.filter(_parse_date_range(request)).distinct()


def _filtered_purchase_requests(request):
    """Purchase Requests narrowed by ``status``, ``category``, ``search`` and a
    creation date range, matching the Purchase Requests table."""
    queryset = PurchaseRequest.objects.all()

    status = request.GET.get('status', '').strip()
    if status:
        queryset = queryset.filter(status=status)

    category = request.GET.get('category', '').strip()
    if category:
        queryset = queryset.filter(category=category)

    queryset = queryset.filter(_search_q(request.GET.get('search', '').strip(), [
        'pr_no', 'entity_name', 'office_section', 'category',
    ]))
    return queryset.filter(_parse_date_range(request))


def _role_label(user=None, role=''):
    """A role as people see it ("BAC Secretariat"), from a user or a stored key."""
    if not role and user is not None and user.role_id:
        role = user.role.name
    return pr_changes.ROLE_LABELS.get(role, role or '')


@require_GET
@require_auth(role='admin')
@_logs_export('Vendor report (CSV)')
def admin_export_suppliers(request):
    """Stream a CSV of suppliers, filtered like the Supplier Registrations table."""
    queryset = (
        _filtered_suppliers(request)
        .order_by('company_name')
        .prefetch_related('supplier_categories__category')
    )
    tz = _request_timezone(request)

    def rows():
        for supplier in queryset.iterator(chunk_size=200):
            categories = '; '.join(sc.category.name for sc in supplier.supplier_categories.all())
            yield [
                supplier.id,
                supplier.company_name,
                supplier.business_type,
                supplier.tin,
                supplier.contact_person,
                supplier.contact_phone,
                supplier.email,
                supplier.status,
                categories,
                supplier.business_address,
                _local_stamp(supplier.created_at, tz),
            ]

    header = [
        'ID', 'Company Name', 'Business Type', 'TIN', 'Contact Person', 'Contact Phone',
        'Email', 'Status', 'Categories', 'Business Address', 'Created At',
    ]
    return _csv_stream_response('vendors.csv', header, rows())


def _edited_fields_notice(pr):
    """Short "Edited fields" summary for exports: blank when the PR has no
    changes from its original upload, else the count and field labels."""
    if not pr.original_extract_json and not pr.audit_logs.exists():
        return ''
    result = pr_changes.compute_changes(pr)
    if not result['changed_count']:
        return ''
    def by(entry):
        return f" (by {entry['by_username'] or entry['by']})" if entry else ''

    labels = [
        change['label'] + by(change['history'][-1] if change['history'] else None)
        for change in result['changes'].values()
    ]
    labels += [
        f"{'Added' if event['type'] == PRAuditLog.EVENT_ITEM_ADDED else 'Removed'} item: {event['item_label']}{by(event)}"
        for event in result['events']
    ]
    return f"{result['changed_count']} edited: " + '; '.join(labels)


@require_GET
@require_auth(role='admin')
@_logs_export('Purchase Request report (CSV)')
def admin_export_purchase_requests(request):
    """Stream a CSV of purchase requests, filtered like the Purchase Requests table."""
    queryset = _filtered_purchase_requests(request).order_by('-created_at')
    tz = _request_timezone(request)

    def rows():
        for pr in queryset.iterator():
            yield [
                pr.id,
                pr.pr_no or '',
                pr.entity_name,
                pr.category or '',
                pr.office_section or '',
                pr.status,
                pr.grand_total,
                pr.requested_by or '',
                pr.date.strftime('%Y-%m-%d') if pr.date else '',
                _local_stamp(pr.created_at, tz),
                _local_stamp(pr.posted_at, tz),
                pr.posted_by or '',
                _edited_fields_notice(pr),
            ]

    header = [
        'ID', 'PR No.', 'Entity Name', 'Category', 'Office/Section', 'Status',
        'Grand Total', 'Requested By', 'PR Date', 'Created At', 'Posted At', 'Posted By',
        'Edited Fields',
    ]
    return _csv_stream_response('purchase_requests.csv', header, rows())


@require_GET
@require_auth(role='admin')
@_logs_export('Procurement summary (PDF)')
def admin_procurement_summary_pdf(request):
    """The Procurement Activity Summary PDF for ``date_from``..``date_to``
    (inclusive calendar days in the viewer's ``tz``; either may be left out)."""
    from .reports import procurement_summary

    tz = _request_timezone(request)
    date_from = _safe_parse_date(request.GET.get('date_from'))
    date_to = _safe_parse_date(request.GET.get('date_to'))
    if date_from and date_to and date_from > date_to:
        return json_error('The start date must be on or before the end date.', 400)

    start = datetime.combine(date_from, datetime.min.time(), tzinfo=tz) if date_from else None
    end = datetime.combine(date_to + timedelta(days=1), datetime.min.time(), tzinfo=tz) if date_to else None

    def long_date(value):
        return f'{value.day} {value:%B %Y}'

    if date_from and date_to:
        period_label = long_date(date_from) if date_from == date_to else f'{long_date(date_from)} to {long_date(date_to)}'
    elif date_from:
        period_label = f'From {long_date(date_from)}'
    elif date_to:
        period_label = f'Up to {long_date(date_to)}'
    else:
        period_label = 'All records'

    user = getattr(request, 'auth_user', None)
    name = (getattr(user, 'full_name', '') or getattr(user, 'username', '') or 'BAC Secretariat')
    role = _role_label(user) if user is not None else ''
    context = procurement_summary.build_summary(
        start=start, end=end, tz=tz, period_label=period_label,
        generated_by=f'{name} ({role})' if role else name,
    )
    try:
        pdf = procurement_summary.render_pdf(context)
    except ValueError:
        logger.exception('Procurement summary PDF failed to render')
        return json_error('The summary PDF could not be generated.', 500)

    stamp = '_'.join(d.isoformat() for d in (date_from, date_to) if d) or 'all'
    response = HttpResponse(pdf, content_type='application/pdf')
    response['Content-Disposition'] = f'attachment; filename="procurement_summary_{stamp}.pdf"'
    return response


def _item_text(values):
    """One line for an item added/removed event: "Laptop · 2 pc @ 1000.00"."""
    description = values.get('item_description') or 'Item'
    quantity = ' '.join(part for part in (values.get('quantity'), values.get('unit')) if part)
    cost = values.get('unit_cost')
    detail = f'{quantity} @ {cost}' if quantity and cost else quantity or cost or ''
    return f'{description} · {detail}' if detail else description


@require_GET
@require_auth(role='admin')
@_logs_export('PR change history (CSV)')
def admin_export_pr_audit_trail(request):
    """Stream the audit trail of the Purchase Requests the table shows (same
    filters as the PR export): every BAC edit (``PRAuditLog``) and every post
    or take-down (``PRPostingLog``), oldest first. One row per logged event."""
    prs = _filtered_purchase_requests(request)
    tz = _request_timezone(request)

    edit_logs = list(
        PRAuditLog.objects.filter(pr__in=prs)
        .select_related('pr', 'edited_by__role')
        .order_by('edited_at', 'id')
    )
    posting_logs = list(
        PRPostingLog.objects.filter(pr__in=prs)
        .select_related('pr', 'changed_by__role')
        .order_by('changed_at', 'id')
    )

    # Item descriptions for item-level edits: the item as it is now, or, for
    # an item removed since, the summary its removal recorded.
    item_ids = {log.item_id for log in edit_logs if log.item_id}
    item_labels = dict(
        PurchaseRequestItem.objects.filter(id__in=item_ids).values_list('id', 'item_description')
    )
    for log in edit_logs:
        if log.event_type != PRAuditLog.EVENT_FIELD_EDIT and log.item_id and not item_labels.get(log.item_id):
            try:
                values = json.loads((log.new_value or log.old_value) or '{}')
            except (TypeError, ValueError):
                values = {}
            item_labels[log.item_id] = values.get('item_description', '')

    def item_values(raw):
        try:
            return json.loads(raw or '{}')
        except (TypeError, ValueError):
            return {}

    events = []
    for log in edit_logs:
        if log.event_type == PRAuditLog.EVENT_FIELD_EDIT:
            labels = pr_changes.ITEM_FIELD_LABELS if log.item_id else pr_changes.PR_FIELD_LABELS
            field = labels.get(log.field_name, log.field_name.replace('_', ' ').title())
            old, new = log.old_value or '', log.new_value or ''
        else:
            field = ''
            old = _item_text(item_values(log.old_value)) if log.event_type == PRAuditLog.EVENT_ITEM_REMOVED else ''
            new = _item_text(item_values(log.new_value)) if log.event_type == PRAuditLog.EVENT_ITEM_ADDED else ''
        events.append((log.edited_at, 0, log.id, [
            _local_stamp(log.edited_at, tz),
            log.pr.pr_no or f'PR-{log.pr_id}',
            log.get_event_type_display(),
            field,
            (item_labels.get(log.item_id) or f'Item {log.item_id}') if log.item_id else '',
            old,
            new,
            log.reason,
            log.edited_by_username or getattr(log.edited_by, 'username', '') or '',
            _role_label(log.edited_by),
        ]))
    for log in posting_logs:
        action = 'Posted' if log.action == PRPostingLog.ACTION_POSTED else 'Taken down'
        events.append((log.changed_at, 1, log.id, [
            _local_stamp(log.changed_at, tz),
            log.pr.pr_no or f'PR-{log.pr_id}',
            f'{action} (automatic)' if log.automatic else action,
            '', '', '', '',
            log.reason,
            log.changed_by_username or ('System' if log.automatic else ''),
            _role_label(log.changed_by) if log.changed_by_id else '',
        ]))
    events.sort(key=lambda event: event[:3])

    header = [
        'When', 'PR No.', 'Event', 'Field', 'Item', 'Old Value', 'New Value', 'Reason', 'By', 'Role',
    ]
    return _csv_stream_response('pr_audit_trail.csv', header, (event[3] for event in events))


@require_GET
@require_auth(role='admin')
@_logs_export('Vendor change log (CSV)')
def admin_export_supplier_change_log(request):
    """Stream the change log of the suppliers the table shows (same filters as
    the supplier export): profile edits, category changes, document
    resubmissions and status decisions, oldest first."""
    tz = _request_timezone(request)
    logs = (
        SupplierChangeLog.objects.filter(supplier__in=_filtered_suppliers(request))
        .select_related('supplier')
        .order_by('changed_at', 'id')
    )
    event_labels = dict(SupplierChangeLog.EVENT_CHOICES)

    def field_label(log):
        if log.event_type == SupplierChangeLog.EVENT_DOCUMENT:
            return REQUIRED_DOCUMENTS.get(log.field_name) or log.field_name.replace('_', ' ').title()
        return supplier_changes.SUPPLIER_FIELD_LABELS.get(
            log.field_name, log.field_name.replace('_', ' ').title()
        )

    def rows():
        for log in logs.iterator(chunk_size=500):
            yield [
                _local_stamp(log.changed_at, tz),
                log.supplier.company_name,
                event_labels.get(log.event_type, log.event_type),
                field_label(log),
                log.old_value,
                log.new_value,
                log.note,
                log.changed_by_username,
                _role_label(role=log.changed_by_role),
            ]

    header = ['When', 'Vendor', 'Event', 'Field', 'Old Value', 'New Value', 'Note', 'By', 'Role']
    return _csv_stream_response('supplier_change_log.csv', header, rows())


@csrf_exempt
def supplier_register(request):
    if request.method != 'POST':
        return JsonResponse({'success': False, 'message': 'Method not allowed'}, status=405)

    submitted_category_ids = request.POST.getlist('category_ids')
    selected_category_ids = []
    invalid_category_ids = []
    for value in submitted_category_ids:
        try:
            category_id = int(value)
        except (TypeError, ValueError):
            invalid_category_ids.append(value)
            continue
        if category_id not in selected_category_ids:
            selected_category_ids.append(category_id)

    active_categories = {
        category.id: category
        for category in Category.objects.filter(id__in=selected_category_ids, is_active=True)
    }
    invalid_category_ids.extend(
        str(category_id) for category_id in selected_category_ids if category_id not in active_categories
    )
    selected_category_objects = [
        active_categories[category_id]
        for category_id in selected_category_ids
        if category_id in active_categories
    ]
    legacy_category_names = request.POST.getlist('categories') or request.POST.getlist('category') or []

    payload = {
        'companyName': request.POST.get('companyName', ''),
        'businessType': request.POST.get('businessType', '') or 'Sole Proprietorship',
        'businessAddress': request.POST.get('businessAddress', ''),
        'tin': request.POST.get('tin', ''),
        'contactPerson': request.POST.get('contactPerson', ''),
        'contactNumber': request.POST.get('contactNumber', ''),
        'email': request.POST.get('email', ''),
        'productsServices': request.POST.get('productsServices', ''),
        'categories': [category.name for category in selected_category_objects] if submitted_category_ids else legacy_category_names,
        'username': request.POST.get('username', ''),
        'password': request.POST.get('password', ''),
        'confirmPassword': request.POST.get('confirmPassword', ''),
    }

    business_document_key = get_required_business_document_key(payload['businessType'])
    # Every uploaded file is validated, including each file of the keys that
    # accept several (the optional documents and the legacy additionalFiles).
    multi_file_keys = set(OPTIONAL_UPLOAD_KEYS) | {'additionalFiles', 'otherEligibilityFiles'}
    files = {}
    for key in REQUIRED_UPLOAD_KEYS + OPTIONAL_UPLOAD_KEYS + [business_document_key] + ['additional_docs', 'otherEligibilityFiles', 'additionalFiles']:
        if not key:
            continue
        uploaded = request.FILES.getlist(key)
        if uploaded:
            files[key] = uploaded if key in multi_file_keys else uploaded[0]

    errors = validate_supplier_payload(payload, files=files, categories=list(Category.objects.filter(is_active=True).values_list('name', flat=True)))
    if invalid_category_ids:
        errors.append('One or more selected vendor categories are invalid or inactive.')
    document_details, document_errors, detail_messages = _read_registration_details(request, business_document_key, files)
    errors.extend(detail_messages)
    if errors:
        return JsonResponse({'success': False, 'message': 'Please correct the highlighted issues.', 'errors': errors,
                             'document_errors': document_errors}, status=400)

    normalized_email = payload['email'].strip().lower()
    if Supplier.all_objects.filter(email__iexact=normalized_email).exists():
        return JsonResponse({'success': False, 'message': 'A vendor with this email address is already registered.'}, status=409)

    categories = [sanitize_text(item) for item in payload.get('categories', []) if sanitize_text(item)]
    selected_category_names = []
    for category_name in categories:
        if category_name not in selected_category_names:
            selected_category_names.append(category_name)

    if not selected_category_names:
        return JsonResponse({'success': False, 'message': 'At least one category must be selected.'}, status=400)

    username = sanitize_text(payload.get('username', ''))
    password = payload.get('password', '') or ''
    confirm_password = payload.get('confirmPassword', '') or ''
    if username or password or confirm_password:
        if not username or not password or password != confirm_password:
            return JsonResponse({'success': False, 'message': 'Account setup details are incomplete or passwords do not match.'}, status=400)

    # Never overwrite an existing login. Reject up front (before any file is
    # persisted) if the username is already taken; the unique constraint below
    # is the final guard against a race.
    if username and User.objects.filter(username__iexact=username).exists():
        return JsonResponse({'success': False, 'message': 'This username is already taken. Please choose another.'}, status=409)

    try:
        with transaction.atomic():
            supplier = Supplier.objects.create(
                company_name=sanitize_text(payload['companyName']),
                business_type=sanitize_text(payload['businessType']) or 'Sole Proprietorship',
                business_address=sanitize_text(payload['businessAddress']),
                # The form asks for the TIN once, with the BIR Registration;
                # a client that still posts the old field keeps it.
                tin=sanitize_text(payload['tin']) or document_fields.format_tin(
                    (document_details.get('bir_registration') or {}).get('tin')),
                contact_person=sanitize_text(payload['contactPerson']),
                contact_phone=sanitize_text(payload['contactNumber']),
                email=normalized_email,
                nature_of_business=sanitize_text(payload.get('natureOfBusiness', '')),
                goods_services=','.join(selected_category_names),
                products_services=clean_product_lines(payload.get('productsServices', '')),
                years_in_business=int(payload.get('yearsInBusiness', '0').strip()) if str(payload.get('yearsInBusiness', '')).strip().isdigit() else None,
                status='Pending Review',
            )

            if submitted_category_ids:
                for category_obj in selected_category_objects:
                    SupplierCategory.objects.get_or_create(supplier=supplier, category=category_obj)
            else:
                for category_name in selected_category_names:
                    category_obj = Category.objects.filter(name=category_name, is_active=True).first()
                    if category_obj:
                        SupplierCategory.objects.get_or_create(supplier=supplier, category=category_obj)

            for key in REQUIRED_UPLOAD_KEYS + OPTIONAL_UPLOAD_KEYS + [business_document_key]:
                if not key:
                    continue
                key_files = request.FILES.getlist(key) if key in OPTIONAL_UPLOAD_KEYS else [request.FILES.get(key)]
                for index, uploaded in enumerate(key_files):
                    if not uploaded:
                        continue
                    stored_path = _save_supplier_upload(uploaded)
                    document = SupplierDocument(
                        supplier=supplier,
                        doc_type=key,
                        filename=stored_path,
                        original_name=uploaded.name,
                    )
                    details_key = f'{key}.{index}' if key in OPTIONAL_UPLOAD_KEYS else key
                    supplier_documents.apply_details(document, document_details.get(details_key, {}))
                    document.save()

            additional_doc_names = request.POST.getlist('additionalDocNames')
            uploaded_additional_files = request.FILES.getlist('additionalFiles')
            for index, file_obj in enumerate(uploaded_additional_files):
                filename = _save_supplier_upload(file_obj)
                doc_name = sanitize_text(additional_doc_names[index]) if index < len(additional_doc_names) else file_obj.name
                SupplierDocument.objects.create(
                    supplier=supplier,
                    doc_type='other_eligibility_requirement',
                    filename=filename,
                    original_name=doc_name,
                )

            login_user = None
            if username:
                role = Role.objects.get_or_create(name='supplier')[0]
                login_user = User.objects.create(
                    username=username,
                    password_hash=hash_password(password),
                    full_name=sanitize_text(payload.get('contactPerson', '')),
                    role=role,
                    supplier=supplier,
                    is_active=True,
                )
            audit.record(request, AuditLog.ACTION_CREATED, supplier, actor=login_user,
                         actor_role='supplier' if login_user else '', changes={
                'company_name': supplier.company_name, 'email': supplier.email,
                'business_type': supplier.business_type, 'tin': supplier.tin,
                'categories': selected_category_names, 'source': 'self-registration',
                'documents': list(supplier.documents.values_list('doc_type', flat=True)),
                'login_username': username,
            })
    except IntegrityError:
        return JsonResponse({'success': False, 'message': 'This username is already taken. Please choose another.'}, status=409)
    except Exception as exc:
        return JsonResponse({'success': False, 'message': 'Failed to save vendor registration.', 'error': str(exc)}, status=500)

    bac_emails.new_supplier(
        supplier,
        categories=list(supplier.supplier_categories.values_list('category__name', flat=True)) or selected_category_names,
        document_count=supplier.documents.count(),
    )

    return JsonResponse({'success': True, 'id': supplier.id, 'message': 'Vendor registration submitted successfully. It is now pending review.'}, status=201)


# ── Suppliers added by the BAC (encoded or imported) and their invitations ──
# See api/supplier_onboarding.py. Self-registration above is unchanged.


def _read_registration_details(request, business_document_key, files):
    """The declared details of each uploaded document, validated.

    Posted as one JSON form field ``document_details``: an object keyed by
    document type, with a list (one entry per file, in order) for the
    optional documents. Returns ``(cleaned, field_errors, messages)``;
    cleaned and field_errors are keyed by type, or ``other_eligibility.<i>``.
    """
    raw = supplier_documents.parse_details_field(request.POST.get('document_details'))
    if raw is None or isinstance(raw, list):
        return {}, {}, ['The document details could not be read. Please try again.']
    on_date = eligibility.today()
    cleaned, field_errors, messages = {}, {}, []
    for key in REQUIRED_UPLOAD_KEYS + [business_document_key]:
        if not key or key not in files:
            continue  # a missing file is already reported
        values, problems = document_fields.validate_details(key, raw.get(key), on_date)
        cleaned[key] = values
        if problems:
            field_errors[key] = problems
            messages.extend(problems.values())
    other_details = raw.get('other_eligibility')
    other_details = other_details if isinstance(other_details, list) else []
    for index, _ in enumerate(files.get('other_eligibility') or []):
        entry = other_details[index] if index < len(other_details) else {}
        values, problems = document_fields.validate_details('other_eligibility', entry, on_date)
        cleaned[f'other_eligibility.{index}'] = values
        if problems:
            field_errors[f'other_eligibility.{index}'] = problems
            messages.extend(f'Other eligibility document {index + 1}: {message}' for message in problems.values())
    return cleaned, field_errors, messages


@require_GET
def document_field_config(request):
    """The detail fields of each document type (public: the registration form needs them)."""
    return JsonResponse({'documents': document_fields.config_payload(),
                         'expiring_soon_days': document_fields.EXPIRING_SOON_DAYS})


def _missing_required_documents(supplier, documents):
    required = list(REQUIRED_UPLOAD_KEYS)
    business_key = get_required_business_document_key(supplier.business_type)
    if business_key:
        required.append(business_key)
    uploaded = {document['doc_type'] for document in documents}
    return [key for key in required if key not in uploaded]


@require_GET
@require_auth(role='admin')
def admin_supplier_import_template(request):
    # A BOM so Excel opens the file as UTF-8 (names with ñ stay intact);
    # the import accepts files with or without one.
    response = HttpResponse('﻿' + supplier_onboarding.template_csv(), content_type='text/csv; charset=utf-8')
    response['Content-Disposition'] = 'attachment; filename="supplier_import_template.csv"'
    return response


@csrf_exempt
@require_POST
@require_auth(role='admin')
def admin_supplier_encode(request):
    """Add one supplier the BAC knows from PhilGEPS and invite them."""
    try:
        data = json.loads(request.body.decode('utf-8'))
    except Exception:
        return json_error('Invalid JSON payload', 400)
    if not isinstance(data, dict):
        return json_error('Invalid JSON payload', 400)

    cleaned, errors = supplier_onboarding.clean_supplier_data(data, supplier_onboarding.active_categories_by_key())
    if errors:
        return JsonResponse({
            'success': False, 'message': 'Please correct the highlighted fields.',
            'errors': [message for _, message in errors],
            'field_errors': {field: message for field, message in reversed(errors)},
        }, status=400)
    duplicates = supplier_onboarding.DuplicateIndex().errors_for(cleaned)
    if duplicates:
        return JsonResponse({
            'success': False, 'message': ' '.join(message for _, message in duplicates),
            'errors': [message for _, message in duplicates],
            'field_errors': {field: message for field, message in reversed(duplicates)},
        }, status=409)

    with transaction.atomic():
        supplier = supplier_onboarding.create_supplier(
            cleaned, source=Supplier.SOURCE_BAC_ENCODED, admin_user=request.auth_user,
            note='Encoded by the BAC Secretariat from PhilGEPS details.', request=request,
        )
    sent = supplier_onboarding.invite(supplier, request.auth_user, request=request)
    return JsonResponse({
        'success': True, 'id': supplier.id, 'company_name': supplier.company_name,
        'email': supplier.email, 'invitation_sent': sent,
    }, status=201)


@csrf_exempt
@require_POST
@require_auth(role='admin')
def admin_supplier_import(request):
    """Import suppliers from a CSV. ``?dry_run=1`` only validates and previews."""
    dry_run = request.GET.get('dry_run', '').lower() in ('1', 'true', 'yes')
    try:
        rows = supplier_onboarding.read_import_rows(request.FILES.get('file'))
    except supplier_onboarding.ImportFileError as exc:
        return json_error(str(exc), 400)

    if dry_run:
        results = supplier_onboarding.preview_rows(rows)
        valid_count = sum(1 for result in results if result['status'] == 'ok')
        return JsonResponse({
            'dry_run': True,
            'total_rows': len(results),
            'valid_count': valid_count,
            'error_count': len(results) - valid_count,
            'rows': [{key: value for key, value in result.items() if key != 'cleaned'} for result in results],
        })

    summary = supplier_onboarding.import_rows(rows, request.auth_user, request=request)
    return JsonResponse({'success': True, 'dry_run': False, 'skipped_count': len(summary['skipped']), **summary})


@csrf_exempt
@require_POST
@require_auth(role='admin')
def admin_supplier_resend_invitation(request, supplier_id: int):
    """A new invitation link for a BAC-added supplier who has not claimed
    their account yet. The previous link stops working."""
    supplier = Supplier.objects.filter(id=supplier_id).first()
    if supplier is None:
        return json_error('Vendor not found', 404)
    if supplier.login_accounts.exists():
        return json_error(f'{supplier.company_name} already has an eProcure account.', 409)
    if not supplier.invitations.exists():
        return json_error(f'{supplier.company_name} registered on their own; there is no invitation to resend.', 409)
    if not supplier.email:
        return json_error('This vendor has no email address to send the invitation to.', 400)

    sent = supplier_onboarding.invite(supplier, request.auth_user, resend=True, request=request)
    invitation = supplier_onboarding.latest_invitations([supplier.id]).get(supplier.id)
    return JsonResponse({
        'success': True, 'invitation_sent': sent, 'email': supplier.email,
        'invitation': supplier_onboarding.invitation_summary(invitation),
    })


def _invitation_problem_response(problem):
    return JsonResponse(
        {'success': False, 'valid': False, 'reason': problem, 'message': supplier_onboarding.INVITATION_MESSAGES[problem]},
        status=404 if problem == 'invalid' else 410,
    )


@require_GET
def supplier_invitation_detail(request, token):
    """Who an invitation link is for, so the claim page can name the company."""
    invitation, problem = supplier_onboarding.find_invitation(token)
    if problem:
        return _invitation_problem_response(problem)
    return JsonResponse({
        'success': True, 'valid': True,
        'company_name': invitation.supplier.company_name,
        'email': invitation.supplier.email,
        'expires_at': invitation.expires_at,
    })


@csrf_exempt
@require_POST
def supplier_invitation_accept(request, token):
    """Claim a BAC-added supplier account: choose a username and password."""
    try:
        data = json.loads(request.body.decode('utf-8'))
    except Exception:
        return json_error('Invalid JSON payload', 400)
    if not isinstance(data, dict):
        return json_error('Invalid JSON payload', 400)
    username = sanitize_text(data.get('username'))
    password = str(data.get('password') or '')
    confirm_password = str(data.get('confirm_password') or '')

    with transaction.atomic():
        invitation, problem = supplier_onboarding.find_invitation(token, for_update=True)
        if problem:
            return _invitation_problem_response(problem)
        supplier = invitation.supplier
        if supplier.is_deleted or not supplier.is_active:
            return json_error(ACCOUNT_DEACTIVATED_MESSAGE, 410)
        if supplier.login_accounts.exists():
            return json_error(f'{supplier.company_name} already has an eProcure account. Sign in instead.', 409)
        field_errors = supplier_onboarding.validate_account(username, password, confirm_password)
        if field_errors:
            return JsonResponse({
                'success': False, 'message': next(iter(field_errors.values())), 'field_errors': field_errors,
            }, status=400)
        try:
            with transaction.atomic():
                user = User.objects.create(
                    username=username,
                    password_hash=hash_password(password),
                    full_name=supplier.contact_person,
                    email=supplier.email,
                    role=Role.objects.get_or_create(name='supplier')[0],
                    supplier=supplier,
                    is_active=True,
                )
        except IntegrityError:
            return JsonResponse({
                'success': False, 'message': 'This username is already taken. Please choose another.',
                'field_errors': {'username': 'This username is already taken. Please choose another.'},
            }, status=409)
        invitation.accepted_at = timezone.now()
        invitation.save(update_fields=['accepted_at'])
        supplier_onboarding.log_invitation_accepted(supplier, user)
        audit.record(request, AuditLog.ACTION_CREATED, user, actor=user, changes={
            'username': user.username, 'role': 'supplier', 'supplier': supplier.company_name,
            'via': 'BAC invitation',
        })

    return JsonResponse({
        'success': True, 'username': user.username,
        'message': 'Your vendor account is ready. Sign in to complete your profile and upload your documents.',
    })


def _send_supplier_approved_email(supplier) -> bool:
    """Tell an approved supplier, at their registered email, that they can
    now sign in and receive RFQs. Returns whether the email was handed to the
    mail server; a failure is logged and never blocks the approval itself."""
    recipient = (supplier.email or '').strip()
    if not recipient:
        return False

    login_link = f"{settings.FRONTEND_ORIGIN}/login"
    contact = supplier.contact_person or supplier.company_name
    email = EmailMessage(
        subject='Your eProcure vendor registration has been approved',
        body='\n'.join([
            f'Good day, {contact}.',
            '',
            f'The BAC Secretariat has reviewed and approved the vendor registration of {supplier.company_name}.',
            'You can now sign in to the eProcure vendor portal to receive Requests for Quotation (RFQs) '
            'matched to your registered categories and submit your quotations.',
            '',
            f'Sign in here: {login_link}',
            '',
            "Please keep your compliance documents (such as your Mayor's Permit, Tax Clearance and PhilGEPS "
            'registration) current in your Company Profile.',
            '',
            'This is an automated notification from eProcure. Please do not reply to this email.',
        ]),
        from_email=settings.DEFAULT_FROM_EMAIL,
        to=[recipient],
    )
    try:
        return send_with_retry(email)
    except Exception:
        logger.exception('Failed to send approval email to vendor %s', supplier.id)
        return False


@csrf_exempt
@require_http_methods(["PATCH"])
@require_auth(role='admin')
def supplier_update_status(request, supplier_id: int):
    try:
        payload = json.loads(request.body.decode('utf-8'))
    except Exception:
        return json_error('Invalid JSON payload', 400)

    status = str(payload.get('status') or '').strip()
    allowed_statuses = {'Pending Review', 'Under Review', 'For Compliance', 'Approved', 'Rejected'}
    if status not in allowed_statuses:
        return json_error('Invalid vendor status', 400)

    try:
        supplier = Supplier.objects.get(id=supplier_id)
    except Supplier.DoesNotExist:
        return json_error('Vendor not found', 404)

    remarks = str(payload.get('remarks') or '').strip()
    if status in {'Rejected', 'For Compliance'} and not remarks:
        return json_error('Remarks are required for this decision.', 400)

    document_reviews, review_error = _read_document_reviews(request, supplier, payload)
    if review_error:
        return review_error
    decision_problem = _registration_decision_problem(supplier, status, payload)
    if decision_problem:
        return json_error(decision_problem, 400)

    was_approved = supplier.status == 'Approved'
    before_status = supplier.status
    # Read before this decision is logged (logging it resets "since the last
    # decision"): the supplier's own changes awaiting review. An approval is a
    # re-approval of changes when the account was approved at some point
    # before - by a logged BAC approval, or (for accounts approved before the
    # log existed) by a logged move away from Approved.
    pending_changes = supplier_changes.changes_since_last_decision(supplier)
    is_reapproval_of_changes = bool(pending_changes) and SupplierChangeLog.objects.filter(
        supplier=supplier, event_type=SupplierChangeLog.EVENT_STATUS,
    ).filter(Q(new_value='Approved', changed_by_role='admin') | Q(old_value='Approved')).exists()
    with transaction.atomic():
        supplier.status = status
        supplier.review_remarks = remarks
        supplier.save(update_fields=['status', 'review_remarks', 'updated_at'])
        supplier_changes.record_status_change(supplier, request, before_status, status, note=remarks)
        if before_status != status:
            action = {'Approved': AuditLog.ACTION_APPROVED, 'Rejected': AuditLog.ACTION_REJECTED}.get(
                status, AuditLog.ACTION_STATUS_CHANGED)
            audit.record(request, action, supplier, reason=remarks,
                         changes={'status': {'before': before_status, 'after': status}})

        # The BAC's field checks and corrected validity dates, then the
        # document decisions (which _read_document_reviews already checked).
        for document, checks, corrected in document_reviews.values():
            changes = {}
            if checks != (document.field_checks or {}):
                changes['field_checks'] = {'before': supplier_documents.checks_summary(document.field_checks),
                                           'after': supplier_documents.checks_summary(checks)}
                document.field_checks = checks
            if corrected and corrected != document.valid_until:
                changes['valid_until'] = {'before': document.valid_until.isoformat() if document.valid_until else None,
                                          'after': corrected.isoformat()}
                document.valid_until = corrected
            if changes:
                document.save(update_fields=['field_checks', 'valid_until'])
                audit.record(request, AuditLog.ACTION_UPDATED, document, changes=changes,
                             reason='Validity date corrected by the BAC' if 'valid_until' in changes else '')

        document_status_updates = payload.get('document_statuses') or {}
        for document_id, document_status in document_status_updates.items():
            try:
                document = supplier.documents.get(id=document_id)
            except (SupplierDocument.DoesNotExist, ValueError):
                continue
            new_status = str(document_status).strip()
            if new_status in {'Pending', 'Verified', 'Rejected'} and new_status != document.verification_status:
                old_document_status = document.verification_status
                document.verification_status = new_status
                document.save(update_fields=['verification_status'])
                status_changes = {'verification_status': {'before': old_document_status, 'after': new_status}}
                if document.field_checks:
                    status_changes['field_checks'] = supplier_documents.checks_summary(document.field_checks)
                audit.record(request, AuditLog.ACTION_STATUS_CHANGED, document, changes=status_changes,
                             reason=remarks if new_status == 'Rejected' else '')

    # None when no email was due (not a fresh approval); otherwise whether
    # the approval email went out, so the admin screen can say so.
    approval_email_sent = None
    if status == 'Approved' and not was_approved and is_reapproval_of_changes:
        # Re-approval after the supplier's own changes: say what was approved,
        # not the first-time registration welcome.
        Notification.objects.create(
            supplier=supplier,
            notification_type=Notification.TYPE_PROFILE_APPROVED,
            title='Profile Changes Approved',
            message='The BAC Secretariat approved your profile changes. Your account is Approved again.',
        )
        approval_email_sent = supplier_emails.send_changes_approved(supplier, pending_changes)
    elif status == 'Approved' and not was_approved:
        Notification.objects.create(
            supplier=supplier,
            notification_type=Notification.TYPE_PROFILE_APPROVED,
            title='Vendor Profile Approved',
            message='Your vendor profile has been approved by the BAC admin.',
        )
        approval_email_sent = _send_supplier_approved_email(supplier)

    on_date = eligibility.today()
    documents = [
        supplier_documents.document_payload(doc, request, for_admin=True, on_date=on_date)
        for doc in supplier.documents.order_by('-uploaded_at', '-id')
    ]
    return JsonResponse({
        'success': True,
        'id': supplier.id,
        'status': supplier.status,
        'remarks': supplier.review_remarks,
        'documents': documents,
        'approval_email_sent': approval_email_sent,
        'email': supplier.email,
    })


def _read_document_reviews(request, supplier, payload):
    """Read the BAC's document reviews from a decision.

    ``document_reviews`` maps a document id to ``{field_checks: {field:
    {result, note}}, valid_until}``. Returns ``({id: (document, checks after
    the review, corrected valid_until)}, error_response)``. Also refuses to
    verify a document while any declared field is not marked Match; nothing
    is saved when it refuses.
    """
    raw_reviews = payload.get('document_reviews') or {}
    if not isinstance(raw_reviews, dict):
        return {}, json_error('Invalid document reviews.', 400)
    actor_name = getattr(request.auth_user, 'username', '') or ''
    now = timezone.now()
    on_date = eligibility.today()
    reviews = {}
    for document_id, raw in raw_reviews.items():
        try:
            document = supplier.documents.get(id=document_id)
        except (SupplierDocument.DoesNotExist, ValueError):
            continue
        review, problem = supplier_documents.read_review(document, raw, on_date)
        if problem:
            return {}, json_error(problem, 400)
        checks = supplier_documents.merged_checks(document, review, actor_name, now)
        reviews[document.id] = (document, checks, review['valid_until'])

    for document_id, document_status in (payload.get('document_statuses') or {}).items():
        if str(document_status).strip() != 'Verified':
            continue
        try:
            document = supplier.documents.get(id=document_id)
        except (SupplierDocument.DoesNotExist, ValueError):
            continue
        if document.verification_status == 'Verified':
            continue
        checks = reviews[document.id][1] if document.id in reviews else (document.field_checks or {})
        unmatched = supplier_documents.unmatched_fields(document, checks)
        if unmatched:
            label = document_fields.document_label(document.doc_type)
            names = ', '.join(document_fields.field_label(document.doc_type, key) for key in unmatched)
            return {}, json_error(
                f'Mark every detail of the {label} as Match before verifying it. Not yet matched: {names}.', 400)

    # Rejecting a document also follows the comparison: at least one declared
    # detail must be marked "Doesn't match". Documents uploaded before details
    # were required have nothing to compare, so they can be rejected as is.
    for document_id, document_status in (payload.get('document_statuses') or {}).items():
        if str(document_status).strip() != 'Rejected':
            continue
        try:
            document = supplier.documents.get(id=document_id)
        except (SupplierDocument.DoesNotExist, ValueError):
            continue
        if document.verification_status == 'Rejected' or not supplier_documents.checked_fields(document):
            continue
        checks = reviews[document.id][1] if document.id in reviews else (document.field_checks or {})
        if not any((check or {}).get('result') == supplier_documents.CHECK_MISMATCH for check in checks.values()):
            label = document_fields.document_label(document.doc_type)
            return {}, json_error(
                f'Compare the {label} with its details first: mark the detail that does not match '
                f'the document before rejecting it.', 400)
    return reviews, None


def _registration_decision_problem(supplier, status, payload):
    """Why the BAC cannot approve or reject this registration yet, or ''.

    A registration is decided on its documents: approving needs every required
    document verified, rejecting needs at least one document rejected (each
    after the field-by-field comparison). Counted after this request's own
    document decisions. Saving document decisions on an account that keeps its
    status is not a new decision and is not checked.
    """
    if status not in {'Approved', 'Rejected'} or supplier.status == status:
        return ''
    drafts = {str(key): str(value).strip() for key, value in (payload.get('document_statuses') or {}).items()}
    approve, reject = supplier_attention.registration_blockers(
        supplier.business_type, list(supplier.documents.all()),
        status_of=lambda document: drafts.get(str(document.id)) or document.verification_status,
    )
    return approve if status == 'Approved' else reject


SUPPLIER_HAS_OPEN_RFQS_MESSAGE = (
    'This vendor still has RFQs awaiting their response, so it cannot be deleted. '
    'Deactivate the vendor instead.'
)


@csrf_exempt
@require_http_methods(["DELETE"])
@require_auth(role='admin')
def supplier_delete(request, supplier_id: int):
    """Soft-delete a supplier: hidden from lists, matching and RFQs, never
    removed. A reason is required. Its past RFQs and quotations keep its name;
    its draft RFQs are hidden with it. Its logins can no longer sign in."""
    reason, problem = _read_reason(request)
    if problem:
        return problem
    with transaction.atomic():
        supplier = Supplier.objects.select_for_update().filter(id=supplier_id).first()
        if supplier is None:
            return json_error('Vendor not found', 404)
        if RFQ.objects.filter(supplier=supplier, status=RFQ.STATUS_SENT).exists():
            return JsonResponse({'success': False, 'blocked': True, 'message': SUPPLIER_HAS_OPEN_RFQS_MESSAGE}, status=409)
        deleted_at = timezone.now()
        drafts = list(RFQ.objects.filter(supplier=supplier, status=RFQ.STATUS_DRAFT))
        for rfq in drafts:
            rfq.soft_delete(request.auth_user, reason, when=deleted_at)
        supplier.soft_delete(request.auth_user, reason, when=deleted_at)
        audit.record(request, AuditLog.ACTION_DELETED, supplier, reason=reason, changes={
            'is_deleted': {'before': False, 'after': True},
            **({'draft_rfqs_hidden': [audit.rfq_label(rfq) for rfq in drafts]} if drafts else {}),
        })
    return JsonResponse({'success': True, 'id': supplier_id})


@csrf_exempt
@require_POST
@require_auth(role='admin')
def supplier_restore(request, supplier_id: int):
    reason = _optional_reason(request)
    with transaction.atomic():
        supplier = Supplier.all_objects.select_for_update().filter(id=supplier_id, is_deleted=True).first()
        if supplier is None:
            return json_error('Deleted vendor not found', 404)
        drafts = list(RFQ.all_objects.filter(supplier=supplier, is_deleted=True, deleted_at=supplier.deleted_at))
        previous = {'deleted_at': supplier.deleted_at, 'deleted_by': getattr(supplier.deleted_by, 'username', ''),
                    'delete_reason': supplier.delete_reason}
        for rfq in drafts:
            rfq.restore()
        supplier.restore()
        audit.record(request, AuditLog.ACTION_RESTORED, supplier, reason=reason, changes={
            'is_deleted': {'before': True, 'after': False},
            'was_deleted': previous,
            **({'draft_rfqs_restored': [audit.rfq_label(rfq) for rfq in drafts]} if drafts else {}),
        })
    return JsonResponse({'success': True, 'id': supplier_id})


@csrf_exempt
@require_POST
@require_auth(role='admin')
def supplier_deactivate(request, supplier_id: int):
    """Deactivate a supplier: it stays listed with all its history, but it
    cannot sign in, is not matched and receives no RFQs."""
    reason, problem = _read_reason(request)
    if problem:
        return problem
    with transaction.atomic():
        supplier = Supplier.objects.select_for_update().filter(id=supplier_id).first()
        if supplier is None:
            return json_error('Vendor not found', 404)
        if not supplier.is_active:
            return json_error('This vendor is already deactivated.', 409)
        supplier.is_active = False
        supplier.deactivated_at = timezone.now()
        supplier.deactivated_by = request.auth_user
        supplier.deactivation_reason = reason
        supplier.save(update_fields=['is_active', 'deactivated_at', 'deactivated_by', 'deactivation_reason', 'updated_at'])
        audit.record(request, AuditLog.ACTION_DEACTIVATED, supplier, reason=reason,
                     changes={'is_active': {'before': True, 'after': False}})
    return JsonResponse({'success': True, 'id': supplier.id, **_deactivation_payload(supplier)})


@csrf_exempt
@require_POST
@require_auth(role='admin')
def supplier_reactivate(request, supplier_id: int):
    reason, problem = _read_reason(request)
    if problem:
        return problem
    with transaction.atomic():
        supplier = Supplier.objects.select_for_update().filter(id=supplier_id).first()
        if supplier is None:
            return json_error('Vendor not found', 404)
        if supplier.is_active:
            return json_error('This vendor is already active.', 409)
        supplier.is_active = True
        supplier.deactivated_at = None
        supplier.deactivated_by = None
        supplier.deactivation_reason = ''
        supplier.save(update_fields=['is_active', 'deactivated_at', 'deactivated_by', 'deactivation_reason', 'updated_at'])
        audit.record(request, AuditLog.ACTION_REACTIVATED, supplier, reason=reason,
                     changes={'is_active': {'before': False, 'after': True}})
    return JsonResponse({'success': True, 'id': supplier.id, **_deactivation_payload(supplier)})


# ─── SUPPLIER PORTAL ENDPOINTS ──────────────────────────────────────────────────

@require_GET
@require_auth(role='supplier', owner_param='supplier_id')
def supplier_matching_opportunities(request, supplier_id):
    """Get all Purchase Requests matching supplier's registered categories."""
    try:
        supplier = Supplier.objects.get(id=supplier_id)
    except Supplier.DoesNotExist:
        return JsonResponse({'error': 'Vendor not found'}, status=404)

    if supplier.status != 'Approved' or not supplier.is_active:
        return JsonResponse({'opportunities': []})

    # Missing or expired required documents: no new opportunities (RFQs
    # already received are unaffected).
    if not eligibility.document_state(supplier)['eligible']:
        return JsonResponse({'opportunities': []})

    supplier_category_ids = set(
        SupplierCategory.objects.filter(supplier=supplier, category__is_active=True).values_list('category_id', flat=True)
    )
    if not supplier_category_ids:
        return JsonResponse({'opportunities': []})

    # Only PRs the BAC has posted, newest posting first (the supplier
    # dashboard previews the first few).
    prs = posted_prs().order_by(
        F('posted_at').desc(nulls_last=True), '-created_at', '-id'
    ).prefetch_related('line_items', 'quotations')

    matching_opportunities = []

    for pr in prs:
        # Resolve reviewed item category names to the active Category master.
        pr_category_ids = set()
        pr_categories = set()
        for item in pr.line_items.all():
            if item.category:
                category = Category.objects.filter(name=item.category, is_active=True).first()
                if category:
                    pr_category_ids.add(category.id)
                    pr_categories.add(category.name)

        if not supplier_category_ids.intersection(pr_category_ids):
            continue

        # Check if supplier already submitted quotation.
        existing_quotation = pr.quotations.filter(supplier=supplier).first()
        quotation_status = existing_quotation.status if existing_quotation else None

        matching_opportunities.append({
            'id': pr.id,
            'pr_no': pr.pr_no,
            'entity_name': pr.entity_name,
            'office_section': pr.office_section,
            'purpose': pr.purpose,
            'category': pr.category or ', '.join(pr_categories),
            'grand_total': float(pr.grand_total),
            'status': pr.status,
            'created_at': pr.created_at.isoformat(),
            'posted_at': pr.posted_at.isoformat() if pr.posted_at else None,
            'quotation_status': quotation_status,
            'items_count': pr.line_items.count(),
        })

    return JsonResponse({'opportunities': matching_opportunities})


@require_GET
@require_auth(role='supplier', owner_param='supplier_id')
def supplier_dashboard_summary(request, supplier_id):
    """Get summary data for supplier dashboard."""
    try:
        supplier = Supplier.objects.get(id=supplier_id)
    except Supplier.DoesNotExist:
        return JsonResponse({'error': 'Vendor not found'}, status=404)

    supplier_category_ids = set(
        SupplierCategory.objects.filter(supplier=supplier, category__is_active=True).values_list('category_id', flat=True)
    )

    prs = posted_prs().prefetch_related('line_items', 'quotations')

    matching_count = 0
    for pr in prs:
        pr_category_ids = set()
        for item in pr.line_items.all():
            if item.category:
                category = Category.objects.filter(name=item.category, is_active=True).first()
                if category:
                    pr_category_ids.add(category.id)

        if supplier_category_ids.intersection(pr_category_ids):
            matching_count += 1

    # A supplier's quotation is the completed RFQ they upload (see
    # supplier_rfq_response), so every count here comes from their RFQs. Drafts
    # the BAC has not sent yet are left out.
    received_rfqs = RFQ.objects.filter(supplier=supplier).exclude(status=RFQ.STATUS_DRAFT)
    answered_rfqs = received_rfqs.filter(
        status__in=[RFQ.STATUS_QUOTATION_RECEIVED, RFQ.STATUS_COMPLETED],
    ).exclude(submitted_pdf='')

    summary = {
        'company_name': supplier.company_name,
        'verification_status': supplier.status,
        'registered_categories': (supplier.goods_services or 'Not specified').split(',')[0],
        'open_opportunities': matching_count,
        'received_rfqs': received_rfqs.count(),
        'rfqs_awaiting_response': received_rfqs.filter(status=RFQ.STATUS_SENT).count(),
        'submitted_quotations': answered_rfqs.count(),
        # Uploaded, and the BAC has not marked the RFQ completed yet.
        'pending_quotations': answered_rfqs.filter(status=RFQ.STATUS_QUOTATION_RECEIVED).count(),
        'unread_notifications': Notification.objects.filter(supplier=supplier, is_read=False).count(),
    }

    # Expired and expiring documents for the renewal banner. A document whose
    # renewal is already uploaded (and waiting for the BAC) says so instead.
    state = eligibility.document_state(supplier)
    renewal_flags = [flag for flag in state['flags'] if flag['code'] in ('expired', 'expiring_soon')]
    renewed_ids = set(SupplierDocument.objects.filter(
        id__in=[flag['document_id'] for flag in renewal_flags], superseded_at__isnull=False,
    ).values_list('id', flat=True))
    summary['documents_eligible'] = state['eligible']
    summary['document_renewals'] = [
        {**flag, 'renewal_pending': flag['document_id'] in renewed_ids} for flag in renewal_flags
    ]

    return JsonResponse(summary)


@csrf_exempt
@require_http_methods(['POST'])
@require_auth(role='supplier', owner_param='supplier_id')
def quotation_attachment_upload(request, supplier_id, quotation_id):
    try:
        quotation = Quotation.objects.get(id=quotation_id, supplier_id=supplier_id)
    except Quotation.DoesNotExist:
        return JsonResponse({'error': 'Quotation not found'}, status=404)
    uploaded = request.FILES.get('file')
    if not uploaded:
        return JsonResponse({'error': 'A PDF quotation file is required'}, status=400)
    try:
        validate_upload(uploaded, UploadKind.COMPLETED_RFQ)
    except FileValidationError as exc:
        return JsonResponse({'error': exc.message}, status=400)
    filename = _save_supplier_upload(uploaded)
    before_attachment = quotation.attachment_filename
    quotation.attachment_filename = filename
    with transaction.atomic():
        quotation.save(update_fields=['attachment_filename', 'updated_at'])
        # A replaced attachment stays in storage; the entry names both files.
        audit.record(request, AuditLog.ACTION_UPDATED, quotation, changes={
            'attachment': {'before': before_attachment, 'after': filename},
        })
    return JsonResponse({'success': True, 'attachment_filename': filename,
        'attachment_url': request.build_absolute_uri(f'/uploads/{filename}')})


@csrf_exempt
@require_http_methods(['GET', 'POST'])
@require_auth(role='supplier', owner_param='supplier_id')
def supplier_quotations(request, supplier_id):
    """Get supplier's quotations or submit a new quotation."""
    try:
        supplier = Supplier.objects.get(id=supplier_id)
    except Supplier.DoesNotExist:
        return JsonResponse({'error': 'Vendor not found'}, status=404)

    if request.method == 'GET':
        quotations = Quotation.objects.filter(supplier=supplier).select_related('purchase_request')
        quotation_list = []
        for q in quotations:
            quotation_list.append({
                'id': q.id,
                'pr_no': q.purchase_request.pr_no,
                'pr_id': q.purchase_request.id,
                'quoted_amount': float(q.quoted_amount),
                'estimated_delivery_days': q.estimated_delivery_days,
                'warranty_months': q.warranty_months,
                'remarks': q.remarks,
                'attachment_filename': q.attachment_filename,
                'attachment_url': request.build_absolute_uri(f'/uploads/{q.attachment_filename}') if q.attachment_filename else '',
                'status': q.status,
                'created_at': q.created_at.isoformat(),
                'updated_at': q.updated_at.isoformat(),
            })
        return JsonResponse({'quotations': quotation_list})

    elif request.method == 'POST':
        try:
            data = json.loads(request.body)
            pr_id = data.get('purchase_request_id')
            rfq_id = data.get('rfq_id')
            quoted_amount = data.get('quoted_amount')
            estimated_delivery_days = data.get('estimated_delivery_days')
            warranty_months = data.get('warranty_months')
            remarks = data.get('remarks', '')

            if not pr_id or not quoted_amount:
                return JsonResponse({
                    'error': 'Missing required fields: purchase_request_id, quoted_amount'
                }, status=400)

            try:
                pr = PurchaseRequest.objects.get(id=pr_id)
            except PurchaseRequest.DoesNotExist:
                return JsonResponse({'error': 'Purchase Request not found'}, status=404)

            rfq = RFQ.objects.filter(id=rfq_id, supplier=supplier, purchase_request=pr, status=RFQ.STATUS_SENT).first() if rfq_id else None
            if rfq_id and not rfq:
                return JsonResponse({'error': 'RFQ not found or no longer accepting quotations'}, status=400)

            # Check if quotation already exists
            existing = Quotation.objects.filter(supplier=supplier, purchase_request=pr).first()
            if existing and existing.status != 'draft':
                return JsonResponse({
                    'error': f'Quotation already {existing.status} for this PR'
                }, status=400)

            if existing:
                # Update existing draft
                existing.quoted_amount = quoted_amount
                existing.estimated_delivery_days = estimated_delivery_days
                existing.warranty_months = warranty_months
                existing.remarks = remarks
                if rfq:
                    existing.rfq = rfq
                existing.status = 'submitted'
                existing.save()
                quotation = existing
            else:
                # Create new quotation
                quotation = Quotation.objects.create(
                    supplier=supplier,
                    purchase_request=pr,
                    rfq=rfq,
                    quoted_amount=quoted_amount,
                    estimated_delivery_days=estimated_delivery_days,
                    warranty_months=warranty_months,
                    remarks=remarks,
                    status='submitted'
                )

            if rfq:
                rfq.status = RFQ.STATUS_QUOTATION_RECEIVED
                rfq.save(update_fields=['status', 'updated_at'])

            audit.record(request, AuditLog.ACTION_SUBMITTED, quotation, changes={
                'purchase_request': audit.pr_label(pr),
                'rfq': audit.rfq_label(rfq) if rfq else '',
                'quoted_amount': quotation.quoted_amount,
                'estimated_delivery_days': quotation.estimated_delivery_days,
                'warranty_months': quotation.warranty_months,
                'remarks': quotation.remarks,
            })

            # Create notification
            Notification.objects.create(
                supplier=supplier,
                notification_type=Notification.TYPE_QUOTATION_SUBMITTED,
                title='Quotation Submitted',
                message=f'Your quotation for PR {pr.pr_no} has been submitted successfully.',
                related_pr_id=pr.id,
                related_quotation_id=quotation.id
            )
            bac_emails.quotation_submitted(quotation)

            return JsonResponse({
                'success': True,
                'quotation_id': quotation.id,
                'message': 'Quotation submitted successfully'
            }, status=201)

        except json.JSONDecodeError:
            return JsonResponse({'error': 'Invalid JSON'}, status=400)
        except Exception as e:
            return JsonResponse({'error': str(e)}, status=500)


@require_GET
@require_auth(role='supplier', owner_param='supplier_id')
def supplier_notifications(request, supplier_id):
    """Get supplier's notifications."""
    try:
        supplier = Supplier.objects.get(id=supplier_id)
    except Supplier.DoesNotExist:
        return JsonResponse({'error': 'Vendor not found'}, status=404)

    notifications = Notification.objects.filter(supplier=supplier)[:50]
    notification_list = []
    for n in notifications:
        notification_list.append({
            'id': n.id,
            'type': n.notification_type,
            'title': n.title,
            'message': n.message,
            'is_read': n.is_read,
            'related_pr_id': n.related_pr_id,
            'related_rfq_id': n.related_rfq_id,
            'created_at': n.created_at.isoformat(),
        })

    return JsonResponse({'notifications': notification_list})


@csrf_exempt
@require_POST
@require_auth(role='supplier')
def supplier_mark_notification_read(request, notification_id):
    """Mark a notification as read.

    ``notification_id`` alone doesn't carry a ``supplier_id`` for the
    ``owner_param`` check on the decorator, so ownership is verified here
    instead - a supplier may only mark their own notifications read.
    """
    try:
        notification = Notification.objects.get(id=notification_id)
    except Notification.DoesNotExist:
        return JsonResponse({'error': 'Notification not found'}, status=404)
    if notification.supplier_id != request.auth_supplier_id:
        return JsonResponse({'error': 'You do not have permission to access this notification.'}, status=403)
    notification.is_read = True
    notification.save()
    return JsonResponse({'success': True})


def _email_changes_submitted(supplier) -> bool:
    """The supplier's own changes just sent the account to Pending Review:
    confirm to the supplier and alert the BAC. Returns whether the supplier's
    confirmation went out (failures are logged, never raised)."""
    rows = supplier_changes.changes_since_last_decision(supplier)
    sent = supplier_emails.send_changes_submitted(supplier, rows)
    bac_emails.supplier_changes(supplier, rows)
    return sent


SUPPLIER_FIELDS_LOCKED_WHEN_APPROVED = ('company_name', 'tin', 'business_type')


def _locked_field_value(field, value):
    """Comparable form of a locked profile field, so a resent but unchanged
    value is not mistaken for an edit (whitespace; TIN punctuation)."""
    text = str(value or '').strip()
    if field == 'tin':
        return re.sub(r'\D', '', text)
    return text


@csrf_exempt
@require_http_methods(['GET', 'PATCH'])
@require_auth(role=('supplier', 'admin'), owner_param='supplier_id', owner_exempt_roles=('admin',))
def supplier_profile(request, supplier_id):
    """Get or update supplier profile.

    Suppliers read and edit their own profile. Admins may read any profile
    (Supplier Management review) but not edit it.
    """
    if request.method == 'PATCH' and request.auth_role != 'supplier':
        return JsonResponse({'error': 'Only the vendor can edit this profile.'}, status=403)
    try:
        supplier = Supplier.objects.get(id=supplier_id)
    except Supplier.DoesNotExist:
        return JsonResponse({'error': 'Vendor not found'}, status=404)

    if request.method == 'GET':
        on_date = eligibility.today()
        document_rows = list(supplier.documents.order_by('-uploaded_at', '-id'))
        documents = [
            supplier_documents.document_payload(doc, request, for_admin=request.auth_role == 'admin', on_date=on_date)
            for doc in document_rows
        ]
        categories = list(
            SupplierCategory.objects.filter(supplier=supplier).select_related('category').values_list('category__name', flat=True)
        )
        category_ids = list(
            SupplierCategory.objects.filter(supplier=supplier).values_list('category_id', flat=True)
        )
        payload = {
            'id': supplier.id,
            'company_name': supplier.company_name,
            'business_type': supplier.business_type,
            'business_address': supplier.business_address,
            'tin': supplier.tin,
            'contact_person': supplier.contact_person,
            'contact_phone': supplier.contact_phone,
            'nature_of_business': supplier.nature_of_business,
            'goods_services': supplier.goods_services,
            'products_services': supplier.products_services,
            'years_in_business': supplier.years_in_business,
            'email': supplier.email,
            'status': supplier.status,
            'review_remarks': supplier.review_remarks,
            'categories': categories,
            'category_ids': category_ids,
            'created_at': supplier.created_at.isoformat(),
            'documents': documents,
            'philgeps_no': supplier.philgeps_no,
            'source': supplier.source,
            **_deactivation_payload(supplier),
            # Required documents never uploaded (a supplier the BAC added
            # starts with none); the Company Profile offers an upload for each.
            'missing_documents': _missing_required_documents(supplier, documents),
            # Eligibility from the documents (expired, expiring soon, ...).
            'document_state': eligibility.document_state(supplier, on_date, document_rows),
            'document_fields': document_fields.config_payload(),
        }
        # The change log is for BAC review; suppliers don't receive it.
        if request.auth_role == 'admin':
            payload['change_log'] = supplier_changes.serialize(supplier)
        return JsonResponse(payload)

    elif request.method == 'PATCH':
        try:
            data = json.loads(request.body)
            selected_categories = None
            if 'category_ids' in data:
                category_ids = data.get('category_ids')
                if not isinstance(category_ids, list):
                    return JsonResponse({'error': 'category_ids must be a list'}, status=400)
                try:
                    normalized_ids = list(dict.fromkeys(int(category_id) for category_id in category_ids))
                except (TypeError, ValueError):
                    return JsonResponse({'error': 'Category IDs must be valid integers'}, status=400)
                selected_categories = list(Category.objects.filter(id__in=normalized_ids, is_active=True))
                if len(selected_categories) != len(normalized_ids):
                    return JsonResponse({'error': 'One or more selected categories are invalid or inactive'}, status=400)

            # Once the BAC has approved a supplier, the identity it verified
            # against the permits and BIR registration is locked. Unchanged
            # values may still be sent back (the form posts the whole profile).
            if supplier.status == 'Approved':
                changed_locked = [
                    field for field in SUPPLIER_FIELDS_LOCKED_WHEN_APPROVED
                    if field in data
                    and _locked_field_value(field, data[field]) != _locked_field_value(field, getattr(supplier, field))
                ]
                if changed_locked:
                    return JsonResponse({
                        'error': 'Company name, TIN and business type cannot be changed after BAC approval. '
                                 'Contact the BAC to update them.',
                        'locked_fields': changed_locked,
                    }, status=400)

            # Only allow updating specific fields
            allowed_fields = [
                'company_name', 'business_address', 'tin', 'contact_person',
                'contact_phone', 'email', 'nature_of_business', 'goods_services', 'products_services',
                'business_type',
            ]
            if supplier.status == 'Approved':
                # Locked after approval; checked above to be unchanged (TIN
                # punctuation aside), so a resent copy is ignored rather than
                # saved or counted as a change.
                allowed_fields = [field for field in allowed_fields if field not in SUPPLIER_FIELDS_LOCKED_WHEN_APPROVED]

            if 'products_services' in data:
                # One product or service per line (as in registration). The
                # form resends the whole profile: a list that differs only in
                # spacing is not a change.
                data['products_services'] = clean_product_lines(data['products_services'])
                if data['products_services'] == clean_product_lines(supplier.products_services):
                    del data['products_services']

            # Snapshot for the change log before anything is applied.
            before_fields = {field: getattr(supplier, field) for field in allowed_fields if field in data}
            before_status = supplier.status
            before_category_names = set(
                SupplierCategory.objects.filter(supplier=supplier).values_list('category__name', flat=True)
            )

            for field in allowed_fields:
                if field in data:
                    setattr(supplier, field, data[field])

            # Any change an approved supplier makes to their profile (a field
            # or their categories) goes back to the BAC for review, as a
            # document resubmission does: the supplier is Pending Review (no
            # opportunities) until the BAC approves again. Saving without a
            # real change keeps the account approved.
            categories_changed = selected_categories is not None and (
                {category.id for category in selected_categories}
                != set(SupplierCategory.objects.filter(supplier=supplier).values_list('category_id', flat=True))
            )
            fields_changed = [
                field for field, old in before_fields.items()
                if supplier_changes.text_value(old) != supplier_changes.text_value(getattr(supplier, field))
            ]
            if (categories_changed or fields_changed) and supplier.status == 'Approved':
                supplier.status = 'Pending Review'
            review_note = (
                'Category change sent the account back for BAC review.' if categories_changed and not fields_changed
                else 'Profile changes sent the account back for BAC review.'
            )

            with transaction.atomic():
                supplier.save()
                if selected_categories is not None:
                    selected_ids = [category.id for category in selected_categories]
                    SupplierCategory.objects.filter(supplier=supplier).exclude(category_id__in=selected_ids).delete()
                    for category in selected_categories:
                        SupplierCategory.objects.get_or_create(supplier=supplier, category=category)

                changed_at = timezone.now()
                supplier_changes.record_field_changes(
                    supplier, request, before_fields,
                    {field: getattr(supplier, field) for field in before_fields}, changed_at,
                )
                if categories_changed:
                    supplier_changes.record_category_change(
                        supplier, request, before_category_names,
                        {category.name for category in selected_categories}, changed_at,
                    )
                supplier_changes.record_status_change(
                    supplier, request, before_status, supplier.status,
                    note=review_note, changed_at=changed_at,
                )
                changes = audit.diff(before_fields, {field: getattr(supplier, field) for field in before_fields})
                changes = {field: value for field, value in changes.items()
                           if supplier_changes.text_value(value['before']) != supplier_changes.text_value(value['after'])}
                if categories_changed:
                    changes['categories'] = {
                        'before': sorted(before_category_names),
                        'after': sorted(category.name for category in selected_categories),
                    }
                if before_status != supplier.status:
                    changes['status'] = {'before': before_status, 'after': supplier.status}
                if changes:
                    audit.record(request, AuditLog.ACTION_UPDATED, supplier, changes=changes,
                                 reason=review_note if before_status != supplier.status else '')

            # After the commit: emails never describe a save that rolled back.
            review_email_sent = None
            if supplier.status == 'Pending Review' and before_status != supplier.status:
                review_email_sent = _email_changes_submitted(supplier)

            updated_categories = list(
                SupplierCategory.objects.filter(supplier=supplier).select_related('category').values_list('category__name', flat=True)
            )
            return JsonResponse({'success': True, 'review_email_sent': review_email_sent, 'supplier': {
                'id': supplier.id,
                'company_name': supplier.company_name,
                'business_type': supplier.business_type,
                'status': supplier.status,
                'business_address': supplier.business_address,
                'tin': supplier.tin,
                'contact_person': supplier.contact_person,
                'contact_phone': supplier.contact_phone,
                'nature_of_business': supplier.nature_of_business,
                'goods_services': supplier.goods_services,
                'email': supplier.email,
                'categories': updated_categories,
                'category_ids': list(SupplierCategory.objects.filter(supplier=supplier).values_list('category_id', flat=True)),
            }})

        except json.JSONDecodeError:
            return JsonResponse({'error': 'Invalid JSON'}, status=400)
        except Exception as e:
            return JsonResponse({'error': str(e)}, status=500)

@csrf_exempt
@require_POST
@require_auth(role='supplier', owner_param='supplier_id')
def supplier_resubmit_document(request, supplier_id):
    """Store a replacement or renewed supplier document for BAC verification.

    The new document carries its own declared details and starts Pending;
    the earlier one is kept and marked replaced. An Approved supplier stays
    Approved (a renewal never cancels the older verified document while it is
    still valid); only a For Compliance account goes back to Pending Review.
    """
    try:
        supplier = Supplier.objects.get(id=supplier_id)
    except Supplier.DoesNotExist:
        return JsonResponse({'error': 'Vendor not found'}, status=404)

    document_type = str(request.POST.get('doc_type') or '').strip()
    uploaded = request.FILES.get('file')
    if not document_type or not uploaded:
        return JsonResponse({'error': 'Document type and file are required'}, status=400)
    try:
        validate_upload(uploaded, UploadKind.SUPPLIER_REQUIREMENT)
    except FileValidationError as exc:
        return JsonResponse({'error': exc.message}, status=400)
    raw_details = supplier_documents.parse_details_field(request.POST.get('details'))
    if raw_details is None or isinstance(raw_details, list):
        return JsonResponse({'error': 'The document details could not be read. Please try again.'}, status=400)
    details, detail_errors = document_fields.validate_details(document_type, raw_details, eligibility.today())
    if detail_errors:
        return JsonResponse({'error': ' '.join(detail_errors.values()), 'field_errors': detail_errors}, status=400)

    filename = _save_supplier_upload(uploaded)
    previous = supplier.documents.filter(doc_type=document_type).order_by('-uploaded_at', '-id').first()
    before_status = supplier.status
    with transaction.atomic():
        document = SupplierDocument(
            supplier=supplier,
            doc_type=document_type,
            filename=filename,
            original_name=uploaded.name,
            verification_status='Pending',
        )
        supplier_documents.apply_details(document, details)
        document.save()
        # The earlier upload and its file are kept, only marked as replaced.
        superseded = []
        if document_type not in SupplierDocument.MULTI_FILE_TYPES:
            superseded = list(supplier.documents.filter(doc_type=document_type, superseded_by__isnull=True).exclude(id=document.id))
            for old in superseded:
                old.superseded_by = document
                old.superseded_at = document.uploaded_at
                old.save(update_fields=['superseded_by', 'superseded_at'])
        audit.record(request, AuditLog.ACTION_CREATED, document, changes={
            'file': uploaded.name,
            'replaces': [old.original_name or old.filename for old in superseded],
            'details': details,
        })
        # A replacement document must send the supplier account back through BAC review.
        if supplier.status == 'For Compliance':
            supplier.status = 'Pending Review'
            supplier.save(update_fields=['status'])

        changed_at = timezone.now()
        supplier_changes.record(
            supplier, request, SupplierChangeLog.EVENT_DOCUMENT, field_name=document_type,
            old_value=(previous.original_name or previous.filename) if previous else '',
            new_value=uploaded.name, changed_at=changed_at,
        )
        supplier_changes.record_status_change(
            supplier, request, before_status, supplier.status,
            note='Document resubmission sent the account back for BAC review.', changed_at=changed_at,
        )
        if before_status != supplier.status:
            audit.record(request, AuditLog.ACTION_STATUS_CHANGED, supplier,
                         reason='Document resubmission sent the account back for BAC review.',
                         changes={'status': {'before': before_status, 'after': supplier.status}})
    review_email_sent = None
    if supplier.status == 'Pending Review' and before_status != supplier.status:
        review_email_sent = _email_changes_submitted(supplier)
    return JsonResponse({
        'success': True, 'supplier_status': supplier.status, 'review_email_sent': review_email_sent,
        'document': supplier_documents.document_payload(document, request, for_admin=False, on_date=eligibility.today()),
    })


@require_GET
@require_auth()
def purchase_request_details(request, pr_id):
    """Get detailed information about a Purchase Request.

    Quotations are commercially sensitive - a supplier competing on this PR
    must never see another supplier's bid. Only an admin (BAC Secretariat)
    sees every quotation; a supplier sees only their own, and a buyer sees
    none (buyers never see supplier identities or quotations, matching the
    rest of the buyer-facing API - see api/pr_progress.py).
    """
    try:
        pr = PurchaseRequest.objects.get(id=pr_id)
    except PurchaseRequest.DoesNotExist:
        return JsonResponse({'error': 'Purchase Request not found'}, status=404)

    # A supplier sees a PR only once it is a posted opportunity, or when the
    # BAC has issued them an RFQ for it. Unposted PRs answer as not found, so
    # their existence is not revealed either.
    if request.auth_role == 'supplier':
        is_open_opportunity = posted_prs().filter(id=pr.id).exists()
        has_rfq = RFQ.objects.filter(
            purchase_request=pr, supplier_id=request.auth_supplier_id,
        ).exclude(status=RFQ.STATUS_DRAFT).exists()
        if not (is_open_opportunity or has_rfq):
            return JsonResponse({'error': 'Purchase Request not found'}, status=404)
    # An End User sees only their own PRs.
    if request.auth_role == 'buyer' and pr.submitted_by != getattr(request.auth_user, 'username', None):
        return JsonResponse({'error': 'Purchase Request not found'}, status=404)

    items = []
    for item in pr.line_items.all():
        items.append({
            'id': item.id,
            'stock_property_no': item.stock_property_no,
            'item_description': item.item_description,
            'quantity': float(item.quantity),
            'unit': item.unit,
            'unit_cost': float(item.unit_cost),
            'total_cost': float(item.total_cost),
            'category': item.category,
        })
    if request.auth_role == 'supplier':
        items = _without_item_costs(items)

    all_quotations = pr.quotations.select_related('supplier').all()
    if request.auth_role == 'admin':
        visible_quotations = all_quotations
    elif request.auth_role == 'supplier':
        visible_quotations = [q for q in all_quotations if q.supplier_id == request.auth_supplier_id]
    else:
        visible_quotations = []

    quotations = [{
        'id': q.id, 'supplier_id': q.supplier_id,
        'supplier_name': q.supplier.company_name,
        'quoted_amount': float(q.quoted_amount), 'status': q.status,
        'attachment_filename': q.attachment_filename,
        'attachment_url': request.build_absolute_uri(f'/uploads/{q.attachment_filename}') if q.attachment_filename else '',
    } for q in visible_quotations]

    return JsonResponse({
        'id': pr.id,
        'pr_no': pr.pr_no,
        'source_filename': pr.source_filename,
        'source_file_url': request.build_absolute_uri(f'/uploads/{pr.source_filename}') if pr.source_filename else '',
        'signature_confirmations': pr.signature_confirmations or [],
        'signature_check': pr.signature_check if request.auth_role == 'admin' else None,
        'entity_name': pr.entity_name,
        'fund_cluster': pr.fund_cluster,
        'office_section': pr.office_section,
        'responsibility_center_code': pr.responsibility_center_code,
        'date': pr.date.isoformat() if pr.date else '',
        'purpose': pr.purpose,
        'requested_by': pr.requested_by,
        'funds_available_by': pr.funds_available_by,
        'approved_by': pr.approved_by,
        'twg_verified_by': pr.twg_verified_by,
        'category': pr.category,
        'grand_total': float(pr.grand_total),
        'status': pr.status,
        'created_at': pr.created_at.isoformat(),
        'items': items,
        'quotations': quotations,
        # Per category group; never names suppliers. Not shown to suppliers.
        'progress': pr_progress.compute_one(pr) if request.auth_role in ('admin', 'buyer') else None,
    })


# ─── PR Item Category Assignment ─────────────────────────────────────────────

@require_GET
@require_auth(role='admin')
def pr_items_view(request, pr_id):
    """Return all line items for a given Purchase Request."""
    try:
        PurchaseRequest.objects.get(id=pr_id)
    except PurchaseRequest.DoesNotExist:
        return json_error('Purchase Request not found', 404)
    items = list(
        PurchaseRequestItem.objects
        .filter(purchase_request_id=pr_id)
        .values('id', 'item_description', 'quantity', 'unit_cost', 'total_cost',
                'unit', 'stock_property_no', 'category')
    )
    return JsonResponse(items, safe=False)


@csrf_exempt
@require_POST
@require_auth(role='admin')
def pr_items_assign_categories(request, pr_id):
    """Save the selected category for each Purchase Request item."""
    try:
        pr = PurchaseRequest.objects.get(id=pr_id)
    except PurchaseRequest.DoesNotExist:
        return json_error('Purchase Request not found', 404)

    try:
        data = json.loads(request.body.decode('utf-8'))
    except Exception:
        return json_error('Invalid JSON payload', 400)

    assignments = data.get('assignments', [])
    if not isinstance(assignments, list):
        return json_error('assignments must be a list', 400)

    old_status = pr.status
    before_categories = dict(pr.line_items.values_list('id', 'category'))

    with transaction.atomic():
        for a in assignments:
            item_id = a.get('item_id')
            category = str(a.get('category') or '').strip() or None
            if item_id:
                PurchaseRequestItem.objects.filter(
                    id=item_id, purchase_request_id=pr_id
                ).update(category=category)
        after_categories = dict(pr.line_items.values_list('id', 'category'))

        assigned_categories = list(
            PurchaseRequestItem.objects
            .filter(purchase_request_id=pr_id)
            .exclude(category__isnull=True)
            .exclude(category='')
            .values_list('category', flat=True)
            .distinct()
        )
        pr.category = ', '.join(assigned_categories) or None
        # The one rule for matched / in_review (api/pr_progress.py).
        pr.status = pr_progress.stored_status_for_items(pr.line_items.all())
        pr.save(update_fields=['category', 'status', *pr_posting.unpost_if_ineligible(pr, request)])
        changes = {
            f'item {item_id} category': {'before': before_categories.get(item_id), 'after': category}
            for item_id, category in after_categories.items()
            if (before_categories.get(item_id) or None) != (category or None)
        }
        if old_status != pr.status:
            changes['status'] = {'before': old_status, 'after': pr.status}
        if changes:
            audit.record(request, AuditLog.ACTION_UPDATED, pr, changes=changes)

    _notify_pr_status_change(pr, old_status, pr.status, is_automatic=True)

    return JsonResponse({
        'success': True, 'category': pr.category or '', 'status': pr.status,
        'posted_at': pr.posted_at, 'posted_by': pr.posted_by,
    })


@require_GET
@require_auth(role='admin')
def pr_ai_category_suggestions(request, pr_id):
    """AI-suggested categories for a PR's items, for the BAC to confirm.

    Only a suggestion: nothing is saved here. When the AI cannot help (no API
    key, network or quota trouble) the reply says so with ``available: false``
    and the BAC assigns categories manually.
    """
    try:
        pr = PurchaseRequest.objects.get(id=pr_id)
    except PurchaseRequest.DoesNotExist:
        return json_error('Purchase Request not found', 404)

    items = list(pr.line_items.order_by('id'))
    try:
        suggestions = ai_categorizer.suggest_categories(items, exclude_pr_id=pr.id)
    except ai_categorizer.AIUnavailable as exc:
        return JsonResponse({'available': False, 'message': str(exc), 'suggestions': {}})

    return JsonResponse({
        'available': True,
        'suggestions': {str(item_id): suggestion for item_id, suggestion in suggestions.items()},
    })


@require_GET
@require_auth(role='admin')
def related_categories_view(request):
    """Groups of related active categories (api/related_categories.py).

    The Assign Categories screen uses them to suggest keeping a PR's related
    items under one category, so a single RFQ covers them. Separate from the
    AI suggestions so the hint works without the AI and without waiting for it.
    """
    return JsonResponse({'groups': related_categories.related_category_groups()})


def _item_brief(item):
    return {
        'id': item.id,
        'item_description': item.item_description or '',
        'quantity': float(item.quantity or 0),
        'unit': item.unit or '',
        'unit_cost': float(item.unit_cost or 0),
        'total_cost': float(item.total_cost or 0),
        'category': item.category or '',
    }


@require_GET
@require_auth(role='admin')
def pr_supplier_match(request, pr_id):
    """Category-grouped supplier matching for a Purchase Request.

    A mixed-category PR is split into one procurement group per distinct item
    category. Each group carries its own items and its own category-matched
    suppliers; items with no category are returned separately and belong to no
    group until the BAC assigns one.

    A supplier is category-matched for a group only when it is registered under
    that group's category, is approved, and every registration compliance
    document required for its business type has been verified by BAC.
    """
    try:
        pr = PurchaseRequest.objects.get(id=pr_id)
    except PurchaseRequest.DoesNotExist:
        return json_error('Purchase Request not found', 404)

    all_items = list(PurchaseRequestItem.objects.filter(purchase_request_id=pr_id).order_by('id'))
    uncategorized = [i for i in all_items if not (i.category or '').strip()]

    # Group items by category name. Category.name is unique, so the name is a
    # stable group key; resolve the id where a Category row exists (task 25).
    grouped = {}
    for item in all_items:
        name = (item.category or '').strip()
        if not name:
            continue
        grouped.setdefault(name, []).append(item)

    category_ids = dict(
        Category.objects.filter(name__in=list(grouped)).values_list('name', 'id')
    )
    category_names = sorted(grouped)

    # Compliance profile for every approved supplier registered under any of the
    # PR's group categories - computed once, reused per group.
    candidate_ids = set(
        SupplierCategory.objects
        .filter(category__name__in=category_names, supplier__status='Approved',
                supplier__is_active=True, supplier__is_deleted=False)
        .values_list('supplier_id', flat=True)
    )
    suppliers_by_id = {
        s.id: s for s in Supplier.objects.filter(id__in=candidate_ids).prefetch_related('documents')
    }
    # One rule for every screen (api/eligibility.py): a missing or expired
    # required document excludes the supplier; expiring soon and a missing
    # validity date are only flagged.
    on_date = eligibility.today()
    compliance_by_id = {}
    for supplier in suppliers_by_id.values():
        state = eligibility.document_state(supplier, on_date, list(supplier.documents.all()))
        compliance_by_id[supplier.id] = {
            'eligible': state['eligible'],
            'missing_documents': state['missing_documents'],
            'required_documents': state['required_documents'],
            'compliance_percentage': state['compliance_percentage'],
            'document_flags': state['flags'],
            'excluded_reasons': state['reasons'],
        }

    # Advisory ranking of the eligible suppliers (never excludes anyone).
    scoring_context = supplier_scoring.build_scoring_context(
        [sid for sid, c in compliance_by_id.items() if c['eligible']],
        {name: [i.item_description for i in items] for name, items in grouped.items()},
        exclude_pr_id=pr.id,
    )

    # Which registered suppliers of each group are eligible or excluded.
    eligible_by_group, excluded_by_group = {}, {}
    for name in category_names:
        cat_supplier_ids = set(
            SupplierCategory.objects.filter(category__name=name)
            .values_list('supplier_id', flat=True)
        )
        eligible_by_group[name], excluded_by_group[name] = [], []
        for supplier_id in cat_supplier_ids:
            supplier = suppliers_by_id.get(supplier_id)
            compliance = compliance_by_id.get(supplier_id)
            if not supplier or not compliance:
                continue
            if compliance['eligible']:
                eligible_by_group[name].append(supplier)
            else:
                excluded_by_group[name].append({
                    'id': supplier.id,
                    'company_name': supplier.company_name,
                    'reasons': compliance['excluded_reasons'],
                })

    # Item-level matches (api/ai_item_matcher.py): Gemini, or keyword overlap
    # when it is unavailable. Only eligible suppliers' data is ever used.
    profiles = ai_item_matcher.supplier_profiles(
        {s.id: s for group in eligible_by_group.values() for s in group}.values(), exclude_pr_id=pr.id,
    )
    item_matching = ai_item_matcher.match_groups(
        {
            name: (grouped[name], [profiles[s.id] for s in eligible_by_group[name]])
            for name in category_names
        },
        pr_id=pr.id,
    )

    groups = []
    for name in category_names:
        group_items = grouped[name]
        item_ids = [item.id for item in group_items]
        group_match = item_matching[name]
        matched = []
        for supplier in eligible_by_group[name]:
            supplier_matches = group_match['matches'].get(supplier.id, {})
            fit = ai_item_matcher.coverage(supplier_matches, item_ids)
            matched.append({
                'id': supplier.id,
                'company_name': supplier.company_name,
                'tin': supplier.tin,
                'email': supplier.email,
                'contact_person': supplier.contact_person,
                'contact_phone': supplier.contact_phone,
                'business_address': supplier.business_address,
                'goods_services': supplier.goods_services,
                'products_services': supplier.products_services,
                'nature_of_business': supplier.nature_of_business,
                'business_type': supplier.business_type,
                'status': supplier.status,
                **supplier_scoring.score_supplier(
                    supplier, name, scoring_context, item_fit=fit, match_source=group_match['source'],
                ),
                'item_matches': [
                    {'item_id': item.id, 'item_description': item.item_description or '',
                     **supplier_matches.get(item.id, {'level': 'none', 'evidence': '', 'reason': ''})}
                    for item in group_items
                ],
                'items_covered': fit['items_covered'],
                'items_direct': fit['items_direct'],
                'items_total': fit['items_total'],
                'coverage_percentage': fit['coverage_percentage'],
                'match_source': group_match['source'],
                'category_match': True,
                'compliance_status': 'Eligible',
                **compliance_by_id[supplier.id],
            })
        matched.sort(key=supplier_scoring.rank_key)
        groups.append({
            'category': name,
            'category_id': category_ids.get(name),
            'item_count': len(group_items),
            'items': [_item_brief(i) for i in group_items],
            'suppliers': matched,
            'item_match_source': group_match['source'],
            # Approved suppliers of the category left out, with the reason.
            'excluded_suppliers': sorted(excluded_by_group[name], key=lambda row: row['company_name'].lower()),
            'eligibility_rule': 'Approved vendor with every required document verified and not expired',
        })

    return JsonResponse({
        'pr': {
            'id': pr.id,
            'pr_no': pr.pr_no,
            'entity_name': pr.entity_name,
            'office_section': pr.office_section or '',
            'date': pr.date.isoformat() if pr.date else '',
            'purpose': pr.purpose or '',
            'category': pr.category or '',
            'grand_total': float(pr.grand_total or 0),
        },
        'item_count': len(all_items),
        'category_count': len(category_names),
        'groups': groups,
        'uncategorized_items': [_item_brief(i) for i in uncategorized],
    })


@require_GET
@require_auth(role='admin')
def pr_unmatched_list(request):
    """Return existing PRs that do not yet have a supplier quotation."""
    prs = (
        PurchaseRequest.objects
        .filter(quotations__isnull=True)
        .prefetch_related('line_items')
        .order_by('-created_at')
        .distinct()
    )
    result = []
    for pr in prs:
        categories = sorted({item.category for item in pr.line_items.all() if item.category})
        result.append({
            'id': pr.id,
            'pr_no': pr.pr_no,
            'date': pr.date.isoformat() if pr.date else None,
            'entity_name': pr.entity_name,
            'office_section': pr.office_section,
            'category': pr.category or ', '.join(categories),
            'purpose': pr.purpose,
            'status': pr.status,
            'grand_total': float(pr.grand_total),
            'items_count': pr.line_items.count(),
        })
    return JsonResponse(result, safe=False)


# Supplier-facing labels for the RFQ lifecycle. Reuses the existing status
# values (draft / sent / quotation_received / completed) - no parallel system.
RFQ_STATUS_LABELS = {
    RFQ.STATUS_DRAFT: 'Draft',
    RFQ.STATUS_SENT: 'Awaiting Vendor Response',
    RFQ.STATUS_QUOTATION_RECEIVED: 'Response Submitted',
    RFQ.STATUS_COMPLETED: 'Completed',
}


def _pr_rfq_progress_status(sent, received):
    """PR-level RFQ progress derived from issued vs. responded counts."""
    if sent <= 0:
        return 'no_rfqs'
    if received <= 0:
        return 'awaiting_responses'
    if received < sent:
        return 'responses_in_progress'
    return 'all_responses_received'


def _without_item_costs(items):
    """Strip per-item estimated costs before line items reach a supplier.

    A supplier is shown only the ABC (Approved Budget for the Contract) for
    the whole procurement, never the end user's estimated unit or total cost
    for each item.
    """
    return [{k: v for k, v in item.items() if k not in ('unit_cost', 'total_cost')} for item in items]


def _rfq_payload(rfq, request):
    pr = rfq.purchase_request
    # This RFQ's own items - the category group it covers, not the whole PR.
    # Legacy RFQs with no linked items fall back to every PR item.
    linked = list(
        rfq.rfq_items.select_related('purchase_request_item').order_by('purchase_request_item_id')
    )
    source_items = [li.purchase_request_item for li in linked] if linked else list(pr.line_items.all())
    items = [{
        'id': item.id,
        'item_description': item.item_description,
        'quantity': float(item.quantity),
        'unit': item.unit or '',
        'unit_cost': float(item.unit_cost or 0),
        'total_cost': float(item.total_cost or 0),
        'category': item.category or '',
    } for item in source_items]
    if getattr(request, 'auth_role', None) == 'supplier':
        items = _without_item_costs(items)
    pdf_url = ''
    if rfq.pdf_file:
        pdf_url = request.build_absolute_uri(f'/uploads/{rfq.pdf_file}')
    submitted_pdf_url = ''
    submitted_filename = ''
    if rfq.submitted_pdf:
        submitted_pdf_url = request.build_absolute_uri(f'/uploads/{rfq.submitted_pdf}')
        # Stored as "<uuid hex>_<original name>" - show the supplier's own name.
        stored_name = Path(rfq.submitted_pdf).name
        submitted_filename = re.sub(r'^[0-9a-f]{32}_', '', stored_name) or stored_name
    abc_value = _rfq_abc(rfq)
    payload = {
        'id': rfq.id,
        'rfq_no': rfq.rfq_no or '',
        'status': rfq.status,
        'status_label': RFQ_STATUS_LABELS.get(rfq.status, rfq.get_status_display()),
        'selection_type': rfq.selection_type,
        'selection_type_label': rfq.get_selection_type_display(),
        # The procurement category group this RFQ serves.
        'category': rfq.category.name if rfq.category_id else (rfq.purchase_request.category or ''),
        'category_id': rfq.category_id,
        'item_count': len(items),
        'subject': rfq.subject,
        'message': rfq.message,
        'abc': abc_value,
        # The RFQ number is the quotation number - RFQ-<PR No>:NN, counted per
        # PR across registered and manual RFQs (see _rfq_number). Blank
        # until the RFQ is issued.
        'quotation_no': rfq.rfq_no or '',
        'mode_of_procurement': normalize_procurement_mode(rfq.mode_of_procurement),
        'quotation_basis': rfq.quotation_basis or RFQ.QUOTATION_BASIS_LOT,
        'additional_notes': rfq.additional_notes,
        'pdf_file': rfq.pdf_file,
        'pdf_url': pdf_url,
        # Generated RFQ (BAC -> supplier); alias kept for clarity in new UI.
        'generated_pdf_url': pdf_url,
        # Completed RFQ uploaded by the supplier.
        'submitted_pdf_url': submitted_pdf_url,
        'submitted_filename': submitted_filename,
        'submitted_at': rfq.submitted_at.isoformat() if rfq.submitted_at else None,
        'has_response': bool(rfq.submitted_pdf),
        'created_at': rfq.created_at.isoformat(),
        'sent_at': rfq.sent_at.isoformat() if rfq.sent_at else None,
        'delivery_method': rfq.delivery_method,
        'is_manual': rfq.is_manual,
        'supplier_type': 'manual' if rfq.is_manual else 'registered',
        'supplier_name': rfq.supplier_display_name,
        'manual_supplier_name': rfq.manual_supplier_name,
        'created_by': rfq.created_by.username if rfq.created_by_id else '',
        'purchase_request': {
            'id': pr.id,
            'pr_no': pr.pr_no,
            'date': pr.date.isoformat() if pr.date else '',
            'entity_name': pr.entity_name,
            'office_section': pr.office_section or '',
            'purpose': pr.purpose or '',
            'category': pr.category or '',
            'items': items,
        },
        'supplier': {
            'id': rfq.supplier.id,
            'company_name': rfq.supplier.company_name,
            'business_address': rfq.supplier.business_address,
            'tin': rfq.supplier.tin,
            'contact_person': rfq.supplier.contact_person,
            'contact_phone': rfq.supplier.contact_phone,
            'email': rfq.supplier.email,
        } if rfq.supplier_id else {
            'id': None,
            'company_name': rfq.manual_supplier_name,
            'business_address': '', 'tin': '', 'contact_person': '',
            'contact_phone': '', 'email': '',
        },
    }
    # The BAC's contract-splitting justification is an internal audit record:
    # shown on the RFQ to the BAC, never sent to the supplier.
    if getattr(request, 'auth_role', None) != 'supplier':
        payload['splitting_review'] = {
            'justification': rfq.splitting_justification,
            'justified_by': rfq.splitting_justified_by_username,
            'justified_at': rfq.splitting_justified_at.isoformat() if rfq.splitting_justified_at else None,
            'check': rfq.splitting_check or {},
        } if rfq.splitting_justification else None
    return payload


def _rfq_number(pr, lock=False):
    """Next ``RFQ-<PR No>:NN`` number for ``pr``.

    ``NN`` counts the RFQs issued from this specific Purchase Request (01, 02,
    ...), shared by registered-supplier and manual / unregistered-supplier RFQs,
    so the third RFQ sent for PR ``2026-11-0005`` is ``RFQ-2026-11-0005:03``.
    The next value follows the highest number already issued for the PR (scan
    of existing ``rfq_no`` values), so a deleted RFQ never causes a collision.
    This number is also what prints on the RFQ as the Quotation No.
    """
    pr_label = (pr.pr_no or f'PR-{pr.id}').strip()
    prefix = f'RFQ-{pr_label}:'
    if lock:
        # Advisory-lock row (see next_pr_number) serialises concurrent issuance.
        PRNumberSequence.objects.get_or_create(key='rfq')
        PRNumberSequence.objects.select_for_update().filter(key='rfq').first()

    highest = 0
    # Deleted RFQs included: their numbers are never reused.
    for value in RFQ.all_objects.filter(rfq_no__startswith=prefix).values_list('rfq_no', flat=True):
        suffix = value[len(prefix):]
        if suffix.isdigit():
            highest = max(highest, int(suffix))
    return f'{prefix}{highest + 1:02d}'


@require_GET
@require_auth(role='admin')
def procurement_modes_view(request):
    """Suggested procurement modes offered on the RFQ preparation form.

    These populate the field's autocomplete list; an admin may also type a mode
    that is not listed here.
    """
    return JsonResponse({'modes': procurement_mode_choices()})


def _format_peso(amount) -> str:
    return f"₱{float(amount or 0):,.2f}"


def _issue_checks(request, pr, category, mode, payload):
    """Mode/ABC and splitting checks for issuing an RFQ (never for drafts).

    Returns ``(error_response, record)``. ``error_response`` is set when the
    RFQ must not be issued as requested: the ABC is above the mode's ceiling
    (400), or possible splitting needs a justification (409, with the related
    PRs so the BAC can see why). Otherwise ``record(rfq)`` stores any
    justification on the RFQ and returns the fields it set.
    """
    ceiling_error = procurement_checks.check_abc_ceiling(mode, pr.grand_total)
    if ceiling_error:
        return JsonResponse(ceiling_error, status=400), None

    check = procurement_checks.find_possible_splitting(pr, category, mode)
    if not check:
        return None, lambda rfq: []
    text = str(payload.get('splitting_justification') or '')
    if not text.strip():
        return JsonResponse(procurement_checks.splitting_error(check), status=409), None
    problem = procurement_checks.justification_problem(text)
    if problem:
        return JsonResponse(procurement_checks.splitting_error(check, problem), status=409), None
    return None, lambda rfq: procurement_checks.record_justification(rfq, request, text, check)


def _pr_abc(pr) -> str:
    """The ABC every RFQ for this PR carries: the PR's full grand total.

    Never a category / RFQItem / supplier subtotal - a category-group RFQ still
    prints every PR item, and its ABC is the whole PR's approved budget.
    """
    return _format_peso(pr.grand_total)


def _rfq_abc(rfq) -> str:
    """ABC to show for an RFQ.

    A draft always tracks the PR grand total (so a stale value saved before
    this rule, or before a PR edit, never shows). An issued RFQ keeps the ABC
    it was issued with; historical records are not rewritten.
    """
    if rfq.status == RFQ.STATUS_DRAFT:
        return _pr_abc(rfq.purchase_request)
    return rfq.abc or _pr_abc(rfq.purchase_request)


def _resolve_rfq_group(pr, payload):
    """Resolve the procurement category group an RFQ request targets.

    Returns ``(category, items, error_response)``:
      * ``category``  - the ``Category`` row the group belongs to
      * ``items``     - the PR's ``PurchaseRequestItem`` rows in that category
                        (optionally narrowed to a validated ``item_ids`` subset)
      * ``error_response`` - a ``JsonResponse`` to return instead, or ``None``

    Enforces item/category consistency (task 15/16/37): every returned item
    belongs to this PR and to the requested category.
    """
    pr_items = list(pr.line_items.all())
    distinct = sorted({(i.category or '').strip() for i in pr_items if (i.category or '').strip()})

    name = str(payload.get('category') or payload.get('category_name') or '').strip()
    if not name:
        if len(distinct) == 1:
            # A single-category PR needs no explicit group.
            name = distinct[0]
        elif not distinct:
            # Legacy / not-yet-categorised PR: no grouping possible - the RFQ
            # covers every item, exactly as before category grouping existed.
            return None, list(pr_items), None
        else:
            return None, None, json_error(
                'This Purchase Request spans multiple procurement categories - select the category group for this RFQ.',
                400,
            )

    category = Category.objects.filter(name=name).first()
    if category is None:
        return None, None, json_error(f'Unknown procurement category "{name}".', 400)

    group_items = [i for i in pr_items if (i.category or '').strip() == name]
    if not group_items:
        return None, None, json_error('No items on this Purchase Request belong to that category.', 400)

    raw_ids = payload.get('item_ids')
    if raw_ids:
        try:
            wanted = {int(x) for x in raw_ids}
        except (TypeError, ValueError):
            return None, None, json_error('item_ids must be a list of item IDs.', 400)
        group_ids = {i.id for i in group_items}
        if not wanted.issubset(group_ids):
            return None, None, json_error(
                'One or more selected items do not belong to this Purchase Request and category.', 400
            )
        group_items = [i for i in group_items if i.id in wanted]

    return category, group_items, None


def _sync_rfq_items(rfq, items, request=None):
    """Make ``rfq.rfq_items`` exactly the given PurchaseRequestItem set.

    ``RFQItem`` rows are only the RFQ's current item list (a join table), so a
    removed one is deleted - and, for an existing RFQ, the before/after item
    list is written to the audit log."""
    wanted_ids = {i.id for i in items}
    existing_ids = set(
        rfq.rfq_items.values_list('purchase_request_item_id', flat=True)
    )
    to_add = wanted_ids - existing_ids
    to_remove = existing_ids - wanted_ids
    if request is not None and existing_ids and (to_add or to_remove):
        audit.record(request, AuditLog.ACTION_UPDATED, rfq, changes={
            'items': {'before': sorted(existing_ids), 'after': sorted(wanted_ids)},
        })
    if to_remove:
        rfq.rfq_items.filter(purchase_request_item_id__in=to_remove).delete()
    if to_add:
        RFQItem.objects.bulk_create(
            [RFQItem(rfq=rfq, purchase_request_item_id=item_id) for item_id in to_add],
            ignore_conflicts=True,
        )


@csrf_exempt
@require_http_methods(['GET', 'POST', 'PATCH'])
@require_auth(role='admin')
def admin_rfq(request, pr_id):
    try:
        pr = PurchaseRequest.objects.prefetch_related('line_items').get(id=pr_id)
    except PurchaseRequest.DoesNotExist:
        return json_error('Purchase Request not found', 404)

    if request.method == 'GET':
        rfqs = (
            RFQ.objects.filter(purchase_request=pr)
            .select_related('supplier', 'category')
            .prefetch_related('rfq_items__purchase_request_item')
        )
        return JsonResponse({'rfqs': [_rfq_payload(rfq, request) for rfq in rfqs]})

    try:
        payload = json.loads(request.body.decode('utf-8'))
    except (TypeError, json.JSONDecodeError):
        return json_error('Invalid JSON payload', 400)

    supplier_id = payload.get('supplier_id')
    try:
        supplier = Supplier.objects.get(id=supplier_id)
    except (Supplier.DoesNotExist, TypeError, ValueError):
        return json_error('Vendor not found', 404)

    # Mandatory supplier restriction - enforced for BOTH the normal path and a
    # manual BAC selection. Manual selection only ever bypasses the CATEGORY
    # match requirement, never the approval/active-status rule.
    if not supplier.is_active:
        return json_error('This vendor is deactivated and cannot receive RFQs.', 400)
    if supplier.status != 'Approved':
        return json_error('Vendor is not eligible because the vendor is not approved.', 400)

    # A manual BAC selection is a deliberate override recorded for audit. The
    # whole endpoint is admin-only (see decorator), so no separate check is
    # needed here beyond identifying the selection type.
    is_manual_selection = (
        str(payload.get('selection_type') or '').strip() == RFQ.SELECTION_MANUAL_BAC
        or bool(payload.get('manual_selection'))
    )

    # Resolve the procurement category group this RFQ serves and the exact PR
    # items it covers. Every RFQ now belongs to one category group and contains
    # ONLY that group's items - never the whole PR (task 14/15).
    group_category, group_items, category_error = _resolve_rfq_group(pr, payload)
    if category_error:
        return category_error

    supplier_category_names = set(SupplierCategory.objects.filter(
        supplier=supplier, category__is_active=True
    ).values_list('category__name', flat=True))

    if is_manual_selection:
        selection_type = RFQ.SELECTION_MANUAL_BAC
    else:
        selection_type = RFQ.SELECTION_CATEGORY_MATCH
        if group_category is not None:
            eligible = group_category.name in supplier_category_names
        else:
            # Legacy uncategorised PR: fall back to the PR-level category.
            pr_names = {(i.category or '').strip() for i in pr.line_items.all() if (i.category or '').strip()}
            if pr.category:
                pr_names.add(pr.category)
            eligible = bool(pr_names & supplier_category_names)
        if not eligible:
            return json_error(
                'Vendor is not eligible for this procurement category - it is not category-matched. '
                'Use a manual BAC selection to proceed with a vendor outside the category.',
                400,
            )

    rfq_id = payload.get('rfq_id')
    rfq = RFQ.objects.filter(id=rfq_id, purchase_request=pr).first() if rfq_id else None
    if rfq and rfq.supplier_id != supplier.id:
        return json_error('RFQ does not belong to the selected vendor.', 400)
    if rfq and rfq.category_id and group_category is not None and rfq.category_id != group_category.id:
        return json_error('RFQ belongs to a different procurement category group.', 400)

    # Prevent duplicate RFQs for the same supplier + category group on the same
    # PR. A still-draft RFQ for that group is reused; an issued one blocks a new
    # request. A supplier may still receive a separate RFQ for another group.
    if not rfq:
        existing_for_group = (
            RFQ.objects.filter(purchase_request=pr, supplier=supplier, category=group_category)
            .order_by('-created_at').first()
        )
        if existing_for_group and existing_for_group.status != RFQ.STATUS_DRAFT:
            return json_error(
                'An RFQ for this vendor and procurement category has already been issued for this Purchase Request.',
                409,
            )
        rfq = existing_for_group

    # A new RFQ, or sending a draft, needs every required document verified
    # and unexpired - manual BAC selections included. RFQs already sent are
    # never checked, so expiry does not touch them.
    if rfq is None or (rfq.status == RFQ.STATUS_DRAFT and payload.get('send')):
        state = eligibility.document_state(supplier)
        if not state['eligible']:
            return JsonResponse({'success': False, 'message': eligibility.ineligible_message(state),
                                 'error': eligibility.ineligible_message(state), 'reasons': state['reasons']},
                                status=400)

    # The email itself is written by _rfq_email_content when the RFQ is sent;
    # a draft only carries a working subject.
    default_subject = f"Request for Quotation - PR {pr.pr_no or pr.id}"

    valid_quotation_bases = {choice[0] for choice in RFQ.QUOTATION_BASIS_CHOICES}

    def _resolve_quotation_basis(raw, fallback):
        candidate = str(raw or '').strip().upper()
        return candidate if candidate in valid_quotation_bases else fallback

    should_send = bool(payload.get('send'))
    generate_pdf = bool(payload.get('generate_pdf') or payload.get('preview'))

    # Mode of Procurement - admin-entered. The configured list
    # (api/rfq/procurement_modes.py) drives the suggestions offered on the form,
    # but the admin may also type a mode that is not on the list. Never inferred
    # from the PR and kept independent of the PR category.
    if 'mode_of_procurement' in payload:
        mode_of_procurement = normalize_procurement_mode(payload.get('mode_of_procurement'))
        if len(mode_of_procurement) > 200:
            return json_error('Mode of procurement must be 200 characters or fewer.', 400)
    else:
        mode_of_procurement = normalize_procurement_mode(rfq.mode_of_procurement if rfq else '')

    if (generate_pdf or should_send) and not mode_of_procurement:
        return json_error('Please enter a mode of procurement.', 400)

    # The ABC is always the PR's full grand total - never the category group's
    # subtotal, and never a client-supplied value (any payload 'abc' is ignored).
    pr_abc = _pr_abc(pr)

    rfq_created = rfq is None
    rfq_before = None if rfq_created else _rfq_audit_values(rfq)
    if not rfq:
        with transaction.atomic():
            rfq = RFQ.objects.create(
                rfq_no=None,  # assigned only when the RFQ is issued (see below)
                purchase_request=pr,
                supplier=supplier,
                category=group_category,
                created_by=request.auth_user,
                subject=default_subject,
                message='',
                abc=pr_abc,
                additional_notes=str(payload.get('additional_notes') or '').strip(),
                mode_of_procurement=mode_of_procurement,
                quotation_basis=_resolve_quotation_basis(payload.get('quotation_basis'), RFQ.QUOTATION_BASIS_LOT),
                selection_type=selection_type,
            )
            _sync_rfq_items(rfq, group_items)
            audit.record(request, AuditLog.ACTION_CREATED, rfq, changes={
                **_rfq_audit_values(rfq), 'purchase_request': audit.pr_label(pr),
            })
    else:
        # A draft re-syncs to the current PR grand total (this is also the value
        # persisted when it is issued below). An already-issued RFQ keeps its
        # historical ABC.
        if rfq.status == RFQ.STATUS_DRAFT or not rfq.abc:
            rfq.abc = pr_abc
        rfq.mode_of_procurement = mode_of_procurement
        rfq.quotation_basis = _resolve_quotation_basis(payload.get('quotation_basis'), rfq.quotation_basis or RFQ.QUOTATION_BASIS_LOT)
        rfq.additional_notes = str(payload.get('additional_notes') or rfq.additional_notes).strip()
        rfq.created_by = rfq.created_by or request.auth_user
        if not rfq.category_id:
            rfq.category = group_category
        # Keep the audit designation in sync when the caller restates it, but
        # never silently downgrade a recorded manual override to a category
        # match on an edit that omits the flag.
        if is_manual_selection or 'selection_type' in payload or 'manual_selection' in payload:
            rfq.selection_type = selection_type
        if not rfq.rfq_items.exists():
            _sync_rfq_items(rfq, group_items, request=request)
        if request.method == 'PATCH':
            rfq.save(update_fields=['subject', 'message', 'abc', 'additional_notes', 'mode_of_procurement', 'quotation_basis', 'selection_type', 'category', 'created_by', 'updated_at'])

    # Mode/ABC ceiling and contract-splitting checks apply only when issuing.
    justification_fields = []
    if should_send:
        issue_error, record_issue_checks = _issue_checks(request, pr, group_category, mode_of_procurement, payload)
        if issue_error:
            return issue_error
        justification_fields = record_issue_checks(rfq)

    # Defer the RFQ / Quotation number until the RFQ is actually issued - a
    # preview or a saved draft never consumes a number (task 12/18).
    if should_send and not rfq.rfq_no:
        rfq.rfq_no = _rfq_number(pr, lock=True)
        rfq.save(update_fields=['rfq_no', 'updated_at'])

    if generate_pdf:
        try:
            file_url, _ = generate_rfq_pdf(rfq)
            rfq.pdf_file = file_url.replace('/uploads/', '').lstrip('/')
        except ValueError:
            return json_error('RFQ PDF generation failed. Please verify the PR data and try again.', 500)
        rfq.save(update_fields=['pdf_file', 'updated_at'])
        audit.record(request, AuditLog.ACTION_GENERATED, rfq, changes={'pdf_file': rfq.pdf_file})

    if should_send:
        if not supplier.email or '@' not in supplier.email:
            return json_error("RFQ could not be sent. Please verify the vendor's email address and email configuration.", 400)

        # Written from the RFQ's own details now that its number exists, and
        # kept on the RFQ as the record of what the supplier received.
        rfq.subject, rfq.message = _rfq_email_content(rfq, pr, supplier)
        email = EmailMessage(
            subject=rfq.subject,
            body=rfq.message,
            from_email=settings.DEFAULT_FROM_EMAIL,
            to=[supplier.email],
        )
        if rfq.pdf_file:
            pdf_path = UPLOADS_DIR / rfq.pdf_file
            if file_store.pull(pdf_path):
                email.attach_file(pdf_path, mimetype='application/pdf')
        try:
            send_with_retry(email)
        except Exception:
            logger.exception('Failed to send RFQ %s to vendor', rfq.rfq_no or rfq.id)
            return json_error("RFQ could not be sent. Please verify the vendor's email address and email configuration.", 502)

        rfq.status = RFQ.STATUS_SENT
        rfq.sent_at = timezone.now()
        rfq.save(update_fields=['status', 'sent_at', 'subject', 'message', 'mode_of_procurement', 'quotation_basis', 'abc', 'additional_notes', 'selection_type', 'category', 'pdf_file', 'updated_at', *justification_fields])
        audit.record(request, AuditLog.ACTION_SENT, rfq, reason=rfq.splitting_justification or '', changes={
            'status': {'before': RFQ.STATUS_DRAFT, 'after': RFQ.STATUS_SENT},
            'rfq_no': rfq.rfq_no, 'sent_to': supplier.email,
            **({'possible_splitting_justified': True} if rfq.splitting_justification else {}),
        })
        Notification.objects.create(
            supplier=supplier,
            notification_type=Notification.TYPE_RFQ_RECEIVED,
            title='New Request for Quotation',
            message=(
                f'RFQ {rfq.rfq_no} for PR {pr.pr_no or pr.id} is ready. Download it, '
                'complete and sign the document, then upload the completed RFQ.'
            ),
            related_pr_id=pr.id,
            related_rfq_id=rfq.id,
        )
    else:
        rfq.save(update_fields=['subject', 'message', 'mode_of_procurement', 'quotation_basis', 'abc', 'additional_notes', 'selection_type', 'category', 'pdf_file', 'updated_at'])

    if rfq_before is not None:
        changes = audit.diff(rfq_before, _rfq_audit_values(rfq))
        if changes:
            audit.record(request, AuditLog.ACTION_UPDATED, rfq, changes=changes)

    return JsonResponse(_rfq_payload(rfq, request), status=201 if rfq_created else 200)


def _rfq_audit_values(rfq):
    """The RFQ fields the BAC edits, as recorded in the audit log."""
    return {
        'supplier': rfq.supplier_display_name,
        'category': rfq.category.name if rfq.category_id else '',
        'mode_of_procurement': rfq.mode_of_procurement,
        'quotation_basis': rfq.quotation_basis,
        'selection_type': rfq.selection_type,
        'abc': rfq.abc,
        'additional_notes': rfq.additional_notes,
    }


def _rfq_delete_blocker(rfq):
    if rfq.status != RFQ.STATUS_DRAFT or rfq.sent_at or rfq.rfq_no:
        return 'Only draft RFQs can be deleted. This RFQ was already sent to the vendor.'
    return ''


@csrf_exempt
@require_http_methods(['DELETE'])
@require_auth(role='admin')
def rfq_delete(request, rfq_id):
    """Soft-delete a draft RFQ (never one that was sent). A reason is required."""
    reason, problem = _read_reason(request)
    if problem:
        return problem
    with transaction.atomic():
        rfq = RFQ.objects.select_for_update().filter(id=rfq_id).first()
        if rfq is None:
            return json_error('RFQ not found', 404)
        blocker = _rfq_delete_blocker(rfq)
        if blocker:
            return JsonResponse({'success': False, 'blocked': True, 'message': blocker}, status=409)
        rfq.soft_delete(request.auth_user, reason)
        audit.record(request, AuditLog.ACTION_DELETED, rfq, reason=reason, changes={
            'is_deleted': {'before': False, 'after': True},
            'purchase_request': audit.pr_label(rfq.purchase_request),
            'supplier': rfq.supplier_display_name,
        })
    return JsonResponse({'success': True, 'id': rfq.id})


@csrf_exempt
@require_POST
@require_auth(role='admin')
def rfq_restore(request, rfq_id):
    reason = _optional_reason(request)
    with transaction.atomic():
        rfq = RFQ.all_objects.select_for_update().filter(id=rfq_id, is_deleted=True).first()
        if rfq is None:
            return json_error('Deleted RFQ not found', 404)
        if rfq.purchase_request.is_deleted:
            return json_error('Restore its Purchase Request first; this RFQ comes back with it.', 409)
        if rfq.supplier_id and rfq.supplier.is_deleted:
            return json_error('Restore its vendor first; this RFQ comes back with it.', 409)
        previous = {'deleted_at': rfq.deleted_at, 'deleted_by': getattr(rfq.deleted_by, 'username', ''),
                    'delete_reason': rfq.delete_reason}
        rfq.restore()
        audit.record(request, AuditLog.ACTION_RESTORED, rfq, reason=reason, changes={
            'is_deleted': {'before': True, 'after': False}, 'was_deleted': previous,
        })
    return JsonResponse({'success': True, 'id': rfq.id})


def _rfq_email_content(rfq, pr, supplier):
    """Subject and body of the email that issues ``rfq`` to ``supplier``.

    Built from the RFQ itself (number, PR, category, items, mode, basis and
    the BAC's additional notes) so it always matches the attached PDF, and
    it tells the supplier exactly how to respond through eProcure.
    """
    pr_label = pr.pr_no or pr.id
    category = rfq.category.name if rfq.category_id else (pr.category or '')
    item_count = rfq.rfq_items.count()
    subject = f'Request for Quotation {rfq.rfq_no} - PR {pr_label}' + (f' ({category})' if category else '')
    if rfq.quotation_basis == RFQ.QUOTATION_BASIS_LINE:
        basis = 'Per line item - you may quote for one or more of the items'
    else:
        basis = 'By lot - quote for every item listed, or the quotation may be disqualified'

    lines = [
        f'Good day, {supplier.contact_person or supplier.company_name}.',
        '',
        f'The BAC Secretariat of {pr.entity_name} invites {supplier.company_name} to submit a quotation '
        'for the items in the attached Request for Quotation (RFQ).',
        '',
        f'RFQ No.: {rfq.rfq_no}',
        f'PR No.: {pr_label}',
    ]
    if category:
        lines.append(f'Category: {category}')
    lines += [
        f'Items: {item_count}',
        f'Mode of procurement: {rfq.mode_of_procurement or "-"}',
        f'Quotation basis: {basis}',
    ]
    notes = (rfq.additional_notes or '').strip()
    if notes:
        lines += ['', 'Notes from the BAC Secretariat:', notes]
    lines += [
        '',
        'How to respond',
        '  1. Open the attached RFQ PDF and print it.',
        '  2. Fill in the brand/model, unit prices, totals and your contact details, then sign it.',
        '  3. Scan the completed RFQ as a single PDF.',
        f'  4. Sign in at {settings.FRONTEND_ORIGIN}/login, open RFQs, select {rfq.rfq_no}, '
        'and upload the PDF under "Completed RFQ Submission".',
        '',
        'If anything in the RFQ is unclear, please contact the BAC Secretariat before submitting.',
        '',
        'This is an automated notification from eProcure. Please do not reply to this email.',
    ]
    return subject, '\n'.join(lines)


# ─── Manual / unregistered supplier RFQs ───────────────────────────────────────
# A BAC Secretariat member issues an RFQ to a supplier that is NOT registered in
# eProcure. No Supplier / SupplierCategory / account is ever created - the name
# is internal metadata only and never reaches the generated PDF. The RFQ number
# (RFQ-<PR No>:NN, also printed as the Quotation No.) comes from the same per-PR
# count registered-supplier RFQs use, so the two never collide.

def _manual_rfq_defaults(pr, manual_name):
    subject = f"Request for Quotation - PR {pr.pr_no or pr.id}"
    message = (
        "Greetings.\n\n"
        f"The {pr.entity_name} is requesting a quotation for the items/services specified in Purchase "
        f"Request {pr.pr_no or pr.id}. Please provide your quotation based on the specifications and "
        "quantities indicated.\n\nThank you.\n\nRegards,\nBAC Secretariat"
    )
    return subject, message


@csrf_exempt
@require_POST
@require_auth(role='admin')
def manual_rfq_create(request, pr_id):
    """Create (and issue) a manual RFQ for an unregistered supplier.

    ``POST /api/pr/<pr_id>/manual-rfq/``  body:
        { "manual_supplier_name": "Juan's Aircon Services",
          "mode_of_procurement": "...", "quotation_basis": "LOT",
          "subject": "...", "message": "...", "additional_notes": "...",
          "force_new": false }

    Re-posting the same supplier name for the same PR returns the existing RFQ
    (same quotation number) unless ``force_new`` is true.
    """
    try:
        pr = PurchaseRequest.objects.prefetch_related('line_items').get(id=pr_id)
    except PurchaseRequest.DoesNotExist:
        return json_error('Purchase Request not found', 404)

    try:
        payload = json.loads(request.body.decode('utf-8'))
    except (TypeError, json.JSONDecodeError):
        return json_error('Invalid JSON payload', 400)

    manual_name = normalize_text(payload.get('manual_supplier_name') or payload.get('supplier_name') or '')
    if not manual_name:
        return json_error('Enter the vendor / company name.', 400)
    if len(manual_name) > 255:
        return json_error('Vendor / company name is too long.', 400)

    # The manual RFQ serves one procurement category group, exactly like a
    # registered-supplier RFQ, and contains only that group's items.
    group_category, group_items, category_error = _resolve_rfq_group(pr, payload)
    if category_error:
        return category_error

    force_new = bool(payload.get('force_new'))
    if not force_new:
        existing = (
            RFQ.objects.filter(
                purchase_request=pr,
                delivery_method=RFQ.DELIVERY_MANUAL,
                manual_supplier_name__iexact=manual_name,
                category=group_category,
            )
            .order_by('-created_at')
            .first()
        )
        if existing is not None:
            return JsonResponse({**_rfq_payload(existing, request), 'existing': True}, status=200)

    valid_quotation_bases = {choice[0] for choice in RFQ.QUOTATION_BASIS_CHOICES}
    quotation_basis = str(payload.get('quotation_basis') or RFQ.QUOTATION_BASIS_LOT).strip().upper()
    if quotation_basis not in valid_quotation_bases:
        quotation_basis = RFQ.QUOTATION_BASIS_LOT

    mode_of_procurement = normalize_procurement_mode(payload.get('mode_of_procurement'))
    if not mode_of_procurement:
        return json_error('Please enter a mode of procurement.', 400)
    if len(mode_of_procurement) > 200:
        return json_error('Mode of procurement must be 200 characters or fewer.', 400)

    # A manual RFQ is issued on creation, so the issue checks run now.
    issue_error, record_issue_checks = _issue_checks(request, pr, group_category, mode_of_procurement, payload)
    if issue_error:
        return issue_error

    subject_default, message_default = _manual_rfq_defaults(pr, manual_name)
    # Same rule as registered-supplier RFQs: the PR's full grand total.
    abc_value = _pr_abc(pr)
    issuer = request.auth_user

    try:
        with transaction.atomic():
            rfq = RFQ.objects.create(
                rfq_no=_rfq_number(pr, lock=True),
                purchase_request=pr,
                supplier=None,
                category=group_category,
                manual_supplier_name=manual_name,
                delivery_method=RFQ.DELIVERY_MANUAL,
                selection_type=RFQ.SELECTION_MANUAL_BAC,
                created_by=issuer,
                subject=str(payload.get('subject') or subject_default).strip(),
                message=str(payload.get('message') or message_default).strip(),
                abc=abc_value,
                additional_notes=str(payload.get('additional_notes') or '').strip(),
                mode_of_procurement=mode_of_procurement,
                quotation_basis=quotation_basis,
                status=RFQ.STATUS_SENT,
                sent_at=timezone.now(),
            )
            _sync_rfq_items(rfq, group_items)
            justification_fields = record_issue_checks(rfq)
            try:
                file_url, _ = generate_rfq_pdf(rfq)
                rfq.pdf_file = file_url.replace('/uploads/', '').lstrip('/')
                rfq.save(update_fields=['pdf_file', 'updated_at', *justification_fields])
            except ValueError:
                raise RuntimeError('pdf')
            audit.record(request, AuditLog.ACTION_CREATED, rfq, reason=rfq.splitting_justification or '', changes={
                **_rfq_audit_values(rfq), 'purchase_request': audit.pr_label(pr),
                'delivery': 'manual (printed and handed over)', 'rfq_no': rfq.rfq_no, 'pdf_file': rfq.pdf_file,
            })
    except RuntimeError:
        return json_error('RFQ PDF generation failed. Please verify the PR data and try again.', 500)

    return JsonResponse(_rfq_payload(rfq, request), status=201)


@require_GET
@require_auth(role='admin')
def manual_rfq_list(request):
    """List manual / unregistered-supplier RFQs for the Admin "Manual RFQs" area.

    Search (``?search=``) matches supplier name, PR number and quotation number.
    """
    search = normalize_text(request.GET.get('search') or '')
    rfqs = (
        RFQ.objects.filter(delivery_method=RFQ.DELIVERY_MANUAL)
        .select_related('purchase_request', 'created_by')
        .prefetch_related('purchase_request__line_items')
        .order_by('-created_at')
    )
    if search:
        rfqs = rfqs.filter(
            Q(manual_supplier_name__icontains=search)
            | Q(purchase_request__pr_no__icontains=search)
            | Q(rfq_no__icontains=search)
        )
    return JsonResponse({'rfqs': [_rfq_payload(rfq, request) for rfq in rfqs]})


@require_GET
@require_auth(role='admin')
def manual_rfq_pdf(request, rfq_id):
    """Stream the generated RFQ PDF, regenerating it if the file is missing.

    The quotation number is never changed here - re-downloading or reprinting
    reuses the number assigned when the RFQ was issued.
    """
    rfq = (
        RFQ.objects.filter(id=rfq_id, delivery_method=RFQ.DELIVERY_MANUAL)
        .select_related('purchase_request')
        .prefetch_related('purchase_request__line_items')
        .first()
    )
    if rfq is None:
        return json_error('Manual RFQ not found', 404)

    pdf_path = UPLOADS_DIR / rfq.pdf_file if rfq.pdf_file else None
    if not pdf_path or not file_store.pull(pdf_path):
        try:
            file_url, path = generate_rfq_pdf(rfq)
            rfq.pdf_file = file_url.replace('/uploads/', '').lstrip('/')
            rfq.save(update_fields=['pdf_file', 'updated_at'])
            audit.record(request, AuditLog.ACTION_GENERATED, rfq, changes={'pdf_file': rfq.pdf_file})
            pdf_path = Path(path)
        except ValueError:
            return json_error('Unable to regenerate the RFQ PDF.', 500)

    from django.http import FileResponse

    # ':' (from RFQ-<PR No>:NN) and other path characters are not valid in filenames.
    download_name = re.sub(r'[^\w.-]+', '_', rfq.rfq_no or 'rfq') + '.pdf'
    return FileResponse(open(pdf_path, 'rb'), as_attachment=True, filename=download_name)


@csrf_exempt
@require_POST
@require_auth(role='admin')
def manual_rfq_completed(request, rfq_id):
    """Admin uploads the completed RFQ a manual supplier returned physically.

    Mirrors ``supplier_rfq_response`` (generated PDF untouched, completed stored
    separately) - quotation number and supplier name are never changed.
    """
    rfq = RFQ.objects.filter(id=rfq_id, delivery_method=RFQ.DELIVERY_MANUAL).select_related('purchase_request').first()
    if rfq is None:
        return json_error('Manual RFQ not found', 404)

    uploaded = request.FILES.get('file')
    if not uploaded:
        return json_error('A completed RFQ PDF file is required.', 400)
    try:
        validate_upload(uploaded, UploadKind.COMPLETED_RFQ)
    except FileValidationError as exc:
        return json_error(exc.message, 400)

    is_replacement = bool(rfq.submitted_pdf)
    before = {'status': rfq.status, 'submitted_pdf': rfq.submitted_pdf}
    rfq.submitted_pdf = _save_supplier_upload(uploaded)
    rfq.submitted_at = timezone.now()
    rfq.status = RFQ.STATUS_QUOTATION_RECEIVED
    with transaction.atomic():
        rfq.save(update_fields=['submitted_pdf', 'submitted_at', 'status', 'updated_at'])
        # A replaced file stays in storage; the audit entry names both.
        audit.record(request, AuditLog.ACTION_SUBMITTED, rfq, changes={
            **audit.diff(before, {'status': rfq.status, 'submitted_pdf': rfq.submitted_pdf}),
            'uploaded_by': 'BAC, for a manual vendor', 'replacement': is_replacement,
        })
    return JsonResponse({'success': True, 'replaced': is_replacement, **_rfq_payload(rfq, request)})


@require_GET
@require_auth(role='supplier', owner_param='supplier_id')
def supplier_rfqs(request, supplier_id):
    try:
        supplier = Supplier.objects.get(id=supplier_id)
    except Supplier.DoesNotExist:
        return json_error('Vendor not found', 404)
    # Never an RFQ of a deleted PR (its drafts are hidden with it anyway).
    rfqs = (
        RFQ.objects.filter(supplier=supplier, purchase_request__is_deleted=False)
        .select_related('purchase_request').prefetch_related('purchase_request__line_items')
    )
    return JsonResponse({'rfqs': [_rfq_payload(rfq, request) for rfq in rfqs]})


# Statuses in which a supplier may still upload / replace their completed RFQ.
RFQ_RESPONSE_OPEN_STATUSES = {RFQ.STATUS_SENT, RFQ.STATUS_QUOTATION_RECEIVED}


@csrf_exempt
@require_POST
@require_auth(role='supplier', owner_param='supplier_id')
def supplier_rfq_response(request, supplier_id, rfq_id):
    """Supplier uploads (or replaces) the completed, signed RFQ PDF.

    The generated RFQ (``rfq.pdf_file``) is never touched - the completed
    document is stored separately in ``rfq.submitted_pdf``.
    """
    try:
        supplier = Supplier.objects.get(id=supplier_id)
    except Supplier.DoesNotExist:
        return json_error('Vendor not found', 404)

    # Authorisation: the RFQ must belong to this supplier.
    rfq = RFQ.objects.filter(
        id=rfq_id, supplier=supplier, purchase_request__is_deleted=False,
    ).select_related('purchase_request').first()
    if not rfq:
        return json_error('RFQ not found for this vendor.', 404)

    if rfq.status not in RFQ_RESPONSE_OPEN_STATUSES:
        return json_error('This RFQ is no longer open for a response.', 409)

    uploaded = request.FILES.get('file')
    if not uploaded:
        return json_error('A completed RFQ PDF file is required.', 400)
    try:
        validate_upload(uploaded, UploadKind.COMPLETED_RFQ)
    except FileValidationError as exc:
        return json_error(exc.message, 400)

    is_replacement = bool(rfq.submitted_pdf)
    before = {'status': rfq.status, 'submitted_pdf': rfq.submitted_pdf}
    filename = _save_supplier_upload(uploaded)
    rfq.submitted_pdf = filename
    rfq.submitted_at = timezone.now()
    rfq.status = RFQ.STATUS_QUOTATION_RECEIVED
    with transaction.atomic():
        rfq.save(update_fields=['submitted_pdf', 'submitted_at', 'status', 'updated_at'])
        # A replaced file stays in storage; the audit entry names both.
        audit.record(request, AuditLog.ACTION_SUBMITTED, rfq, changes={
            **audit.diff(before, {'status': rfq.status, 'submitted_pdf': rfq.submitted_pdf}),
            'replacement': is_replacement,
        })

    Notification.objects.create(
        supplier=supplier,
        notification_type=Notification.TYPE_QUOTATION_SUBMITTED,
        title='Completed RFQ uploaded' if not is_replacement else 'Completed RFQ replaced',
        message=(
            f'Your completed RFQ for {rfq.rfq_no} (PR {rfq.purchase_request.pr_no or rfq.purchase_request_id}) '
            'has been received by the BAC Secretariat.'
        ),
        related_pr_id=rfq.purchase_request_id,
        related_rfq_id=rfq.id,
    )
    bac_emails.completed_rfq_uploaded(rfq, replaced=is_replacement)

    return JsonResponse({'success': True, 'replaced': is_replacement, **_rfq_payload(rfq, request)})


def _rfq_category_key(rfq):
    return (rfq.category.name if rfq.category_id else '').strip().lower()


def _splitting_links():
    """Which earlier PRs were counted in another RFQ's possible-splitting flag.

    An RFQ issued despite possible splitting keeps the check as it stood
    (``splitting_check``): its category and the related PRs. Those earlier
    PRs were not flagged themselves when issued, but belong to the same
    possible split. Returns ``{(pr_id, category_lower): [flagged PRs]}``.
    """
    links = {}
    flagged = (
        RFQ.objects.exclude(status=RFQ.STATUS_DRAFT).exclude(splitting_justification='')
        .select_related('purchase_request').order_by('sent_at', 'id')
    )
    for rfq in flagged:
        check = rfq.splitting_check or {}
        category = (check.get('category') or '').strip().lower()
        flagged_pr = {
            'pr_id': rfq.purchase_request_id,
            'pr_no': rfq.purchase_request.pr_no or f'PR-{rfq.purchase_request_id}',
        }
        for row in check.get('related') or []:
            pr_id = row.get('pr_id')
            if pr_id is None or pr_id == rfq.purchase_request_id:
                continue
            bucket = links.setdefault((pr_id, category), [])
            # One entry per flagged PR, though each of its suppliers' RFQs was justified.
            if all(entry['pr_id'] != flagged_pr['pr_id'] for entry in bucket):
                bucket.append(flagged_pr)
    return links


def _rfq_splitting_flag(rfq, links):
    """The possible-splitting flag the RFQ Management screen shows, or None.

    ``flagged``: issued despite the warning, with the BAC's justification.
    ``linked``: an earlier PR counted in a later RFQ's flag.
    """
    if rfq.splitting_justification:
        check = rfq.splitting_check or {}
        return {
            'kind': 'flagged',
            'combined_total': check.get('combined_total'),
            'ceiling': check.get('ceiling'),
            'year': check.get('year'),
            'related_pr_nos': [row.get('pr_no') for row in check.get('related') or [] if row.get('pr_no')],
            'advise_competitive_bidding': bool(check.get('advise_competitive_bidding')),
        }
    flagged_by = links.get((rfq.purchase_request_id, _rfq_category_key(rfq)))
    if flagged_by:
        return {'kind': 'linked', 'flagged_by': flagged_by}
    return None


def _splitting_rfq_filter(rfqs, links):
    """``rfqs`` narrowed to the ones with a possible-splitting flag."""
    linked_ids = [
        rfq.id
        for rfq in rfqs.filter(purchase_request_id__in={pr_id for pr_id, _ in links}).select_related('category')
        if (rfq.purchase_request_id, _rfq_category_key(rfq)) in links
    ] if links else []
    return rfqs.filter(Q(splitting_justification__gt='') | Q(id__in=linked_ids))


def _filtered_issued_rfqs(request, splitting_links=None):
    """Issued (non-draft) RFQs narrowed by the RFQ Management filters:
    ``status`` (awaiting | received | splitting), ``search``, a
    ``date_from``/``date_to`` range on the date the RFQ was sent, and
    ``pr_id`` for one Purchase Request. Shared by the screen and its export so
    the two always agree. ``splitting_links`` (from ``_splitting_links``) is
    reused when the caller already has it."""
    status_filter = (request.GET.get('status') or '').strip().lower()
    search = (request.GET.get('search') or '').strip()

    rfqs = RFQ.objects.exclude(status=RFQ.STATUS_DRAFT)
    pr_id = (request.GET.get('pr_id') or '').strip()
    if pr_id:
        rfqs = rfqs.filter(purchase_request_id=int(pr_id)) if pr_id.isdigit() else rfqs.none()
    if status_filter == 'awaiting':
        rfqs = rfqs.filter(status=RFQ.STATUS_SENT)
    elif status_filter == 'received':
        # "Responses Received" covers every RFQ the supplier has answered. The
        # ``completed`` status (post-evaluation, not implemented in this capstone)
        # is included here so it never needs a separate filter.
        rfqs = rfqs.filter(status__in=[RFQ.STATUS_QUOTATION_RECEIVED, RFQ.STATUS_COMPLETED], submitted_pdf__gt='')
    elif status_filter == 'splitting':
        rfqs = _splitting_rfq_filter(rfqs, _splitting_links() if splitting_links is None else splitting_links)

    rfqs = rfqs.filter(_search_q(search, [
        'rfq_no', 'purchase_request__pr_no', 'supplier__company_name', 'manual_supplier_name',
    ]))
    return rfqs.filter(_parse_date_range(request, field='sent_at'))


@require_GET
@require_auth(role='admin')
@_logs_export('RFQ report (CSV)')
def admin_export_rfqs(request):
    """Stream a CSV with one row per issued RFQ (one supplier, one category
    group), with the supplier's response and any quotation figures alongside.

    It records what was sent and received only. Quotations are not ranked or
    compared, because evaluation and award are outside eProcure's scope.
    """
    splitting_links = _splitting_links()
    rfqs = (
        _filtered_issued_rfqs(request, splitting_links)
        .select_related('purchase_request', 'supplier', 'category')
        .prefetch_related(Prefetch(
            'quotations',
            queryset=Quotation.objects.exclude(status=Quotation.STATUS_DRAFT).order_by('-updated_at'),
        ))
        .order_by('purchase_request__pr_no', 'rfq_no')
    )

    quotation_status_labels = dict(Quotation.STATUS_CHOICES)
    tz = _request_timezone(request)

    def splitting_label(rfq):
        flag = _rfq_splitting_flag(rfq, splitting_links)
        if not flag:
            return ''
        if flag['kind'] == 'flagged':
            return 'Flagged (justified)'
        return 'Linked to ' + ', '.join(entry['pr_no'] for entry in flag['flagged_by'])

    def rows():
        for rfq in rfqs.iterator(chunk_size=200):
            pr = rfq.purchase_request
            quotation = next(iter(rfq.quotations.all()), None)
            yield [
                rfq.rfq_no or '',
                pr.pr_no or '',
                pr.office_section or '',
                rfq.category.name if rfq.category_id else (pr.category or ''),
                rfq.supplier_display_name,
                'Manual' if rfq.is_manual else 'System',
                rfq.get_selection_type_display(),
                rfq.mode_of_procurement,
                rfq.abc,
                rfq.get_quotation_basis_display(),
                RFQ_STATUS_LABELS.get(rfq.status, rfq.status),
                _local_stamp(rfq.sent_at, tz),
                _local_stamp(rfq.submitted_at, tz),
                'Yes' if rfq.submitted_pdf else 'No',
                quotation.quoted_amount if quotation else '',
                quotation.estimated_delivery_days if quotation and quotation.estimated_delivery_days is not None else '',
                quotation.warranty_months if quotation and quotation.warranty_months is not None else '',
                quotation_status_labels.get(quotation.status, quotation.status) if quotation else '',
                splitting_label(rfq),
                rfq.splitting_justified_by_username if rfq.splitting_justification else '',
            ]

    header = [
        'RFQ No.', 'PR No.', 'Office/Section', 'Category', 'Vendor', 'Delivery',
        'Vendor Selection', 'Mode of Procurement', 'ABC', 'Quotation Basis', 'Status',
        'Sent At', 'Response Submitted At', 'Response Document', 'Quoted Amount',
        'Delivery (Days)', 'Warranty (Months)', 'Quotation Status', 'Possible Splitting',
        'Splitting Justified By',
    ]
    return _csv_stream_response('rfqs.csv', header, rows())


@require_GET
@require_auth(role='admin')
def admin_rfq_responses(request):
    """All issued RFQs with their generated + submitted documents, for the BAC
    RFQ Management screen. Role-gated like the other admin RFQ endpoints.

    Default response is the flat ``{"rfqs": [...]}`` list. Pass ``group_by=pr`` to
    receive the same RFQs grouped under their Purchase Request with per-PR
    sent / received / awaiting counts, which is what the PR-centered RFQ
    Management interface consumes.
    """
    group_by = (request.GET.get('group_by') or '').strip().lower()
    sort = (request.GET.get('sort') or '').strip().lower()

    splitting_links = _splitting_links()
    rfqs = (
        _filtered_issued_rfqs(request, splitting_links)
        .select_related('purchase_request', 'supplier', 'category')
        .prefetch_related('purchase_request__line_items', 'rfq_items')
        .order_by('-sent_at', '-created_at')
    )

    rfq_list = list(rfqs)

    def payload_for(rfq):
        payload = _rfq_payload(rfq, request)
        payload['splitting_flag'] = _rfq_splitting_flag(rfq, splitting_links)
        return payload

    if group_by != 'pr':
        return JsonResponse({'rfqs': [payload_for(rfq) for rfq in rfq_list]})

    # Group the already-fetched RFQs by Purchase Request. No extra queries: the
    # PR and its line items were select_related / prefetch_related above.
    groups = {}
    order = []
    for rfq in rfq_list:
        pr = rfq.purchase_request
        if pr.id not in groups:
            groups[pr.id] = []
            order.append(pr.id)
        groups[pr.id].append(rfq)

    grouped_payload = []
    for pr_id in order:
        group_rfqs = groups[pr_id]
        pr = group_rfqs[0].purchase_request
        sent = len(group_rfqs)
        received = sum(1 for r in group_rfqs if r.submitted_pdf)
        awaiting = sent - received
        activity_stamps = [r.submitted_at or r.sent_at or r.created_at for r in group_rfqs]
        last_activity = max(activity_stamps) if activity_stamps else None
        rfq_payloads = [payload_for(r) for r in group_rfqs]

        # Second grouping level: category group (task 20). Keyed by category name;
        # a legacy RFQ with no category falls under "Uncategorized".
        pr_item_category = {}
        for item in pr.line_items.all():
            pr_item_category.setdefault((item.category or '').strip(), 0)
            pr_item_category[(item.category or '').strip()] += 1
        cat_buckets = {}
        cat_order = []
        for rfq, payload_row in zip(group_rfqs, rfq_payloads):
            key = payload_row['category'] or 'Uncategorized'
            if key not in cat_buckets:
                cat_buckets[key] = []
                cat_order.append(key)
            cat_buckets[key].append(payload_row)
        categories_payload = []
        for key in cat_order:
            rows = cat_buckets[key]
            cat_received = sum(1 for r in rows if r['has_response'])
            categories_payload.append({
                'category': key,
                'category_id': rows[0].get('category_id'),
                'item_count': rows[0].get('item_count', 0) or pr_item_category.get(key, 0),
                'rfq_count': len(rows),
                'response_count': cat_received,
                'awaiting_count': len(rows) - cat_received,
                'splitting_flag_count': sum(1 for r in rows if r['splitting_flag']),
                'rfqs': rows,
            })

        grouped_payload.append({
            'purchase_request': {
                'id': pr.id,
                'pr_no': pr.pr_no or f'PR-{pr.id}',
                'date': pr.date.isoformat() if pr.date else '',
                'category': pr.category or '',
                'purpose': pr.purpose or '',
                'entity_name': pr.entity_name,
                'office_section': pr.office_section or '',
                'status': pr.status,
                'created_at': pr.created_at.isoformat(),
            },
            'rfq_summary': {
                'sent': sent,
                'responses_received': received,
                'awaiting_response': awaiting,
                'category_count': len(categories_payload),
                'splitting_flag_count': sum(1 for r in rfq_payloads if r['splitting_flag']),
                'status': _pr_rfq_progress_status(sent, received),
                'last_activity': last_activity.isoformat() if last_activity else None,
            },
            'categories': categories_payload,
            'rfqs': rfq_payloads,
        })

    if sort == 'oldest_pr':
        grouped_payload.sort(key=lambda g: g['purchase_request']['created_at'])
    elif sort == 'recent_activity':
        grouped_payload.sort(key=lambda g: g['rfq_summary']['last_activity'] or '', reverse=True)
    elif sort == 'response_status':
        rank = {'awaiting_responses': 0, 'responses_in_progress': 1, 'all_responses_received': 2, 'no_rfqs': 3}
        grouped_payload.sort(key=lambda g: rank.get(g['rfq_summary']['status'], 9))
    else:  # 'newest_pr' (default)
        grouped_payload.sort(key=lambda g: g['purchase_request']['created_at'], reverse=True)

    return JsonResponse({'purchase_requests': grouped_payload})
