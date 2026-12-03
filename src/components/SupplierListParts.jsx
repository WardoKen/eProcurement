// Pieces of the admin Suppliers list: the attention cell, the row's "⋯"
// menu, the quick tabs, the summary cards and the "More filters" popover.
// Helpers (counts, views, labels) live in lib/supplierAttention.js.
import { useEffect, useId, useRef, useState } from 'react'
import { Check, ChevronDown, MoreHorizontal, SlidersHorizontal } from 'lucide-react'
import { SUPPLIER_SUMMARY_CARDS, SUPPLIER_TABS } from '../lib/supplierAttention'

// Open/close state for a popover anchored to a button: closes on Escape
// (focus back on the button) and on a click outside both.
function usePopover() {
  const [open, setOpen] = useState(false)
  const triggerRef = useRef(null)
  const panelRef = useRef(null)
  const close = (refocus = true) => {
    setOpen(false)
    if (refocus) triggerRef.current?.focus()
  }
  useEffect(() => {
    if (!open) return undefined
    const onPointer = (event) => {
      if (panelRef.current?.contains(event.target) || triggerRef.current?.contains(event.target)) return
      setOpen(false)
    }
    const onKey = (event) => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        setOpen(false)
        triggerRef.current?.focus()
      }
    }
    document.addEventListener('mousedown', onPointer)
    document.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('mousedown', onPointer)
      document.removeEventListener('keydown', onKey, true)
    }
  }, [open])
  return { open, setOpen, close, triggerRef, panelRef }
}

function AttentionLine({ item }) {
  return (
    <span className={`attention-line level-${item.level || 'warning'}`}>
      <span className="attention-dot" aria-hidden="true" />
      <span>{item.message}</span>
    </span>
  )
}

// The most urgent item, then "+N more" opening the full list.
export function AttentionCell({ items, supplierName }) {
  const { open, setOpen, triggerRef, panelRef } = usePopover()
  const panelId = useId()
  if (!items.length) {
    return (
      <span className="attention-line level-ok">
        <Check size={13} aria-hidden="true" />
        <span>Up to date</span>
      </span>
    )
  }
  const [first, ...rest] = items
  return (
    <span className="attention-cell">
      <AttentionLine item={first} />
      {rest.length > 0 && (
        <span className="attention-more">
          <button
            ref={triggerRef}
            type="button"
            className="attention-more-btn"
            aria-expanded={open}
            aria-controls={panelId}
            aria-label={`${rest.length} more for ${supplierName}`}
            onClick={() => setOpen(!open)}
          >
            +{rest.length} more
          </button>
          {open && (
            <div ref={panelRef} id={panelId} className="list-popover attention-popover" role="dialog" aria-label={`Needs attention: ${supplierName}`}>
              <ul>
                {items.map((item, index) => (
                  <li key={`${item.code}-${index}`}><AttentionLine item={item} /></li>
                ))}
              </ul>
            </div>
          )}
        </span>
      )}
    </span>
  )
}

// A "⋯" actions menu. Each item: { key, label, onSelect, disabled, reason, danger }.
// A disabled item stays in the menu with its reason, focusable but inert.
// With `trigger` (content) the button shows it instead of "⋯" (the header's
// Import / Export menu).
export function RowActionsMenu({ label, items, trigger, triggerClassName = 'row-menu-trigger', align = 'right' }) {
  const { open, setOpen, close, triggerRef, panelRef } = usePopover()
  const menuId = useId()
  const itemRefs = useRef([])

  useEffect(() => {
    if (open) itemRefs.current[0]?.focus()
  }, [open])

  const move = (index) => {
    const count = items.length
    itemRefs.current[(index + count) % count]?.focus()
  }
  const onMenuKey = (event) => {
    const current = itemRefs.current.indexOf(document.activeElement)
    if (event.key === 'ArrowDown') { event.preventDefault(); move(current + 1) }
    else if (event.key === 'ArrowUp') { event.preventDefault(); move(current - 1) }
    else if (event.key === 'Home') { event.preventDefault(); move(0) }
    else if (event.key === 'End') { event.preventDefault(); move(items.length - 1) }
    else if (event.key === 'Tab') close(false)
  }

  return (
    <span className="row-menu">
      <button
        ref={triggerRef}
        type="button"
        className={triggerClassName}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={trigger ? undefined : label}
        onClick={() => setOpen(!open)}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown' && !open) { event.preventDefault(); setOpen(true) }
        }}
      >
        {trigger || <MoreHorizontal size={16} aria-hidden="true" />}
      </button>
      {open && (
        <div ref={panelRef} id={menuId} className={`list-popover row-menu-list align-${align}`} role="menu" aria-label={label} onKeyDown={onMenuKey}>
          {items.map((item, index) => {
            const reasonId = `${menuId}-${item.key}-reason`
            return (
              <button
                key={item.key}
                ref={(node) => { itemRefs.current[index] = node }}
                type="button"
                role="menuitem"
                tabIndex={-1}
                className={`row-menu-item${item.danger ? ' is-danger' : ''}`}
                aria-disabled={item.disabled || undefined}
                aria-describedby={item.disabled && item.reason ? reasonId : undefined}
                onClick={() => {
                  if (item.disabled) return
                  // Focus goes back to "⋯" first, so a dialog the item opens
                  // returns focus there when it closes.
                  close()
                  item.onSelect()
                }}
              >
                <span className="row-menu-label">{item.icon}{item.label}</span>
                {item.disabled && item.reason && <span id={reasonId} className="row-menu-reason">{item.reason}</span>}
              </button>
            )
          })}
        </div>
      )}
    </span>
  )
}

