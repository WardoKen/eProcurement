"""Categories that often cover the same kind of item.

Used by the Assign Categories screen to notice when one Purchase Request's
items are split across related categories (for example a projector under
Audio and Visual Equipment and a camera under Photographic Equipment). Each
category gets its own RFQ, so the BAC is offered to keep such items under one
category. This is only a hint: nothing here changes a saved category.

Edit RELATED_CATEGORY_GROUPS to add or change a group. Names are matched to
the Category table ignoring case, spacing and "&" vs "and"; a name that is not
an active category is left out, and a group with fewer than two active
categories is not offered.
"""
from .models import Category

RELATED_CATEGORY_GROUPS = (
    ('Audio and Visual Equipment', 'Photographic Equipment'),
    ('Information Technology', 'Information Technology Parts & Peripheral'),
    ('Office Supplies and Devices', 'Office Equipment Supplies and Consumables'),
    ('Construction Materials and Supplies', 'Hardware and Construction Supplies'),
    ('Drugs and Medicines', 'Medical Supplies and Laboratory Instrument'),
)


def category_key(name):
    """A category name for comparison: lower case, single spaces, "&" read as "and"."""
    text = str(name or '').lower().replace('&', ' and ')
    return ' '.join(text.split())


def related_category_groups(groups=RELATED_CATEGORY_GROUPS):
    """The configured groups, as active category names spelled as in the DB.

    Groups with fewer than two active categories are dropped.
    """
    by_key = {
        category_key(name): name
        for name in Category.objects.filter(is_active=True).values_list('name', flat=True)
    }
    result = []
    for group in groups:
        names = []
        for name in group:
            actual = by_key.get(category_key(name))
            if actual and actual not in names:
                names.append(actual)
        if len(names) >= 2:
            result.append(names)
    return result
