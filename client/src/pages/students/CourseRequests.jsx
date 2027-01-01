import { useEffect, useState } from "react";
import api from "../../services/api";

const badge = {
  pending: "bg-yellow-100 text-yellow-800",
  processing: "bg-blue-100 text-blue-800",
  approved: "bg-green-100 text-green-700",
  rejected: "bg-red-100 text-red-700",
};

export default function CourseRequests({ type }) {
  const [requests, setRequests] = useState([]);
  const [busy, setBusy] = useState(null);
  const user = JSON.parse(sessionStorage.getItem("user") || localStorage.getItem("user") || "{}");
  const isAdmin = user.role === "admin";

  const load = async () => {
    try {
      const { data } = await api.get("/course-requests", { params: { type } });
      setRequests(data.data || []);
    } catch (err) {
      console.error("Failed to load requests:", err);
    }
  };

  useEffect(() => {
    load();
  }, [type]);

  const review = async (id, action) => {
    if (!window.confirm(`${action === "approve" ? "Accept" : "Reject"} this request?`)) return;
    setBusy(id);
    try {
      await api.put(`/course-requests/${id}/${action}`);
    } catch (err) {
      window.alert(err.response?.data?.message || "Something went wrong");
    }
    setBusy(null);
    load();
  };

  // admin only needs what is waiting; faculty see their history
  const rows = isAdmin ? requests.filter((r) => r.status === "pending") : requests;
  if (!rows.length) return null;

  return (
    <div className="bg-white border border-gray-200 rounded-xl p-4 mb-6">
      <h3 className="font-semibold text-gray-800 mb-2">
        {isAdmin ? `Pending requests (${rows.length})` : "My requests"}
      </h3>
      {rows.map((r) => (
        <div key={r._id} className="flex flex-wrap items-center gap-3 py-2 border-t border-gray-100 text-sm">
          <div className="flex-1 min-w-[220px]">
            <div className="font-medium text-gray-900">
              {r.studentId?.fullName || "Deleted student"} ({r.studentId?.studentId || "-"})
            </div>
            <div className="text-xs text-gray-500">
              {r.studentId?.course || "-"} → {r.newCourseId?.courseFullName || "-"} · by {r.requestedByName} ·{" "}
              {new Date(r.createdAt).toLocaleDateString("en-GB")}
            </div>
          </div>
          {isAdmin ? (
            <>
              <button disabled={busy === r._id} onClick={() => review(r._id, "approve")}
                className="px-3 py-1 rounded bg-green-600 text-white disabled:opacity-50">Accept</button>
              <button disabled={busy === r._id} onClick={() => review(r._id, "reject")}
                className="px-3 py-1 rounded border border-red-300 text-red-600 disabled:opacity-50">Reject</button>
            </>
          ) : (
            <span className={`capitalize text-xs font-semibold px-2 py-1 rounded-full ${badge[r.status]}`}>{r.status}</span>
          )}
        </div>
      ))}
    </div>
  );
}