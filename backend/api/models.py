from django.db import models
from django.utils import timezone


class SoftDeleteQuerySet(models.QuerySet):
    def alive(self):
        return self.filter(is_deleted=False)

    def deleted(self):
        return self.filter(is_deleted=True)


class SoftDeleteManager(models.Manager.from_queryset(SoftDeleteQuerySet)):
    """Default manager: hides soft-deleted rows. ``all_objects`` sees them all.

    Forward foreign keys (``rfq.purchase_request``) use Django's plain base
    manager, so history that points at a deleted record still resolves it.
    """

    def get_queryset(self):
        return super().get_queryset().filter(is_deleted=False)


AllObjectsManager = models.Manager.from_queryset(SoftDeleteQuerySet)


class SoftDeleteModel(models.Model):
    """Records are never removed: a delete sets these fields, with a reason.

    Every soft delete and restore is also written to ``AuditLog``.
    """

    is_deleted = models.BooleanField(default=False, db_index=True)
    deleted_at = models.DateTimeField(null=True, blank=True)
    deleted_by = models.ForeignKey('User', on_delete=models.PROTECT, null=True, blank=True, related_name='+')
    delete_reason = models.TextField(blank=True)

    objects = SoftDeleteManager()
    all_objects = AllObjectsManager()

    class Meta:
        abstract = True

    SOFT_DELETE_FIELDS = ['is_deleted', 'deleted_at', 'deleted_by', 'delete_reason']

    def soft_delete(self, user, reason, when=None):
        self.is_deleted = True
        self.deleted_at = when or timezone.now()
        self.deleted_by = user
        self.delete_reason = reason
        self.save(update_fields=self.SOFT_DELETE_FIELDS)

    def restore(self):
        self.is_deleted = False
        self.deleted_at = None
        self.deleted_by = None
        self.delete_reason = ''
        self.save(update_fields=self.SOFT_DELETE_FIELDS)

    def delete(self, *args, **kwargs):
        raise PermissionError(
            f'{type(self).__name__} records are never removed. Use soft_delete() with a reason.'
        )


class DeactivationFields(models.Model):
    """Accounts are deactivated, never deleted."""

    deactivated_at = models.DateTimeField(null=True, blank=True)
    deactivated_by = models.ForeignKey('User', on_delete=models.PROTECT, null=True, blank=True, related_name='+')
    deactivation_reason = models.TextField(blank=True)

    class Meta:
        abstract = True


class Role(models.Model):
    name = models.CharField(max_length=50, unique=True)
    description = models.CharField(max_length=255, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    def __str__(self):
        return self.name


class User(DeactivationFields):
    username = models.CharField(max_length=255, unique=True)
    password_hash = models.CharField(max_length=255)
    full_name = models.CharField(max_length=255, blank=True)
    email = models.EmailField(blank=True)
    unit_office = models.CharField(max_length=255, blank=True)
    role = models.ForeignKey(Role, on_delete=models.PROTECT)
    # The supplier a supplier-role login acts for. Set at registration (or the
    # first login of an older account), so editing the supplier's email or
    # contact person never unlinks the account. Supplier is declared below.
    supplier = models.ForeignKey(
        'Supplier', on_delete=models.SET_NULL, null=True, blank=True, related_name='login_accounts',
    )
    is_active = models.BooleanField(default=True)
    last_login = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    def __str__(self):
        return self.username


class PasswordResetToken(models.Model):
    """A one-time "forgot password" link.

    ``token_hash`` stores a plain ``sha256`` digest of the raw token, not the
    salted ``hash_password``/``verify_password`` scheme used for account
    passwords - that scheme is deliberately slow (PBKDF2, 310k iterations) to
    blunt brute-forcing a low-entropy, human-chosen password, and its random
    per-call salt makes exact-match lookup by hash impossible. The raw token
    here is instead 256 bits of ``secrets.token_urlsafe`` randomness - nothing
    to brute-force - so a fast, deterministic digest is both the correct and
    the standard way to store it while still supporting a direct DB lookup by
    the token presented in the reset link.
    """

    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name='password_reset_tokens')
    token_hash = models.CharField(max_length=64, unique=True)
    created_at = models.DateTimeField(auto_now_add=True)
    expires_at = models.DateTimeField()
    used = models.BooleanField(default=False)

    def __str__(self):
        return f"PasswordResetToken(user={self.user_id}, used={self.used})"


class Category(models.Model):
    name = models.CharField(max_length=255, unique=True)
    description = models.CharField(max_length=500, blank=True)
    is_active = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)

    def __str__(self):
        return self.name


