# Admin toggles for the emails sent to the BAC Secretariat when there is new
# activity (a submitted PR, a new supplier registration, a supplier's profile
# changes, a submitted quotation, an uploaded completed RFQ). Every alert
# starts on, including the supplier-changes alert that was already sent
# unconditionally before this table existed.

from django.db import migrations, models


def seed_default_settings(apps, schema_editor):
    settings_model = apps.get_model('api', 'BACNotificationSettings')
    settings_model.objects.get_or_create(key='global')


class Migration(migrations.Migration):

    dependencies = [
        ('api', '0040_purchaserequest_signature_check'),
    ]

    operations = [
        migrations.CreateModel(
            name='BACNotificationSettings',
            fields=[
                ('key', models.CharField(default='global', max_length=20, primary_key=True, serialize=False)),
                ('enabled', models.BooleanField(default=True)),
                ('notify_new_pr', models.BooleanField(default=True)),
                ('notify_new_supplier', models.BooleanField(default=True)),
                ('notify_supplier_changes', models.BooleanField(default=True)),
                ('notify_quotation_submitted', models.BooleanField(default=True)),
                ('notify_completed_rfq', models.BooleanField(default=True)),
                ('updated_at', models.DateTimeField(auto_now=True)),
            ],
        ),
        migrations.RunPython(seed_default_settings, migrations.RunPython.noop),
    ]
