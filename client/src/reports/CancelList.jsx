// pages/reports/CancelList.jsx
import React, { useState, useEffect } from "react";
import {
  Search,
  Filter,
  Download,
  Eye,
  Edit,
  Trash2,
  ChevronDown,
  MoreVertical,
  Phone,
  Calendar,
  CheckCircle,
  UserCheck,
  CalendarDays,
  MessageCircle,
  AlertCircle,
  RotateCcw,
  XCircle,
} from "lucide-react";
import { Link, useNavigate } from "react-router-dom";
import "./ReportList.css";
import { admissionAPI, facultyAPI, courseAPI, setupAPI } from "../services/api";

const CancelList = () => {
  const navigate = useNavigate();
  const user = JSON.parse(localStorage.getItem("user"));
  const basePath = user?.role === "faculty" || user?.role === "instructor"
    ? "/faculty"
    : "/admin";

  // State variables
  const [admissions, setAdmissions] = useState([]);
  const [filteredAdmissions, setFilteredAdmissions] = useState([]);
  const [searchTerm, setSearchTerm] = useState("");
  const [selectedCourse, setSelectedCourse] = useState("all");
  const [selectedBatch, setSelectedBatch] = useState("all");
  const [selectedFaculty, setSelectedFaculty] = useState("all");
  const [showStatusModal, setShowStatusModal] = useState(false);
  const [selectedStudent, setSelectedStudent] = useState(null);
  const [statusReason, setStatusReason] = useState("");
  const [processingStatus, setProcessingStatus] = useState(false);
  const [dateRange, setDateRange] = useState({
    startDate: "",
    endDate: "",
  });
  const [showDateFilter, setShowDateFilter] = useState(false);
  const [sortConfig, setSortConfig] = useState({
    key: "admissionNo",
    direction: "desc",
  });
  const [openDropdown, setOpenDropdown] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [pagination, setPagination] = useState({
    page: 1,
    limit: 10,
    total: 0,
    totalPages: 1,
  });

  const [showWhatsAppModal, setShowWhatsAppModal] = useState(false);
  const [selectedAdmissionForWhatsApp, setSelectedAdmissionForWhatsApp] = useState(null);
  const [selectedIds, setSelectedIds] = useState([]);
  const [bulkDeleting, setBulkDeleting] = useState(false);

  const [courses, setCourses] = useState([]);
  const [batches, setBatches] = useState([]);
  const [facultyMembers, setFacultyMembers] = useState([]);
  const [loadingFilters, setLoadingFilters] = useState(false);
  const [debouncedSearchTerm, setDebouncedSearchTerm] = useState("");
  const [appliedDateRange, setAppliedDateRange] = useState({ startDate: "", endDate: "" });

  const formatTime = (time) => {
    if (!time) return "";
    const [hours, minutes] = time.split(':');
    const h = parseInt(hours);
    const ampm = h >= 12 ? 'PM' : 'AM';
    const h12 = h % 12 || 12;
    return `${h12}:${minutes} ${ampm}`;
  };

  const fetchFilterData = async () => {
    try {
      setLoadingFilters(true);
      const [courseRes, setupRes, facultyRes] = await Promise.all([
        courseAPI.getActiveCourses(),
        setupAPI.getAll(),
        facultyAPI.getFaculty({ limit: 100, status: "active" }),
      ]);
      if (courseRes.data.success) setCourses(courseRes.data.data || []);
      if (setupRes.data.success) setBatches(setupRes.data.data.batches || []);
      if (facultyRes.data.success) setFacultyMembers(facultyRes.data.data || []);
    } catch (err) {
      console.error("Failed to load filter data:", err);
    } finally {
      setLoadingFilters(false);
    }
  };

  // Field mapping for sorting
  const fieldMapping = {
    studentId: "admissionNo",
    name: "fullName",
    course: "course",
    admissionDate: "admissionDate",
  };

  // Fetch cancelled admissions from backend
  const fetchCancelledAdmissions = async () => {
    try {
      setLoading(true);

      const params = {
        page: pagination.page,
        limit: pagination.limit,
        status: "cancelled", // Filter by cancelled status
      };

      if (debouncedSearchTerm) params.search = debouncedSearchTerm;
      if (selectedCourse !== "all") params.course = selectedCourse;
      if (selectedBatch !== "all") params.batch = selectedBatch;
      if (selectedFaculty !== "all") params.faculty = selectedFaculty;
      if (appliedDateRange.startDate) params.startDate = appliedDateRange.startDate;
      if (appliedDateRange.endDate) params.endDate = appliedDateRange.endDate;

      const backendSortField = fieldMapping[sortConfig.key] || sortConfig.key;
      if (backendSortField) params.sortBy = backendSortField;
      if (sortConfig.direction) params.sortOrder = sortConfig.direction;

      const response = await admissionAPI.getAdmissions(params);

      if (response.data.success) {
        const transformedAdmissions = response.data.data.map((admission) => ({
          id: admission._id,
          studentId: admission.admissionNo || `ADM${admission._id.substring(0, 8)}`,
          name: admission.fullName || admission.applicantName,
          mobileNumber: admission.mobileNumber || admission.contactNo,
                    whatsappNumber: admission.whatsappNumber || admission.mobileNumber || admission.contactNo,
          fatherNumber: admission.fatherNumber || "",
          motherNumber: admission.motherNumber || "",
          fatherName: admission.fatherName || "",
          course: admission.course || admission.courseInterested,
          admissionDate: admission.admissionDate || admission.createdAt,
          batch: admission.batchTime || admission.batch || "Not specified",
          facultyAllot: admission.facultyAllot || "Not Allotted",
          aadharNumber: admission.aadharNumber || "Not provided",
          admissionStatus: admission.status || "cancelled",
          email: admission.email,
          cancellationReason: admission.remarks || "No reason provided",
          cancelledAt: admission.updatedAt || admission.createdAt,
        }));

        setAdmissions(transformedAdmissions);
        setFilteredAdmissions(transformedAdmissions);

        setPagination({
          ...pagination,
          total: response.data.total,
          totalPages: response.data.totalPages,
        });

        setError(null);
      }
    } catch (err) {
      console.error("Error fetching cancelled admissions:", err);
      setError(err.message || "Failed to load cancelled admissions");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearchTerm(searchTerm), 400);
    return () => clearTimeout(timer);
  }, [searchTerm]);

  useEffect(() => {
    setPagination((prev) => (prev.page === 1 ? prev : { ...prev, page: 1 }));
  }, [debouncedSearchTerm, selectedCourse, selectedBatch, selectedFaculty, appliedDateRange]);

  useEffect(() => {
    fetchFilterData();
  }, []);

  useEffect(() => {
    fetchCancelledAdmissions();
  }, [
    pagination.page,
    selectedCourse,
    selectedBatch,
    selectedFaculty,
    appliedDateRange,
    sortConfig.key,
    sortConfig.direction,
    debouncedSearchTerm,
  ]);

  const handleSort = (frontendKey) => {
    setSortConfig({
      key: frontendKey,
      direction:
        sortConfig.key === frontendKey && sortConfig.direction === "asc"
          ? "desc"
          : "asc",
    });
  };

  const handleReactivate = async () => {
    if (!selectedStudent) return;
    
    setProcessingStatus(true);
    try {
      const response = await admissionAPI.reactivateAdmission(
        selectedStudent.id, 
        statusReason || "Reactivated from Cancel List"
      );
      
      if (response.data.success) {
        alert("Student reactivated successfully!");
        setShowStatusModal(false);
        fetchCancelledAdmissions(); // Refresh the list
      }
    } catch (error) {
      console.error("Error reactivating student:", error);
      alert(`Failed to reactivate student: ${error.response?.data?.message || error.message}`);
    } finally {
      setProcessingStatus(false);
    }
  };

  const handleDeleteAdmission = async (id, name) => {
    if (
      window.confirm(`Are you sure you want to PERMANENTLY delete admission for ${name}? This cannot be undone.`)
    ) {
      try {
        const response = await admissionAPI.deleteAdmission(id);

        if (response.data.success) {
          alert("Admission deleted successfully!");
          setAdmissions((prev) => prev.filter((a) => a.id !== id));
          setFilteredAdmissions((prev) => prev.filter((a) => a.id !== id));
          setSelectedIds((prev) => prev.filter((sid) => sid !== id));
        } else {
          throw new Error(response.data.message || "Failed to delete admission");
        }
      } catch (err) {
        console.error("Error deleting admission:", err);
        alert(err.response?.data?.message || err.message || "Failed to delete admission");
      }
    }
  };

  const toggleSelectOne = (id) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((sid) => sid !== id) : [...prev, id]
    );
  };

  const toggleSelectAll = () => {
    if (selectedIds.length === filteredAdmissions.length) {
      setSelectedIds([]);
    } else {
      setSelectedIds(filteredAdmissions.map((a) => a.id));
    }
  };

  const handleBulkDelete = async () => {
    if (selectedIds.length === 0) return;
    if (
      !window.confirm(
        `Are you sure you want to PERMANENTLY delete ${selectedIds.length} selected admission(s)? This cannot be undone.`
      )
    )
      return;

    setBulkDeleting(true);
    try {
      const results = await Promise.allSettled(
        selectedIds.map((id) => admissionAPI.deleteAdmission(id))
      );

      const succeededIds = selectedIds.filter((id, i) => results[i].status === "fulfilled" && results[i].value?.data?.success);
      const failedCount = selectedIds.length - succeededIds.length;

      setAdmissions((prev) => prev.filter((a) => !succeededIds.includes(a.id)));
      setFilteredAdmissions((prev) => prev.filter((a) => !succeededIds.includes(a.id)));
      setSelectedIds([]);

      if (failedCount > 0) {
        alert(`${succeededIds.length} deleted successfully. ${failedCount} failed — please retry those.`);
      } else {
        alert(`${succeededIds.length} admission(s) deleted successfully!`);
      }
    } catch (err) {
      console.error("Bulk delete error:", err);
      alert("Bulk delete failed: " + (err.message || "Unknown error"));
    } finally {
      setBulkDeleting(false);
    }
  };

  const handleDateRangeChange = (e) => {
    const { name, value } = e.target;
    setDateRange((prev) => ({
      ...prev,
      [name]: value,
    }));
  };

  const clearDateFilter = () => {
    const empty = { startDate: "", endDate: "" };
    setDateRange(empty);
    setAppliedDateRange(empty);
    setPagination({ ...pagination, page: 1 });
  };

  const applyDateFilter = () => {
    setAppliedDateRange(dateRange);
    setShowDateFilter(false);
    setPagination({ ...pagination, page: 1 });
  };

  const applyThisMonthFilter = () => {
    const today = new Date();
    const firstDay = new Date(today.getFullYear(), today.getMonth(), 1);
    const lastDay = new Date(today.getFullYear(), today.getMonth() + 1, 0);
    const range = {
      startDate: firstDay.toISOString().split("T")[0],
      endDate: lastDay.toISOString().split("T")[0],
    };
    setDateRange(range);
    setAppliedDateRange(range);
    setPagination({ ...pagination, page: 1 });
  };

  const applyTodayFilter = () => {
    const today = new Date().toISOString().split("T")[0];
    const range = { startDate: today, endDate: today };
    setDateRange(range);
    setAppliedDateRange(range);
    setPagination({ ...pagination, page: 1 });
  };

  const handleFilterChange = (filterType, value) => {
    setPagination({ ...pagination, page: 1 });

    switch (filterType) {
      case "course":
        setSelectedCourse(value);
        break;
      case "batch":
        setSelectedBatch(value);
        break;
      case "faculty":
        setSelectedFaculty(value);
        break;
      default:
        break;
    }
  };

  const getStatusBadge = (status) => {
    return (
      <span className="admission-status-badge bg-red-100 text-red-800">
        <XCircle size={12} />
        Cancelled
      </span>
    );
  };

  const openWhatsApp = (phoneNumber) => {
    if (!phoneNumber) {
      alert("No WhatsApp number available");
      return;
    }
    const cleanNumber = phoneNumber.replace(/\D/g, "");
    window.open(`https://wa.me/${cleanNumber}`, "_blank");
  };

  const toggleDropdown = (id) => {
    setOpenDropdown(openDropdown === id ? null : id);
  };

  useEffect(() => {
    const handleClickOutside = () => {
      setOpenDropdown(null);
    };
    document.addEventListener("click", handleClickOutside);
    return () => {
      document.removeEventListener("click", handleClickOutside);
    };
  }, []);

  const formatDate = (dateString) => {
    if (!dateString || dateString === "N/A") return "N/A";
    const date = new Date(dateString);
    return date.toLocaleDateString("en-GB");
  };

  const handlePageChange = (newPage) => {
    if (newPage >= 1 && newPage <= pagination.totalPages) {
      setPagination({ ...pagination, page: newPage });
    }
  };

  const handleExport = () => {
    alert("Export feature coming soon!");
  };

  const getSortIndicator = (frontendKey) => {
    if (sortConfig.key === frontendKey) {
      return sortConfig.direction === "asc" ? "↑" : "↓";
    }
    return "";
  };

  return (
    <div className="admission-list-container">
      {/* Header */}
      <div className="page-header">
        <div>
          <h1>Cancelled Admissions</h1>
          <p>View all cancelled student admissions</p>
        </div>
        <div className="header-actions">
          {selectedIds.length > 0 && (
            <button
              className="btn-secondary"
              style={{ background: "#dc2626", color: "#fff" }}
              onClick={handleBulkDelete}
              disabled={bulkDeleting}
            >
              <Trash2 size={18} />
              {bulkDeleting ? "Deleting..." : `Delete Selected (${selectedIds.length})`}
            </button>
          )}
          <button className="btn-secondary" onClick={handleExport}>
            <Download size={18} />
            Export List
          </button>
        </div>
      </div>

      {/* Loading State */}
      {loading && (
        <div className="loading-overlay">
          <div className="loading-spinner"></div>
          <p>Loading cancelled admissions...</p>
        </div>
      )}

      {/* Error State */}
      {error && !loading && (
        <div className="error-alert">
          <AlertCircle size={20} />
          <div>
            <strong>Error loading cancelled admissions:</strong>
            <p>{error}</p>
          </div>
          <button onClick={() => window.location.reload()} className="btn-retry">
            Retry
          </button>
        </div>
      )}

      {/* Stats Cards */}
      {!loading && !error && (
        <div className="stats-cards">
          <div className="stat-card">
            <div className="stat-icon bg-red-100 text-red-600">
              <XCircle size={24} />
            </div>
            <div>
              <h3>{admissions.length}</h3>
              <p>Total Cancelled</p>
            </div>
          </div>
          <div className="stat-card">
            <div className="stat-icon bg-blue-100 text-blue-600">
              <Calendar size={24} />
            </div>
            <div>
              <h3>{new Set(admissions.map((a) => a.course)).size}</h3>
              <p>Different Courses</p>
            </div>
          </div>
          <div className="stat-card">
            <div className="stat-icon bg-purple-100 text-purple-600">
              <UserCheck size={24} />
            </div>
            <div>
              <h3>{admissions.filter(a => a.facultyAllot !== "Not Allotted").length}</h3>
              <p>Had Faculty</p>
            </div>
          </div>
          <div className="stat-card">
            <div className="stat-icon bg-orange-100 text-orange-600">
              <RotateCcw size={24} />
            </div>
            <div>
              <h3>{admissions.length}</h3>
              <p>Can be Reactivated</p>
            </div>
          </div>
        </div>
      )}

      {/* Filters Section */}
      {!loading && !error && (
        <div className="filters-section-horizontal">
          {/* Search Box */}
          <div className="search-box-horizontal">
            <Search size={20} />
            <input
              type="text"
              placeholder="Search by name, student ID, phone, or Aadhar..."
              value={searchTerm}
              onChange={(e) => {
                setSearchTerm(e.target.value);
                setPagination({ ...pagination, page: 1 });
              }}
              disabled={loading}
            />
          </div>

          {/* Date Range Filter */}
          <div className="date-filter-section-horizontal">
            <button
              className="date-filter-toggle-horizontal"
              onClick={(e) => {
                e.stopPropagation();
                setShowDateFilter(!showDateFilter);
              }}
              disabled={loading}
            >
              <CalendarDays size={18} />
              {appliedDateRange.startDate && appliedDateRange.endDate ? (
                <span>
                  {formatDate(appliedDateRange.startDate)} - {formatDate(appliedDateRange.endDate)}
                </span>
              ) : (
                <span>Cancelled Date</span>
              )}
              <ChevronDown size={16} />
            </button>

            {showDateFilter && (
              <div
                className="date-filter-dropdown-horizontal"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="date-filter-header">
                  <h4>Filter by Cancelled Date</h4>
                  <button className="close-btn" onClick={() => setShowDateFilter(false)}>
                    ×
                  </button>
                </div>

                <div className="date-range-inputs">
                  <div className="date-input-group">
                    <label>From Date</label>
                    <input
                      type="date"
                      name="startDate"
                      value={dateRange.startDate}
                      onChange={handleDateRangeChange}
                      max={dateRange.endDate || new Date().toISOString().split("T")[0]}
                    />
                  </div>
                  <div className="date-input-group">
                    <label>To Date</label>
                    <input
                      type="date"
                      name="endDate"
                      value={dateRange.endDate}
                      onChange={handleDateRangeChange}
                      min={dateRange.startDate}
                      max={new Date().toISOString().split("T")[0]}
                    />
                  </div>
                </div>

                <div className="quick-date-buttons">
                  <button onClick={applyTodayFilter} className="quick-date-btn">
                    Today
                  </button>
                  <button onClick={applyThisMonthFilter} className="quick-date-btn">
                    This Month
                  </button>
                  <button onClick={clearDateFilter} className="quick-date-btn clear">
                    Clear
                  </button>
                  <button onClick={applyDateFilter} className="quick-date-btn apply">
                    Apply
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Course Filter */}
          <div className="filter-select-horizontal">
            <Filter size={16} />
            <select
              value={selectedCourse}
              onChange={(e) => handleFilterChange("course", e.target.value)}
              disabled={loading || loadingFilters}
            >
              <option value="all">
                {loadingFilters ? "Loading courses..." : "All Courses"}
              </option>
              {courses.map((course) => (
                <option key={course._id} value={course.courseFullName}>
                  {course.courseFullName}
                </option>
              ))}
            </select>
          </div>

          {/* Batch Filter */}
          <div className="filter-select-horizontal">
            <select
              value={selectedBatch}
              onChange={(e) => handleFilterChange("batch", e.target.value)}
              disabled={loading || loadingFilters}
            >
              <option value="all">
                {loadingFilters ? "Loading batches..." : "All Batches"}
              </option>
              {batches.map((batch) => {
                const displayName = `${formatTime(batch.startTime)} to ${formatTime(batch.endTime)}`;
                return (
                  <option key={batch._id} value={displayName}>
                    {batch.batchName} ({displayName})
                  </option>
                );
              })}
            </select>
            <ChevronDown size={16} className="filter-chevron" />
          </div>

          {/* Faculty Filter */}
          <div className="filter-select-horizontal">
            <select
              value={selectedFaculty}
              onChange={(e) => handleFilterChange("faculty", e.target.value)}
              disabled={loading || loadingFilters}
            >
              <option value="all">
                {loadingFilters ? "Loading faculty..." : "All Faculty"}
              </option>
              {facultyMembers.map((faculty) => (
                <option key={faculty._id} value={faculty.facultyName}>
                  {faculty.facultyName} ({faculty.facultyNo})
                </option>
              ))}
              <option value="Not Allotted">Not Allotted</option>
            </select>
            <ChevronDown size={16} className="filter-chevron" />
          </div>
        </div>
      )}

      {/* Table */}
      <div className="table-container">
        <table className="data-table">
          <thead>
            <tr>
              <th style={{ width: "36px" }}>
                <input
                  type="checkbox"
                  checked={filteredAdmissions.length > 0 && selectedIds.length === filteredAdmissions.length}
                  onChange={toggleSelectAll}
                />
              </th>
              <th onClick={() => handleSort("studentId")} className="sortable">
                Student ID {getSortIndicator("studentId")}
              </th>
              <th onClick={() => handleSort("name")} className="sortable">
                Student Name {getSortIndicator("name")}
              </th>
              <th>Contact Info</th>
              <th onClick={() => handleSort("course")} className="sortable">
                Course {getSortIndicator("course")}
              </th>
              <th>Faculty</th>
              <th>Cancelled Date</th>
              <th>Reason</th>
              <th>Status</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {!loading && !error && filteredAdmissions.length > 0 ? (
              filteredAdmissions.map((admission) => (
                <tr key={admission.id}>
                  <td>
                    <input
                      type="checkbox"
                      checked={selectedIds.includes(admission.id)}
                      onChange={() => toggleSelectOne(admission.id)}
                    />
                  </td>
                  <td className="student-id">{admission.studentId}</td>
                  <td>
                    <div className="student-info">
                      <div className="avatar">
                        {admission.name ? admission.name.charAt(0) : "?"}
                      </div>
                      <div>
                        <strong>{admission.name || "N/A"}</strong>
                        <small>Father: {admission.fatherName || "N/A"}</small>
                      </div>
                    </div>
                  </td>
                  <td>
                    <div className="contact-info">
                      <div>
                        <Phone size={14} /> {admission.mobileNumber || "N/A"}
                      </div>
                      <div>
                        <MessageCircle size={14} className="whatsapp-icon" />
                        {admission.whatsappNumber || admission.mobileNumber || "N/A"}
                      </div>
                    </div>
                  </td>
                  <td>{admission.course || "N/A"}</td>
                  <td>
                    <span
                      className={`faculty-badge ${
                        admission.facultyAllot === "Not Allotted" ? "not-allotted" : ""
                      }`}
                    >
                      {admission.facultyAllot}
                    </span>
                  </td>
                  <td>
                    <div className="date-info">
                      <Calendar size={14} />
                      {formatDate(admission.cancelledAt)}
                    </div>
                  </td>
                  <td>
                    <div className="reason-cell" title={admission.cancellationReason}>
                      {admission.cancellationReason.length > 30
                        ? `${admission.cancellationReason.substring(0, 30)}...`
                        : admission.cancellationReason}
                    </div>
                  </td>
                  <td>{getStatusBadge(admission.admissionStatus)}</td>
                  <td>
                    <div className="action-buttons">
                      <Link
                        to={`${basePath}/front-office/admissions/view/${admission.id}`}
                        className="action-btn view"
                        title="View Details"
                      >
                        <Eye size={16} />
                      </Link>

                      <div className="dropdown-container">
                        <button
                          className="action-btn more"
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleDropdown(admission.id);
                          }}
                          title="More options"
                        >
                          <MoreVertical size={16} />
                        </button>

                        {openDropdown === admission.id && (
                          <div className="dropdown-menu" onClick={(e) => e.stopPropagation()}>
                            <button
                              className="dropdown-item reactivate-option"
                              onClick={() => {
                                setSelectedStudent(admission);
                                setStatusReason("");
                                setShowStatusModal(true);
                                setOpenDropdown(null);
                              }}
                            >
                              <RotateCcw size={14} color="#3b82f6" />
                              <span>Reactivate Student</span>
                            </button>
                            <button
                              className="dropdown-item"
                              onClick={() => {
                                navigate(`${basePath}/front-office/calls`, {
                                  state: {
                                    openCallModalFor: { ...admission, _id: admission.id },
                                    openCallModalType: "cancel",
                                  }
                                });
                                setOpenDropdown(null);
                              }}
                            >
                              <Phone size={14} />
                              <span>Log Call</span>
                            </button>
                            <button
  className="dropdown-item"
  onClick={() => {
    setSelectedAdmissionForWhatsApp(admission);
    setShowWhatsAppModal(true);
    setOpenDropdown(null);
  }}
>
  <MessageCircle size={14} />
  <span>Chat on WhatsApp</span>
</button>
                            <button
                              className="dropdown-item delete-option"
                              onClick={() => {
                                setOpenDropdown(null);
                                handleDeleteAdmission(admission.id, admission.name);
                              }}
                            >
                              <Trash2 size={14} />
                              <span>Delete Permanently</span>
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  </td>
                </tr>
              ))
            ) : (
              <tr>
                <td colSpan="10" className="empty-row">
                  <div className="empty-state">
                    <XCircle size={48} />
                    <h3>No cancelled admissions found</h3>
                    <p>
                      {loading ? "Loading..." : "No students have been cancelled yet."}
                    </p>
                  </div>
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Pagination */}
      {!loading && !error && pagination.totalPages > 1 && (
        <div className="pagination">
          <div className="pagination-info">
            Showing {(pagination.page - 1) * pagination.limit + 1} to{" "}
            {Math.min(pagination.page * pagination.limit, pagination.total)} of{" "}
            {pagination.total} cancelled admissions
          </div>
          <div className="pagination-controls">
            <button
              className="pagination-btn"
              onClick={() => handlePageChange(pagination.page - 1)}
              disabled={pagination.page === 1 || loading}
            >
              Previous
            </button>
            <span className="pagination-page-info">
              Page {pagination.page} of {pagination.totalPages}
            </span>
            <button
              className="pagination-btn"
              onClick={() => handlePageChange(pagination.page + 1)}
              disabled={pagination.page >= pagination.totalPages || loading}
            >
              Next
            </button>
          </div>
        </div>
      )}

      {/* Reactivate Modal */}
      {showStatusModal && (
        <div className="modal-overlay" onClick={() => setShowStatusModal(false)}>
          <div className="modal-content" onClick={(e) => e.stopPropagation()}>
            <h3>Reactivate Student</h3>
            
            <p className="modal-student-name">
              {selectedStudent?.name} ({selectedStudent?.studentId})
            </p>
            
            <div className="form-group">
              <label>Reason for Reactivation (optional)</label>
              <textarea
                value={statusReason}
                onChange={(e) => setStatusReason(e.target.value)}
                placeholder="Why is this student being reactivated?"
                rows="3"
              />
            </div>
            
            <div className="modal-actions">
              <button 
                className="btn-secondary" 
                onClick={() => setShowStatusModal(false)}
                disabled={processingStatus}
              >
                Cancel
              </button>
              <button 
                className="btn-reactivate"
                onClick={handleReactivate}
                disabled={processingStatus}
              >
                {processingStatus ? 'Processing...' : 'Yes, Reactivate'}
              </button>
            </div>
          </div>
        </div>
      )}
      {showWhatsAppModal && selectedAdmissionForWhatsApp && (
  <div className="modal-overlay" onClick={() => setShowWhatsAppModal(false)}>
    <div className="modal-content" onClick={(e) => e.stopPropagation()}>
      <div className="modal-header">
        <div>
          <h3>Select WhatsApp Number</h3>
          <p style={{ margin: "4px 0 0", fontSize: "14px", color: "#666" }}>
            {selectedAdmissionForWhatsApp.name || "N/A"}
          </p>
        </div>
        <button className="close-btn" onClick={() => setShowWhatsAppModal(false)}>×</button>
      </div>
      <div className="modal-body">
        <div className="whatsapp-options">
                    {(selectedAdmissionForWhatsApp.whatsappNumber || selectedAdmissionForWhatsApp.mobileNumber) && (
            <button
              className="whatsapp-option-btn"
              onClick={() => {
                openWhatsApp(selectedAdmissionForWhatsApp.whatsappNumber || selectedAdmissionForWhatsApp.mobileNumber);
                setShowWhatsAppModal(false);
              }}
            >
              <MessageCircle size={18} />
              <div>
                <strong>Student Number</strong>
                <p>{selectedAdmissionForWhatsApp.whatsappNumber || selectedAdmissionForWhatsApp.mobileNumber}</p>
              </div>
            </button>
          )}

          {selectedAdmissionForWhatsApp.fatherNumber && (
            <button
              className="whatsapp-option-btn"
              onClick={() => {
                openWhatsApp(selectedAdmissionForWhatsApp.fatherNumber);
                setShowWhatsAppModal(false);
              }}
            >
              <MessageCircle size={18} />
              <div>
                <strong>Father's Number</strong>
                <p>{selectedAdmissionForWhatsApp.fatherNumber}</p>
              </div>
            </button>
          )}

          {selectedAdmissionForWhatsApp.motherNumber && (
            <button
              className="whatsapp-option-btn"
              onClick={() => {
                openWhatsApp(selectedAdmissionForWhatsApp.motherNumber);
                setShowWhatsAppModal(false);
              }}
            >
              <MessageCircle size={18} />
              <div>
                <strong>Mother's Number</strong>
                <p>{selectedAdmissionForWhatsApp.motherNumber}</p>
              </div>
            </button>
          )}
        </div>
      </div>
    </div>
  </div>
)}
    </div>
  );
};

export default CancelList;