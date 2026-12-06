import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Download,
  Eye,
  FileText,
  Search,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { supabase } from '../lib/supabase';
import { formatDate, formatINR, todayISO } from '../lib/formatters';
import { fromPaise, toPaise } from '../lib/money';
import { exportPaymentHistoryExcel, exportPaymentHistoryPDF } from '../lib/exports';

const PAYMENT_TYPES = [
  'Customer payment received',
  'Employee salary payment',
  'Expense payment',
];

export default function PaymentHistoryPage() {
  const { business, businessId, role, settings } = useAuth();
  const dateFormat = settings?.date_format || 'DD/MM/YYYY';

  const [transactions, setTransactions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Filters
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [modeFilter, setModeFilter] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');

  const [viewTxn, setViewTxn] = useState(null);

  useEffect(() => {
    if (!businessId || !supabase) return;
    let active = true;

    async function loadPayments() {
      setLoading(true);
      setError('');
      try {
        const { data, error: err } = await supabase
          .from('payment_transactions')
          .select('*')
          .eq('business_id', businessId)
          .eq('is_reversed', false)
          .order('transaction_date', { ascending: false })
          .order('created_at', { ascending: false });

        if (err) throw err;
        if (active) setTransactions(data || []);
      } catch (err) {
        if (active) setError(err.message);
      } finally {
        if (active) setLoading(false);
      }
    }

    loadPayments();
    return () => {
      active = false;
    };
  }, [businessId]);

  const filteredTxns = useMemo(() => {
    const q = search.trim().toLowerCase();
    return transactions.filter((t) => {
      if (typeFilter && t.payment_type !== typeFilter) return false;
      if (modeFilter && t.payment_mode !== modeFilter) return false;
      if (fromDate && t.transaction_date < fromDate) return false;
      if (toDate && t.transaction_date > toDate) return false;
      if (q) {
        const hay = `${t.transaction_code} ${t.party_name} ${t.related_reference || ''} ${t.reference_number || ''} ${t.remarks || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [transactions, search, typeFilter, modeFilter, fromDate, toDate]);

  const totals = useMemo(() => {
    let inflow = 0;
    let outflow = 0;
    filteredTxns.forEach((t) => {
      const p = toPaise(t.amount);
      if (t.direction === 'IN') inflow += p;
      else outflow += p;
    });
    return {
      inflow: fromPaise(inflow),
      outflow: fromPaise(outflow),
      net: fromPaise(inflow - outflow),
    };
  }, [filteredTxns]);

  const filterSummary = `Type: ${typeFilter || 'All'} | Mode: ${modeFilter || 'All'} | From: ${fromDate || 'Start'} | To: ${toDate || 'Today'}`;

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-[#17191C]">Unified Payment History</h1>
          <p className="text-sm text-gray-600">
            Master cash-flow register of all customer receipts, salary payouts, and business expenses (zero double-counting).
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={filteredTxns.length === 0}
            onClick={() =>
              exportPaymentHistoryPDF({
                business,
                transactions: filteredTxns,
                totals,
                filterSummary,
                dateFormat,
              })
            }
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-gray-300 bg-white hover:bg-gray-50 text-xs sm:text-sm font-semibold text-[#17191C] cursor-pointer disabled:opacity-50"
          >
            <FileText className="w-4 h-4" /> PDF
          </button>
          <button
            type="button"
            disabled={filteredTxns.length === 0}
            onClick={() => exportPaymentHistoryExcel({ transactions: filteredTxns, dateFormat })}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-gray-300 bg-white hover:bg-gray-50 text-xs sm:text-sm font-semibold text-[#17191C] cursor-pointer disabled:opacity-50"
          >
            <Download className="w-4 h-4" /> Excel
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-sm text-[#DC3545]">
          {error}
        </div>
      )}

      {/* Cash Flow KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white rounded-xl border border-gray-200 p-4">
          <div className="flex items-center justify-between text-xs text-gray-500">
            <span>Total Money Received (IN)</span>
            <ArrowDownLeft className="w-4 h-4 text-[#16834A]" />
          </div>
          <p className="text-2xl font-bold text-[#16834A] mt-1 tabular-nums">
            {formatINR(totals.inflow)}
          </p>
        </div>

        <div className="bg-white rounded-xl border border-gray-200 p-4">
          <div className="flex items-center justify-between text-xs text-gray-500">
            <span>Total Money Paid Out (OUT)</span>
            <ArrowUpRight className="w-4 h-4 text-[#DC3545]" />
          </div>
          <p className="text-2xl font-bold text-[#DC3545] mt-1 tabular-nums">
            {formatINR(totals.outflow)}
          </p>
        </div>

        <div className="bg-white rounded-xl border border-gray-200 p-4">
          <p className="text-xs text-gray-500">Net Cash Flow ({filteredTxns.length} txns)</p>
          <p
            className={`text-2xl font-bold mt-1 tabular-nums ${
              totals.net >= 0 ? 'text-[#16834A]' : 'text-[#DC3545]'
            }`}
          >
            {formatINR(totals.net)}
          </p>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="bg-white rounded-2xl border border-gray-200 p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
        <div className="relative lg:col-span-2">
          <Search className="w-4 h-4 text-gray-400 absolute left-3 top-3" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search TXN ID, party name, or ref..."
            className="w-full pl-9 pr-3 py-2 rounded-lg border border-gray-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#E58A24]"
          />
        </div>
        <select
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value)}
          className="px-3 py-2 rounded-lg border border-gray-300 bg-white text-sm"
        >
          <option value="">All Payment Types</option>
          {PAYMENT_TYPES.filter((pt) => !(role === 'MANAGER' && pt === 'Employee salary payment')).map((pt) => (
            <option key={pt} value={pt}>
              {pt}
            </option>
          ))}
        </select>
        <select
          value={modeFilter}
          onChange={(e) => setModeFilter(e.target.value)}
          className="px-3 py-2 rounded-lg border border-gray-300 bg-white text-sm"
        >
          <option value="">All Modes</option>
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
        <div className="lg:col-span-6 flex flex-wrap gap-2 text-xs">
          <button
            type="button"
            onClick={() => {
              const t = todayISO();
              setFromDate(t);
              setToDate(t);
            }}
            className="px-2.5 py-1 rounded-md bg-gray-100 hover:bg-gray-200 font-semibold text-gray-700 cursor-pointer"
          >
            Today
          </button>
          <button
            type="button"
            onClick={() => {
              setSearch('');
              setTypeFilter('');
              setModeFilter('');
              setFromDate('');
              setToDate('');
            }}
            className="px-2.5 py-1 rounded-md bg-gray-100 hover:bg-gray-200 font-semibold text-gray-700 cursor-pointer"
          >
            Clear Filters
          </button>
        </div>
      </div>

      {/* Table */}
      <div className="bg-white rounded-2xl border border-gray-200 overflow-hidden shadow-xs">
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="bg-[#17191C] text-white text-xs uppercase">
              <tr>
                <th className="py-3 px-4">Date &amp; TXN ID</th>
                <th className="py-3 px-4">Payment Type</th>
                <th className="py-3 px-4">Party / Description</th>
                <th className="py-3 px-4">Related Ref</th>
                <th className="py-3 px-4">Mode &amp; UTR</th>
                <th className="py-3 px-4 text-right">Amount</th>
                <th className="py-3 px-4 text-right">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {loading ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-gray-500">
                    Loading payment history...
                  </td>
                </tr>
              ) : filteredTxns.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-gray-500">
                    No payment transactions match your filters.
                  </td>
                </tr>
              ) : (
                filteredTxns.map((t) => (
                  <tr key={t.id} className="hover:bg-gray-50">
                    <td className="py-3 px-4 whitespace-nowrap">
                      <p className="font-semibold text-[#17191C]">
                        {formatDate(t.transaction_date, dateFormat)}
                      </p>
                      <p className="text-[11px] text-gray-500 font-mono">{t.transaction_code}</p>
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <span
                        className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold ${
                          t.direction === 'IN'
                            ? 'bg-emerald-50 text-[#16834A]'
                            : t.payment_type === 'Employee salary payment'
                            ? 'bg-amber-50 text-[#E58A24]'
                            : 'bg-red-50 text-[#DC3545]'
                        }`}
                      >
                        {t.payment_type}
                      </span>
                    </td>
                    <td className="py-3 px-4">
                      {t.customer_id ? (
                        <Link
                          to={`/customers/${t.customer_id}/khata`}
                          className="font-semibold text-[#17191C] hover:text-[#E58A24] hover:underline"
                        >
                          {t.party_name}
                        </Link>
                      ) : (
                        <p className="font-semibold text-[#17191C]">{t.party_name}</p>
                      )}
                      {t.remarks && <p className="text-xs text-gray-500 truncate max-w-xs">{t.remarks}</p>}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-gray-600">
                      {t.related_reference || '—'}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <p className="text-[#17191C]">{t.payment_mode}</p>
                      {t.reference_number && (
                        <p className="text-xs text-gray-500 font-mono">{t.reference_number}</p>
                      )}
                    </td>
                    <td
                      className={`py-3 px-4 text-right font-bold tabular-nums whitespace-nowrap ${
                        t.direction === 'IN' ? 'text-[#16834A]' : 'text-[#DC3545]'
                      }`}
                    >
                      {t.direction === 'IN' ? '+' : '-'}
                      {formatINR(t.amount)}
                    </td>
                    <td className="py-3 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => setViewTxn(t)}
                        className="p-1.5 rounded-lg text-gray-500 hover:bg-gray-100 hover:text-[#17191C] cursor-pointer"
                        title="View Transaction Details"
                      >
                        <Eye className="w-4 h-4" />
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Transaction Detail Modal */}
      {viewTxn && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white rounded-2xl shadow-xl overflow-hidden">
            <div className="bg-[#17191C] text-white px-5 py-4 flex items-center justify-between">
              <div>
                <h3 className="font-bold">Payment Transaction Details</h3>
                <p className="text-xs text-gray-300 font-mono">{viewTxn.transaction_code}</p>
              </div>
              <button type="button" onClick={() => setViewTxn(null)} className="cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-5 space-y-2.5 text-sm">
              <div className="flex justify-between">
                <span className="text-gray-500">Date:</span>
                <strong>{formatDate(viewTxn.transaction_date, dateFormat)}</strong>
              </div>
              <div className="flex justify-between">
                <span className="text-gray-500">Type:</span>
                <strong>{viewTxn.payment_type}</strong>
              </div>
              <div className="flex justify-between">
                <span className="text-gray-500">Direction:</span>
                <strong className={viewTxn.direction === 'IN' ? 'text-[#16834A]' : 'text-[#DC3545]'}>
                  {viewTxn.direction === 'IN' ? 'Cash Inflow (IN)' : 'Cash Outflow (OUT)'}
                </strong>
              </div>
              <div className="flex justify-between gap-4">
                <span className="text-gray-500 shrink-0">Party / Details:</span>
                <strong className="text-right">{viewTxn.party_name}</strong>
              </div>
              <div className="flex justify-between">
                <span className="text-gray-500">Related Doc:</span>
                <strong className="font-mono text-xs">{viewTxn.related_reference || '—'}</strong>
              </div>
              <div className="flex justify-between">
                <span className="text-gray-500">Payment Mode:</span>
                <strong>{viewTxn.payment_mode}</strong>
              </div>
              <div className="flex justify-between">
                <span className="text-gray-500">Reference / UTR:</span>
                <strong>{viewTxn.reference_number || '—'}</strong>
              </div>
              <hr className="border-gray-200" />
              <div className="flex justify-between text-base">
                <span className="text-gray-600 font-semibold">Amount:</span>
                <strong className={viewTxn.direction === 'IN' ? 'text-[#16834A]' : 'text-[#DC3545]'}>
                  {formatINR(viewTxn.amount)}
                </strong>
              </div>
              {viewTxn.remarks && (
                <div className="p-3 rounded-lg bg-gray-50 text-xs text-gray-600">
                  <strong>Remarks:</strong> {viewTxn.remarks}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
