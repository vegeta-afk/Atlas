import React, { useState, useEffect } from "react";
import { X, CheckCircle, XCircle, MinusCircle, RefreshCw } from "lucide-react";

const BASE_URL = import.meta.env.VITE_API_URL || "http://localhost:5000";
const same = (a, b) => String(a || "").trim().toLowerCase() === String(b || "").trim().toLowerCase();

const AnswerReviewModal = ({ path, onClose }) => {
  const [review, setReview] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    const token = sessionStorage.getItem("token") || localStorage.getItem("token");
    fetch(`${BASE_URL}${path}`, { headers: { Authorization: `Bearer ${token}` } })
      .then((res) => res.json())
      .then((json) => (json.success ? setReview(json.data) : setError(json.message || "Could not load the test")))
      .catch(() => setError("Could not load the test"));
  }, [path]);

  return (
    <div className="fixed inset-0 bg-black/60 flex items-center justify-center p-4" style={{ zIndex: 2000 }} onClick={onClose}>
      <div className="bg-gray-50 rounded-2xl w-full max-w-3xl max-h-[90vh] flex flex-col" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-4 p-5 bg-white rounded-t-2xl border-b">
          <div>
            <h2 className="text-lg font-bold text-gray-900">{review?.testName || "Test review"}</h2>
            {review && (
              <p className="text-sm text-gray-500">
                {review.studentName} • {review.marksObtained}/{review.maxMarks} marks
              </p>
            )}
          </div>
          <button onClick={onClose} className="p-2 rounded-lg hover:bg-gray-100" aria-label="Close">
            <X size={20} />
          </button>
        </div>

        <div className="overflow-y-auto p-5 space-y-4">
          {error && <p className="text-center text-red-600">{error}</p>}
          {!review && !error && <RefreshCw className="animate-spin mx-auto text-blue-500" />}

          {review?.answers.map((a, i) => {
            const skipped = !a.selectedOption;
            return (
              <div key={i} className="bg-white rounded-xl border p-4">
                <div className="flex justify-between gap-3 mb-3">
                  <p className="font-semibold text-gray-900">{i + 1}. {a.questionText}</p>
                  <span className={`flex items-center gap-1 text-sm whitespace-nowrap ${a.isCorrect ? "text-green-600" : skipped ? "text-gray-500" : "text-red-600"}`}>
                    {a.isCorrect ? <CheckCircle size={15} /> : skipped ? <MinusCircle size={15} /> : <XCircle size={15} />}
                    {a.isCorrect ? "Correct" : skipped ? "Skipped" : "Wrong"} ({a.marksAwarded}/{a.maxMarks})
                  </span>
                </div>

                {a.options.length > 0 ? (
                  <div className="space-y-2">
                    {a.options.map((option) => {
                      const picked = same(option, a.selectedOption);
                      const correct = same(option, a.correctAnswer);
                      return (
                        <div key={option} className={`flex items-center justify-between gap-3 p-3 rounded-lg border ${correct ? "bg-green-50 border-green-400" : picked ? "bg-red-50 border-red-400" : "border-gray-200"}`}>
                          <label className="flex items-center gap-3 text-sm text-gray-800">
                            <input type="radio" checked={picked} readOnly />
                            {option}
                          </label>
                          <span className="text-xs font-semibold whitespace-nowrap">
                            {picked && <span className={correct ? "text-green-700" : "text-red-700"}>Marked</span>}
                            {picked && correct && " • "}
                            {correct && <span className="text-green-700">Correct answer</span>}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="text-sm space-y-1">
                    <p><span className="font-semibold">Answer written:</span> {a.selectedOption || "Not answered"}</p>
                    <p className="text-green-700"><span className="font-semibold">Correct answer:</span> {a.correctAnswer || "Not set"}</p>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};

export default AnswerReviewModal;