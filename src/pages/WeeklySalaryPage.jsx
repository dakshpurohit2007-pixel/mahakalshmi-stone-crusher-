import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Edit3,
  History,
  IndianRupee,
  RefreshCw,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { supabase } from '../lib/supabase';
import { formatDate, formatINR, newIdempotencyKey, todayISO } from '../lib/formatters';
import { fromPaise, mulRateQty, toPaise } from '../lib/money';
import { exportWeeklySalaryPDF } from '../lib/exports';

function toISODate(d) {
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function getWeekBounds(anchorDateStr, weekStartDay = 1) {
  const [y, m, d] = anchorDateStr.split('-').map(Number);
  const start = new Date(y, m - 1, d);
  const diff = (start.getDay() - weekStartDay + 7) % 7;
  start.setDate(start.getDate() - diff);
  const end = new Date(start);
  end.setDate(start.getDate() + 6);
  return { weekStart: toISODate(start), weekEnd: toISODate(end) };
}

function shiftWeek(weekStartStr, deltaDays) {
  const [y, m, d] = weekStartStr.split('-').map(Number);
  const start = new Date(y, m - 1, d + deltaDays);
  const end = new Date(start);
  end.setDate(start.getDate() + 6);
  return { weekStart: toISODate(start), weekEnd: toISODate(end) };
}

export default function WeeklySalaryPage() {
  const { business, businessId, settings } = useAuth();
  const { showError, showSuccess } = useToast();
  const dateFormat = settings?.date_format || 'DD/MM/YYYY';
  const weekStartDay = settings?.weekly_salary_start_day ?? 1;

  const initialBounds = useMemo(() => getWeekBounds(todayISO(), weekStartDay), [weekStartDay]);
  const [weekStart, setWeekStart] = useState(initialBounds.weekStart);
  const [weekEnd, setWeekEnd] = useState(initialBounds.weekEnd);

  const [records, setRecords] = useState([]);
  const [loading, setLoading] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Edit Inputs Modal
  const [editRec, setEditRec] = useState(null);
  const [editForm, setEditForm] = useState({
    attendance_days: '0',
    overtime_amount: '0',
    salary_earned: '0',
    advance_deduction: '0',
    remarks: '',
  });
  const [savingEdit, setSavingEdit] = useState(false);

  // Pay Salary Modal
  const [payRec, setPayRec] = useState(null);
  const [payForm, setPayForm] = useState({
    payment_date: todayISO(),
    amount: '',
    payment_mode: 'Cash',
    reference_number: '',
    remarks: '',
  });
  const [idempotencyKey, setIdempotencyKey] = useState(() => newIdempotencyKey());
  const [savingPay, setSavingPay] = useState(false);

  const loadWeekRecords = async (start = weekStart, end = weekEnd) => {
    if (!businessId || !supabase) return;
    setLoading(true);
    setError('');
    try {
      const { data, error: err } = await supabase
        .from('salary_records')
        .select('*, employees(id, name, designation, salary_type, base_rate, mobile)')
        .eq('business_id', businessId)
        .eq('is_reversed', false)
        .eq('week_start', start)
        .eq('week_end', end)
        .order('created_at', { ascending: true });

      if (err) throw err;
      const sorted = (data || []).sort((a, b) =>
        (a.employees?.name || '').localeCompare(b.employees?.name || '')
      );
      setRecords(sorted);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadWeekRecords(weekStart, weekEnd);
  }, [businessId, weekStart, weekEnd]);

  const handleGenerateOrSync = async () => {
    setGenerating(true);
    setError('');
    setNotice('');
    try {
      const { data, error: rpcErr } = await supabase.rpc('generate_weekly_salaries', {
        p_business_id: businessId,
        p_week_start: weekStart,
        p_week_end: weekEnd,
      });
      if (rpcErr) throw rpcErr;
      setNotice(
        `Weekly sheet synced: ${data?.created_count ?? 0} created, ${data?.updated_count ?? 0} refreshed (existing payouts preserved).`
      );
      await loadWeekRecords(weekStart, weekEnd);
    } catch (err) {
      setError(err.message);
    } finally {
      setGenerating(false);
    }
  };

  const totals = useMemo(() => {
    let earned = 0;
    let prevPending = 0;
    let payable = 0;
    let paid = 0;
    let pending = 0;

    records.forEach((r) => {
      earned += toPaise(r.salary_earned) + toPaise(r.overtime_amount) - toPaise(r.advance_deduction);
      prevPending += toPaise(r.previous_pending);
      payable += toPaise(r.total_payable);
      paid += toPaise(r.amount_paid);
      pending += toPaise(r.remaining_balance);
    });

    return {
      earned: fromPaise(Math.max(0, earned)),
      prevPending: fromPaise(prevPending),
      payable: fromPaise(payable),
      paid: fromPaise(paid),
      pending: fromPaise(pending),
    };
  }, [records]);

  const openEditModal = (rec) => {
    setEditRec(rec);
    setEditForm({
      attendance_days: String(rec.attendance_days ?? 0),
      overtime_amount: String(rec.overtime_amount ?? 0),
      salary_earned: String(rec.salary_earned ?? 0),
      advance_deduction: String(rec.advance_deduction ?? 0),
      remarks: rec.remarks || '',
    });
  };

  const handleAttendanceChange = (daysVal) => {
    const isDaily = editRec?.employees?.salary_type === 'Daily wage';
    const baseRate = Number(editRec?.employees?.base_rate || 0);
    setEditForm((prev) => ({
      ...prev,
      attendance_days: daysVal,
      salary_earned: isDaily ? String(mulRateQty(daysVal, baseRate)) : prev.salary_earned,
    }));
  };

  const editPreviewPayable = useMemo(() => {
    if (!editRec) return 0;
    const val =
      toPaise(editForm.salary_earned) +
      toPaise(editForm.overtime_amount) +
      toPaise(editRec.previous_pending) -
      toPaise(editForm.advance_deduction);
    return fromPaise(Math.max(0, val));
  }, [editRec, editForm]);

  const handleSaveEdit = async (e) => {
    e.preventDefault();
    setSavingEdit(true);
    setError('');
    try {
      const { error: rpcErr } = await supabase.rpc('update_salary_record_inputs', {
        p_business_id: businessId,
        p_salary_record_id: editRec.id,
        p_attendance_days: Number(editForm.attendance_days || 0),
        p_overtime_amount: Number(editForm.overtime_amount || 0),
        p_salary_earned: Number(editForm.salary_earned || 0),
        p_advance_deduction: Number(editForm.advance_deduction || 0),
        p_remarks: editForm.remarks.trim() || null,
      });
      if (rpcErr) throw rpcErr;
      setEditRec(null);
      showSuccess('Weekly salary recalculated.');
      await loadWeekRecords(weekStart, weekEnd);
    } catch (err) {
      const msg = err?.message || 'Failed to update salary record.';
      setError(msg);
      showError(msg);
    } finally {
      setSavingEdit(false);
    }
  };

  const openPayModal = (rec) => {
    setPayRec(rec);
    setIdempotencyKey(newIdempotencyKey());
    setPayForm({
      payment_date: todayISO(),
      amount: String(rec.remaining_balance),
      payment_mode: 'Cash',
      reference_number: '',
      remarks: '',
    });
  };

  const handleRecordPayment = async (e) => {
    e.preventDefault();
    const amt = Number(payForm.amount || 0);
    if (amt <= 0) {
      const msg = 'Payment amount must be greater than zero.';
      setError(msg);
      showError(msg);
      return;
    }
    if (amt > Number(payRec.remaining_balance)) {
      const msg = `Payment cannot exceed remaining payable (${formatINR(payRec.remaining_balance)}).`;
      setError(msg);
      showError(msg);
      return;
    }

    setSavingPay(true);
    setError('');
    try {
      const { error: rpcErr } = await supabase.rpc('record_salary_payment', {
        p_business_id: businessId,
        p_salary_record_id: payRec.id,
        p_payment_date: payForm.payment_date,
        p_amount: amt,
        p_payment_mode: payForm.payment_mode,
        p_reference_number: payForm.reference_number.trim() || null,
        p_remarks: payForm.remarks.trim() || null,
        p_idempotency_key: idempotencyKey,
      });
      if (rpcErr) throw rpcErr;
      setPayRec(null);
      setIdempotencyKey(newIdempotencyKey());
      const msg = `Paid ${formatINR(amt)} to ${payRec.employees?.name}.`;
      setNotice(msg);
      showSuccess(msg);
      await loadWeekRecords(weekStart, weekEnd);
    } catch (err) {
      const msg = err?.message || 'Failed to record salary payment.';
      setError(msg);
      showError(msg);
    } finally {
      setSavingPay(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-[#17191C]">Weekly Salary Sheet</h1>
          <p className="text-sm text-gray-600">
            Automatic unpaid carry-forward across weeks with partial installment payments.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={records.length === 0}
            onClick={() =>
              exportWeeklySalaryPDF({
                business,
                weekStart,
                weekEnd,
                records,
                totals,
                dateFormat,
              })
            }
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-gray-300 bg-white hover:bg-gray-50 text-xs sm:text-sm font-semibold text-[#17191C] cursor-pointer disabled:opacity-50"
          >
            <Download className="w-4 h-4" /> Sheet PDF
          </button>
          <Link
            to="/salaries/history"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-gray-300 bg-white hover:bg-gray-50 text-xs sm:text-sm font-semibold text-[#17191C]"
          >
            <History className="w-4 h-4" /> Salary History
          </Link>
        </div>
      </div>

      {error && (
        <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-sm text-[#DC3545]">
          {error}
        </div>
      )}
      {notice && (
        <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-sm text-[#16834A]">
          {notice}
        </div>
      )}

      {/* Week Selector & Generate Bar */}
      <div className="bg-white rounded-2xl border border-gray-200 p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              const next = shiftWeek(weekStart, -7);
              setWeekStart(next.weekStart);
              setWeekEnd(next.weekEnd);
            }}
            className="p-2 rounded-lg border border-gray-300 hover:bg-gray-50 cursor-pointer"
            title="Previous Week"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>

          <div className="px-3.5 py-2 rounded-lg bg-gray-50 border border-gray-200 text-sm font-bold text-[#17191C]">
            {formatDate(weekStart, dateFormat)} — {formatDate(weekEnd, dateFormat)}
          </div>

          <button
            type="button"
            onClick={() => {
              const next = shiftWeek(weekStart, 7);
              setWeekStart(next.weekStart);
              setWeekEnd(next.weekEnd);
            }}
            className="p-2 rounded-lg border border-gray-300 hover:bg-gray-50 cursor-pointer"
            title="Next Week"
          >
            <ChevronRight className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={() => {
              const cur = getWeekBounds(todayISO(), weekStartDay);
              setWeekStart(cur.weekStart);
              setWeekEnd(cur.weekEnd);
            }}
            className="px-3 py-2 rounded-lg bg-gray-100 hover:bg-gray-200 text-xs font-semibold text-gray-700 cursor-pointer"
          >
            Current Week
          </button>

          <div className="flex items-center gap-1.5 text-xs text-gray-500 ml-1">
            <span>Jump to date:</span>
            <input
              type="date"
              value={weekStart}
              onChange={(e) => {
                if (!e.target.value) return;
                const b = getWeekBounds(e.target.value, weekStartDay);
                setWeekStart(b.weekStart);
                setWeekEnd(b.weekEnd);
              }}
              className="px-2 py-1.5 rounded-lg border border-gray-300 text-xs text-[#17191C]"
            />
          </div>
        </div>

        <button
          type="button"
          onClick={handleGenerateOrSync}
          disabled={generating}
          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-[#E58A24] hover:bg-[#CF7816] text-white text-sm font-semibold cursor-pointer disabled:opacity-60"
        >
          <RefreshCw className={`w-4 h-4 ${generating ? 'animate-spin' : ''}`} />
          {generating ? 'Syncing Week...' : 'Generate / Sync Weekly Salaries'}
        </button>
      </div>

      {/* Totals Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="bg-white rounded-xl border border-gray-200 p-3.5">
          <p className="text-xs text-gray-500">This Week Earned</p>
          <p className="text-lg font-bold text-[#17191C] tabular-nums">{formatINR(totals.earned)}</p>
        </div>
        <div className="bg-white rounded-xl border border-gray-200 p-3.5">
          <p className="text-xs text-gray-500">Carried Forward (Prev)</p>
          <p className="text-lg font-bold text-[#E58A24] tabular-nums">{formatINR(totals.prevPending)}</p>
        </div>
        <div className="bg-white rounded-xl border border-gray-200 p-3.5">
          <p className="text-xs text-gray-500">Total Payable</p>
          <p className="text-lg font-bold text-[#17191C] tabular-nums">{formatINR(totals.payable)}</p>
        </div>
        <div className="bg-white rounded-xl border border-gray-200 p-3.5">
          <p className="text-xs text-gray-500">Paid This Week</p>
          <p className="text-lg font-bold text-[#16834A] tabular-nums">{formatINR(totals.paid)}</p>
        </div>
        <div className="bg-white rounded-xl border border-gray-200 p-3.5 col-span-2 lg:col-span-1">
          <p className="text-xs text-gray-500">Remaining Pending</p>
          <p
            className={`text-lg font-bold tabular-nums ${
              totals.pending > 0 ? 'text-[#DC3545]' : 'text-[#16834A]'
            }`}
          >
            {formatINR(totals.pending)}
          </p>
        </div>
      </div>

      {/* Salary Records Table */}
      <div className="bg-white rounded-2xl border border-gray-200 overflow-hidden shadow-xs">
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="bg-[#17191C] text-white text-xs uppercase">
              <tr>
                <th className="py-3 px-4">Employee</th>
                <th className="py-3 px-4 text-right">Earned</th>
                <th className="py-3 px-4 text-right">Prev Pending</th>
                <th className="py-3 px-4 text-right">OT / Adv</th>
                <th className="py-3 px-4 text-right">Total Payable</th>
                <th className="py-3 px-4 text-right">Paid</th>
                <th className="py-3 px-4 text-right">Remaining</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {loading ? (
                <tr>
                  <td colSpan={9} className="py-8 text-center text-gray-500">
                    Loading weekly salary sheet...
                  </td>
                </tr>
              ) : records.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-8 text-center text-gray-500 space-y-2">
                    <p>No salary sheet generated for this week yet.</p>
                    <p className="text-xs text-gray-400">
                      Click “Generate / Sync Weekly Salaries” above to calculate pay and carry forward any previous unpaid balance.
                    </p>
                  </td>
                </tr>
              ) : (
                records.map((r) => (
                  <tr key={r.id} className="hover:bg-gray-50">
                    <td className="py-3 px-4">
                      <p className="font-bold text-[#17191C]">{r.employees?.name}</p>
                      <p className="text-xs text-gray-500">
                        {r.employees?.designation} · {r.employees?.salary_type}
                        {Number(r.attendance_days) > 0 ? ` (${r.attendance_days}d)` : ''}
                      </p>
                    </td>
                    <td className="py-3 px-4 text-right tabular-nums">{formatINR(r.salary_earned)}</td>
                    <td
                      className={`py-3 px-4 text-right tabular-nums font-medium ${
                        Number(r.previous_pending) > 0 ? 'text-[#E58A24]' : 'text-gray-400'
                      }`}
                    >
                      {formatINR(r.previous_pending)}
                    </td>
                    <td className="py-3 px-4 text-right tabular-nums text-xs text-gray-600">
                      +{formatINR(r.overtime_amount)} / -{formatINR(r.advance_deduction)}
                    </td>
                    <td className="py-3 px-4 text-right font-bold tabular-nums text-[#17191C]">
                      {formatINR(r.total_payable)}
                    </td>
                    <td className="py-3 px-4 text-right tabular-nums font-medium text-[#16834A]">
                      {formatINR(r.amount_paid)}
                    </td>
                    <td
                      className={`py-3 px-4 text-right font-bold tabular-nums ${
                        Number(r.remaining_balance) > 0 ? 'text-[#DC3545]' : 'text-[#16834A]'
                      }`}
                    >
                      {formatINR(r.remaining_balance)}
                    </td>
                    <td className="py-3 px-4">
                      <span
                        className={`inline-flex px-2.5 py-0.5 rounded-full text-xs font-semibold ${
                          r.payment_status === 'Paid'
                            ? 'bg-emerald-50 text-[#16834A]'
                            : r.payment_status === 'Partially Paid'
                            ? 'bg-amber-50 text-[#E58A24]'
                            : 'bg-red-50 text-[#DC3545]'
                        }`}
                      >
                        {r.payment_status}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => openEditModal(r)}
                          title="Edit Attendance / OT / Advance"
                          className="p-1.5 rounded-lg text-gray-500 hover:bg-amber-50 hover:text-[#E58A24] cursor-pointer"
                        >
                          <Edit3 className="w-4 h-4" />
                        </button>
                        {Number(r.remaining_balance) > 0 && (
                          <button
                            type="button"
                            onClick={() => openPayModal(r)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#16834A] hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer"
                          >
                            <IndianRupee className="w-3.5 h-3.5" /> Pay
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Edit Inputs Modal */}
      {editRec && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white rounded-2xl shadow-xl overflow-hidden">
            <div className="bg-[#17191C] text-white px-5 py-4 flex items-center justify-between">
              <div>
                <h3 className="font-bold">Edit Salary Inputs — {editRec.employees?.name}</h3>
                <p className="text-xs text-gray-300">
                  Carried Forward Pending: {formatINR(editRec.previous_pending)} (preserved)
                </p>
              </div>
              <button type="button" onClick={() => setEditRec(null)} className="cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSaveEdit} className="p-5 space-y-3.5 text-sm">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-gray-700 mb-1">Attendance Days</label>
                  <input
                    type="number"
                    min="0"
                    step="0.5"
                    value={editForm.attendance_days}
                    onChange={(e) => handleAttendanceChange(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-gray-300 tabular-nums"
                  />
                </div>
                <div>
                  <label className="block font-medium text-gray-700 mb-1">Salary Earned (₹)</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    required
                    value={editForm.salary_earned}
                    onChange={(e) => setEditForm({ ...editForm, salary_earned: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-gray-300 tabular-nums"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-gray-700 mb-1">Overtime (+₹)</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={editForm.overtime_amount}
                    onChange={(e) => setEditForm({ ...editForm, overtime_amount: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-gray-300 tabular-nums"
                  />
                </div>
                <div>
                  <label className="block font-medium text-gray-700 mb-1">Advance Deduction (-₹)</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={editForm.advance_deduction}
                    onChange={(e) => setEditForm({ ...editForm, advance_deduction: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-gray-300 tabular-nums"
                  />
                </div>
              </div>
              <div className="p-3 rounded-lg bg-gray-50 flex justify-between text-xs font-semibold">
                <span>New Total Payable: {formatINR(editPreviewPayable)}</span>
                <span>Already Paid: {formatINR(editRec.amount_paid)}</span>
              </div>
              <div>
                <label className="block font-medium text-gray-700 mb-1">Remarks</label>
                <input
                  type="text"
                  value={editForm.remarks}
                  onChange={(e) => setEditForm({ ...editForm, remarks: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-gray-300"
                />
              </div>
              <div className="flex gap-2 pt-2">
                <button
                  type="submit"
                  disabled={savingEdit}
                  className="flex-1 py-2.5 rounded-lg bg-[#E58A24] hover:bg-[#CF7816] text-white font-semibold cursor-pointer"
                >
                  {savingEdit ? 'Saving...' : 'Save & Recalculate'}
                </button>
                <button
                  type="button"
                  onClick={() => setEditRec(null)}
                  className="px-4 py-2.5 rounded-lg border border-gray-300 font-semibold text-gray-700 cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Pay Salary Modal */}
      {payRec && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white rounded-2xl shadow-xl overflow-hidden">
            <div className="bg-[#16834A] text-white px-5 py-4 flex items-center justify-between">
              <div>
                <h3 className="font-bold">Pay Salary — {payRec.employees?.name}</h3>
                <p className="text-xs text-emerald-100">
                  Remaining Payable: {formatINR(payRec.remaining_balance)}
                </p>
              </div>
              <button type="button" onClick={() => setPayRec(null)} className="cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleRecordPayment} className="p-5 space-y-3.5 text-sm">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-gray-700 mb-1">Payment Date *</label>
                  <input
                    type="date"
                    required
                    value={payForm.payment_date}
                    onChange={(e) => setPayForm({ ...payForm, payment_date: e.target.value })}
                    className="w-full px-3 py-2.5 rounded-lg border border-gray-300"
                  />
                </div>
                <div>
                  <label className="block font-medium text-gray-700 mb-1">Amount (₹) *</label>
                  <input
                    type="number"
                    min="0.01"
                    max={payRec.remaining_balance}
                    step="0.01"
                    required
                    value={payForm.amount}
                    onChange={(e) => setPayForm({ ...payForm, amount: e.target.value })}
                    className="w-full px-3 py-2.5 rounded-lg border border-gray-300 tabular-nums"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-gray-700 mb-1">Payment Mode *</label>
                  <select
                    value={payForm.payment_mode}
                    onChange={(e) => setPayForm({ ...payForm, payment_mode: e.target.value })}
                    className="w-full px-3 py-2.5 rounded-lg border border-gray-300 bg-white"
                  >
                    <option value="Cash">Cash</option>
                    <option value="UPI">UPI</option>
                    <option value="Bank transfer">Bank transfer</option>
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-gray-700 mb-1">Ref / UTR No</label>
                  <input
                    type="text"
                    value={payForm.reference_number}
                    onChange={(e) => setPayForm({ ...payForm, reference_number: e.target.value })}
                    placeholder="Optional"
                    className="w-full px-3 py-2.5 rounded-lg border border-gray-300"
                  />
                </div>
              </div>
              <div>
                <label className="block font-medium text-gray-700 mb-1">Remarks</label>
                <input
                  type="text"
                  value={payForm.remarks}
                  onChange={(e) => setPayForm({ ...payForm, remarks: e.target.value })}
                  placeholder="Partial payment / weekly payout"
                  className="w-full px-3 py-2.5 rounded-lg border border-gray-300"
                />
              </div>
              <div className="flex gap-2 pt-2">
                <button
                  type="submit"
                  disabled={savingPay}
                  className="flex-1 py-2.5 rounded-lg bg-[#16834A] hover:bg-emerald-700 text-white font-semibold cursor-pointer"
                >
                  {savingPay ? 'Recording Payout...' : 'Confirm Salary Payment'}
                </button>
                <button
                  type="button"
                  onClick={() => setPayRec(null)}
                  className="px-4 py-2.5 rounded-lg border border-gray-300 font-semibold text-gray-700 cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
