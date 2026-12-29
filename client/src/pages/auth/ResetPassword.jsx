import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import axios from "axios";

const API_URL = import.meta.env.VITE_API_URL || "http://localhost:5000";

export default function ResetPassword() {
  const [params] = useSearchParams();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [msg, setMsg] = useState("");
  const [done, setDone] = useState(false);
  const [loading, setLoading] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    if (password !== confirm) return setMsg("Passwords don't match");
    setLoading(true);
    try {
      const { data } = await axios.post(`${API_URL}/api/auth/reset-password`, {
        token: params.get("token"),
        newPassword: password,
      });
      setMsg(data.message);
      setDone(true);
    } catch (err) {
      setMsg(err.response?.data?.message || "Something went wrong");
    }
    setLoading(false);
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-gray-50 p-4">
      <form onSubmit={submit} className="w-full max-w-sm bg-white p-6 rounded-xl shadow-md space-y-4">
        <h1 className="text-xl font-semibold">Set a new password</h1>
        {!done && (
          <>
            <input type="password" required minLength={8} value={password}
              onChange={(e) => setPassword(e.target.value)} placeholder="New password"
              className="w-full border rounded-lg px-3 py-2" />
            <input type="password" required minLength={8} value={confirm}
              onChange={(e) => setConfirm(e.target.value)} placeholder="Confirm password"
              className="w-full border rounded-lg px-3 py-2" />
            <button disabled={loading} className="w-full bg-blue-600 text-white rounded-lg py-2 disabled:opacity-50">
              {loading ? "Saving..." : "Reset password"}
            </button>
          </>
        )}
        {msg && <p className="text-sm text-gray-700">{msg}</p>}
        <Link to="/login" className="block text-sm text-blue-600">Back to login</Link>
      </form>
    </div>
  );
}