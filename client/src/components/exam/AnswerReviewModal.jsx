import React, { useState, useEffect } from "react";
import { X, CheckCircle, XCircle, MinusCircle, RefreshCw, Pencil } from "lucide-react";

const BASE_URL = import.meta.env.VITE_API_URL || "http://localhost:5000";
const same = (a, b) => String(a || "").trim().toLowerCase() === String(b || "").trim().toLowerCase();

const getToken = () => sessionStorage.getItem("token") || localStorage.getItem("token");
const isAdmin = () => {
  try {
    const user = JSON.parse(sessionStorage.getItem("user") || localStorage.getItem("user"));
    return user?.role?.toLowerCase() === "admin";
  } catch {
    return false;
  }
};

// onSaved is passed only by the admin results page, which turns editing on
const AnswerReviewModal = ({ path, onClose, onSaved }) => {
  const [review, setReview] = useState(null);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState(false);
  const [changes, setChanges] = useState({}); // question index -> change
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const canEdit = !!onSaved && isAdmin();

  useEffect(() => {
    fetch(`${BASE_URL}${path}`, { headers: { Authorization: `Bearer ${getToken()}` } })
      .then((res) => res.json())
      .then((json) => (json.success ? setReview(json.data) : setError(json.message || "Could not load the test")))
      .catch(() => setError("Could not load the test"));
  }, [path]);

  // What is on screen: saved answers plus unsaved edits
  const answers = (review?.answers || []).map((a, i) => {
    const change = changes[i];
    if (!change) return a;
    const isCorrect = "selectedOption" in change ? same(change.selectedOption, a.correctAnswer) : change.isCorrect;
    return { ...a, ...change, isCorrect, marksAwarded: isCorrect ? a.maxMarks : 0 };
  });
  const changed = Object.keys(changes).length > 0;
  const marks = changed ? answers.reduce((sum, a) => sum + a.marksAwarded, 0) : review?.marksObtained;
  const passed = review?.maxMarks > 0 && Math.round((marks / review.maxMarks) * 100) >= 40;

  const change = (i, value) => setChanges((c) => ({ ...c, [i]: value }));
  const cancel = () => {
    setEditing(false);
    setChanges({});
    setSaveError("");
  };
  const close = () => {
    if (changed && !window.confirm("Discard unsaved changes?")) return;
    onClose();
  };

  const save = async () => {
    setSaving(true);
    setSaveError("");
    try {
      const res = await fetch(`${BASE_URL}${path.replace(/review$/, "answers")}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${getToken()}` },
        body: JSON.stringify({ changes: Object.entries(changes).map(([i, value]) => ({ index: Number(i), ...value })) }),
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.message);
      setReview(json.data);
      cancel();
      onSaved();
    } catch (e) {
      setSaveError(e.message || "Could not save");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/60 flex items-center justify-center p-4" style={{ zIndex: 2000 }} onClick={close}>
      <div className="bg-gray-50 rounded-2xl w-full max-w-3xl max-h-[90vh] flex flex-col" onClick={(e) => e.stopPropagation()}>
        <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-4 p-5 bg-white rounded-t-2xl border-b">
          <div>
            <h2 className="text-lg font-bold text-gray-900">{review?.testName || "Test review"}</h2>
            {review && (
              <p className="text-sm text-gray-500">
                {review.studentName} • {marks}/{review.maxMarks} marks •{" "}
                <span className={passed ? "text-green-600 font-semibold" : "text-red-600 font-semibold"}>{passed ? "Pass" : "Fail"}</span>
                {changed && " (not saved)"}
              </p>
            )}
          </div>
          <div>
            {canEdit && review && (
              <div className="flex gap-2">
                {editing ? (
                  <>
                    <button onClick={save} disabled={!changed || saving} className="px-3 py-1.5 rounded-lg bg-blue-600 text-white text-sm font-medium disabled:opacity-50">
                      {saving ? "Saving..." : "Save"}
                    </button>
                    <button onClick={cancel} disabled={saving} className="px-3 py-1.5 rounded-lg border text-sm">
                      Cancel
                    </button>
                  </>
                ) : (
                  <button onClick={() => setEditing(true)} className="flex items-center gap-1 px-3 py-1.5 rounded-lg border border-blue-200 text-blue-600 text-sm font-medium hover:bg-blue-50">
                    <Pencil size={14} /> Edit
                  </button>
                )}
              </div>
            )}
          </div>
          <button onClick={close} className="justify-self-end p-2 rounded-lg hover:bg-gray-100" aria-label="Close">
            <X size={20} />
          </button>
        </div>

        <div className="overflow-y-auto p-5 space-y-4">
          {error && <p className="text-center text-red-600">{error}</p>}
          {!review && !error && <RefreshCw className="animate-spin mx-auto text-blue-500" />}

          {saveError && <p className="text-center text-red-600">{saveError}</p>}

          {answers.map((a, i) => {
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
                          <label className={`flex flex-1 items-center gap-3 text-sm text-gray-800 ${editing ? "cursor-pointer" : ""}`}>
                            <input
                              type="radio"
                              name={`question-${i}`}
                              checked={picked}
                              disabled={saving}
                              readOnly={!editing}
                              onChange={() => editing && change(i, { selectedOption: option })}
                            />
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
                    {editing && (
                      <label className="flex items-center gap-2 cursor-pointer">
                        <input type="checkbox" checked={a.isCorrect} disabled={saving} onChange={(e) => change(i, { isCorrect: e.target.checked })} />
                        Mark this answer correct
                      </label>
                    )}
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