export function SupplierTabs({ counts, active, onSelect }) {
  const refs = useRef({})
  const onKey = (event, index) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key]
    if (!step) return
    event.preventDefault()
    const [next] = SUPPLIER_TABS[(index + step + SUPPLIER_TABS.length) % SUPPLIER_TABS.length]
    onSelect(next)
    refs.current[next]?.focus()
  }
  const selected = SUPPLIER_TABS.some(([key]) => key === active) ? active : null
  return (
    <div className="supplier-quick-tabs" role="tablist" aria-label="Supplier views">
      {SUPPLIER_TABS.map(([key, label], index) => (
        <button
          key={key}
          ref={(node) => { refs.current[key] = node }}
          type="button"
          role="tab"
          aria-selected={selected === key}
          aria-controls="supplier-list-panel"
          tabIndex={(selected || 'attention') === key ? 0 : -1}
          className="supplier-quick-tab"
          onClick={() => onSelect(key)}
          onKeyDown={(event) => onKey(event, index)}
        >
          {label}
          <span className="supplier-quick-count">{counts[key] ?? 0}</span>
        </button>
      ))}
    </div>
  )
}

// Clicking a card shows those suppliers; clicking it again goes back to Needs attention.
export function SupplierSummaryCards({ counts, active, onSelect }) {
  return (
    <ul className="supplier-summary-cards" aria-label="Supplier summary">
      {SUPPLIER_SUMMARY_CARDS.map(([key, label]) => {
        const count = counts[key] ?? 0
        return (
          <li key={key}>
            <button
              type="button"
              className={`supplier-summary-card card-${key}${count === 0 ? ' is-zero' : ''}`}
              aria-pressed={active === key}
              onClick={() => onSelect(active === key ? 'attention' : key)}
            >
              <span className="supplier-summary-count">{count}</span>
              <span className="supplier-summary-label">{label}</span>
            </button>
          </li>
        )
      })}
    </ul>
  )
}

export function MoreFiltersPopover({ count, onClear, children }) {
  const { open, setOpen, close, triggerRef, panelRef } = usePopover()
  const panelId = useId()
  return (
    <div className="more-filters">
      <button
        ref={triggerRef}
        type="button"
        className="btn-sm btn-secondary more-filters-trigger"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen(!open)}
      >
        <SlidersHorizontal size={14} aria-hidden="true" />
        More filters
        {count > 0 && <span className="more-filters-badge" aria-label={`${count} active`}>{count}</span>}
        <ChevronDown size={14} aria-hidden="true" />
      </button>
      {open && (
        <div ref={panelRef} id={panelId} className="list-popover more-filters-panel" role="dialog" aria-label="More filters">
          <div className="more-filters-fields">{children}</div>
          <div className="more-filters-actions">
            <button type="button" className="btn-sm btn-secondary" onClick={onClear} disabled={count === 0}>Clear filters</button>
            <button type="button" className="btn-sm btn-primary" onClick={() => close()}>Done</button>
          </div>
        </div>
      )}
    </div>
  )
}
