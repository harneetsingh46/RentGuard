
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import apiClient from '../../ApiClient/interceptor.js'
import notify from "../../utils/notify.js"
import Pagination from "../../common/Pagination"
import AddTenantModal from "./AddTenantModal.jsx";
import {
  Pencil,
  Search,
  Upload,
  X,
  FileText,
  FileImage,
  LoaderCircle,
  ReceiptText,
  Clock3,
  CheckCircle2,
  Eye,
} from "lucide-react"

const Tenant = () => {
  const [currentPage, setCurrentPage] = useState(1)
  const PAGE_SIZE = 10
  const navigate = useNavigate()

  const [tenantSearch, setTenantSearch] = useState('')
  const [searchDropdownOpen, setSearchDropdownOpen] = useState(false)
  const searchRef = useRef(null)

  const [tenants, setTenants] = useState([])
  const [history, setHistory] = useState([])
  const [moveOutRequests, setMoveOutRequests] = useState([])
  const [rentalRequests, setRentalRequests] = useState([])
  const [processingRentalId, setProcessingRentalId] = useState(null)
  const [rejectModal, setRejectModal] = useState({ open: false, requestId: null, applicantName: "", reason: "" })

  const [approvingRequestId, setApprovingRequestId] = useState(null)
  const [approvalRequest, setApprovalRequest] = useState(null)
  const [rejectMoveOutModal, setRejectMoveOutModal] = useState({ open: false, request: null, reason: "" })
  const [rejectingMoveOut, setRejectingMoveOut] = useState(false)
  const [viewTenant, setViewTenant] = useState(null)
  const [searchParams] = useSearchParams()
  const initialTab = searchParams.get('tab')
  const [activeSection, setActiveSection] = useState(['active', 'history', 'requests', 'applications'].includes(initialTab) ? initialTab : 'active')

  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')

  const [editModalOpen, setEditModalOpen] = useState(false)
  const [selectedTenant, setSelectedTenant] = useState(null)
  const [addTenantModalOpen, setAddTenantModalOpen] = useState(false)

  const [editForm, setEditForm] = useState({
    fullName: '',
    address: '',
  })

  const [saving, setSaving] = useState(false)

  // Upload-document modal state
  const [uploadTenant, setUploadTenant] = useState(null)
  const [documentName, setDocumentName] = useState('')
  const [documentType, setDocumentType] = useState('agreement')
  const [documentFile, setDocumentFile] = useState(null)
  const [uploadingDocument, setUploadingDocument] = useState(false)
  const [uploadError, setUploadError] = useState('')

  // Fetch tenants for all properties owned by the logged-in owner
  const getTenants = async () => {
    try {
      setLoading(true)
      setError('')

      const propertyResponse = await apiClient.get('/property/')
      const properties = propertyResponse.data.data || []

      const results = await Promise.all(
        properties.map(async (property) => {
          const fetchList = async (url) => {
            try {
              const response = await apiClient.get(url)

              return (response.data.data || []).map((tenant) => ({
                ...tenant,
                propertyName: property.propertyName,
              }))
            } catch (err) {
              if (err.response?.status === 404) {
                return []
              }

              throw err
            }
          }

          const [
            activeTenants,
            pastTenants,
            requestsResponse,
          ] = await Promise.all([
            fetchList(`/property/${property._id}/tenants`),
            fetchList(`/property/${property._id}/tenants/history`),
            apiClient
              .get(`/property/${property._id}/move-out-requests`)
              .catch((err) => {
                if (err.response?.status === 404) {
                  return { data: { data: [] } }
                }

                throw err
              }),
          ])

          const requests = (requestsResponse.data.data || []).map((tenant) => ({
            ...tenant,
            tenant,
            status: tenant.moveOutRequest?.status || "pending",
            requestedAt: tenant.moveOutRequest?.requestedAt || null,
            expiresAt: tenant.moveOutRequest?.expiresAt || null,
            property: property._id,
            propertyName: property.propertyName,
          }))

          return {
            activeTenants,
            pastTenants,
            requests,
          }
        })
      )

      setTenants(results.flatMap((item) => item.activeTenants))
      setHistory(results.flatMap((item) => item.pastTenants))
      setMoveOutRequests(results.flatMap((item) => item.requests))

      // Fetch rental requests for owner's properties
      try {
        const rentalRequestsRes = await apiClient.get('/rental-request/owner-requests')
        setRentalRequests(rentalRequestsRes.data.data || [])
      } catch (reqErr) {
        console.error('Error fetching rental requests:', reqErr)
        setRentalRequests([])
      }
    } catch (err) {
      console.error('Error fetching tenants:', err)

      setError(
        err.response?.data?.message || 'Failed to fetch tenants.'
      )
    } finally {
      setLoading(false)
    }
  }

  // Alias for backward compatibility / callbacks
  const fetchTenants = getTenants

  useEffect(() => {
    getTenants()
  }, [])

  // Open tenant details modal
  const openViewModal = (tenant) => {
    setViewTenant(tenant)
  }

  // Open the edit modal
  const openEditModal = (tenant) => {
    setSelectedTenant(tenant)

    setEditForm({
      fullName: tenant.fullName || '',
      address: tenant.address || '',
    })

    setError('')
    setSuccess('')
    setEditModalOpen(true)
  }

  const closeEditModal = () => {
    if (saving) return

    setEditModalOpen(false)
    setSelectedTenant(null)
  }

  const handleEditChange = (e) => {
    setEditForm((current) => ({
      ...current,
      [e.target.name]: e.target.value,
    }))
  }

  // Save tenant changes
  const handleEditSubmit = async (e) => {
    e.preventDefault()

    if (!selectedTenant) return

    if (!editForm.fullName.trim() || !editForm.address.trim()) {
      setError('Enter the tenant name and address.')
      return
    }

    try {
      setSaving(true)
      setError('')
      setSuccess('')

      await apiClient.put(
        `/property/${selectedTenant.property}/tenants/${selectedTenant._id}`,
        {
          fullName: editForm.fullName.trim(),
          address: editForm.address.trim(),
        }
      )

      setEditModalOpen(false)
      setSelectedTenant(null)
      setSuccess('Tenant updated successfully.')

      notify.success('Tenant updated successfully.')

      await getTenants()
    } catch (err) {
      notify.error(
        err.response?.data?.message || 'Failed to update tenant.'
      )

      setError(
        err.response?.data?.message || 'Failed to update tenant.'
      )
    } finally {
      setSaving(false)
    }
  }

  // Approve move-out request
  const approveMoveOutRequest = async () => {
    if (!approvalRequest) return

    const request = approvalRequest
    const tenantName = request.tenant?.fullName || "this tenant"

    try {
      setApprovingRequestId(request._id)

      await apiClient.patch(
        `/property/${request.property}/move-out-requests/${request._id}/approve`
      )

      setMoveOutRequests((prev) =>
        prev.filter((r) => r._id !== request._id && r.tenant?._id !== request._id)
      )
      setTenants((prev) =>
        prev.filter((t) => t._id !== request._id && t._id !== request.tenant?._id)
      )

      setApprovalRequest(null)

      notify.success(
        `${tenantName}'s move-out request was approved.`
      )

      await getTenants()
    } catch (err) {
      const message =
        err.response?.data?.message ||
        "Unable to approve the move-out request."

      if (err.response?.data?.code === "MOVE_OUT_UNPAID_BILLS") {
        setApprovalRequest(null)
        notify.error(message)
        await getTenants()
      } else {
        notify.error(message)
      }
    } finally {
      setApprovingRequestId(null)
    }
  }

  // Reject move-out request
  const handleRejectMoveOut = async (e) => {
    if (e) e.preventDefault()
    if (!rejectMoveOutModal.request) return

    const { request, reason } = rejectMoveOutModal

    try {
      setRejectingMoveOut(true)

      await apiClient.patch(
        `/property/${request.property}/move-out-requests/${request._id}/reject`,
        { reason: reason.trim() }
      )

      notify.success("Move-out request rejected.")
      setRejectMoveOutModal({ open: false, request: null, reason: "" })
      await getTenants()
    } catch (err) {
      const message =
        err.response?.data?.message || "Failed to reject move-out request."
      notify.error(message)
    } finally {
      setRejectingMoveOut(false)
    }
  }

  // Approve rental application
  const approveRentalRequest = async (requestId) => {
    try {
      setProcessingRentalId(requestId)
      await apiClient.patch(`/rental-request/${requestId}/approve`)
      notify.success("Rental application approved. The tenant has been notified to confirm.")
      await getTenants()
    } catch (err) {
      notify.error(err.response?.data?.message || "Failed to approve application.")
    } finally {
      setProcessingRentalId(null)
    }
  }

  // Reject rental application
  const confirmRejectRentalRequest = async () => {
    if (!rejectModal.requestId) return
    try {
      setProcessingRentalId(rejectModal.requestId)
      await apiClient.patch(`/rental-request/${rejectModal.requestId}/reject`, {
        rejectionReason: rejectModal.reason.trim(),
      })
      notify.success("Rental application rejected.")
      setRejectModal({ open: false, requestId: null, applicantName: "", reason: "" })
      await getTenants()
    } catch (err) {
      notify.error(err.response?.data?.message || "Failed to reject application.")
    } finally {
      setProcessingRentalId(null)
    }
  }

  const displayedTenants =
    activeSection === 'history' ? history : tenants

  const matchingTenants = useMemo(() => {
    const query = tenantSearch.trim().toLowerCase()

    if (!query) return []

    return displayedTenants.filter((tenant) => {
      const searchable = [
        tenant.fullName,
        tenant.email,
        tenant.phone,
        tenant.propertyName,
        tenant.unit?.unitName,
        tenant.address,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()

      return searchable.includes(query)
    }).slice(0, 8)
  }, [displayedTenants, tenantSearch])

  const filteredTenants = useMemo(() => {
    const query = tenantSearch.trim().toLowerCase()

    if (!query) return displayedTenants

    return displayedTenants.filter((tenant) => {
      const searchable = [
        tenant.fullName,
        tenant.email,
        tenant.phone,
        tenant.propertyName,
        tenant.unit?.unitName,
        tenant.address,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()

      return searchable.includes(query)
    })
  }, [displayedTenants, tenantSearch])

  // Tenant pagination
  const tenantTotalPages = Math.ceil(
    filteredTenants.length / PAGE_SIZE
  )

  const safeTenantPage = Math.min(
    currentPage,
    Math.max(tenantTotalPages, 1)
  )

  const paginatedTenants = useMemo(() => {
    const startIndex = (safeTenantPage - 1) * PAGE_SIZE

    return filteredTenants.slice(
      startIndex,
      startIndex + PAGE_SIZE
    )
  }, [filteredTenants, safeTenantPage])

  // Move-out request pagination
  const requestTotalPages = Math.ceil(
    moveOutRequests.length / PAGE_SIZE
  )

  const safeRequestPage = Math.min(
    currentPage,
    Math.max(requestTotalPages, 1)
  )

  const paginatedMoveOutRequests = useMemo(() => {
    const startIndex = (safeRequestPage - 1) * PAGE_SIZE

    return moveOutRequests.slice(
      startIndex,
      startIndex + PAGE_SIZE
    )
  }, [moveOutRequests, safeRequestPage])

  const rentalTotalPages = Math.ceil(rentalRequests.length / PAGE_SIZE)
  const safeRentalPage = Math.min(
    currentPage,
    Math.max(rentalTotalPages, 1)
  )

  const paginatedRentalRequests = useMemo(() => {
    const startIndex = (safeRentalPage - 1) * PAGE_SIZE

    return rentalRequests.slice(
      startIndex,
      startIndex + PAGE_SIZE
    )
  }, [rentalRequests, safeRentalPage])

  useEffect(() => {
    const totalPages =
      activeSection === 'requests'
        ? Math.ceil(moveOutRequests.length / PAGE_SIZE)
        : activeSection === 'applications'
          ? Math.ceil(rentalRequests.length / PAGE_SIZE)
          : Math.ceil(filteredTenants.length / PAGE_SIZE)

    const maxPage = Math.max(totalPages, 1)

    if (currentPage > maxPage) {
      setCurrentPage(maxPage)
    }
  }, [
    activeSection,
    currentPage,
    filteredTenants.length,
    moveOutRequests.length,
    rentalRequests.length,
  ])

  const selectSearchTenant = (tenant) => {
    setTenantSearch(tenant.fullName || '')
    setCurrentPage(1)
    setSearchDropdownOpen(false)
  }

  const openTenantDocuments = (tenant) => {
    setUploadTenant(tenant)
    setDocumentName('')
    setDocumentType('agreement')
    setDocumentFile(null)
    setUploadError('')
  }

  const closeUploadModal = () => {
    if (uploadingDocument) return

    setUploadTenant(null)
    setDocumentName('')
    setDocumentType('agreement')
    setDocumentFile(null)
    setUploadError('')
  }

  const handleDocumentUpload = async (event) => {
    event.preventDefault()

    if (!uploadTenant) return

    if (!documentName.trim()) {
      setUploadError('Please enter a document name.')
      return
    }

    if (documentName.trim().length > 100) {
      setUploadError('Document name cannot exceed 100 characters.')
      return
    }

    if (!documentFile) {
      setUploadError('Please choose a file to upload.')
      return
    }

    const allowedTypes = [
      'application/pdf',
      'image/jpeg',
      'image/png',
      'image/webp',
    ]

    if (!allowedTypes.includes(documentFile.type)) {
      setUploadError('Only PDF, JPG, PNG, and WebP files are supported.')
      return
    }

    if (documentFile.size > 5 * 1024 * 1024) {
      setUploadError('The file must be 5 MB or smaller.')
      return
    }

    const formData = new FormData()

    formData.append('documentName', documentName.trim())
    formData.append('documentType', documentType)
    formData.append('document', documentFile)

    try {
      setUploadingDocument(true)
      setUploadError('')

      await apiClient.post(
        `/document/tenants/${uploadTenant._id}`,
        formData
      )

      notify.success('Document uploaded successfully.')

      const uploadedTenantId = uploadTenant._id
      closeUploadModalAfterSuccess()
      navigate('/owner/documents', { state: { tenantId: uploadedTenantId } })
    } catch (err) {
      const message =
        err.response?.data?.message ||
        'Failed to upload the document.'

      setUploadError(message)
      notify.error(message)
    } finally {
      setUploadingDocument(false)
    }
  }

  const closeUploadModalAfterSuccess = () => {
    setUploadTenant(null)
    setDocumentName('')
    setDocumentType('agreement')
    setDocumentFile(null)
    setUploadError('')
  }

  useEffect(() => {
    const handleOutsideClick = (event) => {
      if (
        searchRef.current &&
        !searchRef.current.contains(event.target)
      ) {
        setSearchDropdownOpen(false)
      }
    }

    document.addEventListener('mousedown', handleOutsideClick)

    return () => {
      document.removeEventListener('mousedown', handleOutsideClick)
    }
  }, [])

  return (
    <div className="mx-auto w-full min-w-0 p-4 sm:p-6 lg:p-8">

      <div className="mb-4 flex flex-col justify-between gap-3 sm:mb-6 sm:flex-row sm:items-center">
        <h1 className="break-words text-xl font-semibold text-gray-900 dark:text-white sm:text-2xl">
          Tenant Management
        </h1>
        <button
          type="button"
          onClick={() => setAddTenantModalOpen(true)}
          className="inline-flex items-center justify-center gap-1.5 rounded-xs bg-yellow-300 px-4 py-2.5 text-sm font-semibold text-black transition hover:bg-yellow-400"
        >
          + Add Tenant
        </button>
      </div>

      {success && (
        <p className="mb-4 text-sm text-green-600 dark:text-green-400">
          {success}
        </p>
      )}

      {/* Navigation tabs */}
      <div className="mb-4 flex flex-wrap gap-x-2 gap-y-1 border-b border-gray-200 dark:border-stone-800 sm:mb-5 sm:gap-3">
        <button
          type="button"
          onClick={() => {
            setCurrentPage(1)
            setTenantSearch('')
            setSearchDropdownOpen(false)
            setActiveSection('active')
            setError('')
            setSuccess('')
          }}
          className={`border-b-2 px-2 py-3 text-sm font-medium sm:px-4 sm:text-base ${activeSection === 'active'
              ? 'border-yellow-400 text-yellow-600 dark:text-yellow-400'
              : 'border-transparent text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-white'
            }`}
        >
          Active Tenants ({tenants.length})
        </button>

        <button
          type="button"
          onClick={() => {
            setCurrentPage(1)
            setTenantSearch('')
            setSearchDropdownOpen(false)
            setActiveSection('history')
            setError('')
            setSuccess('')
          }}
          className={`border-b-2 px-2 py-3 text-sm font-medium sm:px-4 sm:text-base ${activeSection === 'history'
              ? 'border-yellow-400 text-yellow-600 dark:text-yellow-400'
              : 'border-transparent text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-white'
            }`}
        >
          Tenant History ({history.length})
        </button>

        <button
          type="button"
          onClick={() => {
            setCurrentPage(1)
            setTenantSearch('')
            setSearchDropdownOpen(false)
            setActiveSection('requests')
            setError('')
            setSuccess('')
          }}
          className={`border-b-2 px-2 py-3 text-sm font-medium sm:px-4 sm:text-base ${activeSection === 'requests'
              ? 'border-yellow-400 text-yellow-600 dark:text-yellow-400'
              : 'border-transparent text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-white'
            }`}
        >
          Move-out Requests ({
            moveOutRequests.filter(
              (request) => request.status === 'pending'
            ).length
          })
        </button>

        <button
          type="button"
          onClick={() => {
            setCurrentPage(1)
            setTenantSearch('')
            setSearchDropdownOpen(false)
            setActiveSection('applications')
            setError('')
            setSuccess('')
          }}
          className={`border-b-2 px-2 py-3 text-sm font-medium sm:px-4 sm:text-base ${activeSection === 'applications'
              ? 'border-yellow-400 text-yellow-600 dark:text-yellow-400'
              : 'border-transparent text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-white'
            }`}
        >
          Rental Applications ({
            rentalRequests.filter(
              (request) => request.status === 'Pending'
            ).length
          })
        </button>
      </div>

      {/* Search tenants */}
      {(activeSection === 'active' || activeSection === 'history') && (
        <div className="relative mb-4 max-w-xl" ref={searchRef}>
          <label
            htmlFor="tenant-management-search"
            className="sr-only"
          >
            Search tenants
          </label>

          <div className="relative">
            <Search
              size={18}
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-gray-400"
            />

            <input
              id="tenant-management-search"
              type="search"
              value={tenantSearch}
              onChange={(event) => {
                setTenantSearch(event.target.value)
                setCurrentPage(1)
                setSearchDropdownOpen(true)
              }}
              onFocus={() => setSearchDropdownOpen(true)}
              onKeyDown={(event) => {
                if (event.key === 'Escape') {
                  setSearchDropdownOpen(false)
                }

                if (
                  event.key === 'Enter' &&
                  matchingTenants.length > 0
                ) {
                  event.preventDefault()
                  selectSearchTenant(matchingTenants[0])
                }
              }}
              placeholder={
                activeSection === 'history'
                  ? 'Search past tenants by name, email, phone, property, or unit...'
                  : 'Search active tenants by name, email, phone, property, or unit...'
              }
              className="w-full rounded-xs border border-gray-300 bg-white py-3 pl-10 pr-10 text-sm text-gray-900 outline-none focus:border-yellow-400 focus:ring-2 focus:ring-yellow-400/20 dark:border-stone-700 dark:bg-[#1b1b1b] dark:text-white"
              autoComplete="off"
            />
          </div>

          {searchDropdownOpen && tenantSearch.trim() && (
            <div className="absolute z-40 mt-1 max-h-72 w-full overflow-y-auto rounded-xs border border-gray-200 bg-white py-1 shadow-xl dark:border-stone-700 dark:bg-neutral-900">
              {matchingTenants.length ? (
                matchingTenants.map((tenant) => (
                  <button
                    key={`${tenant._id}-${tenant.property}`}
                    type="button"
                    onClick={() => selectSearchTenant(tenant)}
                    className="flex w-full flex-col items-start px-4 py-3 text-left hover:bg-yellow-50 focus:bg-yellow-50 focus:outline-none dark:hover:bg-stone-800 dark:focus:bg-stone-800"
                  >
                    <span className="font-medium text-gray-900 dark:text-white">
                      {tenant.fullName || 'Unnamed tenant'}
                    </span>

                    <span className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
                      {[
                        tenant.propertyName,
                        tenant.unit?.unitName,
                        tenant.email || tenant.phone,
                      ].filter(Boolean).join(' · ')}
                    </span>
                  </button>
                ))
              ) : (
                <p className="px-4 py-3 text-sm text-gray-500 dark:text-gray-400">
                  No matching tenants found.
                </p>
              )}
            </div>
          )}

          {tenantSearch.trim() && !searchDropdownOpen && (
            <p className="mt-2 text-xs text-gray-500 dark:text-gray-400">
              {filteredTenants.length} matching tenant
              {filteredTenants.length === 1 ? '' : 's'}
            </p>
          )}
        </div>
      )}

      {/* Applications section */}
      {activeSection === 'applications' ? (
        loading ? (
          <p className="text-gray-600 dark:text-gray-300">
            Loading rental applications...
          </p>
        ) : rentalRequests.length === 0 ? (
          <div className="rounded-xs border border-gray-200 bg-white p-8 text-center dark:border-stone-800 dark:bg-[#1b1b1b]">
            <Clock3 className="mx-auto text-gray-400" size={28} />

            <p className="mt-3 text-sm text-gray-600 dark:text-gray-300">
              There are no rental applications for your properties right now.
            </p>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
              {paginatedRentalRequests.map((request) => (
                <article
                  key={request._id}
                  className="rounded-xs border border-gray-200 bg-white p-4 shadow-sm dark:border-stone-800 dark:bg-[#1b1b1b] sm:p-5"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <h2 className="text-lg font-semibold text-gray-900 dark:text-white">
                        {request.tenant?.fullName || "Applicant"}
                      </h2>

                      <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
                        {request.property?.propertyName || "Property"} · {request.unit?.unitName || "Unit"} (₹{Number(request.unit?.rent || 0).toLocaleString("en-IN")}/mo)
                      </p>
                    </div>

                    <span className={`rounded-xs px-2.5 py-1 text-xs font-medium capitalize ${request.status === "Pending"
                        ? "bg-amber-50 text-amber-700 dark:bg-amber-400/10 dark:text-amber-400"
                        : request.status === "Approved"
                          ? "bg-blue-50 text-blue-700 dark:bg-blue-400/10 dark:text-blue-400"
                          : request.status === "Accepted"
                            ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-400/10 dark:text-emerald-400"
                            : "bg-gray-100 text-gray-700 dark:bg-stone-800 dark:text-stone-300"
                      }`}>
                      {request.status === "Approved" ? "Approved · Awaiting Tenant Confirmation" : request.status}
                    </span>
                  </div>

                  <dl className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4">
                    <div>
                      <dt className="text-xs uppercase tracking-wide text-gray-500 dark:text-gray-400">
                        Phone
                      </dt>
                      <dd className="mt-1 text-sm font-medium text-gray-800 dark:text-gray-200">
                        {request.tenant?.phone || "—"}
                      </dd>
                    </div>

                    <div>
                      <dt className="text-xs uppercase tracking-wide text-gray-500 dark:text-gray-400">
                        Email
                      </dt>
                      <dd className="mt-1 text-sm font-medium text-gray-800 dark:text-gray-200 truncate">
                        {request.tenant?.email || "—"}
                      </dd>
                    </div>

                    <div>
                      <dt className="text-xs uppercase tracking-wide text-gray-500 dark:text-gray-400">
                        Aadhaar Number
                      </dt>
                      <dd className="mt-1 text-sm font-medium text-gray-800 dark:text-gray-200">
                        {request.tenant?.aadhaarNumber || "Protected"}
                      </dd>
                    </div>

                    <div>
                      <dt className="text-xs uppercase tracking-wide text-gray-500 dark:text-gray-400">
                        Proposed Move-in
                      </dt>
                      <dd className="mt-1 text-sm font-medium text-gray-800 dark:text-gray-200">
                        {request.moveInDate ? new Date(request.moveInDate).toLocaleDateString() : "Immediate"}
                      </dd>
                    </div>
                  </dl>

                  {request.message && (
                    <div className="mt-3 rounded bg-gray-50 p-3 text-xs text-gray-700 dark:bg-stone-800/60 dark:text-stone-300">
                      <span className="font-semibold">Note from applicant:</span> {request.message}
                    </div>
                  )}

                  {request.status === "Pending" && (
                    <div className="mt-4 flex flex-wrap items-center justify-end gap-2 border-t border-gray-100 pt-3 dark:border-stone-800">
                      <button
                        type="button"
                        onClick={() => setRejectModal({ open: true, requestId: request._id, applicantName: request.tenant?.fullName || "Applicant", reason: "" })}
                        disabled={processingRentalId === request._id}
                        className="rounded-xs border border-red-300 px-3 py-1.5 text-xs font-medium text-red-600 hover:bg-red-50 dark:border-red-800 dark:text-red-400 dark:hover:bg-red-950/30 disabled:opacity-50"
                      >
                        Reject
                      </button>

                      <button
                        type="button"
                        onClick={() => approveRentalRequest(request._id)}
                        disabled={processingRentalId === request._id}
                        className="inline-flex items-center gap-1.5 rounded-xs bg-yellow-300 px-4 py-1.5 text-xs font-semibold text-black hover:bg-yellow-400 disabled:cursor-not-allowed disabled:opacity-60"
                      >
                        <CheckCircle2 size={14} />
                        {processingRentalId === request._id ? "Approving..." : "Approve Application"}
                      </button>
                    </div>
                  )}
                </article>
              ))}
            </div>

            <Pagination
              currentPage={safeRentalPage}
              totalItems={rentalRequests.length}
              pageSize={PAGE_SIZE}
              onPageChange={setCurrentPage}
            />
          </>
        )
      ) : activeSection === 'requests' ? (
        loading ? (
          <p className="text-gray-600 dark:text-gray-300">
            Loading move-out requests...
          </p>
        ) : moveOutRequests.length === 0 ? (
          <div className="rounded-xs border border-gray-200 bg-white p-8 text-center dark:border-stone-800 dark:bg-[#1b1b1b]">
            <Clock3 className="mx-auto text-gray-400" size={28} />

            <p className="mt-3 text-sm text-gray-600 dark:text-gray-300">
              There are no move-out requests across your properties.
            </p>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
              {paginatedMoveOutRequests.map((request) => (
                <article
                  key={request._id}
                  className="rounded-xs border border-gray-200 bg-white p-4 shadow-sm dark:border-stone-800 dark:bg-[#1b1b1b] sm:p-5"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <h2 className="text-lg font-semibold text-gray-900 dark:text-white">
                        {request.tenant?.fullName || "Tenant"}
                      </h2>

                      <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
                        {request.propertyName} · {request.unit?.unitName || "Unit"}
                      </p>
                    </div>

                    <span className={`rounded-xs px-2.5 py-1 text-xs font-medium capitalize ${request.status === "pending"
                        ? "bg-amber-50 text-amber-700 dark:bg-amber-400/10 dark:text-amber-400"
                        : request.status === "approved"
                          ? "bg-green-50 text-green-700 dark:bg-green-400/10 dark:text-green-400"
                          : "bg-stone-100 text-stone-700 dark:bg-stone-800 dark:text-stone-300"
                      }`}>
                      {request.status}
                    </span>
                  </div>

                  <dl className="mt-4 grid grid-cols-1 gap-3 border-t border-gray-100 pt-4 text-sm dark:border-stone-800 sm:grid-cols-2">
                    <div>
                      <dt className="text-xs uppercase tracking-wide text-gray-500 dark:text-gray-400">
                        Email
                      </dt>
                      <dd className="mt-1 text-gray-800 dark:text-gray-200 break-all">
                        {request.tenant?.email || "—"}
                      </dd>
                    </div>

                    <div>
                      <dt className="text-xs uppercase tracking-wide text-gray-500 dark:text-gray-400">
                        Phone
                      </dt>
                      <dd className="mt-1 text-gray-800 dark:text-gray-200">
                        {request.tenant?.phone || "—"}
                      </dd>
                    </div>

                    <div>
                      <dt className="text-xs uppercase tracking-wide text-gray-500 dark:text-gray-400">
                        Requested
                      </dt>
                      <dd className="mt-1 text-gray-800 dark:text-gray-200">
                        {request.requestedAt
                          ? new Date(request.requestedAt).toLocaleString("en-IN")
                          : "—"}
                      </dd>
                    </div>

                    <div>
                      <dt className="text-xs uppercase tracking-wide text-gray-500 dark:text-gray-400">
                        Valid until
                      </dt>
                      <dd className="mt-1 text-gray-800 dark:text-gray-200">
                        {request.expiresAt
                          ? new Date(request.expiresAt).toLocaleString("en-IN")
                          : "—"}
                      </dd>
                    </div>
                  </dl>

                  {request.status === "pending" && (
                    <div className="mt-4 flex flex-col gap-3 border-t border-gray-100 pt-4 dark:border-stone-800 sm:flex-row sm:items-center sm:justify-between">
                      <p className="text-xs leading-5 text-gray-500 dark:text-gray-400">
                        Approval is allowed only when every bill for this tenancy is fully paid.
                      </p>

                      <div className="flex shrink-0 items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setRejectMoveOutModal({ open: true, request, reason: "" })}
                          disabled={approvingRequestId === request._id || rejectingMoveOut}
                          className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xs border border-red-500 px-4 py-2.5 text-sm font-medium text-red-600 transition hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-60 dark:border-red-500 dark:text-red-400 dark:hover:bg-red-950/40"
                        >
                          <X size={16} />
                          Reject
                        </button>

                        <button
                          type="button"
                          onClick={() => setApprovalRequest(request)}
                          disabled={approvingRequestId === request._id || rejectingMoveOut}
                          className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xs bg-yellow-300 px-4 py-2.5 text-sm font-medium text-black hover:bg-yellow-400 disabled:cursor-not-allowed disabled:opacity-60"
                        >
                          <CheckCircle2 size={16} />
                          {approvingRequestId === request._id
                            ? "Approving..."
                            : "Approve move-out"}
                        </button>
                      </div>
                    </div>
                  )}
                </article>
              ))}
            </div>

            <Pagination
              currentPage={safeRequestPage}
              totalItems={moveOutRequests.length}
              pageSize={PAGE_SIZE}
              onPageChange={setCurrentPage}
            />
          </>
        )
      ) : loading ? (
        <p className="text-gray-600 dark:text-gray-300">
          Loading tenants...
        </p>
      ) : filteredTenants.length === 0 ? (
        <p className="text-gray-600 dark:text-gray-300">
          {activeSection === 'active'
            ? 'No active tenants found across your properties.'
            : 'No previous tenants found across your properties.'}
        </p>
      ) : (
        <>
          {/* Mobile tenant cards */}
          <div className="grid grid-cols-1 gap-3 sm:gap-4 lg:hidden">
            {paginatedTenants.map((tenant) => (
              <article
                key={tenant._id}
                className="min-w-0 rounded-sm border border-gray-200 bg-white p-3 shadow-sm dark:border-stone-800 dark:bg-[#1b1b1b] sm:p-4"
              >
                <div className="flex min-w-0 items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <h2 className="break-words text-base font-semibold text-gray-900 dark:text-white sm:text-lg">
                      {tenant.fullName}
                    </h2>

                    <p className="mt-1 break-words text-sm text-gray-600 dark:text-gray-400">
                      {tenant.propertyName || 'Property unavailable'}
                    </p>
                  </div>

                  <span className={`shrink-0 rounded-xs px-2 py-1 text-xs font-medium ${tenant.isActive
                      ? 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400'
                      : 'bg-gray-200 text-gray-700 dark:bg-stone-700 dark:text-gray-300'
                    }`}>
                    {tenant.isActive ? 'Active' : 'Moved Out'}
                  </span>
                </div>

                <dl className="mt-3 grid grid-cols-1 gap-x-4 gap-y-3 border-t border-gray-100 pt-3 text-sm dark:border-stone-800 sm:grid-cols-2">
                  <div className="min-w-0">
                    <dt className="text-xs font-medium uppercase tracking-wide text-gray-500 dark:text-gray-400">
                      Unit
                    </dt>
                    <dd className="mt-1 break-words text-gray-800 dark:text-gray-200">
                      {tenant.unit?.unitName || 'Unit unavailable'}
                    </dd>
                  </div>

                  <div className="min-w-0">
                    <dt className="text-xs font-medium uppercase tracking-wide text-gray-500 dark:text-gray-400">
                      Monthly Rent
                    </dt>
                    <dd className="mt-1 break-words text-gray-800 dark:text-gray-200">
                      {tenant.unit?.rent != null
                        ? `₹${tenant.unit.rent}`
                        : 'N/A'}
                    </dd>
                  </div>

                  <div className="min-w-0 sm:col-span-2">
                    <dt className="text-xs font-medium uppercase tracking-wide text-gray-500 dark:text-gray-400">
                      Address
                    </dt>
                    <dd className="mt-1 break-words text-gray-800 dark:text-gray-200">
                      {tenant.address || 'N/A'}
                    </dd>
                  </div>

                  {activeSection === 'history' && (
                    <div className="min-w-0">
                      <dt className="text-xs font-medium uppercase tracking-wide text-gray-500 dark:text-gray-400">
                        Move-out Date
                      </dt>
                      <dd className="mt-1 text-gray-800 dark:text-gray-200">
                        {tenant.moveOutDate
                          ? new Date(tenant.moveOutDate).toLocaleDateString()
                          : 'N/A'}
                      </dd>
                    </div>
                  )}
                </dl>

                {/* History View Details button */}
                {activeSection === 'history' && (
                  <div className="mt-4 border-t border-gray-100 pt-3 dark:border-stone-800">
                    <button
                      type="button"
                      onClick={() => openViewModal(tenant)}
                      aria-label={`View details for ${tenant.fullName}`}
                      className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-xs border border-gray-300 px-3 py-2 text-sm font-medium text-gray-700 transition hover:bg-gray-100 dark:border-stone-700 dark:text-gray-200 dark:hover:bg-stone-800"
                    >
                      <Eye size={16} />
                      View Details
                    </button>
                  </div>
                )}

                {/* Active tenant actions */}
                {activeSection === 'active' && (
                  <div className="mt-4 flex flex-wrap gap-2 border-t border-gray-100 pt-3 dark:border-stone-800">

                    <button
                      type="button"
                      onClick={() => openViewModal(tenant)}
                      aria-label={`View details for ${tenant.fullName}`}
                      title="View tenant details"
                      className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-xs border border-gray-300 px-2.5 py-2 text-gray-700 transition hover:bg-gray-100 dark:border-stone-700 dark:text-gray-200 dark:hover:bg-stone-800"
                    >
                      <Eye size={16} />
                      <span className="text-sm">View</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => openEditModal(tenant)}
                      aria-label={`Edit ${tenant.fullName}`}
                      title="Edit tenant"
                      className="inline-flex min-h-10 items-center justify-center rounded-xs border border-black bg-yellow-300 p-2 text-gray-900 transition hover:bg-yellow-400 dark:text-gray-900"
                    >
                      <Pencil size={17} />
                      <span className="ml-2 text-sm">Edit</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => navigate(`/owner/bill?propertyId=${tenant.property}&tenantId=${tenant._id}`)}
                      aria-label={`View bills for ${tenant.fullName}`}
                      title="View bills"
                      className="inline-flex min-h-10 items-center justify-center rounded-xs border border-gray-300 p-2 text-gray-700 transition hover:bg-gray-100 dark:border-stone-700 dark:text-gray-200 dark:hover:bg-stone-800"
                    >
                      <ReceiptText size={17} />
                      <span className="ml-2 text-sm">Bills</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => openTenantDocuments(tenant)}
                      aria-label={`Upload document for ${tenant.fullName}`}
                      title="Upload document"
                      className="inline-flex min-h-10 items-center justify-center rounded-xs border border-gray-300 p-2 text-gray-700 transition hover:bg-gray-100 dark:border-stone-700 dark:text-gray-200 dark:hover:bg-stone-800"
                    >
                      <Upload size={17} />
                      <span className="ml-2 text-sm">Upload Document</span>
                    </button>
                  </div>
                )}
              </article>
            ))}
          </div>

          {/* Desktop tenant table */}
          <div className="hidden overflow-x-auto rounded-xs border border-gray-200 dark:border-stone-800 lg:block">
            <table className="w-full text-left text-sm">
              <thead className="bg-gray-100 text-gray-700 dark:bg-stone-900 dark:text-gray-300">
                <tr>
                  <th className="px-4 py-3 font-semibold">Tenant Name</th>
                  <th className="px-4 py-3 font-semibold">Property</th>
                  <th className="px-4 py-3 font-semibold">Unit</th>
                  <th className="px-4 py-3 font-semibold">Address</th>
                  <th className="px-4 py-3 font-semibold">Monthly Rent</th>

                  {activeSection === 'history' && (
                    <th className="px-4 py-3 font-semibold">Move-out Date</th>
                  )}

                  <th className="px-4 py-3 font-semibold">Status</th>
                  <th className="px-4 py-3 font-semibold">Actions</th>
                </tr>
              </thead>

              <tbody className="divide-y divide-gray-200 bg-white dark:divide-stone-800 dark:bg-[#1b1b1b]">
                {paginatedTenants.map((tenant) => (
                  <tr
                    key={tenant._id}
                    className="text-gray-700 hover:bg-gray-50 dark:text-gray-300 dark:hover:bg-stone-900"
                  >
                    <td className="whitespace-nowrap px-4 py-3 font-medium text-gray-900 dark:text-white">
                      {tenant.fullName}
                    </td>

                    <td className="whitespace-nowrap px-4 py-3">
                      {tenant.propertyName}
                    </td>

                    <td className="whitespace-nowrap px-4 py-3">
                      {tenant.unit?.unitName || 'Unit unavailable'}
                    </td>

                    <td className="px-4 py-3">
                      {tenant.address}
                    </td>

                    <td className="whitespace-nowrap px-4 py-3">
                      {tenant.unit?.rent != null
                        ? `₹${tenant.unit.rent}`
                        : 'N/A'}
                    </td>

                    {activeSection === 'history' && (
                      <td className="whitespace-nowrap px-4 py-3">
                        {tenant.moveOutDate
                          ? new Date(tenant.moveOutDate).toLocaleDateString()
                          : 'N/A'}
                      </td>
                    )}

                    <td className="whitespace-nowrap px-4 py-3">
                      <span className={`rounded-xs px-2 py-1 text-xs font-medium ${tenant.isActive
                          ? 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400'
                          : 'bg-gray-200 text-gray-700 dark:bg-stone-700 dark:text-gray-300'
                        }`}>
                        {tenant.isActive ? 'Active' : 'Moved Out'}
                      </span>
                    </td>

                    <td className="whitespace-nowrap px-4 py-3">
                      <div className="flex items-center gap-2">

                        {/* View button for active and history */}
                        <button
                          type="button"
                          onClick={() => openViewModal(tenant)}
                          aria-label={`View details for ${tenant.fullName}`}
                          title="View tenant details"
                          className="inline-flex items-center justify-center rounded-xs border border-gray-300 p-2 text-gray-700 transition hover:bg-gray-100 dark:border-stone-700 dark:text-gray-200 dark:hover:bg-stone-800"
                        >
                          <Eye size={16} />
                        </button>

                        {activeSection === 'active' && (
                          <>
                            <button
                              type="button"
                              onClick={() => openEditModal(tenant)}
                              aria-label={`Edit ${tenant.fullName}`}
                              title="Edit tenant"
                              className="inline-flex items-center justify-center rounded-xs border border-black bg-yellow-300 p-2 text-gray-900 transition hover:bg-yellow-400"
                            >
                              <Pencil size={17} />
                            </button>

                            <button
                              type="button"
                              onClick={() => navigate(`/owner/bill?propertyId=${tenant.property}&tenantId=${tenant._id}`)}
                              aria-label={`View bills for ${tenant.fullName}`}
                              title="View bills"
                              className="inline-flex items-center justify-center rounded-xs border border-gray-300 p-2 text-gray-700 transition hover:bg-gray-100 dark:border-stone-700 dark:text-gray-200 dark:hover:bg-stone-800"
                            >
                              <ReceiptText size={17} />
                            </button>

                            <button
                              type="button"
                              onClick={() => openTenantDocuments(tenant)}
                              aria-label={`Upload document for ${tenant.fullName}`}
                              title="Upload document"
                              className="inline-flex items-center justify-center gap-2 rounded-xs border border-gray-300 px-3 py-2 text-gray-700 transition hover:bg-gray-100 dark:border-stone-700 dark:text-gray-200 dark:hover:bg-stone-800"
                            >
                              <Upload size={16} />
                              <span>Upload Document</span>
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <Pagination
            currentPage={safeTenantPage}
            totalItems={filteredTenants.length}
            pageSize={PAGE_SIZE}
            onPageChange={setCurrentPage}
          />
        </>
      )}

      {/* Tenant details modal */}
      {viewTenant && (
        <div
          className="fixed inset-0 z-[80] flex items-center justify-center overflow-y-auto bg-black/60 p-3 backdrop-blur-sm sm:p-4"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) {
              setViewTenant(null)
            }
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="view-tenant-title"
            className="my-auto max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-xl border border-gray-200 bg-white text-gray-900 shadow-2xl dark:border-stone-700 dark:bg-[#1b1b1b] dark:text-white"
          >
            <div className="flex items-center justify-between border-b border-gray-200 p-5 dark:border-stone-800">
              <div>
                <h2
                  id="view-tenant-title"
                  className="text-xl font-semibold"
                >
                  Tenant Details
                </h2>

                <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
                  Complete tenancy information
                </p>
              </div>

              <button
                type="button"
                onClick={() => setViewTenant(null)}
                aria-label="Close tenant details"
                className="rounded-xs p-2 text-gray-500 transition hover:bg-gray-100 hover:text-gray-900 dark:text-gray-400 dark:hover:bg-stone-800 dark:hover:text-white"
              >
                <X size={20} />
              </button>
            </div>

            <div className="p-5">
              <div className="mb-5 rounded-sm border border-gray-200 bg-gray-50 p-4 dark:border-stone-800 dark:bg-[#111111]">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="text-xs font-medium uppercase tracking-wide text-gray-500 dark:text-gray-400">
                      Tenant Name
                    </p>

                    <h3 className="mt-1 text-lg font-semibold text-gray-900 dark:text-white">
                      {viewTenant.fullName || "N/A"}
                    </h3>
                  </div>

                  <span className={`rounded-xs px-3 py-1 text-xs font-medium ${viewTenant.isActive
                      ? "bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400"
                      : "bg-gray-200 text-gray-700 dark:bg-stone-700 dark:text-gray-200"
                    }`}>
                    {viewTenant.isActive ? "Active" : "Moved Out"}
                  </span>
                </div>
              </div>

              <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {[
                  ["Email", viewTenant.email],
                  ["Phone", viewTenant.phone],
                  ["Property", viewTenant.propertyName],
                  ["Unit", viewTenant.unit?.unitName],
                  [
                    "Monthly Rent",
                    viewTenant.unit?.rent != null
                      ? `₹${viewTenant.unit.rent}`
                      : null,
                  ],
                  ["Address", viewTenant.address],
                  [
                    "Move-in Date",
                    viewTenant.moveInDate
                      ? new Date(viewTenant.moveInDate).toLocaleDateString("en-IN")
                      : null,
                  ],
                  [
                    "Move-out Date",
                    viewTenant.moveOutDate
                      ? new Date(viewTenant.moveOutDate).toLocaleDateString("en-IN")
                      : null,
                  ],
                ].map(([label, value]) => (
                  <div
                    key={label}
                    className="min-w-0 rounded-sm border border-gray-200 p-3 dark:border-stone-800"
                  >
                    <dt className="text-xs font-medium uppercase tracking-wide text-gray-500 dark:text-gray-400">
                      {label}
                    </dt>

                    <dd className="mt-1 break-words text-sm font-medium text-gray-900 dark:text-gray-100">
                      {value || "N/A"}
                    </dd>
                  </div>
                ))}
              </dl>
            </div>

            <div className="flex justify-end border-t border-gray-200 p-4 dark:border-stone-800">
              <button
                type="button"
                onClick={() => setViewTenant(null)}
                className="rounded-xs bg-yellow-300 px-5 py-2 text-sm font-semibold text-black transition hover:bg-yellow-400"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Move-out approval confirmation modal */}
      {approvalRequest && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
          onMouseDown={(event) => {
            if (
              event.target === event.currentTarget &&
              !approvingRequestId
            ) {
              setApprovalRequest(null)
            }
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="approve-moveout-title"
            aria-describedby="approve-moveout-description"
            className="w-full max-w-md overflow-hidden rounded-xl border border-gray-200 bg-white text-gray-900 shadow-2xl dark:border-stone-700 dark:bg-[#1b1b1b] dark:text-white"
          >
            <div className="flex items-start justify-between border-b border-gray-200 p-5 dark:border-stone-800">
              <div className="flex items-center gap-3">
                <span className="flex h-11 w-11 items-center justify-center rounded-full bg-yellow-300/10 text-yellow-300">
                  <CheckCircle2 size={22} />
                </span>

                <div>
                  <h2 id="approve-moveout-title" className="text-lg font-semibold">
                    Approve move-out request?
                  </h2>

                  <p className="mt-1 text-sm text-gray-500 dark:text-stone-400">
                    Please review before continuing.
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setApprovalRequest(null)}
                disabled={Boolean(approvingRequestId)}
                aria-label="Close confirmation modal"
                className="rounded-md p-2 text-gray-500 transition hover:bg-gray-100 hover:text-gray-900 disabled:opacity-50 dark:text-stone-400 dark:hover:bg-stone-800 dark:hover:text-white"
              >
                <X size={19} />
              </button>
            </div>

            <div className="space-y-4 p-5">
              <div className="rounded-sm border border-gray-200 bg-gray-50 p-4 dark:border-stone-700 dark:bg-[#111111]">
                <p className="text-xs font-medium uppercase tracking-wider text-gray-500 dark:text-stone-400">
                  Tenant
                </p>

                <p className="mt-1 font-semibold text-gray-900 dark:text-white">
                  {approvalRequest.tenant?.fullName || "Tenant"}
                </p>

                <p className="mt-1 text-sm text-gray-500 dark:text-stone-400">
                  {approvalRequest.propertyName || "Property"} · {approvalRequest.unit?.unitName || "Unit"}
                </p>
              </div>

              <div
                id="approve-moveout-description"
                className="rounded-sm border border-amber-300 bg-amber-50 p-4 text-sm leading-6 text-amber-900 dark:border-amber-500/30 dark:bg-amber-400/10 dark:text-amber-100"
              >
                Approving this request will immediately end the tenant's active
                tenancy and make the unit available, provided all bills are fully paid.
                The tenant's current session will also be invalidated.
              </div>

              <p className="text-xs leading-5 text-gray-500 dark:text-stone-400">
                If any bill is unpaid or reserved in checkout, the backend will
                reject the approval and the tenancy will remain active.
              </p>
            </div>

            <div className="flex flex-col-reverse gap-2 border-t border-gray-200 p-5 sm:flex-row sm:justify-end dark:border-stone-800">
              <button
                type="button"
                onClick={() => setApprovalRequest(null)}
                disabled={Boolean(approvingRequestId)}
                className="rounded-sm border border-gray-300 px-4 py-2.5 text-sm font-medium text-gray-700 transition hover:bg-gray-100 disabled:cursor-not-allowed disabled:opacity-50 dark:border-stone-600 dark:text-stone-200 dark:hover:bg-stone-800"
              >
                Cancel
              </button>

              <button
                type="button"
                onClick={approveMoveOutRequest}
                disabled={Boolean(approvingRequestId)}
                className="inline-flex items-center justify-center gap-2 rounded-sm bg-yellow-300 px-4 py-2.5 text-sm font-semibold text-black transition hover:bg-yellow-400 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {approvingRequestId ? (
                  <>
                    <LoaderCircle size={16} className="animate-spin" />
                    Approving...
                  </>
                ) : (
                  <>
                    <CheckCircle2 size={16} />
                    Approve move-out
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Upload document modal */}
      {uploadTenant && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center overflow-y-auto bg-black/60 p-3 backdrop-blur-sm sm:p-4"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) {
              closeUploadModal()
            }
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="upload-tenant-document-title"
            className="my-auto w-full max-w-xl rounded-xs border border-gray-200 bg-white shadow-2xl dark:border-stone-800 dark:bg-[#1b1b1b]"
          >
            <div className="flex items-center justify-between border-b border-gray-200 p-4 dark:border-stone-800 sm:p-5">
              <div className="flex min-w-0 items-center gap-3">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded bg-yellow-300 text-black">
                  <Upload size={19} />
                </span>

                <div className="min-w-0">
                  <h2
                    id="upload-tenant-document-title"
                    className="text-lg font-semibold text-gray-900 dark:text-white"
                  >
                    Upload Document
                  </h2>

                  <p className="truncate text-sm text-gray-500 dark:text-gray-400">
                    For {uploadTenant.fullName || 'Selected tenant'}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={closeUploadModal}
                disabled={uploadingDocument}
                aria-label="Close upload modal"
                className="rounded-xs p-2 text-gray-500 hover:bg-gray-100 disabled:opacity-50 dark:hover:bg-stone-800"
              >
                <X size={19} />
              </button>
            </div>

            <form
              onSubmit={handleDocumentUpload}
              className="space-y-4 p-4 sm:p-5"
            >
              {uploadError && (
                <p
                  role="alert"
                  className="rounded border border-red-300 bg-red-50 p-3 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/30 dark:text-red-300"
                >
                  {uploadError}
                </p>
              )}

              <div className="rounded-xs border border-gray-200 bg-gray-50 p-3 text-sm dark:border-stone-800 dark:bg-neutral-900">
                <p className="font-medium text-gray-900 dark:text-white">
                  {uploadTenant.propertyName || 'Property'}
                </p>

                <p className="mt-1 text-gray-500 dark:text-gray-400">
                  {uploadTenant.unit?.unitName || 'Unit unavailable'}
                </p>
              </div>

              <div>
                <label
                  htmlFor="tenant-modal-document-name"
                  className="mb-1.5 block text-sm font-medium text-gray-700 dark:text-gray-300"
                >
                  Document name
                </label>

                <input
                  id="tenant-modal-document-name"
                  type="text"
                  value={documentName}
                  onChange={(event) => setDocumentName(event.target.value)}
                  placeholder="e.g. Rental Agreement"
                  maxLength={100}
                  required
                  className="w-full rounded border border-gray-300 bg-white px-3 py-2 text-gray-900 outline-none focus:border-yellow-400 dark:border-stone-700 dark:bg-neutral-900 dark:text-white"
                />
              </div>

              <div>
                <label
                  htmlFor="tenant-modal-document-type"
                  className="mb-1.5 block text-sm font-medium text-gray-700 dark:text-gray-300"
                >
                  Document type
                </label>

                <select
                  id="tenant-modal-document-type"
                  value={documentType}
                  onChange={(event) => setDocumentType(event.target.value)}
                  className="w-full rounded border border-gray-300 bg-white px-3 py-2 text-gray-900 outline-none focus:border-yellow-400 dark:border-stone-700 dark:bg-neutral-900 dark:text-white"
                >
                  <option value="agreement">Rental Agreement</option>
                  <option value="ownership">Ownership Document</option>
                  <option value="tax">Tax Document</option>
                  <option value="other">Other</option>
                </select>
              </div>

              <div>
                <label
                  htmlFor="tenant-modal-document-file"
                  className="mb-1.5 block text-sm font-medium text-gray-700 dark:text-gray-300"
                >
                  Select file
                </label>

                <input
                  id="tenant-modal-document-file"
                  type="file"
                  accept=".pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/jpeg,image/png,image/webp"
                  onChange={(event) => setDocumentFile(event.target.files?.[0] || null)}
                  required
                  className="w-full rounded border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 file:mr-3 file:rounded file:border-0 file:bg-yellow-300 file:px-3 file:py-1.5 file:font-medium file:text-black dark:border-stone-700 dark:bg-neutral-900 dark:text-white"
                />

                <p className="mt-1.5 text-xs text-gray-500 dark:text-gray-400">
                  PDF, JPG, PNG, or WebP · Maximum size: 5 MB
                </p>
              </div>

              {documentFile && (
                <div className="flex min-w-0 items-center gap-3 rounded border border-gray-200 p-3 dark:border-stone-800">
                  {documentFile.type === 'application/pdf'
                    ? <FileText size={18} className="shrink-0 text-red-500" />
                    : <FileImage size={18} className="shrink-0 text-blue-500" />}

                  <span className="min-w-0 flex-1 break-all text-sm text-gray-700 dark:text-gray-200">
                    {documentFile.name}
                  </span>

                  <span className="shrink-0 text-xs text-gray-500">
                    {(documentFile.size / (1024 * 1024)).toFixed(2)} MB
                  </span>

                  <button
                    type="button"
                    aria-label="Remove selected file"
                    onClick={() => {
                      setDocumentFile(null)

                      const input = window.document.getElementById(
                        'tenant-modal-document-file'
                      )

                      if (input) input.value = ''
                    }}
                    className="text-gray-500 hover:text-red-500"
                  >
                    <X size={17} />
                  </button>
                </div>
              )}

              <div className="flex flex-col-reverse gap-2 border-t border-gray-200 pt-4 dark:border-stone-800 sm:flex-row sm:justify-end">
                <button
                  type="button"
                  onClick={closeUploadModal}
                  disabled={uploadingDocument}
                  className="rounded-xs border border-gray-300 px-4 py-2 text-gray-700 hover:bg-gray-100 disabled:opacity-50 dark:border-stone-700 dark:text-gray-300 dark:hover:bg-stone-800"
                >
                  Cancel
                </button>

                <button
                  type="submit"
                  disabled={uploadingDocument}
                  className="inline-flex items-center justify-center gap-2 rounded-xs bg-yellow-300 px-4 py-2 font-medium text-black hover:bg-yellow-400 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {uploadingDocument ? (
                    <>
                      <LoaderCircle size={16} className="animate-spin" />
                      Uploading...
                    </>
                  ) : (
                    <>
                      <Upload size={16} />
                      Upload Document
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit tenant modal */}
      {editModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/50 p-3 backdrop-blur-sm sm:p-4"
          onClick={closeEditModal}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="edit-tenant-title"
            className="my-auto flex max-h-[calc(100dvh-1.5rem)] w-full max-w-lg flex-col overflow-hidden rounded-xl border border-gray-200 bg-white shadow-2xl dark:border-stone-800 dark:bg-[#1b1b1b] sm:max-h-[calc(100dvh-2rem)]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-gray-200 p-4 dark:border-stone-800 sm:p-6">
              <h2
                id="edit-tenant-title"
                className="text-xl font-semibold text-gray-900 dark:text-white sm:text-2xl"
              >
                Edit Tenant
              </h2>

              <button
                type="button"
                onClick={closeEditModal}
                disabled={saving}
                aria-label="Close edit tenant modal"
                className="rounded-xs px-3 py-2 text-gray-500 hover:bg-gray-100 dark:hover:bg-stone-800"
              >
                ✕
              </button>
            </div>

            <form
              onSubmit={handleEditSubmit}
              className="min-h-0 space-y-4 overflow-y-auto p-4 sm:p-6"
            >
              {error && (
                <p className="text-sm text-red-500">
                  {error}
                </p>
              )}

              <div>
                <label className="mb-1 block text-sm font-medium text-gray-700 dark:text-gray-300">
                  Full Name
                </label>

                <input
                  name="fullName"
                  value={editForm.fullName}
                  onChange={handleEditChange}
                  required
                  className="w-full rounded-xs border border-gray-300 bg-white px-3 py-2 text-gray-900 outline-none focus:border-yellow-400 dark:border-stone-700 dark:bg-stone-900 dark:text-white"
                />
              </div>

              <div>
                <label className="mb-1 block text-sm font-medium text-gray-700 dark:text-gray-300">
                  Address
                </label>

                <textarea
                  name="address"
                  value={editForm.address}
                  onChange={handleEditChange}
                  required
                  rows={3}
                  className="w-full rounded-xs border border-gray-300 bg-white px-3 py-2 text-gray-900 outline-none focus:border-yellow-400 dark:border-stone-700 dark:bg-stone-900 dark:text-white"
                />
              </div>

              <div className="flex flex-col-reverse gap-2 border-t border-gray-200 pt-4 dark:border-stone-800 sm:flex-row sm:justify-end sm:gap-3">
                <button
                  type="button"
                  onClick={closeEditModal}
                  disabled={saving}
                  className="w-full rounded-xs border border-gray-300 px-4 py-2 text-gray-700 hover:bg-gray-100 disabled:opacity-50 dark:border-stone-700 dark:text-gray-300 dark:hover:bg-stone-800 sm:w-auto"
                >
                  Cancel
                </button>

                <button
                  type="submit"
                  disabled={saving}
                  className="w-full rounded-xs bg-yellow-400 px-4 py-2 font-medium text-black hover:bg-yellow-500 disabled:opacity-50 sm:w-auto"
                >
                  {saving ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Reject Rental Application Modal */}
      {rejectModal.open && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
          onClick={() => {
            if (!processingRentalId) setRejectModal({ open: false, requestId: null, applicantName: "", reason: "" })
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            className="w-full max-w-md rounded-xs border border-gray-200 bg-white p-5 shadow-2xl dark:border-stone-800 dark:bg-[#1b1b1b]"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-lg font-semibold text-gray-900 dark:text-white">
              Reject Rental Application
            </h3>
            <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
              Are you sure you want to reject the application from <span className="font-medium text-gray-800 dark:text-white">{rejectModal.applicantName}</span>?
            </p>

            <div className="mt-4">
              <label htmlFor="rejectReason" className="block text-xs font-medium text-gray-700 dark:text-gray-300">
                Reason for Rejection <span className="text-gray-400">(optional)</span>
              </label>
              <textarea
                id="rejectReason"
                rows={3}
                value={rejectModal.reason}
                onChange={(e) => setRejectModal(prev => ({ ...prev, reason: e.target.value }))}
                placeholder="e.g. Unit is already booked or move-in date conflicts."
                className="mt-1 w-full rounded border border-gray-300 bg-white p-2.5 text-sm outline-none focus:border-yellow-400 dark:border-stone-700 dark:bg-stone-900 dark:text-white"
              />
            </div>

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRejectModal({ open: false, requestId: null, applicantName: "", reason: "" })}
                disabled={Boolean(processingRentalId)}
                className="rounded-xs border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-100 dark:border-stone-700 dark:text-stone-300 dark:hover:bg-stone-800"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={confirmRejectRentalRequest}
                disabled={Boolean(processingRentalId)}
                className="rounded-xs bg-red-600 px-4 py-2 text-sm font-medium text-white hover:bg-red-700 disabled:opacity-50"
              >
                {processingRentalId ? "Rejecting..." : "Confirm Reject"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Reject Move-out Request Modal */}
      {rejectMoveOutModal.open && rejectMoveOutModal.request && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
          onClick={(e) => e.stopPropagation()}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="reject-moveout-modal-title"
            className="w-full max-w-md rounded-xs border border-gray-200 bg-white p-5 shadow-2xl dark:border-stone-800 dark:bg-[#1b1b1b]"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 id="reject-moveout-modal-title" className="text-lg font-semibold text-gray-900 dark:text-white">
              Reject Move-out Request
            </h3>
            <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
              Are you sure you want to reject the move-out request for <span className="font-medium text-gray-800 dark:text-white">{rejectMoveOutModal.request.tenant?.fullName || "this tenant"}</span>?
            </p>

            <form onSubmit={handleRejectMoveOut} className="mt-4">
              <div>
                <label htmlFor="moveoutRejectReason" className="block text-xs font-medium text-gray-700 dark:text-gray-300">
                  Reason for Rejection <span className="text-gray-400">(optional, max 300 chars)</span>
                </label>
                <textarea
                  id="moveoutRejectReason"
                  rows={3}
                  maxLength={300}
                  value={rejectMoveOutModal.reason}
                  onChange={(e) => setRejectMoveOutModal(prev => ({ ...prev, reason: e.target.value }))}
                  placeholder="e.g. Pending physical inspection or unresolved damage."
                  className="mt-1 w-full rounded border border-gray-300 bg-white p-2.5 text-sm outline-none focus:border-yellow-400 dark:border-stone-700 dark:bg-stone-900 dark:text-white"
                />
                <p className="mt-1 text-right text-xs text-gray-400">
                  {rejectMoveOutModal.reason.length}/300
                </p>
              </div>

              <div className="mt-5 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setRejectMoveOutModal({ open: false, request: null, reason: "" })}
                  disabled={rejectingMoveOut}
                  className="rounded-xs border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-100 disabled:opacity-50 dark:border-stone-700 dark:text-stone-300 dark:hover:bg-stone-800"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={rejectingMoveOut}
                  className="inline-flex items-center justify-center gap-2 rounded-xs bg-red-600 px-4 py-2 text-sm font-medium text-white hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {rejectingMoveOut ? (
                    <>
                      <LoaderCircle size={15} className="animate-spin" />
                      Rejecting...
                    </>
                  ) : (
                    "Confirm Reject"
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <AddTenantModal
        isOpen={addTenantModalOpen}
        onClose={() => setAddTenantModalOpen(false)}
        onSuccess={getTenants}
      />
    </div>
  )
}

export default Tenant
