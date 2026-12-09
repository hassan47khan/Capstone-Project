"""0008: every database gets the categories and catalog, not only a seeded one."""

import importlib
from decimal import Decimal

import pytest
from django.apps import apps as django_apps

from subscriptions.models import Category, ServiceCatalogEntry
from subscriptions.seed import CATALOG, SYSTEM_CATEGORIES

migration = importlib.import_module("subscriptions.migrations.0008_system_categories_and_catalog")


def run_migration():
    migration.create_categories_and_catalog(django_apps, schema_editor=None)


@pytest.mark.django_db
def test_an_unseeded_database_gets_the_seven_system_categories_and_the_catalog():
    # Production as it was before 0008: migrated, never seeded.
    ServiceCatalogEntry.objects.all().delete()
    Category.objects.all().delete()

    run_migration()

    slugs = [slug for slug, _, _ in SYSTEM_CATEGORIES]
    system = Category.objects.filter(slug__in=slugs)
    assert sorted(c.slug for c in system) == sorted(slugs)
    assert all(c.is_system for c in system)
    names = set(ServiceCatalogEntry.objects.values_list("name", flat=True))
    assert names >= {entry.name for entry in CATALOG}


@pytest.mark.django_db
def test_running_it_again_adds_nothing_twice():
    run_migration()
    run_migration()

    assert Category.objects.filter(slug="ai-tools").count() == 1
    assert ServiceCatalogEntry.objects.filter(name="Netflix").count() == 1


@pytest.mark.django_db
def test_it_restores_a_missing_category_and_entry():
    ServiceCatalogEntry.objects.all().delete()
    Category.objects.filter(slug="news-media").delete()

    run_migration()

    assert Category.objects.get(slug="news-media").display_name == "News & Media"
    assert ServiceCatalogEntry.objects.count() == len(CATALOG)


@pytest.mark.django_db
def test_it_leaves_an_existing_catalog_entry_alone():
    run_migration()
    assert ServiceCatalogEntry.objects.filter(name="Netflix").update(default_price=Decimal("99.99"))

    run_migration()

    assert ServiceCatalogEntry.objects.get(name="Netflix").default_price == Decimal("99.99")