class Supplier(SoftDeleteModel, DeactivationFields):
    # How the supplier record was created. Every source goes through the same
    # BAC document verification and approval before it can be matched.
    SOURCE_SELF_REGISTERED = 'self_registered'
    SOURCE_BAC_ENCODED = 'bac_encoded'
    SOURCE_BAC_IMPORTED = 'bac_imported'
    SOURCE_CHOICES = [
        (SOURCE_SELF_REGISTERED, 'Self-registered'),
        (SOURCE_BAC_ENCODED, 'Encoded by BAC'),
        (SOURCE_BAC_IMPORTED, 'Imported by BAC'),
    ]

    company_name = models.CharField(max_length=255)
    business_type = models.CharField(max_length=50, default='Sole Proprietorship')
    business_address = models.TextField(blank=True)
    tin = models.CharField(max_length=100, blank=True)
    contact_person = models.CharField(max_length=255, blank=True)
    contact_phone = models.CharField(max_length=50, blank=True)
    nature_of_business = models.CharField(max_length=255, blank=True)
    goods_services = models.TextField(blank=True)
    products_services = models.TextField(blank=True)
    years_in_business = models.IntegerField(null=True, blank=True)
    email = models.CharField(max_length=255, blank=True)
    status = models.CharField(max_length=50, default='Pending Review')
    review_remarks = models.TextField(blank=True)
    philgeps_no = models.CharField(max_length=100, blank=True)
    source = models.CharField(max_length=20, choices=SOURCE_CHOICES, default=SOURCE_SELF_REGISTERED)
    # Deactivated suppliers keep their history but cannot sign in, are not
    # matched and receive no RFQs.
    is_active = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    def __str__(self):
        return self.company_name


class SupplierInvitation(models.Model):
    """A one-time link inviting a BAC-added supplier to claim their account.

    Same token scheme as ``PasswordResetToken``: only a sha256 digest of the
    random raw token is stored. Resending revokes every earlier open
    invitation for the supplier, so only the newest email's link works.
    """

    supplier = models.ForeignKey(Supplier, on_delete=models.CASCADE, related_name='invitations')
    email = models.CharField(max_length=255)
    token_hash = models.CharField(max_length=64, unique=True)
    created_by = models.ForeignKey('User', on_delete=models.SET_NULL, null=True, blank=True, related_name='supplier_invitations_sent')
    created_at = models.DateTimeField(auto_now_add=True)
    expires_at = models.DateTimeField()
    accepted_at = models.DateTimeField(null=True, blank=True)
    # Set when a newer invitation replaced this one.
    revoked_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ['-created_at', '-id']

    def __str__(self):
        return f"SupplierInvitation(supplier={self.supplier_id}, accepted={bool(self.accepted_at)})"


class SupplierCategory(models.Model):
    supplier = models.ForeignKey(Supplier, on_delete=models.CASCADE, related_name='supplier_categories')
    category = models.ForeignKey(Category, on_delete=models.PROTECT, related_name='supplier_categories')
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        unique_together = ('supplier', 'category')

    def __str__(self):
        return f"{self.supplier.company_name} - {self.category.name}"


class SupplierDocument(SoftDeleteModel):
    # Types that hold several files side by side; none replaces another.
    MULTI_FILE_TYPES = ('other_eligibility', 'other_eligibility_requirement')

    supplier = models.ForeignKey(Supplier, on_delete=models.PROTECT, related_name='documents')
    doc_type = models.CharField(max_length=100)
    filename = models.CharField(max_length=512)
    original_name = models.CharField(max_length=512, blank=True)
    verification_status = models.CharField(max_length=32, default='Pending')
    uploaded_at = models.DateTimeField(auto_now_add=True)
    # Set when the supplier resubmits this document type: the older row and
    # its file are kept, only marked as replaced.
    superseded_by = models.ForeignKey('self', on_delete=models.PROTECT, null=True, blank=True, related_name='+')
    superseded_at = models.DateTimeField(null=True, blank=True)
    # What the supplier declared about the document (fields per type in
    # api/document_fields.py). Empty for documents uploaded before details
    # were asked for.
    details = models.JSONField(default=dict, blank=True)
    # Copied from details (or corrected by the BAC) so expiry can be queried.
    valid_until = models.DateField(null=True, blank=True, db_index=True)
    # The BAC's comparison of each declared field with the file:
    # {field: {result: 'match' | 'mismatch', note, checked_by, checked_at}}.
    field_checks = models.JSONField(default=dict, blank=True)

    def __str__(self):
        return f"{self.supplier.company_name} - {self.doc_type}"


class SupplierChangeLogQuerySet(models.QuerySet):
    def update(self, **kwargs):
        raise PermissionError('Supplier change log rows are append-only and cannot be updated.')

    def delete(self):
        raise PermissionError('Supplier change log rows are append-only and cannot be deleted.')


