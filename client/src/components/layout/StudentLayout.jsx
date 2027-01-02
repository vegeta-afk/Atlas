import React, { useState } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import StudentSidebar from './StudentSidebar';
import Navbar from './Navbar';
import './AdminLayout.css';

const StudentLayout = () => {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const { pathname } = useLocation();

  // Running exam: no sidebar or navbar to click away with
  if (/^\/student\/exam\/[^/]+\/?$/.test(pathname)) {
    return <Outlet />;
  }

  return (
    <div className="admin-layout">
      <StudentSidebar isOpen={sidebarOpen} onClose={() => setSidebarOpen(false)} />

      {/* dark overlay behind sidebar on mobile, closes it on tap */}
      {sidebarOpen && (
        <div
          className="sidebar-overlay"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      <div className="main-content">
        <Navbar onMenuToggle={() => setSidebarOpen((prev) => !prev)} />
        <div className="content-wrapper">
          <Outlet />
        </div>
      </div>
    </div>
  );
};

export default StudentLayout;