import { Printer, MessageCircle } from "lucide-react";

const money = (n) => `₹${Number(n || 0).toLocaleString("en-IN")}`;
const day = (d) => (d ? new Date(d).toLocaleDateString("en-GB") : "-");
const esc = (v) => String(v ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

// one entry per receipt number, so a 2-month payment stays one receipt
const buildReceipts = (student) => {
  const extra = student.additionalCourses || [];
  const primary = student.feeSchedule || [];
  const allFees = [...primary, ...extra.flatMap((c) => c.feeSchedule || [])];
  const map = new Map();

  [student, ...extra]
    .flatMap((s) => s.paymentHistory || [])
    .filter((p) => p.receiptNo)
    .forEach((p) => {
      const r = map.get(p.receiptNo) || { ...p, amount: 0, monthly: 0, admission: 0, others: [], months: new Set() };
      // p.amount is only monthly + exam; admission and other fees are stored separately
      const others = p.otherFees || [];
      r.monthly += p.amount || 0;
      r.admission += p.admissionFeeAmount || 0;
      r.others.push(...others);
      r.amount += (p.amount || 0) + (p.admissionFeeAmount || 0) + others.reduce((t, o) => t + (o.amount || 0), 0);

      let fees = extra.length ? allFees.filter((f) => f.receiptNo === p.receiptNo) : [];
      if (!fees.length) fees = primary.filter((f) => (p.months || []).includes(f.monthNumber));
      fees.forEach((f) => r.months.add(f.month));
      map.set(p.receiptNo, r);
    });

  return [...map.values()]
    .map((r) => ({
      ...r,
      covers: [...r.months].join(", "),
      lines: [
        ...(r.monthly > 0 ? [[`Monthly / exam fee${r.months.size ? ` (${[...r.months].join(", ")})` : ""}`, r.monthly]] : []),
        ...(r.admission > 0 ? [["Admission fee", r.admission]] : []),
        ...r.others.filter((o) => o.amount > 0).map((o) => [o.feeName || "Other fee", o.amount]),
      ],
    }))
    .sort((a, b) => new Date(b.date) - new Date(a.date));
};

export default function Receipts({ student }) {
  const receipts = buildReceipts(student);

  const print = (r) => {
    const rows = [
      ["Receipt No", r.receiptNo], ["Date", day(r.date)],
      ["Student", student.fullName], ["Student ID", student.studentId],
      ["Course", student.course], ["Payment mode", r.paymentMode],
      ...r.lines.map(([label, value]) => [label, money(value)]),
      ["Total", money(r.amount)],
    ].map(([k, v]) => `<tr><td>${k}</td><td><b>${esc(v)}</b></td></tr>`).join("");

    const w = window.open("", "_blank");
    if (!w) return;
    w.document.write(`<title>${esc(r.receiptNo)}</title>
      <style>body{font-family:sans-serif;padding:32px}table{width:100%;border-collapse:collapse}td{border:1px solid #ccc;padding:8px}</style>
      <h2>IIT Computer Institute</h2><p>Fee Receipt</p><table>${rows}</table>`);
    w.document.close();
    w.print();
  };

  const whatsapp = (r) => {
    const phone = String(student.whatsappNumber || student.mobileNumber || "").replace(/\D/g, "").slice(-10);
    if (phone.length !== 10) return window.alert("No valid mobile number for this student");
    const text = [
      "*IIT Computer Institute - Fee Receipt*",
      `Receipt: ${r.receiptNo}`,
      `Date: ${day(r.date)}`,
      `Student: ${student.fullName} (${student.studentId})`,
      ...r.lines.map(([label, value]) => `${label}: ${money(value)}`),
      `*Total: ${money(r.amount)}*`,
      "Thank you!",
    ].join("\n");
    window.open(`https://wa.me/91${phone}?text=${encodeURIComponent(text)}`, "_blank");
  };

  return (
    <div className="bg-white border border-gray-200 rounded-xl p-4 mb-4">
      <h3 className="font-semibold text-gray-800 mb-3">Receipts</h3>
      {!receipts.length && <p className="text-sm text-gray-500">No receipts yet.</p>}
      {receipts.map((r) => (
        <div key={r.receiptNo} className="flex flex-wrap items-center gap-3 py-2 border-t border-gray-100 text-sm">
          <div className="flex-1 min-w-[200px]">
            <div className="font-medium text-gray-900">{r.receiptNo}</div>
            <div className="text-xs text-gray-500">
              {day(r.date)} · {r.lines.map(([label, value]) => `${label} ${money(value)}`).join(" + ")}
            </div>
          </div>
          <span className="font-semibold">{money(r.amount)}</span>
          <button onClick={() => print(r)} className="flex items-center gap-1 px-2 py-1 rounded border border-gray-300">
            <Printer size={14} /> Print
          </button>
          <button onClick={() => whatsapp(r)} className="flex items-center gap-1 px-2 py-1 rounded bg-green-600 text-white">
            <MessageCircle size={14} /> WhatsApp
          </button>
        </div>
      ))}
    </div>
  );
}