class SupplierChangeLog(models.Model):
    """Append-only history of a supplier account, for BAC review.

    One row per change: each profile field the supplier edits, a category
    change, a document resubmission, and every status change (the automatic
    return to Pending Review and the BAC's own decisions). Rows written by
    one save share ``changed_at`` so they read as one change set. Rows are
    never updated or deleted (the model, its queryset and the Django admin all
    refuse). Suppliers are only soft-deleted, so the history always stays.
    """

    EVENT_FIELD_EDIT = 'field_edit'
    EVENT_CATEGORIES = 'categories_changed'
    EVENT_DOCUMENT = 'document_resubmitted'
    EVENT_STATUS = 'status_changed'
    # Account events for suppliers the BAC adds (encoded or imported). They
    # are history, not profile changes awaiting review.
    EVENT_ADDED_BY_BAC = 'added_by_bac'
    EVENT_INVITATION_SENT = 'invitation_sent'
    EVENT_INVITATION_ACCEPTED = 'invitation_accepted'
    ACCOUNT_EVENTS = (EVENT_ADDED_BY_BAC, EVENT_INVITATION_SENT, EVENT_INVITATION_ACCEPTED)
    EVENT_CHOICES = [
        (EVENT_FIELD_EDIT, 'Profile field edited'),
        (EVENT_CATEGORIES, 'Categories changed'),
        (EVENT_DOCUMENT, 'Document resubmitted'),
        (EVENT_STATUS, 'Status changed'),
        (EVENT_ADDED_BY_BAC, 'Added by BAC'),
        (EVENT_INVITATION_SENT, 'Invitation sent'),
        (EVENT_INVITATION_ACCEPTED, 'Invitation accepted'),
    ]

    supplier = models.ForeignKey(Supplier, on_delete=models.PROTECT, related_name='change_logs')
    event_type = models.CharField(max_length=24, choices=EVENT_CHOICES)
    field_name = models.CharField(max_length=64, blank=True)
    old_value = models.TextField(blank=True)
    new_value = models.TextField(blank=True)
    # Free text shown with the change: BAC remarks on a decision, or why a
    # status changed automatically.
    note = models.TextField(blank=True)
    changed_by = models.ForeignKey('User', on_delete=models.SET_NULL, null=True, blank=True, related_name='supplier_changes')
    # Kept alongside the FK so the actor stays named if the account is removed.
    changed_by_username = models.CharField(max_length=255, blank=True)
    changed_by_role = models.CharField(max_length=20, blank=True)
    changed_at = models.DateTimeField(default=timezone.now)

    objects = SupplierChangeLogQuerySet.as_manager()

    class Meta:
        db_table = 'supplier_change_log'
        ordering = ['changed_at', 'id']
        indexes = [models.Index(fields=['supplier', 'changed_at'])]

    def save(self, *args, **kwargs):
        if not self._state.adding:
            raise PermissionError('Supplier change log rows are append-only and cannot be updated.')
        super().save(*args, **kwargs)

    def delete(self, *args, **kwargs):
        raise PermissionError('Supplier change log rows are append-only and cannot be deleted.')

    def __str__(self):
        return f"Supplier {self.supplier_id} {self.event_type} {self.field_name} by {self.changed_by_username}"


