// pages/frontoffice/enquiry/EnquiryList.jsx
import React, { useState, useEffect } from "react";
import {
  Search,
  Filter,
  UserPlus,
  Eye,
  UserCheck,
  Phone,
  Mail,
  Calendar,
  CheckCircle,
  Clock,
  XCircle,
  MoreVertical,
  ChevronDown,
  CalendarDays,
  RefreshCw,
  AlertCircle,
  MessageCircle,
  Trash2,
  Edit,
  Bell,
  RotateCcw,
} from "lucide-react";
import { Link , useNavigate , useLocation } from "react-router-dom";
import "./EnquiryList.css";
import { enquiryAPI, setupAPI } from "../../../services/api";



const EnquiryList = () => {
  const [enquiries, setEnquiries] = useState([]);
  const [filteredEnquiries, setFilteredEnquiries] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [stats, setStats] = useState({
    total: 0,
    converted: 0,
    followUp: 0,
    new: 0,
    rejectedLost: 0,
  });


  const navigate = useNavigate();

  const [showCallModal, setShowCallModal] = useState(false);
  const [selectedEnquiry, setSelectedEnquiry] = useState(null);

  const [showWhatsAppModal, setShowWhatsAppModal] = useState(false);
const [selectedEnquiryForWhatsApp, setSelectedEnquiryForWhatsApp] = useState(null);

 
  const location = useLocation();
const basePath = location.pathname.startsWith("/admin") ? "/admin" : "/faculty";

  // Filters state
  const [searchTerm, setSearchTerm] = useState("");
  const [selectedStatus, setSelectedStatus] = useState("all");
  const [selectedMethod, setSelectedMethod] = useState("all");
  const [dateRange, setDateRange] = useState({
    startDate: "",
    endDate: "",
  });
  const [showDateFilter, setShowDateFilter] = useState(false);
  const [sortConfig, setSortConfig] = useState({
    key: "enquiryNo",
    direction: "desc",
  });
  const [pagination, setPagination] = useState({
    page: 1,
    limit: 10,
    total: 0,
    totalPages: 1,
  });

  // State for dropdown menu
    const [openDropdown, setOpenDropdown] = useState(null);
  const [enquiryMethodOptions, setEnquiryMethodOptions] = useState([]);
  const [loadingMethods, setLoadingMethods] = useState(false);

  // Status options
  const statusOptions = [
    { value: "all", label: "All Status" },
    { value: "new", label: "New" },
    { value: "follow_up", label: "Follow Up" },
    { value: "converted", label: "Converted" },
    { value: "rejected", label: "Rejected" },
  ];

  

  // Fetch enquiries from backend
  const fetchEnquiries = async () => {
    setLoading(true);
    setError(null);

    try {
      // Prepare API params
      const params = {
        page: pagination.page,
        limit: pagination.limit,
      };

      if (debouncedSearchTerm) params.search = debouncedSearchTerm;
      if (selectedStatus !== "all") params.status = selectedStatus;
      if (selectedMethod !== "all") params.method = selectedMethod;
      if (appliedDateRange.startDate) params.startDate = appliedDateRange.startDate;
      if (appliedDateRange.endDate) params.endDate = appliedDateRange.endDate;
      if (sortConfig.key) params.sortBy = sortConfig.key;
      if (sortConfig.direction) params.sortOrder = sortConfig.direction;

      const response = await enquiryAPI.getEnquiries(params);

      if (response.data.success) {
        setEnquiries(response.data.data || []);
        setFilteredEnquiries(response.data.data || []);

        // Update pagination
        setPagination({
          ...pagination,
          total: response.data.total,
          totalPages: response.data.totalPages,
        });

        // Calculate stats
        
      } else {
        throw new Error(response.data.message || "Failed to fetch enquiries");
      }
    } catch (err) {
      console.error("Error fetching enquiries:", err);
      setError(
        err.response?.data?.message || err.message || "Failed to load enquiries"
      );
      setEnquiries([]);
      setFilteredEnquiries([]);
    } finally {
      setLoading(false);
    }
  };

  const fetchStats = async () => {
    try {
      const response = await enquiryAPI.getDashboardStats();
      if (response.data.success) {
        const { byStatus } = response.data.data;
        setStats({
          total: response.data.data.total,
          new: byStatus.new || 0,
          followUp: byStatus.follow_up || 0,
          converted: byStatus.converted || 0,
          rejectedLost: byStatus.rejected || 0,
        });
      }
    } catch (err) {
      console.error("Error fetching dashboard stats:", err);
    }
  };

  // Calculate statistics
  // Fetch enquiry methods from Setup (same source as NewEnquiry.jsx)
  const fetchEnquiryMethods = async () => {
    try {
      setLoadingMethods(true);
      const response = await setupAPI.getAll();
      if (response.data.success) {
        setEnquiryMethodOptions(response.data.data.enquiryMethods || []);
      }
    } catch (err) {
      console.error("Failed to load enquiry methods:", err);
      setEnquiryMethodOptions([]);
    } finally {
      setLoadingMethods(false);
    }
  };

  // Calculate statistics
  

  const [debouncedSearchTerm, setDebouncedSearchTerm] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearchTerm(searchTerm);
    }, 800);
    return () => clearTimeout(timer);
  }, [searchTerm]);

  const [appliedDateRange, setAppliedDateRange] = useState({ startDate: "", endDate: "" });

  const applyDateFilter = () => {
    setAppliedDateRange(dateRange);
    setShowDateFilter(false);
  };

  useEffect(() => {
    setPagination((prev) => (prev.page === 1 ? prev : { ...prev, page: 1 }));
  }, [debouncedSearchTerm, selectedStatus, selectedMethod, appliedDateRange, sortConfig]);

  useEffect(() => {
  fetchStats();
}, []);

  useEffect(() => {
    fetchEnquiries();
  }, [
    pagination.page,
    selectedStatus,
    selectedMethod,
    appliedDateRange,
    sortConfig,
    debouncedSearchTerm,
  ]);

  useEffect(() => {
    fetchEnquiryMethods();
  }, []);

  const handleSort = (key) => {
    setSortConfig({
      key,
      direction:
        sortConfig.key === key && sortConfig.direction === "asc"
          ? "desc"
          : "asc",
    });
  };

  const handleDateRangeChange = (e) => {
    const { name, value } = e.target;
    setDateRange((prev) => ({
      ...prev,
      [name]: value,
    }));
  };

  const clearDateFilter = () => {
    const range = { startDate: "", endDate: "" };
    setDateRange(range);
    setAppliedDateRange(range);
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
  };

  const applyTodayFilter = () => {
    const today = new Date().toISOString().split("T")[0];
    const range = { startDate: today, endDate: today };
    setDateRange(range);
    setAppliedDateRange(range);
  };

  const getStatusBadge = (status) => {
    const statusMap = {
      new: {
        color: "bg-blue-100 text-blue-800",
        label: "New",
        icon: <Clock size={12} />,
      },
      contacted: {
        color: "bg-yellow-100 text-yellow-800",
        label: "Contacted",
        icon: <Phone size={12} />,
      },
      follow_up: {
        color: "bg-orange-100 text-orange-800",
        label: "Follow Up",
        icon: <Bell size={12} />,
      },
      converted: {
        color: "bg-green-100 text-green-800",
        label: "Converted",
        icon: <CheckCircle size={12} />,
      },
        admission_deleted: {
        color: "bg-red-100 text-red-800",
        label: "Admission Deleted",
        icon: <XCircle size={12} />,
      },
      rejected: {
        color: "bg-red-100 text-red-800",
        label: "Rejected",
        icon: <XCircle size={12} />,
      },
      lost: {
        color: "bg-gray-100 text-gray-800",
        label: "Lost",
        icon: <XCircle size={12} />,
      },
    };
    const config = statusMap[status] || statusMap.new;
    return (
      <span className={`status-badge inline-flex flex-row items-center gap-1.5 whitespace-nowrap rounded-full px-3 py-1 text-xs font-medium ${config.color}`}>
        {config.icon}
        {config.label}
      </span>
    );
  };

  // Function to update enquiry status
  const updateEnquiryStatus = async (enquiryId, newStatus) => {
    try {
      setLoading(true);
      const response = await enquiryAPI.updateStatus(enquiryId, {
  status: newStatus,
});

      if (response.data.success) {
        alert(`Status updated to ${newStatus.replace("_", " ")} successfully!`);
        fetchEnquiries(); // Refresh the list
      } else {
        throw new Error(response.data.message || "Failed to update status");
      }
    } catch (err) {
      console.error("Error updating enquiry status:", err);
      alert(err.response?.data?.message || "Failed to update status");
    } finally {
      setLoading(false);
    }
  };

  // Quick action handlers
  const handleFollowUpEnquiry = (enquiry) => {
    if (
      window.confirm(`Mark ${enquiry.applicantName}'s enquiry for Follow Up?`)
    ) {
      updateEnquiryStatus(enquiry._id, "follow_up");
    }
  };

  const handleRejectEnquiry = (enquiry) => {
    if (window.confirm(`Reject ${enquiry.applicantName}'s enquiry?`)) {
      updateEnquiryStatus(enquiry._id, "rejected");
    }
  };

  const handleResetToNew = (enquiry) => {
        if (window.confirm(`Reset ${enquiry.applicantName}'s enquiry to New? Its call logs will be permanently deleted if it is in Follow Up.`)) {
      updateEnquiryStatus(enquiry._id, "new");
    }
  };

  
