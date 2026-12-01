"""Sending one email, with a retry for a passing network or mail-server failure.

Every eProcure email goes through ``send_with_retry``: account setup, RFQ
dispatch, PR status updates, supplier review and BAC activity alerts. A
failure that survives the retry is raised to the caller, which logs it (to the
console and ``backend/logs/eprocure.log``) and carries on - an email never
blocks the save that triggered it.
"""
import logging
import smtplib
import time

logger = logging.getLogger(__name__)

# A slow or dropped connection to the mail server is worth one more try. An
# authentication, sender or recipient error would fail the same way again, so
# those are not retried. (smtplib's own errors subclass OSError, which is why
# this lists the network cases instead of catching OSError.)
TRANSIENT_EMAIL_ERRORS = (
    TimeoutError, ConnectionError, smtplib.SMTPServerDisconnected, smtplib.SMTPConnectError,
)
EMAIL_SEND_ATTEMPTS = 2
EMAIL_RETRY_DELAY_SECONDS = 1.0


def send_with_retry(email, *, attempts=EMAIL_SEND_ATTEMPTS) -> bool:
    """Send ``email``, retrying a transient network failure. Returns whether the
    mail server accepted it; raises the last error if every attempt failed."""
    for attempt in range(1, attempts + 1):
        try:
            return email.send(fail_silently=False) > 0
        except TRANSIENT_EMAIL_ERRORS as error:
            if attempt == attempts:
                raise
            logger.warning(
                'Email to %s failed (%s: %s); retrying (attempt %d of %d)',
                ', '.join(email.to), type(error).__name__, error, attempt + 1, attempts,
            )
            time.sleep(EMAIL_RETRY_DELAY_SECONDS)
    return False