class PurchaseRequest(SoftDeleteModel):
    STATUS_UPLOADED = 'uploaded'
    STATUS_IN_REVIEW = 'in_review'
    STATUS_MATCHED = 'matched'
    STATUS_APPROVED = 'approved'
    STATUS_REJECTED = 'rejected'

    STATUS_CHOICES = [
        (STATUS_UPLOADED, 'Uploaded'),
        (STATUS_IN_REVIEW, 'In Review'),
        (STATUS_MATCHED, 'Matched'),
        (STATUS_APPROVED, 'Approved'),
        (STATUS_REJECTED, 'Rejected'),
    ]

    entity_name = models.CharField(max_length=255)
    category = models.CharField(max_length=255, blank=True, null=True)
    fund_cluster = models.CharField(max_length=100, blank=True, null=True)
    office_section = models.CharField(max_length=255, blank=True, null=True)
    pr_no = models.CharField(max_length=50, blank=True, null=True, unique=True)
    source_filename = models.CharField(max_length=512, blank=True)
    submitted_by = models.CharField(max_length=255, blank=True)
    responsibility_center_code = models.CharField(max_length=100, blank=True, null=True)
    date = models.DateField(blank=True, null=True)
    purpose = models.TextField(blank=True, null=True)
    requested_by = models.CharField(max_length=255, blank=True, null=True)
    funds_available_by = models.CharField(max_length=255, blank=True, null=True)
    approved_by = models.CharField(max_length=255, blank=True, null=True)
    twg_verified_by = models.CharField(max_length=255, blank=True, null=True)
    status = models.CharField(max_length=32, choices=STATUS_CHOICES, default=STATUS_UPLOADED)
    grand_total = models.DecimalField(max_digits=14, decimal_places=2, default=0)
    # The submitting Buyer's acknowledgement of the Purchase Request Submission
    # Declaration. Recorded for audit; the submitter and time are ``submitted_by``
    # and ``declaration_acknowledged_at`` / ``created_at``.
    declaration_acknowledged = models.BooleanField(default=False)
    declaration_acknowledged_at = models.DateTimeField(null=True, blank=True)
    # Required signatures released by hand instead of by the detector (see
    # api/signature_review.py): "uncertain" boxes the submitter confirmed, and
    # boxes the BAC verified before numbering the PR (including blank boxes it
    # overrode, with a note): [{"key", "label", "detected_state",
    # "detected_reason", "confirmed_by", "confirmed_role" ("submitter" | "bac"),
    # "confirmed_at", "note"}]. Older rows carry only key/label/by/at and are
    # submitter confirmations.
    signature_confirmations = models.JSONField(default=list, blank=True)
    # What the detector saw at submission: {"checked_at", "states": {key:
    # state}, "bac_verification_keys": [...]}. Null for PRs created before it.
    signature_check = models.JSONField(null=True, blank=True)
    # Posting: the BAC posts a PR explicitly (api/pr_posting.py) to make it a
    # procurement opportunity - on the public Opportunities page and in the
    # supplier portal. ``is_posted`` is the current state; ``posted_at`` /
    # ``posted_by`` describe the current posting (cleared on unpost). Every
    # post and unpost, with who, when and why, is kept in PRPostingLog.
    is_posted = models.BooleanField(default=False)
    posted_at = models.DateTimeField(null=True, blank=True)
    posted_by = models.CharField(max_length=255, blank=True)
    # Change-history baseline: the PR exactly as it came out of upload and
    # extraction (see api.pr_changes.build_original_snapshot). Written once,
    # when the PR is created, and never updated - BAC edits are compared
    # against it. Null for PRs created before change history existed.
    original_extract_json = models.JSONField(null=True, blank=True)
    # SHA-256 (hex) of the uploaded PR document, taken at creation.
    original_file_hash = models.CharField(max_length=64, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    # Fields that may be written once (null/blank -> value) and never changed.
    WRITE_ONCE_FIELDS = ('original_extract_json', 'original_file_hash')

    def save(self, *args, **kwargs):
        if self.pk and not self._state.adding:
            update_fields = kwargs.get('update_fields')
            guarded = [
                name for name in self.WRITE_ONCE_FIELDS
                if update_fields is None or name in update_fields
            ]
            if guarded:
                stored = type(self).all_objects.filter(pk=self.pk).values(*guarded).first() or {}
                for name in guarded:
                    if stored.get(name) not in (None, '') and stored.get(name) != getattr(self, name):
                        raise ValueError(f'PurchaseRequest.{name} is write-once and cannot be changed.')
        super().save(*args, **kwargs)

    @property
    def is_locked(self) -> bool:
        """A PR is locked for editing once its official PR number is assigned."""
        return bool((self.pr_no or '').strip())

    def __str__(self):
        return f"PR {self.pr_no or self.id} - {self.entity_name}"


class PRNumberSequence(models.Model):
    key = models.CharField(max_length=20, primary_key=True, default='global')


class PRNumberFormat(models.Model):
    """Admin-configurable PR number format (single-row settings, key='global').

    Numbers are composed as ``[prefix][sep][YYYY][sep][MM][sep]NNN...`` with
    whichever of those segments ``date_granularity`` includes, zero-padded to
    ``sequence_digits``. ``reset_period`` controls when the running sequence
    starts back over at 1 - it is independent of ``date_granularity`` because
    an admin may want the count to reset yearly/monthly even if the printed
    number doesn't itself show a date (see api.views for how that's resolved).
    """

    DATE_GRANULARITY_NONE = 'none'
    DATE_GRANULARITY_YEAR = 'year'
    DATE_GRANULARITY_YEAR_MONTH = 'year_month'
    DATE_GRANULARITY_CHOICES = [
        (DATE_GRANULARITY_NONE, 'No date'),
        (DATE_GRANULARITY_YEAR, 'Year only (YYYY)'),
        (DATE_GRANULARITY_YEAR_MONTH, 'Year and month (YYYY-MM)'),
    ]

    RESET_NEVER = 'never'
    RESET_YEARLY = 'yearly'
    RESET_MONTHLY = 'monthly'
    RESET_PERIOD_CHOICES = [
        (RESET_NEVER, 'Never (accumulate forever)'),
        (RESET_YEARLY, 'Yearly'),
        (RESET_MONTHLY, 'Monthly'),
    ]

    key = models.CharField(max_length=20, primary_key=True, default='global')
    prefix = models.CharField(max_length=20, blank=True, default='')
    date_granularity = models.CharField(
        max_length=12, choices=DATE_GRANULARITY_CHOICES, default=DATE_GRANULARITY_YEAR_MONTH
    )
    separator = models.CharField(max_length=5, default='-')
    sequence_digits = models.PositiveSmallIntegerField(default=3)
    reset_period = models.CharField(max_length=10, choices=RESET_PERIOD_CHOICES, default=RESET_YEARLY)
    updated_at = models.DateTimeField(auto_now=True)

    def __str__(self):
        return f"PR Number Format ({self.key})"


class PRNotificationSettings(models.Model):
    """Admin-configurable PR status-change email settings (single-row, key='global').

    ``enabled`` is the master switch; each ``notify_*`` flag additionally
    gates whether *reaching that specific status* sends an email at all -
    'uploaded' has no toggle since it's the PR's initial state, never a
    transition. ``mute_automatic_transitions`` only affects the automatic
    matched/in_review flip in ``pr_items_assign_categories`` (which can fire
    repeatedly while an admin is actively re-categorizing items); an explicit
    status change via ``pr_update_status`` always still follows the
    per-status toggles above, regardless of this flag.
    """

    key = models.CharField(max_length=20, primary_key=True, default='global')
    enabled = models.BooleanField(default=True)
    # The "received by the BAC" confirmation sent when an End User submits a
    # PR (not a status transition, so it sits outside _PR_STATUS_NOTIFY_FIELDS).
    notify_submitted = models.BooleanField(default=True)
    notify_in_review = models.BooleanField(default=True)
    notify_matched = models.BooleanField(default=True)
    notify_approved = models.BooleanField(default=True)
    notify_rejected = models.BooleanField(default=True)
    mute_automatic_transitions = models.BooleanField(default=False)
    updated_at = models.DateTimeField(auto_now=True)

    def __str__(self):
        return f"PR Notification Settings ({self.key})"


class BACNotificationSettings(models.Model):
    """Which activities email the BAC Secretariat (single row, key='global').

    Recipients are every active ``admin`` account with an email address.
    ``enabled`` is the master switch; each ``notify_*`` flag gates one kind
    of alert. All on by default.
    """

    key = models.CharField(max_length=20, primary_key=True, default='global')
    enabled = models.BooleanField(default=True)
    notify_new_pr = models.BooleanField(default=True)
    notify_new_supplier = models.BooleanField(default=True)
    notify_supplier_changes = models.BooleanField(default=True)
    notify_quotation_submitted = models.BooleanField(default=True)
    notify_completed_rfq = models.BooleanField(default=True)
    updated_at = models.DateTimeField(auto_now=True)

    def __str__(self):
        return f"BAC Notification Settings ({self.key})"


class PurchaseRequestItem(SoftDeleteModel):
    purchase_request = models.ForeignKey(PurchaseRequest, related_name="line_items", on_delete=models.PROTECT)
    stock_property_no = models.CharField(max_length=100, blank=True, null=True)
    unit = models.CharField(max_length=50, blank=True, null=True)
    item_description = models.TextField(blank=True)
    quantity = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    unit_cost = models.DecimalField(max_digits=14, decimal_places=2, default=0)
    total_cost = models.DecimalField(max_digits=14, decimal_places=2, default=0)
    category = models.CharField(max_length=255, blank=True, null=True)

    def __str__(self):
        return f"{self.purchase_request_id} - {self.item_description[:40]}"


class PRPostingLogQuerySet(models.QuerySet):
    def update(self, **kwargs):
        raise PermissionError('PR posting log rows are append-only and cannot be updated.')

    def delete(self):
        raise PermissionError('PR posting log rows are append-only and cannot be deleted.')


class PRPostingLog(models.Model):
    """Append-only history of a PR's public posting.

    One row per post or unpost: who, when and why. ``automatic`` marks rows
    the system wrote (a PR taken down because its status left the postable
    statuses, or the one-time migration of the old automatic posting stamps)
    rather than a BAC user's explicit action. Rows are never updated or
    deleted, and PRs are only soft-deleted, so the history always stays.
    """

    ACTION_POSTED = 'posted'
    ACTION_UNPOSTED = 'unposted'
    ACTION_CHOICES = [(ACTION_POSTED, 'Posted'), (ACTION_UNPOSTED, 'Unposted')]

    pr = models.ForeignKey(PurchaseRequest, on_delete=models.PROTECT, related_name='posting_logs')
    action = models.CharField(max_length=10, choices=ACTION_CHOICES)
    reason = models.TextField(blank=True)
    automatic = models.BooleanField(default=False)
    changed_by = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True, related_name='pr_postings')
    # Kept alongside the FK so the actor stays named if the account is removed.
    changed_by_username = models.CharField(max_length=255, blank=True)
    changed_at = models.DateTimeField(default=timezone.now)

    objects = PRPostingLogQuerySet.as_manager()

    class Meta:
        db_table = 'pr_posting_log'
        ordering = ['changed_at', 'id']
        indexes = [models.Index(fields=['pr', 'changed_at'])]

    def save(self, *args, **kwargs):
        if not self._state.adding:
            raise PermissionError('PR posting log rows are append-only and cannot be updated.')
        super().save(*args, **kwargs)

    def delete(self, *args, **kwargs):
        raise PermissionError('PR posting log rows are append-only and cannot be deleted.')

    def __str__(self):
        return f"PR {self.pr_id} {self.action} by {self.changed_by_username or 'system'}"


