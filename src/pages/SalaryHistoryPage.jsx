import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  CalendarDays,
  FileText,
  Printer,
  RotateCcw,
  Search,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { supabase } from '../lib/supabase';
import { formatDate, formatINR } from '../lib/formatters';
import { fromPaise, toPaise } from '../lib/money';
import { exportSalaryHistoryPDF } from '../lib/exports';

export default function SalaryHistoryPage() {
  const { business, businessId, role, settings } = useAuth();
  const dateFormat = settings?.date_format || 'DD/MM/YYYY';
  const isOwner = role === 'OWNER';

  const [payments, setPayments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Filters
  const [search, setSearch] = useState('');
  const [modeFilter, setModeFilter] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');

  // Owner Reversal Modal
  const [reverseTarget, setReverseTarget] = useState(null);
  const [reverseReason, setReverseReason] = useState('');
  const [reversing, setReversing] = useState(false);

  const loadPayments = async () => {
    if (!businessId || !supabase) return;
    setLoading(true);
    setError('');
    try {
      const { data, error: err } = await supabase
        .from('salary_payments')
        .select('*, employees(name, designation), salary_records(week_start, week_end)')
        .eq('business_id', businessId)
        .eq('is_reversed', false)
        .order('payment_date', { ascending: false })
        .order('created_at', { ascending: false });

      if (err) throw err;
      setPayments(
        (data || []).map((p) => ({
          ...p,
          employeeName: p.employees?.name || 'Employee',
          designation: p.employees?.designation || '',
          weekLabel: p.salary_records
            ? `${formatDate(p.salary_records.week_start, dateFormat)} – ${formatDate(
                p.salary_records.week_end,
                dateFormat
              )}`
            : '—',
        }))
      );
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadPayments();
  }, [businessId]);

  const filteredPayments = useMemo(() => {
    const q = search.trim().toLowerCase();
    return payments.filter((p) => {
      if (modeFilter && p.payment_mode !== modeFilter) return false;
      if (fromDate && p.payment_date < fromDate) return false;
      if (toDate && p.payment_date > toDate) return false;
      if (q) {
        const hay = `${p.payment_code} ${p.employeeName} ${p.designation} ${p.reference_number || ''} ${p.remarks || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [payments, search, modeFilter, fromDate, toDate]);

  const totalPaid = useMemo(
    () => fromPaise(filteredPayments.reduce((sum, p) => sum + toPaise(p.amount), 0)),
    [filteredPayments]
  );

  const handleReverse = async (e) => {
    e.preventDefault();
    if (!reverseReason.trim()) return;
    setReversing(true);
    setError('');
    try {
      const { error: rpcErr } = await supabase.rpc('reverse_financial_transaction', {
        p_business_id: businessId,
        p_table_name: 'salary_payments',
        p_record_id: reverseTarget.id,
        p_reason: reverseReason.trim(),
      });
      if (rpcErr) throw rpcErr;
      setReverseTarget(null);
      setReverseReason('');
      await loadPayments();
    } catch (err) {
      setError(err.message);
    } finally {
      setReversing(false);
    }
  };

  const filterSummary = `Mode: ${modeFilter || 'All'} | From: ${fromDate || 'Start'} | To: ${toDate || 'Today'}`;

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 no-print">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-[#17191C]">Salary Payment History</h1>
          <p className="text-sm text-gray-600">
            Complete history of weekly salary payouts across Cash, UPI, and Bank transfers.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-gray-300 bg-white hover:bg-gray-50 text-xs sm:text-sm font-semibold text-[#17191C] cursor-pointer"
          >
            <Printer className="w-4 h-4" /> Print
          </button>
          <button
            type="button"
            disabled={filteredPayments.length === 0}
            onClick={() =>
              exportSalaryHistoryPDF({
                business,
                payments: filteredPayments,
                totalPaid,
                filterSummary,
                dateFormat,
              })
            }
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-gray-300 bg-white hover:bg-gray-50 text-xs sm:text-sm font-semibold text-[#17191C] cursor-pointer disabled:opacity-50"
          >
            <FileText className="w-4 h-4" /> Statement PDF
          </button>
          <Link
            to="/salaries/weekly"
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#E58A24] hover:bg-[#CF7816] text-white text-xs sm:text-sm font-semibold"
          >
            <CalendarDays className="w-4 h-4" /> Weekly Salary
          </Link>
        </div>
      </div>

      {error && (
        <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-sm text-[#DC3545]">
          {error}
        </div>
      )}

      {/* Summary & Filters */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="bg-white rounded-xl border border-gray-200 p-4">
          <p className="text-xs text-gray-500">Filtered Salary Payouts</p>
          <p className="text-2xl font-bold text-[#17191C] mt-1 tabular-nums">
            {filteredPayments.length}
          </p>
        </div>
        <div className="bg-white rounded-xl border border-gray-200 p-4">
          <p className="text-xs text-gray-500">Total Salary Paid</p>
          <p className="text-2xl font-bold text-[#16834A] mt-1 tabular-nums">
            {formatINR(totalPaid)}
          </p>
        </div>
      </div>

      <div className="bg-white rounded-2xl border border-gray-200 p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 no-print">
        <div className="relative lg:col-span-2">
          <Search className="w-4 h-4 text-gray-400 absolute left-3 top-3" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search employee name, payment ID, reference..."
            className="w-full pl-9 pr-3 py-2 rounded-lg border border-gray-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#E58A24]"
          />
        </div>
        <select
          value={modeFilter}
          onChange={(e) => setModeFilter(e.target.value)}
          className="px-3 py-2 rounded-lg border border-gray-300 bg-white text-sm"
        >
          <option value="">All Payment Modes</option>
          <option value="Cash">Cash</option>
          <option value="UPI">UPI</option>
          <option value="Bank transfer">Bank transfer</option>
        </select>
        <input
          type="date"
          value={fromDate}
          onChange={(e) => setFromDate(e.target.value)}
          className="px-3 py-2 rounded-lg border border-gray-300 text-sm"
        />
        <input
          type="date"
          value={toDate}
          onChange={(e) => setToDate(e.target.value)}
          className="px-3 py-2 rounded-lg border border-gray-300 text-sm"
        />
      </div>

      {/* Table */}
      <div className="bg-white rounded-2xl border border-gray-200 overflow-hidden shadow-xs">
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="bg-[#17191C] text-white text-xs uppercase">
              <tr>
                <th className="py-3 px-4">Date &amp; Payment ID</th>
                <th className="py-3 px-4">Employee</th>
                <th className="py-3 px-4">Salary Week</th>
                <th className="py-3 px-4">Mode &amp; Ref</th>
                <th className="py-3 px-4 text-right">Amount Paid</th>
                <th className="py-3 px-4">Remarks</th>
                {isOwner && <th className="py-3 px-4 text-right no-print">Action</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {loading ? (
                <tr>
                  <td colSpan={isOwner ? 7 : 6} className="py-8 text-center text-gray-500">
                    Loading salary history...
                  </td>
                </tr>
              ) : filteredPayments.length === 0 ? (
                <tr>
                  <td colSpan={isOwner ? 7 : 6} className="py-8 text-center text-gray-500">
                    No salary payments recorded for the selected filters.
                  </td>
                </tr>
              ) : (
                filteredPayments.map((p) => (
                  <tr key={p.id} className="hover:bg-gray-50">
                    <td className="py-3 px-4 whitespace-nowrap">
                      <p className="font-semibold text-[#17191C]">
                        {formatDate(p.payment_date, dateFormat)}
                      </p>
                      <p className="text-[11px] text-gray-500 font-mono">{p.payment_code}</p>
                    </td>
                    <td className="py-3 px-4">
                      <p className="font-bold text-[#17191C]">{p.employeeName}</p>
                      <p className="text-xs text-gray-500">{p.designation}</p>
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap text-gray-600">{p.weekLabel}</td>
                    <td className="py-3 px-4">
                      <p className="text-[#17191C]">{p.payment_mode}</p>
                      {p.reference_number && (
                        <p className="text-xs text-gray-500 font-mono">{p.reference_number}</p>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right font-bold text-[#16834A] tabular-nums whitespace-nowrap">
                      {formatINR(p.amount)}
                    </td>
                    <td className="py-3 px-4 text-gray-600">{p.remarks || '—'}</td>
                    {isOwner && (
                      <td className="py-3 px-4 text-right no-print">
                        <button
                          type="button"
                          onClick={() => setReverseTarget(p)}
                          title="Reverse Salary Payment (Owner)"
                          className="p-1.5 rounded-lg text-gray-400 hover:bg-red-50 hover:text-[#DC3545] cursor-pointer"
                        >
                          <RotateCcw className="w-4 h-4" />
                        </button>
                      </td>
                    )}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Owner Reversal Modal */}
      {reverseTarget && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white rounded-2xl shadow-xl overflow-hidden">
            <div className="bg-[#DC3545] text-white px-5 py-4 flex items-center justify-between">
              <h3 className="font-bold">Reverse Salary Payment ({reverseTarget.payment_code})</h3>
              <button
                type="button"
                onClick={() => setReverseTarget(null)}
                className="cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleReverse} className="p-5 space-y-4 text-sm">
              <p className="text-gray-600">
                Reversing {formatINR(reverseTarget.amount)} paid to{' '}
                <strong>{reverseTarget.employeeName}</strong> will restore the unpaid salary
                balance, re-sync subsequent weeks, and write an Audit Log entry.
              </p>
              <div>
                <label className="block font-medium text-gray-700 mb-1">Reason for Reversal *</label>
                <input
                  type="text"
                  required
                  value={reverseReason}
                  onChange={(e) => setReverseReason(e.target.value)}
                  placeholder="e.g. Wrong amount entered"
                  className="w-full px-3.5 py-2.5 rounded-lg border border-gray-300"
                />
              </div>
              <div className="flex gap-2">
                <button
                  type="submit"
                  disabled={reversing}
                  className="flex-1 py-2.5 rounded-lg bg-[#DC3545] hover:bg-red-700 text-white font-semibold cursor-pointer"
                >
                  {reversing ? 'Reversing...' : 'Confirm Reversal'}
                </button>
                <button
                  type="button"
                  onClick={() => setReverseTarget(null)}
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
