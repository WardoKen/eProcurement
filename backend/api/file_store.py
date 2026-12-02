"""Keeps uploaded files in Amazon S3 so they outlive the server's own disk.

The app still reads and writes every upload under ``backend/uploads/``; that
folder is the working copy. When ``AWS_STORAGE_BUCKET_NAME`` is set:

- ``push(path)`` copies a file just written there to the bucket, and
- ``pull(path)`` fetches a file back from the bucket when the local copy is
  missing, e.g. after a redeploy or a free-tier host's restart wiped the disk.

The S3 key is the file's path inside ``uploads/`` (``rfq/RFQ-1.pdf``), under
``AWS_S3_PREFIX`` (default ``uploads/``). Without a bucket every function is
a no-op, so local development and the test suite use the disk alone. A failed
S3 call is logged rather than raised: the local copy still works until the
next restart.
"""
from __future__ import annotations

import logging
from pathlib import Path

from django.conf import settings

logger = logging.getLogger(__name__)

_client = None


def enabled() -> bool:
    return bool(getattr(settings, 'UPLOADS_S3_BUCKET', ''))


def uploads_root() -> Path:
    return Path(settings.BASE_DIR) / 'uploads'


def _key(path: Path) -> str:
    path = Path(path)
    try:
        relative = path.resolve().relative_to(uploads_root().resolve())
    except ValueError:
        relative = Path(path.name)
    return f'{settings.UPLOADS_S3_PREFIX}{relative.as_posix()}'


def _s3():
    global _client
    if _client is None:
        import boto3

        _client = boto3.client('s3', region_name=settings.UPLOADS_S3_REGION or None)
    return _client


def push(path) -> None:
    """Copy a file just written under ``uploads/`` to the bucket."""
    if not enabled():
        return
    path = Path(path)
    try:
        _s3().upload_file(str(path), settings.UPLOADS_S3_BUCKET, _key(path))
    except Exception:
        logger.exception('Could not copy %s to S3; it will be lost when the server restarts', path.name)


def pull(path) -> bool:
    """Return whether the file is on local disk, fetching it from S3 if needed."""
    path = Path(path)
    if path.is_file():
        return True
    if not enabled():
        return False
    from botocore.exceptions import ClientError

    partial = path.with_name(f'{path.name}.part')
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        _s3().download_file(settings.UPLOADS_S3_BUCKET, _key(path), str(partial))
        partial.replace(path)
        return True
    except ClientError as exc:
        if exc.response.get('Error', {}).get('Code') not in ('404', 'NoSuchKey', 'NotFound'):
            logger.exception('Could not fetch %s from S3', path.name)
    except Exception:
        logger.exception('Could not fetch %s from S3', path.name)
    partial.unlink(missing_ok=True)
    return False


def remove(path) -> None:
    """Delete a file locally and from the bucket."""
    path = Path(path)
    path.unlink(missing_ok=True)
    if not enabled():
        return
    try:
        _s3().delete_object(Bucket=settings.UPLOADS_S3_BUCKET, Key=_key(path))
    except Exception:
        logger.exception('Could not delete %s from S3', path.name)