class PRAuditLogQuerySet(models.QuerySet):
    def update(self, **kwargs):
        raise PermissionError('PR edit log rows are append-only and cannot be updated.')

    def delete(self):
        raise PermissionError('PR edit log rows are append-only and cannot be deleted.')


class PRAuditLog(models.Model):
    """Append-only record of every BAC edit to a Purchase Request.

    One row per changed field (``field_edit``), plus one row per line item
    added or removed during review. Rows are written inside the same
    transaction as the edit they describe and are never updated or deleted
    (the model, its queryset and the Django admin all refuse). PRs are only
    soft-deleted, so the history always stays.

    ``item`` keeps the line item's id even after that item is removed
    (``db_constraint=False`` + ``DO_NOTHING``), so history for a removed item
    stays addressable. ``old_value``/``new_value`` hold normalized strings
    (see api.pr_changes.normalize_value); item events hold a JSON summary of
    the item.
    """

    EVENT_FIELD_EDIT = 'field_edit'
    EVENT_ITEM_ADDED = 'item_added'
    EVENT_ITEM_REMOVED = 'item_removed'
    EVENT_CHOICES = [
        (EVENT_FIELD_EDIT, 'Field edited'),
        (EVENT_ITEM_ADDED, 'Item added'),
        (EVENT_ITEM_REMOVED, 'Item removed'),
    ]

    pr = models.ForeignKey(PurchaseRequest, on_delete=models.PROTECT, related_name='audit_logs')
    item = models.ForeignKey(
        PurchaseRequestItem, on_delete=models.DO_NOTHING, db_constraint=False,
        null=True, blank=True, related_name='+',
    )
    field_name = models.CharField(max_length=64)
    old_value = models.TextField(null=True, blank=True)
    new_value = models.TextField(null=True, blank=True)
    event_type = models.CharField(max_length=20, choices=EVENT_CHOICES, default=EVENT_FIELD_EDIT)
    edited_by = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True, related_name='pr_edits')
    # Kept alongside the FK so the editor stays named if the account is removed.
    edited_by_username = models.CharField(max_length=255, blank=True)
    edited_at = models.DateTimeField(auto_now_add=True)
    reason = models.TextField()

    objects = PRAuditLogQuerySet.as_manager()

    class Meta:
        db_table = 'pr_edit_log'
        ordering = ['edited_at', 'id']
        indexes = [models.Index(fields=['pr', 'edited_at'])]

    def save(self, *args, **kwargs):
        if not self._state.adding:
            raise PermissionError('PR edit log rows are append-only and cannot be updated.')
        super().save(*args, **kwargs)

    def delete(self, *args, **kwargs):
        raise PermissionError('PR edit log rows are append-only and cannot be deleted.')

    def __str__(self):
        return f"PR {self.pr_id} {self.event_type} {self.field_name} by {self.edited_by_username}"


