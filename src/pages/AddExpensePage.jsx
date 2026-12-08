import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, FileUp, Info, Plus, Truck, Wallet, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { supabase } from '../lib/supabase';
import { formatINR, newIdempotencyKey, todayISO } from '../lib/formatters';
import { canAccessRoute } from '../lib/roles';
import {
  ALL_EXPENSE_CATEGORIES,
  EXPENSE_CATEGORIES_CONFIG,
  EXPENSE_GROUPS,
  MACHINERY_ASSET_TYPES,
  getCategoryConfig,
} from '../lib/expenseCategories';

export const EXPENSE_CATEGORIES = ALL_EXPENSE_CATEGORIES;

export default function AddExpensePage() {
  const { businessId, role, settings } = useAuth();
  const { showError, showSuccess } = useToast();
  const canAddAssets = canAccessRoute(role, ['OWNER', 'MANAGER']);

  const vehicleTypes = useMemo(() => {
    if (Array.isArray(settings?.vehicle_types) && settings.vehicle_types.length > 0) {
      return settings.vehicle_types;
    }
    return ['Tractor', 'Tipper', 'Tripper', 'Other'];
  }, [settings]);

  const [machinery, setMachinery] = useState([]);
  const [vehicles, setVehicles] = useState([]);
  const [form, setForm] = useState({
    expense_date: todayISO(),
    category: 'Diesel / Petrol',
    subcategory: 'Diesel',
    partner_name: '',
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

  // Quick "+ Add Vehicle/Machine" Modal
  const [quickAssetOpen, setQuickAssetOpen] = useState(false);
  const [quickAssetMode, setQuickAssetMode] = useState('machinery'); // 'machinery' | 'vehicle'
  const [quickMachForm, setQuickMachForm] = useState({
    name: '',
    asset_type: 'Crusher machine',
    registration_number: '',
  });
  const [quickVehForm, setQuickVehForm] = useState({
    vehicle_number: '',
    vehicle_type: 'Tractor',
    owner_type: 'OWNED',
  });
  const [savingQuickAsset, setSavingQuickAsset] = useState(false);
  const [quickAssetError, setQuickAssetError] = useState('');

  const loadAssets = useCallback(async () => {
    if (!businessId || !supabase) return;
    const [mRes, vRes] = await Promise.all([
      supabase
        .from('machinery')
        .select('id, name, asset_type, registration_number')
        .eq('business_id', businessId)
        .order('name', { ascending: true }),
      supabase
        .from('vehicles')
        .select('id, vehicle_number, vehicle_type, owner_type')
        .eq('business_id', businessId)
        .eq('is_active', true)
        .order('vehicle_number', { ascending: true }),
    ]);
    setMachinery(mRes.data || []);
    setVehicles(vRes.data || []);
  }, [businessId]);

  useEffect(() => {
    loadAssets();
  }, [loadAssets]);

  const activeCategoryConfig = useMemo(
    () => getCategoryConfig(form.category),
    [form.category]
  );

  const handleCategoryChange = (nextCategory) => {
    const cfg = getCategoryConfig(nextCategory);
    const nextSub = cfg.defaultSubcategory;
    const nextPartner =
      nextCategory === 'Partner Withdrawal'
        ? nextSub === 'Custom Partner'
          ? ''
          : nextSub
        : '';

    setForm((prev) => ({
      ...prev,
      category: nextCategory,
      subcategory: nextSub,
      partner_name: nextPartner,
      asset_ref: cfg.assetMode === 'none' ? '' : prev.asset_ref,
    }));
  };

  const handleSubcategoryChange = (nextSub) => {
    setForm((prev) => ({
      ...prev,
      subcategory: nextSub,
      partner_name:
        prev.category === 'Partner Withdrawal'
          ? nextSub === 'Custom Partner'
            ? ''
            : nextSub
          : prev.partner_name,
    }));
  };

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

  const handleQuickSaveAsset = async (e) => {
    e.preventDefault();
    if (!businessId) return;
    setSavingQuickAsset(true);
    setQuickAssetError('');
    try {
      if (quickAssetMode === 'machinery') {
        if (!quickMachForm.name.trim()) {
          throw new Error('Machine / Asset name is required.');
        }
        const { data, error: insErr } = await supabase
          .from('machinery')
          .insert({
            business_id: businessId,
            name: quickMachForm.name.trim(),
            asset_type: quickMachForm.asset_type,
            registration_number: quickMachForm.registration_number.trim() || null,
            status: 'Active',
          })
          .select('id, name, asset_type, registration_number')
          .single();
        if (insErr) throw insErr;
        await loadAssets();
        setForm((prev) => ({ ...prev, asset_ref: `m:${data.id}` }));
        showSuccess(`${data.name} added and selected.`);
      } else {
        if (!quickVehForm.vehicle_number.trim()) {
          throw new Error('Vehicle number is required.');
        }
        const { data, error: insErr } = await supabase
          .from('vehicles')
          .insert({
            business_id: businessId,
            vehicle_number: quickVehForm.vehicle_number.trim().toUpperCase(),
            vehicle_type: quickVehForm.vehicle_type,
            owner_type: quickVehForm.owner_type,
            is_active: true,
          })
          .select('id, vehicle_number, vehicle_type, owner_type')
          .single();
        if (insErr) throw insErr;
        await loadAssets();
        setForm((prev) => ({ ...prev, asset_ref: `v:${data.id}` }));
        showSuccess(`${data.vehicle_number} added and selected.`);
      }
      setQuickAssetOpen(false);
      setQuickMachForm({ name: '', asset_type: 'Crusher machine', registration_number: '' });
      setQuickVehForm({ vehicle_number: '', vehicle_type: vehicleTypes[0] || 'Tractor', owner_type: 'OWNED' });
    } catch (err) {
      setQuickAssetError(err?.message || 'Failed to add vehicle or machine.');
    } finally {
      setSavingQuickAsset(false);
    }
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

    if (activeCategoryConfig.assetMode === 'required' && !form.asset_ref) {
      const msg = 'Please select the specific Vehicle or Crusher/Machine for Diesel / Petrol fuel tracking.';
      setError(msg);
      showError(msg);
      return;
    }

    if (form.category === 'Partner Withdrawal' && !form.partner_name.trim()) {
      const msg = 'Please enter or select the Partner Name for Partner Withdrawal.';
      setError(msg);
      showError(msg);
      return;
    }

    if (!form.description.trim()) {
      const msg =
        form.category === 'Partner Withdrawal'
          ? 'Withdrawal note / description is required.'
          : 'Description is required.';
      setError(msg);
      showError(msg);
      return;
    }

    if (Number(form.amount) <= 0) {
      const msg = 'Expense amount must be greater than zero.';
      setError(msg);
      showError(msg);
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

      const partnerNameToSave =
        form.category === 'Partner Withdrawal' ? form.partner_name.trim() || form.subcategory : null;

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
        p_subcategory: form.subcategory || null,
        p_partner_name: partnerNameToSave,
        p_expense_group: activeCategoryConfig.expenseGroup,
      });

      if (rpcErr) throw rpcErr;

      setCreatedExpense({
        ...data,
        amount: Number(form.amount),
        category: form.category,
        subcategory: form.subcategory,
        partner_name: partnerNameToSave,
      });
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

  const showAssetSelector = activeCategoryConfig.assetMode !== 'none';
  const isDrawingGroup = activeCategoryConfig.expenseGroup === EXPENSE_GROUPS.NON_OPERATING_DRAWING;

  const descriptionPlaceholder =
    form.category === 'Diesel / Petrol'
      ? `e.g. 60 Litres ${form.subcategory} filled`
      : form.category === 'Repair & Maintenance'
      ? `e.g. ${form.subcategory} work / bill details`
      : form.category === 'Partner Withdrawal'
      ? 'e.g. Monthly profit withdrawal / cash taken by partner'
      : form.category === 'Political'
      ? `e.g. ${form.subcategory} details`
      : form.category === 'Personal'
      ? `e.g. ${form.subcategory} expense details`
      : 'e.g. Expense description';

  return (
    <div className="max-w-2xl mx-auto space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-[#17191C]">Add Daily Expense</h1>
          <p className="text-sm text-gray-600">
            Record vehicle-wise fuel, repairs, operating costs, political, personal, or partner withdrawals.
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
              Entry <strong>{createdExpense.expense_code}</strong> saved ({createdExpense.category}
              {createdExpense.subcategory ? ` → ${createdExpense.subcategory}` : ''} —{' '}
              {formatINR(createdExpense.amount)})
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
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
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
            <label className="block text-sm font-medium text-gray-700 mb-1">Main Category *</label>
            <select
              required
              value={form.category}
              onChange={(e) => handleCategoryChange(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl border border-gray-300 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-[#E58A24]"
            >
              {EXPENSE_CATEGORIES_CONFIG.map((cat) => (
                <option key={cat.value} value={cat.value}>
                  {cat.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">
              {form.category === 'Diesel / Petrol'
                ? 'Fuel Type *'
                : form.category === 'Partner Withdrawal'
                ? 'Partner / Type *'
                : 'Subcategory *'}
            </label>
            <select
              required
              value={form.subcategory}
              onChange={(e) => handleSubcategoryChange(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl border border-gray-300 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-[#E58A24]"
            >
              {activeCategoryConfig.subcategories.map((sub) => (
                <option key={sub} value={sub}>
                  {sub}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Accounting Group Indicator */}
        <div
          className={`flex items-start gap-2 px-3.5 py-2.5 rounded-xl text-xs border ${
            isDrawingGroup
              ? 'bg-purple-50 border-purple-200 text-purple-800'
              : 'bg-gray-50 border-gray-200 text-gray-700'
          }`}
        >
          <Info className="w-4 h-4 shrink-0 mt-0.5" />
          <span>
            {isDrawingGroup ? (
              <>
                <strong>Non-Operating Drawing / Personal:</strong> Tracked in Cash Flow &amp; Hand/Bank Balance,{' '}
                <strong>excluded from Crusher Operating Profit</strong> so actual plant profit stays accurate.
              </>
            ) : (
              <>
                <strong>Crusher Operating Expense:</strong> Included in Crusher Operating Profit and Cash Flow.
              </>
            )}
          </span>
        </div>

        {/* Partner Name when Partner Withdrawal is selected */}
        {form.category === 'Partner Withdrawal' && (
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">
              Partner Name {form.subcategory === 'Custom Partner' ? '*' : '(Optional / Editable)'}
            </label>
            <input
              type="text"
              required={form.subcategory === 'Custom Partner'}
              value={form.partner_name}
              onChange={(e) => setForm({ ...form, partner_name: e.target.value })}
              placeholder="Enter partner name (e.g. Partner 1, Ramesh, etc.)"
              className="w-full px-3.5 py-2.5 rounded-xl border border-gray-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#E58A24]"
            />
          </div>
        )}

        {/* Vehicle / Machine Selector for Fuel and Repair & Maintenance */}
        {showAssetSelector && (
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="block text-sm font-medium text-gray-700">
                Vehicle / Crusher / Machine{' '}
                {activeCategoryConfig.assetMode === 'required' ? '*' : '(Optional)'}
              </label>
              {canAddAssets && (
                <button
                  type="button"
                  onClick={() => {
                    setQuickAssetError('');
                    setQuickAssetOpen(true);
                  }}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#E58A24] hover:underline cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" /> Add Vehicle/Machine
                </button>
              )}
            </div>
            <select
              required={activeCategoryConfig.assetMode === 'required'}
              value={form.asset_ref}
              onChange={(e) => setForm({ ...form, asset_ref: e.target.value })}
              className="w-full px-3.5 py-2.5 rounded-xl border border-gray-300 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-[#E58A24]"
            >
              <option value="">
                {activeCategoryConfig.assetMode === 'required'
                  ? '— Select specific Vehicle or Machine (Required for Fuel) —'
                  : 'General Crusher / Workshop (Not linked to specific asset)'}
              </option>
              {machinery.length > 0 && (
                <optgroup label="Machinery & Plant Vehicles (Crusher, JCB, Loader, Tractor, Tipper...)">
                  {machinery.map((m) => (
                    <option key={m.id} value={`m:${m.id}`}>
                      {m.name} ({m.asset_type}
                      {m.registration_number ? ` · ${m.registration_number}` : ''})
                    </option>
                  ))}
                </optgroup>
              )}
              {vehicles.length > 0 && (
                <optgroup label="Registered Fleet Vehicles">
                  {vehicles.map((v) => (
                    <option key={v.id} value={`v:${v.id}`}>
                      {v.vehicle_number} ({v.vehicle_type} · {v.owner_type})
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
            {machinery.length === 0 && vehicles.length === 0 && (
              <p className="text-xs text-amber-700 mt-1">
                No vehicles or machines registered yet. Click &ldquo;+ Add Vehicle/Machine&rdquo; above to add one.
              </p>
            )}
          </div>
        )}

        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">
            {form.category === 'Partner Withdrawal' ? 'Withdrawal Note / Description *' : 'Description *'}
          </label>
          <input
            type="text"
            required
            value={form.description}
            onChange={(e) => setForm({ ...form, description: e.target.value })}
            placeholder={descriptionPlaceholder}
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
            placeholder="Vendor / petrol bunk name, bill number, litres, etc."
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

      {/* Quick "+ Add Vehicle/Machine" Modal */}
      {quickAssetOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white rounded-2xl shadow-xl overflow-hidden">
            <div className="bg-[#17191C] text-white px-5 py-4 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Truck className="w-4 h-4 text-[#E58A24]" />
                <h3 className="font-bold">Quick Add Vehicle / Machine</h3>
              </div>
              <button
                type="button"
                onClick={() => setQuickAssetOpen(false)}
                className="cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleQuickSaveAsset} className="p-5 space-y-3.5 text-sm">
              {quickAssetError && (
                <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-[#DC3545]">
                  {quickAssetError}
                </div>
              )}

              <div className="flex gap-2 bg-gray-100 p-1 rounded-xl">
                <button
                  type="button"
                  onClick={() => setQuickAssetMode('machinery')}
                  className={`flex-1 py-2 rounded-lg text-xs font-semibold cursor-pointer ${
                    quickAssetMode === 'machinery'
                      ? 'bg-[#17191C] text-white'
                      : 'text-gray-700 hover:bg-gray-200'
                  }`}
                >
                  Machine / Crusher / Fleet
                </button>
                <button
                  type="button"
                  onClick={() => setQuickAssetMode('vehicle')}
                  className={`flex-1 py-2 rounded-lg text-xs font-semibold cursor-pointer ${
                    quickAssetMode === 'vehicle'
                      ? 'bg-[#17191C] text-white'
                      : 'text-gray-700 hover:bg-gray-200'
                  }`}
                >
                  Numbered Vehicle
                </button>
              </div>

              {quickAssetMode === 'machinery' ? (
                <>
                  <div>
                    <label className="block font-medium text-gray-700 mb-1">
                      Vehicle / Machine Name *
                    </label>
                    <input
                      type="text"
                      required
                      value={quickMachForm.name}
                      onChange={(e) =>
                        setQuickMachForm({ ...quickMachForm, name: e.target.value })
                      }
                      placeholder="e.g. Crusher Machine, Tractor 1, JCB 3DX"
                      className="w-full px-3.5 py-2.5 rounded-lg border border-gray-300"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block font-medium text-gray-700 mb-1">Asset Type *</label>
                      <select
                        value={quickMachForm.asset_type}
                        onChange={(e) =>
                          setQuickMachForm({ ...quickMachForm, asset_type: e.target.value })
                        }
                        className="w-full px-3 py-2.5 rounded-lg border border-gray-300 bg-white"
                      >
                        {MACHINERY_ASSET_TYPES.map((t) => (
                          <option key={t} value={t}>
                            {t}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block font-medium text-gray-700 mb-1">
                        Reg / Serial No
                      </label>
                      <input
                        type="text"
                        value={quickMachForm.registration_number}
                        onChange={(e) =>
                          setQuickMachForm({
                            ...quickMachForm,
                            registration_number: e.target.value,
                          })
                        }
                        placeholder="Optional"
                        className="w-full px-3 py-2.5 rounded-lg border border-gray-300"
                      />
                    </div>
                  </div>
                </>
              ) : (
                <>
                  <div>
                    <label className="block font-medium text-gray-700 mb-1">Vehicle Number *</label>
                    <input
                      type="text"
                      required
                      value={quickVehForm.vehicle_number}
                      onChange={(e) =>
                        setQuickVehForm({
                          ...quickVehForm,
                          vehicle_number: e.target.value.toUpperCase(),
                        })
                      }
                      placeholder="e.g. KA-01-AB-1234"
                      className="w-full px-3.5 py-2.5 rounded-lg border border-gray-300 uppercase"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block font-medium text-gray-700 mb-1">Vehicle Type</label>
                      <select
                        value={quickVehForm.vehicle_type}
                        onChange={(e) =>
                          setQuickVehForm({ ...quickVehForm, vehicle_type: e.target.value })
                        }
                        className="w-full px-3 py-2.5 rounded-lg border border-gray-300 bg-white"
                      >
                        {vehicleTypes.map((vt) => (
                          <option key={vt} value={vt}>
                            {vt}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block font-medium text-gray-700 mb-1">Ownership</label>
                      <select
                        value={quickVehForm.owner_type}
                        onChange={(e) =>
                          setQuickVehForm({ ...quickVehForm, owner_type: e.target.value })
                        }
                        className="w-full px-3 py-2.5 rounded-lg border border-gray-300 bg-white"
                      >
                        <option value="OWNED">OWNED</option>
                        <option value="HIRED">HIRED</option>
                        <option value="CUSTOMER">CUSTOMER</option>
                      </select>
                    </div>
                  </div>
                </>
              )}

              <div className="flex gap-2 pt-2">
                <button
                  type="submit"
                  disabled={savingQuickAsset}
                  className="flex-1 py-2.5 rounded-lg bg-[#E58A24] hover:bg-[#CF7816] text-white font-semibold cursor-pointer"
                >
                  {savingQuickAsset ? 'Adding...' : 'Add & Select'}
                </button>
                <button
                  type="button"
                  onClick={() => setQuickAssetOpen(false)}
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
