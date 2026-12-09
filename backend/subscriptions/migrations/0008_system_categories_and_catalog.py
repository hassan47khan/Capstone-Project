"""Create the seven system categories and the service catalog on every database.

Until this migration they came only from `seed_demo`, which must never run
against production (docs/ops/backend-deploy.md). So the deployed database had
no categories, every `POST /subscriptions` failed with "Choose a category.",
and the Gmail scan had no catalog to match services against.

Idempotent and non-destructive: categories are created or brought up to date
by slug; a catalog entry is added only when no entry of that name exists, so
an edited or seeded entry is left alone. `seed_demo` still resets both.
"""

from decimal import Decimal

from django.db import migrations

from subscriptions.seed import CATALOG, SYSTEM_CATEGORIES, derive_tint


def create_categories_and_catalog(apps, schema_editor):
    Category = apps.get_model("subscriptions", "Category")
    ServiceCatalogEntry = apps.get_model("subscriptions", "ServiceCatalogEntry")

    categories = {
        slug: Category.objects.update_or_create(
            slug=slug,
            defaults={"display_name": name, "color_token_key": key, "is_system": True},
        )[0]
        for slug, name, key in SYSTEM_CATEGORIES
    }

    for entry in CATALOG:
        ServiceCatalogEntry.objects.get_or_create(
            name=entry.name,
            defaults={
                "default_price": Decimal(entry.price),
                "category": categories[entry.category],
                "brand_hex": entry.brand,
                "tint_hex": entry.tint or derive_tint(entry.brand),
                "mark": entry.mark,
                "billing_cycle": entry.cycle.kind,
                "custom_cycle_count": entry.cycle.count,
                "custom_cycle_unit": entry.cycle.unit,
            },
        )


class Migration(migrations.Migration):
    dependencies = [
        ("subscriptions", "0007_merge_0005_charges_0006_subscription_is_private"),
    ]

    # Reversing leaves the rows: subscriptions point at these categories.
    operations = [
        migrations.RunPython(create_categories_and_catalog, migrations.RunPython.noop),
    ]