class Quotation(SoftDeleteModel):
    # No "awarded" status: evaluation and award are out of eProcure's scope.
    STATUS_DRAFT = 'draft'
    STATUS_SUBMITTED = 'submitted'
    STATUS_UNDER_REVIEW = 'under_review'
    STATUS_REJECTED = 'rejected'

    STATUS_CHOICES = [
        (STATUS_DRAFT, 'Draft'),
        (STATUS_SUBMITTED, 'Submitted'),
        (STATUS_UNDER_REVIEW, 'Under Review'),
        (STATUS_REJECTED, 'Rejected'),
    ]

    supplier = models.ForeignKey(Supplier, on_delete=models.PROTECT, related_name='quotations')
    purchase_request = models.ForeignKey(PurchaseRequest, on_delete=models.PROTECT, related_name='quotations')
    # ``rfq`` may be null for legacy quotations. Included in the uniqueness key so
    # a supplier can quote separately for each category-group RFQ on one PR.
    rfq = models.ForeignKey('RFQ', on_delete=models.SET_NULL, null=True, blank=True, related_name='quotations')
    quoted_amount = models.DecimalField(max_digits=14, decimal_places=2)
    estimated_delivery_days = models.IntegerField(blank=True, null=True)
    warranty_months = models.IntegerField(blank=True, null=True)
    remarks = models.TextField(blank=True)
    attachment_filename = models.CharField(max_length=512, blank=True)
    status = models.CharField(max_length=32, choices=STATUS_CHOICES, default=STATUS_DRAFT)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    def __str__(self):
        return f"Q-{self.id} ({self.supplier.company_name} / PR {self.purchase_request_id})"

    class Meta:
        unique_together = ('supplier', 'purchase_request', 'rfq')


class Notification(models.Model):
    TYPE_OPPORTUNITY = 'opportunity'
    TYPE_RFQ_RECEIVED = 'rfq_received'
    TYPE_QUOTATION_SUBMITTED = 'quotation_submitted'
    TYPE_QUOTATION_REVIEW = 'quotation_review'
    TYPE_QUOTATION_REJECTED = 'quotation_rejected'
    TYPE_PROFILE_APPROVED = 'profile_approved'

    TYPE_CHOICES = [
        (TYPE_OPPORTUNITY, 'New Procurement Opportunity'),
        (TYPE_RFQ_RECEIVED, 'New Request for Quotation'),
        (TYPE_QUOTATION_SUBMITTED, 'Quotation Submitted'),
        (TYPE_QUOTATION_REVIEW, 'Quotation Under Review'),
        (TYPE_QUOTATION_REJECTED, 'Quotation Rejected'),
        (TYPE_PROFILE_APPROVED, 'Profile Approved'),
    ]

    supplier = models.ForeignKey(Supplier, on_delete=models.CASCADE, related_name='notifications')
    notification_type = models.CharField(max_length=50, choices=TYPE_CHOICES)
    title = models.CharField(max_length=255)
    message = models.TextField()
    is_read = models.BooleanField(default=False)
    related_pr_id = models.IntegerField(blank=True, null=True)
    related_quotation_id = models.IntegerField(blank=True, null=True)
    related_rfq_id = models.IntegerField(blank=True, null=True)
    created_at = models.DateTimeField(auto_now_add=True)

    def __str__(self):
        return f"{self.supplier.company_name} - {self.get_notification_type_display()}"

    class Meta:
        ordering = ['-created_at']


