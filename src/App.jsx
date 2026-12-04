import React from 'react'
import { createPortal } from 'react-dom'
import { BrowserRouter, Routes, Route, Link, Navigate, useNavigate, useSearchParams, useLocation } from 'react-router-dom'
import {
  Check,
  Eye,
  BriefcaseBusiness,
  Pencil,
  Plus,
  ClipboardList,
  LayoutDashboard,
  LogIn,
  LogOut,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  RefreshCw,
  Search,
  Trash2,
  Users,
  X,
  Menu,
  Bell,
  Phone,
  Mail,
  Edit2,
  FileText,
  TrendingUp,
  AlertTriangle,
  CheckCircle,
  Circle,
  CircleDot,
  Clock,
  AlertCircle,
  FileUp,
  Download,
  Send,
  Settings,
  Building2,
  Inbox,
  Store,
  UserCog,
  CircleUser,
  Sparkles,
  LoaderCircle,
  ScrollText,
  History,
  RotateCcw,
  UserX,
  UserCheck,
  XCircle,
} from 'lucide-react'
import DragDropUpload, {
  SignatureValidationPanel,
  FieldShell,
  SignatureBlock,
  AutoGrowTextarea,
} from './components/DragDropUpload'
import { bacVerificationsComplete } from './lib/signatureReview'
import { ChangeHistoryModal, EditedBySummary, FieldValue, ViewChangesButton } from './components/PRChangeHistory'
import { prChangeKey, usePrChanges } from './lib/prChanges'
import SupplierRegistration from './components/SupplierRegistration'
import ProcessGuide from './components/ProcessGuide'
import { BUSINESS_TYPE_DOCUMENT_RULE, MAX_OTHER_ELIGIBILITY_FILES, SUPPLIER_REQUIRED_DOCUMENTS } from './lib/supplierDocuments'
import PhoneField from './components/ui/PhoneField'
import GroupedDigitsInput from './components/ui/GroupedDigitsInput'
import { DEFAULT_PHONE_COUNTRY, findPhoneCountry, formatPhoneNumber, isValidPhoneNumber, parsePhoneInput } from './lib/phone'
import { TIN_EXAMPLE, formatTin, isValidTin, parseTin } from './lib/tin'
import Sidebar, { BrandMark } from './components/Sidebar'
import ThemeToggle from './components/ui/ThemeToggle'
import PipelineLine, { PipelineMini } from './components/ui/PipelineLine'
import { PIPELINE_STAGES, prPipelinePosition } from './lib/pipeline'
import { withViewTransition } from './lib/viewTransition'
import Breadcrumbs from './components/ui/Breadcrumbs'
import ErrorBoundary from './components/ui/ErrorBoundary'
import ToastProvider from './components/ui/ToastProvider'
import Modal from './components/ui/Modal'
import DocumentUploadCard from './components/ui/DocumentUploadCard'
import ConfirmDialog from './components/ui/ConfirmDialog'
import useConfirm from './components/ui/useConfirm'
import SupplierChangeLog from './components/SupplierChangeLog'
import CategoryProgress from './components/PRProgress'
import { partialReach, progressTone } from './lib/prProgress'
import { AttentionCell, MoreFiltersPopover, RowActionsMenu, SupplierSummaryCards, SupplierTabs } from './components/SupplierListParts'
import {
  SOURCE_TAGS, activeFilterCount, attentionItems, countSupplierViews, inSupplierView, needsAttention,
  rowDecision, supplierStatusPill, supplierSubtitle,
} from './lib/supplierAttention'
import { AddSupplierModal, ImportSuppliersModal, SupplierInvitePage } from './components/SupplierOnboarding'
import { INVITATION_STATUS_META, SUPPLIER_SOURCE_LABELS } from './lib/supplierOnboarding'
import { AuditTrailPage, ReasonDialog, RecordHistory, RecordHistoryModal } from './components/AuditTrail'
import {
  DeclaredDetails, DocumentCheckPanel, DocumentDetailFields, DocumentFlagBadge, DocumentFlagBadges,
} from './components/DocumentDetails'
import { checkedFields, complianceRemarkLines, detailProblems, effectiveChecks, formatValue, unmatchedFields } from './lib/documentDetails'
import BacNotificationSettings from './components/BacNotificationSettings'
import AccountProfile from './components/AccountProfile'
import PRPosting from './components/PRPosting'
import { SPLITTING_CODE, SplittingFlagBadge, SplittingJustificationDialog, SplittingLinkedNote, SplittingReviewNote } from './components/SplittingJustification'
import { useToast } from './components/ui/toast-context'
import { FieldError, RequiredLegend, RequiredMark } from './components/ui/FormParts'
import KpiTile from './components/ui/KpiTile'
import ProcurementStepper from './components/ui/ProcurementStepper'
import useTableControls from './components/ui/useTableControls'
import { DateRangeFields, Pagination, SortableHeader, TableToolbar } from './components/ui/TableParts'
import { apiFetch } from './lib/apiClient'
import { splitRelatedGroups } from './lib/relatedCategories'
import { productLines } from './lib/productLines'
import { exportQuery, localDateKey, withinDateRange } from './lib/dateRange'
import { UPLOAD_KINDS, acceptAttr, acceptedTypesLabel, fileTypeLabel, formatFileSize, validateFile } from './lib/fileValidation'
import './index.css'

// Auth/session state lives in sessionStorage so it is cleared when the browser
// (or its last tab) closes - opening the site fresh always starts logged out,
// while reloads and in-tab navigation keep the session. Any legacy copy left in
// localStorage by an older build is removed once on load so it can't resurface.
const AUTH_STORAGE_KEYS = ['eProcureUser', 'supplier_id', 'supplier_status']

// Maps the BAC review form's flat signatory field names to the signature
// detector's keys (see SIGNATURE_KEY_BY_BLOCK in DragDropUpload.jsx, which
// uses the Buyer upload wizard's split designation/name field names instead -
// the structured PurchaseRequest record only stores one name per signatory).
const ADMIN_SIGNATORY_DETECTOR_KEY = {
  requested_by: 'requested_by',
  funds_available_by: 'funds_available',
  approved_by: 'approved_by',
  twg_verified_by: 'twg',
}

try {
  AUTH_STORAGE_KEYS.forEach((key) => window.localStorage.removeItem(key))
} catch {
  // Storage may be unavailable (private mode / disabled cookies) - ignore.
}

const authStore = {
  get(key) {
    try { return window.sessionStorage.getItem(key) } catch { return null }
  },
  set(key, value) {
    try { window.sessionStorage.setItem(key, value) } catch { /* ignore */ }
  },
  remove(key) {
    try { window.sessionStorage.removeItem(key) } catch { /* ignore */ }
  },
  clear() {
    AUTH_STORAGE_KEYS.forEach((key) => authStore.remove(key))
  },
}

// "1 PR", "0 PRs", "3 suppliers" for KPI units.
const PIPELINE_STATION_KEYS = PIPELINE_STAGES.map((stage) => stage.key)

const pluralUnit = (count, singular) => (Number(count || 0) === 1 ? singular : `${singular}s`)

const formatPostingDate = (value) => new Date(value).toLocaleString('en-PH', {
  year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
})

// The PR's current posting as a procurement opportunity: posted explicitly by
// the BAC (see api/pr_posting.py), with when and by whom.
const formatPostingRecord = (pr) => {
  if (pr?.is_posted && pr?.posted_at) return `${formatPostingDate(pr.posted_at)}${pr.posted_by ? ` by ${pr.posted_by}` : ''}`
  return 'Not posted'
}

const SkeletonRows = ({ count = 4 }) => (
  <div className="skeleton-stack" aria-label="Loading content">
    {Array.from({ length: count }, (_, index) => (
      <div key={`skeleton-${index}`} className="skeleton-line" />
    ))}
  </div>
)

// Lightweight, dependency-free horizontal bar chart for status/category breakdowns.
const BreakdownBarList = ({ items, emptyLabel = 'No data yet.' }) => {
  const max = Math.max(1, ...items.map((item) => item.count || 0))
  if (items.length === 0) {
    return <div className="dashboard-empty-state"><span>{emptyLabel}</span></div>
  }
  return (
    <div className="stat-bar-list">
      {items.map((item) => {
        const pct = item.count > 0 ? Math.max((item.count / max) * 100, 3) : 0
        return (
          <div className="stat-bar-row" key={item.label}>
            <span className="stat-bar-label" title={item.label}>{item.label}</span>
            <div className="stat-bar-track">
              <div className="stat-bar-fill" style={{ width: `${pct}%` }} />
            </div>
            <span className="stat-bar-count">{item.count}</span>
          </div>
        )
      })}
    </div>
  )
}

const MONTH_LABELS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const formatMonthKey = (monthKey) => {
  const [year, month] = (monthKey || '').split('-').map(Number)
  if (!year || !month) return monthKey || ''
  return `${MONTH_LABELS[month - 1]} '${String(year).slice(2)}`
}

// Simple 6-column vertical bar chart for the PR volume trend.
const MonthlyTrendChart = ({ data, emptyLabel = 'No purchase requests yet.' }) => {
  const max = Math.max(1, ...data.map((point) => point.count || 0))
  if (data.length === 0) {
    return <div className="dashboard-empty-state"><span>{emptyLabel}</span></div>
  }
  return (
    <div className="trend-chart">
      {data.map((point) => {
        const heightPct = point.count > 0 ? Math.max((point.count / max) * 100, 6) : 0
        return (
          <div className="trend-chart-col" key={point.month}>
            <span className="trend-chart-value">{point.count}</span>
            <div className="trend-chart-bar-track">
              <div className="trend-chart-bar" style={{ height: `${heightPct}%` }} />
            </div>
            <span className="trend-chart-label">{formatMonthKey(point.month)}</span>
          </div>
        )
      })}
    </div>
  )
}

const EMPTY_DATE_RANGE = { from: '', to: '' }

// Fetches a file (CSV export, PDF report) from an admin endpoint and triggers
// a browser download. `path` may carry a query string (see exportQuery in
// lib/dateRange). A JSON error from the server is shown as its message.
const downloadFile = async (apiBaseUrl, path, filename, onError) => {
  try {
    const res = await apiFetch(`${apiBaseUrl.replace(/\/$/, '')}${path}`)
    if (!res.ok) {
      const body = await res.json().catch(() => ({}))
      throw new Error(body.message || (res.status >= 500
        ? `The server hit an error preparing this file (HTTP ${res.status}). Please try again; if it keeps happening, check the backend log.`
        : `The download failed (HTTP ${res.status}). Please try again.`))
    }
    const blob = await res.blob()
    const url = window.URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = filename
    document.body.appendChild(link)
    link.click()
    link.remove()
    window.URL.revokeObjectURL(url)
  } catch (error) {
    console.error(error)
    if (onError) onError(error?.message || 'The download failed. Please try again.')
  }
}

const HOME_STATION_NOTES = [
  'An End User uploads the signed PR. The BAC checks it and assigns the PR number.',
  'The BAC posts the PR as an opportunity for vendors in its categories.',
  'Each category group becomes an RFQ, sent to approved vendors.',
  'Vendors fill in, sign and upload their quotations for the BAC.',
]

const Home = () => (
  <div className="home">
    <section className="home-hero">
      <h1 className="home-display">Every purchase request, from signed form to vendor quotations.</h1>
      <div className="home-hero-side">
        <p className="home-lede">eProcure is how the Bids and Awards Committee of CTU Tuburan receives Purchase Requests, posts them to vendors and collects quotations, with a record at every step.</p>
        <div className="home-actions">
          <Link to="/opportunities" viewTransition className="btn-primary">Browse open opportunities</Link>
          <Link to="/process" viewTransition className="btn-outline">View the process</Link>
        </div>
      </div>
    </section>

    <section className="home-line" aria-labelledby="home-line-title">
      <h2 id="home-line-title" className="sr-only">The procurement line</h2>
      <PipelineLine variant="explain" notes={HOME_STATION_NOTES} label="The stages of a procurement in eProcure" animate />
    </section>

    <section className="home-roles" aria-labelledby="home-roles-title">
      <h2 id="home-roles-title">Who works on the line</h2>
      <div className="home-role-grid">
        <article>
          <h3>End users</h3>
          <p>Upload the original signed Purchase Request and follow it through every stage.</p>
          <Link to="/login" viewTransition>Sign in as an End User</Link>
        </article>
        <article>
          <h3>BAC Secretariat</h3>
          <p>Review requests, assign PR numbers, verify vendors, post opportunities and issue RFQs.</p>
          <Link to="/login" viewTransition>Sign in to the Admin portal</Link>
        </article>
        <article>
          <h3>Vendors</h3>
          <p>Keep eligibility documents current, receive RFQs in your categories and submit quotations.</p>
          <Link to="/supplier/register" viewTransition>Register as a vendor</Link>
        </article>
      </div>
    </section>

    <section className="home-notices" aria-labelledby="home-notices-title">
      <div className="home-notices-head">
        <h2 id="home-notices-title">BAC notices</h2>
        <Link to="/faq" viewTransition>Read the FAQ</Link>
      </div>
      <ul>
        <li><strong>Vendor registration</strong><p>New vendor registration deadline for the FY 2026 procurement cycle.</p></li>
        <li><strong>Compliance reminder</strong><p>Service providers must upload current BIR and PhilGEPS certificates.</p></li>
        <li><strong>BAC meeting</strong><p>Upcoming BAC meeting to review campus renovation bids on July 3.</p></li>
      </ul>
    </section>
  </div>
)

const Footer = () => (
  <footer className="site-footer">
    <div className="site-footer-inner">
      <div className="footer-left">
        <BrandMark size={32} />
        <h3>Disclaimer</h3>
        <p>
          The BAC team is not responsible for any typographical errors or misinformation presented here. The system
          only displays information provided by its clients; queries regarding postings should be directed to the
          contact person/s of the concerned party.
        </p>
      </div>

      <div className="footer-right">
        <div className="footer-block">
          <h3>Contact Information</h3>
          <ul>
            <li><Phone size={15} /> +6332 463 9313 </li>
            <li><Mail size={15} /> tuburan.campus@ctu.edu.ph</li>
          </ul>
        </div>

        <div className="footer-block">
          <h3>Office Address</h3>
          <p>Brgy 8, Poblacion, Tuburan, Cebu, Philippines</p>
          <a href="https://maps.app.goo.gl/KGsVXS2rXJCGeSge9" className="footer-link">View location on the map</a>
        </div>
      </div>
    </div>

    <div className="footer-bottom">Copyright © 2026, 4Loops Boys at the Back.</div>
  </footer>
)

export const Opportunities = () => {
  const apiBaseUrl = import.meta.env.VITE_API_BASE_URL || 'http://127.0.0.1:8000'

  const [categories, setCategories] = React.useState([])
  const [catLoading, setCatLoading] = React.useState(true)
  const [catError, setCatError] = React.useState('')
  const [selectedCategory, setSelectedCategory] = React.useState(null)
  const [categoryPRs, setCategoryPRs] = React.useState([])
  const [prLoading, setPrLoading] = React.useState(false)
  const [prError, setPrError] = React.useState('')

  // catLoading starts true and apiBaseUrl is a build-time constant, so the
  // effect only runs once and has no loading state to reset.
  React.useEffect(() => {
    apiFetch(`${apiBaseUrl}/api/categories/`)
      .then((r) => {
        if (!r.ok) throw new Error(`Server error ${r.status}`)
        return r.json()
      })
      .then((data) => {
        setCategories(data)
        setCatLoading(false)
      })
      .catch(() => {
        setCatError('Failed to load categories. Please try again.')
        setCatLoading(false)
      })
  }, [apiBaseUrl])

  const handleCategoryClick = (cat) => {
    setSelectedCategory(cat)
    setPrLoading(true)
    setPrError('')
    setCategoryPRs([])
    // Only Purchase Requests the BAC has posted (no sign-in needed).
    apiFetch(`${apiBaseUrl}/api/public/opportunities/?category=${encodeURIComponent(cat.name)}`)
      .then((r) => {
        if (!r.ok) throw new Error(`Server error ${r.status}`)
        return r.json()
      })
      .then((data) => {
        setCategoryPRs(Array.isArray(data.opportunities) ? data.opportunities : [])
        setPrLoading(false)
      })
      .catch(() => {
        setPrError('Failed to load opportunities for this category.')
        setPrLoading(false)
      })
  }

  const pageSize = 12
  const [currentPage, setCurrentPage] = React.useState(1)
  const totalPages = Math.ceil(categories.length / pageSize)
  const pageItems = categories.slice((currentPage - 1) * pageSize, currentPage * pageSize)

  const totalOpportunities = categories.reduce((sum, item) => sum + (item.count || 0), 0)

  // Generate smart page numbers with ellipsis
  const getPageNumbers = () => {
    const pages = []
    const maxVisible = 5
    const halfVisible = Math.floor(maxVisible / 2)

    if (totalPages <= maxVisible + 2) {
      return Array.from({ length: totalPages }, (_, i) => i + 1)
    }

    pages.push(1)

    const rangeStart = Math.max(2, currentPage - halfVisible)
    const rangeEnd = Math.min(totalPages - 1, currentPage + halfVisible)

    if (rangeStart > 2) {
      pages.push('...')
    }

    for (let i = rangeStart; i <= rangeEnd; i++) {
      pages.push(i)
    }

    if (rangeEnd < totalPages - 1) {
      pages.push('...')
    }

    pages.push(totalPages)

    return pages
  }

  if (selectedCategory) {
    return (
      <div className="page-content">
        <div className="category-detail-header">
          <button className="btn-secondary" onClick={() => { setSelectedCategory(null); setCategoryPRs([]) }}><ChevronLeft size={15} aria-hidden="true" /> Back to categories</button>
          <h1>{selectedCategory.name}</h1>
          <p>{selectedCategory.count} open {selectedCategory.count === 1 ? 'opportunity' : 'opportunities'} in this category</p>
        </div>

        {prLoading && (
          <div className="skeleton-stack" style={{ marginTop: 16 }}>
            {[1, 2, 3].map((n) => <div key={n} className="skeleton-line" style={{ height: 44 }} />)}
          </div>
        )}

        {prError && <div className="alert alert-error" style={{ marginTop: 16 }}>{prError}</div>}

        {!prLoading && !prError && (
          <div className="opportunity-table-wrapper" style={{ marginTop: 16 }}>
            <table className="opportunity-table">
              <thead>
                <tr>
                  <th scope="col">PR No.</th>
                  <th scope="col">Purpose</th>
                  <th scope="col">Office / Section</th>
                  <th scope="col">Items</th>
                  <th scope="col">ABC (₱)</th>
                  <th scope="col">Posted</th>
                </tr>
              </thead>
              <tbody>
                {categoryPRs.map((pr) => (
                  <tr key={pr.id}>
                    <td style={{ fontWeight: 600, color: 'var(--ink)' }}>{pr.pr_no}</td>
                    <td>{pr.purpose || '—'}</td>
                    <td>{pr.office_section || '—'}</td>
                    <td>
                      {pr.items?.length
                        ? pr.items.map((item) => `${item.description} (${item.quantity} ${item.unit})`.trim()).join('; ')
                        : '—'}
                    </td>
                    <td style={{ fontWeight: 600 }}>₱{Number(pr.abc || 0).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                    <td>{pr.posted_at ? new Date(pr.posted_at).toLocaleDateString('en-PH', { dateStyle: 'medium' }) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>

            {categoryPRs.length === 0 && (
              <div style={{ padding: '40px 20px', textAlign: 'center', color: 'var(--ink-2)' }}>
                No opportunities found in this category. Check back soon!
              </div>
            )}
          </div>
        )}
      </div>
    )
  }

  return (
    <div className="page-content">
      <div className="table-header">
        <div>
          <h1>Open Opportunities</h1>
          <p>Click on a category to see open opportunities. Browse current procurement categories and view available bids.</p>
        </div>
        <div className="table-summary">
          {!catLoading && !catError && (
            <>
              <div>{categories.length} categories</div>
              <div>{totalOpportunities} open opportunities</div>
            </>
          )}
        </div>
      </div>

      {catError && <div className="alert alert-error" style={{ marginBottom: 16 }}>{catError}</div>}

      {catLoading ? (
        <div className="skeleton-stack">
          {Array.from({ length: 12 }, (_, i) => (
            <div key={i} className="skeleton-line" style={{ height: 44 }} />
          ))}
        </div>
      ) : (
        <>
          <div className="opportunity-table-wrapper">
            <table className="opportunity-table">
              <thead>
                <tr>
                  <th>Number</th>
                  <th>Category</th>
                  <th>No. Of Opportunities</th>
                </tr>
              </thead>
              <tbody>
                {pageItems.map((item, index) => (
                  <tr key={item.id} onClick={() => handleCategoryClick(item)} className="clickable-row">
                    {/* Row number across pages (1, 2, 3...), not the category's database id. */}
                    <td>{(currentPage - 1) * pageSize + index + 1}</td>
                    <td className="category-link">
                      <button type="button" className="link-like" onClick={(event) => { event.stopPropagation(); handleCategoryClick(item) }}>
                        {item.name}
                      </button>
                    </td>
                    <td>{item.count}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="pagination-controls">
            <div className="pagination-info">
              <span className="pagination-text">Page <strong>{currentPage}</strong> of <strong>{totalPages}</strong></span>
              <span className="pagination-separator">•</span>
              <span className="pagination-text">Showing {pageItems.length} of {categories.length} categories</span>
            </div>

            <div className="pagination-nav">
              <button
                className="btn-secondary btn-pagination"
                disabled={currentPage === 1}
                onClick={() => setCurrentPage(1)}
                title="First page"
              >
                ⟨⟨
              </button>
              <button
                className="btn-secondary btn-pagination"
                disabled={currentPage === 1}
                onClick={() => setCurrentPage((page) => Math.max(1, page - 1))}
                title="Previous page"
              >
                ⟨ Previous
              </button>

              <div className="pagination-pages">
                {getPageNumbers().map((page, index) => {
                  if (page === '...') {
                    return (
                      <span key={`ellipsis-${index}`} className="pagination-ellipsis">
                        …
                      </span>
                    )
                  }
                  return (
                    <button
                      key={page}
                      className={`pagination-page ${page === currentPage ? 'active' : ''}`}
                      onClick={() => setCurrentPage(page)}
                    >
                      {page}
                    </button>
                  )
                })}
              </div>

              <button
                className="btn-secondary btn-pagination"
                disabled={currentPage === totalPages}
                onClick={() => setCurrentPage((page) => Math.min(totalPages, page + 1))}
                title="Next page"
              >
                Next ⟩
              </button>
              <button
                className="btn-secondary btn-pagination"
                disabled={currentPage === totalPages}
                onClick={() => setCurrentPage(totalPages)}
                title="Last page"
              >
                ⟩⟩
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  )
}

const FAQ = () => (
  <div className="page-content">
    <div className="faq-container">
      <h1>Frequently Asked Questions & Help</h1>
      <p className="faq-intro">Find answers to common questions about eProcure and the procurement process.</p>

      <div className="faq-grid">
        {/* General Section */}
        <section className="faq-section">
          <h2>General</h2>
          
          <details className="faq-item">
            <summary><strong>What is eProcure?</strong></summary>
            <p>eProcure is the BAC's digital procurement platform that streamlines the purchase request and vendor matching process. It enables efficient procurement by digitizing workflows and automating communications.</p>
          </details>

          <details className="faq-item">
            <summary><strong>How do I access my account?</strong></summary>
            <p>Go to the login page, choose your role (End User or Vendor), and enter your username and password. Vendors create their own account with "Register as Vendor" on the login page. End User accounts are created by the BAC Secretariat; End Users cannot register themselves.</p>
          </details>

          <details className="faq-item">
            <summary><strong>I received an email asking me to set my password. What is it?</strong></summary>
            <p>When the BAC Secretariat creates an End User account for you, eProcure emails your username and a link to set your own password. Open the link, choose a password, then log in with your username and the new password. The link works for 3 days; if it has expired, use "Forgot Password" on the login page to get a new one.</p>
          </details>

          <details className="faq-item">
            <summary><strong>I forgot my password. What should I do?</strong></summary>
            <p>Click "Forgot Password" on the login page and enter your username or registered email. If an account is found, we'll email you a link to reset your password yourself - no need to contact the BAC office. The link expires after 30 minutes and can be used once.</p>
          </details>
        </section>

        {/* End User Section */}
        <section className="faq-section">
          <h2>End User Portal</h2>
          
          <details className="faq-item">
            <summary><strong>How do I submit a Purchase Request?</strong></summary>
            <p>Log in to your End User account and, on the Dashboard, upload your signed PR under "Submit a Purchase Request". eProcure reads the details from the document (OCR) so you can check them before submitting. The BAC Secretariat then reviews the request and assigns its PR number before vendor matching begins.</p>
          </details>

          <details className="faq-item">
            <summary><strong>What file formats are accepted for PR uploads?</strong></summary>
            <p>PDF, JPG, JPEG, or PNG, up to 10 MB. Make sure the PR is clearly scanned or photographed so the details are read correctly.</p>
          </details>

          <details className="faq-item">
            <summary><strong>How can I track my Purchase Request status?</strong></summary>
            <p>Every PR you submit appears in the Live Status tab, where you can open each one to see its current status and PR number. eProcure also emails you when the BAC receives your PR and when it is placed under review with a PR number, and may email you about later status changes, depending on the BAC's notification settings.</p>
          </details>

          <details className="faq-item">
            <summary><strong>Can I edit a Purchase Request after submission?</strong></summary>
            <p>Once submitted to BAC, direct edits are not available through eProcure. If corrections are needed, contact BAC staff with details, and they can assist with amendments.</p>
          </details>
        </section>

        {/* Supplier Section */}
        <section className="faq-section">
          <h2>Vendor Portal</h2>
          
          <details className="faq-item">
            <summary><strong>How do I register as a vendor?</strong></summary>
            <p>Click "Register as Vendor" on the login page and complete the registration form: company details, contact information (with your phone number and TIN), the procurement categories you supply, and the required documents. The BAC reviews your submission, and you'll receive an email once your registration is approved.</p>
          </details>

          <details className="faq-item">
            <summary><strong>What documents are required for vendor registration?</strong></summary>
            <p>Required: {SUPPLIER_REQUIRED_DOCUMENTS.map((doc) => doc.label).join(', ')}, plus the registration that matches your business type: {BUSINESS_TYPE_DOCUMENT_RULE}. You may also attach up to {MAX_OTHER_ELIGIBILITY_FILES} other eligibility documents. Each file must be a PDF, JPG, JPEG, or PNG of up to 10 MB, and all documents must be valid and current.</p>
          </details>

          <details className="faq-item">
            <summary><strong>My account is showing "Pending Review". What does this mean?</strong></summary>
            <p>Your registration, or a change to your profile, is waiting to be verified by the BAC. Any change you make after approval (company details, contact information, categories or a resubmitted document) goes back to the BAC for review, and you won't see new opportunities until it is approved; RFQs you already received are not affected. Once it is approved, you'll receive an email at your registered address and can start receiving RFQs. If your status changes to "For Compliance", the BAC needs additional or corrected documents - contact the BAC office for the details.</p>
          </details>

          <details className="faq-item">
            <summary><strong>How do I respond to a Request for Quotation (RFQ)?</strong></summary>
            <p>When the BAC sends you an RFQ, you'll receive it by email with the RFQ PDF attached, and it also appears under "RFQs" in your portal. Print the RFQ, fill in the vendor fields (brand/model, unit prices, totals, contact information), and sign it. Then scan it as a single PDF (up to 10 MB) and upload it under "Completed RFQ Submission" on that RFQ's page.</p>
          </details>

          <details className="faq-item">
            <summary><strong>Can I change my completed RFQ after uploading it?</strong></summary>
            <p>Yes, while the RFQ is still open for a response. Use "Replace Submission" on the RFQ's page to upload a corrected PDF; it replaces your earlier upload. Once the RFQ is closed, contact the BAC office for any changes.</p>
          </details>
        </section>

        {/* Technical Section */}
        <section className="faq-section">
          <h2>Technical & Account</h2>
          
          <details className="faq-item">
            <summary><strong>Is there a mobile app for eProcure?</strong></summary>
            <p>eProcure is accessible through web browsers on any device (desktop, tablet, mobile). A dedicated mobile app is not currently available, but the website is responsive and mobile-friendly.</p>
          </details>

          <details className="faq-item">
            <summary><strong>What browsers are supported?</strong></summary>
            <p>eProcure works best with modern browsers: Chrome, Firefox, Safari, and Edge (latest versions). We recommend updating your browser for the best experience.</p>
          </details>

          <details className="faq-item">
            <summary><strong>I'm having technical issues. Who should I contact?</strong></summary>
            <p>For technical support, account issues, or system problems, please contact the BAC office with a description of the issue. They can help troubleshoot or escalate to our technical team.</p>
          </details>
        </section>

        {/* Contact Section */}
        <section className="faq-section">
          <h2>Contact & Support</h2>
          
          <details className="faq-item">
            <summary><strong>How do I contact BAC support?</strong></summary>
            <p>Reach out to the BAC office through your institution's procurement department or direct BAC contact. Include your account username, the issue description, and any relevant PR/RFQ numbers.</p>
          </details>

          <details className="faq-item">
            <summary><strong>What are BAC's business hours?</strong></summary>
            <p>BAC typically operates during standard government office hours (8:00 AM - 5:00 PM, Monday-Friday). Response times may vary based on inquiry volume.</p>
          </details>
        </section>
      </div>
    </div>
  </div>
)

const Login = () => {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const initialRole = searchParams.get('role') || 'buyer'
  const [role, setRole] = React.useState(initialRole)
  const [showPassword, setShowPassword] = React.useState(false)
  const [fieldErrors, setFieldErrors] = React.useState({})
  const [formError, setFormError] = React.useState('')
  const [submitting, setSubmitting] = React.useState(false)
  const toast = useToast()
  const resetSucceeded = searchParams.get('reset') === 'success'
  const setupSucceeded = searchParams.get('reset') === 'setup'
  const inviteAccepted = searchParams.get('invite') === 'accepted'
  const roleLabels = { admin: 'Admin', buyer: 'End User', supplier: 'Vendor' }

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (submitting) return

    const form = e.currentTarget
    const fd = new FormData(form)
    const username = (fd.get('username') || '').toString().trim()
    const password = (fd.get('password') || '').toString()
    const selectedRole = (fd.get('role') || role || 'buyer').toString()

    const nextErrors = {}
    if (!username) nextErrors.username = 'Enter your username.'
    if (!password) nextErrors.password = 'Enter your password.'
    setFieldErrors(nextErrors)
    setFormError('')
    if (Object.keys(nextErrors).length) {
      form.querySelector(nextErrors.username ? '[name="username"]' : '[name="password"]')?.focus()
      return
    }

    setSubmitting(true)
    try {
      const apiBaseUrl = import.meta.env.VITE_API_BASE_URL || 'http://127.0.0.1:8000'

      try {
        const response = await apiFetch(`${apiBaseUrl}/api/login/`, {
          method: 'POST',
          mode: 'cors',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username, password, role: selectedRole }),
        })

        const result = await response.json()
        if (!response.ok) {
          setFormError(result.message || 'Login failed. Check your role, username and password.')
          return
        }

        const user = result.user
        authStore.set('eProcureUser', JSON.stringify(user))

        if (user.role === 'supplier') {
          if (user.supplier_id) {
            authStore.set('supplier_id', user.supplier_id.toString())
          }
          if (user.supplier_status) {
            authStore.set('supplier_status', user.supplier_status)
          }
        }

        // If supplier, fetch their supplier profile ID
        if (user.role === 'supplier' && !user.supplier_id) {
          try {
            const suppliersRes = await apiFetch(`${apiBaseUrl}/api/suppliers/`)
            if (suppliersRes.ok) {
              const suppliers = await suppliersRes.json()
              // Try to find supplier by email or other identifier
              if (suppliers.length > 0) {
                authStore.set('supplier_id', suppliers[0].id.toString())
                user.supplier_id = suppliers[0].id
                authStore.set('eProcureUser', JSON.stringify(user))
              }
            }
            if (user.supplier_status) {
              authStore.set('supplier_status', user.supplier_status)
            }
          } catch (err) {
            console.error('Failed to fetch vendor profile:', err)
          }
        }

        toast.success(`Signed in as ${roleLabels[user.role] || user.role}.`)
        if (user.role === 'admin') {
          navigate('/admin')
        } else if (user.role === 'buyer') {
          navigate('/enduser')
        } else if (user.role === 'supplier') {
          navigate('/supplier')
        } else {
          navigate('/')
        }
      } catch (error) {
        console.error(error)
        setFormError('Unable to reach the authentication server. Check your connection and try again.')
      }
    } catch (error) {
      console.error(error)
      setFormError('Unable to reach the authentication server. Check your connection and try again.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="login-page">
      <section className="login-context" aria-labelledby="login-context-title">
        <h2 id="login-context-title" className="login-statement">Procurement for CTU Tuburan, from request to quotation.</h2>
        <PipelineLine
          variant="explain"
          label="Who acts at each stage"
          notes={['End User', 'BAC Secretariat', 'BAC Secretariat', 'Vendor']}
        />
      </section>
      <div className="login-panel">
        <div className="login-form-container">
          <h1>Sign in</h1>
          <p className="login-form-intro">Choose your role, then use the username and password issued for your account.</p>
          {resetSucceeded && (
            <div className="alert alert-success" role="status">
              Your password has been reset. Please log in with your new password.
            </div>
          )}
          {setupSucceeded && (
            <div className="alert alert-success" role="status">
              Your password is set. Log in with your username and new password.
            </div>
          )}
          {inviteAccepted && (
            <div className="alert alert-success" role="status">
              Your vendor account is ready. Sign in, then complete your Company Profile and upload your documents for BAC verification.
            </div>
          )}
          {formError && (
            <div className="alert alert-error" role="alert">{formError}</div>
          )}
          <form className="login-form" onSubmit={handleSubmit} noValidate aria-busy={submitting || undefined}>
            <div className="form-field">
              <label htmlFor="login-role">Sign in as</label>
              <select id="login-role" name="role" value={role} onChange={(e) => setRole(e.target.value)} className="form-select">
                <option value="">Select Login as</option>
                <option value="buyer">End User</option>
                <option value="supplier">Vendor</option>
                <option value="admin">Admin</option>
              </select>
            </div>

            <div className="form-field">
              <label htmlFor="login-username">Username<RequiredMark /></label>
              <input
                id="login-username"
                name="username"
                type="text"
                placeholder="Username"
                autoComplete="username"
                required
                aria-invalid={fieldErrors.username ? true : undefined}
                aria-describedby={fieldErrors.username ? 'login-username-error' : undefined}
                onChange={() => fieldErrors.username && setFieldErrors((prev) => ({ ...prev, username: '' }))}
              />
              <FieldError id="login-username-error">{fieldErrors.username}</FieldError>
            </div>

            <div className="form-field password-field">
              <label htmlFor="login-password">Password<RequiredMark /></label>
              <div className="password-input-wrapper">
                <input
                  id="login-password"
                  name="password"
                  type={showPassword ? 'text' : 'password'}
                  placeholder="Password"
                  autoComplete="current-password"
                  required
                  aria-invalid={fieldErrors.password ? true : undefined}
                  aria-describedby={fieldErrors.password ? 'login-password-error' : undefined}
                  onChange={() => fieldErrors.password && setFieldErrors((prev) => ({ ...prev, password: '' }))}
                />
                <button
                  type="button"
                  className="password-toggle"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  aria-pressed={showPassword}
                >
                  {showPassword ? (
                    <svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M17.94 17.94A10.97 10.97 0 0 1 12 20c-5 0-9.27-3-11-7 1.18-2.54 3.16-4.7 5.57-5.88" />
                      <path d="M1 1l22 22" />
                      <path d="M9.88 9.88A3 3 0 0 0 14.12 14.12" />
                      <path d="M14.12 9.88a3 3 0 0 1-4.24 4.24" />
                    </svg>
                  ) : (
                    <svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                      <circle cx="12" cy="12" r="3" />
                    </svg>
                  )}
                </button>
              </div>
              <FieldError id="login-password-error">{fieldErrors.password}</FieldError>
            </div>

            <button type="submit" className="btn-login login-submit" disabled={submitting}>{submitting ? 'Signing in…' : 'Log In'}</button>
            <button type="button" className="btn-outline login-forgot" onClick={() => navigate('/forgot-password')}>Forgot Password</button>
          </form>
          <div className="login-register">
            <p>New vendor? Register to receive RFQs in your categories.</p>
            <button type="button" className="btn-secondary" onClick={() => navigate('/supplier/register')}>Register as Vendor</button>
          </div>
        </div>
      </div>
    </div>
  )
}

// A password-reset request must never let the caller tell "no such account"
// apart from "email sent" - the confirmation below is shown unconditionally,
// regardless of what the backend actually did (see api.views.forgot_password).
const ForgotPassword = () => {
  const navigate = useNavigate()
  const [identifier, setIdentifier] = React.useState('')
  const [submitting, setSubmitting] = React.useState(false)
  const [submitted, setSubmitted] = React.useState(false)
  const apiBaseUrl = import.meta.env.VITE_API_BASE_URL || 'http://127.0.0.1:8000'

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (submitting) return
    setSubmitting(true)
    try {
      await apiFetch(`${apiBaseUrl}/api/forgot-password/`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username_or_email: identifier.trim() }),
      })
    } catch (error) {
      console.error(error)
      // Network failures are not surfaced differently either - the same
      // confirmation is shown either way, below.
    } finally {
      setSubmitting(false)
      setSubmitted(true)
    }
  }

  return (
    <div className="login-page">
      <div className="login-container">
        <div className="login-form-container">
          <h2>Forgot password</h2>
          {submitted ? (
            <>
              <div className="alert alert-success" role="status">
                If an account exists for that username or email, a password reset link has been sent. Please check your inbox.
              </div>
              <div className="form-actions login-actions">
                <button type="button" className="btn-login" onClick={() => navigate('/login')}>Back to Log In</button>
              </div>
            </>
          ) : (
            <form className="login-form" onSubmit={handleSubmit}>
              <p className="helper-text" id="forgot-help">Enter your username or the email address on your account and we'll send you a link to reset your password.</p>
              <div className="form-field">
                <label htmlFor="forgot-identifier">Username or email<RequiredMark /></label>
                <input
                  id="forgot-identifier"
                  name="identifier"
                  type="text"
                  placeholder="Username or Email"
                  autoComplete="username"
                  aria-describedby="forgot-help"
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  required
                />
              </div>
              <div className="form-actions login-actions">
                <button type="button" className="btn-outline" onClick={() => navigate('/login')}>Cancel</button>
                <button type="submit" className="btn-login" disabled={submitting}>{submitting ? 'Sending...' : 'Send Reset Link'}</button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  )
}

const ResetPassword = () => {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const token = (searchParams.get('token') || '').trim()
  // The link in a new End User's welcome email: same flow, first password.
  const isSetup = searchParams.get('setup') === '1'
  const heading = isSetup ? 'Set your password' : 'Reset password'
  const [password, setPassword] = React.useState('')
  const [confirmPassword, setConfirmPassword] = React.useState('')
  const [error, setError] = React.useState('')
  const [fieldErrors, setFieldErrors] = React.useState({})
  const [submitting, setSubmitting] = React.useState(false)
  const [tokenRejected, setTokenRejected] = React.useState(false)
  const apiBaseUrl = import.meta.env.VITE_API_BASE_URL || 'http://127.0.0.1:8000'

  const handleSubmit = async (e) => {
    e.preventDefault()
    setError('')

    if (password.length < 8) {
      setFieldErrors({ password: 'Password must be at least 8 characters long.' })
      document.getElementById('reset-password')?.focus()
      return
    }
    if (password !== confirmPassword) {
      setFieldErrors({ confirmPassword: 'Passwords do not match.' })
      document.getElementById('reset-confirm-password')?.focus()
      return
    }
    setFieldErrors({})

    setSubmitting(true)
    try {
      const response = await apiFetch(`${apiBaseUrl}/api/reset-password/`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, new_password: password }),
      })
      const result = await response.json().catch(() => null)
      if (!response.ok) {
        setTokenRejected(true)
        setError(result?.message || 'This password reset link is invalid or has expired.')
        return
      }
      navigate(isSetup ? '/login?reset=setup' : '/login?reset=success')
    } catch (err) {
      console.error(err)
      setError('Unable to reach the server. Please try again.')
    } finally {
      setSubmitting(false)
    }
  }

  if (!token || tokenRejected) {
    return (
      <div className="login-page">
        <div className="login-container">
          <div className="login-form-container">
            <h2>{heading}</h2>
            <div className="alert alert-error" role="alert">
              {error || (isSetup
                ? 'This account setup link is invalid or has expired. Request a new link below, using your username or email.'
                : 'This password reset link is invalid or missing. Please request a new one.')}
            </div>
            <div className="form-actions login-actions">
              <button type="button" className="btn-login" onClick={() => navigate('/forgot-password')}>Request a New Link</button>
            </div>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="login-page">
      <div className="login-container">
        <div className="login-form-container">
          <h2>{heading}</h2>
          {isSetup && (
            <p className="login-form-intro">Choose a password for your eProcure End User account. You will use it with your username to sign in.</p>
          )}
          <form className="login-form" onSubmit={handleSubmit} noValidate>
            <div className="form-field">
              <label htmlFor="reset-password">New password<RequiredMark /></label>
              <input
                id="reset-password"
                type="password"
                placeholder="New Password"
                autoComplete="new-password"
                value={password}
                onChange={(e) => { setPassword(e.target.value); if (fieldErrors.password) setFieldErrors({}) }}
                minLength={8}
                required
                aria-invalid={fieldErrors.password ? true : undefined}
                aria-describedby={fieldErrors.password ? 'reset-password-error' : 'reset-password-hint'}
              />
              <p className="field-hint" id="reset-password-hint">At least 8 characters.</p>
              <FieldError id="reset-password-error">{fieldErrors.password}</FieldError>
            </div>
            <div className="form-field">
              <label htmlFor="reset-confirm-password">Confirm new password<RequiredMark /></label>
              <input
                id="reset-confirm-password"
                type="password"
                placeholder="Confirm New Password"
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => { setConfirmPassword(e.target.value); if (fieldErrors.confirmPassword) setFieldErrors({}) }}
                minLength={8}
                required
                aria-invalid={fieldErrors.confirmPassword ? true : undefined}
                aria-describedby={fieldErrors.confirmPassword ? 'reset-confirm-error' : undefined}
              />
              <FieldError id="reset-confirm-error">{fieldErrors.confirmPassword}</FieldError>
            </div>
            {error && (
              <div className="alert alert-error" role="alert">{error}</div>
            )}
            <div className="form-actions login-actions">
              <button type="button" className="btn-outline" onClick={() => navigate('/login')}>Cancel</button>
              <button type="submit" className="btn-login" disabled={submitting}>{submitting ? 'Saving...' : isSetup ? 'Set Password' : 'Reset Password'}</button>
            </div>
          </form>
        </div>
      </div>
    </div>
  )
}

// ─── WorkflowStepper ─────────────────────────────────────────────────────────

const WorkflowStepper = ({ current }) => {
  const steps = [
    { key: 'upload', label: 'Upload PR' },
    { key: 'ocr', label: 'OCR Extraction' },
    { key: 'review', label: 'Review & Edit' },
    { key: 'save', label: 'Save Purchase Request' },
    { key: 'categories', label: 'Assign Categories' },
    { key: 'matching', label: 'Vendor Matching' },
    { key: 'rfq', label: 'RFQ Review' },
  ]
  const order = steps.map((s) => s.key)
  const currentIndex = order.indexOf(current)
  return (
    <div className="workflow-stepper" role="list" aria-label="Purchase Request workflow">
      {steps.map((step, i) => {
        const isDone = i < currentIndex
        const isActive = i === currentIndex
        return (
          <React.Fragment key={step.key}>
            {i > 0 && <ChevronRight className="workflow-step-arrow" size={14} aria-hidden="true" />}
            <div
              role="listitem"
              aria-current={isActive ? 'step' : undefined}
              className={`workflow-step${isDone ? ' step-done' : ''}${isActive ? ' step-active' : ''}`}
            >
              <span className="step-icon" aria-hidden="true">{isDone ? <Check size={13} /> : isActive ? <CircleDot size={13} /> : <Circle size={13} />}</span>
              <span className="step-label">{step.label}</span>
              <span className="sr-only">{isDone ? ' (completed)' : isActive ? ' (current step)' : ''}</span>
            </div>
          </React.Fragment>
        )
      })}
    </div>
  )
}

// ─── SearchableSelect ────────────────────────────────────────────────────────
// A type-to-filter dropdown for long option lists (e.g. procurement categories).
// The list is rendered in a body portal with fixed positioning so it floats
// over the page - a scrolling parent never clips it and the table never grows.

const SearchableSelect = ({ value, onChange, options, placeholder = 'Select…', invalid = false, id, ariaLabel }) => {
  const listboxId = React.useId()
  const [open, setOpen] = React.useState(false)
  const [query, setQuery] = React.useState('')
  const [activeIndex, setActiveIndex] = React.useState(0)
  const [menuRect, setMenuRect] = React.useState(null)
  const rootRef = React.useRef(null)
  const inputRef = React.useRef(null)
  const listRef = React.useRef(null)

  const filtered = React.useMemo(() => {
    const term = query.trim().toLowerCase()
    if (!term) return options
    return options.filter((option) => option.toLowerCase().includes(term))
  }, [options, query])

  const reposition = React.useCallback(() => {
    const input = inputRef.current
    if (!input) return
    const rect = input.getBoundingClientRect()
    const belowSpace = window.innerHeight - rect.bottom
    const maxHeight = Math.min(260, Math.max(belowSpace, rect.top) - 12)
    const dropUp = belowSpace < 180 && rect.top > belowSpace
    setMenuRect({
      left: rect.left,
      width: rect.width,
      top: dropUp ? undefined : rect.bottom + 4,
      bottom: dropUp ? window.innerHeight - rect.top + 4 : undefined,
      maxHeight,
    })
  }, [])

  const openMenu = React.useCallback(() => {
    setOpen(true)
    setActiveIndex(0)
    reposition()
  }, [reposition])

  React.useEffect(() => {
    if (!open) return undefined
    const onScroll = () => reposition()
    const onDocMouseDown = (event) => {
      if (rootRef.current?.contains(event.target)) return
      if (listRef.current?.contains(event.target)) return
      setOpen(false)
      setQuery('')
    }
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('resize', onScroll)
    document.addEventListener('mousedown', onDocMouseDown)
    return () => {
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('resize', onScroll)
      document.removeEventListener('mousedown', onDocMouseDown)
    }
  }, [open, reposition])

  const choose = (option) => {
    onChange(option)
    setOpen(false)
    setQuery('')
  }

  const onKeyDown = (event) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      if (!open) { openMenu(); return }
      setActiveIndex((index) => Math.min(index + 1, filtered.length - 1))
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setActiveIndex((index) => Math.max(index - 1, 0))
    } else if (event.key === 'Enter' && open) {
      event.preventDefault()
      if (filtered[activeIndex]) choose(filtered[activeIndex])
    } else if (event.key === 'Escape') {
      setOpen(false)
      setQuery('')
    }
  }

  return (
    <div className={`searchable-select${invalid ? ' is-invalid' : ''}`} ref={rootRef}>
      <input
        id={id}
        ref={inputRef}
        type="text"
        role="combobox"
        aria-label={ariaLabel}
        aria-expanded={open}
        aria-autocomplete="list"
        aria-controls={listboxId}
        aria-activedescendant={open && filtered[activeIndex] ? `${listboxId}-opt-${activeIndex}` : undefined}
        aria-invalid={invalid || undefined}
        className="searchable-select-input"
        value={open ? query : value}
        placeholder={value || placeholder}
        onFocus={openMenu}
        onChange={(event) => { setQuery(event.target.value); openMenu() }}
        onKeyDown={onKeyDown}
      />
      {value && !open && (
        <button
          type="button"
          className="searchable-select-clear"
          aria-label={ariaLabel ? `Clear ${ariaLabel}` : 'Clear category'}
          onClick={() => onChange('')}
        >
          ×
        </button>
      )}
      {open && menuRect && createPortal(
        <ul
          ref={listRef}
          id={listboxId}
          className="searchable-select-list"
          role="listbox"
          aria-label={ariaLabel || 'Options'}
          style={{
            position: 'fixed',
            left: menuRect.left,
            width: menuRect.width,
            top: menuRect.top,
            bottom: menuRect.bottom,
            maxHeight: menuRect.maxHeight,
          }}
        >
          {filtered.length === 0 ? (
            <li className="searchable-select-empty" role="option" aria-disabled="true" aria-selected="false">No matching category</li>
          ) : (
            filtered.map((option, index) => (
              <li
                key={option}
                id={`${listboxId}-opt-${index}`}
                role="option"
                aria-selected={option === value}
                className={`searchable-select-option${index === activeIndex ? ' is-active' : ''}${option === value ? ' is-selected' : ''}`}
                onMouseEnter={() => setActiveIndex(index)}
                onMouseDown={(event) => { event.preventDefault(); choose(option) }}
              >
                {option}
              </li>
            ))
          )}
        </ul>,
        document.body,
      )}
    </div>
  )
}

// ─── AssignCategories ─────────────────────────────────────────────────────────

const AssignCategories = ({ prId, apiBase, onComplete, onBack }) => {
  const [categories, setCategories] = React.useState([])
  const [items, setItems] = React.useState([])
  const [assignments, setAssignments] = React.useState({})
  const [loading, setLoading] = React.useState(true)
  const [saving, setSaving] = React.useState(false)
  const [error, setError] = React.useState('')
  const [touched, setTouched] = React.useState(false)
  // AI-suggested categories by item id ({category, confidence, reason}, plus
  // alternative_category/alternative_reason when a second one also fits),
  // shown beside each dropdown. Nothing is applied until the BAC picks one.
  const [aiSuggestions, setAiSuggestions] = React.useState({})
  // 'idle' | 'loading' | 'ready' | 'unavailable'
  const [aiStatus, setAiStatus] = React.useState('idle')
  // Groups of related category names, for the keep-together notice.
  const [relatedGroups, setRelatedGroups] = React.useState([])

  // The parent keys this component by prId, so a new PR remounts it with
  // fresh loading/error state instead of resetting them here.
  React.useEffect(() => {
    Promise.all([
      apiFetch(`${apiBase}/api/categories/`).then((r) => { if (!r.ok) throw new Error('Failed to load categories'); return r.json() }),
      apiFetch(`${apiBase}/api/pr/${prId}/items/`).then((r) => { if (!r.ok) throw new Error('Failed to load PR items'); return r.json() }),
    ])
      .then(([cats, itms]) => {
        setCategories(cats)
        setItems(itms)
        const init = {}
        for (const item of itms) {
          if (item.category) {
            init[item.id] = item.category
          }
        }
        setAssignments(init)
        setLoading(false)
        if (itms.length > 0) loadAiSuggestions(cats)
      })
      .catch((err) => { setError(err.message || 'Failed to load data'); setLoading(false) })

    // Only a hint: without it the screen works as before.
    apiFetch(`${apiBase}/api/categories/related/`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => setRelatedGroups(Array.isArray(data?.groups) ? data.groups : []))
      .catch(() => setRelatedGroups([]))

    // Suggestions load on their own after the items; the table is usable
    // meanwhile, and a failure only means no suggestions are shown.
    function loadAiSuggestions(cats) {
      setAiStatus('loading')
      const known = new Set(cats.map((cat) => cat.name))
      apiFetch(`${apiBase}/api/pr/${prId}/ai-categories/`)
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (!data?.available) { setAiStatus('unavailable'); return }
          const valid = {}
          for (const [itemId, suggestion] of Object.entries(data.suggestions || {})) {
            if (!suggestion || !known.has(suggestion.category)) continue
            const alternative = suggestion.alternative_category
            const main = { ...suggestion }
            // The second choice is only offered when it is a different, known category.
            if (!alternative || alternative === suggestion.category || !known.has(alternative)) {
              delete main.alternative_category
              delete main.alternative_reason
            }
            valid[itemId] = main
          }
          setAiSuggestions(valid)
          setAiStatus('ready')
        })
        .catch(() => setAiStatus('unavailable'))
    }
  }, [prId, apiBase])

  const categoryNames = React.useMemo(
    () => categories.map((cat) => cat.name).sort((a, b) => a.localeCompare(b)),
    [categories],
  )
  const allAssigned = items.length > 0 && items.every((item) => assignments[item.id])
  const unassignedCount = items.filter((item) => !assignments[item.id]).length

  function chooseCategory(itemId, name) {
    setAssignments((prev) => ({ ...prev, [itemId]: name }))
  }

  // Related categories the items are split across (chosen, else AI-suggested).
  const relatedSplits = React.useMemo(
    () => splitRelatedGroups(items, assignments, aiSuggestions, relatedGroups),
    [items, assignments, aiSuggestions, relatedGroups],
  )

  // Puts every item of one related group under one category. Saved with the rest.
  function applyCategoryToAll(itemIds, name) {
    setAssignments((prev) => {
      const next = { ...prev }
      for (const itemId of itemIds) next[itemId] = name
      return next
    })
  }

  // The suggestion column shows while suggestions load and once they arrive;
  // when the AI is unavailable the notice above the table says so instead.
  const showAiColumn = aiStatus === 'loading' || aiStatus === 'ready'

  async function handleSave() {
    setTouched(true)
    if (!allAssigned) return
    setSaving(true)
    setError('')
    try {
      const res = await apiFetch(`${apiBase}/api/pr/${prId}/items/categories/`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ assignments: items.map((item) => ({ item_id: item.id, category: assignments[item.id] || '' })) }),
      })
      if (!res.ok) { const e = await res.json().catch(() => null); throw new Error(e?.message || 'Failed to save') }
      onComplete(prId)
    } catch (err) {
      setError(err.message || 'Failed to save categories')
    } finally {
      setSaving(false)
    }
  }

  if (loading) {
    return (
      <div className="supplier-section">
        <WorkflowStepper current="categories" />
        <div className="skeleton-stack" style={{ marginTop: 24 }}>
          {[1, 2, 3, 4].map((n) => <div key={n} className="skeleton-line" style={{ height: 48 }} />)}
        </div>
      </div>
    )
  }

  return (
    <div className="supplier-section">
      <WorkflowStepper current="categories" />

      <div className="supplier-header" style={{ marginTop: 20 }}>
        <h1>Assign Categories</h1>
        <p>
          Assign a category to each item in Purchase Request <strong>#{prId}</strong>, then click Save.
          {showAiColumn && ' An AI-suggested category appears beside each item; click it to use it.'}
        </p>
      </div>

      {error && <div className="alert alert-error" style={{ marginBottom: 14 }}>{error}</div>}
      {touched && !allAssigned && (
        <div className="alert alert-warning" role="alert" style={{ marginBottom: 14 }}>
          {unassignedCount} item{unassignedCount !== 1 ? 's' : ''} still need a category before you can continue.
        </div>
      )}

      {aiStatus === 'unavailable' && (
        <div className="alert alert-info" role="status" style={{ marginBottom: 14 }}>
          Suggestions are unavailable right now. Please assign categories manually.
        </div>
      )}

      {relatedSplits.length > 0 && (
        <section className="alert alert-info cat-related-notice" aria-label="Related categories" style={{ marginBottom: 14 }}>
          {relatedSplits.map((split) => (
            <div key={split.categories.join('|')} className="cat-related-group">
              <p>
                These items fall under {split.categories.length} related categories ({split.categories.join(', ')}).
                Keeping them under one category lets you send a single RFQ.
              </p>
              <div className="cat-related-actions">
                {split.categories.map((name) => (
                  <button key={name} type="button" className="btn-secondary btn-sm" onClick={() => applyCategoryToAll(split.itemIds, name)}>
                    Use {name} for all
                  </button>
                ))}
              </div>
            </div>
          ))}
        </section>
      )}

      <div className="card" style={{ overflow: 'auto', marginBottom: 18 }}>
        <table className="cat-assign-table">
          <caption className="sr-only">Purchase Request items and their procurement categories</caption>
          <thead>
            <tr className="cat-assign-head">
              <th>#</th>
              <th>Item Description</th>
              <th>Qty</th>
              <th>Unit Cost</th>
              <th style={{ minWidth: 220 }}>Final Category</th>
              {showAiColumn && <th style={{ minWidth: 220 }}>Suggestion</th>}
            </tr>
          </thead>
          <tbody>
            {items.map((item, idx) => {
              const assigned = assignments[item.id] || ''
              const missing = touched && !assigned
              const ai = aiSuggestions[item.id]
              const aiApplied = Boolean(ai) && assigned === ai.category
              return (
                <tr key={item.id} className={`cat-assign-row${missing ? ' cat-row-missing' : ''}`}>
                  <td>{idx + 1}</td>
                  <td style={{ fontWeight: 500 }}>{item.item_description || '—'}</td>
                  <td>{Number(item.quantity)}</td>
                  <td>₱{Number(item.unit_cost).toLocaleString()}</td>
                  <td>
                    <SearchableSelect
                      id={`cat-select-${item.id}`}
                      ariaLabel={`Category for item ${idx + 1}`}
                      value={assigned}
                      onChange={(name) => chooseCategory(item.id, name)}
                      options={categoryNames}
                      placeholder="Search category…"
                      invalid={missing}
                    />
                  </td>
                  {showAiColumn && (
                    <td className="cat-ai-cell">
                      {aiStatus === 'loading' && (
                        <span className="cat-ai-pending">
                          <LoaderCircle size={13} className="spin" aria-hidden="true" />
                          Suggesting…
                        </span>
                      )}
                      {aiStatus === 'ready' && !ai && <span className="cat-ai-pending">No suggestion</span>}
                      {ai && (
                        <>
                          <button
                            type="button"
                            className={`cat-ai-chip${aiApplied ? ' is-applied' : ''}`}
                            onClick={() => chooseCategory(item.id, ai.category)}
                            disabled={aiApplied}
                            aria-label={aiApplied
                              ? `Item ${idx + 1} uses the suggested category ${ai.category}`
                              : `Use suggested category ${ai.category} for item ${idx + 1}`}
                          >
                            {aiApplied ? <Check size={13} aria-hidden="true" /> : <Sparkles size={13} aria-hidden="true" />}
                            <span className="cat-ai-chip-name">{ai.category}</span>
                            <span className={`cat-ai-confidence is-${ai.confidence}`}>{ai.confidence}</span>
                          </button>
                          {ai.reason && <p className="cat-ai-reason">{ai.reason}</p>}
                          {ai.alternative_category && (
                            <button
                              type="button"
                              className="cat-ai-alternative"
                              onClick={() => chooseCategory(item.id, ai.alternative_category)}
                              disabled={assigned === ai.alternative_category}
                              title={ai.alternative_reason || undefined}
                              aria-label={`Also fits: use ${ai.alternative_category} for item ${idx + 1}`}
                            >
                              Also fits: {ai.alternative_category}
                            </button>
                          )}
                        </>
                      )}
                    </td>
                  )}
                </tr>
              )
            })}
          </tbody>
        </table>
        {items.length === 0 && (
          <div style={{ padding: '36px 20px', textAlign: 'center', color: 'var(--ink-2)' }}>
            No items found for this Purchase Request.
          </div>
        )}
      </div>

      <div className="form-actions">
        <button type="button" className="btn-secondary" onClick={onBack}><ChevronLeft size={15} aria-hidden="true" /> Back to PR upload</button>
        <button type="button" className="btn-primary" onClick={handleSave} disabled={saving}>
          {saving ? 'Saving…' : 'Save categories and continue'}
        </button>
        {touched && !allAssigned && (
          <span style={{ color: 'var(--danger)', fontSize: 13, marginLeft: 4 }}>
            {unassignedCount} item{unassignedCount !== 1 ? 's' : ''} unassigned
          </span>
        )}
      </div>
    </div>
  )
}

// The generated RFQ PDF is always written to the same file path, so its URL
// never changes between saves. Append a fresh token so the browser (and the
// preview iframe) fetch the newly rendered document instead of a cached copy.
const bustCache = (url) => {
  if (!url) return ''
  const separator = url.includes('?') ? '&' : '?'
  return `${url}${separator}v=${Date.now()}`
}

const QUOTATION_BASIS_OPTIONS = [
  { value: 'LOT', title: 'Lot', text: 'Vendors must quote every item, or they are disqualified. The award covers the whole lot.' },
  { value: 'LINE', title: 'Per line item', text: 'Vendors may quote one or more items. Each item is awarded on its own.' },
]

// Lot or per-line-item quoting, as two cards. Shared by RFQ Information and
// the Add Unregistered Vendor dialog.
const QuotationBasisChoice = ({ name, value, onChange, disabled = false }) => (
  <fieldset className="rfq-info-basis" disabled={disabled}>
    <legend>Quotation Basis</legend>
    <div className="rfq-basis-options">
      {QUOTATION_BASIS_OPTIONS.map((option) => (
        <label key={option.value} className={`rfq-basis-option${value === option.value ? ' is-selected' : ''}`}>
          <input type="radio" name={name} value={option.value} checked={value === option.value} onChange={() => onChange(option.value)} />
          <span>
            <strong>{option.title}</strong>
            <span>{option.text}</span>
          </span>
        </label>
      ))}
    </div>
  </fieldset>
)

// ─── SupplierMatchingView ─────────────────────────────────────────────────────

const RFQPreparation = ({ prId, apiBase, supplier, prDetails, onBack }) => {
  const [rfq, setRfq] = React.useState(null)
  const [abc, setAbc] = React.useState('')
  const [quotationBasis, setQuotationBasis] = React.useState('LOT')
  const [modeOfProcurement, setModeOfProcurement] = React.useState('')
  const [procurementModes, setProcurementModes] = React.useState([])
  const [additionalNotes, setAdditionalNotes] = React.useState('')
  const [pendingAction, setPendingAction] = React.useState('')
  // The 409 "possible contract splitting" response awaiting a justification.
  const [splittingPrompt, setSplittingPrompt] = React.useState(null)
  const [error, setError] = React.useState('')
  const [notice, setNotice] = React.useState('')
  const [previewUrl, setPreviewUrl] = React.useState('')
  const [confirmDialog, confirm] = useConfirm()
  const toast = useToast()
  // Only a draft (never sent) RFQ can be deleted, with a reason; it is kept and can be restored.
  const [draftDeleteOpen, setDraftDeleteOpen] = React.useState(false)
  const [draftDeleteBusy, setDraftDeleteBusy] = React.useState(false)
  const [draftDeleteError, setDraftDeleteError] = React.useState('')
  const rfqApiBase = apiBase.replace(/\/$/, '')
  const busy = Boolean(pendingAction)
  const isSent = rfq?.status === 'sent'

  const deleteDraft = async (reason) => {
    setDraftDeleteBusy(true)
    setDraftDeleteError('')
    try {
      const res = await apiFetch(`${rfqApiBase}/api/rfqs/${rfq.id}/`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason }),
      })
      const payload = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(payload?.message || 'The draft RFQ could not be deleted.')
      setDraftDeleteOpen(false)
      toast.success(`Draft RFQ for ${supplier.company_name} deleted.`)
      onBack()
    } catch (deleteError) {
      setDraftDeleteError(deleteError?.message || 'The draft RFQ could not be deleted.')
    } finally {
      setDraftDeleteBusy(false)
    }
  }
  const isManualSelection = (rfq?.selection_type || supplier.selection_type) === 'manual_bac'
  // The procurement category group this RFQ serves, and the exact PR items in it.
  const groupCategory = supplier.matched_category || rfq?.category || ''
  const groupItems = React.useMemo(() => {
    if (Array.isArray(supplier.groupItems) && supplier.groupItems.length) return supplier.groupItems
    if (Array.isArray(rfq?.purchase_request?.items)) return rfq.purchase_request.items
    const all = prDetails?.items || []
    return groupCategory ? all.filter((it) => (it.category || '') === groupCategory) : all
  }, [supplier.groupItems, rfq?.purchase_request?.items, prDetails?.items, groupCategory])

  // The ABC is always the PR's full grand total, never the category group's
  // subtotal. The backend is authoritative; this is only the pre-save display.
  const computedAbc = React.useMemo(() => {
    const total = Number(prDetails?.grand_total ?? 0)
    return Number.isFinite(total) ? `₱${total.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '₱0.00'
  }, [prDetails?.grand_total])

  React.useEffect(() => {
    const headers = { 'Content-Type': 'application/json' }
    apiFetch(`${rfqApiBase}/api/pr/${prId}/rfq/`, { headers })
      .then((response) => response.ok ? response.json() : { rfqs: [] })
      .then((data) => {
        const wantCategory = supplier.matched_category || ''
        const forSupplier = (data.rfqs || []).filter((item) => (
          item.supplier.id === supplier.id
          && (!wantCategory || (item.category || '') === wantCategory)
        ))
        const existing = forSupplier.find((item) => item.status !== 'sent') || forSupplier.find((item) => item.status === 'sent')
        if (existing) {
          setRfq(existing)
          setAbc(existing.abc || computedAbc)
          setQuotationBasis(existing.quotation_basis === 'LINE' ? 'LINE' : 'LOT')
          setModeOfProcurement(existing.mode_of_procurement || '')
          setAdditionalNotes(existing.additional_notes || '')
          setPreviewUrl(bustCache(existing.pdf_url))
          if (existing.status === 'sent') {
            setNotice(`RFQ ${existing.rfq_no} was already sent to ${supplier.email || 'the vendor'}. It can no longer be edited.`)
          }
        } else {
          setAbc(computedAbc)
        }
      })
      .catch(() => {})
  }, [computedAbc, prId, rfqApiBase, supplier.email, supplier.id, supplier.matched_category])

  React.useEffect(() => {
    apiFetch(`${rfqApiBase}/api/procurement-modes/`)
      .then((response) => response.ok ? response.json() : { modes: [] })
      .then((data) => setProcurementModes(Array.isArray(data.modes) ? data.modes : []))
      .catch(() => {})
  }, [rfqApiBase])

  const items = groupItems
  const canPrepare = Boolean(modeOfProcurement.trim())
  const prLabel = prDetails?.pr_no || prId

  // Save applies the current edits and always refreshes the RFQ preview.
  // Send emails the saved RFQ (with its PDF) to the supplier; the backend
  // writes that email from the RFQ's details, so there is nothing to type.
  // `justification` is given when re-sending after the possible-splitting
  // warning; the send was already confirmed, so the confirm step is skipped.
  const persistRfq = async (action, { justification } = {}) => {
    const send = action === 'send'
    if (!canPrepare) {
      setError('Please enter a mode of procurement.')
      return
    }
    if (send && !justification) {
      if (!rfq) {
        setError('Save the RFQ first, then send it to the vendor.')
        return
      }
      if (!supplier.email) {
        setError('The selected vendor has no email address on file.')
        return
      }
      // The RFQ number is assigned on send, so the title names the supplier.
      const confirmed = await confirm({
        title: `Send RFQ to ${supplier.company_name}?`,
        message: `The RFQ PDF and response instructions will be emailed to ${supplier.company_name} at ${supplier.email}.`,
        consequence: 'Once sent, this RFQ can no longer be edited. Save any last changes before sending.',
        confirmLabel: 'Send RFQ',
      })
      if (!confirmed) return
    }
    setPendingAction(action)
    setError('')
    setNotice('')
    try {
      const response = await apiFetch(`${rfqApiBase}/api/pr/${prId}/rfq/`, {
        method: rfq ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          supplier_id: supplier.id,
          selection_type: isManualSelection ? 'manual_bac' : 'category_match',
          // The procurement category group this RFQ serves - always sent so the
          // backend scopes the RFQ to that group's items only.
          category: groupCategory || supplier.matched_category || rfq?.category || '',
          rfq_id: rfq?.id,
          quotation_basis: quotationBasis,
          mode_of_procurement: modeOfProcurement,
          additional_notes: additionalNotes,
          generate_pdf: true,
          preview: !send,
          send,
          ...(justification ? { splitting_justification: justification } : {}),
        }),
      })
      const data = await response.json().catch(() => ({}))
      if (data.code === SPLITTING_CODE) {
        // Not issued: the BAC must justify it first (see SplittingJustificationDialog).
        setSplittingPrompt(data)
        return
      }
      if (!response.ok) throw new Error(data.message || `Unable to ${send ? 'send' : 'save'} RFQ (HTTP ${response.status})`)
      setSplittingPrompt(null)
      setRfq(data)
      setAbc(data.abc || computedAbc)
      setQuotationBasis(data.quotation_basis === 'LINE' ? 'LINE' : 'LOT')
      setModeOfProcurement(data.mode_of_procurement || '')
      setAdditionalNotes(data.additional_notes || '')
      setPreviewUrl(bustCache(data.pdf_url))
      setNotice(send
        ? `RFQ ${data.rfq_no} sent to ${supplier.email}. It can no longer be edited.`
        : 'Changes saved. The RFQ preview below has been updated.')
      toast.success(send ? `RFQ ${data.rfq_no} sent to ${supplier.email}.` : 'RFQ saved.')
    } catch (saveError) {
      setError(saveError.message === 'Failed to fetch'
        ? `Unable to reach the backend at ${rfqApiBase}. Please verify that Django is running.`
        : (saveError.message || 'Unable to save RFQ'))
    } finally {
      setPendingAction('')
    }
  }

  return (
    <div className="supplier-section">
      <WorkflowStepper current="rfq" />
      <div className="supplier-header" style={{ marginTop: 20 }}>
        <h1>RFQ Preparation</h1>
        <p>Fill in the RFQ details and click <strong>Save RFQ</strong> to refresh the PDF preview. Then click <strong>Send RFQ to Vendor</strong>: eProcure emails the PDF with response instructions.</p>
      </div>
      <p className="record-status">
        <span>RFQ for <strong>{supplier.company_name}</strong>{groupCategory ? <> · {groupCategory}</> : null}</span>
        <span>Current status: <strong>{rfq?.status ? rfqStatusLabelText(rfq.status) : 'Not saved yet'}</strong></span>
      </p>
      <ProcurementStepper status={rfq?.status} label={`RFQ progress for ${supplier.company_name}`} />
      {error && <div className="alert alert-error" role="alert">{error}</div>}
      {notice && <div className={`alert ${isSent ? 'alert-success' : 'alert-info'}`} role="status">{notice}</div>}
      <SplittingReviewNote review={rfq?.splitting_review} />
      {splittingPrompt && (
        <SplittingJustificationDialog
          // Remount when the server answers again (e.g. a too-short justification).
          key={splittingPrompt.message}
          prompt={splittingPrompt}
          busy={pendingAction === 'send'}
          onSubmit={(justification) => persistRfq('send', { justification })}
          onCancel={() => setSplittingPrompt(null)}
        />
      )}
      {isManualSelection && (
        <div className="alert alert-warning">
          <strong>Manual BAC Selection.</strong> You are proceeding with a vendor outside the PR's registered
          procurement category. This choice is recorded on the RFQ for audit and does not change the PR or the
          vendor's registered categories.
        </div>
      )}
      <div className="card rfq-review-card">
        {rfq?.pdf_url && <p><a className="btn-secondary" href={bustCache(rfq.pdf_url)} download target="_blank" rel="noreferrer">Download RFQ PDF</a></p>}
        <div className="detail-grid">
          <div><strong>PR No.: </strong><span>{prDetails?.pr_no || `PR-${prId}`}</span></div>
          <div><strong>PR Date: </strong><span>{prDetails?.date || 'N/A'}</span></div>
          <div><strong>Requesting Office / Entity: </strong><span>{prDetails?.office_section || prDetails?.entity_name || 'N/A'}</span></div>
          <div><strong>Category: </strong><span>{prDetails?.category || items.find((item) => item.category)?.category || 'N/A'}</span></div>
          <div><strong>Vendor: </strong><span>{supplier.company_name}</span></div>
          <div><strong>Selection Type: </strong><span>{isManualSelection ? 'Manual BAC Selection' : 'Category Match'}</span></div>
          <div><strong>Vendor Contact: </strong><span>{supplier.contact_person || 'N/A'}</span></div>
          <div><strong>Vendor Email: </strong><span>{supplier.email || 'N/A'}</span></div>
          <div><strong>Vendor TIN: </strong><span>{supplier.tin || 'N/A'}</span></div>
          <div><strong>Status: </strong><span className={`status-badge ${rfq?.rfq_no ? 'tone-success' : 'status-draft'}`}>{rfq?.status || 'Draft'}</span></div>
          <div><strong>Quotation No.: </strong><span>{rfq?.quotation_no || 'Not Yet Issued'}</span></div>
          {rfq?.rfq_no && (
            <>
              <div><strong>Delivery Method: </strong><span>{rfq.delivery_method === 'manual' ? 'Manual' : 'System'}</span></div>
              <div><strong>Issued: </strong><span>{rfq.sent_at ? new Date(rfq.sent_at).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' }) : 'N/A'}</span></div>
            </>
          )}
        </div>
      </div>
      <div className="card rfq-review-card">
        <h2>RFQ Information</h2>
        <div className="rfq-info">
          <div className="form-field rfq-info-mode">
            <label htmlFor="rfq-mode">Mode of Procurement<RequiredMark /></label>
            <input
              id="rfq-mode"
              type="text"
              className="dropdown-control"
              list="procurement-mode-options"
              value={modeOfProcurement}
              onChange={(event) => setModeOfProcurement(event.target.value)}
              disabled={isSent}
              placeholder="Select a suggestion or type a mode"
              maxLength={200}
              required
              aria-invalid={!isSent && !modeOfProcurement.trim() && error === 'Please enter a mode of procurement.' ? true : undefined}
              aria-describedby="rfq-mode-hint"
            />
            <datalist id="procurement-mode-options">
              {procurementModes.map((mode) => <option key={mode} value={mode} />)}
            </datalist>
            <p className="helper-text" id="rfq-mode-hint">
              {!modeOfProcurement.trim()
                ? 'Required to save or send. Pick a suggested procedure or type your own; it is separate from the PR category.'
                : 'Printed on the RFQ exactly as entered.'}
            </p>
          </div>

          <div className="rfq-info-abc" role="group" aria-labelledby="rfq-abc-label">
            <span id="rfq-abc-label" className="rfq-info-abc-label">Approved Budget for the Contract (ABC)</span>
            <strong className="rfq-info-abc-value">{abc || computedAbc}</strong>
            <span className="helper-text">The PR&apos;s grand total, printed on the RFQ.</span>
          </div>

          <QuotationBasisChoice name="rfq-quotation-basis" value={quotationBasis} onChange={setQuotationBasis} disabled={isSent} />

          <div className="form-field rfq-info-notes">
            <label htmlFor="rfq-notes">Additional RFQ Notes <span className="rfq-info-optional">Optional</span></label>
            <textarea id="rfq-notes" rows="4" value={additionalNotes} onChange={(event) => setAdditionalNotes(event.target.value)} placeholder="Terms, delivery notes, or instructions for the vendor" disabled={isSent} aria-describedby="rfq-notes-hint" />
            <p className="helper-text" id="rfq-notes-hint">Added to the RFQ and to the email sent with it.</p>
          </div>
        </div>
      </div>
      <div className="card rfq-review-card">
        <h2 id="rfq-prep-items-heading">Requested Items</h2>
        <div className="opportunity-table-wrapper" tabIndex={0} role="region" aria-labelledby="rfq-prep-items-heading">
          <table className="opportunity-table">
            <thead><tr><th>#</th><th>Unit</th><th>Description</th><th>Quantity</th><th>Category</th></tr></thead>
            <tbody>{items.map((item, index) => (
              <tr key={item.id || index}>
                <td>{index + 1}</td><td>{item.unit || 'N/A'}</td><td>{item.item_description || 'N/A'}</td><td>{item.quantity}</td><td>{item.category || 'N/A'}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
        {items.length === 0 && <p>No requested items found.</p>}
      </div>
      <section className="card rfq-review-card rfq-email-card" aria-labelledby="rfq-email-heading">
        <h2 id="rfq-email-heading"><Mail size={18} aria-hidden="true" /> Email to Vendor</h2>
        {isSent ? (
          <>
            <p className="helper-text">
              Sent to <strong>{supplier.email}</strong>
              {rfq.sent_at ? ` on ${new Date(rfq.sent_at).toLocaleString()}` : ''}, with the RFQ PDF attached.
            </p>
            <dl className="rfq-email-summary">
              <div><dt>Subject</dt><dd>{rfq.subject}</dd></div>
            </dl>
            {rfq.message && (
              <details className="rfq-email-sent">
                <summary>View the email that was sent</summary>
                <pre>{rfq.message}</pre>
              </details>
            )}
          </>
        ) : (
          <>
            <p className="helper-text">eProcure writes this email for you when you send the RFQ. There is nothing to type here.</p>
            <dl className="rfq-email-summary">
              <div><dt>To</dt><dd>{supplier.company_name} {supplier.email ? <>&lt;{supplier.email}&gt;</> : <strong>(no email on file)</strong>}</dd></div>
              <div><dt>Subject</dt><dd>Request for Quotation <em>[RFQ No., assigned on send]</em> - PR {prLabel}{groupCategory ? ` (${groupCategory})` : ''}</dd></div>
              <div><dt>Attachment</dt><dd>The RFQ PDF from the preview below</dd></div>
              <div><dt>Includes</dt><dd>RFQ and PR numbers, category, number of items, mode of procurement, quotation basis{additionalNotes.trim() ? ', your additional notes' : ''}, and step-by-step instructions for uploading the completed RFQ in eProcure</dd></div>
            </dl>
          </>
        )}
      </section>
      <div className="form-actions">
        <button type="button" className="btn-secondary" onClick={onBack} disabled={busy}>Back to Matching</button>
        {!isSent && (
          <>
            <button type="button" className="btn-secondary" onClick={() => persistRfq('save')} disabled={busy || !canPrepare}>{pendingAction === 'save' ? 'Saving...' : 'Save RFQ'}</button>
            <button type="button" className="btn-primary" onClick={() => persistRfq('send')} disabled={busy || !rfq || !canPrepare || !supplier.email} title={!rfq ? 'Save the RFQ first' : undefined}>{pendingAction === 'send' ? 'Sending...' : 'Send RFQ to Vendor'}</button>
          </>
        )}
        {rfq?.id && rfq.status === 'draft' && !rfq.rfq_no && (
          <button type="button" className="btn btn-danger" onClick={() => { setDraftDeleteError(''); setDraftDeleteOpen(true) }} disabled={busy}>
            <Trash2 size={16} aria-hidden="true" /> Delete draft
          </button>
        )}
      </div>
      {draftDeleteOpen && (
        <ReasonDialog
          title="Delete draft RFQ"
          tone="danger"
          confirmLabel="Delete draft"
          busy={draftDeleteBusy}
          error={draftDeleteError}
          consequence="The draft was never sent, so no vendor has it. It is hidden, not erased, and the deletion is recorded in the audit trail."
          onConfirm={deleteDraft}
          onCancel={() => setDraftDeleteOpen(false)}
        >
          <p>Delete the draft RFQ for <strong>{supplier.company_name}</strong>{groupCategory ? ` (${groupCategory})` : ''}?</p>
        </ReasonDialog>
      )}
      {!isSent && !rfq && (
        <p className="helper-text">Save the RFQ to enable sending it to the vendor.</p>
      )}
      {previewUrl && (
        <div className="card rfq-review-card" style={{ marginTop: 20 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
            <h2 style={{ margin: 0 }}>RFQ Preview</h2>
            <a href={previewUrl} target="_blank" rel="noreferrer" className="btn-secondary">Open PDF</a>
          </div>
          {(rfq?.mode_of_procurement || modeOfProcurement) && (
            <p className="helper-text" style={{ marginBottom: 12 }}>Mode of Procurement: <strong>{rfq?.mode_of_procurement || modeOfProcurement}</strong></p>
          )}
          <iframe key={previewUrl} title="RFQ preview" src={previewUrl} style={{ width: '100%', minHeight: '820px', border: '1px solid var(--rule)', borderRadius: 6 }} />
        </div>
      )}
      {confirmDialog}
    </div>
  )
}

const rfqStatusLabelText = (status) => {
  if (status === 'draft') return 'Draft (not sent)'
  if (status === 'quotation_received') return 'Quotation Received'
  if (status === 'completed') return 'RFQ Completed'
  return 'RFQ Sent'
}

// One collapsible procurement category group inside Supplier Matching. Its
// suppliers, "other supplier" search and manual-RFQ action are all scoped to
// this group only.
// How well a supplier's own products fit one item (api/ai_item_matcher.py).
const ITEM_MATCH_LEVELS = {
  direct: { label: 'Direct', tone: 'tone-success' },
  family: { label: 'Same family', tone: 'tone-warning' },
  none: { label: 'No evidence', tone: 'tone-neutral' },
}

const ProcurementGroup = ({ group, expanded, onToggle, apiBase, issuedFor, onSelectSupplier, onManualRfq }) => {
  // Other Registered Suppliers: every supplier outside this group's category
  // match, listed as soon as the group opens and searchable by name, products
  // and services, or registered category. For suppliers the BAC knows carry
  // the item even though they are not registered under this category.
  const [query, setQuery] = React.useState('')
  const [includePending, setIncludePending] = React.useState(false)
  const [results, setResults] = React.useState([])
  const [fetched, setFetched] = React.useState(0)
  const [hasMore, setHasMore] = React.useState(false)
  const [busy, setBusy] = React.useState(false)
  const [loaded, setLoaded] = React.useState(false)
  const [searchError, setSearchError] = React.useState('')
  const requestRef = React.useRef(0)
  const matchedIds = React.useMemo(() => new Set(group.suppliers.map((s) => s.id)), [group.suppliers])

  const fetchOthers = React.useCallback(async (offset) => {
    const requestId = ++requestRef.current
    setBusy(true); setSearchError('')
    try {
      const params = new URLSearchParams()
      if (query.trim()) params.set('q', query.trim())
      if (!includePending) params.set('approved_only', '1')
      if (offset) params.set('offset', String(offset))
      const res = await apiFetch(`${apiBase}/api/suppliers/search/?${params.toString()}`)
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.message || `Search failed (HTTP ${res.status})`)
      if (requestId !== requestRef.current) return
      const page = Array.isArray(data.results) ? data.results : []
      const others = page.filter((s) => !matchedIds.has(s.id))
      setResults((prev) => (offset ? [...prev, ...others.filter((s) => !prev.some((p) => p.id === s.id))] : others))
      setFetched(offset + page.length)
      setHasMore(Boolean(data.has_more))
      setLoaded(true)
    } catch (err) {
      if (requestId !== requestRef.current) return
      setSearchError(err.message || 'Vendor search failed')
      if (!offset) setResults([])
    } finally {
      if (requestId === requestRef.current) setBusy(false)
    }
  }, [apiBase, query, includePending, matchedIds])

  // Load on open, then re-run as the BAC types (debounced).
  React.useEffect(() => {
    if (!expanded) return undefined
    const timer = setTimeout(() => fetchOthers(0), query.trim() ? 300 : 0)
    return () => clearTimeout(timer)
  }, [expanded, fetchOthers, query])

  const runSearch = (event) => {
    event.preventDefault()
    fetchOthers(0)
  }

  return (
    <div className={`procurement-group ${expanded ? 'expanded' : ''}`}>
      <button type="button" className="procurement-group-header" onClick={onToggle} aria-expanded={expanded}>
        <span className="procurement-group-chevron">{expanded ? <ChevronDown size={16} /> : <ChevronRight size={16} />}</span>
        <span className="procurement-group-title">{group.category}</span>
        <span className="procurement-group-count">
          {group.item_count} Item{group.item_count !== 1 ? 's' : ''} &middot; {group.suppliers.length} matched vendor{group.suppliers.length !== 1 ? 's' : ''}
        </span>
      </button>

      {expanded && (
        <div className="procurement-group-body">
          <div className="card" style={{ padding: 14, marginBottom: 16 }}>
            <strong>Items</strong>
            <ol style={{ margin: '6px 0 0', paddingLeft: 20 }}>
              {group.items.map((it) => (
                <li key={it.id}>{it.item_description || 'N/A'} ({Number(it.quantity)} {it.unit || 'units'})</li>
              ))}
            </ol>
          </div>

          <div className="match-section-heading"><h3>Category-Matched Vendors</h3></div>
          {group.suppliers.length > 0 && group.item_match_source === 'keyword' && (
            <p className="alert alert-info match-keyword-note" role="note">AI matching unavailable - showing keyword matches.</p>
          )}
          {group.suppliers.length === 0 ? (
            <div className="alert alert-info">
              No eligible vendors are registered under this category. Choose from <strong>Other Registered Vendors</strong> or add an unregistered vendor below.
            </div>
          ) : (
            <div className="supplier-match-grid">
              {group.suppliers.map((s, index) => {
                const status = issuedFor(group.category, s.id)
                return (
                  <article key={s.id} className="supplier-match-card">
                    <div className="supplier-match-head">
                      <h4><span className="supplier-match-rank" aria-label={`Rank ${index + 1}`}>#{index + 1}</span> {s.company_name}</h4>
                      <span className="status-badge tone-success">{s.status || 'Approved'}</span>
                    </div>
                    <div className="supplier-match-body">
                      <div><span className="match-tag match-tag-category"><Check size={12} aria-hidden="true" /> Category match</span></div>
                      {typeof s.match_score === 'number' && <div><strong>Match score:</strong> {s.match_score}/100</div>}
                      {typeof s.items_total === 'number' && (
                        <div><strong>Coverage:</strong> {s.items_covered} of {s.items_total} item{s.items_total !== 1 ? 's' : ''}</div>
                      )}
                      {s.contact_person && <div><strong>Contact:</strong> {s.contact_person}</div>}
                      {s.email && <div><strong>Email:</strong> {s.email}</div>}
                      <div><strong>Compliance:</strong> <span className="status-badge tone-success">{s.compliance_status || 'Eligible'} ({s.compliance_percentage ?? 100}%)</span></div>
                      {(s.document_flags || []).length > 0 && (
                        <ul className="match-doc-flags">
                          {s.document_flags.map((flag) => <li key={`${flag.document_id}-${flag.code}`}><DocumentFlagBadge code={flag.code} /> {flag.message}</li>)}
                        </ul>
                      )}
                    </div>
                    <div className="supplier-match-foot">
                      {status ? (
                        <span className="status-badge tone-success">{rfqStatusLabelText(status)}</span>
                      ) : (
                        <button type="button" className="btn-sm btn-primary" onClick={() => onSelectSupplier(s, group, 'category_match')}>Request Quotation</button>
                      )}
                    </div>
                    {Array.isArray(s.item_matches) && s.item_matches.length > 0 && (
                      <details className="supplier-item-matches">
                        <summary>Item matches</summary>
                        <ul>
                          {s.item_matches.map((m) => {
                            const level = ITEM_MATCH_LEVELS[m.level] || ITEM_MATCH_LEVELS.none
                            return (
                              <li key={m.item_id}>
                                <span className="supplier-item-match-name">{m.item_description || `Item ${m.item_id}`}</span>
                                <span className={`status-badge ${level.tone}`}>{level.label}</span>
                                {(m.evidence || m.reason) && (
                                  <span className="supplier-item-match-why">
                                    {m.evidence && <q>{m.evidence}</q>}
                                    {m.evidence && m.reason && ' - '}
                                    {m.reason}
                                  </span>
                                )}
                              </li>
                            )
                          })}
                        </ul>
                      </details>
                    )}
                    {Array.isArray(s.score_breakdown) && s.score_breakdown.length > 0 && (
                      <details className="supplier-score-breakdown">
                        <summary>Why this rank?</summary>
                        <ul>
                          {s.score_breakdown.map((f) => (
                            <li key={f.factor}>
                              <strong>{f.factor}</strong>
                              <span className="supplier-score-points">{f.points}/{f.max_points}</span>
                              <span>{f.explanation}</span>
                            </li>
                          ))}
                        </ul>
                        <p className="helper-text">Advisory ranking only. Every vendor listed here is eligible; the BAC decides who receives an RFQ.</p>
                      </details>
                    )}
                  </article>
                )
              })}
            </div>
          )}

          {(group.excluded_suppliers || []).length > 0 && (
            <details className="match-excluded">
              <summary>Excluded vendors ({group.excluded_suppliers.length})</summary>
              <p className="helper-text">Approved vendors of this category that cannot receive a new RFQ until their documents are in order.</p>
              <ul>
                {group.excluded_suppliers.map((supplier) => (
                  <li key={supplier.id}>
                    <strong>{supplier.company_name}</strong>
                    <span>{supplier.reasons.join('; ')}</span>
                  </li>
                ))}
              </ul>
            </details>
          )}

          <div className="match-section-divider" />
          <div className="match-section-heading">
            <h3>Other Registered Vendors</h3>
            <p className="helper-text">
              Vendors not registered under <strong>{group.category}</strong> whom the BAC knows can supply these items.
              Selecting one is recorded as a <strong>Manual BAC Selection</strong> for this group only.
            </p>
          </div>
          <form className="other-supplier-search" onSubmit={runSearch} role="search" aria-label={`Other vendors for ${group.category}`}>
            <label className="form-field" style={{ flex: 1, margin: 0 }}>
              <span>Search vendors</span>
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Company name, product or service, or category"
              />
            </label>
            <label className="other-supplier-toggle">
              <input type="checkbox" checked={includePending} onChange={(e) => setIncludePending(e.target.checked)} />
              <span>Include vendors not yet approved</span>
            </label>
          </form>
          {searchError && <div className="alert alert-error" style={{ marginTop: 10 }}>{searchError}</div>}
          {!loaded && busy && (
            <div className="skeleton-stack" style={{ marginTop: 10 }}><div className="skeleton-line" style={{ height: 56 }} /></div>
          )}
          {loaded && !searchError && (
            <p className="other-supplier-summary" aria-live="polite">
              {busy ? 'Searching…' : results.length === 0
                ? (query.trim() ? `No other vendors match "${query.trim()}".` : 'No other registered vendors.')
                : `${results.length}${hasMore ? '+' : ''} other vendor${results.length === 1 && !hasMore ? '' : 's'}${query.trim() ? ` matching "${query.trim()}"` : ''}`}
            </p>
          )}
          {loaded && results.length > 0 && (
            <>
              <div className="supplier-match-grid">
                {results.map((s) => {
                  const status = issuedFor(group.category, s.id)
                  const offers = s.products_services || s.nature_of_business
                  return (
                    <article key={s.id} className="supplier-match-card supplier-match-card-manual">
                      <div className="supplier-match-head">
                        <h4>{s.company_name}</h4>
                        <span className={`status-badge ${s.status === 'Approved' ? 'tone-success' : 'status-review'}`}>{s.status || 'Pending'}</span>
                      </div>
                      <div className="supplier-match-body">
                        <div><span className="match-tag match-tag-manual">Manual BAC Selection</span></div>
                        <div><strong>Registered Categories:</strong> {s.categories && s.categories.length ? s.categories.join(', ') : 'None on file'}</div>
                        {offers && <div className="other-supplier-offers"><strong>Offers:</strong> {offers}</div>}
                        {s.contact_person && <div><strong>Contact:</strong> {s.contact_person}</div>}
                        {s.email && <div><strong>Email:</strong> {s.email}</div>}
                      </div>
                      <div className="supplier-match-foot">
                        {status ? (
                          <span className="status-badge tone-success">{rfqStatusLabelText(status)}</span>
                        ) : (
                          <button
                            type="button"
                            className="btn-sm btn-primary"
                            disabled={s.status !== 'Approved'}
                            title={s.status !== 'Approved' ? 'Only approved vendors can be selected.' : undefined}
                            onClick={() => onSelectSupplier(s, group, 'manual_bac')}
                          >
                            Select Vendor
                          </button>
                        )}
                      </div>
                    </article>
                  )
                })}
              </div>
              {hasMore && (
                <button type="button" className="btn-sm btn-secondary other-supplier-more" onClick={() => fetchOthers(fetched)} disabled={busy}>
                  {busy ? 'Loading…' : 'Show more vendors'}
                </button>
              )}
            </>
          )}

          <div className="match-section-divider" />
          <div className="match-section-heading">
            <h3>Manual / Unregistered Vendor</h3>
            <p className="helper-text">
              Issue an RFQ to a vendor not registered in eProcure. The name is an internal reference for this PR and category group only and never appears on the RFQ PDF.
            </p>
          </div>
          <button type="button" className="btn-primary" onClick={() => onManualRfq(group)}>+ Add Unregistered Vendor</button>
        </div>
      )}
    </div>
  )
}

const SupplierMatchingView = ({ prId, apiBase, onBack, focusCategory = '' }) => {
  const [data, setData] = React.useState(null)
  const [prDetails, setPrDetails] = React.useState(null)
  const [selectedSupplier, setSelectedSupplier] = React.useState(null)
  const [issuedMap, setIssuedMap] = React.useState({})
  // Opened from a PR's "Progress by category" row: that group starts open.
  const [expanded, setExpanded] = React.useState(() => (focusCategory ? { [focusCategory]: true } : {}))
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState('')
  const [reloadToken, setReloadToken] = React.useState(0)
  const reload = () => {
    setLoading(true)
    setError('')
    setReloadToken((t) => t + 1)
  }

  // ── Manual / unregistered supplier RFQ (scoped to one category group) ──
  const [manualRfqGroup, setManualRfqGroup] = React.useState(null)
  const [manualRfqName, setManualRfqName] = React.useState('')
  const [manualRfqMode, setManualRfqMode] = React.useState('')
  const [manualRfqQuotationBasis, setManualRfqQuotationBasis] = React.useState('LOT')
  const [manualRfqModes, setManualRfqModes] = React.useState([])
  const [manualRfqBusy, setManualRfqBusy] = React.useState(false)
  const [manualSplittingPrompt, setManualSplittingPrompt] = React.useState(null)
  const [manualRfqError, setManualRfqError] = React.useState('')
  const [manualRfqFieldErrors, setManualRfqFieldErrors] = React.useState({})
  const [manualRfqResult, setManualRfqResult] = React.useState(null)
  const [confirmDialog, confirm] = useConfirm()
  const toast = useToast()

  React.useEffect(() => {
    apiFetch(`${apiBase}/api/procurement-modes/`)
      .then((r) => (r.ok ? r.json() : { modes: [] }))
      .then((d) => setManualRfqModes(Array.isArray(d.modes) ? d.modes : []))
      .catch(() => {})
  }, [apiBase])

  const issuedFor = React.useCallback((categoryName, supplierId) => {
    return issuedMap[`${categoryName}::${supplierId}`]
  }, [issuedMap])

  // `justification` is given when re-issuing after the possible-splitting
  // warning; the issue was already confirmed, so the confirm step is skipped.
  const createManualRfq = async ({ justification } = {}) => {
    const name = manualRfqName.trim()
    const fieldErrors = {
      ...(name ? {} : { name: 'Enter the vendor / company name.' }),
      ...(manualRfqMode.trim() ? {} : { mode: 'Enter a mode of procurement.' }),
    }
    setManualRfqFieldErrors(fieldErrors)
    if (Object.keys(fieldErrors).length) {
      document.getElementById(fieldErrors.name ? 'manual-rfq-name' : 'manual-rfq-mode')?.focus()
      return
    }
    if (!justification) {
      const confirmed = await confirm({
        title: 'Issue manual RFQ?',
        message: `An RFQ for the ${manualRfqGroup?.item_count ?? ''} item(s) in ${manualRfqGroup?.category || 'this category'} will be issued to "${name}".`,
        consequence: 'A quotation number is assigned immediately and recorded on this Purchase Request. It cannot be withdrawn or reused.',
        confirmLabel: 'Create RFQ',
      })
      if (!confirmed) return
    }
    setManualRfqBusy(true)
    setManualRfqError('')
    try {
      const res = await apiFetch(`${apiBase}/api/pr/${prId}/manual-rfq/`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          manual_supplier_name: name,
          category: manualRfqGroup?.category || '',
          mode_of_procurement: manualRfqMode.trim(),
          quotation_basis: manualRfqQuotationBasis,
          ...(justification ? { splitting_justification: justification } : {}),
        }),
      })
      const body = await res.json().catch(() => ({}))
      if (body.code === SPLITTING_CODE) {
        // Not issued: the BAC must justify it first.
        setManualSplittingPrompt(body)
        return
      }
      if (!res.ok) throw new Error(body.message || body.error || `Failed to create RFQ (HTTP ${res.status})`)
      setManualSplittingPrompt(null)
      setManualRfqResult({ ...body, _category: manualRfqGroup?.category || '' })
      toast.success(`Manual RFQ issued. Quotation No. ${body.quotation_no}.`)
      setManualRfqGroup(null)
      setManualRfqName('')
      setManualRfqMode('')
      reload()
    } catch (err) {
      setManualRfqError(err.message || 'Failed to create the manual RFQ.')
    } finally {
      setManualRfqBusy(false)
    }
  }

  // Initial loading state comes from useState (the parent keys this view by
  // prId); later refreshes go through reload(), which resets it up front.
  React.useEffect(() => {
    Promise.all([
      apiFetch(`${apiBase}/api/pr/${prId}/supplier-match/`).then((r) => { if (!r.ok) throw new Error('Failed to load vendor matches'); return r.json() }),
      apiFetch(`${apiBase}/api/pr/${prId}/details/`).then((r) => { if (!r.ok) throw new Error('Failed to load Purchase Request details'); return r.json() }),
      apiFetch(`${apiBase}/api/pr/${prId}/rfq/`)
        .then((r) => r.ok ? r.json() : { rfqs: [] })
        .catch(() => ({ rfqs: [] })),
    ])
      .then(([matchData, details, rfqData]) => {
        setData(matchData)
        setPrDetails(details)
        setExpanded((prev) => {
          const next = { ...prev }
          for (const g of matchData.groups || []) {
            if (!(g.category in next)) next[g.category] = (matchData.groups.length === 1)
          }
          return next
        })
        // Key issued RFQs by category + supplier so a supplier picked for one
        // group is never shown as picked for another (task 12).
        const issued = {}
        for (const rfq of rfqData.rfqs || []) {
          if (!rfq.status || rfq.status === 'draft') continue
          const cat = rfq.category || ''
          if (rfq.supplier?.id) issued[`${cat}::${rfq.supplier.id}`] = rfq.status
        }
        setIssuedMap(issued)
        setLoading(false)
      })
      .catch((err) => { setError(err.message || 'Failed to load'); setLoading(false) })
  }, [prId, apiBase, reloadToken])

  const onSelectSupplier = (supplier, group, selectionType) => {
    setSelectedSupplier({
      ...supplier,
      matched_category: group.category,
      category_id: group.category_id,
      groupItems: group.items,
      selection_type: selectionType,
    })
  }

  if (selectedSupplier && prDetails) {
    return (
      <RFQPreparation
        prId={prId}
        apiBase={apiBase}
        supplier={selectedSupplier}
        prDetails={prDetails}
        onBack={() => { setSelectedSupplier(null); reload() }}
      />
    )
  }

  const groups = data?.groups || []
  const uncategorized = data?.uncategorized_items || []

  return (
    <div className="supplier-section">
      <WorkflowStepper current="matching" />

      <div className="supplier-header" style={{ marginTop: 20 }}>
        <h1>Vendor Matching</h1>
        <p>
          Purchase Request <strong>#{data?.pr?.pr_no || prDetails?.pr_no || prId}</strong>
          {data && <> &mdash; {data.item_count} Item{data.item_count !== 1 ? 's' : ''}, {data.category_count} Procurement {data.category_count === 1 ? 'Category' : 'Categories'}</>}
        </p>
      </div>

      {error && <div className="alert alert-error" style={{ marginBottom: 14 }}>{error}</div>}

      {manualRfqResult && (
        <div className="alert alert-success" style={{ marginBottom: 14 }}>
          <strong>Manual RFQ issued</strong> for {manualRfqResult._category || 'this PR'} &mdash;{' '}
          {manualRfqResult.manual_supplier_name}, Quotation No. <strong>{manualRfqResult.quotation_no}</strong>.{' '}
          <a href={`${apiBase}/api/manual-rfqs/${manualRfqResult.id}/pdf/`} target="_blank" rel="noreferrer">Download RFQ PDF</a>.
        </div>
      )}
      <SplittingReviewNote review={manualRfqResult?.splitting_review} />
      {manualSplittingPrompt && (
        <SplittingJustificationDialog
          key={manualSplittingPrompt.message}
          prompt={manualSplittingPrompt}
          busy={manualRfqBusy}
          onSubmit={(justification) => createManualRfq({ justification })}
          onCancel={() => setManualSplittingPrompt(null)}
        />
      )}

      {loading ? (
        <div className="skeleton-stack">
          {[1, 2, 3].map((n) => <div key={n} className="skeleton-line" style={{ height: 90 }} />)}
        </div>
      ) : (
        <>
          {uncategorized.length > 0 && (
            <div className="alert alert-warning" style={{ marginBottom: 16 }}>
              <strong>Category Required.</strong> {uncategorized.length} item{uncategorized.length !== 1 ? 's have' : ' has'} no procurement category and cannot proceed to category-based vendor matching:
              <ul style={{ margin: '6px 0 8px', paddingLeft: 20 }}>
                {uncategorized.map((it) => <li key={it.id}>{it.item_description || 'N/A'}</li>)}
              </ul>
              <button type="button" className="btn-sm btn-secondary" onClick={onBack}>Assign categories</button>
            </div>
          )}

          {groups.length === 0 && uncategorized.length === 0 && (
            <div className="alert alert-info">This Purchase Request has no line items.</div>
          )}

          <div className="procurement-group-list">
            {groups.map((group) => (
              <ProcurementGroup
                key={group.category}
                group={group}
                apiBase={apiBase}
                expanded={Boolean(expanded[group.category])}
                onToggle={() => setExpanded((prev) => ({ ...prev, [group.category]: !prev[group.category] }))}
                issuedFor={issuedFor}
                onSelectSupplier={onSelectSupplier}
                onManualRfq={(g) => { setManualRfqGroup(g); setManualRfqError(''); setManualRfqFieldErrors({}); setManualRfqResult(null) }}
              />
            ))}
          </div>
        </>
      )}

      {manualRfqGroup && (
        <Modal labelledBy="manual-rfq-title" className="modal-content modal-md manual-rfq-modal" onClose={() => setManualRfqGroup(null)} dismissible={!manualRfqBusy}>
          <div className="modal-header">
            <h3 id="manual-rfq-title">Add unregistered vendor</h3>
            <button type="button" className="modal-close" onClick={() => setManualRfqGroup(null)} aria-label="Close add unregistered vendor" disabled={manualRfqBusy}>×</button>
          </div>
          <form onSubmit={(event) => { event.preventDefault(); createManualRfq() }} noValidate aria-busy={manualRfqBusy || undefined}>
            <div className="modal-body">
              <div className="manual-rfq-scope">
                <span className="manual-rfq-scope-label">Category group</span>
                <strong>{manualRfqGroup.category}</strong>
                <span>
                  The RFQ covers only its {manualRfqGroup.item_count} item{manualRfqGroup.item_count !== 1 ? 's' : ''}.
                  The vendor name is used for this Purchase Request only.
                </span>
              </div>
              <RequiredLegend />
              <label className="form-field">
                <span>Company / vendor name<RequiredMark /></span>
                <input
                  id="manual-rfq-name"
                  type="text"
                  value={manualRfqName}
                  onChange={(e) => { setManualRfqName(e.target.value); if (manualRfqFieldErrors.name) setManualRfqFieldErrors((prev) => ({ ...prev, name: '' })) }}
                  placeholder="e.g. Juan's Aircon Services"
                  autoComplete="off"
                  required
                  autoFocus
                  aria-invalid={manualRfqFieldErrors.name ? true : undefined}
                  aria-describedby={manualRfqFieldErrors.name ? 'manual-rfq-name-error' : undefined}
                />
                <FieldError id="manual-rfq-name-error">{manualRfqFieldErrors.name}</FieldError>
              </label>
              <label className="form-field">
                <span>Mode of procurement<RequiredMark /></span>
                <input
                  id="manual-rfq-mode"
                  type="text"
                  className="dropdown-control"
                  list="manual-rfq-modes"
                  value={manualRfqMode}
                  onChange={(e) => { setManualRfqMode(e.target.value); if (manualRfqFieldErrors.mode) setManualRfqFieldErrors((prev) => ({ ...prev, mode: '' })) }}
                  placeholder="Select a suggestion or type a mode"
                  maxLength={200}
                  required
                  aria-invalid={manualRfqFieldErrors.mode ? true : undefined}
                  aria-describedby={manualRfqFieldErrors.mode ? 'manual-rfq-mode-error' : 'manual-rfq-mode-hint'}
                />
                <datalist id="manual-rfq-modes">
                  {manualRfqModes.map((mode) => <option key={mode} value={mode} />)}
                </datalist>
                {manualRfqFieldErrors.mode
                  ? <FieldError id="manual-rfq-mode-error">{manualRfqFieldErrors.mode}</FieldError>
                  : <p className="helper-text" id="manual-rfq-mode-hint">Printed on the RFQ exactly as entered.</p>}
              </label>
              <QuotationBasisChoice name="manual-rfq-quotation-basis" value={manualRfqQuotationBasis} onChange={setManualRfqQuotationBasis} disabled={manualRfqBusy} />
              {manualRfqError && <div className="alert alert-error" role="alert">{manualRfqError}</div>}
            </div>
            <div className="modal-actions">
              <button type="button" className="btn btn-outline" onClick={() => setManualRfqGroup(null)} disabled={manualRfqBusy}>Cancel</button>
              <button type="submit" className="btn btn-primary" disabled={manualRfqBusy}>
                {manualRfqBusy ? 'Creating RFQ…' : 'Create RFQ'}
              </button>
            </div>
          </form>
        </Modal>
      )}
      {confirmDialog}

      <div className="form-actions" style={{ marginTop: 20 }}>
        <button type="button" className="btn-secondary" onClick={onBack}><ChevronLeft size={15} aria-hidden="true" /> Back to categories</button>
      </div>
    </div>
  )
}


const UnmatchedPurchaseRequests = ({ apiBase, onContinue }) => {
  const [requests, setRequests] = React.useState([])
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState('')

  React.useEffect(() => {
    let cancelled = false
    apiFetch(`${apiBase}/api/pr/unmatched/`)
      .then((response) => {
        if (!response.ok) throw new Error('Failed to load unmatched Purchase Requests')
        return response.json()
      })
      .then((data) => {
        if (!cancelled) {
          setRequests(Array.isArray(data) ? data : [])
          setLoading(false)
        }
      })
      .catch((requestError) => {
        if (!cancelled) {
          setError(requestError.message || 'Failed to load unmatched Purchase Requests')
          setLoading(false)
        }
      })
    return () => { cancelled = true }
  }, [apiBase])

  return (
    <div className="supplier-section">
      <WorkflowStepper current="matching" />
      <div className="supplier-header" style={{ marginTop: 20 }}>
        <h1>Vendor Matching</h1>
        <p>Continue matching an existing Purchase Request with registered vendors.</p>
      </div>
      {error && <div className="alert alert-error">{error}</div>}
      <div className="admin-checklist unmatched-pr-section">
        <h3>Unmatched Purchase Requests</h3>
        {loading ? (
          <div className="skeleton-stack"><div className="skeleton-line" style={{ height: 48 }} /></div>
        ) : requests.length === 0 ? (
          <div className="supplier-match-empty">No unmatched Purchase Requests available.</div>
        ) : (
          <div className="table-shell">
            <table className="enterprise-table unmatched-pr-table">
              <thead>
                <tr><th>PR No.</th><th>Category</th><th>Status</th><th>Action</th></tr>
              </thead>
              <tbody>
                {requests.map((request) => (
                  <tr key={request.id}>
                    <td><strong>{request.pr_no || `PR-${request.id}`}</strong></td>
                    <td>{request.category || 'Category not assigned'}</td>
                    <td><span className="status-badge status-review">Unmatched</span></td>
                    <td><button type="button" className="btn-sm btn-primary" onClick={() => onContinue(request.id)}>Continue Matching</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}

const RFQ_MGMT_FILTERS = [
  ['all', 'All'],
  ['awaiting', 'Awaiting Response'],
  ['received', 'Responses Received'],
  ['splitting', 'Possible Splitting'],
]

const RFQ_MGMT_SORTS = [
  ['newest_pr', 'Newest PR'],
  ['oldest_pr', 'Oldest PR'],
  ['recent_activity', 'Recent activity'],
  ['response_status', 'Response status'],
]

const PR_RFQ_STATUS_META = {
  awaiting_responses: { label: 'Awaiting Responses', className: 'status-review' },
  responses_in_progress: { label: 'Responses In Progress', className: 'tone-progress' },
  all_responses_received: { label: 'All Responses Received', className: 'tone-success' },
  no_rfqs: { label: 'No RFQs', className: 'tone-neutral' },
}

const rfqResponseIndicator = (rfq) => {
  if (rfq.has_response) return { label: 'Response Received', className: 'received' }
  if (rfq.status === 'draft') return { label: 'Draft', className: 'draft' }
  return { label: 'Awaiting Response', className: 'awaiting' }
}

// Quotations in versus RFQs sent, one segment per RFQ (the line's segment
// language). Display only; the count is also written out for screen readers.
const ResponseMeter = ({ sent = 0, received = 0 }) => {
  const total = Math.max(0, Number(sent) || 0)
  if (total === 0) return null
  const shown = Math.min(total, 12)
  const filled = Math.round((Math.min(received, total) / total) * shown)
  return (
    <span className="response-meter" role="img" aria-label={`${received} of ${total} quotations received`}>
      {Array.from({ length: shown }, (_, index) => <i key={index} className={index < filled ? 'is-done' : ''} />)}
    </span>
  )
}

// Decorative status glyph; the text beside it carries the meaning.
const STATUS_GLYPH_ICONS = { received: CheckCircle, awaiting: Clock, draft: Circle }
const StatusGlyph = ({ kind }) => {
  const Icon = STATUS_GLYPH_ICONS[kind] || Circle
  return <Icon size={13} aria-hidden="true" />
}

const rfqMgmtFormatDate = (value) => (value ? new Date(value).toLocaleDateString() : '—')
const rfqMgmtFormatDateTime = (value) => (value ? new Date(value).toLocaleString() : '—')

const RFQDocumentViewerModal = ({ viewer, onClose }) => {
  if (!viewer) return null
  return (
    <Modal labelledBy="rfq-viewer-title" overlayClassName="supplier-preview-overlay" className="supplier-preview-modal modal-lg" onClose={onClose}>
      <div className="supplier-preview-header">
        <h3 className="supplier-panel-title" id="rfq-viewer-title">{viewer.title}</h3>
        <div className="rfq-mgmt-row-actions">
          <a className="btn-sm btn-secondary" href={viewer.url} target="_blank" rel="noreferrer">Open in new tab</a>
          <button className="icon-action-btn" type="button" onClick={onClose} aria-label="Close document viewer"><X size={14} aria-hidden="true" /></button>
        </div>
      </div>
      <iframe className="supplier-preview-frame" src={viewer.url} title={viewer.title} />
    </Modal>
  )
}

const PRResponsesView = ({ group, onBack, onOpenRfq, onView, onExport, exporting = false }) => {
  const pr = group.purchase_request
  const summary = group.rfq_summary
  const responded = group.rfqs.filter((rfq) => rfq.has_response)
  const awaiting = group.rfqs.filter((rfq) => !rfq.has_response)

  return (
    <>
      <Breadcrumbs items={[{ label: 'RFQs and responses', onClick: onBack }, { label: `Responses · ${pr.pr_no}` }]} />
      <button type="button" className="btn-sm btn-secondary" onClick={onBack} style={{ marginBottom: 16 }}>
        <ChevronLeft size={14} aria-hidden="true" /> Back to RFQ Management
      </button>
      <div className="supplier-header">
        <h1>Vendor Responses · {pr.pr_no}</h1>
        <p>{pr.category || 'Category not assigned'}</p>
      </div>

      <div className="rfq-mgmt-progress" style={{ marginBottom: 16 }}>
        <span className="rfq-resp-indicator received"><StatusGlyph kind="received" /> {summary.responses_received} Response{summary.responses_received !== 1 ? 's' : ''} Received</span>
        <span className="rfq-resp-indicator awaiting"><StatusGlyph kind="awaiting" /> {summary.awaiting_response} Awaiting Response</span>
        {onExport && (
          <button type="button" className="btn-sm btn-secondary" onClick={onExport} disabled={exporting}>
            <Download size={14} aria-hidden="true" /> {exporting ? 'Exporting...' : 'Export Responses'}
          </button>
        )}
      </div>

      {responded.length === 0 ? (
        <div className="empty-state"><Clock size={48} /><h3>No responses yet</h3><p>No vendor responses have been received yet.</p></div>
      ) : (
        <div className="rfq-mgmt-response-list">
          {responded.map((rfq) => (
            <div key={rfq.id} className="rfq-mgmt-response-card">
              <div>
                <h4>{rfq.supplier.company_name}</h4>
                <p className="supplier-subtext">{rfq.rfq_no}</p>
                <span className="rfq-resp-indicator received"><StatusGlyph kind="received" /> Response Received</span>
                {' '}<SplittingFlagBadge flag={rfq.splitting_flag} />
                {rfq.submitted_at && <p className="supplier-subtext">Submitted: {new Date(rfq.submitted_at).toLocaleString()}</p>}
              </div>
              <div className="rfq-mgmt-row-actions">
                <button type="button" className="btn-sm btn-primary" onClick={() => onView(rfq.submitted_pdf_url, `Vendor Submitted RFQ · ${rfq.rfq_no}`)}>View Response</button>
                <a className="btn-sm btn-secondary" href={rfq.submitted_pdf_url} download target="_blank" rel="noreferrer"><Download size={13} /> Download</a>
                <button type="button" className="btn-sm btn-secondary" onClick={() => onOpenRfq(rfq)}>RFQ Details</button>
              </div>
            </div>
          ))}
        </div>
      )}

      {awaiting.length > 0 && (
        <>
          <h3 style={{ marginTop: 24 }}>Awaiting Response</h3>
          <div className="rfq-mgmt-response-list">
            {awaiting.map((rfq) => (
              <div key={rfq.id} className="rfq-mgmt-response-card">
                <div>
                  <h4>{rfq.supplier.company_name}</h4>
                  <p className="supplier-subtext">{rfq.rfq_no}</p>
                  <span className="rfq-resp-indicator awaiting"><StatusGlyph kind="awaiting" /> Awaiting Response</span>
                  {' '}<SplittingFlagBadge flag={rfq.splitting_flag} />
                </div>
                <div className="rfq-mgmt-row-actions">
                  {rfq.generated_pdf_url && (
                    <button type="button" className="btn-sm btn-secondary" onClick={() => onView(rfq.generated_pdf_url, `Generated RFQ · ${rfq.rfq_no}`)}>View RFQ</button>
                  )}
                  <button type="button" className="btn-sm btn-secondary" onClick={() => onOpenRfq(rfq)}>RFQ Details</button>
                </div>
              </div>
            ))}
          </div>
        </>
      )}

      {awaiting.length === 0 && responded.length > 0 && (
        <p className="helper-text" style={{ marginTop: 16 }}>All RFQs for this PR have received responses.</p>
      )}

      {/* future: Compare Quotations — this PR-level view already holds every
          supplier's submitted RFQ (rfq.submitted_pdf_url) grouped under the PR,
          so a quotation-extraction / comparison step can be added here without
          reshaping the data. */}
    </>
  )
}

const RFQDetailView = ({ group, rfq, onBack, onView }) => {
  const pr = group.purchase_request
  const supplier = rfq.supplier

  return (
    <>
      <Breadcrumbs items={[{ label: 'RFQs and responses', onClick: onBack }, { label: pr.pr_no }, { label: rfq.rfq_no }]} />
      <button type="button" className="btn-sm btn-secondary" onClick={onBack} style={{ marginBottom: 16 }}>
        <ChevronLeft size={14} aria-hidden="true" /> Back to RFQ Management
      </button>
      <div className="supplier-header">
        <h1>{rfq.rfq_no}</h1>
        <p className="record-status">Current status <span className={`status-badge ${rfq.has_response ? 'tone-success' : 'status-review'}`}>{rfq.status_label || rfq.status}</span></p>
      </div>
      <ProcurementStepper status={rfq.status} label={`Progress of ${rfq.rfq_no}`} />

      <div className="card rfq-review-card">
        <h2>RFQ Information</h2>
        <div className="detail-grid">
          <div><strong>RFQ No.: </strong><span>{rfq.rfq_no}</span></div>
          <div><strong>Status: </strong><span>{rfq.status_label || rfq.status}</span></div>
          <div><strong>Created: </strong><span>{rfqMgmtFormatDate(rfq.created_at)}</span></div>
          <div><strong>Sent: </strong><span>{rfqMgmtFormatDate(rfq.sent_at)}</span></div>
          <div><strong>Response Received: </strong><span>{rfq.submitted_at ? rfqMgmtFormatDateTime(rfq.submitted_at) : 'Not yet submitted'}</span></div>
          <div><strong>Mode of Procurement: </strong><span>{rfq.mode_of_procurement || '—'}</span></div>
          <div><strong>ABC: </strong><span>{rfq.abc || '—'}</span></div>
        </div>
        <SplittingReviewNote review={rfq.splitting_review} />
        <SplittingLinkedNote flag={rfq.splitting_flag} />
      </div>

      <div className="card rfq-review-card">
        <h2>Purchase Request</h2>
        <div className="detail-grid">
          <div><strong>PR No.: </strong><span>{pr.pr_no}</span></div>
          <div><strong>PR Date: </strong><span>{pr.date || '—'}</span></div>
          <div><strong>Category: </strong><span>{pr.category || '—'}</span></div>
          <div style={{ gridColumn: '1 / -1' }}><strong>Purpose: </strong><span>{pr.purpose || '—'}</span></div>
        </div>
      </div>

      <div className="card rfq-review-card">
        <h2>Vendor</h2>
        <div className="detail-grid">
          <div><strong>Company Name: </strong><span>{supplier.company_name}</span></div>
          <div><strong>Contact Person: </strong><span>{supplier.contact_person || '—'}</span></div>
          <div><strong>Email: </strong><span>{supplier.email || '—'}</span></div>
          <div><strong>Phone: </strong><span>{supplier.contact_phone || '—'}</span></div>
          <div style={{ gridColumn: '1 / -1' }}><strong>Address: </strong><span>{supplier.business_address || '—'}</span></div>
          <div><strong>TIN: </strong><span>{supplier.tin || '—'}</span></div>
        </div>
      </div>

      <div className="card rfq-review-card">
        <h2>Documents</h2>
        <div className="rfq-mgmt-doc-row">
          <div>
            <strong>Generated RFQ</strong>
            <p className="supplier-subtext">System-generated RFQ issued to the vendor.</p>
          </div>
          <div className="rfq-mgmt-row-actions">
            {rfq.generated_pdf_url ? (
              <>
                <button type="button" className="btn-sm btn-secondary" onClick={() => onView(rfq.generated_pdf_url, `Generated RFQ · ${rfq.rfq_no}`)}>View</button>
                <a className="btn-sm btn-secondary" href={rfq.generated_pdf_url} download target="_blank" rel="noreferrer"><Download size={13} /> Download</a>
              </>
            ) : <span className="supplier-subtext">Not generated</span>}
          </div>
        </div>
        <div className="rfq-mgmt-doc-row">
          <div>
            <strong>Vendor Submitted RFQ</strong>
            <p className="supplier-subtext">Completed, signed RFQ uploaded by the vendor. Stored separately from the generated RFQ.</p>
            {rfq.submitted_pdf_url && (
              <p className="supplier-subtext">
                {rfq.submitted_filename ? `${rfq.submitted_filename} · ` : ''}
                Received {rfq.submitted_at ? new Date(rfq.submitted_at).toLocaleString() : '—'}
              </p>
            )}
          </div>
          <div className="rfq-mgmt-row-actions">
            {rfq.submitted_pdf_url ? (
              <>
                <button type="button" className="btn-sm btn-primary" onClick={() => onView(rfq.submitted_pdf_url, `Vendor Submitted RFQ · ${rfq.rfq_no}`)}>View</button>
                <a className="btn-sm btn-secondary" href={rfq.submitted_pdf_url} download target="_blank" rel="noreferrer"><Download size={13} /> Download</a>
              </>
            ) : <span className="supplier-subtext">Not yet submitted</span>}
          </div>
        </div>
      </div>
    </>
  )
}

// Inside "RFQs and responses" (``embedded``): the RFQs issued to unregistered
// suppliers, as the page's second tab.
const ManualRFQsView = ({ apiBaseUrl, embedded = false }) => {
  const [rfqs, setRfqs] = React.useState([])
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState('')
  const [search, setSearch] = React.useState('')
  const [activeSearch, setActiveSearch] = React.useState('')
  const [openRfq, setOpenRfq] = React.useState(null)
  const [uploadingId, setUploadingId] = React.useState(null)
  const [uploadError, setUploadError] = React.useState('')
  const toast = useToast()
  const base = apiBaseUrl.replace(/\/$/, '')

  const load = React.useCallback(async (term = '') => {
    setLoading(true)
    setError('')
    try {
      const url = `${base}/api/manual-rfqs/${term ? `?search=${encodeURIComponent(term)}` : ''}`
      const res = await apiFetch(url, { cache: 'no-store' })
      if (!res.ok) throw new Error('Unable to load Manual RFQs.')
      const data = await res.json()
      setRfqs(Array.isArray(data.rfqs) ? data.rfqs : [])
      setActiveSearch(term)
    } catch (err) {
      setError(err.message || 'Unable to load Manual RFQs.')
    } finally {
      setLoading(false)
    }
  }, [base])

  // load() is shared with the search form, so it sets its own loading state.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  React.useEffect(() => { load('') }, [load])

  const uploadCompleted = async (rfq, file) => {
    if (!file) return
    setUploadingId(rfq.id)
    setUploadError('')
    try {
      const body = new FormData()
      body.append('file', file)
      const res = await apiFetch(`${base}/api/manual-rfqs/${rfq.id}/completed/`, { method: 'POST', body })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.message || data.error || 'Upload failed.')
      await load(activeSearch)
      setOpenRfq(data)
      toast.success('Completed RFQ uploaded.')
    } catch (err) {
      setUploadError(err.message || 'Upload failed.')
    } finally {
      setUploadingId(null)
    }
  }

  const intro = 'RFQs issued to unregistered vendors. The vendor name is an internal reference and is not printed on the RFQ PDF. Re-download uses the same quotation number.'
  return (
    <div className={embedded ? 'manual-rfq-panel' : 'supplier-section'}>
      {embedded ? <p className="supplier-subtext manual-rfq-intro">{intro}</p> : (
        <div className="supplier-header">
          <h1>Manual RFQs</h1>
          <p>{intro}</p>
        </div>
      )}

      <form
        className="other-supplier-search"
        style={{ marginBottom: 16 }}
        onSubmit={(e) => { e.preventDefault(); load(search.trim()) }}
      >
        <label className="form-field" style={{ flex: 1, margin: 0 }}>
          <span>Search by vendor name, PR number or quotation number</span>
          <input type="text" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="e.g. Juan's, 2026-09-001, 2026-021" />
        </label>
        <button type="submit" className="btn-primary" disabled={loading}>{loading ? 'Searching…' : 'Search'}</button>
        {activeSearch && (
          <button type="button" className="btn-secondary" onClick={() => { setSearch(''); load('') }} disabled={loading}>Show all</button>
        )}
      </form>

      {error && <div className="alert alert-error">{error}</div>}

      {loading ? (
        <div className="skeleton-stack">{[1, 2, 3].map((n) => <div key={n} className="skeleton-line" style={{ height: 90 }} />)}</div>
      ) : rfqs.length === 0 ? (
        <div className="supplier-match-empty">
          {activeSearch ? 'No manual RFQs match your search.' : 'No manual RFQs yet. Create one from Vendor Matching by choosing Manual / Unregistered Vendor.'}
        </div>
      ) : (
        <div className="supplier-match-grid">
          {rfqs.map((rfq) => (
            <article key={rfq.id} className="supplier-match-card supplier-match-card-manual">
              <div className="supplier-match-head">
                <h4>{rfq.manual_supplier_name || rfq.supplier_name}</h4>
                <span className={`status-badge ${rfq.has_response ? 'tone-success' : 'status-review'}`}>{rfq.status_label}</span>
              </div>
              <div className="supplier-match-body">
                <div><span className="match-tag match-tag-manual">Manual / Unregistered</span></div>
                <div><strong>PR:</strong> {rfq.purchase_request?.pr_no || `PR-${rfq.purchase_request?.id}`}</div>
                <div><strong>Quotation No.:</strong> {rfq.quotation_no}</div>
                <div><strong>RFQ No.:</strong> {rfq.rfq_no}</div>
                <div><strong>Delivery:</strong> Manual</div>
                {rfq.created_by && <div><strong>Issued by:</strong> {rfq.created_by}</div>}
                <div><strong>Issued:</strong> {rfq.sent_at ? new Date(rfq.sent_at).toLocaleString() : new Date(rfq.created_at).toLocaleString()}</div>
              </div>
              <div className="supplier-match-foot">
                <button type="button" className="btn-sm btn-secondary" onClick={() => { setUploadError(''); setOpenRfq(rfq) }}>Open</button>
                <a className="btn-sm btn-primary" href={`${base}/api/manual-rfqs/${rfq.id}/pdf/`} target="_blank" rel="noreferrer">Download RFQ</a>
              </div>
            </article>
          ))}
        </div>
      )}

      {openRfq && (
        <Modal labelledBy="manual-rfq-detail-title" onClose={() => setOpenRfq(null)} dismissible={uploadingId !== openRfq.id}>
            <div className="modal-header">
              <h3 id="manual-rfq-detail-title">Manual RFQ — {openRfq.manual_supplier_name || openRfq.supplier_name}</h3>
              <button type="button" className="modal-close" onClick={() => setOpenRfq(null)} aria-label="Close">×</button>
            </div>
            <div className="modal-body">
              <ProcurementStepper status={openRfq.status} label={`Progress of ${openRfq.rfq_no}`} />
              <div className="detail-grid">
                <div><strong>Vendor: </strong><span>{openRfq.manual_supplier_name || openRfq.supplier_name}</span></div>
                <div><strong>Type: </strong><span>Manual / Unregistered</span></div>
                <div><strong>PR No.: </strong><span>{openRfq.purchase_request?.pr_no || `PR-${openRfq.purchase_request?.id}`}</span></div>
                <div><strong>Quotation No.: </strong><span>{openRfq.quotation_no}</span></div>
                <div><strong>RFQ No.: </strong><span>{openRfq.rfq_no}</span></div>
                <div><strong>Delivery: </strong><span>Manual</span></div>
                <div><strong>Mode of Procurement: </strong><span>{openRfq.mode_of_procurement || 'N/A'}</span></div>
                <div><strong>Status: </strong><span>{openRfq.status_label}</span></div>
                {openRfq.created_by && <div><strong>Issued by: </strong><span>{openRfq.created_by}</span></div>}
              </div>
              <SplittingReviewNote review={openRfq.splitting_review} />

              <div className="form-actions" style={{ marginTop: 14 }}>
                <a className="btn-secondary" href={`${base}/api/manual-rfqs/${openRfq.id}/pdf/`} target="_blank" rel="noreferrer">Download Generated RFQ</a>
                {openRfq.submitted_pdf_url && (
                  <a className="btn-secondary" href={openRfq.submitted_pdf_url} target="_blank" rel="noreferrer">View Completed RFQ</a>
                )}
              </div>

              <div style={{ marginTop: 14 }}>
                <label className="form-field">
                  <span>{openRfq.has_response ? 'Replace completed RFQ (PDF only)' : 'Upload completed RFQ returned by the vendor (PDF only)'}</span>
                  <input
                    type="file"
                    accept={acceptAttr(UPLOAD_KINDS.COMPLETED_RFQ)}
                    disabled={uploadingId === openRfq.id}
                    aria-invalid={uploadError ? true : undefined}
                    aria-describedby={uploadError ? 'manual-rfq-upload-error' : undefined}
                    onChange={(e) => {
                      const picked = e.target.files?.[0] || null
                      if (picked) {
                        const check = validateFile(picked, UPLOAD_KINDS.COMPLETED_RFQ)
                        if (!check.ok) { setUploadError(check.error); e.target.value = ''; return }
                        uploadCompleted(openRfq, picked)
                      }
                    }}
                  />
                </label>
                {uploadingId === openRfq.id && <p className="field-hint" role="status">Uploading…</p>}
                <FieldError id="manual-rfq-upload-error">{uploadError}</FieldError>
              </div>
            </div>
            <div className="modal-actions">
              <button type="button" className="btn btn-secondary" onClick={() => setOpenRfq(null)} disabled={uploadingId === openRfq.id}>Close</button>
            </div>
        </Modal>
      )}
    </div>
  )
}

const RFQ_VIEWS = [
  ['registered', 'Registered vendors'],
  ['manual', 'Manual RFQs'],
]

const AdminRFQManagement = ({ apiBaseUrl, initialView = 'registered' }) => {
  // Registered suppliers' RFQs grouped by PR, or the manual RFQs issued to
  // unregistered suppliers.
  const [rfqView, setRfqView] = React.useState(initialView)
  const [groups, setGroups] = React.useState([])
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState('')
  const [filter, setFilter] = React.useState('all')
  const [sort, setSort] = React.useState('newest_pr')
  const [searchInput, setSearchInput] = React.useState('')
  const [search, setSearch] = React.useState('')
  const [sentRange, setSentRange] = React.useState(EMPTY_DATE_RANGE)
  const [exporting, setExporting] = React.useState(false)
  const [exportError, setExportError] = React.useState('')
  const [expandedPrId, setExpandedPrId] = React.useState(null)
  const [viewer, setViewer] = React.useState(null)
  const [detail, setDetail] = React.useState(null) // { mode: 'pr' | 'rfq', group, rfq? }

  const base = apiBaseUrl.replace(/\/$/, '')

  React.useEffect(() => {
    const timer = setTimeout(() => setSearch(searchInput.trim()), 300)
    return () => clearTimeout(timer)
  }, [searchInput])

  const load = React.useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const query = exportQuery({
        group_by: 'pr',
        sort,
        status: filter,
        search,
        date_from: sentRange.from,
        date_to: sentRange.to,
      })
      const response = await apiFetch(`${base}/api/rfqs/responses/${query}`)
      if (!response.ok) throw new Error('Unable to load RFQ Management data.')
      const data = await response.json()
      setGroups(Array.isArray(data.purchase_requests) ? data.purchase_requests : [])
    } catch (loadError) {
      setError(loadError.message || 'Unable to load RFQ Management data.')
    } finally {
      setLoading(false)
    }
  }, [base, filter, sort, search, sentRange])

  // Refetch when the filter, sort, search or date range changes; load() owns its loading state.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  React.useEffect(() => { load() }, [load])

  // One CSV row per RFQ sent.
  const runExport = async (params, filename) => {
    setExportError('')
    setExporting(true)
    await downloadFile(apiBaseUrl, `/api/admin/export/rfqs/${exportQuery(params)}`, filename, setExportError)
    setExporting(false)
  }
  // The list: same filters as on screen.
  const handleExport = () => runExport(
    { status: filter, search, date_from: sentRange.from, date_to: sentRange.to },
    'rfqs.csv',
  )
  // One PR's responses screen: every RFQ on that PR, whatever the list filter.
  const handleExportPr = (pr) => runExport(
    { pr_id: String(pr.id) },
    `rfqs_${String(pr.pr_no || pr.id).replace(/[^\w-]+/g, '_')}.csv`,
  )

  const openDocument = (url, title) => setViewer({ url: bustCache(url), title })
  const closeViewer = () => setViewer(null)

  let content
  if (detail?.mode === 'rfq') {
    content = (
      <RFQDetailView
        group={detail.group}
        rfq={detail.rfq}
        onBack={() => setDetail(null)}
        onView={openDocument}
      />
    )
  } else if (detail?.mode === 'pr') {
    content = (
      <PRResponsesView
        group={detail.group}
        onBack={() => setDetail(null)}
        onOpenRfq={(rfq) => setDetail({ mode: 'rfq', group: detail.group, rfq })}
        onView={openDocument}
        onExport={() => handleExportPr(detail.group.purchase_request)}
        exporting={exporting}
      />
    )
  } else {
    content = (
      <>
        <div className="supplier-header">
          <h1>RFQs and responses</h1>
          <p>RFQs grouped by Purchase Request. See how many vendors were sent an RFQ for each PR and which have responded. Manual RFQs to unregistered vendors have their own tab.</p>
        </div>

        <div className="rfq-view-tabs" role="tablist" aria-label="RFQs">
          {RFQ_VIEWS.map(([value, label]) => (
            <button key={value} type="button" role="tab" id={`rfq-view-${value}`} aria-controls="rfq-view-panel"
              aria-selected={rfqView === value} tabIndex={rfqView === value ? 0 : -1}
              className={`rfq-view-tab${rfqView === value ? ' is-active' : ''}`}
              onClick={() => setRfqView(value)}
              onKeyDown={(event) => {
                if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return
                const next = RFQ_VIEWS[(RFQ_VIEWS.findIndex(([key]) => key === value) + 1) % RFQ_VIEWS.length][0]
                setRfqView(next)
                document.getElementById(`rfq-view-${next}`)?.focus()
              }}>
              {label}
            </button>
          ))}
        </div>

        <div role="tabpanel" id="rfq-view-panel" aria-labelledby={`rfq-view-${rfqView}`}>
        {rfqView === 'manual' ? <ManualRFQsView apiBaseUrl={apiBaseUrl} embedded /> : (<>

        <div className="rfq-mgmt-toolbar">
          <div className="rfq-mgmt-filter-group">
            {RFQ_MGMT_FILTERS.map(([value, label]) => (
              <button key={value} type="button" className={`btn-sm ${filter === value ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setFilter(value)}>{label}</button>
            ))}
          </div>
          <div className="rfq-mgmt-toolbar-right">
            <div className="rfq-mgmt-search">
              <Search size={14} />
              <input type="search" value={searchInput} onChange={(event) => setSearchInput(event.target.value)} placeholder="Search PR no, RFQ no, or vendor" />
            </div>
            <select className="rfq-mgmt-sort" value={sort} onChange={(event) => setSort(event.target.value)} aria-label="Sort Purchase Requests">
              {RFQ_MGMT_SORTS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
            <button type="button" className="btn-sm btn-secondary" onClick={load} disabled={loading}>
              <RefreshCw size={14} className={loading ? 'spin' : ''} /> Refresh
            </button>
            <button type="button" className="btn-sm btn-secondary" onClick={handleExport} disabled={exporting}>
              <Download size={14} aria-hidden="true" /> {exporting ? 'Exporting...' : 'Export Report'}
            </button>
          </div>
        </div>

        <div className="data-toolbar rfq-mgmt-dates">
          <DateRangeFields label="Sent" value={sentRange} onChange={setSentRange} />
        </div>

        {error && <div className="alert alert-error" style={{ marginBottom: 16 }}>{error}</div>}

        {loading ? <SkeletonRows count={4} /> : groups.length === 0 ? (
          <div className="empty-state">
            <FileText size={48} />
            <h3>No RFQs found</h3>
            <p>{filter === 'splitting' && !search && !sentRange.from && !sentRange.to
              ? 'No RFQs have been flagged for possible contract splitting.'
              : search || filter !== 'all' || sentRange.from || sentRange.to ? 'No Purchase Requests match the current filters.' : 'No RFQs have been generated yet.'}</p>
          </div>
        ) : (
          <div className="rfq-mgmt-groups">
            {groups.map((group) => {
              const pr = group.purchase_request
              const summary = group.rfq_summary
              const statusMeta = PR_RFQ_STATUS_META[summary.status] || PR_RFQ_STATUS_META.no_rfqs
              const expanded = expandedPrId === pr.id
              return (
                <div key={pr.id} className={`rfq-mgmt-group ${expanded ? 'expanded' : ''}`}>
                  <button type="button" className="rfq-mgmt-group-header" onClick={() => setExpandedPrId(expanded ? null : pr.id)} aria-expanded={expanded}>
                    <span className="rfq-mgmt-chevron">{expanded ? <ChevronDown size={16} /> : <ChevronRight size={16} />}</span>
                    <span className="rfq-mgmt-group-title">
                      <strong>{pr.pr_no}</strong>
                      <span className="rfq-mgmt-group-category">{pr.category || 'Category not assigned'}</span>
                    </span>
                    <span className="rfq-mgmt-group-counts">
                      {summary.category_count ? `${summary.category_count} ${summary.category_count === 1 ? 'Category' : 'Categories'} • ` : ''}
                      {summary.sent} RFQ{summary.sent !== 1 ? 's' : ''} • {summary.responses_received} Response{summary.responses_received !== 1 ? 's' : ''}
                    </span>
                    <span className="rfq-mgmt-group-state">
                      <span className={`status-badge ${statusMeta.className}`}>{statusMeta.label}</span>
                      <SplittingFlagBadge count={summary.splitting_flag_count || 0} />
                      <ResponseMeter sent={summary.sent} received={summary.responses_received} />
                    </span>
                  </button>

                  {expanded && (
                    <div className="rfq-mgmt-group-body">
                      <div className="rfq-mgmt-progress">
                        <span>{summary.sent} Sent</span>
                        <span className="rfq-resp-indicator received"><StatusGlyph kind="received" /> {summary.responses_received} Received</span>
                        <span className="rfq-resp-indicator awaiting"><StatusGlyph kind="awaiting" /> {summary.awaiting_response} Awaiting</span>
                        {summary.responses_received > 0 && (
                          <button type="button" className="btn-sm btn-primary" onClick={() => setDetail({ mode: 'pr', group })}>View All Responses</button>
                        )}
                      </div>
                      {(group.categories && group.categories.length
                        ? group.categories
                        : [{ category: pr.category || 'Uncategorized', rfqs: group.rfqs, rfq_count: group.rfqs.length, response_count: group.rfqs.filter((r) => r.has_response).length, item_count: 0 }]
                      ).map((catGroup) => (
                        <div key={catGroup.category} className="rfq-mgmt-category">
                          <div className="rfq-mgmt-category-head">
                            <strong>{catGroup.category}</strong>
                            <span className="rfq-mgmt-group-counts">
                              {catGroup.item_count ? `${catGroup.item_count} Item${catGroup.item_count !== 1 ? 's' : ''} · ` : ''}
                              {catGroup.rfq_count} RFQ{catGroup.rfq_count !== 1 ? 's' : ''} · {catGroup.response_count} Response{catGroup.response_count !== 1 ? 's' : ''}
                            </span>
                            <SplittingFlagBadge count={catGroup.splitting_flag_count || 0} />
                          </div>
                          <div className="table-shell" tabIndex={0} role="region" aria-label={`RFQs for ${catGroup.category}`}>
                            <table className="enterprise-table">
                              <thead>
                                <tr><th>Vendor</th><th>Quotation No.</th><th>Sent</th><th>Received</th><th>Status</th><th>Actions</th></tr>
                              </thead>
                              <tbody>
                                {catGroup.rfqs.map((rfq) => {
                                  const indicator = rfqResponseIndicator(rfq)
                                  return (
                                    <tr key={rfq.id}>
                                      <td>
                                        <div className="rfq-mgmt-supplier-cell">
                                          <span>{rfq.supplier?.company_name || rfq.manual_supplier_name || rfq.supplier_name}</span>
                                          <SplittingFlagBadge flag={rfq.splitting_flag} />
                                        </div>
                                      </td>
                                      <td><strong>{rfq.rfq_no || '—'}</strong></td>
                                      <td>{rfq.sent_at ? new Date(rfq.sent_at).toLocaleDateString() : '—'}</td>
                                      <td>{rfq.submitted_at ? new Date(rfq.submitted_at).toLocaleDateString() : '—'}</td>
                                      <td><span className={`rfq-resp-indicator ${indicator.className}`}><StatusGlyph kind={indicator.className} /> {indicator.label}</span></td>
                                      <td>
                                        <div className="rfq-mgmt-row-actions">
                                          <button type="button" className="btn-sm btn-secondary" onClick={() => setDetail({ mode: 'rfq', group, rfq })}>View RFQ</button>
                                          {rfq.generated_pdf_url && (
                                            <button type="button" className="btn-sm btn-secondary" onClick={() => openDocument(rfq.generated_pdf_url, `Generated RFQ · ${rfq.rfq_no}`)}>View Generated</button>
                                          )}
                                          {rfq.submitted_pdf_url ? (
                                            <>
                                              <button type="button" className="btn-sm btn-primary" onClick={() => openDocument(rfq.submitted_pdf_url, `Vendor Submitted RFQ · ${rfq.rfq_no}`)}>View Response</button>
                                              <a className="btn-sm btn-secondary" href={rfq.submitted_pdf_url} download target="_blank" rel="noreferrer"><Download size={13} /> Download</a>
                                            </>
                                          ) : (
                                            <span className="supplier-subtext">No response yet</span>
                                          )}
                                        </div>
                                      </td>
                                    </tr>
                                  )
                                })}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}
        </>)}
        </div>
      </>
    )
  }

  return (
    <div className="supplier-section">
      {exportError && <div className="alert alert-error" role="alert" style={{ marginBottom: 16 }}>{exportError}</div>}
      {content}
      <RFQDocumentViewerModal viewer={viewer} onClose={closeViewer} />
    </div>
  )
}

// What each supplier decision means for the supplier, stated before it is made.
const SUPPLIER_DECISION_COPY = {
  Approved: {
    title: 'Approve Vendor',
    consequence: 'The vendor gains access to procurement opportunities, RFQs and quotations, and can be matched to Purchase Requests in its categories.',
    confirmLabel: 'Confirm Approval',
  },
  Rejected: {
    title: 'Reject Vendor',
    consequence: 'The vendor loses access to opportunities, RFQs and quotations, and sees your remarks. To be reconsidered they must contact the BAC.',
    confirmLabel: 'Confirm Rejection',
  },
  'For Compliance': {
    title: 'Request Additional Documents',
    consequence: 'The vendor is asked to resubmit documents and stays locked out of procurement until the BAC approves them again.',
    confirmLabel: 'Confirm Request',
  },
}

const ADMIN_TAB_LABELS = {
  dashboard: 'Dashboard',
  'pr-monitoring': 'Purchase Requests',
  'assign-categories': 'Assign categories',
  'supplier-matching': 'Vendor matching',
  'rfq-responses': 'RFQs and responses',
  'manual-rfqs': 'Manual RFQs',
  suppliers: 'Vendors',
  'buyer-accounts': 'End user accounts',
  'pr-numbering-settings': 'PR numbering',
  'pr-notification-settings': 'Email notifications',
  'audit-trail': 'Audit Trail',
  profile: 'My profile',
}

// Workflow screens reached from PR Review & Monitoring, not from the sidebar.
const ADMIN_WORKFLOW_TABS = new Set(['assign-categories', 'supplier-matching'])

// Normalized form of the review form's tracked values, used to tell whether
// the BAC has actually changed anything (and so must give a reason).
const prFormSignature = (form) => {
  if (!form) return ''
  const text = (value) => String(value ?? '').trim()
  const num = (value) => {
    const parsed = parseFloat(String(value ?? '').replace(/,/g, ''))
    return Number.isFinite(parsed) ? parsed.toFixed(2) : '0.00'
  }
  return JSON.stringify({
    fields: ['entity_name', 'fund_cluster', 'office_section', 'responsibility_center_code', 'date', 'purpose',
      'requested_by', 'funds_available_by', 'approved_by', 'twg_verified_by', 'category'].map((key) => text(form[key])),
    items: (form.items || []).map((item) => [item.id ?? null, text(item.stock_property_no), text(item.unit),
      text(item.item_description), num(item.quantity), num(item.unit_cost), text(item.category)]),
  })
}

const PR_STATUS_LABELS = { uploaded: 'Submitted', in_review: 'In Review', matched: 'Matched', approved: 'Completed', rejected: 'Rejected' }

const Admin = () => {
  const navigate = useNavigate()
  const [accountUser, setAccountUser] = React.useState(() => getStoredUser())
  const [currentTab, setCurrentTab] = React.useState('dashboard')
  const [workflowPrId, setWorkflowPrId] = React.useState(null)
  // The category group Supplier Matching opens on (from a PR's progress rows).
  const [matchingFocusCategory, setMatchingFocusCategory] = React.useState('')
  const [prRecords, setPrRecords] = React.useState([])
  const [prLoading, setPrLoading] = React.useState(false)
  const [prError, setPrError] = React.useState('')
  const [prSavingId, setPrSavingId] = React.useState(null)
  const [prDeletingId, setPrDeletingId] = React.useState(null)
  const [prDeleteConfirmId, setPrDeleteConfirmId] = React.useState(null)
  const [prDeleteError, setPrDeleteError] = React.useState('')
  // "Show deleted": soft-deleted PRs live in their own list, so the dashboard,
  // matching and every other screen only ever see current PRs.
  const [prShowDeleted, setPrShowDeleted] = React.useState(false)
  const [deletedPrRecords, setDeletedPrRecords] = React.useState([])
  const [prRestoreTarget, setPrRestoreTarget] = React.useState(null)
  const [prRestoreBusy, setPrRestoreBusy] = React.useState(false)
  const [prRestoreError, setPrRestoreError] = React.useState('')
  const [prHistory, setPrHistory] = React.useState(null)
  const [viewingPr, setViewingPr] = React.useState(null)
  const [prStatusFilter, setPrStatusFilter] = React.useState('all')
  const [prDateRange, setPrDateRange] = React.useState(EMPTY_DATE_RANGE)
  const [expandedPrId, setExpandedPrId] = React.useState(null)
  const [editingPr, setEditingPr] = React.useState(null)
  // A post / take-down from the PR details: reflect it in the open PR and the list.
  const handlePostingChange = React.useCallback((prId, posting) => {
    const patch = { is_posted: posting.is_posted, posted_at: posting.posted_at, posted_by: posting.posted_by }
    setEditingPr((current) => (current?.id === prId ? { ...current, ...patch } : current))
    setPrRecords((current) => current.map((record) => (record.id === prId ? { ...record, ...patch } : record)))
  }, [])
  const [editPrForm, setEditPrForm] = React.useState(null)
  const [editPrLoading, setEditPrLoading] = React.useState(false)
  const [editPrSaving, setEditPrSaving] = React.useState(false)
  const [editPrNumberMode, setEditPrNumberMode] = React.useState('automatic')
  const [editPrCustomNumber, setEditPrCustomNumber] = React.useState('')
  const [editPrSourceUrl, setEditPrSourceUrl] = React.useState('')
  const [editPrSourceFilename, setEditPrSourceFilename] = React.useState('')
  const [editPrSignatureValidation, setEditPrSignatureValidation] = React.useState(null)
  // Signatures the submitter confirmed by hand ("Please confirm") - shown to
  // the BAC reviewer next to the live recheck.
  const [editPrSignatureConfirmations, setEditPrSignatureConfirmations] = React.useState([])
  const [editPrSignatureChecking, setEditPrSignatureChecking] = React.useState(false)
  // The BAC reviewer's verification of each required signature the detector
  // did not find: {key: note}. Sent when assigning the PR number.
  const [editPrSignatureVerifications, setEditPrSignatureVerifications] = React.useState({})
  const [editPrSignatureError, setEditPrSignatureError] = React.useState('')
  // A failed save or PR number assignment (e.g. a duplicate custom number),
  // shown as a dialog over the review modal: { title, message } or null.
  const [editPrSaveError, setEditPrSaveError] = React.useState(null)
  const editPrCustomNumberRef = React.useRef(null)
  const [dashboardStats, setDashboardStats] = React.useState(null)
  const [dashboardLoading, setDashboardLoading] = React.useState(false)
  const [dashboardError, setDashboardError] = React.useState('')
  const [dashboardUpdatedAt, setDashboardUpdatedAt] = React.useState(null)
  // Procurement summary PDF: defaults to this month so far.
  const [summaryRange, setSummaryRange] = React.useState(() => {
    const today = localDateKey(new Date())
    return { from: `${today.slice(0, 8)}01`, to: today }
  })
  const [summaryBusy, setSummaryBusy] = React.useState(false)
  const [summaryError, setSummaryError] = React.useState('')
  // The filename being exported, or '' - one export per page at a time.
  const [exportingSuppliers, setExportingSuppliers] = React.useState('')
  const [exportingPrs, setExportingPrs] = React.useState('')
  const [exportError, setExportError] = React.useState('')
  const [prNumberFormat, setPrNumberFormat] = React.useState(null)
  const [prNumberFormatDraft, setPrNumberFormatDraft] = React.useState(null)
  const [prNumberFormatLoading, setPrNumberFormatLoading] = React.useState(false)
  const [prNumberFormatSaving, setPrNumberFormatSaving] = React.useState(false)
  const [prNumberFormatError, setPrNumberFormatError] = React.useState('')
  const [prNumberFormatMessage, setPrNumberFormatMessage] = React.useState('')
  const [prNotificationSettingsDraft, setPrNotificationSettingsDraft] = React.useState(null)
  const [prNotificationSettingsLoading, setPrNotificationSettingsLoading] = React.useState(false)
  const [prNotificationSettingsSaving, setPrNotificationSettingsSaving] = React.useState(false)
  const [prNotificationSettingsError, setPrNotificationSettingsError] = React.useState('')
  const [prNotificationSettingsMessage, setPrNotificationSettingsMessage] = React.useState('')
  const [editingStatusById, setEditingStatusById] = React.useState({})
  const [pendingStatusById, setPendingStatusById] = React.useState({})
  const [supplierRegistrations, setSupplierRegistrations] = React.useState([])
  const [supplierLoading, setSupplierLoading] = React.useState(false)
  const [supplierError, setSupplierError] = React.useState('')
  const [supplierActioningId, setSupplierActioningId] = React.useState(null)
  const [supplierStatusFilter, setSupplierStatusFilter] = React.useState('all')
  const [supplierSourceFilter, setSupplierSourceFilter] = React.useState('all')
  // Quick tab or summary card: 'attention' (default), 'pending', 'expired', ... (lib/supplierAttention.js)
  const [supplierView, setSupplierView] = React.useState('attention')
  // Suppliers the BAC adds itself (one at a time or by CSV) and their invitations.
  const [addSupplierOpen, setAddSupplierOpen] = React.useState(false)
  const [importSuppliersOpen, setImportSuppliersOpen] = React.useState(false)
  const [resendingInvitationId, setResendingInvitationId] = React.useState(null)
  const [supplierDateRange, setSupplierDateRange] = React.useState(EMPTY_DATE_RANGE)
  const [supplierDetails, setSupplierDetails] = React.useState({})
  const [selectedSupplierId, setSelectedSupplierId] = React.useState(null)
  const [selectedSupplierDetails, setSelectedSupplierDetails] = React.useState(null)
  // Which supplier review the latest details request belongs to.
  const reviewRequestRef = React.useRef(null)
  const [reviewRemarks, setReviewRemarks] = React.useState('')
  const [reviewAction, setReviewAction] = React.useState(null)
  const [supplierDeleteConfirm, setSupplierDeleteConfirm] = React.useState(null)
  const [supplierDeletingId, setSupplierDeletingId] = React.useState(null)
  const [supplierDeleteError, setSupplierDeleteError] = React.useState('')
  // "Show deleted": soft-deleted suppliers are kept in their own list, so the
  // dashboard and every other screen only ever see current suppliers.
  const [supplierShowDeleted, setSupplierShowDeleted] = React.useState(false)
  const [deletedSuppliers, setDeletedSuppliers] = React.useState([])
  // { supplier, mode: 'deactivate' | 'reactivate' | 'restore' } while its reason dialog is open.
  const [supplierStatusAction, setSupplierStatusAction] = React.useState(null)
  const [supplierStatusBusy, setSupplierStatusBusy] = React.useState(false)
  const [supplierStatusError, setSupplierStatusError] = React.useState('')
  const [supplierHistory, setSupplierHistory] = React.useState(null)
  const [documentStatusDrafts, setDocumentStatusDrafts] = React.useState({})
  // The BAC's unsaved field checks per document: { [id]: { field_checks, valid_until } }.
  const [documentReviewDrafts, setDocumentReviewDrafts] = React.useState({})
  const [previewDoc, setPreviewDoc] = React.useState(null)
  const [previewVisible, setPreviewVisible] = React.useState(false)
  const [navCollapsed, setNavCollapsed] = React.useState(false)
  const [buyerAccountForm, setBuyerAccountForm] = React.useState({ username: '', fullName: '', email: '', unitOffice: '' })
  const [buyerAccountSaving, setBuyerAccountSaving] = React.useState(false)
  const [buyerAccountMessage, setBuyerAccountMessage] = React.useState('')
  const [buyerAccountError, setBuyerAccountError] = React.useState('')
  const [buyerAccounts, setBuyerAccounts] = React.useState([])
  const [buyerAccountsLoading, setBuyerAccountsLoading] = React.useState(false)
  const [buyerAccountActionId, setBuyerAccountActionId] = React.useState(null)
  const [resendingSetupId, setResendingSetupId] = React.useState(null)
  // { account, mode: 'deactivate' | 'reactivate' } while the reason dialog is open.
  const [buyerStatusAction, setBuyerStatusAction] = React.useState(null)
  const [buyerStatusError, setBuyerStatusError] = React.useState('')
  const [buyerHistoryAccount, setBuyerHistoryAccount] = React.useState(null)
  const apiBaseUrl = import.meta.env.VITE_API_BASE_URL || 'http://127.0.0.1:8000'
  // Change history for the PR open in the review modal (BAC edits vs. the
  // original upload). Loaded in every status, including locked/numbered PRs.
  const editPrChanges = usePrChanges(apiBaseUrl, editingPr?.id, { enabled: Boolean(editingPr) })
  const [editPrInitialSignature, setEditPrInitialSignature] = React.useState('')
  const [editPrReason, setEditPrReason] = React.useState('')
  const [editPrShowChanges, setEditPrShowChanges] = React.useState(false)
  const [editPrDocHidden, setEditPrDocHidden] = React.useState(false)
  const [confirmDialog, confirm] = useConfirm()
  const toast = useToast()
  const prStatusOptions = [
    { value: 'uploaded', label: 'Submitted' },
    { value: 'in_review', label: 'In Review' },
    { value: 'matched', label: 'Matched' },
    { value: 'approved', label: 'Completed' },
    { value: 'rejected', label: 'Rejected' },
  ]

  const handleLogout = () => {
    apiFetch(`${apiBaseUrl}/api/logout/`, { method: 'POST' }).catch(() => {})
    authStore.clear()
    navigate('/login')
  }

  const loadBuyerAccounts = React.useCallback(async () => {
    setBuyerAccountsLoading(true)
    try {
      const response = await apiFetch(`${apiBaseUrl.replace(/\/$/, '')}/api/buyer-accounts/`)
      if (!response.ok) throw new Error('Unable to load End User accounts.')
      setBuyerAccounts(await response.json())
    } catch (error) {
      setBuyerAccountError(error?.message || 'Unable to load End User accounts.')
    } finally {
      setBuyerAccountsLoading(false)
    }
  }, [apiBaseUrl])

  const handleBuyerAccountSubmit = async (event) => {
    event.preventDefault()
    setBuyerAccountMessage('')
    setBuyerAccountError('')

    setBuyerAccountSaving(true)
    try {
      const response = await apiFetch(`${apiBaseUrl.replace(/\/$/, '')}/api/register/`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: buyerAccountForm.username.trim(),
          fullName: buyerAccountForm.fullName.trim(),
          email: buyerAccountForm.email.trim(),
          unitOffice: buyerAccountForm.unitOffice.trim(),
          role: 'buyer',
        }),
      })
      const result = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(result.message || 'Unable to create End User account.')
      const createdName = buyerAccountForm.fullName.trim() || buyerAccountForm.username.trim()
      if (result.welcome_email_sent === false) {
        // The account exists; only the email failed. "Resend setup email" on
        // the account sends a fresh link once email works again.
        setBuyerAccountMessage(`End User account created, but the setup email to ${result.email} could not be sent. Use "Resend setup email" on the account to try again.`)
        toast.error(`Account created for ${createdName}, but the setup email could not be sent. Use "Resend setup email" to try again.`)
      } else {
        setBuyerAccountMessage(`End User account created. A setup email was sent to ${result.email || buyerAccountForm.email.trim()}.`)
        toast.success(`End User account created for ${createdName}. Setup email sent.`)
      }
      setBuyerAccountForm({ username: '', fullName: '', email: '', unitOffice: '' })
      loadBuyerAccounts()
    } catch (error) {
      setBuyerAccountError(error?.message || 'Unable to create End User account.')
    } finally {
      setBuyerAccountSaving(false)
    }
  }

  const buyerAccountTable = useTableControls(buyerAccounts, {
    search: (account) => [account.full_name, account.username, account.email, account.unit_office],
    pageSize: 10,
  })
  const filteredBuyerAccounts = buyerAccountTable.rows

  // A new set-password link for an account that has never signed in. Any
  // earlier link stops working.
  const handleResendSetupEmail = async (account) => {
    const name = account.full_name || account.username
    setResendingSetupId(account.id)
    setBuyerAccountError('')
    try {
      const response = await apiFetch(`${apiBaseUrl.replace(/\/$/, '')}/api/buyer-accounts/${account.id}/resend-setup/`, {
        method: 'POST',
      })
      const result = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(result.message || 'Unable to resend the setup email.')
      if (result.welcome_email_sent === false) {
        toast.error(`The setup email to ${result.email} could not be sent. Check the connection and try again.`)
      } else {
        toast.success(`Setup email sent to ${name} (${result.email}). The new link replaces any earlier one.`)
      }
    } catch (error) {
      toast.error(error?.message || 'Unable to resend the setup email.')
    } finally {
      setResendingSetupId(null)
    }
  }

  // Accounts are never deleted: deactivate (and reactivate) with a reason.
  const handleBuyerAccountStatus = async (account, mode, reason) => {
    setBuyerAccountActionId(account.id)
    setBuyerStatusError('')
    try {
      const response = await apiFetch(`${apiBaseUrl.replace(/\/$/, '')}/api/users/${account.id}/${mode}/`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason }),
      })
      const result = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(result.message || `Unable to ${mode} the account.`)
      setBuyerAccounts((current) => current.map((item) => (item.id === account.id ? { ...item, ...result, id: item.id } : item)))
      setBuyerStatusAction(null)
      toast.success(mode === 'deactivate'
        ? `${account.username} is deactivated and can no longer sign in.`
        : `${account.username} is active again.`)
    } catch (error) {
      setBuyerStatusError(error?.message || `Unable to ${mode} the account.`)
    } finally {
      setBuyerAccountActionId(null)
    }
  }

  const handleContinueMatching = React.useCallback((prId) => {
    setWorkflowPrId(prId)
    setMatchingFocusCategory('')
    setCurrentTab('supplier-matching')
  }, [])

  const loadSupplierRegistrations = React.useCallback(async () => {
    setSupplierLoading(true)
    setSupplierError('')
    try {
      const res = await apiFetch(`${apiBaseUrl.replace(/\/$/, '')}/api/suppliers/`)
      if (!res.ok) {
        throw new Error('Failed to load vendor registrations')
      }
      const data = await res.json()
      setSupplierRegistrations(Array.isArray(data) ? data : [])
    } catch (error) {
      console.error(error)
      setSupplierError(error?.message || 'Failed to load vendor registrations')
    } finally {
      setSupplierLoading(false)
    }
  }, [apiBaseUrl])

  const loadDashboardStats = React.useCallback(async () => {
    setDashboardLoading(true)
    setDashboardError('')
    try {
      const res = await apiFetch(`${apiBaseUrl.replace(/\/$/, '')}/api/admin/dashboard-summary/`)
      if (!res.ok) throw new Error('Failed to load dashboard data')
      setDashboardStats(await res.json())
      setDashboardUpdatedAt(new Date())
    } catch (error) {
      console.error(error)
      setDashboardError(error?.message || 'Failed to load dashboard data')
    } finally {
      setDashboardLoading(false)
    }
  }, [apiBaseUrl])

  const loadPrNumberFormat = React.useCallback(async () => {
    setPrNumberFormatLoading(true)
    setPrNumberFormatError('')
    try {
      const res = await apiFetch(`${apiBaseUrl.replace(/\/$/, '')}/api/admin/pr-number-format/`)
      if (!res.ok) throw new Error('Failed to load PR numbering settings')
      const data = await res.json()
      setPrNumberFormat(data)
      setPrNumberFormatDraft(data)
    } catch (error) {
      console.error(error)
      setPrNumberFormatError(error?.message || 'Failed to load PR numbering settings')
    } finally {
      setPrNumberFormatLoading(false)
    }
  }, [apiBaseUrl])

  const handleSavePrNumberFormat = async (event) => {
    event.preventDefault()
    setPrNumberFormatSaving(true)
    setPrNumberFormatError('')
    setPrNumberFormatMessage('')
    try {
      const res = await apiFetch(`${apiBaseUrl.replace(/\/$/, '')}/api/admin/pr-number-format/`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prefix: prNumberFormatDraft.prefix,
          date_granularity: prNumberFormatDraft.date_granularity,
          separator: prNumberFormatDraft.separator,
          sequence_digits: Number(prNumberFormatDraft.sequence_digits),
          reset_period: prNumberFormatDraft.reset_period,
        }),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok) throw new Error(data?.message || 'Failed to save PR numbering settings')
      setPrNumberFormat(data)
      setPrNumberFormatDraft(data)
      setPrNumberFormatMessage('PR numbering settings saved.')
    } catch (error) {
      console.error(error)
      setPrNumberFormatError(error?.message || 'Failed to save PR numbering settings')
    } finally {
      setPrNumberFormatSaving(false)
    }
  }

  // Mirrors backend _compose_pr_number() so the panel can preview the effect
  // of an unsaved edit without a round trip; the authoritative value always
  // comes back from the GET/PATCH response once loaded/saved.
  const previewPrNumber = (draft, sequence) => {
    if (!draft) return ''
    const now = new Date()
    const parts = []
    if (draft.prefix) parts.push(draft.prefix)
    if (draft.date_granularity === 'year' || draft.date_granularity === 'year_month') {
      parts.push(String(now.getFullYear()))
    }
    if (draft.date_granularity === 'year_month') {
      parts.push(String(now.getMonth() + 1).padStart(2, '0'))
    }
    const digits = Number(draft.sequence_digits) || 1
    parts.push(String(sequence).padStart(digits, '0'))
    return parts.join(draft.separator ?? '')
  }

  const loadPrNotificationSettings = React.useCallback(async () => {
    setPrNotificationSettingsLoading(true)
    setPrNotificationSettingsError('')
    try {
      const res = await apiFetch(`${apiBaseUrl.replace(/\/$/, '')}/api/admin/pr-notification-settings/`)
      if (!res.ok) throw new Error('Failed to load PR notification settings')
      const data = await res.json()
      setPrNotificationSettingsDraft(data)
    } catch (error) {
      console.error(error)
      setPrNotificationSettingsError(error?.message || 'Failed to load PR notification settings')
    } finally {
      setPrNotificationSettingsLoading(false)
    }
  }, [apiBaseUrl])

  const handleSavePrNotificationSettings = async (event) => {
    event.preventDefault()
    setPrNotificationSettingsSaving(true)
    setPrNotificationSettingsError('')
    setPrNotificationSettingsMessage('')
    try {
      const res = await apiFetch(`${apiBaseUrl.replace(/\/$/, '')}/api/admin/pr-notification-settings/`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(prNotificationSettingsDraft),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok) throw new Error(data?.message || 'Failed to save PR notification settings')
      setPrNotificationSettingsDraft(data)
      setPrNotificationSettingsMessage('PR notification settings saved.')
    } catch (error) {
      console.error(error)
      setPrNotificationSettingsError(error?.message || 'Failed to save PR notification settings')
    } finally {
      setPrNotificationSettingsSaving(false)
    }
  }

  const loadSupplierDetails = React.useCallback(async (supplierId) => {
    try {
      const res = await apiFetch(`${apiBaseUrl.replace(/\/$/, '')}/api/suppliers/${supplierId}/profile/`)
      if (!res.ok) {
        throw new Error('Failed to load vendor details')
      }
      const payload = await res.json()
      setSupplierDetails((prev) => ({ ...prev, [supplierId]: payload }))
      return payload
    } catch (error) {
      console.error(error)
      throw error
    }
  }, [apiBaseUrl])

  const handleSelectSupplier = async (supplier) => {
    setSelectedSupplierId(supplier.id)
    // Each decision gets new remarks; the last ones show read-only below the box.
    setReviewRemarks('')
    setDocumentStatusDrafts({})
    setDocumentReviewDrafts({})

    // Show the cached copy at once, but always refetch: the supplier may have
    // edited their profile since it was cached, and the change log must be
    // current for review.
    const cached = supplierDetails[supplier.id]
    setSelectedSupplierDetails(cached || null)
    reviewRequestRef.current = supplier.id

    try {
      const payload = await loadSupplierDetails(supplier.id)
      // Ignore a late response for a review that was closed or switched.
      if (reviewRequestRef.current === supplier.id) setSelectedSupplierDetails(payload)
    } catch (error) {
      if (!cached && reviewRequestRef.current === supplier.id) setSupplierError(error?.message || 'Failed to load vendor details')
    }
  }

  // Re-read the open review (e.g. after a decision) so the change log shows it.
  const refreshSupplierReview = async (supplierId) => {
    // The list's attention items and Approve / Reject change with every decision.
    loadSupplierRegistrations()
    try {
      const payload = await loadSupplierDetails(supplierId)
      if (reviewRequestRef.current === supplierId) setSelectedSupplierDetails(payload)
    } catch {
      // The decision itself succeeded; a stale log until reopen is acceptable.
    }
  }

  const handleDocumentStatusChange = (documentId, nextStatus) => {
    setDocumentStatusDrafts((prev) => ({ ...prev, [documentId]: nextStatus }))
    setSelectedSupplierDetails((prev) => {
      if (!prev) return prev
      return {
        ...prev,
        documents: (prev.documents || []).map((document) => (
          document.id === documentId ? { ...document, verification_status: nextStatus } : document
        )),
      }
    })
  }

  const mergeDocumentStatuses = (documents, updates) => {
    if (!Array.isArray(documents) || !Array.isArray(updates)) return documents
    const statusById = new Map(updates.map((doc) => [doc.id, doc.verification_status]))
    return documents.map((document) => (
      statusById.has(document.id) ? { ...document, verification_status: statusById.get(document.id) } : document
    ))
  }

  const executeReviewDecision = async (supplierId, nextStatus, actionName) => {
    const trimmedRemarks = reviewRemarks.trim()
    if ((nextStatus === 'Rejected' || nextStatus === 'For Compliance') && !trimmedRemarks) {
      setSupplierError('Remarks are required before rejecting or requesting additional documents.')
      return
    }

    setSupplierActioningId(supplierId)
    setSupplierError('')
    try {
      const res = await apiFetch(`${apiBaseUrl.replace(/\/$/, '')}/api/suppliers/${supplierId}/status/`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          status: nextStatus,
          remarks: trimmedRemarks,
          document_statuses: documentStatusDrafts,
          document_reviews: documentReviewDrafts,
        }),
      })
      if (!res.ok) {
        const payload = await res.json().catch(() => null)
        throw new Error(payload?.message || `Failed to ${actionName} supplier`)
      }

      const payload = await res.json().catch(() => null)
      const nextReviewRemarks = payload?.remarks || trimmedRemarks
      setSupplierRegistrations((prev) => prev.map((item) => (item.id === supplierId ? { ...item, status: nextStatus, review_remarks: nextReviewRemarks } : item)))
      setSelectedSupplierDetails((prev) => prev && prev.id === supplierId ? { ...prev, status: nextStatus, review_remarks: nextReviewRemarks, documents: mergeDocumentStatuses(prev.documents, payload?.documents) } : prev)
      setSupplierDetails((prev) => (prev[supplierId] ? { ...prev, [supplierId]: { ...prev[supplierId], status: nextStatus, review_remarks: nextReviewRemarks, documents: mergeDocumentStatuses(prev[supplierId].documents, payload?.documents) } } : prev))
      setReviewRemarks('')
      setDocumentStatusDrafts({})
      setDocumentReviewDrafts({})
      setSupplierError('')
      setReviewAction(null)
      refreshSupplierReview(supplierId)
      const supplierName = supplierRegistrations.find((item) => item.id === supplierId)?.company_name || 'Vendor'
      // approval_email_sent is only true/false on a fresh approval.
      if (payload?.approval_email_sent === true) {
        toast.success(`${supplierName} approved. An approval email was sent to ${payload.email}.`)
      } else if (payload?.approval_email_sent === false) {
        toast.error(`${supplierName} approved, but the approval email to ${payload.email || 'the vendor'} could not be sent. Check the email settings on the server.`)
      } else {
        toast.success(`${supplierName} marked ${nextStatus}.`)
      }
    } catch (error) {
      console.error(error)
      setSupplierError(error?.message || `Failed to ${actionName} supplier`)
    } finally {
      setSupplierActioningId(null)
    }
  }

  const handleApplyDocumentChanges = async (supplierId) => {
    const currentStatus = selectedSupplierDetails?.status
    if (!supplierId || !currentStatus) return

    setSupplierActioningId(supplierId)
    setSupplierError('')
    try {
      const res = await apiFetch(`${apiBaseUrl.replace(/\/$/, '')}/api/suppliers/${supplierId}/status/`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          status: currentStatus,
          // Not a decision: the remarks last sent to the supplier stay as they are.
          remarks: selectedSupplierDetails?.review_remarks || '',
          document_statuses: documentStatusDrafts,
          document_reviews: documentReviewDrafts,
        }),
      })
      const payload = await res.json().catch(() => null)
      if (!res.ok) {
        throw new Error(payload?.message || 'Failed to apply document changes')
      }
      setSelectedSupplierDetails((prev) => prev && prev.id === supplierId ? { ...prev, documents: mergeDocumentStatuses(prev.documents, payload?.documents) } : prev)
      setSupplierDetails((prev) => (prev[supplierId] ? { ...prev, [supplierId]: { ...prev[supplierId], documents: mergeDocumentStatuses(prev[supplierId].documents, payload?.documents) } } : prev))
      setDocumentStatusDrafts({})
      setDocumentReviewDrafts({})
      setSupplierError('')
      refreshSupplierReview(supplierId)
    } catch (error) {
      console.error(error)
      setSupplierError(error?.message || 'Failed to apply document changes')
    } finally {
      setSupplierActioningId(null)
    }
  }

  const openReviewAction = (supplierId, nextStatus, actionName) => {
    const supplier = supplierRegistrations.find((item) => item.id === supplierId) || selectedSupplierDetails
    // Every decision is written fresh in its dialog.
    setReviewRemarks('')
    setReviewAction({ supplierId, nextStatus, actionName, companyName: supplier?.company_name || 'this vendor' })
    setSupplierError('')
  }

  const handleApprove = (supplierId) => openReviewAction(supplierId, 'Approved', 'approve')
  const handleReject = (supplierId) => openReviewAction(supplierId, 'Rejected', 'reject')
  // The remarks start from the fields the BAC marked "Doesn't match"; the BAC
  // can edit them before sending.
  const handleRequestCompliance = (supplierId) => {
    openReviewAction(supplierId, 'For Compliance', 'request additional documents')
    const lines = complianceRemarkLines(selectedSupplierDetails?.documents || [], documentReviewDrafts, selectedSupplierDetails?.document_fields)
    if (lines.length) setReviewRemarks(lines.join('\n'))
  }

  const updateDocumentReview = (documentId, draft) => {
    setDocumentReviewDrafts((current) => ({ ...current, [documentId]: draft }))
  }

  // The BAC checks the document once and verifies it: only a detail marked
  // Doesn't match stands in the way.
  const mismatchedFields = (document) => {
    const spec = selectedSupplierDetails?.document_fields?.[document.doc_type]
    const checks = effectiveChecks(document, documentReviewDrafts[document.id])
    return checkedFields(spec, document).filter((field) => checks[field.key]?.result === 'mismatch')
  }

  const documentVerifyBlocker = (document) => {
    const mismatched = mismatchedFields(document)
    return mismatched.length
      ? `Marked Doesn't match: ${mismatched.map((field) => field.label).join(', ')}. Clear it to verify, or reject the document.`
      : ''
  }

  // Verifying records every declared detail as matching the file (the server
  // keeps that per-field record and still requires it).
  const verifyDocument = (document) => {
    const spec = selectedSupplierDetails?.document_fields?.[document.doc_type]
    const draft = documentReviewDrafts[document.id]
    const checks = effectiveChecks(document, draft)
    const unmatched = unmatchedFields(spec, document, draft)
    if (unmatched.length) {
      const fieldChecks = { ...(draft?.field_checks || {}) }
      unmatched.forEach((field) => {
        fieldChecks[field.key] = { note: checks[field.key]?.note || '', ...fieldChecks[field.key], result: 'match' }
      })
      updateDocumentReview(document.id, { ...draft, field_checks: fieldChecks })
    }
    handleDocumentStatusChange(document.id, 'Verified')
  }

  // Reject only after the comparison found a detail that does not match the
  // file (documents uploaded before details were required have none).
  const documentRejectBlocker = (document) => {
    const spec = selectedSupplierDetails?.document_fields?.[document.doc_type]
    if (checkedFields(spec, document).length === 0) return ''
    return mismatchedFields(document).length ? '' : 'Mark the detail that does not match the document before rejecting it.'
  }

  // The registration is decided on its reviewed documents: approve once every
  // required document is verified, reject once a document is rejected.
  const registrationBlockers = (details) => {
    const current = (details?.documents || []).filter((document) => !document.superseded)
    const statusOf = (document) => documentStatusDrafts[document.id] || document.verification_status
    const required = details?.document_state?.required_documents || []
    const notVerified = required.filter((docType) => {
      const newest = current.find((document) => document.doc_type === docType)
      return !newest || statusOf(newest) !== 'Verified'
    }).map((docType) => details?.document_fields?.[docType]?.label || getDocumentLabel(docType))
    return {
      approve: notVerified.length ? `Verify every required document first. Not yet verified: ${notVerified.join(', ')}.` : '',
      reject: current.some((document) => statusOf(document) === 'Rejected') ? '' : 'Reject the document that does not match its details first.',
    }
  }

  const handleSupplierAdded = (result) => {
    setAddSupplierOpen(false)
    if (result.invitation_sent) toast.success(`${result.company_name} added. An invitation was emailed to ${result.email}.`)
    else toast.error(`${result.company_name} added, but the invitation email could not be sent. Use “Resend invitation” to try again.`)
    loadSupplierRegistrations()
  }

  const handleSuppliersImported = (result) => {
    if (result.created > 0) loadSupplierRegistrations()
  }

  const handleResendInvitation = async (supplier) => {
    const confirmed = await confirm({
      title: `Resend the invitation to ${supplier.company_name}?`,
      consequence: `A new invitation link is emailed to ${supplier.email}. The link in any earlier invitation stops working.`,
      confirmLabel: 'Resend invitation',
    })
    if (!confirmed) return
    setResendingInvitationId(supplier.id)
    try {
      const response = await apiFetch(`${apiBaseUrl.replace(/\/$/, '')}/api/admin/suppliers/${supplier.id}/resend-invitation/`, { method: 'POST' })
      const result = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(result.message || 'The invitation could not be resent.')
      if (result.invitation_sent) toast.success(`A new invitation was emailed to ${result.email}.`)
      else toast.error(`The invitation email to ${result.email} could not be sent. Please try again later.`)
      setSupplierRegistrations((current) => current.map((item) => (
        item.id === supplier.id ? { ...item, invitation: result.invitation || item.invitation } : item
      )))
    } catch (error) {
      toast.error(error?.message || 'The invitation could not be resent.')
    } finally {
      setResendingInvitationId(null)
    }
  }

  const requestSupplierDelete = (supplierId) => {
    const supplier = supplierRegistrations.find((item) => item.id === supplierId)
      || (selectedSupplierDetails?.id === supplierId ? selectedSupplierDetails : null)
    setSupplierError('')
    setSupplierDeleteError('')
    setSupplierDeleteConfirm({ id: supplierId, companyName: supplier?.company_name || 'this vendor' })
  }

  const loadDeletedSuppliers = React.useCallback(async () => {
    try {
      const res = await apiFetch(`${apiBaseUrl.replace(/\/$/, '')}/api/suppliers/?show_deleted=1`)
      if (!res.ok) throw new Error('Failed to load deleted vendors')
      const data = await res.json()
      setDeletedSuppliers(Array.isArray(data) ? data.filter((item) => item.is_deleted) : [])
    } catch (error) {
      setSupplierError(error?.message || 'Failed to load deleted vendors')
    }
  }, [apiBaseUrl])

  React.useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (currentTab === 'suppliers' && supplierShowDeleted) loadDeletedSuppliers()
  }, [currentTab, supplierShowDeleted, loadDeletedSuppliers])

  const supplierRows = React.useMemo(
    () => (supplierShowDeleted ? [...supplierRegistrations, ...deletedSuppliers] : supplierRegistrations),
    [supplierShowDeleted, supplierRegistrations, deletedSuppliers],
  )

  // Restore, deactivate and reactivate share one reason dialog.
  const handleSupplierStatusAction = async (supplier, mode, reason) => {
    setSupplierStatusBusy(true)
    setSupplierStatusError('')
    try {
      const res = await apiFetch(`${apiBaseUrl.replace(/\/$/, '')}/api/suppliers/${supplier.id}/${mode}/`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason }),
      })
      const payload = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(payload?.message || `Could not ${mode} the vendor.`)
      const name = supplier.company_name || 'The vendor'
      if (mode === 'restore') {
        setDeletedSuppliers((prev) => prev.filter((item) => item.id !== supplier.id))
        loadSupplierRegistrations()
        toast.success(`${name} is restored.`)
      } else {
        const changes = {
          is_active: payload.is_active,
          deactivated_at: payload.deactivated_at,
          deactivated_by: payload.deactivated_by,
          deactivation_reason: payload.deactivation_reason,
        }
        setSupplierRegistrations((prev) => prev.map((item) => (item.id === supplier.id ? { ...item, ...changes } : item)))
        setSelectedSupplierDetails((prev) => (prev?.id === supplier.id ? { ...prev, ...changes } : prev))
        toast.success(mode === 'deactivate'
          ? `${name} is deactivated: no sign-in, matching or RFQs until reactivated.`
          : `${name} is active again.`)
      }
      setSupplierStatusAction(null)
    } catch (error) {
      setSupplierStatusError(error?.message || `Could not ${mode} the vendor.`)
    } finally {
      setSupplierStatusBusy(false)
    }
  }

  const handleDeleteSupplier = async (supplierId, reason) => {
    setSupplierDeletingId(supplierId)
    setSupplierDeleteError('')
    try {
      const res = await apiFetch(`${apiBaseUrl.replace(/\/$/, '')}/api/suppliers/${supplierId}/`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason }),
      })
      if (!res.ok) {
        const payload = await res.json().catch(() => null)
        throw new Error(payload?.message || 'Failed to delete vendor account')
      }
      const removed = supplierRegistrations.find((item) => item.id === supplierId)
      if (removed) {
        setDeletedSuppliers((prev) => [...prev, {
          ...removed, is_deleted: true, delete_reason: reason, deleted_at: new Date().toISOString(),
          deleted_by: accountUser?.username || '', needs_attention: false,
        }])
      }
      toast.success(`${removed?.company_name || 'The vendor'} is deleted. Turn on "Show deleted" to see or restore it.`)
      setSupplierRegistrations((prev) => prev.filter((item) => item.id !== supplierId))
      setSupplierDetails((prev) => {
        if (!prev[supplierId]) return prev
        const next = { ...prev }
        delete next[supplierId]
        return next
      })
      if (selectedSupplierId === supplierId) {
        setSelectedSupplierId(null)
        setSelectedSupplierDetails(null)
      }
      setSupplierDeleteConfirm(null)
    } catch (error) {
      setSupplierDeleteError(error?.message || 'Failed to delete vendor account')
    } finally {
      setSupplierDeletingId(null)
    }
  }

  const supplierTable = useTableControls(supplierRows, {
    search: (supplier) => [
      supplier.company_name,
      supplier.contact_person,
      supplier.email,
      supplier.business_type,
      supplier.categories?.join(' '),
    ],
    filter: (supplier) => (
      inSupplierView(supplier, supplierView)
      && (supplierStatusFilter === 'all' || (supplier.status || 'Pending Review') === supplierStatusFilter)
      && (supplierSourceFilter === 'all' || (supplier.source || 'self_registered') === supplierSourceFilter)
      && withinDateRange(supplier.created_at, supplierDateRange.from, supplierDateRange.to)
    ),
    sorters: {
      newest: (supplier) => -Number(supplier.id || 0),
      name: (supplier) => supplier.company_name,
      status: (supplier) => supplier.status || 'Pending Review',
    },
    pageSize: 10,
  })
  const filteredSuppliers = supplierTable.rows
  // Tab and card counts, from the rows already loaded.
  const supplierViewCounts = React.useMemo(() => countSupplierViews(supplierRows), [supplierRows])
  const supplierFilterCount = activeFilterCount({
    status: supplierStatusFilter, source: supplierSourceFilter, dateRange: supplierDateRange,
    showDeleted: supplierShowDeleted, sort: supplierTable.sort,
  })
  const selectSupplierView = (view) => {
    setSupplierView(view)
    supplierTable.resetPage()
  }
  const clearSupplierFilters = () => {
    setSupplierStatusFilter('all')
    setSupplierSourceFilter('all')
    setSupplierDateRange(EMPTY_DATE_RANGE)
    setSupplierShowDeleted(false)
    supplierTable.setSort(null)
    supplierTable.resetPage()
  }
  // Approve / Reject from the row menu open the same decision dialog as the
  // review; document decisions drafted for another supplier are not carried over.
  const decideFromList = (supplier, nextStatus) => {
    if (selectedSupplierId !== supplier.id) {
      setDocumentStatusDrafts({})
      setDocumentReviewDrafts({})
    }
    if (nextStatus === 'Approved') handleApprove(supplier.id)
    else handleReject(supplier.id)
  }

  const dashboardBreakdowns = React.useMemo(() => {
    const toBarItems = (rows, labels = {}) => (rows || []).map((row) => ({
      label: labels[row.status] || row.status,
      count: row.count,
    }))

    const categoryBreakdown = dashboardStats?.supplier_category_breakdown || []
    const categoryItems = categoryBreakdown
      .filter((row) => row.count > 0)
      .slice(0, 10)
      .map((row) => ({ label: row.category, count: row.count }))

    const rfq = dashboardStats?.rfq_stats || { total_sent: 0, with_response: 0, avg_quotations_per_rfq: 0 }
    const responseRate = rfq.total_sent > 0 ? Math.round((rfq.with_response / rfq.total_sent) * 100) : 0

    const supplierCount = (status) => (dashboardStats?.supplier_status_breakdown || [])
      .filter((row) => row.status === status)
      .reduce((sum, row) => sum + (row.count || 0), 0)

    return {
      approvedSuppliers: supplierCount('Approved'),
      // Pending Review / For Compliance, plus approved suppliers whose profile
      // changes the BAC has not reviewed: the list's `needs_attention`, once
      // it has loaded (Dashboard and Suppliers both load it).
      suppliersAwaitingReview: supplierRegistrations.length
        ? supplierRegistrations.filter(needsAttention).length
        : supplierCount('Pending Review') + supplierCount('For Compliance'),
      supplierStatus: toBarItems(dashboardStats?.supplier_status_breakdown),
      documentStatus: toBarItems(dashboardStats?.document_status_breakdown),
      prStatus: toBarItems(dashboardStats?.pr_status_breakdown, PR_STATUS_LABELS),
      categoryItems,
      categoryTotal: categoryBreakdown.length,
      categoryWithSuppliers: categoryBreakdown.filter((row) => row.count > 0).length,
      monthlyVolume: dashboardStats?.pr_monthly_volume || [],
      prStatusCounts: Object.fromEntries((dashboardStats?.pr_status_breakdown || []).map((row) => [row.status, row.count || 0])),
      rfqAwaiting: Math.max(0, (rfq.total_sent || 0) - (rfq.with_response || 0)),
      rfq,
      responseRate,
    }
  }, [dashboardStats, supplierRegistrations])

  const getSupplierStatusMeta = (status) => {
    if (status === 'Approved') return { label: 'Approved', className: 'tone-success' }
    if (status === 'Rejected') return { label: 'Rejected', className: 'tone-danger' }
    if (status === 'For Compliance') return { label: 'For Compliance', className: 'status-review' }
    return { label: status || 'Pending Review', className: 'status-review' }
  }

  const getDocumentStatusMeta = (status) => {
    if (status === 'Verified') return { label: 'Verified', className: 'tone-success' }
    if (status === 'Rejected') return { label: 'Rejected', className: 'tone-danger' }
    return { label: status || 'Pending', className: 'status-review' }
  }

  const getDocumentLabel = (docType) => {
    const displayNames = {
      mayor_permit: "Mayor's Permit",
      business_permit: 'Business Permit',
      philgeps_registration: 'PhilGEPS Registration',
      bir_registration: 'BIR Registration',
      tax_clearance: 'Tax Clearance',
      dti_registration: 'DTI / SEC / CDA Registration',
      sec_registration: 'DTI / SEC / CDA Registration',
      cda_registration: 'DTI / SEC / CDA Registration',
      other_eligibility_requirement: 'Other Eligibility Requirements',
      other_eligibility: 'Other Eligibility Requirements',
    }
    return displayNames[docType] || docType || 'Document'
  }

  const openPreview = (document) => {
    setPreviewDoc(document)
    setPreviewVisible(true)
  }

  const closePreview = () => {
    setPreviewVisible(false)
    setPreviewDoc(null)
  }

  const closeSupplierReview = () => {
    reviewRequestRef.current = null
    setSelectedSupplierId(null)
    setSelectedSupplierDetails(null)
    setReviewRemarks('')
  }

  const loadPrRecords = React.useCallback(async () => {
    setPrLoading(true)
    setPrError('')
    try {
      const res = await apiFetch(`${apiBaseUrl.replace(/\/$/, '')}/api/pr/list/`)
      if (!res.ok) {
        throw new Error('Failed to load PR records')
      }
      const data = await res.json()
      setPrRecords(Array.isArray(data) ? data : [])
    } catch (error) {
      console.error(error)
      setPrError(error?.message || 'Failed to load PR records')
    } finally {
      setPrLoading(false)
    }
  }, [apiBaseUrl])

  React.useEffect(() => {
    // The loaders are shared with refresh buttons and polling, so each one
    // sets its own loading state when a tab opens.
    if (currentTab === 'dashboard') {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      loadDashboardStats()
      loadPrRecords()
      loadSupplierRegistrations()
      const refreshTimer = window.setInterval(loadDashboardStats, 30000)
      return () => window.clearInterval(refreshTimer)
    }
    if (currentTab === 'suppliers') {
      loadSupplierRegistrations()
    }
    if (currentTab === 'buyer-accounts') {
      loadBuyerAccounts()
    }
    if (currentTab === 'pr-monitoring') {
      loadPrRecords()
    }
    if (currentTab === 'pr-numbering-settings') {
      loadPrNumberFormat()
    }
    if (currentTab === 'pr-notification-settings') {
      loadPrNotificationSettings()
    }
  }, [currentTab, loadBuyerAccounts, loadDashboardStats, loadPrNotificationSettings, loadPrNumberFormat, loadPrRecords, loadSupplierRegistrations])

  const handlePrStatusChange = async (prId, nextStatus) => {
    setPrSavingId(prId)
    setPrError('')
    try {
      const res = await apiFetch(`${apiBaseUrl.replace(/\/$/, '')}/api/pr/${prId}/status/`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: nextStatus }),
      })
      if (!res.ok) {
        const payload = await res.json().catch(() => null)
        throw new Error(payload?.message || 'Failed to update PR status')
      }
      setPrRecords((prev) => prev.map((row) => (row.id === prId ? { ...row, status: nextStatus } : row)))
      toast.success(`Status updated to ${getPrStatusMeta(nextStatus).label}.`)
    } catch (error) {
      console.error(error)
      setPrError(error?.message || 'Failed to update PR status')
    } finally {
      setPrSavingId(null)
    }
  }

  const handlePrDelete = async (prId, reason) => {
    setPrDeletingId(prId)
    setPrDeleteError('')
    try {
      const res = await apiFetch(`${apiBaseUrl.replace(/\/$/, '')}/api/pr/${prId}/`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason }),
      })
      if (!res.ok) {
        const payload = await res.json().catch(() => null)
        throw new Error(payload?.message || 'Failed to delete PR')
      }
      const removed = prRecords.find((row) => row.id === prId)
      if (removed) {
        setDeletedPrRecords((prev) => [...prev, {
          ...removed, is_deleted: true, delete_reason: reason, deleted_at: new Date().toISOString(),
          deleted_by: accountUser?.username || '',
        }])
      }
      setPrRecords((prev) => prev.filter((row) => row.id !== prId))
      setPrDeleteConfirmId(null)
      toast.success('Purchase Request deleted. Turn on "Show deleted" to see or restore it.')
    } catch (error) {
      setPrDeleteError(error?.message || 'Failed to delete PR')
    } finally {
      setPrDeletingId(null)
    }
  }

  const requestPrDelete = (prId) => {
    setPrDeleteError('')
    setPrDeleteConfirmId(prId)
  }

  const loadDeletedPrs = React.useCallback(async () => {
    try {
      const res = await apiFetch(`${apiBaseUrl.replace(/\/$/, '')}/api/pr/list/?show_deleted=1`)
      if (!res.ok) throw new Error('Failed to load deleted Purchase Requests')
      const data = await res.json()
      setDeletedPrRecords(Array.isArray(data) ? data.filter((row) => row.is_deleted) : [])
    } catch (error) {
      setPrError(error?.message || 'Failed to load deleted Purchase Requests')
    }
  }, [apiBaseUrl])

  React.useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (currentTab === 'pr-monitoring' && prShowDeleted) loadDeletedPrs()
  }, [currentTab, prShowDeleted, loadDeletedPrs])

  const handlePrRestore = async (pr, reason) => {
    setPrRestoreBusy(true)
    setPrRestoreError('')
    try {
      const res = await apiFetch(`${apiBaseUrl.replace(/\/$/, '')}/api/pr/${pr.id}/restore/`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason }),
      })
      const payload = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(payload?.message || 'Could not restore the Purchase Request.')
      setDeletedPrRecords((prev) => prev.filter((row) => row.id !== pr.id))
      setPrRestoreTarget(null)
      loadPrRecords()
      toast.success(`${pr.pr_no || `PR #${pr.id}`} is restored.`)
    } catch (error) {
      setPrRestoreError(error?.message || 'Could not restore the Purchase Request.')
    } finally {
      setPrRestoreBusy(false)
    }
  }

  const prStatusMeta = {
    uploaded: { label: 'Submitted', className: 'tone-neutral' },
    in_review: { label: 'In Review', className: 'status-review' },
    matched: { label: 'Matched', className: 'tone-progress' },
    approved: { label: 'Completed', className: 'tone-success' },
    rejected: { label: 'Rejected', className: 'tone-danger' },
  }

  const pesoFormatter = React.useMemo(() => new Intl.NumberFormat('en-PH', {
    style: 'currency',
    currency: 'PHP',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }), [])

  const getPrStatusMeta = (status) => prStatusMeta[status] || { label: status || 'Unknown', className: 'status-review' }

  const formatPeso = (value) => {
    const numeric = Number(value)
    if (!Number.isFinite(numeric)) return pesoFormatter.format(0)
    return pesoFormatter.format(numeric)
  }

  const handleStartStatusEdit = (pr) => {
    setEditingStatusById((prev) => ({ ...prev, [pr.id]: true }))
    setPendingStatusById((prev) => ({ ...prev, [pr.id]: pr.status || 'uploaded' }))
  }

  const handleCancelStatusEdit = (prId) => {
    setEditingStatusById((prev) => ({ ...prev, [prId]: false }))
    setPendingStatusById((prev) => ({ ...prev, [prId]: undefined }))
  }

  const handleSaveStatusEdit = async (pr) => {
    const nextStatus = pendingStatusById[pr.id] || pr.status || 'uploaded'
    if (nextStatus !== pr.status) {
      const confirmed = await confirm({
        title: `Change status of ${pr.pr_no || `PR #${pr.id}`}?`,
        message: `${getPrStatusMeta(pr.status).label} → ${getPrStatusMeta(nextStatus).label}`,
        consequence: 'The End User sees the new status in Live Status and may be emailed, depending on PR Notification settings.',
        confirmLabel: 'Change Status',
      })
      if (!confirmed) return
    }
    await handlePrStatusChange(pr.id, nextStatus)
    setEditingStatusById((prev) => ({ ...prev, [pr.id]: false }))
  }

  const handleViewPr = (pr) => setViewingPr(pr)

  const handleEditPr = async (pr) => {
    setEditingPr(pr)
    setEditPrForm(null)
    setEditPrLoading(true)
    setPrError('')
    try {
      const res = await apiFetch(`${apiBaseUrl.replace(/\/$/, '')}/api/pr/${pr.id}/details/`)
      if (!res.ok) throw new Error('Failed to load Purchase Request details')
      const details = await res.json()
      const loadedForm = {
        pr_no: details.pr_no || '',
        entity_name: details.entity_name || '',
        category: details.category || '',
        fund_cluster: details.fund_cluster || '',
        office_section: details.office_section || '',
        responsibility_center_code: details.responsibility_center_code || '',
        date: details.date || '',
        purpose: details.purpose || '',
        requested_by: details.requested_by || '',
        funds_available_by: details.funds_available_by || '',
        approved_by: details.approved_by || '',
        twg_verified_by: details.twg_verified_by || '',
        items: (details.items || []).map((item) => ({
          // The id lets the backend update the item in place and keep its
          // change history; new rows have no id.
          id: item.id,
          stock_property_no: item.stock_property_no || '',
          unit: item.unit || '',
          item_description: item.item_description || '',
          quantity: item.quantity ?? 0,
          unit_cost: item.unit_cost ?? 0,
          category: item.category || '',
        })),
      }
      setEditPrForm(loadedForm)
      setEditPrInitialSignature(prFormSignature(loadedForm))
      setEditPrReason('')
      setEditPrNumberMode(details.pr_no ? 'existing' : 'automatic')
      setEditPrCustomNumber(details.pr_no || '')
      setEditPrSourceUrl(details.source_file_url || '')
      setEditPrSourceFilename(details.source_filename || '')
      setEditPrSignatureValidation(null)
      setEditPrSignatureVerifications({})
      setEditPrSignatureError('')
      setEditPrSignatureConfirmations(Array.isArray(details.signature_confirmations) ? details.signature_confirmations : [])
      if (details.source_filename) {
        checkEditPrSignatures(details.source_filename, {
          requested_by_name: details.requested_by || '',
          funds_available_name: details.funds_available_by || '',
          approved_by_name: details.approved_by || '',
          twg_name: details.twg_verified_by || '',
        })
      }
    } catch (error) {
      setPrError(error?.message || 'Failed to load Purchase Request details')
      setEditingPr(null)
    } finally {
      setEditPrLoading(false)
    }
  }

  const checkEditPrSignatures = async (filename, signatoryFields) => {
    if (!filename) return
    setEditPrSignatureChecking(true)
    try {
      const res = await apiFetch(`${apiBaseUrl.replace(/\/$/, '')}/api/pr/recheck-signatures/`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filename, fields: signatoryFields }),
      })
      const data = await res.json().catch(() => null)
      if (res.ok && data?.signature_validation) {
        // A new result: earlier ticks belonged to the previous one.
        setEditPrSignatureValidation(data.signature_validation)
        setEditPrSignatureVerifications({})
        setEditPrSignatureError('')
      }
    } catch {
      // Non-fatal - the BAC reviewer can still edit the PR without the
      // signature panel; they can retry via the "Recheck Signatures" button.
    } finally {
      setEditPrSignatureChecking(false)
    }
  }

  const handleRecheckEditPrSignatures = () => {
    if (!editPrForm || !editPrSourceFilename) return
    checkEditPrSignatures(editPrSourceFilename, {
      requested_by_name: editPrForm.requested_by || '',
      funds_available_name: editPrForm.funds_available_by || '',
      approved_by_name: editPrForm.approved_by || '',
      twg_name: editPrForm.twg_verified_by || '',
    })
  }

  const closeEditPr = () => {
    if (editPrSaving) return
    setEditingPr(null)
    setEditPrForm(null)
    setEditPrReason('')
    setEditPrShowChanges(false)
    setEditPrSignatureValidation(null)
    setEditPrSignatureVerifications({})
    setEditPrSignatureError('')
    setEditPrSaveError(null)
    setEditPrSourceFilename('')
  }

  const dismissEditPrSaveError = () => {
    setEditPrSaveError(null)
    // A refused custom number is the usual cause: put the cursor back in it.
    if (editPrNumberMode === 'custom') window.setTimeout(() => editPrCustomNumberRef.current?.select(), 0)
  }

  const handleEditPrSignatureVerification = (key, note) => {
    setEditPrSignatureError('')
    setEditPrSignatureVerifications((current) => {
      const next = { ...current }
      if (note === null) delete next[key]
      else next[key] = note
      return next
    })
  }

  const handleSavePrEdit = async (finalizeReview = false) => {
    if (!editPrForm || !editingPr) return
    setEditPrSaving(true)
    setEditPrSaveError(null)
    try {
      const res = await apiFetch(`${apiBaseUrl.replace(/\/$/, '')}/api/pr/${editingPr.id}/edit/`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...editPrForm,
          finalize_review: finalizeReview,
          pr_number_mode: editPrNumberMode === 'custom' ? 'custom' : 'automatic',
          custom_pr_number: editPrCustomNumber,
          reason: editPrReason.trim(),
          signature_verifications: Object.entries(editPrSignatureVerifications)
            .map(([key, note]) => ({ key, note: (note || '').trim() })),
        }),
      })
      const payload = await res.json().catch(() => null)
      if (!res.ok && payload?.signature_verification_required) {
        // The document was checked again on the server: show what it found
        // (keeping the ticks already made) and what is still to verify.
        if (payload.signature_validation) setEditPrSignatureValidation(payload.signature_validation)
        setEditPrSignatureError(payload.message || 'Verify the required signatures before assigning the PR number.')
        return false
      }
      if (!res.ok) {
        // Locked (already numbered) - refresh so the modal shows read-only.
        if (res.status === 409 && payload?.locked) editPrChanges.reload()
        throw new Error(payload?.message || 'Failed to update Purchase Request')
      }
      setPrRecords((prev) => prev.map((row) => row.id === editingPr.id ? {
        ...row,
        entity_name: editPrForm.entity_name,
        office_section: editPrForm.office_section,
        purpose: editPrForm.purpose,
        grand_total: payload.grand_total,
        items_count: editPrForm.items.length,
        pr_no: payload.pr_no || row.pr_no,
        status: payload.status || row.status,
      } : row))
      closeEditPr()
      return true
    } catch (error) {
      setEditPrSaveError({
        title: finalizeReview ? 'PR number not assigned' : 'Corrections not saved',
        message: error?.message || 'Failed to update Purchase Request',
      })
      return false
    } finally {
      setEditPrSaving(false)
    }
  }

  const matchedSupplierCards = prRecords.flatMap((pr) => {
    const suppliers = Array.isArray(pr.matched_suppliers) ? pr.matched_suppliers : []
    return suppliers.map((supplier, index) => ({
      id: `${pr.id}-${supplier.id || supplier.company_name || index}`,
      prId: pr.id,
      prNo: pr.pr_no || `PR-${pr.id}`,
      supplier,
    }))
  })

  const unnumberedPrRecords = prRecords.filter((pr) => !pr.pr_no?.trim())
  const numberedPrRecords = prRecords.filter((pr) => pr.pr_no?.trim())
  const prMonitorRows = prShowDeleted ? [...numberedPrRecords, ...deletedPrRecords] : numberedPrRecords
  const prMonitorTable = useTableControls(prMonitorRows, {
    search: (pr) => [pr.pr_no, pr.entity_name, pr.office_section, pr.category],
    filter: (pr) => (
      (prStatusFilter === 'all' || pr.status === prStatusFilter)
      && withinDateRange(pr.created_at, prDateRange.from, prDateRange.to)
    ),
    sorters: {
      id: (pr) => pr.id,
      pr_no: (pr) => pr.pr_no,
      entity: (pr) => pr.entity_name,
      office: (pr) => pr.office_section,
      items: (pr) => Number(pr.items_count ?? 0),
      total: (pr) => Number(pr.grand_total ?? 0),
      status: (pr) => getPrStatusMeta(pr.status).label,
      created: (pr) => pr.created_at,
    },
    pageSize: 10,
  })

  // Exports carry the table's current status, search and date range, so the
  // file covers the rows on screen (all pages), not the whole database. The
  // audit-trail exports list every logged change to those same records.
  const runExport = async (path, filename, setBusy) => {
    setExportError('')
    setBusy(filename)
    await downloadFile(apiBaseUrl, path, filename, setExportError)
    setBusy('')
  }
  const supplierFilterQuery = () => exportQuery({
    status: supplierStatusFilter,
    source: supplierSourceFilter,
    search: supplierTable.query,
    date_from: supplierDateRange.from,
    date_to: supplierDateRange.to,
  })
  const prFilterQuery = () => exportQuery({
    status: prStatusFilter,
    search: prMonitorTable.query,
    date_from: prDateRange.from,
    date_to: prDateRange.to,
  })
  const handleExportSuppliers = () => runExport(
    `/api/admin/export/suppliers/${supplierFilterQuery()}`, 'vendors.csv', setExportingSuppliers,
  )
  const handleExportSupplierChangeLog = () => runExport(
    `/api/admin/export/supplier-change-log/${supplierFilterQuery()}`, 'supplier_change_log.csv', setExportingSuppliers,
  )
  const handleExportPurchaseRequests = () => runExport(
    `/api/admin/export/purchase-requests/${prFilterQuery()}`, 'purchase_requests.csv', setExportingPrs,
  )
  const handleDownloadSummary = async () => {
    setSummaryError('')
    setSummaryBusy(true)
    const { from, to } = summaryRange
    const stamp = [from, to].filter(Boolean).join('_') || 'all'
    await downloadFile(
      apiBaseUrl,
      `/api/admin/reports/procurement-summary/${exportQuery({ date_from: from, date_to: to })}`,
      `procurement_summary_${stamp}.pdf`,
      setSummaryError,
    )
    setSummaryBusy(false)
  }
  const handleExportPrAuditTrail = () => runExport(
    `/api/admin/export/pr-audit-trail/${prFilterQuery()}`, 'pr_audit_trail.csv', setExportingPrs,
  )

  const editPrLocked = Boolean(editPrForm?.pr_no)
  const editPrChangeMap = editPrChanges.data.changes || {}
  const editPrAddedItemIds = new Set((editPrChanges.data.events || []).filter((event) => event.type === 'item_added').map((event) => event.item_id))
  const editPrDirty = Boolean(editPrForm) && !editPrLocked && prFormSignature(editPrForm) !== editPrInitialSignature
  const editPrReasonMissing = editPrDirty && !editPrReason.trim()
  // Without a result (no document, or the check failed) the server decides
  // and answers with the result, which then shows the boxes to verify.
  const editPrSignaturesVerified = !editPrSignatureValidation || bacVerificationsComplete(
    editPrSignatureValidation, editPrSignatureConfirmations, editPrSignatureVerifications,
  )

  const handleSelectMatchedSupplier = (card) => {
    const name = card?.supplier?.company_name || card?.supplier?.name || 'vendor'
    toast.info(`Selected ${name} for ${card.prNo}.`)
  }

  // Where the PR in the quick view is on the line.
  const viewingPosition = viewingPr ? prPipelinePosition(viewingPr) : null

  // Where the PR open in the review sheet is on the line.
  const editingPosition = editingPr ? prPipelinePosition(editingPr) : null

  // Command palette (Ctrl/Cmd K): every PR and supplier the BAC can open.
  const paletteCommands = [
    ...prRecords.map((pr) => ({
      id: `pr-${pr.id}`,
      group: 'Purchase requests',
      kind: 'pr',
      label: pr.pr_no || `Unnumbered #${pr.id}`,
      detail: [pr.office_section, pr.purpose].filter(Boolean).join(', '),
      meta: getPrStatusMeta(pr.status).label,
      keywords: `${pr.entity_name || ''} ${pr.category || ''}`,
      onSelect: () => handleViewPr(pr),
    })),
    ...supplierRegistrations.map((supplier) => ({
      id: `supplier-${supplier.id}`,
      group: 'Vendors',
      kind: 'supplier',
      label: supplier.company_name || 'Unnamed vendor',
      detail: supplier.email || '',
      meta: supplier.status || '',
      keywords: (supplier.categories || []).join(' '),
      onSelect: () => withViewTransition(() => { setCurrentTab('suppliers'); handleSelectSupplier(supplier) }),
    })),
  ]

  // Dashboard: where every PR is on the line, and what waits on the BAC.
  const positions = prRecords.map((pr) => ({ pr, position: prPipelinePosition(pr) }))
  const stationCounts = PIPELINE_STATION_KEYS.map((_, index) => positions.filter((entry) => entry.position.index === index && !entry.position.stopped).length)
  const completedCount = positions.filter((entry) => entry.position.index >= PIPELINE_STATION_KEYS.length).length
  const rejectedCount = positions.filter((entry) => entry.position.stopped).length
  const readyToPost = stationCounts[1]
  const expiringDocuments = dashboardStats?.expiring_documents || { documents: [], expiring_count: 0, expired_count: 0 }
  const queueRows = [
    { key: 'pr', count: unnumberedPrRecords.length, one: 'Purchase Request needs a PR number', many: 'Purchase Requests need a PR number', hint: 'Review each request and assign its number.', clear: 'Every Purchase Request has a PR number.', action: 'Review PRs', tab: 'pr-monitoring' },
    { key: 'post', count: readyToPost, one: 'matched request is ready to post', many: 'matched requests are ready to post', hint: 'Vendors see a PR only once it is posted.', clear: 'No matched request is waiting to be posted.', action: 'Post PRs', tab: 'pr-monitoring' },
    { key: 'supplier', count: dashboardBreakdowns.suppliersAwaitingReview, one: 'vendor is waiting for evaluation', many: 'vendors are waiting for evaluation', hint: 'Pending Review, For Compliance, or profile changes to review.', clear: 'No vendor registrations are waiting.', action: 'Evaluate vendors', tab: 'suppliers' },
    { key: 'documents', count: expiringDocuments.documents.length, one: 'vendor document expires within 30 days or has expired', many: 'vendor documents expire within 30 days or have expired', hint: 'An expired required document keeps the vendor out of matching and new RFQs until a renewal is verified.', clear: 'No vendor document expires in the next 30 days.', action: 'View vendors', tab: 'suppliers' },
    { key: 'rfq', count: dashboardBreakdowns.rfqAwaiting, one: 'RFQ is still awaiting a quotation', many: 'RFQs are still awaiting a quotation', hint: 'Sent to vendors, no quotation uploaded yet.', clear: 'Every RFQ sent has a quotation.', action: 'Open RFQs', tab: 'rfq-responses' },
  ]
  const lead = queueRows.find((row) => row.count > 0)
  let headline = 'Nothing is waiting on the BAC.'
  if (lead) headline = `${lead.count} ${lead.count === 1 ? lead.one : lead.many}.`
  else if (prRecords.length === 0) headline = 'No Purchase Requests yet.'
  const goTo = (tab) => withViewTransition(() => setCurrentTab(tab))

  return (
    <div className={`admin-layout ${navCollapsed ? 'collapsed-nav' : ''}`}>
      {/* Admin Navbar */}
      <Sidebar
        portalLabel="Admin portal"
        activeId={currentTab}
        onSelect={setCurrentTab}
        navCollapsed={navCollapsed}
        onToggleNav={() => setNavCollapsed((v) => !v)}
        userPrimary={accountDisplayName(accountUser, 'BAC Secretariat')}
        userSecondary="BAC Secretariat"
        onLogout={handleLogout}
        commands={paletteCommands}
        groups={[
          { section: 'Overview', items: [
            { id: 'dashboard', label: ADMIN_TAB_LABELS.dashboard, icon: LayoutDashboard },
          ] },
          { section: 'Procurement', items: [
            { id: 'pr-monitoring', label: ADMIN_TAB_LABELS['pr-monitoring'], icon: ClipboardList, count: unnumberedPrRecords.length },
            { id: 'rfq-responses', label: ADMIN_TAB_LABELS['rfq-responses'], icon: Inbox },
          ] },
          { section: 'Accounts', items: [
            { id: 'suppliers', label: ADMIN_TAB_LABELS.suppliers, icon: Store, count: dashboardBreakdowns.suppliersAwaitingReview },
            { id: 'buyer-accounts', label: ADMIN_TAB_LABELS['buyer-accounts'], icon: UserCog },
          ] },
          { section: 'Records', items: [
            { id: 'audit-trail', label: ADMIN_TAB_LABELS['audit-trail'], icon: ScrollText },
          ] },
          { section: 'Settings', items: [
            { id: 'pr-numbering-settings', label: ADMIN_TAB_LABELS['pr-numbering-settings'], icon: Settings },
            { id: 'pr-notification-settings', label: ADMIN_TAB_LABELS['pr-notification-settings'], icon: Bell },
            { id: 'profile', label: ADMIN_TAB_LABELS.profile, icon: CircleUser },
          ] },
        ]}
      />

      {/* Admin Content */}
      <div className="admin-content">
        {currentTab !== 'dashboard' && (
          <Breadcrumbs
            items={[
              { label: 'Admin portal', onClick: () => setCurrentTab('dashboard') },
              ...(ADMIN_WORKFLOW_TABS.has(currentTab)
                ? [{ label: ADMIN_TAB_LABELS['pr-monitoring'], onClick: () => setCurrentTab('pr-monitoring') }]
                : []),
              { label: ADMIN_TAB_LABELS[currentTab] || currentTab },
            ]}
          />
        )}
        <ErrorBoundary resetKey={currentTab}>
        {currentTab === 'dashboard' && (
          <div className="supplier-section admin-dashboard dash">
            <header className="dash-head">
              <div className="dash-head-text">
                <p className="dash-date">{new Date().toLocaleDateString('en-PH', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })}</p>
                <h1 className="dash-headline"><span className="sr-only">Dashboard. </span>{headline}</h1>
                <div className="dashboard-refresh">
                  <span className="field-hint" aria-live="polite">
                    {dashboardUpdatedAt ? `Updated ${dashboardUpdatedAt.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}, refreshes every 30 seconds` : ''}
                  </span>
                  <button type="button" className="btn-sm btn-secondary" onClick={loadDashboardStats} disabled={dashboardLoading}>
                    <RefreshCw size={14} className={dashboardLoading ? 'spin' : ''} aria-hidden="true" />
                    {dashboardLoading ? 'Refreshing...' : 'Refresh'}
                  </button>
                </div>
              </div>

              <section className="dash-queue" aria-labelledby="dash-queue-title">
                <h2 id="dash-queue-title">Waiting on the BAC</h2>
                <ul className="action-queue">
                  {queueRows.map((row) => (
                    <li key={row.key} className={`action-row ${row.count > 0 ? 'needs-action' : 'is-clear'}${row === lead ? ' is-lead' : ''}`}>
                      <span className="action-count" aria-hidden="true">{row.count}</span>
                      <span className="action-text">
                        <strong>{row.count > 0 ? `${row.count} ${row.count === 1 ? row.one : row.many}` : row.clear}</strong>
                        {row.count > 0 && <small>{row.hint}</small>}
                      </span>
                      {row.count > 0 && (
                        <button type="button" className="btn-sm btn-secondary" onClick={() => goTo(row.tab)}>{row.action}</button>
                      )}
                    </li>
                  ))}
                </ul>
              </section>
            </header>

            {expiringDocuments.documents.length > 0 && (
              <section className="dash-expiring" aria-labelledby="dash-expiring-title">
                <h2 id="dash-expiring-title">Documents expiring in 30 days</h2>
                <p className="supplier-subtext">
                  {expiringDocuments.expiring_count} expiring soon, {expiringDocuments.expired_count} already expired. Verified documents of approved vendors, soonest first.
                </p>
                <ul className="dash-expiring-list">
                  {expiringDocuments.documents.map((row) => (
                    <li key={`${row.document_id}-${row.code}`}>
                      <DocumentFlagBadge code={row.code} />
                      <button type="button" className="link-like" onClick={() => withViewTransition(() => { setCurrentTab('suppliers'); handleSelectSupplier(supplierRegistrations.find((item) => item.id === row.supplier_id) || { id: row.supplier_id }) })}>
                        {row.company_name}
                      </button>
                      <span>{row.document_label} (valid until {formatValue({ type: 'date' }, row.valid_until)})</span>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {dashboardError && (
              <div className="alert alert-error" role="alert">
                {dashboardError}. The figures below may be out of date.{' '}
                <button type="button" className="link-like" onClick={loadDashboardStats}>Try again</button>
              </div>
            )}

            <section className="dash-report" aria-labelledby="dash-report-title">
              <div className="dash-report-text">
                <h2 id="dash-report-title">Procurement summary</h2>
                <p>A printable PDF of Purchase Requests, RFQs and responses, timeliness, vendors and items for review in a period.</p>
              </div>
              <div className="data-toolbar dash-report-controls">
                <DateRangeFields label="Period" value={summaryRange} onChange={setSummaryRange} />
                <button type="button" className="btn-sm btn-primary" onClick={handleDownloadSummary} disabled={summaryBusy}>
                  <Download size={14} aria-hidden="true" />
                  {summaryBusy ? 'Preparing PDF...' : 'Download summary (PDF)'}
                </button>
              </div>
              {summaryError && <div className="alert alert-error" role="alert">{summaryError}</div>}
            </section>

            <section className="dash-line" aria-labelledby="dash-line-title">
              <div className="dash-line-head">
                <h2 id="dash-line-title">Where every request is</h2>
                <span className="dash-line-meta">
                  {prRecords.length} on record{completedCount > 0 ? `, ${completedCount} with all quotations in` : ''}{rejectedCount > 0 ? `, ${rejectedCount} rejected` : ''}
                </span>
              </div>
              {prLoading && prRecords.length === 0 ? <SkeletonRows count={3} /> : (
                <PipelineLine
                  variant="overview"
                  animate
                  label="Purchase Requests at each stage"
                  counts={stationCounts}
                  notes={[
                    unnumberedPrRecords.length ? `${unnumberedPrRecords.length} need a PR number` : 'Submitted or in review',
                    'Matched, not posted',
                    'Posted, no RFQ sent',
                    dashboardBreakdowns.rfqAwaiting ? `${dashboardBreakdowns.rfqAwaiting} RFQs awaiting a quotation` : 'RFQs out to vendors',
                  ]}
                  onSelectStage={() => goTo('pr-monitoring')}
                />
              )}
            </section>

            <div className="dash-split">
              <section className="dash-work" aria-labelledby="dash-recent-pr-title">
                <div className="dash-section-head">
                  <h2 id="dash-recent-pr-title">Recent Purchase Requests</h2>
                  <button type="button" className="btn-sm btn-secondary" onClick={() => goTo('pr-monitoring')}>View all</button>
                </div>
                {prLoading && prRecords.length === 0 ? <SkeletonRows count={6} /> : prRecords.length === 0 ? (
                  <div className="dashboard-empty-state"><ClipboardList size={18} aria-hidden="true" /><span>No Purchase Requests found. They appear here once End Users submit them.</span></div>
                ) : (
                  <div className="table-scroll">
                    <table className="data-table dash-table responsive-table">
                      <thead>
                        <tr><th scope="col">PR No.</th><th scope="col">Office</th><th scope="col">Purpose</th><th scope="col">Stage</th><th scope="col" className="num">ABC</th></tr>
                      </thead>
                      <tbody>
                        {positions.slice(0, 8).map(({ pr, position }) => {
                          const statusMeta = getPrStatusMeta(pr.status)
                          return (
                            <tr key={pr.id}>
                              <td data-label="PR No.">
                                <button type="button" className="record-link" onClick={() => handleViewPr(pr)}>{pr.pr_no || `Unnumbered #${pr.id}`}</button>
                              </td>
                              <td data-label="Office">
                                <span className="cell-primary">{pr.office_section || 'Office not specified'}</span>
                                <span className="cell-secondary">{pr.entity_name || 'Unnamed entity'}</span>
                              </td>
                              <td data-label="Purpose" className="cell-purpose">{pr.purpose || 'No purpose given'}</td>
                              <td data-label="Stage">
                                <span className="pl-mini-wrap">
                                  <span className={`status-badge ${statusMeta.className}`}>{statusMeta.label}</span>
                                  <PipelineMini position={position} />
                                </span>
                              </td>
                              <td data-label="ABC" className="num">{formatPeso(pr.grand_total)}</td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
                {!(dashboardLoading && !dashboardStats) && (
                  <section className="dash-trend" aria-labelledby="dash-trend-title">
                    <h2 id="dash-trend-title">Purchase Requests, last 6 months</h2>
                    <MonthlyTrendChart data={dashboardBreakdowns.monthlyVolume} />
                  </section>
                )}
              </section>

              <aside className="dash-side" aria-label="Vendors and key figures">
                {dashboardLoading && !dashboardStats ? (
                  <ul className="kpi-grid" aria-busy="true" aria-label="Key figures loading">
                    {Array.from({ length: 4 }, (_, index) => <li key={index} className="kpi-tile"><SkeletonRows count={2} /></li>)}
                  </ul>
                ) : (
                  <ul className="kpi-grid" aria-label="Key figures">
                    <KpiTile icon={ClipboardList} label="Purchase Requests" value={dashboardStats?.total_purchase_requests} unit={pluralUnit(dashboardStats?.total_purchase_requests, 'PR')} zeroHint="No Purchase Requests submitted yet." hint={`${unnumberedPrRecords.length} awaiting a PR number`} />
                    <KpiTile icon={Store} label="Registered vendors" value={dashboardStats?.total_suppliers} unit={pluralUnit(dashboardStats?.total_suppliers, 'vendor')} zeroHint="No vendor registrations yet." hint={`${dashboardBreakdowns.approvedSuppliers} approved`} />
                    <KpiTile icon={Send} label="RFQs sent" value={dashboardBreakdowns.rfq.total_sent} unit={pluralUnit(dashboardBreakdowns.rfq.total_sent, 'RFQ')} zeroHint="No RFQs issued yet." hint={`${dashboardBreakdowns.rfq.with_response} with a quotation`} />
                    <KpiTile icon={TrendingUp} label="RFQ response rate" value={`${dashboardBreakdowns.responseRate}`} unit="%" zeroHint={dashboardBreakdowns.rfq.total_sent ? 'No quotations received yet.' : 'Available once RFQs are sent.'} hint={`${dashboardBreakdowns.rfq.with_response} of ${dashboardBreakdowns.rfq.total_sent} RFQs answered`} />
                  </ul>
                )}

                <section className="dash-side-block" aria-labelledby="dash-recent-sup-title">
                  <div className="dash-section-head">
                    <h2 id="dash-recent-sup-title">Recent vendor registrations</h2>
                    <button type="button" className="btn-sm btn-outline" onClick={() => goTo('suppliers')}>Manage</button>
                  </div>
                  {supplierLoading && supplierRegistrations.length === 0 ? <SkeletonRows count={4} /> : supplierRegistrations.length === 0 ? (
                    <div className="dashboard-empty-state"><Users size={18} aria-hidden="true" /><span>No vendor registrations found.</span></div>
                  ) : (
                    <ul className="dash-supplier-list">
                      {supplierRegistrations.slice(0, 5).map((supplier) => {
                        const statusMeta = getSupplierStatusMeta(supplier.status)
                        return (
                          <li key={supplier.id}>
                            <span>
                              <button type="button" className="record-link" onClick={() => { setCurrentTab('suppliers'); handleSelectSupplier(supplier) }}>{supplier.company_name || 'Unnamed vendor'}</button>
                              <span className="cell-secondary">{supplier.email || 'Email not specified'}</span>
                            </span>
                            <span className={`status-badge ${statusMeta.className}`}>{statusMeta.label}</span>
                          </li>
                        )
                      })}
                    </ul>
                  )}
                </section>

                {dashboardLoading && !dashboardStats ? <SkeletonRows count={5} /> : (
                  <section className="dash-side-block dash-network" aria-labelledby="dash-network-title">
                    <h2 id="dash-network-title">Vendor network</h2>
                    <div className="dash-figure">
                      <h3>Vendors by status <span className="dash-figure-total">{dashboardStats?.total_suppliers ?? 0} total</span></h3>
                      <BreakdownBarList items={dashboardBreakdowns.supplierStatus} emptyLabel="No vendors registered yet." />
                    </div>
                    <div className="dash-figure">
                      <h3>Eligibility documents <span className="dash-figure-total">{dashboardBreakdowns.documentStatus.reduce((sum, item) => sum + item.count, 0)} on file</span></h3>
                      <BreakdownBarList items={dashboardBreakdowns.documentStatus} emptyLabel="No documents uploaded yet." />
                    </div>
                    <div className="dash-figure">
                      <h3>Verified vendors by category <span className="dash-figure-total">{dashboardBreakdowns.categoryWithSuppliers} of {dashboardBreakdowns.categoryTotal} categories covered</span></h3>
                      <BreakdownBarList items={dashboardBreakdowns.categoryItems} emptyLabel="No approved vendors are assigned to a category yet." />
                    </div>
                  </section>
                )}
              </aside>
            </div>
          </div>
        )}

        {currentTab === 'suppliers' && (
          <div className="supplier-section">
            <div className="supplier-header">
              <h1>Vendors</h1>
              <p>Evaluate vendor registrations, verify their eligibility documents, and approve, return for compliance, or reject each one.</p>
            </div>

            {supplierError && (
              <div className="alert alert-error" style={{ marginBottom: '16px' }}>
                <strong>Review action blocked.</strong> {supplierError}
              </div>
            )}
            {exportError && (
              <div className="alert alert-error" style={{ marginBottom: '16px' }}>{exportError}</div>
            )}

            <div className="supplier-verification-shell">
              <div className="supplier-verification-list-card">
                <div className="supplier-verification-toolbar">
                  <div>
                    <h3 id="supplier-registrations-heading">Vendor Registrations</h3>
                    <p>Search and select a vendor to review.</p>
                  </div>
                  <div className="supplier-export-actions">
                    <button type="button" className="btn-sm btn-primary" onClick={() => setAddSupplierOpen(true)}>
                      <Plus size={14} aria-hidden="true" />
                      Add vendor
                    </button>
                    <RowActionsMenu
                      label="Import / Export"
                      triggerClassName="btn-sm btn-secondary import-export-trigger"
                      trigger={<>{exportingSuppliers ? 'Exporting...' : 'Import / Export'} <ChevronDown size={14} aria-hidden="true" /></>}
                      items={[
                        { key: 'import', label: 'Import vendors', icon: <FileUp size={14} aria-hidden="true" />, onSelect: () => setImportSuppliersOpen(true) },
                        { key: 'report', label: 'Export Report', icon: <Download size={14} aria-hidden="true" />, disabled: Boolean(exportingSuppliers), onSelect: handleExportSuppliers },
                        {
                          key: 'change-log', label: 'Export Change Log', icon: <Download size={14} aria-hidden="true" />, disabled: Boolean(exportingSuppliers),
                          onSelect: handleExportSupplierChangeLog,
                        },
                      ]}
                    />
                  </div>
                </div>

                <SupplierSummaryCards counts={supplierViewCounts} active={supplierView} onSelect={selectSupplierView} />

                <div className="supplier-list-controls">
                  <SupplierTabs counts={supplierViewCounts} active={supplierView} onSelect={selectSupplierView} />
                  <TableToolbar table={supplierTable} searchLabel="Search vendors" searchPlaceholder="Company, contact, email, business type or category" noun="vendor">
                    <MoreFiltersPopover count={supplierFilterCount} onClear={clearSupplierFilters}>
                      <div className="data-toolbar-field">
                        <label htmlFor="supplier-status-filter">Status</label>
                        <select id="supplier-status-filter" value={supplierStatusFilter} onChange={(event) => { setSupplierStatusFilter(event.target.value); supplierTable.resetPage() }}>
                          <option value="all">All statuses</option>
                          <option value="Pending Review">Pending Review</option>
                          <option value="For Compliance">For Compliance</option>
                          <option value="Approved">Approved</option>
                          <option value="Rejected">Rejected</option>
                        </select>
                      </div>
                      <div className="data-toolbar-field">
                        <label htmlFor="supplier-source-filter">Source</label>
                        <select id="supplier-source-filter" value={supplierSourceFilter} onChange={(event) => { setSupplierSourceFilter(event.target.value); supplierTable.resetPage() }}>
                          <option value="all">All sources</option>
                          {Object.entries(SUPPLIER_SOURCE_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                        </select>
                      </div>
                      <DateRangeFields
                        label="Registered"
                        value={supplierDateRange}
                        onChange={(range) => { setSupplierDateRange(range); supplierTable.resetPage() }}
                      />
                      <div className="data-toolbar-field">
                        <label htmlFor="supplier-sort">Sort by</label>
                        <select
                          id="supplier-sort"
                          value={supplierTable.sort ? `${supplierTable.sort.key}:${supplierTable.sort.direction}` : 'default'}
                          onChange={(event) => {
                            const [key, direction] = event.target.value.split(':')
                            supplierTable.setSort(key === 'default' ? null : { key, direction })
                          }}
                        >
                          <option value="default">Needs attention first</option>
                          <option value="newest:ascending">Newest first</option>
                          <option value="newest:descending">Oldest first</option>
                          <option value="name:ascending">Company name (A–Z)</option>
                          <option value="name:descending">Company name (Z–A)</option>
                          <option value="status:ascending">Status</option>
                        </select>
                      </div>
                      <label className="data-toolbar-toggle">
                        <input
                          type="checkbox"
                          checked={supplierShowDeleted}
                          onChange={(event) => { setSupplierShowDeleted(event.target.checked); supplierTable.resetPage() }}
                        />
                        <span>Show deleted</span>
                      </label>
                    </MoreFiltersPopover>
                  </TableToolbar>
                </div>

                <div className="supplier-list-head" aria-hidden="true">
                  <span>Vendor</span>
                  <span>Status</span>
                  <span>Needs attention</span>
                  <span className="supplier-list-head-actions">Actions</span>
                </div>
                <div id="supplier-list-panel" className="supplier-verification-table" aria-labelledby="supplier-registrations-heading" role="list">
                  {supplierLoading && supplierRegistrations.length === 0 && (
                    <div className="supplier-verification-row-card" role="listitem" aria-busy="true"><SkeletonRows count={3} /></div>
                  )}

                  {!supplierLoading && supplierTable.total === 0 && (
                    <div className="supplier-verification-row-card supplier-list-empty" role="listitem">
                      {supplierRegistrations.length === 0 ? (
                        <p>No vendor registrations yet. New registrations appear here for BAC review.</p>
                      ) : supplierView === 'attention' && !supplierTable.query && supplierFilterCount === 0 ? (
                        <>
                          <p><strong>Nothing needs attention right now.</strong> No documents to verify, nothing expired and no profile changes waiting.</p>
                          <button type="button" className="btn-sm btn-secondary" onClick={() => selectSupplierView('all')}>Show all vendors</button>
                        </>
                      ) : (
                        <>
                          <p>No vendors match your search or filters.</p>
                          <button type="button" className="btn-sm btn-secondary" onClick={() => { clearSupplierFilters(); supplierTable.setQuery(''); selectSupplierView('all') }}>Clear filters</button>
                        </>
                      )}
                    </div>
                  )}

                  {filteredSuppliers.map((item) => {
                    const statusPill = supplierStatusPill(item)
                    const isSelected = selectedSupplierId === item.id
                    const source = item.source || 'self_registered'
                    const name = item.company_name || 'Unnamed Vendor'
                    const invitationMeta = item.invitation ? INVITATION_STATUS_META[item.invitation.status] : null
                    const canResendInvitation = !item.is_deleted && item.invitation && item.invitation.status !== 'accepted'
                    const decision = rowDecision(item)
                    const menuItems = item.is_deleted ? [
                      { key: 'restore', label: 'Restore', icon: <RotateCcw size={14} aria-hidden="true" />, onSelect: () => { setSupplierStatusError(''); setSupplierStatusAction({ supplier: item, mode: 'restore' }) } },
                      { key: 'history', label: 'History', icon: <History size={14} aria-hidden="true" />, onSelect: () => setSupplierHistory(item) },
                    ] : [
                      ...(decision ? [
                        { key: 'approve', label: 'Approve registration', icon: <CheckCircle size={14} aria-hidden="true" />, disabled: Boolean(decision.approve), reason: decision.approve, onSelect: () => decideFromList(item, 'Approved') },
                        { key: 'reject', label: 'Reject registration', icon: <XCircle size={14} aria-hidden="true" />, danger: true, disabled: Boolean(decision.reject), reason: decision.reject, onSelect: () => decideFromList(item, 'Rejected') },
                      ] : []),
                      item.is_active === false
                        ? { key: 'reactivate', label: 'Reactivate', icon: <UserCheck size={14} aria-hidden="true" />, onSelect: () => { setSupplierStatusError(''); setSupplierStatusAction({ supplier: item, mode: 'reactivate' }) } }
                        : { key: 'deactivate', label: 'Deactivate', icon: <UserX size={14} aria-hidden="true" />, danger: true, onSelect: () => { setSupplierStatusError(''); setSupplierStatusAction({ supplier: item, mode: 'deactivate' }) } },
                      { key: 'history', label: 'History', icon: <History size={14} aria-hidden="true" />, onSelect: () => setSupplierHistory(item) },
                      { key: 'delete', label: 'Delete', icon: <Trash2 size={14} aria-hidden="true" />, danger: true, disabled: supplierDeletingId === item.id, onSelect: () => requestSupplierDelete(item.id) },
                    ]
                    return (
                      // Mouse users can click anywhere on the row; keyboard and
                      // screen reader users use its Review button and menu.
                      <div
                        key={item.id}
                        role="listitem"
                        className={`supplier-verification-row-card ${isSelected ? 'selected' : ''}${item.is_deleted ? ' is-deleted' : ''}${item.is_active === false ? ' is-deactivated' : ''}`}
                        onClick={() => { if (!item.is_deleted) handleSelectSupplier(item) }}
                      >
                        <div className="supplier-row">
                          <div className="supplier-row-main">
                            <div className="supplier-name">{name}</div>
                            <div className="supplier-subtext">
                              {supplierSubtitle(item) || 'No business type'}
                              {/* Only vendors the BAC added are tagged; self-registered is the usual case. */}
                              {SOURCE_TAGS[source] && <span className={`supplier-source-tag source-${source}`}>{SOURCE_TAGS[source]}</span>}
                            </div>
                            {item.is_deleted && (
                              <div className="supplier-row-note">
                                Deleted {item.deleted_at ? formatPostingDate(item.deleted_at) : ''}{item.deleted_by ? ` by ${item.deleted_by}` : ''}
                                {item.delete_reason && <span className="account-state-reason">Reason: {item.delete_reason}</span>}
                              </div>
                            )}
                            {item.is_active === false && !item.is_deleted && (
                              <div className="supplier-row-note">
                                Deactivated {item.deactivated_at ? formatPostingDate(item.deactivated_at) : ''}{item.deactivated_by ? ` by ${item.deactivated_by}` : ''}
                                {item.deactivation_reason && <span className="account-state-reason">Reason: {item.deactivation_reason}</span>}
                              </div>
                            )}
                            {invitationMeta && (
                              <div className="supplier-row-note supplier-invitation-status">
                                <span className={`status-badge ${invitationMeta.className}`}>{invitationMeta.label}</span>
                                <span className="supplier-subtext">
                                  {item.invitation.status === 'accepted'
                                    ? `Accepted ${new Date(item.invitation.accepted_at).toLocaleDateString()}`
                                    : item.invitation.status === 'expired'
                                      ? `Expired ${new Date(item.invitation.expires_at).toLocaleDateString()}`
                                      : `Sent ${new Date(item.invitation.sent_at).toLocaleDateString()}, expires ${new Date(item.invitation.expires_at).toLocaleDateString()}`}
                                </span>
                                {canResendInvitation && (
                                  <button
                                    className="link-like"
                                    type="button"
                                    aria-label={`Resend invitation to ${name}`}
                                    onClick={(event) => { event.stopPropagation(); handleResendInvitation(item) }}
                                    disabled={resendingInvitationId === item.id}
                                  >
                                    <Mail size={13} aria-hidden="true" /> {resendingInvitationId === item.id ? 'Sending…' : 'Resend invitation'}
                                  </button>
                                )}
                              </div>
                            )}
                          </div>
                          <div className="supplier-row-status">
                            <span className="sr-only">Status: </span>
                            <span className={`status-badge ${statusPill.className}`}>{statusPill.label}</span>
                          </div>
                          <div className="supplier-row-attention" onClick={(event) => event.stopPropagation()}>
                            <span className="sr-only">Needs attention: </span>
                            <AttentionCell items={attentionItems(item)} supplierName={name} />
                          </div>
                          <div className="supplier-row-actions" onClick={(event) => event.stopPropagation()}>
                            {!item.is_deleted && (
                              <button
                                className="btn-sm btn-secondary"
                                type="button"
                                aria-label={`Review ${name}`}
                                onClick={() => handleSelectSupplier(item)}
                              >
                                Review
                              </button>
                            )}
                            <RowActionsMenu label={`More actions for ${name}`} items={menuItems} />
                          </div>
                        </div>
                      </div>
                    )
                  })}
                </div>
                <Pagination table={supplierTable} label="Vendor registration pages" />
              </div>

              {addSupplierOpen && (
                <AddSupplierModal apiBaseUrl={apiBaseUrl} onClose={() => setAddSupplierOpen(false)} onAdded={handleSupplierAdded} />
              )}
              {importSuppliersOpen && (
                <ImportSuppliersModal
                  apiBaseUrl={apiBaseUrl}
                  onClose={() => setImportSuppliersOpen(false)}
                  onImported={handleSuppliersImported}
                  onDownloadTemplate={() => downloadFile(apiBaseUrl, '/api/admin/suppliers/import-template/', 'supplier_import_template.csv', (message) => toast.error(message))}
                />
              )}

              {selectedSupplierId && (
                <Modal
                  labelledBy="supplier-review-title"
                  overlayClassName="supplier-preview-overlay"
                  className="supplier-review-modal supplier-review-sheet modal-sheet"
                  onClose={closeSupplierReview}
                  dismissible={!reviewAction && !supplierDeleteConfirm && !supplierStatusAction && !previewVisible}
                >
                    {!selectedSupplierDetails ? (
                      <div className="supplier-empty-state" aria-busy="true">
                        <Building2 size={24} aria-hidden="true" />
                        <h3 id="supplier-review-title">Loading vendor review</h3>
                        <p>Loading the vendor profile and compliance documents.</p>
                      </div>
                    ) : (
                  <>
                    <div className="supplier-detail-header supplier-review-sheet-header">
                      <div>
                        <div className="eyebrow">BAC Administrator Review</div>
                        <h3 id="supplier-review-title">{selectedSupplierDetails.company_name}</h3>
                        <p>{selectedSupplierDetails.business_type || 'Business registration review'}</p>
                      </div>
                      <div className="supplier-review-header-actions">
                        <span className={`status-badge ${getSupplierStatusMeta(selectedSupplierDetails.status).className}`}>
                          {getSupplierStatusMeta(selectedSupplierDetails.status).label}
                        </span>
                        {selectedSupplierDetails.is_active === false && (
                          <span className="account-state-badge account-state-badge--inactive">Deactivated</span>
                        )}
                        <DocumentFlagBadges codes={selectedSupplierDetails.document_state?.flag_codes} />
                        <button className="icon-action-btn" type="button" onClick={closeSupplierReview} aria-label="Close vendor review">
                          <X size={14} />
                        </button>
                      </div>
                    </div>

                    <div className="supplier-review-sheet-body">
                    <div className="supplier-review-main">
                    <div className="supplier-detail-grid">
                      <div className="supplier-detail-panel">
                        <div className="supplier-panel-title">Company Information</div>
                        <div className="supplier-info-grid">
                          <div><span className="supplier-info-label">Company Name</span><div>{selectedSupplierDetails.company_name || 'N/A'}</div></div>
                          <div><span className="supplier-info-label">Business Type</span><div>{selectedSupplierDetails.business_type || 'N/A'}</div></div>
                          <div><span className="supplier-info-label">Business Address</span><div>{selectedSupplierDetails.business_address || 'N/A'}</div></div>
                          <div><span className="supplier-info-label">Contact Person</span><div>{selectedSupplierDetails.contact_person || 'N/A'}</div></div>
                          <div><span className="supplier-info-label">Email</span><div>{selectedSupplierDetails.email || 'N/A'}</div></div>
                          <div><span className="supplier-info-label">Phone Number</span><div>{selectedSupplierDetails.contact_phone || 'N/A'}</div></div>
                          <div><span className="supplier-info-label">TIN</span><div>{selectedSupplierDetails.tin || 'N/A'}</div></div>
                          <div><span className="supplier-info-label">PhilGEPS No.</span><div>{selectedSupplierDetails.philgeps_no || 'N/A'}</div></div>
                          <div><span className="supplier-info-label">Source</span><div>{SUPPLIER_SOURCE_LABELS[selectedSupplierDetails.source || 'self_registered']}</div></div>
                        </div>
                      </div>

                      <div className="supplier-detail-panel supplier-categories-panel">
                        <div className="supplier-category-heading">
                          <div>
                            <div className="supplier-panel-title">Vendor Categories</div>
                            <div className="supplier-subtext">Registered procurement areas</div>
                          </div>
                          <span className="supplier-category-count">{selectedSupplierDetails.categories?.length || 0}</span>
                        </div>
                        <div className="supplier-badge-list supplier-category-list">
                          {(selectedSupplierDetails.categories && selectedSupplierDetails.categories.length > 0) ? (
                            selectedSupplierDetails.categories.map((category) => <span key={category} className="supplier-category-badge">{category}</span>)
                          ) : (
                            <div className="supplier-subtext">No categories captured.</div>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="supplier-detail-panel">
                      <div className="supplier-panel-title">Products / Services</div>
                      <div className="supplier-readonly-card">
                        {selectedSupplierDetails.products_services || selectedSupplierDetails.goods_services || 'No products or services description provided.'}
                      </div>
                    </div>

                    <SupplierChangeLog rows={selectedSupplierDetails.change_log || []} documentLabel={getDocumentLabel} />

                    <div className="supplier-detail-panel">
                      <div className="supplier-panel-title">Document Verification</div>
                      <div className="supplier-document-list">
                        {(selectedSupplierDetails.documents || []).map((document) => {
                          const currentStatus = documentStatusDrafts[document.id] || document.verification_status || 'Pending'
                          const statusMeta = getDocumentStatusMeta(currentStatus)
                          const spec = selectedSupplierDetails.document_fields?.[document.doc_type]
                          const label = spec?.label || getDocumentLabel(document.doc_type)
                          const title = document.details?.document_title ? `${label}: ${document.details.document_title}` : label
                          const warnings = document.warnings || []
                          return (
                            <div key={document.id} className={`supplier-document-card${document.superseded ? ' is-superseded' : ''}`}>
                              <div className="supplier-document-head">
                                <div>
                                  <div className="supplier-document-name">{title}</div>
                                  <div className="supplier-document-meta">
                                    {document.original_name || document.doc_type}
                                    {document.uploaded_at ? ` · uploaded ${new Date(document.uploaded_at).toLocaleDateString()}` : ''}
                                  </div>
                                </div>
                                <span className="supplier-document-badges">
                                  {document.superseded && <span className="doc-flag doc-flag--replaced">Replaced</span>}
                                  {!document.superseded && <DocumentFlagBadge code={document.validity_flag} />}
                                  <span className={`status-badge ${statusMeta.className}`}>{statusMeta.label}</span>
                                </span>
                              </div>
                              <DeclaredDetails spec={spec} document={document} />
                              {warnings.length > 0 && (
                                <ul className="doc-warning-summary">
                                  {warnings.map((warning) => (
                                    <li key={`${warning.code}-${warning.message}`}><AlertTriangle size={13} aria-hidden="true" /> {warning.message}</li>
                                  ))}
                                </ul>
                              )}
                              {/* Verify and Reject live in the side-by-side review only, so a
                                  decision always follows comparing the details with the file. */}
                              <div className="supplier-document-actions">
                                <button className={`btn-sm ${!document.superseded && currentStatus === 'Pending' ? 'btn-primary' : 'btn-secondary'} document-preview-btn`} type="button"
                                  onClick={() => openPreview(document)} aria-label={`Review ${title}`}>
                                  <Eye size={14} aria-hidden="true" /> {document.superseded || currentStatus !== 'Pending' ? 'View review' : 'Review document'}
                                </button>
                                {!document.superseded && currentStatus === 'Pending' && (
                                  <span className="doc-verify-hint">Not reviewed yet</span>
                                )}
                              </div>
                            </div>
                          )
                        })}
                      </div>
                    </div>

                    <details className="supplier-detail-panel supplier-history-panel">
                      <summary className="supplier-panel-title"><History size={16} aria-hidden="true" /> History</summary>
                      <p className="supplier-subtext">Every recorded action on this vendor and its documents, newest first.</p>
                      <RecordHistory apiBaseUrl={apiBaseUrl} entityType="supplier" entityId={selectedSupplierDetails.id} />
                    </details>
                    </div>

                    <aside className="supplier-review-aside" aria-label="Administrative review">
                    <div className="supplier-detail-panel">
                      <div className="supplier-panel-title">Administrative Review</div>
                      <p className="supplier-subtext">Review the documents, then decide. You write the remarks for the vendor with the decision.</p>
                      {selectedSupplierDetails.review_remarks && (
                        <div className="previous-remarks">
                          <span>Last remarks sent to the vendor</span>
                          <p>{selectedSupplierDetails.review_remarks}</p>
                        </div>
                      )}
                      <div className="supplier-action-section">
                        <div className="supplier-action-heading">Actions</div>
                        <div className="supplier-action-row">
                          {(Object.keys(documentStatusDrafts).length > 0 || Object.keys(documentReviewDrafts).length > 0) && (
                            <button className="btn btn-login supplier-action-btn supplier-action-btn-primary" type="button" onClick={() => handleApplyDocumentChanges(selectedSupplierDetails.id)} disabled={supplierActioningId === selectedSupplierDetails.id}>
                              <Check size={16} />
                              {supplierActioningId === selectedSupplierDetails.id ? 'Saving...' : 'Apply Document Changes'}
                            </button>
                          )}
                          {selectedSupplierDetails.status !== 'Approved' && (() => {
                            const blockers = registrationBlockers(selectedSupplierDetails)
                            return (
                              <>
                                <button className="btn btn-login supplier-action-btn supplier-action-btn-primary" type="button" onClick={() => handleApprove(selectedSupplierDetails.id)}
                                  disabled={supplierActioningId === selectedSupplierDetails.id || Boolean(blockers.approve)} aria-describedby={blockers.approve ? 'approve-blocker' : undefined}>
                                  <Check size={16} />
                                  Approve Registration
                                </button>
                                {blockers.approve && <p className="doc-verify-hint" id="approve-blocker">{blockers.approve}</p>}
                                <button className="btn btn-danger supplier-action-btn supplier-action-btn-danger" type="button" onClick={() => handleReject(selectedSupplierDetails.id)}
                                  disabled={supplierActioningId === selectedSupplierDetails.id || Boolean(blockers.reject)} aria-describedby={blockers.reject ? 'reject-blocker' : undefined}>
                                  <X size={16} />
                                  Reject Registration
                                </button>
                                {blockers.reject && <p className="doc-verify-hint" id="reject-blocker">{blockers.reject}</p>}
                              </>
                            )
                          })()}
                          <button className="btn btn-secondary supplier-action-btn supplier-action-btn-outline" type="button" onClick={() => handleRequestCompliance(selectedSupplierDetails.id)} disabled={supplierActioningId === selectedSupplierDetails.id}>
                            <FileText size={16} />
                            Request Additional Documents
                          </button>
                          {selectedSupplierDetails.is_active === false ? (
                            <button className="btn btn-secondary supplier-action-btn supplier-action-btn-outline" type="button" onClick={() => { setSupplierStatusError(''); setSupplierStatusAction({ supplier: selectedSupplierDetails, mode: 'reactivate' }) }}>
                              <UserCheck size={16} />
                              Reactivate Vendor
                            </button>
                          ) : (
                            <button className="btn btn-secondary supplier-action-btn supplier-action-btn-outline" type="button" onClick={() => { setSupplierStatusError(''); setSupplierStatusAction({ supplier: selectedSupplierDetails, mode: 'deactivate' }) }}>
                              <UserX size={16} />
                              Deactivate Vendor
                            </button>
                          )}
                          <button className="btn btn-danger supplier-action-btn supplier-action-btn-danger" type="button" onClick={() => requestSupplierDelete(selectedSupplierDetails.id)} disabled={supplierDeletingId === selectedSupplierDetails.id}>
                            <Trash2 size={16} />
                            Delete Account
                          </button>
                        </div>
                      </div>
                    </div>
                    </aside>
                    </div>
                  </>
                    )}
                </Modal>
              )}
            </div>

            {previewVisible && previewDoc && (() => {
              // The file on the left; on the right, what the supplier declared,
              // compared field by field (documents with detail fields only).
              const document = (selectedSupplierDetails?.documents || []).find((item) => item.id === previewDoc.id) || previewDoc
              const spec = selectedSupplierDetails?.document_fields?.[document.doc_type]
              const label = spec?.label || getDocumentLabel(document.doc_type)
              const status = documentStatusDrafts[document.id] || document.verification_status
              const verifyBlocker = status === 'Verified' ? '' : documentVerifyBlocker(document)
              const rejectBlocker = status === 'Rejected' ? '' : documentRejectBlocker(document)
              const preview = String(document.file_url || '').toLowerCase().endsWith('.pdf') ? (
                <iframe className="supplier-preview-frame" src={document.file_url} title={document.original_name || document.doc_type} />
              ) : (
                <div className="supplier-preview-placeholder">
                  <img src={document.file_url} alt={document.original_name || document.doc_type} />
                </div>
              )
              return (
                <Modal
                  labelledBy="doc-preview-title"
                  overlayClassName="supplier-preview-overlay"
                  className="supplier-preview-modal modal-lg doc-check-modal"
                  onClose={closePreview}
                >
                  <div className="supplier-preview-header">
                    <div>
                      <h3 className="supplier-panel-title" id="doc-preview-title">Review document: {label}</h3>
                      <div className="supplier-subtext">{document.original_name || document.doc_type}</div>
                    </div>
                    <button className="icon-action-btn" type="button" onClick={closePreview} aria-label="Close preview">
                      <X size={14} aria-hidden="true" />
                    </button>
                  </div>
                  <div className="doc-check-layout">
                      <div className="doc-check-preview">{preview}</div>
                      <section className="doc-check-side" aria-labelledby="doc-check-side-title">
                        <h4 id="doc-check-side-title">Declared by the vendor</h4>
                        <p className="supplier-subtext">Check the details against the file on the left. Mark only a detail that doesn&apos;t match.</p>
                        <DocumentCheckPanel
                          spec={spec}
                          document={document}
                          draft={documentReviewDrafts[document.id]}
                          onDraftChange={(draft) => updateDocumentReview(document.id, draft)}
                          onOpenSupplier={(supplierId) => {
                            closePreview()
                            handleSelectSupplier(supplierRegistrations.find((item) => item.id === supplierId) || { id: supplierId })
                          }}
                        />
                        {!document.superseded && (
                          <div className="doc-check-actions">
                            <button type="button" className="btn btn-primary" disabled={Boolean(verifyBlocker) || status === 'Verified'}
                              aria-describedby="doc-check-verify-hint"
                              onClick={() => { verifyDocument(document); closePreview() }}>
                              <Check size={16} aria-hidden="true" /> {status === 'Verified' ? 'Verified' : 'Verify document'}
                            </button>
                            <button type="button" className="btn btn-danger" disabled={Boolean(rejectBlocker) || status === 'Rejected'}
                              aria-describedby="doc-check-verify-hint"
                              onClick={() => { handleDocumentStatusChange(document.id, 'Rejected'); closePreview() }}>
                              <X size={16} aria-hidden="true" /> {status === 'Rejected' ? 'Rejected' : 'Reject document'}
                            </button>
                            <button type="button" className="btn btn-secondary" onClick={closePreview}>Done</button>
                            <p className="field-hint" id="doc-check-verify-hint">
                              {status === 'Verified' ? 'This document is verified.'
                                : status === 'Rejected' ? 'This document is rejected.'
                                  : checkedFields(spec, document).length === 0 ? 'Check the file itself, then verify or reject it.'
                                    : verifyBlocker || 'If every detail matches the file, verify it. To reject it, mark the detail that does not match.'}
                              {' '}Your review is saved with Apply Document Changes or the vendor decision.
                            </p>
                          </div>
                        )}
                      </section>
                    </div>

                </Modal>
              )
            })()}
          </div>
        )}

        {currentTab === 'buyer-accounts' && (
          <div className="supplier-section">
            <div className="supplier-header">
              <h1>End user accounts</h1>
              <p>Create and manage End User accounts for Purchase Request submission.</p>
            </div>
            <div className="buyer-account-layout">
              <section className="card buyer-account-panel">
                <div className="panel-header">
                  <div>
                    <h2>Create End User Account</h2>
                    <p className="supplier-subtext">New accounts are created with access to PR upload.</p>
                  </div>
                </div>
                <form className="buyer-account-form" onSubmit={handleBuyerAccountSubmit} aria-busy={buyerAccountSaving || undefined}>
                <RequiredLegend />
                <label className="form-field">
                  <span>Full Name<RequiredMark /></span>
                  <input required autoComplete="name" value={buyerAccountForm.fullName} onChange={(event) => setBuyerAccountForm((prev) => ({ ...prev, fullName: event.target.value }))} placeholder="End User name" />
                </label>
                <label className="form-field">
                  <span>Username<RequiredMark /></span>
                  <input required autoComplete="off" value={buyerAccountForm.username} onChange={(event) => setBuyerAccountForm((prev) => ({ ...prev, username: event.target.value }))} placeholder="enduser.username" />
                </label>
                <label className="form-field">
                  <span>Email<RequiredMark /></span>
                  <input required type="email" autoComplete="email" value={buyerAccountForm.email} onChange={(event) => setBuyerAccountForm((prev) => ({ ...prev, email: event.target.value }))} placeholder="enduser@office.edu" />
                </label>
                <label className="form-field">
                  <span>Unit / Office<RequiredMark /></span>
                  <input required value={buyerAccountForm.unitOffice} onChange={(event) => setBuyerAccountForm((prev) => ({ ...prev, unitOffice: event.target.value }))} placeholder="Procurement Office" />
                </label>
                <p className="buyer-account-invite-note">
                  <Mail size={16} aria-hidden="true" />
                  <span>No password needed here. The End User gets an email with their username and a one-time link to set their own password. The link expires in 3 days.</span>
                </p>
                {buyerAccountError && <div className="alert alert-error" role="alert">{buyerAccountError}</div>}
                {buyerAccountMessage && <div className="alert alert-success" role="status">{buyerAccountMessage}</div>}
                <div className="form-actions">
                  <button type="submit" className="btn btn-primary" disabled={buyerAccountSaving}>{buyerAccountSaving ? 'Creating Account...' : 'Create End User Account'}</button>
                </div>
                </form>
              </section>

              <section className="card buyer-accounts-list-panel">
                <div className="buyer-accounts-list-header">
                  <div>
                    <h2>Managed Accounts</h2>
                    <p className="supplier-subtext">{buyerAccounts.length} End User account{buyerAccounts.length === 1 ? '' : 's'} registered</p>
                  </div>
                  <div className="buyer-account-search">
                    <Search size={16} aria-hidden="true" />
                    <input type="search" value={buyerAccountTable.query} onChange={(event) => buyerAccountTable.setQuery(event.target.value)} placeholder="Search accounts" aria-label="Search End User accounts" />
                  </div>
                </div>
                {buyerAccountsLoading ? (
                  <div className="buyer-accounts-empty" aria-busy="true"><SkeletonRows count={3} /></div>
                ) : buyerAccountTable.total === 0 ? (
                  <div className="buyer-accounts-empty">
                    {buyerAccounts.length === 0
                      ? 'No End User accounts yet. Create one with the form to let an office submit Purchase Requests.'
                      : 'No End User accounts match your search.'}
                  </div>
                ) : (
                  <div className="buyer-accounts-list">
                    {filteredBuyerAccounts.map((account) => (
                      <article className="buyer-account-record" key={account.id}>
                        <div className="buyer-account-record-main">
                          <strong>
                            {account.full_name || account.username}
                            {account.is_active === false && <span className="account-state-badge account-state-badge--inactive">Deactivated</span>}
                          </strong>
                          <span>@{account.username}</span>
                          <small>{account.unit_office || 'Office not specified'} · {account.email || 'No email'}</small>
                          {account.setup_pending && account.is_active !== false && <small className="buyer-account-pending">Not signed in yet</small>}
                          {account.is_active === false && (
                            <small className="account-state-note">
                              Deactivated {account.deactivated_at ? formatPostingDate(account.deactivated_at) : ''}
                              {account.deactivated_by ? ` by ${account.deactivated_by}` : ''}
                              {account.deactivation_reason ? `: ${account.deactivation_reason}` : ''}
                            </small>
                          )}
                        </div>
                        <div className="buyer-account-record-actions">
                          {account.setup_pending && account.email && account.is_active !== false && (
                            <button
                              type="button"
                              className="btn-sm btn-secondary"
                              onClick={() => handleResendSetupEmail(account)}
                              disabled={resendingSetupId === account.id}
                              aria-label={`Resend setup email to ${account.username}`}
                            >
                              <Mail size={14} aria-hidden="true" />
                              {resendingSetupId === account.id ? 'Sending...' : 'Resend setup email'}
                            </button>
                          )}
                          <button type="button" className="btn-sm btn-secondary" onClick={() => setBuyerHistoryAccount(account)} aria-label={`History of account ${account.username}`}>
                            <History size={14} aria-hidden="true" /> History
                          </button>
                          {account.is_active === false ? (
                            <button type="button" className="btn-sm btn-secondary" onClick={() => { setBuyerStatusError(''); setBuyerStatusAction({ account, mode: 'reactivate' }) }} disabled={buyerAccountActionId === account.id} aria-label={`Reactivate account ${account.username}`}>
                              <UserCheck size={14} aria-hidden="true" /> Reactivate
                            </button>
                          ) : (
                            <button type="button" className="btn-sm btn-danger" onClick={() => { setBuyerStatusError(''); setBuyerStatusAction({ account, mode: 'deactivate' }) }} disabled={buyerAccountActionId === account.id} aria-label={`Deactivate account ${account.username}`}>
                              <UserX size={14} aria-hidden="true" /> Deactivate
                            </button>
                          )}
                        </div>
                      </article>
                    ))}
                  </div>
                )}
                <Pagination table={buyerAccountTable} label="End User account pages" />
              </section>
            </div>
          </div>
        )}

        {currentTab === 'pr-numbering-settings' && (
          <div className="supplier-section">
            <div className="supplier-header">
              <h1>PR numbering</h1>
              <p>Configure how Purchase Request numbers are formatted and when the running sequence resets.</p>
            </div>
            <div className="buyer-account-layout">
              <section className="card buyer-account-panel">
                <div className="panel-header">
                  <div>
                    <h2>Number Format</h2>
                    <p className="supplier-subtext">Changes apply to PR numbers generated from now on. Existing numbers are never rewritten.</p>
                  </div>
                </div>
                {prNumberFormatLoading && !prNumberFormatDraft ? (
                  <SkeletonRows count={5} />
                ) : !prNumberFormatDraft ? (
                  <div className="dashboard-empty-state"><span>Unable to load PR numbering settings.</span></div>
                ) : (
                  <form className="buyer-account-form" onSubmit={handleSavePrNumberFormat}>
                    <label className="form-field">
                      <span>Prefix (optional)</span>
                      <input
                        value={prNumberFormatDraft.prefix}
                        onChange={(event) => setPrNumberFormatDraft((prev) => ({ ...prev, prefix: event.target.value }))}
                        placeholder="e.g. CTU"
                        maxLength={20}
                      />
                    </label>
                    <label className="form-field">
                      <span>Date in number</span>
                      <select
                        value={prNumberFormatDraft.date_granularity}
                        onChange={(event) => setPrNumberFormatDraft((prev) => ({ ...prev, date_granularity: event.target.value }))}
                      >
                        <option value="none">No date</option>
                        <option value="year">Year only (YYYY)</option>
                        <option value="year_month">Year and month (YYYY-MM)</option>
                      </select>
                    </label>
                    <label className="form-field">
                      <span>Separator</span>
                      <input
                        value={prNumberFormatDraft.separator}
                        onChange={(event) => setPrNumberFormatDraft((prev) => ({ ...prev, separator: event.target.value }))}
                        placeholder="-"
                        maxLength={5}
                      />
                    </label>
                    <label className="form-field">
                      <span>Sequence digits</span>
                      <input
                        type="number"
                        min={2}
                        max={6}
                        value={prNumberFormatDraft.sequence_digits}
                        onChange={(event) => setPrNumberFormatDraft((prev) => ({ ...prev, sequence_digits: event.target.value }))}
                      />
                    </label>
                    <label className="form-field">
                      <span>Sequence resets</span>
                      <select
                        value={prNumberFormatDraft.reset_period}
                        onChange={(event) => setPrNumberFormatDraft((prev) => ({ ...prev, reset_period: event.target.value }))}
                      >
                        <option value="never">Never (accumulate forever)</option>
                        <option value="yearly">Yearly</option>
                        <option value="monthly">Monthly</option>
                      </select>
                    </label>

                    <div className="number-preview" aria-live="polite">
                      <span>Next PR number will look like</span>
                      <strong>{previewPrNumber(prNumberFormatDraft, prNumberFormat?.next_sequence || 1)}</strong>
                      <small>Recalculated once you save, based on existing PR numbers.</small>
                    </div>

                    {prNumberFormatError && <div className="alert alert-error" role="alert">{prNumberFormatError}</div>}
                    {prNumberFormatMessage && <div className="alert alert-success" role="status">{prNumberFormatMessage}</div>}
                    <div className="form-actions">
                      <button type="submit" className="btn btn-primary" disabled={prNumberFormatSaving}>
                        {prNumberFormatSaving ? 'Saving...' : 'Save PR Numbering Settings'}
                      </button>
                    </div>
                  </form>
                )}
              </section>
            </div>
          </div>
        )}

        {currentTab === 'pr-notification-settings' && (
          <div className="supplier-section">
            <div className="supplier-header">
              <h1>Email notifications</h1>
              <p>Configure when End Users are emailed about their Purchase Request's status, and when the BAC Secretariat is emailed about new activity.</p>
            </div>
            <div className="buyer-account-layout">
              <section className="card buyer-account-panel">
                <div className="panel-header">
                  <div>
                    <h2>End User Status Emails</h2>
                    <p className="supplier-subtext">Applies to notifications from now on. Emails already sent are not affected.</p>
                  </div>
                </div>
                {prNotificationSettingsLoading && !prNotificationSettingsDraft ? (
                  <SkeletonRows count={5} />
                ) : !prNotificationSettingsDraft ? (
                  <div className="dashboard-empty-state"><span>Unable to load PR notification settings.</span></div>
                ) : (
                  <form className="buyer-account-form" onSubmit={handleSavePrNotificationSettings}>
                    <div className="settings-toggle-list">
                      <label className="settings-toggle-row">
                        <input
                          type="checkbox"
                          checked={prNotificationSettingsDraft.enabled}
                          onChange={(event) => setPrNotificationSettingsDraft((prev) => ({ ...prev, enabled: event.target.checked }))}
                        />
                        <span>
                          <span className="settings-toggle-label">Enable PR status email notifications</span>
                          <small className="settings-toggle-hint">Master switch. Turn off to stop all PR status-change emails to End Users.</small>
                        </span>
                      </label>
                    </div>

                    <hr className="settings-toggle-divider" />

                    <div className="settings-toggle-list">
                      <span className="form-field-label">Notify when a PR reaches</span>
                      {[
                        ['notify_submitted', 'Submitted (received by the BAC)'],
                        ['notify_in_review', 'In Review (PR number assigned)'],
                        ['notify_matched', 'Matched'],
                        ['notify_approved', 'Approved'],
                        ['notify_rejected', 'Rejected'],
                      ].map(([field, label]) => (
                        <label key={field} className={`settings-toggle-row ${!prNotificationSettingsDraft.enabled ? 'is-disabled' : ''}`}>
                          <input
                            type="checkbox"
                            disabled={!prNotificationSettingsDraft.enabled}
                            checked={prNotificationSettingsDraft[field]}
                            onChange={(event) => setPrNotificationSettingsDraft((prev) => ({ ...prev, [field]: event.target.checked }))}
                          />
                          <span className="settings-toggle-label">{label}</span>
                        </label>
                      ))}
                    </div>

                    <hr className="settings-toggle-divider" />

                    <div className="settings-toggle-list">
                      <label className={`settings-toggle-row ${!prNotificationSettingsDraft.enabled ? 'is-disabled' : ''}`}>
                        <input
                          type="checkbox"
                          disabled={!prNotificationSettingsDraft.enabled}
                          checked={prNotificationSettingsDraft.mute_automatic_transitions}
                          onChange={(event) => setPrNotificationSettingsDraft((prev) => ({ ...prev, mute_automatic_transitions: event.target.checked }))}
                        />
                        <span>
                          <span className="settings-toggle-label">Don't notify for automatic status changes during category assignment</span>
                          <small className="settings-toggle-hint">
                            Prevents repeated emails while an admin is actively re-categorizing a PR's items (the automatic Matched/In Review
                            flip). Explicit status changes made from PR Review &amp; Monitoring always still notify, per the toggles above.
                          </small>
                        </span>
                      </label>
                    </div>

                    {prNotificationSettingsError && <div className="alert alert-error" role="alert">{prNotificationSettingsError}</div>}
                    {prNotificationSettingsMessage && <div className="alert alert-success" role="status">{prNotificationSettingsMessage}</div>}
                    <div className="form-actions">
                      <button type="submit" className="btn btn-primary" disabled={prNotificationSettingsSaving}>
                        {prNotificationSettingsSaving ? 'Saving...' : 'Save PR Notification Settings'}
                      </button>
                    </div>
                  </form>
                )}
              </section>
              <BacNotificationSettings apiBaseUrl={apiBaseUrl} />
            </div>
          </div>
        )}

        {currentTab === 'profile' && (
          <AccountProfile apiBaseUrl={apiBaseUrl} onSaved={(profile) => setAccountUser(updateStoredUser(profile))} />
        )}

        {currentTab === 'assign-categories' && workflowPrId && (
          <AssignCategories
            key={workflowPrId}
            prId={workflowPrId}
            apiBase={apiBaseUrl}
            onComplete={() => setCurrentTab('supplier-matching')}
            onBack={() => setCurrentTab('pr-monitoring')}
          />
        )}

        {currentTab === 'supplier-matching' && !workflowPrId && (
          <UnmatchedPurchaseRequests
            apiBase={apiBaseUrl}
            onContinue={handleContinueMatching}
          />
        )}

        {currentTab === 'supplier-matching' && workflowPrId && (
          <SupplierMatchingView
            key={`${workflowPrId}-${matchingFocusCategory}`}
            prId={workflowPrId}
            apiBase={apiBaseUrl}
            focusCategory={matchingFocusCategory}
            onBack={() => setCurrentTab('assign-categories')}
          />
        )}

        {currentTab === 'rfq-responses' && <AdminRFQManagement apiBaseUrl={apiBaseUrl} />}
        {/* Old links to the former Manual RFQs page open its tab here. */}
        {currentTab === 'manual-rfqs' && <AdminRFQManagement apiBaseUrl={apiBaseUrl} initialView="manual" />}
        {currentTab === 'audit-trail' && (
          <AuditTrailPage
            apiBaseUrl={apiBaseUrl}
            onDownload={(path, filename, onError) => downloadFile(apiBaseUrl, path, filename, onError)}
          />
        )}

        {currentTab === 'pr-monitoring' && (
          <div className="supplier-section">
            <div className="supplier-header">
              <h1>Purchase Requests</h1>
              <p>Review new requests and assign their PR numbers, then follow each numbered request through vendor matching and RFQs.</p>
            </div>

            <div className="admin-actions" style={{ marginBottom: '16px' }}>
              <button className="btn-sm btn-secondary" onClick={loadPrRecords} disabled={prLoading}>
                <RefreshCw size={14} className={prLoading ? 'spin' : ''} />
                {prLoading ? 'Refreshing...' : 'Refresh'}
              </button>
              <button
                type="button"
                className="btn-sm btn-secondary"
                onClick={handleExportPurchaseRequests}
                disabled={Boolean(exportingPrs)}
              >
                <Download size={14} />
                {exportingPrs === 'purchase_requests.csv' ? 'Exporting...' : 'Export Report'}
              </button>
              <button
                type="button"
                className="btn-sm btn-secondary"
                onClick={handleExportPrAuditTrail}
                disabled={Boolean(exportingPrs)}
                title="Every BAC edit and every post or take-down for the Purchase Requests listed"
              >
                <Download size={14} aria-hidden="true" />
                {exportingPrs === 'pr_audit_trail.csv' ? 'Exporting...' : 'Export Audit Trail'}
              </button>
            </div>

            {prError && (
              <div className="alert alert-error" style={{ marginBottom: '16px' }}>
                <strong>Unable to load PR records.</strong> {prError}
              </div>
            )}
            {exportError && (
              <div className="alert alert-error" style={{ marginBottom: '16px' }}>{exportError}</div>
            )}

            <section className="pr-intake" aria-labelledby="pr-intake-title">
              <div className="pr-intake-head">
                <h2 id="pr-intake-title">Awaiting PR number</h2>
                <p>Requests submitted by End Users. Review each one against the signed form, then assign its PR number.</p>
              </div>
              {unnumberedPrRecords.length === 0 ? (
                <div className="dashboard-empty-state"><CheckCircle size={20} aria-hidden="true" /><span>No Purchase Requests are awaiting a PR number.</span></div>
              ) : (
                <ul className="pr-intake-list">
                  {unnumberedPrRecords.map((pr) => (
                    <li className="pr-intake-row" key={pr.id}>
                      <span className="pr-intake-id">#{pr.id}</span>
                      <span className="pr-intake-main">
                        <strong>{pr.office_section || 'Office not specified'}</strong>
                        <span>{pr.entity_name || 'Unnamed entity'}{pr.purpose ? `, ${pr.purpose}` : ''}</span>
                        {pr.signatures_to_verify?.length > 0 && (
                          <span className="pr-intake-flag">
                            <AlertTriangle size={13} aria-hidden="true" />
                            {`Verify signatures: ${pr.signatures_to_verify.join(', ')}`}
                          </span>
                        )}
                      </span>
                      <span className="pr-intake-total">{formatPeso(pr.grand_total ?? 0)}</span>
                      <span className={`status-badge ${getPrStatusMeta(pr.status).className}`}>{getPrStatusMeta(pr.status).label}</span>
                      <span className="pr-intake-actions">
                        <button type="button" className="btn-sm btn-primary pr-review-btn" onClick={() => handleEditPr(pr)}>
                          <Pencil size={14} aria-hidden="true" />
                          Review PR
                        </button>
                        <button
                          type="button"
                          className="btn-sm btn-danger pr-queue-delete-btn"
                          title="Delete Purchase Request"
                          onClick={() => requestPrDelete(pr.id)}
                          disabled={prDeletingId === pr.id}
                        >
                          <Trash2 size={14} aria-hidden="true" />
                          {prDeletingId === pr.id ? 'Deleting...' : 'Delete'}
                        </button>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="pr-monitor-section" aria-labelledby="pr-monitor-heading">
            <h2 id="pr-monitor-heading" className="pr-monitor-title">Numbered Purchase Requests</h2>
            <TableToolbar table={prMonitorTable} searchLabel="Search numbered PRs" searchPlaceholder="PR number, entity, office or category" noun="Purchase Request">
              <div className="data-toolbar-field">
                <label htmlFor="pr-status-filter">Status</label>
                <select id="pr-status-filter" value={prStatusFilter} onChange={(event) => { setPrStatusFilter(event.target.value); prMonitorTable.resetPage() }}>
                  <option value="all">All statuses</option>
                  {prStatusOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                </select>
              </div>
              <DateRangeFields
                label="Created"
                value={prDateRange}
                onChange={(range) => { setPrDateRange(range); prMonitorTable.resetPage() }}
              />
              <label className="data-toolbar-toggle">
                <input
                  type="checkbox"
                  checked={prShowDeleted}
                  onChange={(event) => { setPrShowDeleted(event.target.checked); prMonitorTable.resetPage() }}
                />
                <span>Show deleted</span>
              </label>
            </TableToolbar>
            <div className="table-scroll">
              <table className="data-table pr-table responsive-table" aria-labelledby="pr-monitor-heading">
                <thead>
                  <tr>
                    <th scope="col" className="col-toggle"><span className="sr-only">Expand</span></th>
                    <SortableHeader table={prMonitorTable} sortKey="pr_no">PR Number</SortableHeader>
                    <SortableHeader table={prMonitorTable} sortKey="office">Office and entity</SortableHeader>
                    <SortableHeader table={prMonitorTable} sortKey="items" className="num">Items</SortableHeader>
                    <SortableHeader table={prMonitorTable} sortKey="total" className="num">Grand Total</SortableHeader>
                    <SortableHeader table={prMonitorTable} sortKey="status">Stage</SortableHeader>
                    <SortableHeader table={prMonitorTable} sortKey="created">Created</SortableHeader>
                    <th scope="col">Next step</th>
                    <th scope="col"><span className="sr-only">Actions</span></th>
                  </tr>
                </thead>
                <tbody>
                  {prLoading && prRecords.length === 0 && (
                    <tr aria-busy="true"><td colSpan={9}><SkeletonRows count={6} /></td></tr>
                  )}

                  {!prLoading && prMonitorTable.total === 0 && (
                    <tr className="table-empty-row">
                      <td colSpan={9}>
                        {numberedPrRecords.length === 0
                          ? 'No numbered Purchase Requests yet. Requests appear here once you assign their PR number above.'
                          : 'No Purchase Requests match your search or status filter.'}
                        {numberedPrRecords.length > 0 && (
                          <>
                            {' '}
                            <button type="button" className="link-like" onClick={() => { prMonitorTable.setQuery(''); setPrStatusFilter('all') }}>Clear filters</button>
                          </>
                        )}
                      </td>
                    </tr>
                  )}

                  {prMonitorTable.rows.map((pr) => {
                    if (pr.is_deleted) {
                      const deletedLabel = pr.pr_no || `PR #${pr.id}`
                      return (
                        <tr key={`deleted-${pr.id}`} className="is-deleted-row">
                          <td className="col-toggle" />
                          <td data-label="PR Number">{pr.pr_no || 'Not numbered'}</td>
                          <td data-label="Office and entity">
                            <span className="cell-primary">{pr.office_section || 'Office not specified'}</span>
                            <span className="cell-secondary">{pr.entity_name || 'N/A'}</span>
                          </td>
                          <td data-label="Items" className="num">{pr.items_count ?? 0}</td>
                          <td data-label="Grand Total" className="num">{formatPeso(pr.grand_total ?? 0)}</td>
                          <td data-label="Stage"><span className="account-state-badge account-state-badge--deleted">Deleted</span></td>
                          <td data-label="Created">{pr.created_at ? new Date(pr.created_at).toLocaleDateString('en-PH', { year: 'numeric', month: 'short', day: 'numeric' }) : 'Not recorded'}</td>
                          <td data-label="Deleted" className="deleted-record-note">
                            {pr.deleted_at ? formatPostingDate(pr.deleted_at) : ''}{pr.deleted_by ? ` by ${pr.deleted_by}` : ''}
                            {pr.delete_reason && <span className="account-state-reason">Reason: {pr.delete_reason}</span>}
                          </td>
                          <td data-label="Actions" className="pr-row-actions">
                            <button type="button" className="icon-action-btn" title="Restore" aria-label={`Restore ${deletedLabel}`} onClick={() => { setPrRestoreError(''); setPrRestoreTarget(pr) }}>
                              <RotateCcw size={15} aria-hidden="true" />
                            </button>
                            <button type="button" className="icon-action-btn" title="History" aria-label={`History of ${deletedLabel}`} onClick={() => setPrHistory(pr)}>
                              <History size={15} aria-hidden="true" />
                            </button>
                          </td>
                        </tr>
                      )
                    }
                    const isEditing = Boolean(editingStatusById[pr.id])
                    const statusMeta = getPrStatusMeta(pr.status)
                    const prLabel = pr.pr_no || `PR #${pr.id}`
                    const rowBusy = prSavingId === pr.id || prDeletingId === pr.id
                    const position = prPipelinePosition(pr)
                    const expanded = expandedPrId === pr.id
                    const detailId = `pr-detail-${pr.id}`
                    return (
                      <React.Fragment key={pr.id}>
                        <tr className={expanded ? 'is-expanded' : undefined}>
                          <td className="col-toggle">
                            <button
                              type="button"
                              className="row-toggle"
                              aria-expanded={expanded}
                              aria-controls={expanded ? detailId : undefined}
                              aria-label={`${expanded ? 'Hide' : 'Show'} progress of ${prLabel}`}
                              onClick={() => setExpandedPrId(expanded ? null : pr.id)}
                            >
                              <ChevronRight size={16} aria-hidden="true" />
                            </button>
                          </td>
                          <td data-label="PR Number">
                            <button type="button" className="record-link" title="View Purchase Request" onClick={() => handleViewPr(pr)}>
                              {pr.pr_no || 'N/A'}
                            </button>
                          </td>
                          <td data-label="Office and entity">
                            <span className="cell-primary">{pr.office_section || 'Office not specified'}</span>
                            <span className="cell-secondary">{pr.entity_name || 'N/A'}</span>
                          </td>
                          <td data-label="Items" className="num">{pr.items_count ?? 0}</td>
                          <td data-label="Grand Total" className="num">{formatPeso(pr.grand_total ?? 0)}</td>
                          <td data-label="Stage">
                            {!isEditing ? (
                              <span className="pl-mini-wrap">
                                <span className="stage-badges">
                                  {pr.progress && pr.status !== 'uploaded'
                                    ? <span className={`status-badge ${progressTone(pr.progress.overall_status)}`}>{pr.progress.overall_label}</span>
                                    : <span className={`status-badge ${statusMeta.className}`}>{statusMeta.label}</span>}
                                  {pr.is_posted && <span className="status-badge tone-success pr-posted-badge" title={`Posted ${formatPostingRecord(pr)}`}>Posted</span>}
                                </span>
                                <PipelineMini position={position} />
                              </span>
                            ) : (
                              <select
                                value={pendingStatusById[pr.id] || pr.status || 'uploaded'}
                                disabled={rowBusy}
                                onChange={(e) => setPendingStatusById((prev) => ({ ...prev, [pr.id]: e.target.value }))}
                                className="pr-status-select"
                                aria-label={`Status for ${prLabel}`}
                              >
                                {prStatusOptions.map((option) => (
                                  <option key={option.value} value={option.value}>{option.label}</option>
                                ))}
                              </select>
                            )}
                          </td>
                          <td data-label="Created" title={pr.created_at ? new Date(pr.created_at).toLocaleString() : undefined}>{pr.created_at ? new Date(pr.created_at).toLocaleDateString('en-PH', { year: 'numeric', month: 'short', day: 'numeric' }) : 'Not recorded'}</td>
                          <td data-label="Next step">
                            {pr.status !== 'uploaded' && !pr.has_quotation && (
                              <button
                                type="button"
                                className="btn-sm btn-secondary"
                                onClick={() => {
                                  setWorkflowPrId(pr.id)
                                  setMatchingFocusCategory('')
                                  setCurrentTab(pr.category?.trim() ? 'supplier-matching' : 'assign-categories')
                                }}
                              >
                                {pr.category?.trim() ? 'Continue matching' : 'Select categories'}
                              </button>
                            )}
                          </td>
                          <td data-label="Actions" className="pr-row-actions">
                            <button type="button" className="icon-action-btn" title="View" aria-label={`View ${prLabel}`} onClick={() => handleViewPr(pr)}>
                              <Eye size={15} aria-hidden="true" />
                            </button>
                            {!isEditing ? (
                              <button type="button" className="icon-action-btn" title="Open details and change history (locked)" aria-label={`Open details for ${prLabel}`} disabled={rowBusy} onClick={() => handleEditPr(pr)}>
                                <FileText size={15} aria-hidden="true" />
                              </button>
                            ) : (
                              <>
                                <button type="button" className="icon-action-btn" title="Save status" aria-label={`Save status for ${prLabel}`} disabled={rowBusy} onClick={() => handleSaveStatusEdit(pr)}>
                                  <Check size={15} aria-hidden="true" />
                                </button>
                                <button type="button" className="icon-action-btn" title="Cancel status change" aria-label={`Cancel status change for ${prLabel}`} disabled={rowBusy} onClick={() => handleCancelStatusEdit(pr.id)}>
                                  <X size={15} aria-hidden="true" />
                                </button>
                              </>
                            )}
                            {!isEditing && (
                              <button type="button" className="icon-action-btn" title="Edit Status" aria-label={`Edit status of ${prLabel}`} disabled={rowBusy} onClick={() => handleStartStatusEdit(pr)}>
                                <Settings size={15} aria-hidden="true" />
                              </button>
                            )}
                            <button type="button" className="icon-action-btn delete" title={prDeletingId === pr.id ? 'Deleting...' : 'Delete'} aria-label={`Delete ${prLabel}`} disabled={rowBusy} onClick={() => requestPrDelete(pr.id)}>
                              <Trash2 size={15} aria-hidden="true" />
                            </button>
                          </td>
                        </tr>
                        {expanded && (
                          <tr className="row-detail" id={detailId}>
                            <td colSpan={9}>
                              <div className="row-detail-grid">
                                <PipelineLine variant="record" current={position.index} stopped={position.stopped} currentText={position.label} label={`Progress of ${prLabel}`} />
                                <div className="row-detail-facts">
                                  <dl>
                                    <div><dt>Purpose</dt><dd>{pr.purpose || 'No purpose given'}</dd></div>
                                    <div><dt>Category</dt><dd>{pr.category || 'Not categorized yet'}</dd></div>
                                    <div><dt>Public posting</dt><dd>{formatPostingRecord(pr)}</dd></div>
                                    <div><dt>RFQs</dt><dd>{pr.rfq_sent_count ? `${pr.rfq_sent_count} sent, ${pr.rfq_response_count || 0} with a quotation` : 'None sent yet'}</dd></div>
                                  </dl>
                                  <CategoryProgress
                                    progress={pr.progress}
                                    headingLevel={4}
                                    onOpenMatching={(group) => {
                                      setWorkflowPrId(pr.id)
                                      setMatchingFocusCategory(group.category)
                                      setCurrentTab('supplier-matching')
                                    }}
                                  />
                                  <div className="row-detail-actions">
                                    <button type="button" className="btn-sm btn-primary" onClick={() => handleEditPr(pr)}>Open record</button>
                                    <button type="button" className="btn-sm btn-secondary" onClick={() => handleViewPr(pr)}>Quick view</button>
                                    <button type="button" className="btn-sm btn-secondary" onClick={() => setPrHistory(pr)}>
                                      <History size={14} aria-hidden="true" /> History
                                    </button>
                                  </div>
                                </div>
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    )
                  })}
                </tbody>
              </table>
            </div>
            <Pagination table={prMonitorTable} label="Numbered Purchase Requests pages" />
            </section>

            {editingPr && (
              <Modal labelledBy="edit-pr-title" className="modal-content modal-sheet pr-edit-modal" onClose={closeEditPr} dismissible={!editPrSaving}>
                  <div className="modal-header">
                    <div className="pr-sheet-title">
                      <h2 id="edit-pr-title">
                        {editPrLocked
                          ? `Purchase Request ${editPrForm?.pr_no || editingPr.pr_no}`
                          : `Review Purchase Request ${editingPr.pr_no || `#${editingPr.id}`}`}
                      </h2>
                      {editPrLocked && <p className="pr-sheet-meta">Locked, read-only</p>}
                      <EditedBySummary editors={editPrChanges.data.editors} className="pr-sheet-meta pr-edited-by" />
                      <div className="pr-sheet-line">
                        <PipelineLine variant="record" current={editingPosition.index} stopped={editingPosition.stopped} currentText={editingPosition.label} label={`Progress of ${editingPr.pr_no || `PR #${editingPr.id}`}`} />
                      </div>
                      <PRPosting apiBase={apiBaseUrl} prId={editingPr.id} onChange={(posting) => handlePostingChange(editingPr.id, posting)} />
                    </div>
                    <div className="pr-sheet-actions">
                      <ViewChangesButton count={editPrChanges.data.changed_count} onClick={() => setEditPrShowChanges(true)} />
                      <button type="button" className="btn-sm btn-outline" onClick={() => setPrHistory(editingPr)}>
                        <History size={14} aria-hidden="true" /> History
                      </button>
                      {editPrSourceUrl && (
                        <button
                          type="button"
                          className="btn-sm btn-outline"
                          onClick={() => setEditPrDocHidden((hidden) => !hidden)}
                          aria-pressed={!editPrDocHidden}
                        >
                          {editPrDocHidden ? 'Show original document' : 'Hide original document'}
                        </button>
                      )}
                      <button type="button" className="modal-close" onClick={closeEditPr} aria-label="Close Purchase Request review">×</button>
                    </div>
                  </div>
                  {editPrLoading || !editPrForm ? (
                    <div className="modal-body" aria-busy="true"><SkeletonRows count={4} /></div>
                  ) : (
                    <>
                      <div className="modal-body pr-edit-body">
                        <div className={`pr-review-split ${editPrDocHidden ? 'is-doc-hidden' : ''}`}>
                          <aside className="pr-review-preview-pane card">
                            <header className="panel-header">
                              <h3>Original PR Document</h3>
                              {editPrSourceUrl && (
                                <a className="btn-sm btn-secondary" href={editPrSourceUrl} target="_blank" rel="noreferrer">Open document</a>
                              )}
                            </header>
                            {editPrSourceUrl ? (
                              <iframe src={editPrSourceUrl} title="Original Purchase Request document" />
                            ) : (
                              <div className="empty-state pr-review-preview-empty">
                                <p>No original document on file.</p>
                              </div>
                            )}
                          </aside>

                          <div className="pr-upload-grid">
                            <section className="card form-panel">
                              <header className="panel-header">
                                <h3><Search size={18} /> Purchase Request Details</h3>
                              </header>

                              {editPrLocked && (
                                <p className="pr-locked-notice" role="note">
                                  PR No. <strong>{editPrForm.pr_no}</strong> has been assigned, so this Purchase Request is locked and shown read-only.
                                  {editPrChanges.data.changed_count > 0
                                    ? ' Fields marked Edited were changed by the BAC during review; hover or focus the badge to see the original value.'
                                    : ' No details were changed from the original upload.'}
                                </p>
                              )}
                              {editPrChanges.error && (
                                <p className="field-error" role="status">Change history unavailable: {editPrChanges.error}</p>
                              )}

                              {!editPrForm.pr_no && (
                                <div className="pr-review-numbering">
                                  <span className="form-field-label">Assign Final PR Number</span>
                                  <div className="numbering-options">
                                    <label><input type="radio" name="review-pr-numbering" checked={editPrNumberMode === 'automatic'} onChange={() => setEditPrNumberMode('automatic')} /> Automatic</label>
                                    <label><input type="radio" name="review-pr-numbering" checked={editPrNumberMode === 'custom'} onChange={() => setEditPrNumberMode('custom')} /> Custom</label>
                                  </div>
                                  {editPrNumberMode === 'automatic' ? (
                                    <div className="pr-review-number-preview">
                                      <span>Next available number</span>
                                      <small>Will be assigned when you click "Assign PR Number" below.</small>
                                    </div>
                                  ) : (
                                    <div className="pr-review-custom-number">
                                      <label htmlFor="review-custom-pr-number">Custom PR Number</label>
                                      <input id="review-custom-pr-number" value={editPrCustomNumber} ref={editPrCustomNumberRef} onChange={(event) => setEditPrCustomNumber(event.target.value)} placeholder="e.g. 2026-09-001" />
                                      <small>Must match the PR number format configured in PR Numbering settings.</small>
                                    </div>
                                  )}
                                </div>
                              )}

                              <div className="floating-grid">
                                {editPrForm.pr_no && (
                                  <FieldShell id="edit-pr-no" label="Assigned PR Number" value={editPrForm.pr_no} readOnly full />
                                )}
                                {[
                                  { field: 'entity_name', id: 'edit-entity-name', label: editPrLocked ? 'Entity Name' : 'Entity Name *', full: true },
                                  { field: 'fund_cluster', id: 'edit-fund-cluster', label: 'Fund Cluster' },
                                  { field: 'office_section', id: 'edit-office-section', label: 'Office / Section' },
                                  { field: 'responsibility_center_code', id: 'edit-rc-code', label: 'Responsibility Center Code', full: true },
                                  { field: 'date', id: 'edit-date', label: 'Date', type: 'date' },
                                  { field: 'purpose', id: 'edit-purpose', label: 'Purpose', full: true, isTextarea: true },
                                ].map(({ field, id, label, full, type, isTextarea }) => (
                                  <FieldValue key={field} change={editPrChangeMap[prChangeKey(null, field)]} full={full}>
                                    <FieldShell
                                      id={id}
                                      label={label}
                                      type={type}
                                      value={editPrForm[field]}
                                      onChange={(value) => setEditPrForm((prev) => ({ ...prev, [field]: value }))}
                                      full={full}
                                      isTextarea={isTextarea}
                                      readOnly={editPrLocked}
                                    />
                                  </FieldValue>
                                ))}
                              </div>

                              <div className="signature-grid">
                                {[
                                  ['requested_by', 'Requested By'],
                                  ['funds_available_by', 'Funds Available'],
                                  ['approved_by', 'Approved By'],
                                  ['twg_verified_by', 'Technical Working Group'],
                                ].map(([field, title]) => (
                                  <FieldValue key={field} change={editPrChangeMap[prChangeKey(null, field)]}>
                                    <SignatureBlock
                                      title={title}
                                      nameKey={field}
                                      fields={editPrForm}
                                      onFieldChange={(key, value) => setEditPrForm((prev) => ({ ...prev, [key]: value }))}
                                      signatureState={editPrSignatureValidation?.signatories?.[ADMIN_SIGNATORY_DETECTOR_KEY[field]] || null}
                                      readOnly={editPrLocked}
                                    />
                                  </FieldValue>
                                ))}
                              </div>

                              <SignatureValidationPanel
                                validation={editPrSignatureValidation}
                                onRecheck={handleRecheckEditPrSignatures}
                                rechecking={editPrSignatureChecking}
                                hasDocument={Boolean(editPrSourceFilename)}
                                confirmations={editPrSignatureConfirmations}
                                bacVerifications={editPrLocked ? undefined : editPrSignatureVerifications}
                                onBacVerificationChange={editPrLocked ? undefined : handleEditPrSignatureVerification}
                              />

                              <div className="requested-items-block">
                                <div className="items-header">
                                  <h4>Requested Items</h4>
                                  {!editPrLocked && (
                                    <div className="items-header-actions">
                                      <button
                                        type="button"
                                        className="btn btn-secondary"
                                        onClick={() => setEditPrForm((prev) => ({ ...prev, items: [...prev.items, { stock_property_no: '', unit: '', item_description: '', quantity: 0, unit_cost: 0, category: '' }] }))}
                                      >
                                        <Plus size={16} />
                                        Add Item
                                      </button>
                                    </div>
                                  )}
                                </div>

                                <div className="table-shell" tabIndex={0} role="region" aria-label="Requested items">
                                  <table className="enterprise-table items-table requested-items-table">
                                    <thead>
                                      <tr>
                                        <th style={{ width: '48px' }}>Item No.</th>
                                        <th style={{ width: '130px' }}>Stock/Property No.</th>
                                        <th className="requested-item-unit-cell" style={{ width: '100px' }}>Unit</th>
                                        <th className="requested-item-description-cell">Description</th>
                                        <th style={{ width: '80px' }}>Qty</th>
                                        <th style={{ width: '120px' }}>Unit Cost</th>
                                        <th style={{ width: '120px' }}>Total</th>
                                        <th style={{ width: '160px' }}>Category</th>
                                        {!editPrLocked && <th style={{ width: '56px' }}>Actions</th>}
                                      </tr>
                                    </thead>
                                    <tbody>
                                      {editPrForm.items.length > 0 ? editPrForm.items.map((item, index) => {
                                        const qty = parseFloat(item.quantity) || 0
                                        const unitCost = parseFloat(item.unit_cost) || 0
                                        const total = (qty * unitCost).toFixed(2)
                                        const updateItem = (patch) => setEditPrForm((prev) => ({
                                          ...prev,
                                          items: prev.items.map((current, itemIndex) => itemIndex === index ? { ...current, ...patch } : current),
                                        }))
                                        const itemChange = (field) => (item.id ? editPrChangeMap[prChangeKey(item.id, field)] : null)
                                        const addedInReview = Boolean(item.id) && editPrAddedItemIds.has(item.id)
                                        return (
                                          <tr key={item.id ? `item-${item.id}` : `${editingPr.id}-new-${index}`} className={addedInReview ? 'is-added-item' : undefined}>
                                            <td>
                                              {index + 1}
                                              {addedInReview && <span className="item-added-badge" title="Added by the BAC during review (not in the original upload)">Added</span>}
                                            </td>
                                            <td>
                                              <FieldValue inline change={itemChange('stock_property_no')}>
                                                <input aria-label={`Item ${index + 1} stock number`} value={item.stock_property_no} readOnly={editPrLocked} onChange={(event) => updateItem({ stock_property_no: event.target.value })} />
                                              </FieldValue>
                                            </td>
                                            <td className="requested-item-unit-cell">
                                              <FieldValue inline change={itemChange('unit')}>
                                                <input aria-label={`Item ${index + 1} unit`} value={item.unit} readOnly={editPrLocked} onChange={(event) => updateItem({ unit: event.target.value })} />
                                              </FieldValue>
                                            </td>
                                            <td className="requested-item-description-cell">
                                              <FieldValue inline change={itemChange('item_description')}>
                                                <AutoGrowTextarea
                                                  value={item.item_description}
                                                  onChange={(event) => updateItem({ item_description: event.target.value })}
                                                  className="requested-item-description"
                                                  aria-label={`Item ${index + 1} description`}
                                                  readOnly={editPrLocked}
                                                />
                                              </FieldValue>
                                            </td>
                                            <td>
                                              <FieldValue inline change={itemChange('quantity')}>
                                                <input aria-label={`Item ${index + 1} quantity`} type="number" min="0" step="0.01" value={item.quantity} readOnly={editPrLocked} onChange={(event) => updateItem({ quantity: event.target.value })} />
                                              </FieldValue>
                                            </td>
                                            <td>
                                              <FieldValue inline change={itemChange('unit_cost')}>
                                                <input aria-label={`Item ${index + 1} unit cost`} type="number" min="0" step="0.01" value={item.unit_cost} readOnly={editPrLocked} onChange={(event) => updateItem({ unit_cost: event.target.value })} />
                                              </FieldValue>
                                            </td>
                                            <td>{total}</td>
                                            <td>
                                              <input aria-label={`Item ${index + 1} category`} value={item.category} readOnly={editPrLocked} onChange={(event) => updateItem({ category: event.target.value })} />
                                            </td>
                                            {!editPrLocked && (
                                              <td>
                                                <button
                                                  type="button"
                                                  className="icon-action-btn delete-icon-btn"
                                                  aria-label={`Remove item ${index + 1}`}
                                                  onClick={() => setEditPrForm((prev) => ({ ...prev, items: prev.items.filter((_, itemIndex) => itemIndex !== index) }))}
                                                >
                                                  <Trash2 size={15} />
                                                </button>
                                              </td>
                                            )}
                                          </tr>
                                        )
                                      }) : (
                                        <tr>
                                          <td colSpan={editPrLocked ? 8 : 9}>
                                            <div className="table-empty-state">
                                              <p>No line items yet.</p>
                                            </div>
                                          </td>
                                        </tr>
                                      )}
                                    </tbody>
                                  </table>
                                </div>
                              </div>
                            </section>
                          </div>
                        </div>
                      </div>
                      {editPrLocked ? (
                        <div className="modal-actions">
                          <button type="button" className="btn btn-secondary" onClick={closeEditPr}>Close</button>
                        </div>
                      ) : (
                      <div className="modal-actions">
                        <div className="pr-edit-reason">
                          <label htmlFor="edit-pr-reason">Reason for edits{editPrDirty ? ' *' : ''}</label>
                          <textarea
                            id="edit-pr-reason"
                            rows={1}
                            value={editPrReason}
                            onChange={(event) => setEditPrReason(event.target.value)}
                            placeholder="e.g. Quantity misread from the scanned document"
                            aria-invalid={editPrReasonMissing || undefined}
                            aria-describedby="edit-pr-reason-help"
                          />
                          <small id="edit-pr-reason-help">
                            {editPrDirty
                              ? 'Required. Saved with every change in this PR\'s change history.'
                              : 'Required when you change any detail. Saved with each change in the change history.'}
                          </small>
                        </div>
                        <button type="button" className="btn btn-outline" onClick={closeEditPr} disabled={editPrSaving}>Cancel</button>
                        <button type="button" className="btn btn-secondary" onClick={() => handleSavePrEdit(false)} disabled={editPrSaving || !editPrForm.entity_name.trim() || editPrReasonMissing}>{editPrSaving ? 'Saving...' : 'Save Corrections'}</button>
                        {!editPrForm.pr_no && (
                          <button
                            type="button"
                            className="btn btn-primary"
                            onClick={async () => {
                              const numberText = editPrNumberMode === 'custom'
                                ? `custom number ${editPrCustomNumber.trim() || '(blank)'}`
                                : 'the next available number from PR Numbering'
                              const confirmed = await confirm({
                                title: 'Assign the official PR number?',
                                message: `This saves your corrections and assigns ${numberText}.`,
                                consequence: 'PR numbers are permanent. Once assigned, the request moves into PR monitoring, its details are locked from further edits, and the number cannot be changed or reused.',
                                confirmLabel: 'Assign PR Number',
                              })
                              if (confirmed) handleSavePrEdit(true)
                            }}
                            disabled={editPrSaving || !editPrForm.entity_name.trim() || editPrReasonMissing || !editPrSignaturesVerified}
                            title={editPrSignaturesVerified ? undefined : 'Verify the required signatures in Signature Validation first.'}
                          >
                            {editPrSaving ? 'Assigning...' : 'Assign PR Number'}
                          </button>
                        )}
                        {!editPrForm.pr_no && (editPrSignatureError || !editPrSignaturesVerified) && (
                          <p className="field-error" role="status" style={{ flexBasis: '100%', justifyContent: 'flex-end' }}>
                            {editPrSignatureError || 'Verify the required signatures in Signature Validation before assigning the PR number.'}
                          </p>
                        )}
                        {!editPrForm.entity_name.trim() && (
                          <p className="field-error" role="status" style={{ flexBasis: '100%', justifyContent: 'flex-end' }}>
                            Enter the Entity Name to save this Purchase Request.
                          </p>
                        )}
                      </div>
                      )}
                    </>
                  )}
              </Modal>
            )}
            {editingPr && editPrShowChanges && (
              <ChangeHistoryModal
                data={editPrChanges.data}
                prLabel={editPrForm?.pr_no || editingPr.pr_no || `#${editingPr.id}`}
                onClose={() => setEditPrShowChanges(false)}
              />
            )}
            {editingPr && editPrSaveError && (
              <Modal
                role="alertdialog"
                labelledBy="edit-pr-save-error-title"
                describedBy="edit-pr-save-error-body"
                onClose={dismissEditPrSaveError}
                className="modal-content confirm-dialog tone-danger"
              >
                <div className="modal-header">
                  <h3 id="edit-pr-save-error-title">{editPrSaveError.title}</h3>
                </div>
                <div className="modal-body" id="edit-pr-save-error-body">
                  <p className="confirm-consequence">
                    <AlertTriangle size={16} aria-hidden="true" />
                    <span>{editPrSaveError.message}</span>
                  </p>
                  <p>
                    {editPrNumberMode === 'custom'
                      ? 'Nothing was saved. Enter a different custom PR number, or switch to Automatic, then try again.'
                      : 'Nothing was saved. Your corrections are still in the form, so you can try again.'}
                  </p>
                </div>
                <div className="modal-actions">
                  <button type="button" className="btn btn-primary" onClick={dismissEditPrSaveError} autoFocus>
                    {editPrNumberMode === 'custom' ? 'Change PR number' : 'Back to review'}
                  </button>
                </div>
              </Modal>
            )}

            {matchedSupplierCards.length > 0 && (
            <div className="admin-checklist matched-suppliers-panel">
              <h3>Matched vendors</h3>
              <p className="supplier-subtext">
                Review matched vendor suggestions and confirm assignment per Purchase Request.
              </p>

              <div className="supplier-match-grid">
                {matchedSupplierCards.map((card) => {
                  const supplier = card.supplier || {}
                  const companyName = supplier.company_name || supplier.name || 'Unnamed Vendor'
                  const category = supplier.category || supplier.industry || 'General'
                  const contact = supplier.contact_person || supplier.contact || 'N/A'
                  const email = supplier.email || 'N/A'
                  const address = supplier.address || 'N/A'
                  const verified = Boolean(supplier.verified || supplier.is_verified)
                  const score = Number(supplier.match_percentage ?? supplier.score ?? 0)

                  return (
                    <article key={card.id} className="supplier-match-card">
                      <div className="supplier-match-head">
                        <h4>{companyName}</h4>
                        <span className={`status-badge ${verified ? 'tone-success' : 'status-review'}`}>
                          {verified ? 'Verified' : 'Pending'}
                        </span>
                      </div>
                      <div className="supplier-match-meta">PR: {card.prNo}</div>
                      <div className="supplier-match-body">
                        <div><strong>Category:</strong> {category}</div>
                        <div><strong>Contact:</strong> {contact}</div>
                        <div><strong>Email:</strong> {email}</div>
                        <div><strong>Address:</strong> {address}</div>
                      </div>
                      <div className="supplier-match-foot">
                        <span className="match-pill">Match: {Number.isFinite(score) ? `${score.toFixed(0)}%` : '0%'}</span>
                        <button className="btn-sm btn-primary" onClick={() => handleSelectMatchedSupplier(card)}>Select</button>
                      </div>
                    </article>
                  )
                })}

              </div>
            </div>
            )}
          </div>
        )}
        {prDeleteConfirmId && (
          <ReasonDialog
            title="Delete Purchase Request"
            tone="danger"
            confirmLabel="Delete Purchase Request"
            busy={Boolean(prDeletingId)}
            error={prDeleteError}
            consequence="The request is hidden from lists, matching, reports and public posting, with any draft RFQs. Nothing is erased: its items, document and history stay, and it can be restored. A PR with RFQs already sent cannot be deleted."
            onConfirm={(reason) => handlePrDelete(prDeleteConfirmId, reason)}
            onCancel={() => setPrDeleteConfirmId(null)}
          >
            <p>Delete Purchase Request <strong>{prRecords.find((row) => row.id === prDeleteConfirmId)?.pr_no || `#${prDeleteConfirmId}`}</strong>?</p>
          </ReasonDialog>
        )}
        {prRestoreTarget && (
          <ReasonDialog
            title="Restore Purchase Request"
            tone="primary"
            confirmLabel="Restore Purchase Request"
            reasonOptional
            busy={prRestoreBusy}
            error={prRestoreError}
            consequence="The request returns to the lists with its draft RFQs. If it was posted, it is posted again."
            onConfirm={(reason) => handlePrRestore(prRestoreTarget, reason)}
            onCancel={() => setPrRestoreTarget(null)}
          >
            <p>Restore <strong>{prRestoreTarget.pr_no || `PR #${prRestoreTarget.id}`}</strong>, deleted because: {prRestoreTarget.delete_reason || 'no reason recorded'}?</p>
          </ReasonDialog>
        )}
        {prHistory && (
          <RecordHistoryModal
            apiBaseUrl={apiBaseUrl}
            entityType="purchase_request"
            entityId={prHistory.id}
            title={`History of ${prHistory.pr_no || `PR #${prHistory.id}`}`}
            onClose={() => setPrHistory(null)}
          />
        )}
        {supplierDeleteConfirm && (
          <ReasonDialog
            title="Delete vendor"
            tone="danger"
            confirmLabel="Delete vendor"
            busy={Boolean(supplierDeletingId)}
            error={supplierDeleteError}
            consequence="The vendor is hidden from lists, matching and RFQs, and its logins can no longer sign in. Nothing is erased: its documents, RFQs and quotations stay, and it can be restored. A vendor with RFQs still awaiting a response cannot be deleted; deactivate it instead."
            onConfirm={(reason) => handleDeleteSupplier(supplierDeleteConfirm.id, reason)}
            onCancel={() => setSupplierDeleteConfirm(null)}
          >
            <p>Delete <strong>{supplierDeleteConfirm.companyName}</strong>?</p>
          </ReasonDialog>
        )}
        {supplierStatusAction && (
          <ReasonDialog
            title={{ deactivate: 'Deactivate vendor', reactivate: 'Reactivate vendor', restore: 'Restore vendor' }[supplierStatusAction.mode]}
            tone={supplierStatusAction.mode === 'deactivate' ? 'danger' : 'primary'}
            confirmLabel={{ deactivate: 'Deactivate vendor', reactivate: 'Reactivate vendor', restore: 'Restore vendor' }[supplierStatusAction.mode]}
            reasonOptional={supplierStatusAction.mode === 'restore'}
            busy={supplierStatusBusy}
            error={supplierStatusError}
            consequence={{
              deactivate: 'The vendor stays listed with all its history, but it is signed out, cannot sign in, is not matched to Purchase Requests and cannot be sent RFQs.',
              reactivate: 'The vendor can sign in again and, if approved with verified documents, is matched and can receive RFQs.',
              restore: 'The vendor returns to the list, with any draft RFQs hidden when it was deleted.',
            }[supplierStatusAction.mode]}
            onConfirm={(reason) => handleSupplierStatusAction(supplierStatusAction.supplier, supplierStatusAction.mode, reason)}
            onCancel={() => setSupplierStatusAction(null)}
          >
            <p>
              {{ deactivate: 'Deactivate', reactivate: 'Reactivate', restore: 'Restore' }[supplierStatusAction.mode]}{' '}
              <strong>{supplierStatusAction.supplier.company_name}</strong>?
            </p>
          </ReasonDialog>
        )}
        {supplierHistory && (
          <RecordHistoryModal
            apiBaseUrl={apiBaseUrl}
            entityType="supplier"
            entityId={supplierHistory.id}
            title={`History of ${supplierHistory.company_name}`}
            onClose={() => setSupplierHistory(null)}
          />
        )}
        {buyerStatusAction && (
          <ReasonDialog
            title={buyerStatusAction.mode === 'deactivate' ? 'Deactivate End User account' : 'Reactivate End User account'}
            tone={buyerStatusAction.mode === 'deactivate' ? 'danger' : 'primary'}
            confirmLabel={buyerStatusAction.mode === 'deactivate' ? 'Deactivate account' : 'Reactivate account'}
            busy={Boolean(buyerAccountActionId)}
            error={buyerStatusError}
            consequence={buyerStatusAction.mode === 'deactivate'
              ? 'They are signed out and cannot sign in until reactivated. Their Purchase Requests and history stay as they are.'
              : 'They can sign in again with their existing password.'}
            onConfirm={(reason) => handleBuyerAccountStatus(buyerStatusAction.account, buyerStatusAction.mode, reason)}
            onCancel={() => setBuyerStatusAction(null)}
          >
            <p>
              {buyerStatusAction.mode === 'deactivate' ? 'Deactivate' : 'Reactivate'} the account for{' '}
              <strong>{buyerStatusAction.account.full_name || buyerStatusAction.account.username}</strong>?
            </p>
          </ReasonDialog>
        )}
        {buyerHistoryAccount && (
          <RecordHistoryModal
            apiBaseUrl={apiBaseUrl}
            entityType="user"
            entityId={buyerHistoryAccount.id}
            title={`History of ${buyerHistoryAccount.username}`}
            onClose={() => setBuyerHistoryAccount(null)}
          />
        )}
        {viewingPr && (
          <Modal labelledBy="view-pr-title" onClose={() => setViewingPr(null)} className="modal-content delete-confirm-modal">
            <div className="modal-header">
              <h3 id="view-pr-title">Purchase Request {viewingPr.pr_no || `#${viewingPr.id}`}</h3>
              <button type="button" className="modal-close" onClick={() => setViewingPr(null)} aria-label="Close">×</button>
            </div>
            <div className="modal-body">
              <p className="record-status">
                Current status <span className={`status-badge ${getPrStatusMeta(viewingPr.status).className}`}>{getPrStatusMeta(viewingPr.status).label}</span>
              </p>
              <div className="pr-sheet-line pr-quick-line">
                <PipelineLine variant="record" current={viewingPosition.index} stopped={viewingPosition.stopped} currentText={viewingPosition.label} label={`Progress of ${viewingPr.pr_no || `PR #${viewingPr.id}`}`} />
              </div>
              <dl className="buyer-status-facts">
                <div><dt>Entity</dt><dd>{viewingPr.entity_name || 'N/A'}</dd></div>
                <div><dt>Office</dt><dd>{viewingPr.office_section || 'N/A'}</dd></div>
                <div><dt>Items</dt><dd>{viewingPr.items_count ?? 0}</dd></div>
                <div><dt>Grand total</dt><dd>{formatPeso(viewingPr.grand_total)}</dd></div>
                <div><dt>Created</dt><dd>{viewingPr.created_at ? new Date(viewingPr.created_at).toLocaleString() : 'N/A'}</dd></div>
                <div><dt>Public posting</dt><dd>{formatPostingRecord(viewingPr)}</dd></div>
              </dl>
            </div>
            <div className="modal-actions">
              <button type="button" className="btn btn-secondary" onClick={() => setViewingPr(null)}>Close</button>
              <button type="button" className="btn btn-primary" onClick={() => { const pr = viewingPr; setViewingPr(null); setCurrentTab('pr-monitoring'); handleEditPr(pr) }}>{viewingPr.pr_no ? 'Open Details' : 'Open Review'}</button>
            </div>
          </Modal>
        )}
        {confirmDialog}
        </ErrorBoundary>
      </div>
      {reviewAction && (() => {
        const decision = SUPPLIER_DECISION_COPY[reviewAction.nextStatus] || SUPPLIER_DECISION_COPY.Approved
        // Remarks explain a rejection or what to resubmit; an approval needs
        // none (and approving clears any earlier remarks).
        const remarksRequired = reviewAction.nextStatus !== 'Approved'
        const remarksMissing = remarksRequired && Boolean(supplierError) && !reviewRemarks.trim()
        return (
          <Modal
            role="alertdialog"
            labelledBy="review-action-title"
            describedBy="review-action-consequence"
            overlayClassName="supplier-preview-overlay"
            className="supplier-review-modal"
            onClose={() => setReviewAction(null)}
            dismissible={!supplierActioningId}
          >
            <div className="supplier-preview-header">
              <div>
                <h3 className="supplier-panel-title" id="review-action-title">{decision.title}</h3>
                <div className="supplier-subtext">{reviewAction.companyName}</div>
              </div>
              <button className="icon-action-btn" type="button" onClick={() => setReviewAction(null)} disabled={Boolean(supplierActioningId)} aria-label="Close"><X size={14} aria-hidden="true" /></button>
            </div>
            <p className="confirm-consequence" id="review-action-consequence">
              <AlertCircle size={16} aria-hidden="true" />
              <span>{decision.consequence}</span>
            </p>
            {remarksRequired && (
              <>
                <label className="supplier-review-label" htmlFor="review-action-remarks">
                  Review Remarks<span className="required-mark" aria-hidden="true"> *</span>
                </label>
                <p className="field-hint" id="review-action-remarks-hint">Required. The vendor sees these remarks in their profile.</p>
                <textarea
                  id="review-action-remarks"
                  className="supplier-review-textarea"
                  value={reviewRemarks}
                  onChange={(event) => setReviewRemarks(event.target.value)}
                  placeholder="Enter review remarks"
                  required
                  aria-invalid={remarksMissing || undefined}
                  aria-describedby={`review-action-remarks-hint${remarksMissing ? ' review-action-error' : ''}`}
                  autoFocus
                />
              </>
            )}
            {supplierError && <div className="alert alert-error" id="review-action-error" role="alert" style={{ marginTop: 12 }}>{supplierError}</div>}
            <div className="form-actions">
              <button type="button" className="btn-secondary" onClick={() => setReviewAction(null)} disabled={Boolean(supplierActioningId)}>Cancel</button>
              <button type="button" className={reviewAction.nextStatus === 'Rejected' ? 'btn-danger' : 'btn-primary'} onClick={() => executeReviewDecision(reviewAction.supplierId, reviewAction.nextStatus, reviewAction.actionName)} disabled={Boolean(supplierActioningId)}>{supplierActioningId ? 'Saving...' : decision.confirmLabel}</button>
            </div>
          </Modal>
        )
      })()}
    </div>
  )
}

const Register = () => {
  const apiBaseUrl = import.meta.env.VITE_API_BASE_URL || 'http://127.0.0.1:8000'
  const [formData, setFormData] = React.useState({
    companyName: '',
    businessType: '',
    legalEntity: '',
    registrationNumber: '',
    dateEstablished: '',
    businessAddress: '',
    tin: '',
    philgepsNumber: '',
    contactName: '',
    contactTitle: '',
    contactEmail: '',
    username: '',
    password: '',
    confirmPassword: '',
    contactPhone: '',
    altContactName: '',
    altContactEmail: '',
    authorizedRepName: '',
    authorizedRepTitle: '',
    authorizedRepEmail: '',
    authorizedRepPhone: '',
    industryCategory: '',
    productServiceLines: '',
    supplierCategory: '',
    ownershipClassification: '',
    preferentialEligibility: '',
    businessPermitIssue: '',
    businessPermitExpiry: '',
    birIssueDate: '',
    birExpiryDate: '',
    philgepsExpiry: '',
  })

  const [uploads, setUploads] = React.useState({
    dtiCertificate: null,
    secRegistration: null,
    cdaRegistration: null,
    businessPermit: null,
    bir2303: null,
    taxClearance: null,
    philgepsCertificate: null,
  })

  const [message, setMessage] = React.useState('')

  const handleChange = (e) => {
    const { name, value } = e.target
    setFormData(prev => ({ ...prev, [name]: value }))
  }

  const handleFileChange = (e) => {
    const { name, files } = e.target
    setUploads(prev => ({ ...prev, [name]: files[0] || null }))
  }

  const handleSubmit = async (e) => {
    e.preventDefault()

    const requiredFields = [
      'companyName',
      'businessType',
      'legalEntity',
      'registrationNumber',
      'businessAddress',
      'contactName',
      'contactTitle',
      'contactEmail',
      'username',
      'password',
      'confirmPassword',
      'contactPhone',
      'productServiceLines',
      'tin',
      'philgepsNumber',
    ]
    const missingFields = requiredFields.filter(field => !formData[field]?.trim())
    if (missingFields.length) {
      setMessage(`Please complete required fields: ${missingFields.join(', ')}`)
      return
    }

    if (!uploads.businessPermit || !uploads.bir2303 || !uploads.taxClearance || !uploads.philgepsCertificate) {
      setMessage('Please upload all required documents before submitting registration.')
      return
    }

    if (formData.password.length < 8) {
      setMessage('Password must be at least 8 characters long.')
      return
    }

    if (formData.password !== formData.confirmPassword) {
      setMessage('Passwords do not match.')
      return
    }

    const registrationDocRequired = {
      SoleProprietorship: 'dtiCertificate',
      Corporation: 'secRegistration',
      Partnership: 'secRegistration',
      Cooperative: 'cdaRegistration',
    }
    const docKey = registrationDocRequired[formData.legalEntity]
    if (docKey && !uploads[docKey]) {
      setMessage(`Please upload the required ${docKey.replace(/([A-Z])/g, ' $1')} for the selected legal entity.`)
      return
    }

    const submissionBusinessType = {
      SoleProprietorship: 'Sole Proprietorship',
      Corporation: 'Corporation',
      Partnership: 'Partnership',
      Cooperative: 'Cooperative',
    }[formData.legalEntity] || formData.businessType || 'Sole Proprietorship'

    const payload = new FormData()
    payload.append('companyName', formData.companyName.trim())
    payload.append('businessType', submissionBusinessType)
    payload.append('businessAddress', formData.businessAddress.trim())
    payload.append('tin', formData.tin.trim())
    payload.append('contactPerson', formData.contactName.trim())
    payload.append('contactNumber', formData.contactPhone.trim())
    payload.append('email', formData.contactEmail.trim())
    payload.append('username', formData.username.trim())
    payload.append('password', formData.password)
    payload.append('confirmPassword', formData.confirmPassword)
    payload.append('productsServices', formData.productServiceLines.trim())
    payload.append('categories', 'General')
    payload.append('legalEntity', formData.legalEntity)

    const fileMap = {
      bir2303: 'bir_registration',
      taxClearance: 'tax_clearance',
      philgepsCertificate: 'philgeps_registration',
      dtiCertificate: 'dti_registration',
      secRegistration: 'sec_registration',
      cdaRegistration: 'cda_registration',
    }

    Object.entries(fileMap).forEach(([sourceKey, targetKey]) => {
      const file = uploads[sourceKey]
      if (file) {
        payload.append(targetKey, file, file.name)
      }
    })

    const permitFile = uploads.businessPermit
    if (permitFile) {
      payload.append('mayor_permit', permitFile, permitFile.name)
      payload.append('business_permit', permitFile, permitFile.name)
    }

    try {
      const response = await apiFetch(`${apiBaseUrl.replace(/\/$/, '')}/api/suppliers/register`, {
        method: 'POST',
        body: payload,
      })

      const data = await response.json().catch(() => ({}))
      if (!response.ok) {
        const details = Array.isArray(data?.errors) && data.errors.length
          ? data.errors.join(' ')
          : data?.message || 'Failed to submit vendor registration.'
        throw new Error(details)
      }

      setMessage(data?.message || 'Registration submitted successfully. BAC review is now pending.')
    } catch (error) {
      console.error(error)
      setMessage(error?.message || 'Failed to submit vendor registration.')
    }
  }

  const fileLabel = (file) => file ? file.name : 'No file selected'

  return (
    <div className="page-content">
      <h1>Vendor Registration</h1>
      <p>Submit your vendor profile and required BAC documents for registration and approval.</p>

      <form className="register-form" onSubmit={handleSubmit} style={{display:'grid',gap:24}}>
        <div className="form-columns">
          <section className="section-block">
            <h2>Vendor Information</h2>
            <div className="form-field">
              <input name="companyName" type="text" value={formData.companyName} onChange={handleChange} placeholder="Company / Vendor Name" required />
            </div>
            <div className="form-field">
              <input name="businessType" type="text" value={formData.businessType} onChange={handleChange} placeholder="Business Type (e.g. Goods, Services)" required />
            </div>
            <div className="form-field">
              <select name="legalEntity" value={formData.legalEntity} onChange={handleChange} required>
                <option value="">Legal Entity Type</option>
                <option value="SoleProprietorship">Sole Proprietorship</option>
                <option value="Corporation">Corporation</option>
                <option value="Partnership">Partnership</option>
                <option value="Cooperative">Cooperative</option>
              </select>
            </div>
            <div className="form-field">
              <input name="registrationNumber" type="text" value={formData.registrationNumber} onChange={handleChange} placeholder="Business Registration Number" required />
            </div>
            <div className="form-field">
              <input name="businessAddress" type="text" value={formData.businessAddress} onChange={handleChange} placeholder="Business Address" required />
            </div>
            <div className="form-field">
              <textarea
                name="productServiceLines"
                aria-label="Products / Services (one per line)"
                aria-describedby="register-products-hint"
                value={formData.productServiceLines}
                onChange={handleChange}
                placeholder={'Products / Services, one per line\nToner cartridges\nSSD'}
                rows={5}
                required
              />
              <span className="helper-text" id="register-products-hint">One per line, e.g., Toner cartridges, SSD, keyboards, IT repair.</span>
            </div>
          </section>

          <section className="section-block">
            <h2>Contact Information</h2>
            <div className="form-field">
              <input name="contactName" type="text" value={formData.contactName} onChange={handleChange} placeholder="Primary Contact Name" required />
            </div>
            <div className="form-field">
              <input name="contactTitle" type="text" value={formData.contactTitle} onChange={handleChange} placeholder="Primary Contact Title" required />
            </div>
            <div className="form-field">
              <input name="contactEmail" type="email" value={formData.contactEmail} onChange={handleChange} placeholder="Primary Contact Email" required />
            </div>
            <div className="form-field">
              <input name="contactPhone" type="tel" value={formData.contactPhone} onChange={handleChange} placeholder="Primary Contact Phone" required />
            </div>
            <div className="form-field">
              <input name="altContactName" type="text" value={formData.altContactName} onChange={handleChange} placeholder="Alternate Contact Name" />
            </div>
            <div className="form-field">
              <input name="altContactEmail" type="email" value={formData.altContactEmail} onChange={handleChange} placeholder="Alternate Contact Email" />
            </div>
            <div className="form-field">
              <input name="authorizedRepName" type="text" value={formData.authorizedRepName} onChange={handleChange} placeholder="Authorized Representative Name" />
            </div>
            <div className="form-field">
              <input name="authorizedRepTitle" type="text" value={formData.authorizedRepTitle} onChange={handleChange} placeholder="Authorized Representative Title" />
            </div>
            <div className="form-field">
              <input name="authorizedRepEmail" type="email" value={formData.authorizedRepEmail} onChange={handleChange} placeholder="Authorized Representative Email" />
            </div>
            <div className="form-field">
              <input name="authorizedRepPhone" type="tel" value={formData.authorizedRepPhone} onChange={handleChange} placeholder="Authorized Representative Phone" />
            </div>
          </section>
        </div>

        <div className="form-columns">
          <section className="section-block">
            <h2>Vendor Account</h2>
            <div className="form-field">
              <input name="username" type="text" value={formData.username} onChange={handleChange} placeholder="Desired Username" required />
            </div>
            <div className="form-field">
              <input name="password" type="password" value={formData.password} onChange={handleChange} placeholder="Desired Password" required />
            </div>
            <div className="form-field">
              <input name="confirmPassword" type="password" value={formData.confirmPassword} onChange={handleChange} placeholder="Confirm Password" required />
            </div>
          </section>

          <section className="section-block">
            <h2>Business and Compliance Details</h2>
            <div className="form-field">
              <label>Tax Identification Number (TIN)</label>
              <input name="tin" type="text" value={formData.tin} onChange={handleChange} placeholder="Enter TIN" required />
            </div>
            <div className="form-field">
              <label>PhilGEPS Registration Number</label>
              <input name="philgepsNumber" type="text" value={formData.philgepsNumber} onChange={handleChange} placeholder="Enter PhilGEPS number" required />
            </div>
          </section>
        </div>

        <section className="section-block">
          <h2>Document Uploads</h2>
          <p>Upload required documents for vendor registration. Each document file should be PDF, JPG, or PNG.</p>

          <div className="form-columns">
            <div className="form-field">
              <label>Business Registration Documents</label>
              <input type="file" name="dtiCertificate" onChange={handleFileChange} accept=".pdf,.jpg,.jpeg,.png" />
              <small>{fileLabel(uploads.dtiCertificate)}</small>
            </div>
            <div className="form-field">
              <label>Mayor's / Business Permit</label>
              <input type="file" name="businessPermit" onChange={handleFileChange} accept=".pdf,.jpg,.jpeg,.png" />
              <small>{fileLabel(uploads.businessPermit)}</small>
            </div>

            <div className="form-field">
              <input type="file" name="secRegistration" onChange={handleFileChange} accept=".pdf,.jpg,.jpeg,.png" />
              <small>{fileLabel(uploads.secRegistration)}</small>
            </div>
            <div className="form-field">
              <label>BIR Requirements</label>
              <input type="file" name="bir2303" onChange={handleFileChange} accept=".pdf,.jpg,.jpeg,.png" />
              <small>{fileLabel(uploads.bir2303)}</small>
            </div>

            <div className="form-field">
              <input type="file" name="cdaRegistration" onChange={handleFileChange} accept=".pdf,.jpg,.jpeg,.png" />
              <small>{fileLabel(uploads.cdaRegistration)}</small>
            </div>
            <div className="form-field">
              <input type="file" name="taxClearance" onChange={handleFileChange} accept=".pdf,.jpg,.jpeg,.png" />
              <small>{fileLabel(uploads.taxClearance)}</small>
            </div>

            <div className="form-field">
              <label>PhilGEPS Certificate</label>
              <input type="file" name="philgepsCertificate" onChange={handleFileChange} accept=".pdf,.jpg,.jpeg,.png" />
              <small>{fileLabel(uploads.philgepsCertificate)}</small>
            </div>
          </div>
        </section>

        <section className="section-block">
          <h2>Submission Summary</h2>
          <div className="status-summary" style={{display:'grid',gap:10}}>
            <div><strong>Document Verification:</strong> All uploaded documents will be verified by BAC staff after submission.</div>
            <div><strong>Expiration Tracking:</strong> Permit and certificate expiry dates are recorded for renewal reminders.</div>
            <div><strong>Approval Workflow:</strong> BAC administrators will review, approve, or reject documents and will provide comments.</div>
          </div>
        </section>

        <div className="form-actions" style={{display:'flex',gap:10,flexWrap:'wrap'}}>
          <button type="submit" className="btn-login">Submit Registration</button>
        </div>
        {message && <div className="form-message" style={{color:'var(--danger)',fontWeight:600}}>{message}</div>}
      </form>
    </div>
  )
}

const END_USER_TAB_LABELS = {
  dashboard: 'Dashboard',
  submit: 'Submit a PR',
  'live-status': 'Live Status',
  completed: 'Completed PRs',
  profile: 'My profile',
}

// Stages grouped by who has the PR, for the End User dashboard figures.
const END_USER_STAGE_GROUPS = {
  withBac: new Set(['submitted', 'under_review']),
  outForQuotation: new Set(['supplier_matching', 'rfq_sent', 'supplier_response']),
}

const Buyer = () => {
  const navigate = useNavigate()
  const [user, setUser] = React.useState(() => getStoredUser())
  const apiBaseUrl = import.meta.env.VITE_API_BASE_URL || 'http://127.0.0.1:8000'
  const [currentTab, setCurrentTab] = React.useState('dashboard')
  const [navCollapsed, setNavCollapsed] = React.useState(false)
  const buyerStorageKey = `buyer_pr_ids_${user?.username || 'current'}`
  const [submittedPrIds, setSubmittedPrIds] = React.useState(() => {
    try {
      return JSON.parse(localStorage.getItem(buyerStorageKey) || '[]')
    } catch {
      return []
    }
  })

  // Confirmation banner only for a submission made during this visit.
  const [justSubmitted, setJustSubmitted] = React.useState(false)

  // The End User's own Purchase Requests, shared by the dashboard and Live
  // Status so both read the same records from one request.
  const username = user?.username || ''
  const [records, setRecords] = React.useState([])
  const [recordsLoading, setRecordsLoading] = React.useState(false)
  const [recordsLoaded, setRecordsLoaded] = React.useState(false)
  const [recordsError, setRecordsError] = React.useState('')

  const loadRecords = React.useCallback(async () => {
    if (!username) return
    setRecordsLoading(true)
    setRecordsError('')
    try {
      const response = await apiFetch(
        `${apiBaseUrl.replace(/\/$/, '')}/api/pr/list/?submitted_by=${encodeURIComponent(username)}&t=${Date.now()}`,
        { cache: 'no-store' },
      )
      if (!response.ok) throw new Error('Unable to load your Purchase Requests')
      const databaseRecords = await response.json()
      setRecords(Array.isArray(databaseRecords) ? databaseRecords : [])
    } catch (loadError) {
      setRecordsError(loadError?.message || 'Unable to load Purchase Request status')
    } finally {
      setRecordsLoading(false)
      setRecordsLoaded(true)
    }
  }, [apiBaseUrl, username])

  React.useEffect(() => {
    // loadRecords() is also the 30s poll, so it sets its own loading state.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadRecords()
    const refreshTimer = window.setInterval(loadRecords, 30000)
    return () => window.clearInterval(refreshTimer)
  }, [loadRecords])

  const handlePrSubmitted = (prId) => {
    setJustSubmitted(true)
    setSubmittedPrIds((current) => {
      const next = [prId, ...current.filter((id) => id !== prId)].slice(0, 10)
      localStorage.setItem(buyerStorageKey, JSON.stringify(next))
      return next
    })
    loadRecords()
  }

  const handleLogout = () => {
    apiFetch(`${apiBaseUrl}/api/logout/`, { method: 'POST' }).catch(() => {})
    authStore.clear()
    navigate('/login')
  }

  const displayName = accountDisplayName(user, 'End User')
  // Live Status follows PRs still in progress; completed ones have their own tab.
  const completedRecords = records.filter((record) => buyerStageFor(record) === 'completed')
  const activeRecords = records.filter((record) => buyerStageFor(record) !== 'completed')
  const stageCounts = records.reduce((counts, record) => {
    const stage = buyerStageFor(record)
    if (END_USER_STAGE_GROUPS.withBac.has(stage)) counts.withBac += 1
    else if (END_USER_STAGE_GROUPS.outForQuotation.has(stage)) counts.outForQuotation += 1
    else if (stage === 'completed') counts.completed += 1
    return counts
  }, { withBac: 0, outForQuotation: 0, completed: 0 })

  // The dashboard headline says where the End User's requests are.
  const plural = (n, one, many) => (n === 1 ? one : many)
  let enduserHeadline = 'You have no Purchase Requests yet.'
  if (stageCounts.outForQuotation > 0) {
    enduserHeadline = `${stageCounts.outForQuotation} of your requests ${plural(stageCounts.outForQuotation, 'is', 'are')} out for quotation.`
  } else if (stageCounts.withBac > 0) {
    enduserHeadline = `${stageCounts.withBac} of your requests ${plural(stageCounts.withBac, 'is', 'are')} with the BAC.`
  } else if (records.length > 0) {
    enduserHeadline = `${stageCounts.completed} of ${records.length} requests completed.`
  }

  return (
    <div className={`admin-layout ${navCollapsed ? 'collapsed-nav' : ''}`}>
      <Sidebar
        portalLabel="End user portal"
        activeId={currentTab}
        onSelect={setCurrentTab}
        navCollapsed={navCollapsed}
        onToggleNav={() => setNavCollapsed((v) => !v)}
        userPrimary={displayName}
        userSecondary={user?.email || ''}
        onLogout={handleLogout}
        groups={[
          { section: 'Overview', items: [
            { id: 'dashboard', label: END_USER_TAB_LABELS.dashboard, icon: LayoutDashboard },
          ] },
          { section: 'Purchase Requests', items: [
            { id: 'submit', label: END_USER_TAB_LABELS.submit, icon: FileUp },
            { id: 'live-status', label: END_USER_TAB_LABELS['live-status'], icon: TrendingUp },
            { id: 'completed', label: END_USER_TAB_LABELS.completed, icon: CheckCircle },
          ] },
          { section: 'Account', items: [
            { id: 'profile', label: END_USER_TAB_LABELS.profile, icon: CircleUser },
          ] },
        ]}
      />

      <div className="admin-content">
        {currentTab !== 'dashboard' && (
          <Breadcrumbs items={[{ label: 'End user portal', onClick: () => setCurrentTab('dashboard') }, { label: END_USER_TAB_LABELS[currentTab] }]} />
        )}
        <ErrorBoundary resetKey={currentTab}>
        {currentTab === 'dashboard' && (
          <div className="supplier-section enduser-dashboard">
            <header className="portal-head">
              <div className="portal-head-text">
                <p className="portal-head-name">{displayName}</p>
                <h1 className="portal-headline">{enduserHeadline}</h1>
                <p className="portal-head-lede">Your Purchase Requests with the BAC Secretariat, from submission to vendor quotation.</p>
              </div>
              <div className="portal-head-action">
                <button type="button" className="btn btn-primary" onClick={() => setCurrentTab('submit')}>
                  <FileUp size={16} aria-hidden="true" />
                  Submit a Purchase Request
                </button>
              </div>
            </header>

            {recordsError && (
              <div className="alert alert-error" role="alert">
                {recordsError}.{' '}
                <button type="button" className="link-like" onClick={loadRecords}>Try again</button>
              </div>
            )}

            {!recordsLoaded && recordsLoading ? (
              <ul className="kpi-grid" aria-busy="true" aria-label="Key figures loading">
                {Array.from({ length: 4 }, (_, index) => <li key={index} className="kpi-tile"><SkeletonRows count={2} /></li>)}
              </ul>
            ) : (
              <ul className="kpi-grid" aria-label="Key figures">
                <KpiTile icon={ClipboardList} label="Submitted" value={records.length} unit={pluralUnit(records.length, 'PR')} zeroHint="Nothing submitted yet." hint="All your Purchase Requests" />
                <KpiTile icon={Clock} label="With the BAC" value={stageCounts.withBac} unit={pluralUnit(stageCounts.withBac, 'PR')} zeroHint="None waiting on the BAC." hint="Received or under review" />
                <KpiTile icon={Send} label="Out for quotation" value={stageCounts.outForQuotation} unit={pluralUnit(stageCounts.outForQuotation, 'PR')} zeroHint="None with vendors yet." hint="Matched, RFQ sent or quoted" />
                <KpiTile icon={CheckCircle} label="Completed" value={stageCounts.completed} unit={pluralUnit(stageCounts.completed, 'PR')} zeroHint="None completed yet." hint="Procurement finished" />
              </ul>
            )}

            <section className="dash-panel" aria-labelledby="enduser-recent-title">
              <header className="dash-panel-header">
                <h2 id="enduser-recent-title">Recent Purchase Requests</h2>
                {records.length > 0 && (
                  <button type="button" className="btn-sm btn-secondary" onClick={() => setCurrentTab('live-status')}>Open Live Status</button>
                )}
              </header>
              {!recordsLoaded && recordsLoading ? (
                <div className="dash-panel-body"><SkeletonRows count={3} /></div>
              ) : records.length === 0 ? (
                <div className="dashboard-empty-state">
                  <ClipboardList size={18} aria-hidden="true" />
                  <span>
                    You haven&apos;t submitted a Purchase Request yet.{' '}
                    <button type="button" className="link-like" onClick={() => setCurrentTab('submit')}>Submit your first PR</button>
                  </span>
                </div>
              ) : (
                <table className="data-table dash-table responsive-table">
                  <thead>
                    <tr>
                      <th scope="col">PR No.</th>
                      <th scope="col">Purpose</th>
                      <th scope="col">Submitted</th>
                      <th scope="col" className="num">Total</th>
                      <th scope="col">Stage</th>
                    </tr>
                  </thead>
                  <tbody>
                    {records.slice(0, 5).map((record) => {
                      const stage = buyerStageFor(record)
                      return (
                        <tr key={record.id}>
                          <td data-label="PR No." className="cell-strong">{record.pr_no || 'Awaiting PR number'}</td>
                          <td data-label="Purpose" className="cell-purpose">{record.purpose || record.office_section || 'No purpose recorded'}</td>
                          <td data-label="Submitted" className="cell-date">{buyerLongDate(record.created_at)}</td>
                          <td data-label="Total" className="num">{buyerPeso(record.grand_total)}</td>
                          <td data-label="Stage">
                            <span className="pl-mini-wrap">
                              <span className={`status-badge ${buyerStatusBadgeClass(stage)}`}>{record.display_status || BUYER_STAGE_LABELS[stage]}</span>
                              <PipelineMini position={prPipelinePosition(record)} />
                            </span>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              )}
            </section>
          </div>
        )}

        {currentTab === 'submit' && (
          <div className="supplier-section">
            <div className="supplier-header">
              <h1>Submit a Purchase Request</h1>
              <p>Upload your signed PR form. The BAC Secretariat reviews it, assigns the PR number and continues it to vendor matching. Follow its progress in Live Status.</p>
            </div>

            <section className="buyer-pr-upload-section">
              {justSubmitted && (
                <div className="alert alert-success" role="status">
                  Purchase Request submitted for BAC review. Follow its progress in Live Status.
                </div>
              )}
              <DragDropUpload reviewOnly submittedBy={username} onSaved={handlePrSubmitted} />
            </section>
          </div>
        )}

        {currentTab === 'profile' && (
          <AccountProfile apiBaseUrl={apiBaseUrl} onSaved={(profile) => setUser(updateStoredUser(profile))} />
        )}

        {currentTab === 'live-status' && (
          <div className="supplier-section">
            <BuyerPRStatusViewer
              hasHistory={submittedPrIds.length > 0 || Boolean(username)}
              records={activeRecords}
              loading={recordsLoading}
              error={recordsError}
              onRefresh={loadRecords}
              emptyTitle={completedRecords.length > 0 ? 'No Purchase Requests in progress' : 'No Purchase Requests yet'}
              emptyText={completedRecords.length > 0
                ? 'Every Purchase Request you submitted is completed. See them under Completed PRs.'
                : 'Submitted Purchase Requests will appear here with their live procurement status.'}
            />
          </div>
        )}

        {currentTab === 'completed' && (
          <div className="supplier-section">
            <BuyerPRStatusViewer
              hasHistory={submittedPrIds.length > 0 || Boolean(username)}
              records={completedRecords}
              loading={recordsLoading}
              error={recordsError}
              onRefresh={loadRecords}
              title="Completed PRs"
              intro="Purchase Requests that have finished the procurement workflow."
              listTitle="Completed Purchase Requests"
              emptyTitle="No completed Purchase Requests yet"
              emptyText="A Purchase Request moves here from Live Status once its procurement is completed."
              openFirst={false}
            />
          </div>
        )}
        </ErrorBoundary>
      </div>
    </div>
  )
}

const BUYER_PR_STAGES = [
  { key: 'submitted', label: 'Submitted' },
  { key: 'under_review', label: 'Under BAC Review' },
  { key: 'supplier_matching', label: 'Vendor Matching' },
  { key: 'rfq_sent', label: 'RFQ Sent' },
  { key: 'supplier_response', label: 'Vendor Response' },
  { key: 'completed', label: 'Completed' },
]

const buyerPeso = (value) => {
  const numeric = Number(value ?? 0)
  return `₱${(Number.isFinite(numeric) ? numeric : 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

const buyerLongDate = (value) => {
  if (!value) return ''
  const parsed = new Date(value)
  return Number.isNaN(parsed.getTime())
    ? ''
    : parsed.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' })
}

const buyerStatusBadgeClass = (stage) => {
  if (stage === 'rejected') return 'tone-danger'
  if (stage === 'completed') return 'tone-success'
  if (stage === 'supplier_matching' || stage === 'rfq_sent' || stage === 'supplier_response') return 'tone-progress'
  if (stage === 'submitted') return 'tone-neutral'
  return 'status-review'
}

const BUYER_STAGE_LABELS = {
  submitted: 'Submitted',
  under_review: 'Under BAC Review',
  supplier_matching: 'Vendor Matching',
  rfq_sent: 'RFQ Sent',
  supplier_response: 'Vendor Response',
  completed: 'Completed',
  rejected: 'Rejected',
}

// The backend (pr_list) is the source of truth via display_stage. This is only a
// fallback so the timeline still advances if that field is momentarily absent
// (e.g. the API server has not picked up the new response shape yet).
const buyerStageFor = (record) => {
  if (record.display_stage) return record.display_stage
  const status = record.status
  if (status === 'rejected') return 'rejected'
  if (status === 'approved') return 'completed'
  if ((record.rfq_response_count ?? 0) > 0) return 'supplier_response'
  if ((record.rfq_sent_count ?? 0) > 0) return 'rfq_sent'
  if (status === 'matched') return 'supplier_matching'
  if (status === 'in_review') return 'under_review'
  return 'submitted'
}

// A reached step shows its recorded date, or a muted "Date not recorded";
// steps not reached yet show none. Dates are never made up.
const TimelineDate = ({ at }) => (at
  ? <span className="buyer-timeline-time">{buyerLongDate(at)}</span>
  : <span className="buyer-timeline-time is-missing">Date not recorded</span>)

const BuyerPRTimeline = ({ record }) => {
  const stage = buyerStageFor(record)
  const progress = record.progress
  const timestamps = progress?.step_dates || record.stage_timestamps || {}

  if (stage === 'rejected') {
    const nodes = [
      { label: 'Submitted', state: 'done', at: timestamps.submitted },
      { label: 'Under BAC Review', state: 'done', at: timestamps.under_review },
      { label: 'Rejected', state: 'rejected', at: timestamps.rejected },
    ]
    return (
      <ol className="buyer-timeline" aria-label="Purchase Request progress">
        {nodes.map((node) => (
          <li key={node.label} className={`buyer-timeline-node is-${node.state}`}>
            <span className="buyer-timeline-marker" aria-hidden="true">{node.state === 'rejected' ? <X size={12} /> : <Check size={12} />}</span>
            <div className="buyer-timeline-body">
              <span className="buyer-timeline-label">{node.label}</span>
              <TimelineDate at={node.at} />
            </div>
          </li>
        ))}
      </ol>
    )
  }

  const currentIndex = Math.max(0, BUYER_PR_STAGES.findIndex((item) => item.key === stage))
  return (
    <ol className="buyer-timeline" aria-label="Purchase Request progress">
      {BUYER_PR_STAGES.map((item, index) => {
        const state = index < currentIndex ? 'done' : index === currentIndex ? 'current' : 'upcoming'
        const at = timestamps[item.key]
        // Reached by some category groups but not all (multi-category PRs).
        const partial = state === 'upcoming' ? partialReach(progress, item.key) : ''
        return (
          <li key={item.key} className={`buyer-timeline-node is-${state}`}>
            <span className="buyer-timeline-marker" aria-hidden="true">
              {state === 'done' ? <Check size={12} /> : state === 'current' ? <CircleDot size={12} /> : <Circle size={12} />}
            </span>
            <div className="buyer-timeline-body">
              <span className="buyer-timeline-label">{item.label}</span>
              {partial && <span className="buyer-timeline-partial">{partial}</span>}
              {(state === 'done' || state === 'current') && <TimelineDate at={at} />}
            </div>
          </li>
        )
      })}
    </ol>
  )
}

// Each PR is a collapsible record: the header row (number, office, status,
// submitted date, total) is the toggle, and the facts, timeline and details
// sit in the body. The most recent PR starts open.
const BuyerPRStatusCard = ({ record, defaultOpen = false }) => {
  const [open, setOpen] = React.useState(defaultOpen)
  const [showDetails, setShowDetails] = React.useState(false)
  const [showChanges, setShowChanges] = React.useState(false)
  // Corrections the BAC made to this PR during review (loaded with the details).
  const prChanges = usePrChanges(import.meta.env.VITE_API_BASE_URL || 'http://127.0.0.1:8000', record.id, { enabled: showDetails })
  const bodyId = React.useId()
  const stage = buyerStageFor(record)
  // With several categories the label says how far some got ("· RFQ sent for 1 of 2 categories").
  const statusLabel = record.progress?.overall_label || record.display_status || BUYER_STAGE_LABELS[stage] || 'Submitted'
  const submittedOn = buyerLongDate(record.created_at)

  return (
    <article className={`buyer-status-record ${open ? 'is-open' : 'is-collapsed'}`}>
      <button
        type="button"
        className="buyer-status-record-head buyer-status-toggle"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        aria-controls={bodyId}
      >
        <span className="buyer-status-record-title">
          <strong>{record.pr_no || `Reference #${record.id}`}</strong>
          <span>{record.entity_name || 'Purchase Request'}</span>
          <span className="buyer-status-record-meta">
            {submittedOn ? `Submitted ${submittedOn}` : 'Submitted'} · {buyerPeso(record.grand_total)}
          </span>
        </span>
        <span className="buyer-status-record-aside">
          <span className={`status-badge ${buyerStatusBadgeClass(stage)}`}>{statusLabel}</span>
          <ChevronDown size={18} className="buyer-status-chevron" aria-hidden="true" />
        </span>
      </button>

      <div id={bodyId} className="buyer-status-record-body" hidden={!open}>
      <dl className="buyer-status-facts">
        <div>
          <dt>PR Number</dt>
          <dd>
            {record.pr_no
              ? <strong className="buyer-pr-number">{record.pr_no}</strong>
              : <span className="buyer-pr-pending">Awaiting BAC assignment</span>}
          </dd>
        </div>
        {!record.pr_no && (
          <div><dt>Reference</dt><dd>#{record.id}</dd></div>
        )}
        <div><dt>Requesting Office</dt><dd>{record.office_section || record.entity_name || '—'}</dd></div>
        {record.date && <div><dt>PR Date</dt><dd>{buyerLongDate(record.date)}</dd></div>}
        <div><dt>Submitted</dt><dd>{buyerLongDate(record.created_at) || '—'}</dd></div>
        <div><dt>Total</dt><dd>{buyerPeso(record.grand_total)}</dd></div>
        <div>
          <dt>Original Document</dt>
          <dd>
            {record.source_file_url
              ? <a href={record.source_file_url} target="_blank" rel="noreferrer">View submitted document</a>
              : '—'}
          </dd>
        </div>
      </dl>

      <div className="buyer-status-current">
        <span className="buyer-status-current-kicker">Current Status</span>
        <span className="buyer-status-current-value">{statusLabel}</span>
        {record.status_description && <p>{record.status_description}</p>}
      </div>

      <BuyerPRTimeline record={record} />
      {stage !== 'rejected' && <CategoryProgress progress={record.progress} />}

      <div className="form-actions">
        <button type="button" className="btn-sm btn-secondary" onClick={() => setShowDetails((open) => !open)} aria-expanded={showDetails}>
          {showDetails ? 'Hide Details' : 'View Details'}
        </button>
      </div>

      {showDetails && (
        <div className="buyer-status-details">
          <div className="buyer-status-facts" style={{ border: 'none', padding: 0, margin: 0 }}>
            <div><dt>Requested By</dt><dd>{record.requested_by || '—'}</dd></div>
            <div><dt>Category</dt><dd>{record.category || 'Not yet assigned'}</dd></div>
            <div><dt>Line Items</dt><dd>{record.items_count ?? 0}</dd></div>
            <div><dt>RFQs Issued</dt><dd>{record.rfq_sent_count ?? 0}</dd></div>
            <div><dt>Vendor Responses</dt><dd>{record.rfq_response_count ?? 0}</dd></div>
          </div>
          {record.purpose && (
            <div>
              <span className="buyer-status-current-kicker">Purpose</span>
              <p>{record.purpose}</p>
            </div>
          )}
          {prChanges.data.changed_count > 0 && (
            <div className="form-actions" style={{ justifyContent: 'flex-start' }}>
              <span className="supplier-subtext">
                The BAC Secretariat corrected {prChanges.data.changed_count === 1 ? '1 detail' : `${prChanges.data.changed_count} details`} of this request during review.
              </span>
              <ViewChangesButton count={prChanges.data.changed_count} onClick={() => setShowChanges(true)} />
            </div>
          )}
          <EditedBySummary editors={prChanges.data.editors} className="pr-edited-by" />
          <p className="supplier-subtext" style={{ margin: 0 }}>
            Vendor selection and evaluation are handled by the BAC Secretariat and are not shown here.
          </p>
        </div>
      )}
      </div>
      {showChanges && (
        <ChangeHistoryModal
          data={prChanges.data}
          prLabel={record.pr_no || `Reference #${record.id}`}
          onClose={() => setShowChanges(false)}
        />
      )}
    </article>
  )
}

const BuyerPRStatusViewer = ({
  hasHistory,
  records,
  loading,
  error,
  onRefresh,
  title = 'Live Status',
  intro = 'Track each Purchase Request you submitted through the procurement workflow.',
  listTitle = 'My Purchase Requests',
  emptyTitle = 'No Purchase Requests yet',
  emptyText = 'Submitted Purchase Requests will appear here with their live procurement status.',
  openFirst = true,
}) => {
  if (!hasHistory) return null

  return (
    <>
      <div className="supplier-header">
        <h1>{title}</h1>
        <p>{intro}</p>
      </div>
      <section className="buyer-status-viewer dashboard-section">
        <div className="supplier-header">
          <div>
            <span className="section-kicker">Purchase Requests</span>
            <h2>{listTitle}</h2>
          </div>
          <button type="button" className="btn-sm btn-secondary" onClick={onRefresh} disabled={loading}>
            <RefreshCw size={14} className={loading ? 'spin' : ''} />
            {loading ? 'Refreshing...' : 'Refresh'}
          </button>
        </div>
        {error && <div className="alert alert-error">{error}</div>}
        {!error && !loading && records.length === 0 && (
          <div className="empty-state"><ClipboardList size={48} /><h3>{emptyTitle}</h3><p>{emptyText}</p></div>
        )}
        <div className="buyer-status-list">
          {records.map((record, index) => <BuyerPRStatusCard key={record.id} record={record} defaultOpen={openFirst && index === 0} />)}
        </div>
      </section>
    </>
  )
}

const Supplier = () => {
  const navigate = useNavigate()
  const user = React.useMemo(() => getStoredUser(), [])
  const [currentPage, setCurrentPage] = React.useState('dashboard')
  const [navCollapsed, setNavCollapsed] = React.useState(false)
  const apiBaseUrl = import.meta.env.VITE_API_BASE_URL || 'http://127.0.0.1:8000'
  const supplierId = user?.supplier_id || authStore.get('supplier_id')
  const [supplierStatus, setSupplierStatus] = React.useState(
    () => user?.supplier_status || authStore.get('supplier_status') || 'Pending Review',
  )

  // A profile change can send the account back to BAC review (a category
  // change or a document resubmission). Update the portal now, and the
  // stored session so a reload agrees, instead of waiting for the next login.
  const handleStatusChange = (status) => {
    if (!status) return
    setSupplierStatus(status)
    authStore.set('supplier_status', status)
    const stored = getStoredUser()
    if (stored) authStore.set('eProcureUser', JSON.stringify({ ...stored, supplier_status: status }))
  }

  // RFQs still waiting for this supplier's completed RFQ, shown on the RFQs
  // tab like the Admin portal's counts. Re-read on every page change (the
  // Dashboard and RFQs pages report it from the data they already load, so
  // they are skipped here), and set by the RFQs page after an upload.
  const [rfqsAwaiting, setRfqsAwaiting] = React.useState(0)
  const handleDashboardSummary = React.useCallback((data) => {
    setRfqsAwaiting(Number(data?.rfqs_awaiting_response) || 0)
  }, [])
  React.useEffect(() => {
    if (!supplierId || supplierStatus !== 'Approved' || currentPage === 'dashboard' || currentPage === 'rfqs') return undefined
    let cancelled = false
    apiFetch(`${apiBaseUrl}/api/suppliers/${supplierId}/dashboard/`)
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => {
        if (!cancelled && data) setRfqsAwaiting(Number(data.rfqs_awaiting_response) || 0)
      })
      .catch(() => {})
    return () => { cancelled = true }
  }, [apiBaseUrl, supplierId, supplierStatus, currentPage])

  const handleLogout = () => {
    apiFetch(`${apiBaseUrl}/api/logout/`, { method: 'POST' }).catch(() => {})
    authStore.clear()
    navigate('/login')
  }

  const handlePageChange = (page) => {
    setCurrentPage(page)
    window.scrollTo(0, 0)
  }
  // The dashboard's renewal banner opens the profile at its documents.
  const [profileFocus, setProfileFocus] = React.useState('')

  const isApproved = supplierStatus === 'Approved'
  const isCompliance = supplierStatus === 'For Compliance'
  const isPending = supplierStatus === 'Pending Review'
  const isRejected = supplierStatus === 'Rejected'

  if (!supplierId) {
    return (
      <div className="supplier-content-inner">
        <div className="supplier-status-card">
          <h2>Vendor account not linked</h2>
          <p>Your login session is missing a linked vendor profile. Please contact BAC support to restore access.</p>
        </div>
      </div>
    )
  }

  return (
    <div className={`admin-layout ${navCollapsed ? 'collapsed-nav' : ''}`}>
      <SupplierNav 
        currentPage={currentPage} 
        onPageChange={handlePageChange} 
        onLogout={handleLogout}
        navCollapsed={navCollapsed}
        onToggleNav={() => setNavCollapsed((v) => !v)}
        supplierId={supplierId}
        apiBaseUrl={apiBaseUrl}
        procurementLocked={!isApproved}
        rfqsAwaiting={isApproved ? rfqsAwaiting : 0}
      />
      <div className="admin-content">
        {currentPage !== 'dashboard' && (
          <Breadcrumbs items={[{ label: 'Vendor portal', onClick: () => handlePageChange('dashboard') }, { label: SUPPLIER_PAGE_LABELS[currentPage] || currentPage }]} />
        )}
        <ErrorBoundary resetKey={currentPage}>
        {currentPage === 'dashboard' && <SupplierDashboard supplierId={supplierId} apiBaseUrl={apiBaseUrl} supplierStatus={supplierStatus} onSummary={handleDashboardSummary} onOpenProfile={() => { setProfileFocus('documents'); handlePageChange('profile') }} />}
        {currentPage === 'opportunities' && (isApproved ? <ProcurementOpportunities supplierId={supplierId} apiBaseUrl={apiBaseUrl} /> : <SupplierAccessStatus status={supplierStatus} isRejected={isRejected} isCompliance={isCompliance} isPending={isPending} />)}
        {currentPage === 'quotations' && (isApproved ? <MyQuotations supplierId={supplierId} apiBaseUrl={apiBaseUrl} /> : <SupplierAccessStatus status={supplierStatus} isRejected={isRejected} isCompliance={isCompliance} isPending={isPending} />)}
        {currentPage === 'rfqs' && (isApproved ? <SupplierRFQs supplierId={supplierId} apiBaseUrl={apiBaseUrl} onAwaitingCountChange={setRfqsAwaiting} /> :<SupplierAccessStatus status={supplierStatus} isRejected={isRejected} isCompliance={isCompliance} isPending={isPending} />)}
        {currentPage === 'profile' && <CompanyProfile supplierId={supplierId} apiBaseUrl={apiBaseUrl} onStatusChange={handleStatusChange} focus={profileFocus} onFocusDone={() => setProfileFocus('')} />}
        {currentPage === 'notifications' && <SupplierNotifications supplierId={supplierId} apiBaseUrl={apiBaseUrl} />}
        </ErrorBoundary>
      </div>
    </div>
  )
}

const SupplierAccessStatus = ({ status, isRejected, isCompliance, isPending }) => (
  <div className="supplier-content-inner supplier-status-page">
    <div className="supplier-status-card">
      <span className={`status-pill ${isRejected || isCompliance ? 'danger' : isPending ? 'warning' : ''}`}>
        {status}
      </span>
      <h2>{isRejected ? 'Registration was not approved' : isCompliance ? 'Additional documents are required' : 'Your vendor account is still under review'}</h2>
      <p>
        {isRejected
          ? 'Your registration has been rejected. Please contact BAC for guidance on reapplication or document updates.'
          : isCompliance
            ? 'BAC is requesting additional documentation or clarifications before your vendor account can be activated.'
            : 'Your registration is being reviewed by BAC administrators. You will receive updates once the review is complete.'}
      </p>
      <ul>
        <li>Use the dashboard to see your current registration status.</li>
        <li>Review your profile details and uploaded documents.</li>
        <li>Contact BAC if you need to update or resubmit any required information.</li>
      </ul>
    </div>
  </div>
)

// Worded for the supplier reading it. The API's status_label is written for
// the BAC ("Awaiting Supplier Response"), so it is only a fallback here.
const SUPPLIER_RFQ_STATUS_LABELS = {
  draft: 'Draft',
  sent: 'Awaiting Your Quotation',
  quotation_received: 'Quotation Submitted',
  completed: 'Closed',
}

const rfqSupplierStatusLabel = (rfq) => SUPPLIER_RFQ_STATUS_LABELS[rfq?.status] || rfq?.status_label || rfq?.status || 'Unknown'

// "Needs action" order for the supplier: RFQs still awaiting their quotation
// come first, then submitted ones, then closed.
const SUPPLIER_RFQ_STATUS_RANK = { sent: 0, quotation_received: 1, completed: 2, draft: 3 }

const SUPPLIER_RFQ_SORTS = [
  ['received:descending', 'Newest first'],
  ['received:ascending', 'Oldest first'],
  ['status:ascending', 'Awaiting quotation first'],
  ['rfq_no:ascending', 'RFQ No. (A–Z)'],
  ['rfq_no:descending', 'RFQ No. (Z–A)'],
  ['pr_no:ascending', 'PR No. (A–Z)'],
  ['pr_no:descending', 'PR No. (Z–A)'],
]

const SupplierRFQs = ({ supplierId, apiBaseUrl, onAwaitingCountChange }) => {
  const [rfqs, setRfqs] = React.useState([])
  const [selectedRfqId, setSelectedRfqId] = React.useState(null)
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState('')

  // Keep the RFQs tab count in step with this list (e.g. right after an upload).
  React.useEffect(() => {
    if (loading || error) return
    onAwaitingCountChange?.(rfqs.filter((rfq) => rfq.status === 'sent').length)
  }, [rfqs, loading, error, onAwaitingCountChange])

  // Loading starts true, so nothing needs resetting before the request.
  React.useEffect(() => {
    let cancelled = false
    apiFetch(`${apiBaseUrl}/api/suppliers/${supplierId}/rfqs/`)
      .then((response) => {
        if (!response.ok) throw new Error('Unable to load RFQs')
        return response.json()
      })
      .then((data) => {
        if (cancelled) return
        setRfqs(Array.isArray(data.rfqs) ? data.rfqs : [])
        setError('')
      })
      .catch((loadError) => {
        if (!cancelled) setError(loadError.message || 'Unable to load RFQs')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => { cancelled = true }
  }, [apiBaseUrl, supplierId])

  const table = useTableControls(rfqs, {
    search: (rfq) => [rfq.rfq_no, rfq.purchase_request?.pr_no, rfq.purchase_request?.office_section, rfq.purchase_request?.entity_name, rfq.purchase_request?.category],
    sorters: {
      received: (rfq) => rfq.sent_at || rfq.created_at || '',
      status: (rfq) => SUPPLIER_RFQ_STATUS_RANK[rfq.status] ?? 9,
      rfq_no: (rfq) => rfq.rfq_no,
      pr_no: (rfq) => rfq.purchase_request?.pr_no,
    },
    initialSort: { key: 'received', direction: 'descending' },
    pageSize: 10,
  })

  const selectedRfq = rfqs.find((rfq) => rfq.id === selectedRfqId) || null

  if (selectedRfq) {
    return (
      <SupplierRFQDetail
        rfq={selectedRfq}
        supplierId={supplierId}
        apiBaseUrl={apiBaseUrl}
        onBack={() => setSelectedRfqId(null)}
        onChange={(updated) => setRfqs((current) => current.map((item) => item.id === updated.id ? updated : item))}
      />
    )
  }

  return (
    <div className="supplier-content-inner">
      <div className="supplier-header"><h1>Requests for Quotation</h1><p>Download each RFQ, complete and sign it, then upload the completed document.</p></div>
      {error && <div className="alert alert-error">{error}</div>}
      {loading ? <SkeletonRows count={4} /> : rfqs.length === 0 ? <div className="empty-state"><Send size={48} /><h3>No RFQs received</h3><p>New requests for quotation will appear here.</p></div> : (
        <>
        <TableToolbar table={table} searchLabel="Search RFQs" searchPlaceholder="RFQ number, PR number, office or category" noun="RFQ">
          <div className="data-toolbar-field">
            <label htmlFor="supplier-rfq-sort">Sort by</label>
            <select
              id="supplier-rfq-sort"
              value={table.sort ? `${table.sort.key}:${table.sort.direction}` : 'received:descending'}
              onChange={(event) => {
                const [key, direction] = event.target.value.split(':')
                table.setSort({ key, direction })
              }}
            >
              {SUPPLIER_RFQ_SORTS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </div>
        </TableToolbar>
        {table.total === 0 ? (
          <div className="empty-state"><Search size={48} aria-hidden="true" /><h3>No RFQs match your search</h3><p>Try a different RFQ number, PR number or office.</p></div>
        ) : (
        <div className="rfq-supplier-list">
          {table.rows.map((rfq) => {
            const pr = rfq.purchase_request
            const responded = rfq.status === 'quotation_received' || rfq.status === 'completed'
            return (
              <article className="card rfq-supplier-card" key={rfq.id}>
                <div className="rfq-supplier-card-head">
                  <div>
                    <h3>{rfq.rfq_no}</h3>
                    <p className="supplier-subtext">Request for Quotation for PR {pr.pr_no || pr.id}</p>
                  </div>
                  <span className={`status-badge ${responded ? 'tone-success' : 'status-review'}`}>
                    <span className="sr-only">Status: </span>{rfqSupplierStatusLabel(rfq)}
                  </span>
                </div>
                <div className="rfq-supplier-card-body">
                  <div><strong>From:</strong> {pr.office_section || pr.entity_name || 'N/A'}</div>
                  <div><strong>Category:</strong> {pr.category || 'N/A'}</div>
                  {rfq.submitted_at && <div><strong>Submitted:</strong> {new Date(rfq.submitted_at).toLocaleString()}</div>}
                </div>
                <div className="form-actions">
                  <button type="button" className="btn-primary" onClick={() => setSelectedRfqId(rfq.id)} aria-label={`View RFQ ${rfq.rfq_no}`}>View RFQ</button>
                  {rfq.generated_pdf_url && (
                    <a className="btn-secondary" href={rfq.generated_pdf_url} download target="_blank" rel="noreferrer"><Download size={14} /> Download RFQ</a>
                  )}
                </div>
              </article>
            )
          })}
        </div>
        )}
        <Pagination table={table} label="RFQ pages" />
        </>
      )}
    </div>
  )
}

const SupplierRFQDetail = ({ rfq: initialRfq, supplierId, apiBaseUrl, onBack, onChange, backLabel = 'Back to RFQs' }) => {
  const [uploadedRfq, setUploadedRfq] = React.useState(null)
  const [file, setFile] = React.useState(null)
  const [uploading, setUploading] = React.useState(false)
  const [error, setError] = React.useState('')
  const [notice, setNotice] = React.useState('')
  const [replacing, setReplacing] = React.useState(false)

  const rfq = uploadedRfq || initialRfq
  const pr = rfq.purchase_request
  const generatedUrl = rfq.generated_pdf_url || rfq.pdf_url || ''
  const submittedUrl = rfq.submitted_pdf_url || ''
  const hasResponse = Boolean(submittedUrl)
  const responseOpen = rfq.status === 'sent' || rfq.status === 'quotation_received'

  const handleUpload = async () => {
    if (!file) { setError('Choose the completed RFQ PDF first.'); return }
    const check = validateFile(file, UPLOAD_KINDS.COMPLETED_RFQ)
    if (!check.ok) { setError(check.error); return }
    setUploading(true); setError(''); setNotice('')
    try {
      const body = new FormData()
      body.append('file', file)
      const res = await apiFetch(`${apiBaseUrl}/api/suppliers/${supplierId}/rfqs/${rfq.id}/response/`, { method: 'POST', body })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.message || data.error || 'Upload failed. Please try again.')
      setUploadedRfq(data)
      setFile(null)
      setReplacing(false)
      setNotice(data.replaced ? 'Completed RFQ replaced successfully.' : 'Completed RFQ uploaded successfully.')
      if (onChange) onChange(data)
    } catch (uploadError) {
      setError(uploadError.message || 'Upload failed. Please try again.')
    } finally {
      setUploading(false)
    }
  }

  return (
    <div className="supplier-content-inner">
      <button type="button" className="back-link" onClick={onBack}><ChevronLeft size={18} aria-hidden="true" /> {backLabel}</button>
      <div className="supplier-header">
        <h2>Request for Quotation</h2>
        <p>{rfq.rfq_no} · PR {pr.pr_no || pr.id}</p>
      </div>
      <p className="record-status">Current status: <strong>{rfqSupplierStatusLabel(rfq)}</strong></p>
      <ProcurementStepper status={rfq.status} audience="supplier" label={`Your progress on ${rfq.rfq_no}`} />
      {error && <div className="alert alert-error">{error}</div>}
      {notice && <div className="alert alert-success">{notice}</div>}

      <div className="card rfq-review-card">
        <div className="detail-grid">
          <div><strong>RFQ No.: </strong><span>{rfq.rfq_no}</span></div>
          <div><strong>PR No.: </strong><span>{pr.pr_no || `PR-${pr.id}`}</span></div>
          <div><strong>From: </strong><span>{pr.office_section || pr.entity_name || 'N/A'}</span></div>
          <div><strong>Category: </strong><span>{pr.category || 'N/A'}</span></div>
          <div><strong>Status: </strong><span>{rfqSupplierStatusLabel(rfq)}</span></div>
          {rfq.submitted_at && <div><strong>Submitted: </strong><span>{new Date(rfq.submitted_at).toLocaleString()}</span></div>}
        </div>
      </div>

      <div className="card rfq-review-card">
        <h3 id="supplier-rfq-items-heading">Requested Items</h3>
        <div className="opportunity-table-wrapper" tabIndex={0} role="region" aria-labelledby="supplier-rfq-items-heading"><table className="opportunity-table">
          <thead><tr><th>Unit</th><th>Description</th><th>Quantity</th><th>Category</th></tr></thead>
          <tbody>{pr.items.map((item) => <tr key={item.id}><td>{item.unit || 'N/A'}</td><td>{item.item_description || 'N/A'}</td><td>{item.quantity}</td><td>{item.category || 'N/A'}</td></tr>)}</tbody>
        </table></div>
      </div>

      <div className="card rfq-review-card">
        <h3>Generated RFQ Document</h3>
        {generatedUrl ? (
          <>
            <p className="supplier-subtext">This document is generated by the BAC and cannot be edited online. Print it, fill in the vendor fields, and sign it.</p>
            <iframe title="RFQ document" src={generatedUrl} style={{ width: '100%', minHeight: 620, border: '1px solid var(--rule)', borderRadius: 6 }} />
          </>
        ) : (
          <p className="supplier-subtext">The RFQ document is not yet available. Please check back shortly.</p>
        )}
      </div>

      <div className="card rfq-review-card">
        <h3>Completed RFQ Submission</h3>
        <ol className="rfq-workflow-steps">
          <li>
            <div><strong>Download</strong><span>Download the RFQ PDF.</span></div>
            {generatedUrl && <a className="btn-secondary" href={generatedUrl} download target="_blank" rel="noreferrer"><Download size={14} /> Download RFQ PDF</a>}
          </li>
          <li><div><strong>Complete</strong><span>Print the RFQ and fill in the required vendor fields — brand/model, unit prices, total quotation amounts, and contact information.</span></div></li>
          <li><div><strong>Sign</strong><span>Sign the completed document.</span></div></li>
          <li><div><strong>Submit</strong><span>Scan or photograph it as a single PDF and upload it below.</span></div></li>
        </ol>

        {hasResponse && !replacing ? (
          <div className="rfq-response-confirmed">
            <p className="rfq-response-confirmed-title"><CheckCircle size={18} /> Completed RFQ uploaded successfully</p>
            <div className="detail-grid" style={{ margin: '4px 0 10px' }}>
              <div><strong>RFQ No.: </strong><span>{rfq.rfq_no}</span></div>
              <div><strong>PR No.: </strong><span>{pr.pr_no || `PR-${pr.id}`}</span></div>
              <div><strong>Submitted: </strong><span>{rfq.submitted_at ? new Date(rfq.submitted_at).toLocaleString() : '—'}</span></div>
              {rfq.submitted_filename && <div><strong>File: </strong><span>{rfq.submitted_filename}</span></div>}
              <div><strong>Response Status: </strong><span>{rfqSupplierStatusLabel(rfq)}</span></div>
            </div>
            <div className="form-actions">
              <a className="btn-secondary" href={submittedUrl} target="_blank" rel="noreferrer">View Submitted RFQ</a>
              <a className="btn-secondary" href={submittedUrl} download target="_blank" rel="noreferrer">Download Submitted RFQ</a>
              {responseOpen && <button type="button" className="btn-secondary" onClick={() => { setReplacing(true); setNotice('') }}>Replace Submission</button>}
            </div>
          </div>
        ) : responseOpen ? (
          <div className="rfq-upload-area">
            <label className="form-field">
              <span>Upload Completed RFQ — accepted file type: {acceptedTypesLabel(UPLOAD_KINDS.COMPLETED_RFQ)}, max 10 MB</span>
              <input
                type="file"
                accept={acceptAttr(UPLOAD_KINDS.COMPLETED_RFQ)}
                onChange={(event) => {
                  const picked = event.target.files?.[0] || null
                  if (picked) {
                    const check = validateFile(picked, UPLOAD_KINDS.COMPLETED_RFQ)
                    if (!check.ok) { setFile(null); setError(check.error); event.target.value = ''; return }
                  }
                  setFile(picked); setError('')
                }}
              />
            </label>
            {file && <p className="supplier-subtext file-chosen"><Check size={14} aria-hidden="true" /> {file.name} ({fileTypeLabel(file)}, {formatFileSize(file.size)})</p>}
            <div className="form-actions">
              {replacing && <button type="button" className="btn-secondary" onClick={() => { setReplacing(false); setFile(null) }} disabled={uploading}>Cancel</button>}
              <button type="button" className="btn-primary" onClick={handleUpload} disabled={uploading || !file}>{uploading ? 'Uploading...' : 'Upload Completed RFQ'}</button>
            </div>
          </div>
        ) : (
          <p className="supplier-subtext">This RFQ is no longer open for a response.</p>
        )}
      </div>
    </div>
  )
}

const SUPPLIER_PAGE_LABELS = {
  dashboard: 'Dashboard',
  opportunities: 'Opportunities',
  rfqs: 'RFQs',
  quotations: 'Quotations',
  profile: 'Profile',
  notifications: 'Notifications',
}

const SupplierNav = ({ currentPage, onPageChange, onLogout, navCollapsed, onToggleNav, supplierId, apiBaseUrl, procurementLocked, rfqsAwaiting = 0 }) => {
  const [supplierDetails, setSupplierDetails] = React.useState(null)

  React.useEffect(() => {
    if (!supplierId) return

    const fetchSupplierDetails = async () => {
      try {
        const response = await apiFetch(`${apiBaseUrl}/api/suppliers/${supplierId}/profile/`)
        if (!response.ok) return

        const data = await response.json()
        setSupplierDetails(data)
      } catch (error) {
        console.error('Failed to fetch vendor details:', error)
      }
    }

    fetchSupplierDetails()
  }, [supplierId, apiBaseUrl])

  return (
    <Sidebar
      portalLabel="Vendor portal"
      activeId={currentPage}
      onSelect={onPageChange}
      navCollapsed={navCollapsed}
      onToggleNav={onToggleNav}
      userPrimary={supplierDetails?.company_name || 'Vendor Account'}
      userSecondary={supplierDetails?.email || supplierDetails?.contact_email || ''}
      onLogout={onLogout}
      groups={[
        { section: 'Overview', items: [
          { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
        ] },
        { section: 'Procurement', items: [
          { id: 'opportunities', label: 'Opportunities', icon: BriefcaseBusiness },
          { id: 'rfqs', label: 'RFQs', icon: Send, count: rfqsAwaiting },
          { id: 'quotations', label: 'Quotations', icon: FileText },
        ].map((item) => (procurementLocked ? { ...item, locked: true, lockedReason: 'available after BAC approval' } : item)) },
        { section: 'Account', items: [
          { id: 'profile', label: 'Profile', icon: Building2 },
          { id: 'notifications', label: 'Notifications', icon: Bell },
        ] },
      ]}
    />
  )
}

// The supplier dashboard headline: what the account can do right now.
const supplierHeadline = (status, openCount) => {
  if (status === 'For Compliance') return 'The BAC needs more documents from you.'
  if (status === 'Rejected') return 'Your registration was not approved.'
  if (status !== 'Approved') return 'Your registration is with the BAC for review.'
  const open = Number(openCount || 0)
  if (open === 0) return 'No open opportunities match your categories yet.'
  return `${open} open ${open === 1 ? 'opportunity matches' : 'opportunities match'} your categories.`
}

const SupplierDashboard = ({ supplierId, apiBaseUrl, supplierStatus, onSummary, onOpenProfile }) => {
  const [summary, setSummary] = React.useState(null)
  const [opportunities, setOpportunities] = React.useState([])
  const [loading, setLoading] = React.useState(true)
  const [loadError, setLoadError] = React.useState('')
  const [reloadToken, setReloadToken] = React.useState(0)

  React.useEffect(() => {
    const fetchDashboard = async () => {
      try {
        setLoading(true)
        setLoadError('')
        const [summaryRes, opportunitiesRes] = await Promise.all([
          apiFetch(`${apiBaseUrl}/api/suppliers/${supplierId}/dashboard/`),
          apiFetch(`${apiBaseUrl}/api/suppliers/${supplierId}/opportunities/`)
        ])

        if (summaryRes.ok) {
          const data = await summaryRes.json()
          setSummary(data)
          onSummary?.(data)
        } else {
          setLoadError('Your dashboard figures could not be loaded.')
        }

        if (opportunitiesRes.ok) {
          const data = await opportunitiesRes.json()
          setOpportunities((data.opportunities || []).slice(0, 3))
        }
      } catch (error) {
        console.error('Failed to fetch dashboard:', error)
        setLoadError('Unable to reach eProcure to load your dashboard.')
      } finally {
        setLoading(false)
      }
    }

    if (supplierId) fetchDashboard()
    // onSummary only reports the result; it should not trigger a reload.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [supplierId, apiBaseUrl, reloadToken])

  const renewals = summary?.document_renewals || []
  const expiredRequired = renewals.filter((item) => item.code === 'expired' && item.required)
  const renewalHeading = expiredRequired.some((item) => !item.renewal_pending)
    ? 'An expired document is keeping you out of new RFQs'
    : expiredRequired.length > 0
      ? 'Your renewal is with the BAC. Until it is verified, you are left out of new RFQs'
      : renewals.every((item) => item.renewal_pending)
        ? 'Your renewal is with the BAC'
        : 'Renew these documents to keep receiving RFQs'

  if (loading) {
    return (
      <div className="supplier-content-inner" aria-busy="true">
        <ul className="kpi-grid" aria-label="Key figures loading">
          {Array.from({ length: 5 }, (_, index) => <li key={index} className="kpi-tile"><SkeletonRows count={2} /></li>)}
        </ul>
      </div>
    )
  }

  return (
    <div className="supplier-content-inner">
      <header className="portal-head">
        <div className="portal-head-text">
          {summary?.company_name && <p className="portal-head-name">{summary.company_name}</p>}
          <h1 className="portal-headline">{supplierHeadline(supplierStatus, summary?.open_opportunities)}</h1>
          <p className="portal-head-lede">Your registration status, open opportunities and quotations with the BAC.</p>
        </div>
      </header>

      {loadError && (
        <div className="alert alert-error" role="alert">
          {loadError}{' '}
          <button type="button" className="link-like" onClick={() => setReloadToken((token) => token + 1)}>Try again</button>
        </div>
      )}

      {renewals.length > 0 && (
        <section className={`renewal-banner${renewals.some((item) => item.code === 'expired') ? ' is-expired' : ''}`} aria-labelledby="renewal-banner-title">
          <AlertTriangle size={18} aria-hidden="true" />
          <div className="renewal-banner-body">
            <h2 id="renewal-banner-title">{renewalHeading}</h2>
            <ul>
              {renewals.map((item) => (
                <li key={item.document_id}>
                  <DocumentFlagBadge code={item.code} />{' '}
                  <strong>{item.document_label}</strong>, valid until {formatValue({ type: 'date' }, item.valid_until)}
                  {item.renewal_pending && <span className="renewal-pending"> (renewal uploaded, waiting for the BAC)</span>}
                </li>
              ))}
            </ul>
            {renewals.some((item) => !item.renewal_pending) && onOpenProfile && (
              <button type="button" className="btn-sm btn-primary" onClick={onOpenProfile}>
                <FileUp size={14} aria-hidden="true" /> Upload renewal in Company Profile
              </button>
            )}
          </div>
        </section>
      )}

      <div className="supplier-status-card">
        <span className={`status-pill ${supplierStatus === 'Approved' ? 'success' : supplierStatus === 'For Compliance' || supplierStatus === 'Rejected' ? 'danger' : 'warning'}`}>
          {supplierStatus || 'Pending Review'}
        </span>
        <h2>{supplierStatus === 'Approved' ? 'Your vendor account is active' : supplierStatus === 'For Compliance' ? 'BAC needs additional information' : supplierStatus === 'Rejected' ? 'Registration requires action' : 'Your account is under review'}</h2>
        <p>
          {supplierStatus === 'Approved' && summary?.documents_eligible === false
            ? 'Your account is approved, but you are not matched to new opportunities or sent new RFQs until your documents are in order (see above). RFQs you already received are not affected.'
            : supplierStatus === 'Approved'
            ? 'Your account is active and you can review procurement opportunities, submit quotations, and monitor updates.'
            : supplierStatus === 'For Compliance'
              ? 'Please review BAC comments in your profile and upload any missing or corrected documents.'
              : supplierStatus === 'Rejected'
                ? 'Your registration was not approved. Please contact BAC for next steps.'
                : 'BAC is still reviewing your registration. You will see access unlock once your account is approved.'}
        </p>
      </div>

      <ul className="kpi-grid" aria-label="Key figures">
        <KpiTile icon={BriefcaseBusiness} label="Matching Opportunities" value={summary?.open_opportunities} unit="open" zeroHint="No open PRs match your categories yet." />
        <KpiTile icon={Inbox} label="RFQs Received" value={summary?.received_rfqs} unit={pluralUnit(summary?.received_rfqs, 'RFQ')} zeroHint="The BAC hasn't sent you an RFQ yet." hint={summary?.rfqs_awaiting_response ? `${summary.rfqs_awaiting_response} awaiting your quotation` : 'All answered'} />
        <KpiTile icon={FileText} label="Quotations Submitted" value={summary?.submitted_quotations} unit="total" zeroHint="You haven't submitted a quotation yet." hint="Completed RFQs you uploaded" />
        <KpiTile icon={Clock} label="Under Review" value={summary?.pending_quotations} unit={pluralUnit(summary?.pending_quotations, 'quotation')} zeroHint="Nothing awaiting BAC review." hint="Uploaded, with the BAC" />
        <KpiTile icon={CheckCircle} label="Approval Status" value={summary?.verification_status || 'Pending'} hint="Your registration with the BAC" tone={summary?.verification_status === 'Approved' ? 'success' : 'warning'} />
      </ul>

      {opportunities.length > 0 && (
        <section className="dash-panel supplier-recent-opps" aria-labelledby="supplier-recent-opps-title">
          <header className="dash-panel-header">
            <h2 id="supplier-recent-opps-title">Recent matching opportunities</h2>
          </header>
          <table className="data-table dash-table responsive-table">
            <thead>
              <tr>
                <th scope="col">PR No.</th>
                <th scope="col">Office</th>
                <th scope="col">Purpose</th>
                <th scope="col">Category</th>
                <th scope="col" className="num">ABC</th>
                <th scope="col">Status</th>
              </tr>
            </thead>
            <tbody>
              {opportunities.map((opp) => (
                <tr key={opp.id}>
                  <td data-label="PR No." className="cell-strong">{opp.pr_no}</td>
                  <td data-label="Office">{opp.office_section}</td>
                  <td data-label="Purpose" className="cell-purpose">{opp.purpose}</td>
                  <td data-label="Category">{opp.category}</td>
                  <td data-label="ABC" className="num">{formatPesoAmount(opp.grand_total)}</td>
                  <td data-label="Status"><span className={`status-badge status-${opp.status}`}>{humanizeStatus(opp.status)}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </div>
  )
}

// Display formatting only, e.g. "in_review" -> "In Review". Stored values are unchanged.
const humanizeStatus = (status) => String(status || 'unknown').replace(/_/g, ' ').replace(/\b\w/g, (char) => char.toUpperCase())
const formatPesoAmount = (value) => `₱${Number(value || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

const ProcurementOpportunities = ({ supplierId, apiBaseUrl }) => {
  const [opportunities, setOpportunities] = React.useState([])
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState('')
  const [reloadToken, setReloadToken] = React.useState(0)
  const [selectedOpp, setSelectedOpp] = React.useState(null)

  React.useEffect(() => {
    const fetchOpportunities = async () => {
      try {
        setLoading(true)
        setError('')
        const response = await apiFetch(`${apiBaseUrl}/api/suppliers/${supplierId}/opportunities/`)
        if (response.ok) {
          const data = await response.json()
          setOpportunities(Array.isArray(data.opportunities) ? data.opportunities : [])
        } else {
          setError('Opportunities could not be loaded.')
        }
      } catch (fetchError) {
        console.error('Failed to fetch opportunities:', fetchError)
        setError('Unable to reach eProcure to load opportunities.')
      } finally {
        setLoading(false)
      }
    }

    if (supplierId) fetchOpportunities()
  }, [supplierId, apiBaseUrl, reloadToken])

  const table = useTableControls(opportunities, {
    search: (opp) => [opp.pr_no, opp.entity_name, opp.office_section, opp.purpose, opp.category],
    sorters: {
      pr_no: (opp) => opp.pr_no,
      office: (opp) => opp.office_section,
      category: (opp) => opp.category,
      budget: (opp) => Number(opp.grand_total || 0),
      status: (opp) => opp.status,
      posted: (opp) => opp.posted_at || '',
    },
    initialSort: { key: 'posted', direction: 'descending' },
    pageSize: 10,
  })

  if (loading) return <div className="supplier-content-inner" aria-busy="true"><SkeletonRows count={5} /></div>

  if (selectedOpp) {
    return <OpportunityDetail opportunity={selectedOpp} onBack={() => setSelectedOpp(null)} apiBaseUrl={apiBaseUrl} />
  }

  return (
    <div className="supplier-content-inner">
      <div className="supplier-header">
        <h1>Procurement opportunities</h1>
        <p>Purchase Requests that match the categories you registered with the BAC.</p>
      </div>

      {error && (
        <div className="alert alert-error" role="alert">
          {error}{' '}
          <button type="button" className="link-like" onClick={() => setReloadToken((token) => token + 1)}>Try again</button>
        </div>
      )}

      <TableToolbar table={table} searchLabel="Search opportunities" searchPlaceholder="PR number, office, purpose or category" noun="opportunity" />

      {table.total > 0 ? (
        <div className="opportunities-table-container">
          <table className="admin-table responsive-table">
            <caption className="sr-only">Procurement opportunities matching your categories</caption>
            <thead>
              <tr>
                <SortableHeader table={table} sortKey="pr_no">PR Number</SortableHeader>
                <SortableHeader table={table} sortKey="office">Office</SortableHeader>
                <th scope="col">Purpose</th>
                <SortableHeader table={table} sortKey="category">Category</SortableHeader>
                <SortableHeader table={table} sortKey="budget">ABC</SortableHeader>
                <SortableHeader table={table} sortKey="status">Status</SortableHeader>
                <SortableHeader table={table} sortKey="posted">Posted</SortableHeader>
                <th scope="col">Action</th>
              </tr>
            </thead>
            <tbody>
              {table.rows.map((opp) => (
                <tr key={opp.id}>
                  <td data-label="PR Number"><strong>{opp.pr_no}</strong></td>
                  <td data-label="Office">{opp.office_section}</td>
                  <td data-label="Purpose">{opp.purpose}</td>
                  <td data-label="Category">{opp.category}</td>
                  <td data-label="ABC">{formatPesoAmount(opp.grand_total)}</td>
                  <td data-label="Status">
                    <span className={`status-badge status-${opp.status}`}>{humanizeStatus(opp.status)}</span>
                  </td>
                  <td data-label="Posted" className="cell-date">
                    {opp.posted_at ? new Date(opp.posted_at).toLocaleDateString('en-PH', { year: 'numeric', month: 'short', day: 'numeric' }) : 'Not recorded'}
                  </td>
                  <td data-label="">
                    <button
                      type="button"
                      className="action-link"
                      onClick={() => setSelectedOpp(opp)}
                      aria-label={`View details for ${opp.pr_no}`}
                    >
                      View Details
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <Pagination table={table} label="Opportunity pages" />
        </div>
      ) : !error && (
        <div className="empty-state">
          <BriefcaseBusiness size={48} aria-hidden="true" />
          <h3>{opportunities.length ? 'No opportunities match your search' : 'No matching opportunities'}</h3>
          <p>{opportunities.length ? 'Try a different PR number, office or category.' : 'Check back later or update your company profile to see more opportunities.'}</p>
        </div>
      )}
    </div>
  )
}

const OpportunityDetail = ({ opportunity, onBack, apiBaseUrl }) => {
  const [prDetails, setPrDetails] = React.useState(null)
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState('')

  React.useEffect(() => {
    const fetchDetails = async () => {
      try {
        const response = await apiFetch(`${apiBaseUrl}/api/pr/${opportunity.id}/details/`)
        if (response.ok) {
          const data = await response.json()
          setPrDetails(data)
        } else {
          setError('The Purchase Request details could not be loaded. The summary below comes from the opportunity list.')
        }
      } catch (fetchError) {
        console.error('Failed to fetch PR details:', fetchError)
        setError('Unable to reach eProcure to load the Purchase Request details.')
      } finally {
        setLoading(false)
      }
    }

    fetchDetails()
  }, [opportunity.id, apiBaseUrl])

  if (loading) return <SkeletonRows count={4} />

  return (
    <div className="supplier-content-inner">
      <button type="button" className="back-link" onClick={onBack}>
        <ChevronLeft size={18} aria-hidden="true" /> Back to Opportunities
      </button>

      <div className="supplier-header">
        <h2>{prDetails?.pr_no || opportunity.pr_no}</h2>
        <p>{prDetails?.purpose || opportunity.purpose}</p>
      </div>
      {error && <div className="alert alert-error" role="alert">{error}</div>}

      <div className="details-grid">
        <div className="detail-card">
          <h3>Purchase Request Details</h3>
          <div className="detail-row">
            <label>PR Number:</label>
            <span>{prDetails?.pr_no}</span>
          </div>
          <div className="detail-row">
            <label>Office/Entity:</label>
            <span>{prDetails?.entity_name}</span>
          </div>
          <div className="detail-row">
            <label>Purpose:</label>
            <span>{prDetails?.purpose}</span>
          </div>
          <div className="detail-row">
            <label>Category:</label>
            <span>{prDetails?.category}</span>
          </div>
          <div className="detail-row">
            <label>Approved Budget for the Contract (ABC):</label>
            <span>{formatPesoAmount(prDetails?.grand_total ?? opportunity.grand_total)}</span>
          </div>
          <div className="detail-row">
            <label>Status:</label>
            <span className={`status-badge status-${prDetails?.status || opportunity.status}`}>{humanizeStatus(prDetails?.status || opportunity.status)}</span>
          </div>
        </div>

        <div className="detail-card">
          <h3>Line Items</h3>
          {prDetails?.items && prDetails.items.length > 0 ? (
            <div className="items-table-container">
              <table className="admin-table items-table">
                <thead>
                  <tr>
                    <th>Description</th>
                    <th>Qty</th>
                  </tr>
                </thead>
                <tbody>
                  {/* Suppliers see only the ABC, never the per-item estimated
                      costs, so this table has no price columns. */}
                  {prDetails.items.map((item, idx) => (
                    <tr key={item.id ?? idx}>
                      <td>{item.item_description}</td>
                      <td>{item.quantity} {item.unit}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p>No items available</p>
          )}
        </div>
      </div>

      <div className="detail-card">
        <p className="supplier-subtext">
          To respond to this opportunity, wait for the RFQ from the BAC and submit your quotation from the{' '}
          <strong>RFQs</strong> tab.
        </p>
      </div>
    </div>
  )
}

const MyQuotations = ({ supplierId, apiBaseUrl }) => {
  const [quotations, setQuotations] = React.useState([])
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState('')
  const [reloadToken, setReloadToken] = React.useState(0)

  React.useEffect(() => {
    const fetchQuotations = async () => {
      try {
        setLoading(true)
        setError('')
        const response = await apiFetch(`${apiBaseUrl}/api/suppliers/${supplierId}/quotations/`)
        if (response.ok) {
          const data = await response.json()
          setQuotations(Array.isArray(data.quotations) ? data.quotations : [])
        } else {
          setError('Your quotations could not be loaded.')
        }
      } catch (fetchError) {
        console.error('Failed to fetch quotations:', fetchError)
        setError('Unable to reach eProcure to load your quotations.')
      } finally {
        setLoading(false)
      }
    }

    if (supplierId) fetchQuotations()
  }, [supplierId, apiBaseUrl, reloadToken])

  const table = useTableControls(quotations, {
    search: (q) => [q.pr_no, q.status, humanizeStatus(q.status)],
    sorters: {
      pr_no: (q) => q.pr_no,
      submitted: (q) => q.created_at,
      amount: (q) => Number(q.quoted_amount || 0),
      delivery: (q) => (q.estimated_delivery_days === null || q.estimated_delivery_days === undefined ? '' : Number(q.estimated_delivery_days)),
      status: (q) => q.status,
    },
    pageSize: 10,
  })

  if (loading) return <div className="supplier-content-inner" aria-busy="true"><SkeletonRows count={5} /></div>

  return (
    <div className="supplier-content-inner">
      <div className="supplier-header">
        <h1>My quotations</h1>
        <p>The status of every quotation you have submitted.</p>
      </div>

      {error && (
        <div className="alert alert-error" role="alert">
          {error}{' '}
          <button type="button" className="link-like" onClick={() => setReloadToken((token) => token + 1)}>Try again</button>
        </div>
      )}

      <TableToolbar table={table} searchLabel="Search quotations" searchPlaceholder="PR number or status" noun="quotation" />

      {table.total > 0 ? (
        <div className="quotations-table-container">
          <table className="admin-table responsive-table">
            <caption className="sr-only">Your submitted quotations</caption>
            <thead>
              <tr>
                <SortableHeader table={table} sortKey="pr_no">PR Number</SortableHeader>
                <SortableHeader table={table} sortKey="submitted">Date Submitted</SortableHeader>
                <SortableHeader table={table} sortKey="amount">Quoted Amount</SortableHeader>
                <SortableHeader table={table} sortKey="delivery">Est. Delivery</SortableHeader>
                <th scope="col">Warranty</th>
                <SortableHeader table={table} sortKey="status">Status</SortableHeader>
              </tr>
            </thead>
            <tbody>
              {table.rows.map((q) => (
                <tr key={q.id}>
                  <td data-label="PR Number"><strong>{q.pr_no}</strong></td>
                  <td data-label="Date Submitted">{q.created_at ? new Date(q.created_at).toLocaleDateString() : '—'}</td>
                  <td data-label="Quoted Amount">{formatPesoAmount(q.quoted_amount)}</td>
                  <td data-label="Est. Delivery">{q.estimated_delivery_days ? `${q.estimated_delivery_days} days` : '—'}</td>
                  <td data-label="Warranty">{q.warranty_months ? `${q.warranty_months} months` : '—'}</td>
                  <td data-label="Status">
                    <span className={`status-badge status-${q.status}`}>
                      {humanizeStatus(q.status)}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <Pagination table={table} label="Quotation pages" />
        </div>
      ) : !error && (
        <div className="empty-state">
          <FileText size={20} aria-hidden="true" />
          <h3>{quotations.length ? 'No quotations match your search' : 'No quotations yet'}</h3>
          <p>{quotations.length ? 'Try a different PR number or status.' : 'Download an RFQ from the RFQs tab, complete it, and upload it to submit a quotation.'}</p>
        </div>
      )}
    </div>
  )
}

const CategorySelector = ({ categories, selectedCategories, onChange }) => {
  const selectedIds = new Set(selectedCategories.map((category) => category.id))

  const toggleCategory = (category) => {
    onChange(selectedIds.has(category.id)
      ? selectedCategories.filter((current) => current.id !== category.id)
      : [...selectedCategories, category])
  }

  return (
    <div className="profile-category-selector">
      <label>Vendor Categories</label>
      <p className="supplier-subtext">Select the products or services your company provides.</p>
      <div className="profile-category-options">
        {categories.length > 0 ? categories.map((category) => (
          <label key={category.id} className="profile-category-option">
            <input type="checkbox" checked={selectedIds.has(category.id)} onChange={() => toggleCategory(category)} />
            <span>{category.name}</span>
          </label>
        )) : <span className="supplier-subtext">No active categories available.</span>}
      </div>
    </div>
  )
}

const getSupplierDocumentLabel = (docType) => ({
  mayor_permit: "Mayor's Permit",
  business_permit: 'Business Permit',
  philgeps_registration: 'PhilGEPS Registration',
  bir_registration: 'BIR Registration',
  tax_clearance: 'Tax Clearance',
  dti_registration: 'DTI Registration',
  sec_registration: 'SEC Registration',
  cda_registration: 'CDA Registration',
  other_eligibility: 'Other Eligibility Requirement',
  other_eligibility_requirement: 'Other Eligibility Requirement',
}[docType] || String(docType || 'Vendor Document').replace(/_/g, ' '))

const getSupplierDocumentStatusMeta = (status) => {
  if (status === 'Verified') return { label: 'Verified', className: 'tone-success' }
  if (status === 'Rejected') return { label: 'Rejected', className: 'tone-danger' }
  return { label: 'Pending Re-evaluation', className: 'status-review' }
}

// Profile fields an approved supplier can still edit; changing any of them
// (or the phone number, or categories) sends the account back to BAC review.
const SUPPLIER_REVIEWED_PROFILE_FIELDS = ['business_address', 'contact_person', 'email', 'nature_of_business', 'goods_services', 'products_services']

const CompanyProfile = ({ supplierId, apiBaseUrl, onStatusChange, focus, onFocusDone }) => {
  const [profile, setProfile] = React.useState(null)
  const [categories, setCategories] = React.useState([])
  const [selectedCategories, setSelectedCategories] = React.useState([])
  const [editMode, setEditMode] = React.useState(false)
  const [formData, setFormData] = React.useState({})
  const [saving, setSaving] = React.useState(false)
  const [message, setMessage] = React.useState(null)
  const [showResubmitDocuments, setShowResubmitDocuments] = React.useState(false)
  const [resubmitFiles, setResubmitFiles] = React.useState({})
  // Declared details per document type for the next upload, and their errors.
  const [uploadDetails, setUploadDetails] = React.useState({})
  const [uploadDetailErrors, setUploadDetailErrors] = React.useState({})
  // The document whose renewal is being uploaded.
  const [renewalDoc, setRenewalDoc] = React.useState(null)
  const [renewalFileError, setRenewalFileError] = React.useState('')
  const toast = useToast()
  const documentsRef = React.useRef(null)
  const [resubmitting, setResubmitting] = React.useState('')
  const [resubmitConfirm, setResubmitConfirm] = React.useState(null)
  const [categoryConfirm, setCategoryConfirm] = React.useState(false)
  // The phone is edited as a country plus national digits (see PhoneField),
  // read from whatever was stored: "+63 917 123 4567" or a legacy "0917...".
  const [phone, setPhone] = React.useState({ countryCode: DEFAULT_PHONE_COUNTRY, digits: '' })
  const [fieldErrors, setFieldErrors] = React.useState({})

  const startEdit = () => {
    const stored = parsePhoneInput(profile?.contact_phone || '', findPhoneCountry(DEFAULT_PHONE_COUNTRY))
    setFormData(profile)
    setPhone({ countryCode: stored.country.code, digits: stored.digits })
    setFieldErrors({})
    setEditMode(true)
  }

  React.useEffect(() => {
    const fetchProfile = async () => {
      try {
        const response = await apiFetch(`${apiBaseUrl}/api/suppliers/${supplierId}/profile/`)
        if (response.ok) {
          const data = await response.json()
          setProfile(data)
          setFormData(data)
          const categoriesResponse = await apiFetch(`${apiBaseUrl}/api/categories/`)
          const availableCategories = categoriesResponse.ok ? await categoriesResponse.json() : []
          setCategories(Array.isArray(availableCategories) ? availableCategories : [])
          const selectedIds = new Set(data.category_ids || [])
          setSelectedCategories((Array.isArray(availableCategories) ? availableCategories : []).filter((category) => selectedIds.has(category.id)))
        }
      } catch (error) {
        console.error('Failed to fetch profile:', error)
      }
    }

    if (supplierId) fetchProfile()
  }, [supplierId, apiBaseUrl])

  // After BAC approval, the verified identity (company name, TIN, business
  // type) is read-only, and a category change goes back to the BAC for review.
  // The server enforces both; this only reflects them in the form.
  const isApprovedSupplier = profile?.status === 'Approved'
  const savedCategoryIds = new Set(profile?.category_ids || [])
  const categoriesChanged = selectedCategories.length !== savedCategoryIds.size
    || selectedCategories.some((category) => !savedCategoryIds.has(category.id))
  // Any real change by an approved supplier goes back to the BAC for review
  // (the server decides; this only warns first). Compared like the server's
  // change log: trimmed text.
  const sameText = (a, b) => String(a ?? '').trim() === String(b ?? '').trim()
  // The phone counts as changed only if its country or digits did, so a
  // number stored in an older format is not "changed" by being reformatted.
  const storedPhone = parsePhoneInput(profile?.contact_phone || '', findPhoneCountry(DEFAULT_PHONE_COUNTRY))
  const phoneChanged = phone.digits !== storedPhone.digits || (Boolean(phone.digits) && phone.countryCode !== storedPhone.country.code)
  const profileFieldsChanged = Boolean(profile) && (
    SUPPLIER_REVIEWED_PROFILE_FIELDS.some((field) => !sameText(formData?.[field], profile[field])) || phoneChanged
  )

  const cancelEdit = () => {
    setEditMode(false)
    setFormData(profile)
    setSelectedCategories(categories.filter((category) => savedCategoryIds.has(category.id)))
    setFieldErrors({})
  }

  const handleSave = (e) => {
    e.preventDefault()
    const phoneCountry = findPhoneCountry(phone.countryCode)
    const tinDigits = parseTin(formData.tin)
    const errors = {}
    if (!phone.digits) errors.contact_phone = 'Phone is required'
    else if (!isValidPhoneNumber(phone.digits, phoneCountry)) errors.contact_phone = `Enter a complete ${phoneCountry.name} number, e.g. +${phoneCountry.dial} ${phoneCountry.example}`
    if (!isApprovedSupplier && tinDigits && !isValidTin(tinDigits)) errors.tin = `Enter a 9-digit TIN, with an optional 3- or 5-digit branch code, e.g. ${TIN_EXAMPLE}`
    setFieldErrors(errors)
    if (Object.keys(errors).length > 0) {
      document.getElementById(errors.tin ? 'tin' : 'contact_phone')?.focus()
      return
    }

    if (isApprovedSupplier && (categoriesChanged || profileFieldsChanged)) {
      setCategoryConfirm(true)
      return
    }
    saveProfile()
  }

  const saveProfile = async () => {
    const phoneCountry = findPhoneCountry(phone.countryCode)
    const payload = {
      ...formData,
      tin: formatTin(parseTin(formData.tin)),
      contact_phone: formatPhoneNumber(phone.digits, phoneCountry),
      category_ids: selectedCategories.map((category) => category.id),
    }
    if (isApprovedSupplier) {
      delete payload.company_name
      delete payload.tin
      delete payload.business_type
      // Unchanged phone: send it back as stored, so the save is not a change.
      if (!phoneChanged) payload.contact_phone = profile.contact_phone || ''
    }

    setSaving(true)
    setMessage(null)

    try {
      const response = await apiFetch(`${apiBaseUrl}/api/suppliers/${supplierId}/profile/`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const data = await response.json().catch(() => ({}))

      if (response.ok) {
        const sentForReview = profile.status !== data.supplier?.status && data.supplier?.status === 'Pending Review'
        setProfile((current) => ({ ...current, ...data.supplier }))
        setFormData((current) => ({ ...current, ...data.supplier }))
        setEditMode(false)
        if (data.supplier?.status && data.supplier.status !== profile.status) onStatusChange?.(data.supplier.status)
        if (sentForReview) {
          const emailNote = data.review_email_sent ? ` A confirmation was emailed to ${data.supplier?.email || 'you'}.` : ''
          setMessage({ type: 'success', text: `Profile saved. Your changes were sent to the BAC for review, so your status is Pending Review until the BAC approves them.${emailNote}` })
        } else {
          setMessage({ type: 'success', text: 'Profile updated successfully!' })
          setTimeout(() => setMessage(null), 3000)
        }
      } else {
        setMessage({ type: 'error', text: data.error || 'Failed to update profile' })
      }
    } catch {
      setMessage({ type: 'error', text: 'An error occurred' })
    } finally {
      setSaving(false)
    }
  }

  // One upload path for a missing document, a resubmission and a renewal:
  // the file plus its declared details. Returns the response, or null when
  // something must be fixed first (the message or field errors say what).
  const postDocument = async (docType) => {
    const file = resubmitFiles[docType]
    if (!file) return null
    const check = validateFile(file, UPLOAD_KINDS.SUPPLIER_REQUIREMENT)
    if (!check.ok) {
      setMessage({ type: 'error', text: `${file.name}: ${check.error}` })
      return null
    }
    const spec = profile?.document_fields?.[docType]
    const problems = detailProblems(spec, uploadDetails[docType], spec?.label || getSupplierDocumentLabel(docType))
    setUploadDetailErrors((current) => ({ ...current, [docType]: problems }))
    if (Object.keys(problems).length) {
      setMessage({ type: 'error', text: 'Fill in the document details marked below.' })
      return null
    }
    setResubmitting(docType)
    setMessage(null)
    try {
      const body = new FormData()
      body.append('doc_type', docType)
      body.append('file', file)
      body.append('details', JSON.stringify(uploadDetails[docType] || {}))
      const response = await apiFetch(`${apiBaseUrl}/api/suppliers/${supplierId}/documents/resubmit/`, { method: 'POST', body })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) {
        if (data.field_errors) setUploadDetailErrors((current) => ({ ...current, [docType]: data.field_errors }))
        throw new Error(data.error || 'Unable to upload the document')
      }
      setResubmitFiles((current) => ({ ...current, [docType]: null }))
      setUploadDetails((current) => ({ ...current, [docType]: {} }))
      return data
    } catch (error) {
      setMessage({ type: 'error', text: error.message })
      return null
    } finally {
      setResubmitting('')
    }
  }

  // A renewal: a new document with new details, Pending until the BAC
  // verifies it. The current one stays on file and keeps counting until then.
  const closeRenewal = () => {
    if (renewalDoc) setResubmitFiles((current) => ({ ...current, [renewalDoc.doc_type]: null }))
    setRenewalFileError('')
    setMessage(null)
    setRenewalDoc(null)
  }

  const handleRenewal = async (document) => {
    const data = await postDocument(document.doc_type)
    if (!data) return
    setProfile((current) => ({
      ...current,
      documents: [data.document, ...(current.documents || []).map((item) => (
        item.doc_type === document.doc_type && !item.superseded && item.doc_type !== 'other_eligibility'
          ? { ...item, superseded: true, replaced_by: data.document.id } : item
      ))],
    }))
    setRenewalDoc(null)
    const label = getSupplierDocumentLabel(document.doc_type)
    const text = document.validity_flag === 'expired'
      ? `Renewed ${label} uploaded. The BAC will verify it; until then you are not matched to new opportunities.`
      : `Renewed ${label} uploaded. The BAC will verify it; your current ${label} stays valid until then.`
    // The page message sits at the top, out of view from the documents list.
    setMessage({ type: 'success', text })
    toast.success(text)
  }

  const detailFieldsFor = (docType, idPrefix, title) => (
    <DocumentDetailFields
      idPrefix={idPrefix}
      title={title}
      spec={profile?.document_fields?.[docType]}
      values={uploadDetails[docType]}
      errors={uploadDetailErrors[docType]}
      onChange={(values) => {
        setUploadDetails((current) => ({ ...current, [docType]: values }))
        setUploadDetailErrors((current) => ({ ...current, [docType]: {} }))
      }}
    />
  )

  const handleResubmit = async (docType) => {
    const data = await postDocument(docType)
    if (!data) return
    setProfile((current) => ({
      ...current,
      status: data.supplier_status || 'Pending Review',
      documents: [data.document, ...(current.documents || [])],
    }))
    onStatusChange?.(data.supplier_status || 'Pending Review')
    setMessage({ type: 'success', text: `Document resubmitted. Your vendor status is now Pending Review.${data.review_email_sent ? ' A confirmation was emailed to you.' : ''}` })
  }

  // A required document never uploaded (a supplier the BAC added starts with
  // none). Same upload endpoint as a resubmission; the account stays in review.
  const handleUploadMissing = async (docType) => {
    const data = await postDocument(docType)
    if (!data) return
    setProfile((current) => ({
      ...current,
      status: data.supplier_status || current.status,
      documents: [data.document, ...(current.documents || [])],
      missing_documents: (current.missing_documents || []).filter((key) => key !== docType),
    }))
    if (data.supplier_status) onStatusChange?.(data.supplier_status)
    setMessage({ type: 'success', text: `${getSupplierDocumentLabel(docType)} uploaded. The BAC will verify it.` })
  }

  // Opened from the dashboard's renewal banner: go straight to the documents.
  React.useEffect(() => {
    if (focus !== 'documents' || !profile) return
    const section = documentsRef.current
    if (section) {
      section.scrollIntoView?.({ behavior: 'smooth', block: 'start' })
      section.focus({ preventScroll: true })
    }
    onFocusDone?.()
  }, [focus, profile, onFocusDone])

  if (!profile) return <SkeletonRows count={5} />

  const missingDocuments = profile.missing_documents || []
  // The documents on file now (replaced ones are kept for the record only),
  // those to renew first.
  const renewalOrder = { expired: 0, expiring_soon: 1 }
  const currentDocuments = (profile.documents || [])
    .filter((document) => !document.superseded)
    .sort((a, b) => (renewalOrder[a.validity_flag] ?? 2) - (renewalOrder[b.validity_flag] ?? 2))

  return (
    <div className="supplier-content-inner">
      <div className="supplier-header">
        <h1>Company profile</h1>
        <p>Your registration details and eligibility documents on file with the BAC.</p>
      </div>

      {message && (
        <div className={`message-banner message-${message.type}`} role={message.type === 'error' ? 'alert' : 'status'}>
          {message.text}
        </div>
      )}

      {!editMode ? (
        <div className="profile-view">
          <div className="profile-card">
            <h3>{profile.company_name}</h3>
            <div className="profile-row">
              <label>Business Type:</label>
              <span>{profile.business_type}</span>
            </div>
            <div className="profile-row">
              <label>Address:</label>
              <span>{profile.business_address}</span>
            </div>
            <div className="profile-row">
              <label>Email:</label>
              <span>{profile.email}</span>
            </div>
            <div className="profile-row">
              <label>Phone:</label>
              <span>{profile.contact_phone}</span>
            </div>
            <div className="profile-row">
              <label>Contact Person:</label>
              <span>{profile.contact_person}</span>
            </div>
            <div className="profile-row">
              <label>Nature of Business:</label>
              <span>{profile.nature_of_business}</span>
            </div>
            <div className="profile-row">
              <label>Goods/Services:</label>
              <span>{profile.goods_services}</span>
            </div>
            <div className="profile-row">
              <label>Products/Services:</label>
              {productLines(profile.products_services).length > 0 ? (
                <ul className="profile-product-list">
                  {productLines(profile.products_services).map((line, index) => <li key={`${index}-${line}`}>{line}</li>)}
                </ul>
              ) : (
                <span>—</span>
              )}
            </div>
            <div className="profile-row">
              <label>Verification Status:</label>
              <span className={`status-badge status-${profile.status.toLowerCase()}`}>
                {profile.status}
              </span>
            </div>

            <div className="profile-card" style={{ marginTop: '1rem' }}>
              <h3>Onboarding progress</h3>
              <p>
                {profile.status === 'Approved' && profile.document_state && !profile.document_state.eligible
                  ? 'Your account is approved, but you are left out of new opportunities and RFQs until the BAC verifies the documents marked below.'
                  : profile.status === 'Approved'
                  ? 'Your vendor account is active and ready for procurement activity.'
                  : profile.status === 'For Compliance'
                    ? 'BAC has requested updates or missing documents. Review the remarks below and resubmit the required materials.'
                    : profile.status === 'Rejected'
                      ? 'Your registration needs attention before it can be approved.'
                      : missingDocuments.length > 0
                        ? 'Upload the documents listed below. The BAC reviews your registration once your documents are in.'
                        : 'Your registration is still being reviewed by BAC.'}
              </p>
              {profile.review_remarks ? (
                <div className="message-banner message-error" style={{ marginTop: '0.75rem' }}>
                  <strong>BAC remarks:</strong> {profile.review_remarks}
                </div>
              ) : (
                <p className="helper-text" style={{ marginTop: '0.75rem' }}>No BAC remarks yet. You will see follow-up instructions here after review.</p>
              )}
            </div>

            {missingDocuments.length > 0 && (
              <section className="profile-card profile-missing-documents" aria-labelledby="missing-documents-title" style={{ marginTop: '1rem' }}>
                <h3 id="missing-documents-title">Documents to upload</h3>
                <p className="supplier-subtext">
                  The BAC verifies each document before approving your account. Until then you are not matched to
                  procurement opportunities or sent RFQs. Accepted files: {acceptedTypesLabel(UPLOAD_KINDS.SUPPLIER_REQUIREMENT)}.
                </p>
                <div className="profile-resubmit-list">
                  {missingDocuments.map((docType) => (
                    <div className="profile-resubmit-row" key={docType}>
                      <div><strong>{getSupplierDocumentLabel(docType)}</strong></div>
                      <input
                        type="file"
                        aria-label={`File for ${getSupplierDocumentLabel(docType)}`}
                        accept={acceptAttr(UPLOAD_KINDS.SUPPLIER_REQUIREMENT)}
                        onChange={(event) => {
                          const picked = event.target.files?.[0] || null
                          if (picked) {
                            const check = validateFile(picked, UPLOAD_KINDS.SUPPLIER_REQUIREMENT)
                            if (!check.ok) { setMessage({ type: 'error', text: `${picked.name}: ${check.error}` }); event.target.value = ''; return }
                          }
                          setResubmitFiles((current) => ({ ...current, [docType]: picked }))
                        }}
                      />
                      <button
                        type="button"
                        className="btn-sm btn-primary"
                        onClick={() => handleUploadMissing(docType)}
                        disabled={!resubmitFiles[docType] || resubmitting === docType}
                        aria-label={`Upload ${getSupplierDocumentLabel(docType)}`}
                      >
                        {resubmitting === docType ? 'Uploading...' : 'Upload'}
                      </button>
                      {detailFieldsFor(docType, `missing-${docType}`, `${getSupplierDocumentLabel(docType)} details`)}
                    </div>
                  ))}
                </div>
              </section>
            )}

            {currentDocuments.length > 0 && (
              <section className="profile-card profile-documents" aria-labelledby="profile-documents-title" ref={documentsRef} tabIndex={-1}>
                <h3 id="profile-documents-title">Eligibility documents</h3>
                <p className="supplier-subtext">What you declared for each document. Renew a document before it expires to keep receiving new opportunities.</p>
                <ul className="profile-document-list">
                  {currentDocuments.map((document) => {
                    const spec = profile.document_fields?.[document.doc_type]
                    const label = spec?.label || getSupplierDocumentLabel(document.doc_type)
                    const statusMeta = getSupplierDocumentStatusMeta(document.verification_status)
                    const renewable = ['expired', 'expiring_soon'].includes(document.validity_flag)
                    return (
                      <li key={document.id} className="profile-document-item">
                        <div className="profile-document-head">
                          <strong>{document.details?.document_title ? `${label}: ${document.details.document_title}` : label}</strong>
                          <span className="profile-document-badges">
                            <DocumentFlagBadge code={document.validity_flag} />
                            <span className={`status-badge ${statusMeta.className}`}>{statusMeta.label}</span>
                          </span>
                        </div>
                        <DeclaredDetails spec={spec} document={document} />
                        {renewable && (
                          <button type="button" className="btn-sm btn-primary" onClick={() => { setRenewalDoc(document); setUploadDetailErrors((current) => ({ ...current, [document.doc_type]: {} })) }}
                            aria-label={`Upload renewal of ${label}`}>
                            <FileUp size={14} aria-hidden="true" /> Upload renewal
                          </button>
                        )}
                      </li>
                    )
                  })}
                </ul>
              </section>
            )}

            {renewalDoc && (() => {
              const label = getSupplierDocumentLabel(renewalDoc.doc_type)
              const docType = renewalDoc.doc_type
              return (
                <Modal
                  labelledBy="renewal-title"
                  overlayClassName="supplier-preview-overlay"
                  className="supplier-preview-modal modal-md profile-renewal-modal"
                  onClose={closeRenewal}
                  dismissible={resubmitting !== docType}
                >
                  <div className="supplier-preview-header">
                    <div>
                      <h3 id="renewal-title">Upload renewal: {label}</h3>
                      <p className="supplier-subtext">
                        {renewalDoc.validity_flag === 'expired'
                          ? `Your ${label} expired on ${formatValue({ type: 'date' }, renewalDoc.valid_until)}. Upload the renewed document and enter its details as printed on it.`
                          : `Your ${label} is valid until ${formatValue({ type: 'date' }, renewalDoc.valid_until)}. It keeps counting until the BAC verifies the renewal.`}
                      </p>
                    </div>
                    <button type="button" className="icon-action-btn" onClick={closeRenewal} aria-label="Close renewal" disabled={resubmitting === docType}>
                      <X size={14} aria-hidden="true" />
                    </button>
                  </div>
                  <div className="profile-renewal-body">
                    {message?.type === 'error' && <div className="alert alert-error" role="alert">{message.text}</div>}
                    <DocumentUploadCard
                      id={`renewal-${docType}-file`}
                      title={`Renewed ${label}`}
                      hint="The new permit or certificate, as issued."
                      file={resubmitFiles[docType]}
                      error={renewalFileError}
                      accept={acceptAttr(UPLOAD_KINDS.SUPPLIER_REQUIREMENT)}
                      acceptLabel={`${acceptedTypesLabel(UPLOAD_KINDS.SUPPLIER_REQUIREMENT)} · up to 10 MB`}
                      onSelect={(picked) => {
                        const check = validateFile(picked, UPLOAD_KINDS.SUPPLIER_REQUIREMENT)
                        setRenewalFileError(check.ok ? '' : `${picked.name}: ${check.error}`)
                        setResubmitFiles((current) => ({ ...current, [docType]: check.ok ? picked : null }))
                      }}
                      onRemove={() => setResubmitFiles((current) => ({ ...current, [docType]: null }))}
                    >
                      {detailFieldsFor(docType, `renewal-${docType}`, `Details of the renewed ${label}`)}
                    </DocumentUploadCard>
                  </div>
                  <div className="modal-actions">
                    <button type="button" className="btn btn-secondary" onClick={closeRenewal} disabled={resubmitting === docType}>Cancel</button>
                    <button type="button" className="btn btn-primary" onClick={() => handleRenewal(renewalDoc)} disabled={!resubmitFiles[docType] || resubmitting === docType}>
                      {resubmitting === docType ? 'Uploading...' : 'Upload renewal'}
                    </button>
                  </div>
                </Modal>
              )
            })()}

            <div className="profile-action-row">
              <button type="button" className="btn btn-primary profile-edit-btn" onClick={startEdit}>
                <Edit2 size={16} /> Edit Profile
              </button>
              {profile.status === 'For Compliance' && (
                <button type="button" className="btn btn-secondary profile-edit-btn" onClick={() => setShowResubmitDocuments(true)}>
                  <FileText size={16} /> Resubmit Documents
                </button>
              )}
            </div>
            {profile.status === 'For Compliance' && showResubmitDocuments && (
              <Modal
                labelledBy="resubmit-documents-title"
                overlayClassName="supplier-preview-overlay"
                className="supplier-preview-modal modal-md profile-resubmit-card"
                onClose={() => setShowResubmitDocuments(false)}
              >
                <div className="supplier-preview-header"><div><h3 id="resubmit-documents-title">Resubmit Documents</h3><p className="supplier-subtext">Upload corrected or requested documents for BAC review.</p></div><button type="button" className="icon-action-btn" onClick={() => setShowResubmitDocuments(false)} aria-label="Close resubmit documents">×</button></div>
                <div className="profile-resubmit-list">
                  {(profile.documents || []).reduce((documents, document) => documents.some((item) => item.doc_type === document.doc_type) ? documents : [...documents, document], []).map((document) => (
                    <div className="profile-resubmit-row" key={document.doc_type}>
                      <div>
                        <strong>{getSupplierDocumentLabel(document.doc_type)}</strong>
                        <small className={`status-badge profile-resubmit-status ${getSupplierDocumentStatusMeta(document.verification_status).className}`}>
                          {getSupplierDocumentStatusMeta(document.verification_status).label}
                        </small>
                      </div>
                      {document.verification_status === 'Verified' ? (
                        <span className="profile-document-verified">Document verified by BAC</span>
                      ) : (
                        <>
                          <input type="file" aria-label={`Replacement file for ${getSupplierDocumentLabel(document.doc_type)}`} accept={acceptAttr(UPLOAD_KINDS.SUPPLIER_REQUIREMENT)} onChange={(event) => {
                            const picked = event.target.files?.[0] || null
                            if (picked) {
                              const check = validateFile(picked, UPLOAD_KINDS.SUPPLIER_REQUIREMENT)
                              if (!check.ok) { setMessage({ type: 'error', text: `${picked.name}: ${check.error}` }); event.target.value = ''; return }
                            }
                            setResubmitFiles((current) => ({ ...current, [document.doc_type]: picked }))
                          }} />
              <button type="button" className="btn-sm btn-primary" onClick={() => setResubmitConfirm({ docType: document.doc_type, fileName: resubmitFiles[document.doc_type]?.name })} disabled={!resubmitFiles[document.doc_type] || resubmitting === document.doc_type}>{resubmitting === document.doc_type ? 'Submitting...' : 'Resubmit'}</button>
                          {detailFieldsFor(document.doc_type, `resubmit-${document.doc_type}`, `${getSupplierDocumentLabel(document.doc_type)} details`)}
                        </>
                      )}
                    </div>
                  ))}
                </div>
              </Modal>
            )}
          </div>
        </div>
      ) : (
        <form className="profile-form" onSubmit={handleSave}>
          {isApprovedSupplier && (
            <p className="helper-text profile-locked-note" id="profile-locked-note">
              Company name, TIN and business type were verified by the BAC and can no longer be changed here.
              To update them, contact the BAC.
            </p>
          )}
          <div className="form-grid">
            <div className="form-group">
              <label htmlFor="company_name">Company Name</label>
              <input
                type="text"
                id="company_name"
                value={formData.company_name || ''}
                readOnly={isApprovedSupplier}
                aria-describedby={isApprovedSupplier ? 'profile-locked-note' : undefined}
                onChange={(e) => setFormData({ ...formData, company_name: e.target.value })}
              />
            </div>

            <div className="form-group">
              <label htmlFor="business_type">Business Type</label>
              <input
                type="text"
                id="business_type"
                value={formData.business_type || ''}
                readOnly={isApprovedSupplier}
                aria-describedby={isApprovedSupplier ? 'profile-locked-note' : undefined}
                onChange={(e) => setFormData({ ...formData, business_type: e.target.value })}
              />
            </div>

            <div className="form-group">
              <label htmlFor="tin">TIN Number</label>
              {isApprovedSupplier ? (
                <input type="text" id="tin" value={formData.tin || ''} readOnly aria-describedby="profile-locked-note" />
              ) : (
              <GroupedDigitsInput
                id="tin"
                inputMode="numeric"
                autoComplete="off"
                placeholder={`e.g. ${TIN_EXAMPLE}`}
                aria-invalid={fieldErrors.tin ? true : undefined}
                aria-describedby={fieldErrors.tin ? 'tin-error' : undefined}
                digits={parseTin(formData.tin)}
                format={formatTin}
                parse={(raw) => ({ digits: parseTin(raw) })}
                onChange={({ digits }) => {
                  setFormData((current) => ({ ...current, tin: formatTin(digits) }))
                  setFieldErrors((current) => ({ ...current, tin: '' }))
                }}
              />
              )}
              <FieldError id="tin-error">{fieldErrors.tin}</FieldError>
            </div>

            <div className="form-group full-width">
              <label htmlFor="business_address">Address</label>
              <textarea
                id="business_address"
                rows="3"
                value={formData.business_address || ''}
                onChange={(e) => setFormData({ ...formData, business_address: e.target.value })}
              />
            </div>

            <div className="form-group">
              <label htmlFor="email">Email</label>
              <input
                type="email"
                id="email"
                value={formData.email || ''}
                onChange={(e) => setFormData({ ...formData, email: e.target.value })}
              />
            </div>

            <div className="form-group">
              <label htmlFor="contact_phone">Phone</label>
              <PhoneField
                id="contact_phone"
                countryCode={phone.countryCode}
                digits={phone.digits}
                onChange={(next) => {
                  setPhone(next)
                  setFieldErrors((current) => ({ ...current, contact_phone: '' }))
                }}
                inputProps={{
                  'aria-invalid': fieldErrors.contact_phone ? true : undefined,
                  'aria-describedby': fieldErrors.contact_phone ? 'contact_phone-error' : undefined,
                }}
              />
              <FieldError id="contact_phone-error">{fieldErrors.contact_phone}</FieldError>
            </div>

            <div className="form-group">
              <label htmlFor="contact_person">Contact Person</label>
              <input
                type="text"
                id="contact_person"
                value={formData.contact_person || ''}
                onChange={(e) => setFormData({ ...formData, contact_person: e.target.value })}
              />
            </div>

            <div className="form-group full-width">
              <label htmlFor="nature_of_business">Nature of Business</label>
              <input
                type="text"
                id="nature_of_business"
                value={formData.nature_of_business || ''}
                onChange={(e) => setFormData({ ...formData, nature_of_business: e.target.value })}
              />
            </div>

            <div className="form-group full-width">
              <label htmlFor="goods_services">Goods/Services</label>
              <textarea
                id="goods_services"
                rows="3"
                value={formData.goods_services || ''}
                onChange={(e) => setFormData({ ...formData, goods_services: e.target.value })}
              />
            </div>

            <div className="form-group full-width">
              <label htmlFor="products_services">Products / Services (one per line)</label>
              <textarea
                id="products_services"
                rows="6"
                aria-describedby="products_services_hint"
                value={formData.products_services || ''}
                onChange={(e) => setFormData({ ...formData, products_services: e.target.value })}
                placeholder={'Toner cartridges\nSSD\nKeyboards\nIT repair'}
              />
              <p className="helper-text" id="products_services_hint">
                List each product or service on its own line, e.g., Toner cartridges, SSD, keyboards, IT repair. The BAC matches these to requested items.
              </p>
            </div>

            <div className="form-group full-width">
              <CategorySelector categories={categories} selectedCategories={selectedCategories} onChange={setSelectedCategories} />
              {isApprovedSupplier && (
                <p className="helper-text">
                  Changing your categories sends your account back to the BAC for review. Until the BAC approves
                  the change, your status is Pending Review and you will not see opportunities.
                </p>
              )}
            </div>
          </div>

          <div className="form-actions">
            <button
              type="button"
              className="btn btn-secondary"
              onClick={cancelEdit}
              disabled={saving}
            >
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? 'Saving...' : 'Save Changes'}
            </button>
          </div>
        </form>
      )}
      {categoryConfirm && (
        <ConfirmDialog
          title="Send Profile Changes for BAC Review"
          confirmLabel="Save and Send for Review"
          consequence="Your vendor status returns to Pending Review until the BAC approves your changes. You will not see new opportunities until then. RFQs you have already received are not affected."
          onConfirm={() => { setCategoryConfirm(false); saveProfile() }}
          onCancel={() => setCategoryConfirm(false)}
        >
          <p>The BAC reviews every change to an approved vendor profile before it takes effect for procurement.</p>
        </ConfirmDialog>
      )}
      {resubmitConfirm && (
        <ConfirmDialog
          title="Confirm Document Resubmission"
          confirmLabel="Confirm Resubmit"
          consequence="Your vendor status returns to Pending Review until the BAC verifies the new file."
          onConfirm={() => { handleResubmit(resubmitConfirm.docType); setResubmitConfirm(null) }}
          onCancel={() => setResubmitConfirm(null)}
        >
          <p>Resubmit <strong>{getSupplierDocumentLabel(resubmitConfirm.docType)}</strong> for BAC verification?</p>
          <p className="helper-text">File: {resubmitConfirm.fileName}</p>
        </ConfirmDialog>
      )}
    </div>
  )
}

const SupplierNotifications = ({ supplierId, apiBaseUrl }) => {
  const [notifications, setNotifications] = React.useState([])
  const [loading, setLoading] = React.useState(true)
  const [selectedRfq, setSelectedRfq] = React.useState(null)

  React.useEffect(() => {
    const fetchNotifications = async () => {
      try {
        setLoading(true)
        const response = await apiFetch(`${apiBaseUrl}/api/suppliers/${supplierId}/notifications/`)
        if (response.ok) {
          const data = await response.json()
          setNotifications(data.notifications)
        }
      } catch (error) {
        console.error('Failed to fetch notifications:', error)
      } finally {
        setLoading(false)
      }
    }

    if (supplierId) fetchNotifications()
  }, [supplierId, apiBaseUrl])

  if (loading) return <SkeletonRows count={5} />

  if (selectedRfq) {
    return <SupplierRFQDetail rfq={selectedRfq} supplierId={supplierId} apiBaseUrl={apiBaseUrl} onBack={() => setSelectedRfq(null)} backLabel="Back to Notifications" />
  }

  const today = new Date()
  const groupedNotifications = notifications.reduce((groups, notif) => {
    const created = new Date(notif.created_at)
    const isToday = created.toDateString() === today.toDateString()
    const bucket = isToday ? 'Today' : 'Earlier'
    groups[bucket] = groups[bucket] || []
    groups[bucket].push(notif)
    return groups
  }, {})

  return (
    <div className="supplier-content-inner">
      <div className="supplier-header">
        <h1>Notifications</h1>
        <p>Updates from the BAC about your registration, RFQs and quotations.</p>
      </div>

      {notifications.length > 0 ? (
        <div className="notifications-list">
          {Object.entries(groupedNotifications).map(([bucket, items]) => (
            <div key={bucket} className="notifications-group">
              <span className="admin-nav-section-label notifications-group-label">{bucket}</span>
              {items.map((notif) => (
                <div key={notif.id} className={`notification-item notification-${notif.type}`}>
                  <div className="notification-icon" aria-hidden="true">
                    {notif.type === 'opportunity' && <BriefcaseBusiness size={20} />}
                    {notif.type === 'rfq_received' && <Send size={20} />}
                    {notif.type === 'quotation_submitted' && <CheckCircle size={20} />}
                    {notif.type === 'quotation_review' && <Clock size={20} />}
                    {notif.type === 'quotation_rejected' && <AlertCircle size={20} />}
                    {notif.type === 'profile_approved' && <CheckCircle size={20} />}
                    {!['opportunity', 'rfq_received', 'quotation_submitted', 'quotation_review', 'quotation_rejected', 'profile_approved'].includes(notif.type) && <Bell size={20} />}
                  </div>
                  <div className="notification-content">
                    <h4>{notif.title}</h4>
                    <p>{notif.message}</p>
                    <span className="notification-time">
                      {new Date(notif.created_at).toLocaleDateString()}
                    </span>
                    {notif.related_rfq_id && (
                      <button
                        type="button"
                        className="btn-sm btn-primary"
                        onClick={async () => {
                          const response = await apiFetch(`${apiBaseUrl}/api/suppliers/${supplierId}/rfqs/`)
                          if (response.ok) {
                            const data = await response.json()
                            setSelectedRfq((data.rfqs || []).find((rfq) => rfq.id === notif.related_rfq_id) || null)
                          }
                        }}
                      >
                        View RFQ
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          ))}
        </div>
      ) : (
        <div className="empty-state">
          <Bell size={48} />
          <h3>No notifications</h3>
          <p>You'll receive notifications about quotations and opportunities here.</p>
        </div>
      )}
    </div>
  )
}


const getStoredUser = () => {
  try {
    const stored = authStore.get('eProcureUser')
    if (!stored) return null

    const parsed = JSON.parse(stored)
    if (!parsed || typeof parsed !== 'object' || typeof parsed.role !== 'string' || typeof parsed.username !== 'string') {
      authStore.clear()
      return null
    }

    return parsed
  } catch (error) {
    console.warn('Clearing malformed stored user:', error)
    authStore.clear()
    return null
  }
}

// The name a portal shows for the signed-in account. Login stores `full_name`;
// `name` is kept for sessions stored by older builds.
const accountDisplayName = (user, fallback) => user?.full_name || user?.name || user?.username || fallback

// After "My profile" is saved, keep the stored session in step so the top bar
// and a reload show the new details. Returns the updated user.
const updateStoredUser = (profile) => {
  const stored = getStoredUser()
  if (!stored) return null
  const next = { ...stored, full_name: profile.full_name, email: profile.email, unit_office: profile.unit_office }
  authStore.set('eProcureUser', JSON.stringify(next))
  return next
}

const ProtectedRoute = ({ element, requiredRole }) => {
  const location = useLocation()
  const user = React.useMemo(() => getStoredUser(), [])

  if (!user || (requiredRole && user.role !== requiredRole)) {
    return <Navigate to="/login" state={{ from: location.pathname }} replace />
  }

  return element
}

const AppLayout = () => {
  const location = useLocation()
  const navigate = useNavigate()
  const [user, setUser] = React.useState(getStoredUser())
  const showMainNavbar = !location.pathname.startsWith('/admin') && location.pathname !== '/supplier' && location.pathname !== '/enduser'
  const homeLink = user?.role === 'buyer' ? '/enduser' : '/'
  const [mobileNavOpen, setMobileNavOpen] = React.useState(false)
  const [prevPathname, setPrevPathname] = React.useState(location.pathname)

  // Re-read the stored user and close the mobile nav on navigation. Done
  // during render (React's "adjust state when a prop changes" pattern)
  // rather than in an effect, so it never paints a stale frame first.
  if (prevPathname !== location.pathname) {
    setPrevPathname(location.pathname)
    setUser(getStoredUser())
    setMobileNavOpen(false)
  }

  // A new route starts at the top; client-side navigation would otherwise
  // keep the previous page's scroll position (e.g. login to a portal).
  React.useEffect(() => {
    window.scrollTo(0, 0)
  }, [location.pathname])

  React.useEffect(() => {
    const syncUser = () => setUser(getStoredUser())
    window.addEventListener('storage', syncUser)
    window.addEventListener('focus', syncUser)
    return () => {
      window.removeEventListener('storage', syncUser)
      window.removeEventListener('focus', syncUser)
    }
  }, [])

  return (
    <div className="app">
      <a className="skip-link" href="#main-content">Skip to main content</a>
      {showMainNavbar && (
        <header className="topbar topbar-public">
          <Link to="/" className="topbar-brand" viewTransition>
            <BrandMark />
            <span className="topbar-name">eProcure</span>
            <span className="topbar-portal">Bids and Awards Committee</span>
          </Link>
          <nav className={`public-links ${mobileNavOpen ? 'is-open' : ''}`} id="public-nav-links" aria-label="Main">
            <Link to={homeLink} viewTransition className="index-item" aria-current={location.pathname === homeLink ? 'page' : undefined}>Home</Link>
            <Link to="/opportunities" viewTransition className="index-item" aria-current={location.pathname === '/opportunities' ? 'page' : undefined}>Opportunities</Link>
            <Link to="/process" viewTransition className="index-item" aria-current={location.pathname === '/process' ? 'page' : undefined}>How it works</Link>
            <Link to="/faq" viewTransition className="index-item" aria-current={location.pathname === '/faq' ? 'page' : undefined}>Help & FAQ</Link>
          </nav>
          <div className="topbar-end">
            <ThemeToggle />
            {user ? (
              <button
                type="button"
                className="topbar-logout"
                onClick={() => {
                  const apiBaseUrl = import.meta.env.VITE_API_BASE_URL || 'http://127.0.0.1:8000'
                  apiFetch(`${apiBaseUrl}/api/logout/`, { method: 'POST' }).catch(() => {})
                  authStore.clear()
                  setUser(null)
                  navigate('/login')
                }}
              >
                <LogOut size={15} aria-hidden="true" />
                <span>Log Out</span>
              </button>
            ) : location.pathname === '/login' ? null : (
              <Link to="/login" viewTransition className="topbar-login"><LogIn size={15} aria-hidden="true" /> <span className="topbar-login-text">Log In</span></Link>
            )}
            <button
              type="button"
              className="topbar-menu"
              onClick={() => setMobileNavOpen((open) => !open)}
              aria-expanded={mobileNavOpen}
              aria-controls="public-nav-links"
              aria-label={mobileNavOpen ? 'Close menu' : 'Open menu'}
            >
              {mobileNavOpen ? <X size={18} aria-hidden="true" /> : <Menu size={18} aria-hidden="true" />}
            </button>
          </div>
        </header>
      )}

      <main id="main-content" tabIndex={-1} className={showMainNavbar ? 'view-page' : undefined}>
        <ErrorBoundary resetKey={location.pathname} homeHref="/">
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/process" element={<ProcessGuide />} />
          {/* Public: Purchase Requests the BAC has posted (no sign-in). */}
          <Route path="/opportunities" element={<Opportunities />} />
          <Route path="/faq" element={<FAQ />} />
          <Route path="/login" element={<Login />} />
          <Route path="/forgot-password" element={<ForgotPassword />} />
          <Route path="/reset-password" element={<ResetPassword />} />
          <Route path="/register" element={<Register />} />
          <Route path="/enduser" element={<ProtectedRoute requiredRole="buyer" element={<Buyer />} />} />
          {/* Old End User address, kept so existing bookmarks still work. */}
          <Route path="/buyer" element={<Navigate to="/enduser" replace />} />
          <Route path="/supplier" element={<ProtectedRoute requiredRole="supplier" element={<Supplier />} />} />
          <Route path="/supplier/register" element={<SupplierRegistration />} />
          <Route path="/supplier-invite/:token" element={<SupplierInvitePage />} />
          <Route path="/admin" element={<ProtectedRoute requiredRole="admin" element={<Admin />} />} />
        </Routes>
        </ErrorBoundary>
      </main>
      {!user && <Footer />}
    </div>
  )
}

const App = () => (
  <BrowserRouter>
    <ToastProvider>
      <AppLayout />
    </ToastProvider>
  </BrowserRouter>
)

export default App
