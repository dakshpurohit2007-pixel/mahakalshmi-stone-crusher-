import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  CheckCircle2,
  Plus,
  Truck,
  UserPlus,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { supabase } from '../lib/supabase';
import { formatCFT, formatINR, newIdempotencyKey, todayISO } from '../lib/formatters';
import { mulRateQty, subMoney } from '../lib/money';
import { canAccessRoute } from '../lib/roles';

export default function AddTripPage() {
  const { businessId, role, settings } = useAuth();
  const { showError, showSuccess } = useToast();
  const canQuickAddCustomer = canAccessRoute(role, ['OWNER', 'MANAGER', 'ACCOUNTANT']);

  const vehicleTypes = useMemo(() => {
    if (Array.isArray(settings?.vehicle_types) && settings.vehicle_types.length > 0) {
      return settings.vehicle_types;
    }
    return ['Tractor', 'Tipper', 'Tripper', 'Other'];
  }, [settings]);

  const [customers, setCustomers] = useState([]);
  const [materials, setMaterials] = useState([]);
  const [knownVehicles, setKnownVehicles] = useState([]);
  const [loadingMasters, setLoadingMasters] = useState(true);

  const [form, setForm] = useState({
    trip_date: todayISO(),
    customer_id: '',
    vehicle_number: '',
    vehicle_type: 'Tipper',
    material_type_id: '',
    material_name: '',
    quantity_cft: '',
    rate_per_cft: '',
    amount_received: '0',
    payment_mode: 'Cash',
    remarks: '',
  });

  const [idempotencyKey, setIdempotencyKey] = useState(() => newIdempotencyKey());
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [createdTrip, setCreatedTrip] = useState(null);

  // Quick-add customer modal
  const [showCustModal, setShowCustModal] = useState(false);
  const [newCust, setNewCust] = useState({ name: '', mobile: '', address: '', opening_balance: '0' });
  const [savingCust, setSavingCust] = useState(false);
  const [custModalError, setCustModalError] = useState('');

  const loadMasters = async () => {
    if (!businessId || !supabase) return;
    setLoadingMasters(true);
    try {
      const [custRes, matRes, vehRes] = await Promise.all([
        supabase
          .from('customers')
          .select('id, name, mobile')
          .eq('business_id', businessId)
          .eq('is_active', true)
          .order('name', { ascending: true }),
        supabase
          .from('material_types')
          .select('id, name, default_rate_per_cft')
          .eq('business_id', businessId)
          .eq('is_active', true)
          .order('name', { ascending: true }),
        supabase
          .from('trips')
          .select('vehicle_number, vehicle_type')
          .eq('business_id', businessId)
          .eq('is_reversed', false)
          .order('created_at', { ascending: false })
          .limit(100),
      ]);

      if (custRes.error) throw custRes.error;
      if (matRes.error) throw matRes.error;

      setCustomers(custRes.data || []);
      const matList = matRes.data || [];
      setMaterials(matList);

      // Unique recent vehicle numbers for fast autocomplete
      const seen = new Map();
      (vehRes.data || []).forEach((v) => {
        if (v.vehicle_number && !seen.has(v.vehicle_number)) {
          seen.set(v.vehicle_number, v.vehicle_type);
        }
      });
      setKnownVehicles(Array.from(seen.entries()).map(([number, type]) => ({ number, type })));

      if (matList.length > 0 && !form.material_type_id) {
        setForm((prev) => ({
          ...prev,
          material_type_id: matList[0].id,
          material_name: matList[0].name,
          rate_per_cft: String(matList[0].default_rate_per_cft ?? 0),
          vehicle_type: vehicleTypes[0] || 'Tipper',
        }));
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setLoadingMasters(false);
    }
  };

  useEffect(() => {
    loadMasters();
  }, [businessId]);

  const totalAmount = useMemo(
    () => mulRateQty(form.quantity_cft, form.rate_per_cft),
    [form.quantity_cft, form.rate_per_cft]
  );

  const numericReceived = useMemo(() => {
    const val = Number(form.amount_received || 0);
    return Number.isFinite(val) ? Math.max(0, val) : 0;
  }, [form.amount_received]);

  const remainingBalance = useMemo(
    () => Math.max(0, subMoney(totalAmount, numericReceived)),
    [totalAmount, numericReceived]
  );

  const handleMaterialChange = (matId) => {
    const found = materials.find((m) => m.id === matId);
    setForm((prev) => ({
      ...prev,
      material_type_id: matId,
      material_name: found ? found.name : '',
      rate_per_cft: found ? String(found.default_rate_per_cft ?? 0) : prev.rate_per_cft,
    }));
  };

  const handleVehicleNumberChange = (val) => {
    const upper = val.toUpperCase();
    const matched = knownVehicles.find((v) => v.number === upper);
    setForm((prev) => ({
      ...prev,
      vehicle_number: upper,
      vehicle_type: matched ? matched.type : prev.vehicle_type,
    }));
  };

  const handleQuickAddCustomer = async (e) => {
    e.preventDefault();
    if (!newCust.name.trim()) return;
    if (!businessId) {
      const msg = 'Business workspace not loaded. Please refresh or run SQL setup.';
      setCustModalError(msg);
      showError(msg);
      return;
    }
    setSavingCust(true);
    setError('');
    setCustModalError('');
    try {
      const { data, error: err } = await supabase
        .from('customers')
        .insert({
          business_id: businessId,
          name: newCust.name.trim(),
          mobile: newCust.mobile.trim() || null,
          address: newCust.address.trim() || null,
          opening_balance: Number(newCust.opening_balance || 0),
          is_active: true,
        })
        .select('id, name, mobile')
        .single();
      if (err) throw err;

      setCustomers((prev) => [...prev, data].sort((a, b) => a.name.localeCompare(b.name)));
      setForm((prev) => ({ ...prev, customer_id: data.id }));
      setNewCust({ name: '', mobile: '', address: '', opening_balance: '0' });
      setShowCustModal(false);
      showSuccess(`Customer "${data.name}" added.`);
    } catch (err) {
      const msg = err?.message || 'Failed to add customer.';
      setCustModalError(msg);
      setError(msg);
      showError(msg);
    } finally {
      setSavingCust(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setCreatedTrip(null);

    if (!businessId) {
      const msg = 'Business workspace not loaded. Please refresh or run SQL setup.';
      setError(msg);
      showError(msg);
      return;
    }
    if (!form.customer_id) {
      setError('Please select a customer.');
      showError('Please select a customer.');
      return;
    }
    if (!form.vehicle_number.trim()) {
      setError('Please enter the vehicle number.');
      showError('Please enter the vehicle number.');
      return;
    }
    if (Number(form.quantity_cft) <= 0) {
      setError('Quantity in CFT must be greater than zero.');
      showError('Quantity in CFT must be greater than zero.');
      return;
    }
    if (numericReceived > totalAmount) {
      setError('Amount received cannot be greater than Total Amount.');
      showError('Amount received cannot be greater than Total Amount.');
      return;
    }

    const effectiveMode = numericReceived === 0 ? 'Credit' : form.payment_mode === 'Credit' ? 'Cash' : form.payment_mode;

    setSubmitting(true);
    try {
      const { data, error: rpcErr } = await supabase.rpc('create_trip_entry', {
        p_business_id: businessId,
        p_trip_date: form.trip_date,
        p_customer_id: form.customer_id,
        p_vehicle_id: null,
        p_vehicle_number: form.vehicle_number.trim(),
        p_vehicle_type: form.vehicle_type,
        p_material_type_id: form.material_type_id || null,
        p_material_name: form.material_name || 'Other',
        p_quantity_cft: Number(form.quantity_cft),
        p_rate_per_cft: Number(form.rate_per_cft || 0),
        p_amount_received: numericReceived,
        p_payment_mode: effectiveMode,
        p_remarks: form.remarks.trim() || null,
        p_idempotency_key: idempotencyKey,
      });

      if (rpcErr) throw rpcErr;

      setCreatedTrip(data);
      showSuccess(`Trip ${data?.trip_code || ''} saved successfully!`);
      setIdempotencyKey(newIdempotencyKey());
      setForm((prev) => ({
        ...prev,
        vehicle_number: '',
        quantity_cft: '',
        amount_received: '0',
        remarks: '',
      }));
      loadMasters();
    } catch (err) {
      const msg = err?.message || 'Could not save trip entry.';
      setError(msg);
      showError(msg);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-3xl mx-auto space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-[#17191C]">Add New Trip / Load</h1>
          <p className="text-sm text-gray-600">
            Record tractor, tipper, or tripper load in CFT. Sales and customer Khata update automatically.
          </p>
        </div>
        <Link
          to="/trips"
          className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#E58A24] hover:underline"
        >
          <Truck className="w-4 h-4" /> View Trip History
        </Link>
      </div>

      {error && (
        <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-sm text-[#DC3545]">
          {error}
        </div>
      )}

      {createdTrip && (
        <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 text-sm text-[#16834A]">
            <CheckCircle2 className="w-5 h-5 shrink-0 mt-0.5" />
            <div>
              <p className="font-bold">
                Trip Recorded Successfully ({createdTrip.trip_code})
              </p>
              <p className="text-xs text-emerald-800 mt-0.5">
                Total: {formatINR(createdTrip.total_amount)} · Remaining to Khata:{' '}
                {formatINR(createdTrip.remaining_balance)}
              </p>
            </div>
          </div>
          <Link
            to="/trips"
            className="px-3.5 py-2 rounded-lg bg-[#16834A] text-white text-xs font-semibold text-center"
          >
            Open Trip Register
          </Link>
        </div>
      )}

      <form
        onSubmit={handleSubmit}
        className="bg-white rounded-2xl border border-gray-200 p-5 sm:p-6 shadow-xs space-y-5"
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Trip Date *</label>
            <input
              type="date"
              required
              value={form.trip_date}
              onChange={(e) => setForm({ ...form, trip_date: e.target.value })}
              className="w-full px-3.5 py-3 rounded-xl border border-gray-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#E58A24]"
            />
          </div>

          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="block text-sm font-medium text-gray-700">Customer Name *</label>
              {canQuickAddCustomer && (
                <button
                  type="button"
                  onClick={() => setShowCustModal(true)}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#E58A24] hover:underline cursor-pointer"
                >
                  <UserPlus className="w-3.5 h-3.5" /> Quick Add
                </button>
              )}
            </div>
            <select
              required
              value={form.customer_id}
              onChange={(e) => setForm({ ...form, customer_id: e.target.value })}
              disabled={loadingMasters}
              className="w-full px-3.5 py-3 rounded-xl border border-gray-300 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-[#E58A24]"
            >
              <option value="">
                {loadingMasters ? 'Loading customers...' : 'Select customer'}
              </option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} {c.mobile ? `(${c.mobile})` : ''}
                </option>
              ))}
            </select>
            {customers.length === 0 && !loadingMasters && (
              <p className="text-xs text-amber-700 mt-1">
                No customers yet. {canQuickAddCustomer ? 'Click “Quick Add” above to create one.' : 'Ask Owner/Manager to add customers.'}
              </p>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Vehicle Number *</label>
            <input
              type="text"
              required
              list="known-vehicles"
              value={form.vehicle_number}
              onChange={(e) => handleVehicleNumberChange(e.target.value)}
              placeholder="e.g. KA-01-AB-1234"
              className="w-full px-3.5 py-3 rounded-xl border border-gray-300 text-sm uppercase focus:outline-none focus:ring-2 focus:ring-[#E58A24]"
            />
            <datalist id="known-vehicles">
              {knownVehicles.map((v) => (
                <option key={v.number} value={v.number} />
              ))}
            </datalist>
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Vehicle Type *</label>
            <select
              required
              value={form.vehicle_type}
              onChange={(e) => setForm({ ...form, vehicle_type: e.target.value })}
              className="w-full px-3.5 py-3 rounded-xl border border-gray-300 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-[#E58A24]"
            >
              {vehicleTypes.map((vt) => (
                <option key={vt} value={vt}>
                  {vt}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Material Type *</label>
            <select
              required
              value={form.material_type_id}
              onChange={(e) => handleMaterialChange(e.target.value)}
              className="w-full px-3.5 py-3 rounded-xl border border-gray-300 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-[#E58A24]"
            >
              {materials.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Quantity (CFT) *</label>
            <input
              type="number"
              required
              min="0.01"
              step="0.01"
              value={form.quantity_cft}
              onChange={(e) => setForm({ ...form, quantity_cft: e.target.value })}
              placeholder="e.g. 100"
              className="w-full px-3.5 py-3 rounded-xl border border-gray-300 text-sm tabular-nums focus:outline-none focus:ring-2 focus:ring-[#E58A24]"
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Rate per CFT (₹) *</label>
            <input
              type="number"
              required
              min="0"
              step="0.01"
              value={form.rate_per_cft}
              onChange={(e) => setForm({ ...form, rate_per_cft: e.target.value })}
              placeholder="e.g. 30"
              className="w-full px-3.5 py-3 rounded-xl border border-gray-300 text-sm tabular-nums focus:outline-none focus:ring-2 focus:ring-[#E58A24]"
            />
          </div>
        </div>

        {/* Live Calculation Summary Box */}
        <div className="rounded-xl bg-[#17191C] text-white p-4 grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <p className="text-[11px] uppercase tracking-wider text-gray-400">Load Quantity</p>
            <p className="text-lg font-bold tabular-nums mt-0.5">{formatCFT(form.quantity_cft || 0)}</p>
          </div>
          <div>
            <p className="text-[11px] uppercase tracking-wider text-gray-400">Total Sale Amount</p>
            <p className="text-lg font-bold text-[#E58A24] tabular-nums mt-0.5">
              {formatINR(totalAmount)}
            </p>
          </div>
          <div>
            <p className="text-[11px] uppercase tracking-wider text-gray-400">Remaining to Khata</p>
            <p
              className={`text-lg font-bold tabular-nums mt-0.5 ${
                remainingBalance > 0 ? 'text-red-400' : 'text-emerald-400'
              }`}
            >
              {formatINR(remainingBalance)}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="block text-sm font-medium text-gray-700">Amount Received (₹)</label>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() =>
                    setForm((prev) => ({
                      ...prev,
                      amount_received: String(totalAmount),
                      payment_mode: prev.payment_mode === 'Credit' ? 'Cash' : prev.payment_mode,
                    }))
                  }
                  className="text-[11px] font-semibold text-[#16834A] hover:underline cursor-pointer"
                >
                  Full Paid
                </button>
                <button
                  type="button"
                  onClick={() => setForm((prev) => ({ ...prev, amount_received: '0' }))}
                  className="text-[11px] font-semibold text-[#DC3545] hover:underline cursor-pointer"
                >
                  Full Credit
                </button>
              </div>
            </div>
            <input
              type="number"
              min="0"
              step="0.01"
              max={totalAmount || undefined}
              value={form.amount_received}
              onChange={(e) => setForm({ ...form, amount_received: e.target.value })}
              className="w-full px-3.5 py-3 rounded-xl border border-gray-300 text-sm tabular-nums focus:outline-none focus:ring-2 focus:ring-[#E58A24]"
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Payment Mode</label>
            <select
              value={numericReceived === 0 ? 'Credit' : form.payment_mode === 'Credit' ? 'Cash' : form.payment_mode}
              disabled={numericReceived === 0}
              onChange={(e) => setForm({ ...form, payment_mode: e.target.value })}
              className="w-full px-3.5 py-3 rounded-xl border border-gray-300 bg-white text-sm disabled:bg-gray-100 focus:outline-none focus:ring-2 focus:ring-[#E58A24]"
            >
              {numericReceived === 0 ? (
                <option value="Credit">Credit (Add to Customer Khata)</option>
              ) : (
                <>
                  <option value="Cash">Cash</option>
                  <option value="UPI">UPI</option>
                  <option value="Bank transfer">Bank transfer</option>
                </>
              )}
            </select>
          </div>
        </div>

        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">Remarks (Optional)</label>
          <input
            type="text"
            value={form.remarks}
            onChange={(e) => setForm({ ...form, remarks: e.target.value })}
            placeholder="Driver name, site location, royalty pass number, etc."
            className="w-full px-3.5 py-3 rounded-xl border border-gray-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#E58A24]"
          />
        </div>

        <button
          type="submit"
          disabled={submitting || loadingMasters}
          className="w-full py-3.5 px-6 rounded-xl bg-[#E58A24] hover:bg-[#CF7816] text-white font-bold text-base shadow-sm transition-colors disabled:opacity-60 cursor-pointer flex items-center justify-center gap-2"
        >
          <Plus className="w-5 h-5" />
          {submitting ? 'Saving Trip & Updating Khata...' : 'Save Trip Entry'}
        </button>
      </form>

      {/* Quick-Add Customer Modal */}
      {showCustModal && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white rounded-2xl shadow-xl border border-gray-200 overflow-hidden">
            <div className="bg-[#17191C] text-white px-5 py-4 flex items-center justify-between">
              <h3 className="font-bold text-base">Quick Add Customer</h3>
              <button
                type="button"
                onClick={() => setShowCustModal(false)}
                className="text-gray-300 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleQuickAddCustomer} className="p-5 space-y-3.5">
              {custModalError && (
                <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-[#DC3545] font-medium">
                  {custModalError}
                </div>
              )}
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Customer Name *</label>
                <input
                  type="text"
                  required
                  value={newCust.name}
                  onChange={(e) => setNewCust({ ...newCust, name: e.target.value })}
                  className="w-full px-3.5 py-2.5 rounded-lg border border-gray-300 text-sm"
                  placeholder="Party / Contractor name"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Mobile Number</label>
                <input
                  type="tel"
                  value={newCust.mobile}
                  onChange={(e) => setNewCust({ ...newCust, mobile: e.target.value })}
                  className="w-full px-3.5 py-2.5 rounded-lg border border-gray-300 text-sm"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Address</label>
                <input
                  type="text"
                  value={newCust.address}
                  onChange={(e) => setNewCust({ ...newCust, address: e.target.value })}
                  className="w-full px-3.5 py-2.5 rounded-lg border border-gray-300 text-sm"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  Opening Balance (₹)
                </label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={newCust.opening_balance}
                  onChange={(e) => setNewCust({ ...newCust, opening_balance: e.target.value })}
                  className="w-full px-3.5 py-2.5 rounded-lg border border-gray-300 text-sm"
                />
              </div>
              <div className="flex gap-2 pt-2">
                <button
                  type="submit"
                  disabled={savingCust}
                  className="flex-1 py-2.5 rounded-lg bg-[#E58A24] hover:bg-[#CF7816] text-white font-semibold text-sm cursor-pointer"
                >
                  {savingCust ? 'Saving...' : 'Save & Select Customer'}
                </button>
                <button
                  type="button"
                  onClick={() => setShowCustModal(false)}
                  className="px-4 py-2.5 rounded-lg border border-gray-300 text-sm font-semibold text-gray-700 cursor-pointer"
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