class RFQ(SoftDeleteModel):
    STATUS_DRAFT = 'draft'
    STATUS_SENT = 'sent'
    STATUS_QUOTATION_RECEIVED = 'quotation_received'
    STATUS_COMPLETED = 'completed'

    STATUS_CHOICES = [
        (STATUS_DRAFT, 'Draft'),
        (STATUS_SENT, 'Sent'),
        (STATUS_QUOTATION_RECEIVED, 'Quotation Received'),
        (STATUS_COMPLETED, 'Completed'),
    ]

    QUOTATION_BASIS_LOT = 'LOT'
    QUOTATION_BASIS_LINE = 'LINE'
    QUOTATION_BASIS_CHOICES = [
        (QUOTATION_BASIS_LOT, 'By Lot'),
        (QUOTATION_BASIS_LINE, 'By Line'),
    ]

    # How the supplier came to be attached to this RFQ. ``category_match`` is the
    # normal path (supplier registered under the PR procurement category);
    # ``manual_bac`` records a deliberate BAC Secretariat override where the
    # supplier is outside the PR category. This is transaction-specific and never
    # alters the supplier's registered categories.
    SELECTION_CATEGORY_MATCH = 'category_match'
    SELECTION_MANUAL_BAC = 'manual_bac'
    SELECTION_TYPE_CHOICES = [
        (SELECTION_CATEGORY_MATCH, 'Category Match'),
        (SELECTION_MANUAL_BAC, 'Manual BAC Selection'),
    ]

    # How the RFQ reaches the supplier. ``system`` is the normal registered
    # workflow; ``manual`` is a BAC-issued RFQ for an unregistered supplier that
    # the BAC downloads, prints and hands over in person.
    DELIVERY_SYSTEM = 'system'
    DELIVERY_MANUAL = 'manual'
    DELIVERY_METHOD_CHOICES = [
        (DELIVERY_SYSTEM, 'System'),
        (DELIVERY_MANUAL, 'Manual'),
    ]

    # Null while the RFQ is still a draft - the RFQ-<PR No>:NN number (also printed
    # as the Quotation No.) is only assigned when the BAC issues the RFQ, so a
    # preview never consumes a number.
    rfq_no = models.CharField(max_length=64, unique=True, null=True, blank=True)
    purchase_request = models.ForeignKey(PurchaseRequest, on_delete=models.PROTECT, related_name='rfqs')
    # The procurement category group this RFQ serves. A mixed-category PR produces
    # one RFQ per (supplier, category); the RFQ only ever contains that category's
    # items (see ``RFQItem``). Null only for pre-migration RFQs.
    category = models.ForeignKey(
        Category, on_delete=models.PROTECT, null=True, blank=True, related_name='rfqs'
    )
    # Null for a manual / unregistered supplier - that supplier has no eProcure
    # account. Its name lives in ``manual_supplier_name`` as internal metadata
    # only and never appears in the generated RFQ PDF.
    supplier = models.ForeignKey(Supplier, on_delete=models.PROTECT, null=True, blank=True, related_name='rfqs')
    manual_supplier_name = models.CharField(max_length=255, blank=True)
    delivery_method = models.CharField(max_length=20, choices=DELIVERY_METHOD_CHOICES, default=DELIVERY_SYSTEM)
    created_by = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True, related_name='created_rfqs')
    subject = models.CharField(max_length=255)
    message = models.TextField()
    mode_of_procurement = models.CharField(max_length=200, blank=True)
    quotation_basis = models.CharField(max_length=10, choices=QUOTATION_BASIS_CHOICES, default=QUOTATION_BASIS_LOT)
    selection_type = models.CharField(
        max_length=32, choices=SELECTION_TYPE_CHOICES, default=SELECTION_CATEGORY_MATCH
    )
    abc = models.CharField(max_length=200, blank=True)
    quotation_no = models.CharField(max_length=100, blank=True)
    additional_notes = models.TextField(blank=True)
    # System-generated RFQ document (BAC → supplier). Never overwritten by a
    # supplier upload.
    pdf_file = models.CharField(max_length=500, blank=True)
    # Completed RFQ document uploaded by the supplier (printed, filled, signed,
    # scanned). Kept separate from ``pdf_file`` for auditability.
    submitted_pdf = models.CharField(max_length=500, blank=True)
    submitted_at = models.DateTimeField(null=True, blank=True)
    status = models.CharField(max_length=32, choices=STATUS_CHOICES, default=STATUS_DRAFT)
    sent_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    # Possible contract splitting (see api/rfq/procurement_checks.py): when an
    # SVP RFQ is issued while same-office, same-category SVP procurement this
    # year already brings the combined amount over the SVP ceiling, the BAC
    # must justify issuing it. Recorded once, at issue, for audit.
    splitting_justification = models.TextField(blank=True)
    splitting_justified_by = models.ForeignKey(
        User, on_delete=models.SET_NULL, null=True, blank=True, related_name='justified_rfqs',
    )
    # Kept alongside the FK so the justifier stays named if the account is removed.
    splitting_justified_by_username = models.CharField(max_length=255, blank=True)
    splitting_justified_at = models.DateTimeField(null=True, blank=True)
    # The check as it stood at that moment: related PRs, amounts, combined total.
    splitting_check = models.JSONField(null=True, blank=True)

    @property
    def supplier_display_name(self) -> str:
        if self.supplier_id:
            return self.supplier.company_name
        return self.manual_supplier_name or 'Unregistered supplier'

    @property
    def is_manual(self) -> bool:
        return self.delivery_method == self.DELIVERY_MANUAL or (self.supplier_id is None)

    def __str__(self):
        return f"{self.rfq_no or 'RFQ (draft)'} ({self.supplier_display_name})"