const handleConvertToAdmission = (enquiry) => {
  // Store enquiry data with father's number, DOB, and COURSE ID
  const enquiryData = {
    _id: enquiry._id,
    enquiryNo: enquiry.enquiryNo,

    // Personal Information
    applicantName: enquiry.applicantName || "",
    fatherName: enquiry.guardianName || "", // Guardian name as father's name
    dateOfBirth: enquiry.dateOfBirth || "", // Include DOB
    gender: enquiry.gender || "",

    // Contact Information - Include father's number
    contactNo: enquiry.contactNo || "",
    fatherNumber: enquiry.guardianContact || enquiry.whatsappNo || "", // Use guardianContact or whatsappNo
    email: enquiry.email || "",

    // Address Information
    address: enquiry.place || "",
    place: enquiry.place || "",
    city: enquiry.city || "",
    state: enquiry.state || "",

    // Academic Information
    qualification: enquiry.qualification || "",
    yearOfPassing: enquiry.yearOfPassing || "",

    // Course Information - IMPORTANT: Include courseId
    courseInterested: enquiry.courseInterested || "",
    courseId: enquiry.courseId                                          // shape 1: courseId field exists
  || (typeof enquiry.course === "object" && enquiry.course !== null 
      ? enquiry.course._id                                          // shape 2: course is populated object
      : enquiry.course)                                             // shape 3: course is a raw string ID
  || "", // ADD THIS LINE
    batchTime: enquiry.batchTime || "",

    // Reference
    reference: enquiry.reference || "",

    // Other
    enquiryMethod: enquiry.enquiryMethod || "",
    enquiryBy: enquiry.enquiryBy || "",
    remark: enquiry.remark || "", // Correct field name from your enquiry model
  };

  // ✅ ADD DEBUG LOGS HERE:
  console.log("🔍 DEBUG: Enquiry data being saved to localStorage:");
  console.log("Place from enquiry:", enquiry.place);
  console.log("State from enquiry:", enquiry.state);
  console.log("Qualification from enquiry:", enquiry.qualification);
  console.log("Course ID from enquiry:", enquiry.courseId || enquiry.course?._id); // ADD THIS LOG
  console.log("Full enquiryData object:", enquiryData);

  // Save to localStorage
  localStorage.setItem("enquiryData", JSON.stringify(enquiryData));

  // ✅ VERIFY THE SAVE:
  const savedData = localStorage.getItem("enquiryData");
  console.log(
    "🔍 DEBUG: Data retrieved from localStorage:",
    JSON.parse(savedData)
  );

  // Redirect to AddAdmission page
navigate(`${basePath}/front-office/admissions/add?fromEnquiry=true`);
};

  const handleDeleteEnquiry = async (id) => {
    if (!window.confirm("Are you sure you want to delete this enquiry?"))
      return;

    try {
      const response = await enquiryAPI.deleteEnquiry(id);
      if (response.data.success) {
        alert("Enquiry deleted successfully!");
        fetchEnquiries(); // Refresh the list
      }
    } catch (err) {
      console.error("Error deleting enquiry:", err);
      alert(err.response?.data?.message || "Failed to delete enquiry");
    }
  };

  const handleRefresh = () => {
    fetchEnquiries();
  };

  const handlePageChange = (newPage) => {
    if (newPage >= 1 && newPage <= pagination.totalPages) {
      setPagination({ ...pagination, page: newPage });
    }
  };

  const formatMethod = (method) => {
    return method
      ? method.replace(/_/g, " ").replace(/\b\w/g, (char) => char.toUpperCase())
      : "";
  };

  // Open WhatsApp chat
  const openWhatsApp = (phoneNumber) => {
    if (!phoneNumber) {
      alert("No WhatsApp number available");
      return;
    }

    // Clean the phone number (remove any non-digit characters)
    const cleanNumber = phoneNumber.replace(/\D/g, "");

    // Open WhatsApp with the number
    window.open(`https://wa.me/${cleanNumber}`, "_blank");
  };

  // Toggle dropdown menu
  const toggleDropdown = (id) => {
    setOpenDropdown(openDropdown === id ? null : id);
  };

  // Close dropdown when clicking outside
  useEffect(() => {
    const handleClickOutside = () => {
      setOpenDropdown(null);
    };

    document.addEventListener("click", handleClickOutside);
    return () => {
      document.removeEventListener("click", handleClickOutside);
    };
  }, []);

  return (
    <div className="enquiry-list-container">
      {/* Header */}
      <div className="page-header">
        <div>
          <h1>Enquiry List</h1>
          <p>Manage all incoming enquiries</p>
        </div>
        <div className="header-actions">
          <button
            onClick={handleRefresh}
            className="btn-secondary"
            disabled={loading}
          >
            <RefreshCw size={18} className={loading ? "spinning" : ""} />
            Refresh
          </button>
          <Link to={`${basePath}/front-office/enquiries/add`} className="btn-primary">
            <UserPlus size={18} />
            New Enquiry
          </Link>
        </div>
      </div>

      {/* Loading State */}
      {loading && (
        <div className="loading-overlay">
          <div className="loading-spinner"></div>
          <p>Loading enquiries...</p>
        </div>
      )}

      {/* Error State */}
      {error && !loading && (
        <div className="error-alert">
          <AlertCircle size={20} />
          <div>
            <strong>Error loading enquiries:</strong>
            <p>{error}</p>
          </div>
          <button onClick={fetchEnquiries} className="btn-retry">
            Retry
          </button>
        </div>
      )}

      {/* Stats Cards */}
      {!loading && !error && (
        <div className="stats-cards">
          <div className="stat-card">
  <div className="stat-icon bg-blue-100 text-blue-600">
    <UserPlus size={24} />
  </div>
  <div>
    <h3>{pagination.total}</h3>
    <p>Total Enquiries</p>
  </div>
</div>
          <div className="stat-card">
            <div className="stat-icon bg-blue-100 text-blue-600">
              <Clock size={24} />
            </div>
            <div>
              <h3>{stats.new}</h3>
              <p>New</p>
            </div>
          </div>

          <div className="stat-card">
            <div className="stat-icon bg-orange-100 text-orange-600">
              <Bell size={24} />
            </div>
            <div>
              <h3>{stats.followUp}</h3>
              <p>Follow Up</p>
            </div>
          </div>
          
          <div className="stat-card">
            <div className="stat-icon bg-green-100 text-green-600">
              <CheckCircle size={24} />
            </div>
            <div>
              <h3>{stats.converted}</h3>
              <p>Converted</p>
            </div>
          </div>
          
          <div className="stat-card">
            <div className="stat-icon bg-red-100 text-red-600">
              <XCircle size={24} />
            </div>
            <div>
              <h3>{stats.rejectedLost}</h3>
              <p>Rejected/Lost</p>
            </div>
          </div>
        </div>
      )}

      {/* Filters Section */}
      {!loading && !error && (
        <>
          <div className="filters-section-horizontal">
            {/* Search Box */}
            <div className="search-box">
              <Search size={20} />
              <input
  type="text"
  placeholder="Search by name, phone, enquiry no or WhatsApp no..."
  value={searchTerm}
  onChange={(e) => setSearchTerm(e.target.value)}
  disabled={loading}
/>
            </div>

            {/* Date Range Filter */}
            <div className="date-filter-section">
              <button
                className="date-filter-toggle"
                onClick={(e) => {
                  e.stopPropagation();
                  setShowDateFilter(!showDateFilter);
                }}
              >
                <CalendarDays size={18} />
                {dateRange.startDate && dateRange.endDate ? (
                  <span>
                    {new Date(dateRange.startDate).toLocaleDateString("en-GB")} -{" "}
                    {new Date(dateRange.endDate).toLocaleDateString("en-GB")}
                  </span>
                ) : (
                  <span>Date Range</span>
                )}
                <ChevronDown size={16} />
              </button>

              {showDateFilter && (
                <div className="date-filter-dropdown">
                  <div className="date-filter-header">
                    <h4>Filter by Date Range</h4>
                    <button
                      className="close-btn"
                      onClick={() => setShowDateFilter(false)}
                    >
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
                        max={
                          dateRange.endDate ||
                          new Date().toISOString().split("T")[0]
                        }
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
                    <button
                      onClick={applyTodayFilter}
                      className="quick-date-btn"
                    >
                      Today
                    </button>
                    <button
                      onClick={applyThisMonthFilter}
                      className="quick-date-btn"
                    >
                      This Month
                    </button>
                    <button
                      onClick={clearDateFilter}
                      className="quick-date-btn clear"
                    >
                      Clear
                    </button>
                    <button
                      onClick={applyDateFilter}
                      className="quick-date-btn apply"
                    >
                      Apply
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Status Filter */}
            <div className="filter-select">
              <Filter size={16} />
              <select
                value={selectedStatus}
                onChange={(e) => setSelectedStatus(e.target.value)}
                disabled={loading}
              >
                {statusOptions.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </div>

            {/* Method Filter */}
            <div className="filter-select">
              <select
                value={selectedMethod}
                onChange={(e) => setSelectedMethod(e.target.value)}
                disabled={loading || loadingMethods}
              >
                <option value="all">
                  {loadingMethods ? "Loading methods..." : "All Methods"}
                </option>
                {enquiryMethodOptions.map((method) => (
                  <option
                    key={method._id}
                    value={method.methodName.toLowerCase().replace(/ /g, "_")}
                  >
                    {method.methodName}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Table */}
          <div className="table-container">
            <table className="data-table">
              <thead>
                <tr>
                 <th onClick={() => handleSort("enquiryNo")} className="sortable">
  Enquiry ID{" "}
  {sortConfig.key === "enquiryNo" && (sortConfig.direction === "asc" ? "↑" : "↓")}
</th>
<th>Dates</th>
<th onClick={() => handleSort("applicantName")} className="sortable">
  Name{" "}
  {sortConfig.key === "applicantName" && (sortConfig.direction === "asc" ? "↑" : "↓")}
</th>
<th>Contact Info</th>
<th onClick={() => handleSort("courseInterested")} className="sortable">
  Course{" "}
  {sortConfig.key === "courseInterested" && (sortConfig.direction === "asc" ? "↑" : "↓")}
</th>
<th>Enquiry Details</th>
<th>Status</th>
{/* <th>Prospectus</th> */}
<th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredEnquiries.length > 0 ? (
                  filteredEnquiries.map((enquiry) => (
                    <tr key={enquiry._id}>
                      <td className="enquiry-id">{enquiry.enquiryNo}</td>

{/* DATE - moved here */}
<td>
  <div className="date-info">
    <div>
      <Calendar size={14} />{" "}
      {new Date(enquiry.enquiryDate).toLocaleDateString('en-IN')}
    </div>
    {enquiry.followUpDate && (
      <div className="follow-up-date">
        Follow-up:{" "}
        {new Date(enquiry.followUpDate).toLocaleDateString('en-IN')}
      </div>
    )}
  </div>
</td>

{/* NAME - with father name */}
<td>
  <div className="student-info">
    <div className="avatar">
      {enquiry.applicantName?.charAt(0) || "?"}
    </div>
    <div>
      <strong>{enquiry.applicantName || "N/A"}</strong>
      <small>{enquiry.guardianName ? `P: ${enquiry.guardianName}` : "—"}</small>
    </div>
  </div>
</td>

{/* CONTACT */}
<td>
  <div className="contact-info">
    <div>
      <Phone size={14} /> {enquiry.contactNo || "N/A"}
    </div>
    {enquiry.whatsappNo && (
      <div>
        <MessageCircle size={14} className="whatsapp-icon" />
        {enquiry.whatsappNo}
      </div>
    )}
  </div>
</td>

{/* COURSE */}
<td>{enquiry.courseInterested || "N/A"}</td>

{/* ENQUIRY DETAILS */}
<td>
  <div className="enquiry-details">
    <div>
      <strong>Method:</strong>{" "}
      {formatMethod(enquiry.enquiryMethod)}
    </div>
    <div>
      <strong>By:</strong> {enquiry.enquiryBy || "N/A"}
    </div>
  </div>
</td>

{/* STATUS */}
<td>{getStatusBadge(enquiry.admissionDeleted ? "admission_deleted" : enquiry.status)}</td>

{/* PROSPECTUS */}
{/* <td>
  {enquiry.prospectusFees === "yes" ? (
    <div className="prospectus-paid">
      <CheckCircle size={14} />
      <span>₹{enquiry.prospectusAmount || 0}</span>
    </div>
  ) : (
    <span className="prospectus-not-paid">Not Paid</span>
  )}
</td> */}
                      <td>
                        <div className="action-buttons">
  {/* View Button */}
  <Link
    to={`${basePath}/front-office/enquiries/view/${enquiry._id}`}
    className="action-btn view"
    title="View Enquiry"
  >
    <Eye size={16} />
  </Link>

  {/* Three dots dropdown menu */}
  <div className="dropdown-container">
    <button
      className="action-btn more"
      onClick={(e) => {
        e.stopPropagation();
        toggleDropdown(enquiry._id);
      }}
      title="More options"
    >
      <MoreVertical size={16} />
    </button>

    {openDropdown === enquiry._id && (
      <div
        className="dropdown-menu"
        onClick={(e) => e.stopPropagation()}
      >
        {enquiry.status !== "converted" && (
  <button
    className="dropdown-item convert-option"
    onClick={() => {
      handleConvertToAdmission(enquiry);
      setOpenDropdown(null);
    }}
  >
            <UserCheck size={14} />
            <span>Convert to Admission</span>
          </button>
        )}

        {enquiry.status !== "converted" && (
  <button
    className="dropdown-item"
    onClick={() => {
      navigate("/admin/front-office/calls", {
        state: { openCallModalFor: enquiry }
      });
      setOpenDropdown(null);
    }}
  >
    <Phone size={14} />
    <span>Log Call</span>
  </button>
)}

        {enquiry.status !== "rejected" &&
          enquiry.status !== "converted" &&
          enquiry.status !== "lost" && (
            <button
              className="dropdown-item reject-option"
              onClick={() => {
                handleRejectEnquiry(enquiry);
                setOpenDropdown(null);
              }}
            >
              <XCircle size={14} />
              <span>Reject Enquiry</span>
            </button>
          )}

        {/* Reset to New Button — left as-is, still standalone-style logic, now in dropdown too */}
        {enquiry.status !== "new" &&
          enquiry.status !== "converted" &&
          enquiry.status !== "lost" && (
            <button
              className="dropdown-item"
              onClick={() => {
                handleResetToNew(enquiry);
                setOpenDropdown(null);
              }}
            >
              <RotateCcw size={14} />
              <span>Reset to New</span>
            </button>
          )}

                {enquiry.status !== "converted" && (
          <button
            className="dropdown-item"
            onClick={() => {
              navigate(`${basePath}/front-office/enquiries/edit/${enquiry._id}`);
            }}
          >
            <Edit size={14} />
            <span>Edit Enquiry</span>
          </button>
        )}
        <button
  className="dropdown-item"
  onClick={() => {
    setSelectedEnquiryForWhatsApp(enquiry);
    setShowWhatsAppModal(true);
    setOpenDropdown(null);
  }}
>
  <MessageCircle size={14} />
  <span>Chat on WhatsApp</span>
</button>

        <button
          className="dropdown-item delete-option"
          onClick={() => handleDeleteEnquiry(enquiry._id)}
        >
          <Trash2 size={14} />
          <span>Delete Enquiry</span>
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
                    <td colSpan="9" className="empty-row">
                      <div className="empty-state">
                        <Search size={48} />
                        <h3>No enquiries found</h3>
                        <p>Try adjusting your search or filter criteria.</p>
                        
                      </div>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {/* Pagination */}
          <div className="enquiry-pagination">
            <div className="enquiry-pagination-info">
              Showing {(pagination.page - 1) * pagination.limit + 1} to{" "}
              {Math.min(pagination.page * pagination.limit, pagination.total)}{" "}
              of {pagination.total} enquiries
            </div>
            <div className="enquiry-pagination-controls">
              <button
                className="enquiry-pagination-btn prev"
                onClick={() => handlePageChange(pagination.page - 1)}
                disabled={pagination.page === 1 || loading}
              >
                Previous
              </button>

              <div className="enquiry-page-number">
                <span className="enquiry-current-page">{pagination.page}</span>
                <span className="enquiry-total-pages">
                  of {pagination.totalPages}
                </span>
              </div>

              <button
                className="enquiry-pagination-btn next"
                onClick={() => handlePageChange(pagination.page + 1)}
                disabled={pagination.page >= pagination.totalPages || loading}
              >
                Next
              </button>
            </div>
          </div>
        </>
      )}


      {showWhatsAppModal && selectedEnquiryForWhatsApp && (
  <div className="modal-overlay" onClick={() => setShowWhatsAppModal(false)}>
    <div className="modal-content" onClick={(e) => e.stopPropagation()}>
      <div className="modal-header">
        <div>
          <h3>Select WhatsApp Number</h3>
          <p style={{ margin: "4px 0 0", fontSize: "14px", color: "#666" }}>
            {selectedEnquiryForWhatsApp.applicantName || "N/A"}
          </p>
        </div>
        <button className="close-btn" onClick={() => setShowWhatsAppModal(false)}>×</button>
      </div>
      <div className="modal-body">
        <div className="whatsapp-options">
          {selectedEnquiryForWhatsApp.contactNo && (
            <button
              className="whatsapp-option-btn"
              onClick={() => {
                openWhatsApp(selectedEnquiryForWhatsApp.contactNo);
                setShowWhatsAppModal(false);
              }}
            >
              <MessageCircle size={18} />
              <div>
                <strong>Contact Number</strong>
                <p>{selectedEnquiryForWhatsApp.contactNo}</p>
              </div>
            </button>
          )}
          
          {selectedEnquiryForWhatsApp.whatsappNo && (
            <button
              className="whatsapp-option-btn"
              onClick={() => {
                openWhatsApp(selectedEnquiryForWhatsApp.whatsappNo);
                setShowWhatsAppModal(false);
              }}
            >
              <MessageCircle size={18} />
              <div>
                <strong>Applicant WhatsApp</strong>
                <p>{selectedEnquiryForWhatsApp.whatsappNo}</p>
              </div>
            </button>
          )}
          
          {selectedEnquiryForWhatsApp.guardianContact && (
            <button
              className="whatsapp-option-btn"
              onClick={() => {
                openWhatsApp(selectedEnquiryForWhatsApp.guardianContact);
                setShowWhatsAppModal(false);
              }}
            >
              <MessageCircle size={18} />
              <div>
                <strong>Guardian Number</strong>
                <p>{selectedEnquiryForWhatsApp.guardianContact}</p>
              </div>
            </button>
          )}
        </div>
      </div>
    </div>
  </div>
)}

      {showCallModal && selectedEnquiry && (
  <CallLogModal
    item={selectedEnquiry}
    type="enquiry"
    enquiryId={selectedEnquiry._id}
    isOpen={showCallModal}
    onClose={() => {
      setShowCallModal(false);
      setSelectedEnquiry(null);
      fetchEnquiries(); // Refresh the list after call log
    }}
  />
)}
    </div>
  );
};

export default EnquiryList;
