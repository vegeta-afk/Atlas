import { useState } from "react";
import { Link } from "react-router-dom";
import axios from "axios";

const API_URL = import.meta.env.VITE_API_URL || "http://localhost:5000";

export default function ForgotPassword() {
  const [email, setEmail] = useState("");
  const [msg, setMsg] = useState("");
  const [loading, setLoading] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setLoading(true);
    try {
      const { data } = await axios.post(`${API_URL}/api/auth/forgot-password`, { email });
      setMsg(data.message);
    } catch {
      setMsg("Something went wrong. Please try again.");
    }
    setLoading(false);
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-gray-50 p-4">
      <form onSubmit={submit} className="w-full max-w-sm bg-white p-6 rounded-xl shadow-md space-y-4">
        <h1 className="text-xl font-semibold">Forgot password</h1>
        <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)}
          placeholder="Your registered email" className="w-full border rounded-lg px-3 py-2" />
        <button disabled={loading} className="w-full bg-blue-600 text-white rounded-lg py-2 disabled:opacity-50">
          {loading ? "Sending..." : "Send reset link"}
        </button>
        {msg && <p className="text-sm text-gray-700">{msg}</p>}
        <Link to="/login" className="block text-sm text-blue-600">Back to login</Link>
      </form>
    </div>
  );
}