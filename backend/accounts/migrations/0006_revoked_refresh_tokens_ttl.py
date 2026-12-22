from django.db import migrations

TTL_INDEX = "revoked_refresh_tokens_expires_at_ttl"


def create_ttl_index(apps, schema_editor):
    # Every refresh writes a row, about one per user per 15 minutes in the app,
    # and nothing removed them. Past `expires_at` the token fails on its own
    # date, so the row has nothing left to do. Made with PyMongo, because
    # Django has no TTL index option.
    collection = schema_editor.connection.get_collection("revoked_refresh_tokens")
    collection.create_index("expires_at", name=TTL_INDEX, expireAfterSeconds=0)


def drop_ttl_index(apps, schema_editor):
    schema_editor.connection.get_collection("revoked_refresh_tokens").drop_index(TTL_INDEX)


class Migration(migrations.Migration):

    dependencies = [
        ('accounts', '0005_login_failures_count_and_ttl'),
    ]

    operations = [
        migrations.RunPython(create_ttl_index, drop_ttl_index),
    ]
