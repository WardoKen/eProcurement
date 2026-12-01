# A real link from a supplier-role login to its Supplier.
#
# Before this, login matched an account to a supplier by guessing: the
# supplier's email contains the username, or its contact person equals the
# account's full name. Editing either field in the supplier profile broke the
# match and locked the supplier out ("Supplier account not linked").
#
# The backfill links every supplier account the old guess still matches, and
# also accounts whose match was broken by a profile edit, by checking the
# email and contact-person values recorded in the supplier change log.

from django.db import migrations, models
import django.db.models.deletion


def _norm(value):
    return ' '.join((value or '').split()).lower()


def link_supplier_accounts(apps, schema_editor):
    User = apps.get_model('api', 'User')
    Supplier = apps.get_model('api', 'Supplier')
    SupplierChangeLog = apps.get_model('api', 'SupplierChangeLog')

    suppliers = list(Supplier.objects.order_by('-created_at'))
    history = {}
    for row in SupplierChangeLog.objects.filter(field_name__in=['email', 'contact_person']):
        bucket = history.setdefault(row.supplier_id, {'email': set(), 'contact_person': set()})
        for value in (row.old_value, row.new_value):
            if value:
                bucket[row.field_name].add(_norm(value))

    def email_match(supplier, username, use_history):
        emails = {_norm(supplier.email)}
        if use_history:
            emails |= history.get(supplier.id, {}).get('email', set())
        return any(username in email for email in emails if email)

    def contact_match(supplier, full_name, use_history):
        contacts = {_norm(supplier.contact_person)}
        if use_history:
            contacts |= history.get(supplier.id, {}).get('contact_person', set())
        return full_name in contacts

    for user in User.objects.filter(role__name='supplier', supplier__isnull=True):
        username = _norm(user.username)
        full_name = _norm(user.full_name)
        # The order login used: an email match (newest supplier first), then a
        # contact-person match - with today's values, then with past values.
        match = None
        for use_history in (False, True):
            if username:
                match = next((s for s in suppliers if email_match(s, username, use_history)), None)
            if match is None and full_name:
                match = next((s for s in suppliers if contact_match(s, full_name, use_history)), None)
            if match is not None:
                break
        if match is not None:
            user.supplier_id = match.id
            user.save(update_fields=['supplier'])


class Migration(migrations.Migration):

    dependencies = [
        ('api', '0041_bacnotificationsettings'),
    ]

    operations = [
        migrations.AddField(
            model_name='user',
            name='supplier',
            field=models.ForeignKey(
                blank=True, null=True, on_delete=django.db.models.deletion.SET_NULL,
                related_name='login_accounts', to='api.supplier',
            ),
        ),
        migrations.RunPython(link_supplier_accounts, migrations.RunPython.noop),
    ]
