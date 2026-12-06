import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, FileUp, Plus, Wallet } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { supabase } from '../lib/supabase';
import { formatINR, newIdempotencyKey, todayISO } from '../lib/formatters';

export const EXPENSE_CATEGORIES = [
  'Diesel',
  'Repair',
  'Service and maintenance',
  'Operating cost',
  'Miscellaneous',
];

export default function AddExpensePage() {
  const { businessId } = useAuth();
  const { showError, showSuccess } = useToast();

  const [machinery, setMachinery] = useState([]);
  const [vehicles, setVehicles] = useState([]);
  const [form, setForm] = useState({
    expense_date: todayISO(),
    category: 'Diesel',
    description: '',
    amount: '',
    payment_mode: 'Cash',
    asset_ref: '', // 'm:<id>' | 'v:<id>' | ''
    remarks: '',
  });
  const [receiptFile, setReceiptFile] = useState(null);
  const [idempotencyKey, setIdempotencyKey] = useState(() => newIdempotencyKey());
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [createdExpense, setCreatedExpense] = useState(null);

  useEffect(() => {
    if (!businessId || !supabase) return;
    Promise.all([
      supabase
        .from('machinery')
        .select('id, name, asset_type')
        .eq('business_id', businessId)
        .order('name', { ascending: true }),
      supabase
        .from('vehicles')
        .select('id, vehicle_number, vehicle_type')
        .eq('business_id', businessId)
        .eq('is_active', true)
        .order('vehicle_number', { ascending: true }),
    ]).then(([mRes, vRes]) => {
      setMachinery(mRes.data || []);
      setVehicles(vRes.data || []);
    });
  }, [businessId]);

  const handleFileChange = (e) => {
    const file = e.target.files?.[0];
    if (!file) {
      setReceiptFile(null);
      return;
    }
    const allowed = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
    if (!allowed.includes(file.type)) {
      setError('Receipt must be a JPG, PNG, WEBP image, or PDF file.');
      e.target.value = '';
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setError('Receipt file must be 10 MB or smaller.');
      e.target.value = '';
      return;
    }
    setError('');
    setReceiptFile(file);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setCreatedExpense(null);

    if (!businessId) {
      const msg = 'Business workspace not loaded. Please refresh or run SQL setup.';
      setError(msg);
      showError(msg);
      return;
    }
    if (!form.description.trim()) {
      setError('Description is required.');
      showError('Description is required.');
      return;
    }
    if (Number(form.amount) <= 0) {
      setError('Expense amount must be greater than zero.');
      showError('Expense amount must be greater than zero.');
      return;
    }

    setSubmitting(true);
    try {
      let receiptPath = null;
      if (receiptFile) {
        const cleanName = receiptFile.name.replace(/[^a-zA-Z0-9._-]/g, '_');
        receiptPath = `${businessId}/expenses/${Date.now()}-${cleanName}`;
        const { error: uploadErr } = await supabase.storage
          .from('business-receipts')
          .upload(receiptPath, receiptFile, { upsert: false });
        if (uploadErr) throw uploadErr;
      }

      let machineryId = null;
      let vehicleId = null;
      if (form.asset_ref.startsWith('m:')) machineryId = form.asset_ref.slice(2);
      if (form.asset_ref.startsWith('v:')) vehicleId = form.asset_ref.slice(2);

      const { data, error: rpcErr } = await supabase.rpc('record_expense', {
        p_business_id: businessId,
        p_expense_date: form.expense_date,
        p_category: form.category,
        p_description: form.description.trim(),
        p_amount: Number(form.amount),
        p_payment_mode: form.payment_mode,
        p_machinery_id: machineryId,
        p_vehicle_id: vehicleId,
        p_receipt_path: receiptPath,
        p_remarks: form.remarks.trim() || null,
        p_idempotency_key: idempotencyKey,
      });

      if (rpcErr) throw rpcErr;

      setCreatedExpense({ ...data, amount: Number(form.amount), category: form.category });
      showSuccess(`Expense ${data?.expense_code || ''} saved!`);
      setIdempotencyKey(newIdempotencyKey());
      setForm((prev) => ({
        ...prev,
        description: '',
        amount: '',
        asset_ref: '',
        remarks: '',
      }));
      setReceiptFile(null);
    } catch (err) {
      const msg = err?.message || 'Failed to save expense.';
      setError(msg);
      showError(msg);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-2xl mx-auto space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-[#17191C]">Add Daily Expense</h1>
          <p className="text-sm text-gray-600">
            Log diesel, repairs, service, or operating expenses with optional private receipt bills.
          </p>
        </div>
        <Link
          to="/expenses"
          className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#E58A24] hover:underline"
        >
          <Wallet className="w-4 h-4" /> View All Expenses
        </Link>
      </div>

      {error && (
        <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-sm text-[#DC3545]">
          {error}
        </div>
      )}

      {createdExpense && (
        <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-sm text-[#16834A]">
            <CheckCircle2 className="w-5 h-5 shrink-0" />
            <span>
              Expense <strong>{createdExpense.expense_code}</strong> saved ({createdExpense.category}{' '}
              — {formatINR(createdExpense.amount)})
            </span>
          </div>
          <Link
            to="/expenses"
            className="px-3 py-1.5 rounded-lg bg-[#16834A] text-white text-xs font-semibold shrink-0"
          >
            View Register
          </Link>
        </div>
      )}

      <form
        onSubmit={handleSubmit}
        className="bg-white rounded-2xl border border-gray-200 p-5 sm:p-6 shadow-xs space-y-4"
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Expense Date *</label>
            <input
              type="date"
              required
              value={form.expense_date}
              onChange={(e) => setForm({ ...form, expense_date: e.target.value })}
              className="w-full px-3.5 py-2.5 rounded-xl border border-gray-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#E58A24]"
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Category *</label>
            <select
              required
              value={form.category}
              onChange={(e) => setForm({ ...form, category: e.target.value })}
              className="w-full px-3.5 py-2.5 rounded-xl border border-gray-300 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-[#E58A24]"
            >
              {EXPENSE_CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">Description *</label>
          <input
            type="text"
            required
            value={form.description}
            onChange={(e) => setForm({ ...form, description: e.target.value })}
            placeholder="e.g. 120 Litres Diesel for JCB & Crusher DG"
            className="w-full px-3.5 py-2.5 rounded-xl border border-gray-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#E58A24]"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Amount (₹) *</label>
            <input
              type="number"
              required
              min="0.01"
              step="0.01"
              value={form.amount}
              onChange={(e) => setForm({ ...form, amount: e.target.value })}
              placeholder="0.00"
              className="w-full px-3.5 py-2.5 rounded-xl border border-gray-300 text-sm tabular-nums focus:outline-none focus:ring-2 focus:ring-[#E58A24]"
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Payment Mode *</label>
            <select
              value={form.payment_mode}
              onChange={(e) => setForm({ ...form, payment_mode: e.target.value })}
              className="w-full px-3.5 py-2.5 rounded-xl border border-gray-300 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-[#E58A24]"
            >
              <option value="Cash">Cash</option>
              <option value="UPI">UPI</option>
              <option value="Bank transfer">Bank transfer</option>
            </select>
          </div>
        </div>

        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">
            Related Machinery or Vehicle (Optional)
          </label>
          <select
            value={form.asset_ref}
            onChange={(e) => setForm({ ...form, asset_ref: e.target.value })}
            className="w-full px-3.5 py-2.5 rounded-xl border border-gray-300 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-[#E58A24]"
          >
            <option value="">General Crusher Expense (Not linked to specific asset)</option>
            {machinery.length > 0 && (
              <optgroup label="Machinery">
                {machinery.map((m) => (
                  <option key={m.id} value={`m:${m.id}`}>
                    {m.name} ({m.asset_type})
                  </option>
                ))}
              </optgroup>
            )}
            {vehicles.length > 0 && (
              <optgroup label="Vehicles">
                {vehicles.map((v) => (
                  <option key={v.id} value={`v:${v.id}`}>
                    {v.vehicle_number} ({v.vehicle_type})
                  </option>
                ))}
              </optgroup>
            )}
          </select>
        </div>

        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">
            Receipt Attachment (Optional — JPG, PNG, WEBP, PDF up to 10MB)
          </label>
          <label className="flex items-center justify-center gap-2 px-4 py-3 rounded-xl border-2 border-dashed border-gray-300 hover:border-[#E58A24] bg-gray-50 cursor-pointer text-sm text-gray-600">
            <FileUp className="w-4 h-4 text-[#E58A24]" />
            <span>{receiptFile ? receiptFile.name : 'Click to attach receipt photo or PDF'}</span>
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp,application/pdf"
              onChange={handleFileChange}
              className="hidden"
            />
          </label>
          <p className="text-[11px] text-gray-500 mt-1">
            Stored securely in your private Supabase bucket; only authorized business staff can view.
          </p>
        </div>

        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">Remarks (Optional)</label>
          <input
            type="text"
            value={form.remarks}
            onChange={(e) => setForm({ ...form, remarks: e.target.value })}
            placeholder="Vendor / petrol bunk name, bill number, etc."
            className="w-full px-3.5 py-2.5 rounded-xl border border-gray-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#E58A24]"
          />
        </div>

        <button
          type="submit"
          disabled={submitting}
          className="w-full py-3.5 px-6 rounded-xl bg-[#E58A24] hover:bg-[#CF7816] text-white font-bold text-base shadow-sm cursor-pointer disabled:opacity-60 flex items-center justify-center gap-2"
        >
          <Plus className="w-5 h-5" />
          {submitting ? 'Saving Expense...' : 'Save Expense'}
        </button>
      </form>
    </div>
  );
}
