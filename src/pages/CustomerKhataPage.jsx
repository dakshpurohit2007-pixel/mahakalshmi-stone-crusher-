import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  Download,
  IndianRupee,
  RotateCcw,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { supabase } from '../lib/supabase';
import { formatCFT, formatDate, formatINR, newIdempotencyKey, todayISO } from '../lib/formatters';
import { fromPaise, toPaise } from '../lib/money';
import { exportCustomerLedgerPDF } from '../lib/exports';
import { canAccessRoute } from '../lib/roles';

export default function CustomerKhataPage() {
  const { id } = useParams();
  const { business, businessId, role, settings } = useAuth();
  const { showError, showSuccess } = useToast();
  const dateFormat = settings?.date_format || 'DD/MM/YYYY';
  const canRecordPayment = canAccessRoute(role, ['OWNER', 'ACCOUNTANT']);
  const isOwner = role === 'OWNER';

  const [customer, setCustomer] = useState(null);
  const [trips, setTrips] = useState([]);
  const [payments, setPayments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Record Payment Modal
  const [payModalOpen, setPayModalOpen] = useState(false);
  const [payForm, setPayForm] = useState({
    payment_date: todayISO(),
    amount: '',
    payment_mode: 'Cash',
    reference_number: '',
    remarks: '',
    is_adjustment: false,
  });
  const [idempotencyKey, setIdempotencyKey] = useState(() => newIdempotencyKey());
  const [savingPay, setSavingPay] = useState(false);
  const [payModalError, setPayModalError] = useState('');

  const loadKhata = async () => {
    if (!businessId || !id || !supabase) return;
    setLoading(true);
    setError('');
    try {
      const [custRes, tripRes, payRes] = await Promise.all([
        supabase
          .from('customers')
          .select('*')
          .eq('id', id)
          .eq('business_id', businessId)
          .single(),
        supabase
          .from('trips')
          .select('*')
          .eq('business_id', businessId)
          .eq('customer_id', id)
          .eq('is_reversed', false)
          .order('trip_date', { ascending: true })
          .order('created_at', { ascending: true }),
        supabase
          .from('customer_payments')
          .select('*')
          .eq('business_id', businessId)
          .eq('customer_id', id)
          .eq('is_reversed', false)
          .order('payment_date', { ascending: true })
          .order('created_at', { ascending: true }),
      ]);

      if (custRes.error) throw custRes.error;
      if (tripRes.error) throw tripRes.error;
      if (payRes.error) throw payRes.error;

      setCustomer(custRes.data);
      setTrips(tripRes.data || []);
      setPayments(payRes.data || []);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadKhata();
  }, [businessId, id]);

  const { ledgerRows, summary } = useMemo(() => {
    if (!customer) {
      return {
        ledgerRows: [],
        summary: { openingBalance: 0, totalPurchases: 0, totalPaid: 0, currentOutstanding: 0 },
      };
    }

    const openingPaise = toPaise(customer.opening_balance);
    let totalPurchasesPaise = 0;
    let totalPaidPaise = 0;

    const events = [
      ...trips.map((t) => ({
        kind: 'TRIP',
        id: t.id,
        date: t.trip_date,
        createdAt: t.created_at,
        refCode: t.trip_code,
        particulars: `${t.material_name} (${formatCFT(t.quantity_cft)} @ ${formatINR(t.rate_per_cft)}) · ${t.vehicle_number}`,
        debitPaise: toPaise(t.total_amount),
        creditPaise: toPaise(t.amount_received),
        mode: t.payment_mode,
        remarks: t.remarks,
      })),
      ...payments.map((p) => ({
        kind: 'PAYMENT',
        id: p.id,
        date: p.payment_date,
        createdAt: p.created_at,
        refCode: p.payment_code,
        particulars: p.is_adjustment
          ? `Account Adjustment (${p.payment_mode})`
          : `Payment Received (${p.payment_mode})${p.reference_number ? ` · Ref: ${p.reference_number}` : ''}`,
        debitPaise: 0,
        creditPaise: toPaise(p.amount),
        mode: p.payment_mode,
        remarks: p.remarks,
        isAdjustment: p.is_adjustment,
      })),
    ].sort((a, b) => {
      if (a.date !== b.date) return a.date.localeCompare(b.date);
      return (a.createdAt || '').localeCompare(b.createdAt || '');
    });

    let runningPaise = openingPaise;
    const rows = [
      {
        key: 'opening',
        dateLabel: 'Opening',
        refCode: 'OPENING',
        particulars: 'Opening Balance',
        debit: 0,
        credit: 0,
        runningBalance: fromPaise(runningPaise),
        kind: 'OPENING',
      },
    ];

    events.forEach((ev) => {
      totalPurchasesPaise += ev.debitPaise;
      totalPaidPaise += ev.creditPaise;
      runningPaise = runningPaise + ev.debitPaise - ev.creditPaise;

      rows.push({
        ...ev,
        key: `${ev.kind}-${ev.id}`,
        dateLabel: formatDate(ev.date, dateFormat),
        debit: fromPaise(ev.debitPaise),
        credit: fromPaise(ev.creditPaise),
        runningBalance: fromPaise(runningPaise),
      });
    });

    return {
      ledgerRows: rows,
      summary: {
        openingBalance: fromPaise(openingPaise),
        totalPurchases: fromPaise(totalPurchasesPaise),
        totalPaid: fromPaise(totalPaidPaise),
        currentOutstanding: fromPaise(runningPaise),
      },
    };
  }, [customer, trips, payments, dateFormat]);

  const handleRecordPayment = async (e) => {
    e.preventDefault();
    if (!Number(payForm.amount) || Number(payForm.amount) <= 0) {
      const msg = 'Payment amount must be greater than zero.';
      setPayModalError(msg);
      showError(msg);
      return;
    }
    setSavingPay(true);
    setError('');
    setPayModalError('');
    try {
      const { error: rpcErr } = await supabase.rpc('record_customer_payment', {
        p_business_id: businessId,
        p_customer_id: id,
        p_payment_date: payForm.payment_date,
        p_amount: Number(payForm.amount),
        p_payment_mode: payForm.payment_mode,
        p_reference_number: payForm.reference_number.trim() || null,
        p_remarks: payForm.remarks.trim() || null,
        p_trip_id: null,
        p_is_adjustment: payForm.is_adjustment,
        p_idempotency_key: idempotencyKey,
      });
      if (rpcErr) throw rpcErr;

      setPayModalOpen(false);
      showSuccess('Customer payment recorded and Khata updated.');
      setIdempotencyKey(newIdempotencyKey());
      setPayForm({
        payment_date: todayISO(),
        amount: '',
        payment_mode: 'Cash',
        reference_number: '',
        remarks: '',
        is_adjustment: false,
      });
      await loadKhata();
    } catch (err) {
      const msg = err?.message || 'Failed to record payment.';
      setPayModalError(msg);
      setError(msg);
      showError(msg);
    } finally {
      setSavingPay(false);
    }
  };

  const handleReversePayment = async (paymentId, code) => {
    const reason = window.prompt(`Enter reason to reverse payment ${code} (logged in Audit Log):`);
    if (!reason || !reason.trim()) return;
    setError('');
    try {
      const { error: rpcErr } = await supabase.rpc('reverse_financial_transaction', {
        p_business_id: businessId,
        p_table_name: 'customer_payments',
        p_record_id: paymentId,
        p_reason: reason.trim(),
      });
      if (rpcErr) throw rpcErr;
      await loadKhata();
    } catch (err) {
      setError(err.message);
    }
  };

  if (loading) {
    return <div className="p-8 text-center text-gray-500">Loading customer Khata...</div>;
  }

  if (!customer) {
    return (
      <div className="p-8 text-center space-y-3">
        <p className="text-gray-600">Customer not found.</p>
        <Link to="/customers" className="text-sm font-semibold text-[#E58A24] hover:underline">
          Back to Customers
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <Link
            to="/customers"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-gray-500 hover:text-[#17191C] mb-1"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> Back to Customers
          </Link>
          <h1 className="text-xl sm:text-2xl font-bold text-[#17191C]">
            {customer.name} — Customer Khata
          </h1>
          <p className="text-sm text-gray-600">
            {[customer.mobile, customer.address].filter(Boolean).join(' · ') || 'Customer Ledger'}
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() =>
              exportCustomerLedgerPDF({
                business,
                customer,
                ledgerRows,
                summary,
                dateFormat,
              })
            }
            className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-lg border border-gray-300 bg-white hover:bg-gray-50 text-xs sm:text-sm font-semibold text-[#17191C] cursor-pointer"
          >
            <Download className="w-4 h-4" /> Download Ledger PDF
          </button>

          {canRecordPayment && (
            <button
              type="button"
              onClick={() => {
                setPayForm((prev) => ({
                  ...prev,
                  amount: summary.currentOutstanding > 0 ? String(summary.currentOutstanding) : '',
                }));
                setPayModalOpen(true);
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-lg bg-[#16834A] hover:bg-emerald-700 text-white text-xs sm:text-sm font-semibold cursor-pointer"
            >
              <IndianRupee className="w-4 h-4" /> Record Payment
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-sm text-[#DC3545]">
          {error}
        </div>
      )}

      {/* Khata Balance KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white rounded-xl border border-gray-200 p-4">
          <p className="text-xs text-gray-500">Opening Balance</p>
          <p className="text-lg font-bold text-[#17191C] tabular-nums mt-1">
            {formatINR(summary.openingBalance)}
          </p>
        </div>
        <div className="bg-white rounded-xl border border-gray-200 p-4">
          <p className="text-xs text-gray-500">New Purchases (Trips)</p>
          <p className="text-lg font-bold text-[#17191C] tabular-nums mt-1">
            {formatINR(summary.totalPurchases)}
          </p>
        </div>
        <div className="bg-white rounded-xl border border-gray-200 p-4">
          <p className="text-xs text-gray-500">Total Payments Received</p>
          <p className="text-lg font-bold text-[#16834A] tabular-nums mt-1">
            {formatINR(summary.totalPaid)}
          </p>
        </div>
        <div className="bg-white rounded-xl border border-gray-200 p-4">
          <p className="text-xs text-gray-500">Current Outstanding</p>
          <p
            className={`text-xl font-extrabold tabular-nums mt-1 ${
              summary.currentOutstanding > 0 ? 'text-[#DC3545]' : 'text-[#16834A]'
            }`}
          >
            {formatINR(summary.currentOutstanding)}
          </p>
        </div>
      </div>

      {/* Ledger Table */}
      <div className="bg-white rounded-2xl border border-gray-200 overflow-hidden shadow-xs">
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="bg-[#17191C] text-white text-xs uppercase">
              <tr>
                <th className="py-3 px-4">Date</th>
                <th className="py-3 px-4">Ref / Code</th>
                <th className="py-3 px-4">Particulars</th>
                <th className="py-3 px-4 text-right">Purchase (+)</th>
                <th className="py-3 px-4 text-right">Received (-)</th>
                <th className="py-3 px-4 text-right">Running Balance</th>
                {isOwner && <th className="py-3 px-4 text-right">Action</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {ledgerRows.map((row) => (
                <tr key={row.key} className={row.kind === 'OPENING' ? 'bg-gray-50 font-medium' : 'hover:bg-gray-50'}>
                  <td className="py-3 px-4 whitespace-nowrap">{row.dateLabel}</td>
                  <td className="py-3 px-4 font-mono text-xs text-gray-600">{row.refCode}</td>
                  <td className="py-3 px-4">
                    <p className="text-[#17191C]">{row.particulars}</p>
                    {row.remarks && <p className="text-xs text-gray-500">{row.remarks}</p>}
                  </td>
                  <td className="py-3 px-4 text-right tabular-nums">
                    {row.debit > 0 ? formatINR(row.debit) : '—'}
                  </td>
                  <td className="py-3 px-4 text-right tabular-nums text-[#16834A] font-medium">
                    {row.credit > 0 ? formatINR(row.credit) : '—'}
                  </td>
                  <td
                    className={`py-3 px-4 text-right tabular-nums font-bold ${
                      row.runningBalance > 0 ? 'text-[#DC3545]' : 'text-[#16834A]'
                    }`}
                  >
                    {formatINR(row.runningBalance)}
                  </td>
                  {isOwner && (
                    <td className="py-3 px-4 text-right">
                      {row.kind === 'PAYMENT' && (
                        <button
                          type="button"
                          onClick={() => handleReversePayment(row.id, row.refCode)}
                          title="Reverse payment"
                          className="p-1.5 rounded-lg text-gray-400 hover:text-[#DC3545] hover:bg-red-50 cursor-pointer"
                        >
                          <RotateCcw className="w-4 h-4" />
                        </button>
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Record Customer Payment Modal */}
      {payModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white rounded-2xl shadow-xl overflow-hidden">
            <div className="bg-[#16834A] text-white px-5 py-4 flex items-center justify-between">
              <div>
                <h3 className="font-bold">Record Customer Payment</h3>
                <p className="text-xs text-emerald-100">
                  Reduces {customer.name}&apos;s outstanding balance (not counted as a new sale)
                </p>
              </div>
              <button type="button" onClick={() => setPayModalOpen(false)} className="cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleRecordPayment} className="p-5 space-y-3.5 text-sm">
              {payModalError && (
                <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-[#DC3545] font-medium">
                  {payModalError}
                </div>
              )}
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
                  <label className="block font-medium text-gray-700 mb-1">UTR / Ref No</label>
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
                  placeholder="Received against old dues / cash settlement"
                  className="w-full px-3 py-2.5 rounded-lg border border-gray-300"
                />
              </div>

              <label className="inline-flex items-center gap-2 cursor-pointer text-xs text-gray-600">
                <input
                  type="checkbox"
                  checked={payForm.is_adjustment}
                  onChange={(e) => setPayForm({ ...payForm, is_adjustment: e.target.checked })}
                  className="rounded border-gray-300"
                />
                Mark as Discount / Balance Adjustment
              </label>

              <div className="flex gap-2 pt-2">
                <button
                  type="submit"
                  disabled={savingPay}
                  className="flex-1 py-2.5 rounded-lg bg-[#16834A] hover:bg-emerald-700 text-white font-semibold cursor-pointer"
                >
                  {savingPay ? 'Recording...' : 'Save Payment'}
                </button>
                <button
                  type="button"
                  onClick={() => setPayModalOpen(false)}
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