class RFQItem(models.Model):
    """The exact subset of PurchaseRequestItems an RFQ covers.

    Grouping items by category is a transaction concept - the PR items themselves
    are never duplicated. This pure join row makes "which PR items belong to this
    RFQ" deterministic. When an RFQ has no ``rfq_items`` (legacy), consumers fall
    back to every item on the PR.
    """

    rfq = models.ForeignKey(RFQ, on_delete=models.CASCADE, related_name='rfq_items')
    purchase_request_item = models.ForeignKey(
        PurchaseRequestItem, on_delete=models.CASCADE, related_name='rfq_items'
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        unique_together = ('rfq', 'purchase_request_item')

    def __str__(self):
        return f"{self.rfq_id} - item {self.purchase_request_item_id}"


class AuditLogQuerySet(models.QuerySet):
    def update(self, **kwargs):
        raise PermissionError('Audit log entries are append-only and cannot be updated.')

    def delete(self):
        raise PermissionError('Audit log entries are append-only and cannot be deleted.')


class AuditLog(models.Model):
    """The system-wide, append-only, tamper-evident audit trail.

    Written only through ``api.audit.record``. Each row's ``row_hash`` is a
    SHA-256 over its own fields and the previous row's hash, so changing or
    removing any row breaks the chain from that row on (see
    ``api.audit.verify_audit_chain`` and ``manage.py verify_audit_log``).
    The older, narrower logs (PRAuditLog, PRPostingLog, SupplierChangeLog)
    are kept as they are; this log adds to them.
    """

    ACTION_CREATED = 'created'
    ACTION_UPDATED = 'updated'
    ACTION_DELETED = 'deleted'
    ACTION_RESTORED = 'restored'
    ACTION_DEACTIVATED = 'deactivated'
    ACTION_REACTIVATED = 'reactivated'
    ACTION_APPROVED = 'approved'
    ACTION_REJECTED = 'rejected'
    ACTION_STATUS_CHANGED = 'status_changed'
    ACTION_SUBMITTED = 'submitted'
    ACTION_SENT = 'sent'
    ACTION_GENERATED = 'generated'
    ACTION_POSTED = 'posted'
    ACTION_UNPOSTED = 'unposted'
    ACTION_LOGIN = 'login'
    ACTION_LOGIN_FAILED = 'login_failed'
    ACTION_LOGOUT = 'logout'
    ACTION_PASSWORD_RESET = 'password_reset'
    ACTION_EXPORTED = 'exported'
    ACTION_CHOICES = [
        (ACTION_CREATED, 'Created'),
        (ACTION_UPDATED, 'Updated'),
        (ACTION_DELETED, 'Deleted'),
        (ACTION_RESTORED, 'Restored'),
        (ACTION_DEACTIVATED, 'Deactivated'),
        (ACTION_REACTIVATED, 'Reactivated'),
        (ACTION_APPROVED, 'Approved'),
        (ACTION_REJECTED, 'Rejected'),
        (ACTION_STATUS_CHANGED, 'Status changed'),
        (ACTION_SUBMITTED, 'Submitted'),
        (ACTION_SENT, 'Sent'),
        (ACTION_GENERATED, 'Generated'),
        (ACTION_POSTED, 'Posted'),
        (ACTION_UNPOSTED, 'Unposted'),
        (ACTION_LOGIN, 'Signed in'),
        (ACTION_LOGIN_FAILED, 'Sign-in failed'),
        (ACTION_LOGOUT, 'Signed out'),
        (ACTION_PASSWORD_RESET, 'Password reset'),
        (ACTION_EXPORTED, 'Exported'),
    ]

    actor_user = models.ForeignKey(User, on_delete=models.PROTECT, null=True, blank=True, related_name='+')
    # Copied as text so the entry still names its actor after account changes.
    actor_username = models.CharField(max_length=255, blank=True)
    actor_role = models.CharField(max_length=20, blank=True)
    action = models.CharField(max_length=20, choices=ACTION_CHOICES)
    entity_type = models.CharField(max_length=40)
    entity_id = models.BigIntegerField(null=True, blank=True)
    entity_label = models.CharField(max_length=255, blank=True)
    # {field: {"before": ..., "after": ...}} for changed fields only, or other
    # plain facts about the action. Never passwords, hashes, tokens or keys.
    changes = models.JSONField(default=dict, blank=True)
    reason = models.TextField(blank=True)
    ip_address = models.CharField(max_length=64, blank=True)
    user_agent = models.CharField(max_length=500, blank=True)
    created_at = models.DateTimeField(default=timezone.now, db_index=True)
    prev_hash = models.CharField(max_length=64, blank=True)
    row_hash = models.CharField(max_length=64, unique=True)

    objects = AuditLogQuerySet.as_manager()

    class Meta:
        db_table = 'audit_log'
        ordering = ['-id']
        indexes = [
            models.Index(fields=['entity_type', 'entity_id']),
            models.Index(fields=['action', 'created_at']),
        ]

    def save(self, *args, **kwargs):
        if not self._state.adding:
            raise PermissionError('Audit log entries are append-only and cannot be updated.')
        super().save(*args, **kwargs)

    def delete(self, *args, **kwargs):
        raise PermissionError('Audit log entries are append-only and cannot be deleted.')

    def __str__(self):
        return f"{self.created_at:%Y-%m-%d %H:%M} {self.actor_username or 'system'} {self.action} {self.entity_type} {self.entity_label}"


class AuditChainHead(models.Model):
    """One row holding the newest audit hash.

    ``api.audit.record`` locks this row (SELECT ... FOR UPDATE) while it
    appends, so concurrent writers take turns and the chain stays linear -
    also when the audit log itself is still empty.
    """

    key = models.CharField(max_length=20, primary_key=True, default='global')
    last_hash = models.CharField(max_length=64, blank=True)
    last_id = models.BigIntegerField(null=True, blank=True)


class ItemMatchCache(models.Model):
    """AI item-level supplier matches for one category group of one PR.

    ``input_hash`` covers the group's items, the suppliers' data sent to the
    model, the model name and the prompt version, so any change to them is a
    new entry and reopening an unchanged matching page needs no API call.
    Only AI results are stored; keyword fallbacks are recomputed each time.
    """

    purchase_request = models.ForeignKey(PurchaseRequest, on_delete=models.CASCADE, related_name='item_match_cache')
    category = models.CharField(max_length=255)
    input_hash = models.CharField(max_length=64)
    result = models.JSONField(default=dict)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        unique_together = ('purchase_request', 'category', 'input_hash')

    def __str__(self):
        return f"PR {self.purchase_request_id} / {self.category}"
