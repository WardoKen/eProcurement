// Related categories on the Assign Categories screen.
//
// Each category gets its own RFQ, so when a PR's items are spread over
// categories that cover the same kind of item (the backend's
// api/related_categories.py groups), the BAC is offered to keep them under
// one category. An item counts under its chosen category, or under the AI
// suggestion while none is chosen.

// The category an item currently counts under: the BAC's choice, else the AI's.
export function effectiveCategory(item, assignments, aiSuggestions) {
  return assignments[item.id] || aiSuggestions[item.id]?.category || ''
}

// The related groups the items are split across: for each group with items
// under two or more of its categories, the categories in use (in group order)
// and the ids of the items under them.
export function splitRelatedGroups(items, assignments, aiSuggestions, groups) {
  const splits = []
  for (const group of groups || []) {
    const members = new Set(group)
    const used = new Set()
    const itemIds = []
    for (const item of items) {
      const category = effectiveCategory(item, assignments, aiSuggestions)
      if (!members.has(category)) continue
      used.add(category)
      itemIds.push(item.id)
    }
    if (used.size >= 2) splits.push({ categories: group.filter((name) => used.has(name)), itemIds })
  }
  return splits
}
