import React, { useState, useEffect } from "react";
import { Eye, RefreshCw, Award } from "lucide-react";
import AnswerReviewModal from "../../components/exam/AnswerReviewModal";

const BASE_URL = import.meta.env.VITE_API_URL || "http://localhost:5000";
const getToken = () => sessionStorage.getItem("token") || localStorage.getItem("token");

const StudentResults = ({ studentId }) => {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [reviewId, setReviewId] = useState(null);

  const load = async () => {
    try {
      const res = await fetch(`${BASE_URL}/api/exam/tests/student/${studentId}/results`, {
        headers: { Authorization: `Bearer ${getToken()}` },
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.message);
      setData(json.data);
      setError("");
    } catch (e) {
      setError(e.message || "Could not load results");
    }
  };

  useEffect(() => { load(); }, [studentId]);

  if (error) return <p className="text-center text-red-600 py-8">{error}</p>;
  if (!data) return <RefreshCw className="animate-spin mx-auto my-8 text-blue-500" />;

  const exams = [...data.monthlyExams, ...data.semesterExams].sort(
    (a, b) => new Date(b.submittedAt) - new Date(a.submittedAt)
  );

  if (!exams.length) {
    return (
      <div className="text-center py-12 text-gray-500">
        <Award size={36} className="mx-auto mb-3 text-gray-300" />
        No exam results yet
      </div>
    );
  }

  const { summary } = data;
  const stats = [
    { label: "Exams Given", value: summary.totalExams, style: "bg-blue-50 text-blue-700" },
    { label: "Passed", value: summary.passed, style: "bg-green-50 text-green-700" },
    { label: "Failed", value: summary.totalExams - summary.passed, style: "bg-red-50 text-red-700" },
    { label: "Overall", value: `${summary.overallPercentage}% (${summary.overallGrade})`, style: "bg-purple-50 text-purple-700" },
  ];

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        {stats.map((s) => (
          <div key={s.label} className={`rounded-lg p-4 ${s.style}`}>
            <p className="text-sm">{s.label}</p>
            <p className="text-2xl font-bold">{s.value}</p>
          </div>
        ))}
      </div>

      <div className="overflow-x-auto border rounded-lg">
        <table className="min-w-full text-sm">
          <thead className="bg-gray-50 text-left text-gray-500">
            <tr>
              {["Exam", "Type", "Date", "Marks", "Percentage", "Grade", "Result", "Published", "Answers"].map((h) => (
                <th key={h} className="px-4 py-3 font-medium whitespace-nowrap">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y">
            {exams.map((exam) => (
              <tr key={exam._id} className="hover:bg-gray-50">
                <td className="px-4 py-3">
                  <p className="font-medium text-gray-900">{exam.testName}</p>
                  <p className="text-xs text-gray-500">{exam.courseName}</p>
                </td>
                <td className="px-4 py-3 capitalize">{exam.examType}</td>
                <td className="px-4 py-3 whitespace-nowrap">
                  {new Date(exam.submittedAt).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}
                </td>
                <td className="px-4 py-3">{exam.marksObtained}/{exam.maxMarks}</td>
                <td className="px-4 py-3">{exam.percentage}%</td>
                <td className="px-4 py-3 font-semibold">{exam.grade}</td>
                <td className={`px-4 py-3 font-semibold ${exam.isPassed ? "text-green-600" : "text-red-600"}`}>
                  {exam.isPassed ? "Pass" : "Fail"}
                </td>
                <td className="px-4 py-3">{exam.isPublished ? "Yes" : "No"}</td>
                <td className="px-4 py-3">
                  <button onClick={() => setReviewId(exam._id)} className="p-2 rounded-lg text-blue-600 hover:bg-blue-50" title="View answers">
                    <Eye size={18} />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {reviewId && (
        <AnswerReviewModal
          path={`/api/exam/tests/submissions/${reviewId}/review`}
          onClose={() => setReviewId(null)}
          onSaved={load}
        />
      )}
    </div>
  );
};

export default StudentResults;