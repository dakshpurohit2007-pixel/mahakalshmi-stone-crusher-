import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Download,
  Edit3,
  Eye,
  PlusCircle,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { supabase } from '../lib/supabase';
import { formatCFT, formatDate, formatINR, todayISO } from '../lib/formatters';
import { addMoney, mulRateQty, subMoney } from '../lib/money';
import { exportTripsExcel } from '../lib/exports';
import { canAccessRoute } from '../lib/roles';

export default function TripHistoryPage() {
  const { businessId, role, settings } = useAuth();
  const { showError, showSuccess } = useToast();
  const dateFormat = settings?.date_format || 'DD/MM/YYYY';
  const canEdit = canAccessRoute(role, ['OWNER', 'MANAGER']);
  const isOwner = role === 'OWNER';
  const canExport = canAccessRoute(role, ['OWNER', 'MANAGER', 'ACCOUNTANT']);

  const [trips, setTrips] = useState([]);
  const [customers, setCustomers] = useState([]);
  const [materials, setMaterials] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Filters
  const [search, setSearch] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [materialFilter, setMaterialFilter] = useState('');

  // Modals
  const [viewTrip, setViewTrip] = useState(null);
  const [editTrip, setEditTrip] = useState(null);
  const [editForm, setEditForm] = useState(null);
  const [savingEdit, setSavingEdit] = useState(false);

  const [reverseTrip, setReverseTrip] = useState(null);
  const [reverseReason, setReverseReason] = useState('');
  const [reversing, setReversing] = useState(false);

  const vehicleTypes = useMemo(() => {
    if (Array.isArray(settings?.vehicle_types) && settings.vehicle_types.length > 0) {
      return settings.vehicle_types;
    }
    return ['Tractor', 'Tipper', 'Tripper', 'Other'];
  }, [settings]);

  const loadData = async () => {
    if (!businessId || !supabase) return;
    setLoading(true);
    setError('');
    try {
      const [tripsRes, custRes, matRes] = await Promise.all([
        supabase
          .from('trips')
          .select('*, customers(name, mobile)')
          .eq('business_id', businessId)
          .eq('is_reversed', false)
          .order('trip_date', { ascending: false })
          .order('created_at', { ascending: false }),
        supabase
          .from('customers')
          .select('id, name')
          .eq('business_id', businessId)
          .order('name', { ascending: true }),
        supabase
          .from('material_types')
          .select('id, name, default_rate_per_cft')
          .eq('business_id', businessId)
          .order('name', { ascending: true }),
      ]);

      if (tripsRes.error) throw tripsRes.error;
      setTrips(
        (tripsRes.data || []).map((t) => ({
          ...t,
          customerName: t.customers?.name || 'Customer',
        }))
      );
      setCustomers(custRes.data || []);
      setMaterials(matRes.data || []);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [businessId]);

  const filteredTrips = useMemo(() => {
    const q = search.trim().toLowerCase();
    return trips.filter((t) => {
      if (fromDate && t.trip_date < fromDate) return false;
      if (toDate && t.trip_date > toDate) return false;
      if (materialFilter && t.material_name !== materialFilter) return false;
      if (q) {
        const hay = `${t.trip_code} ${t.vehicle_number} ${t.customerName} ${t.material_name}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [trips, search, fromDate, toDate, materialFilter]);

  const totals = useMemo(() => {
    return filteredTrips.reduce(
      (acc, t) => ({
        count: acc.count + 1,
        cft: addMoney(acc.cft, t.quantity_cft),
        sales: addMoney(acc.sales, t.total_amount),
        received: addMoney(acc.received, t.amount_received),
        credit: addMoney(acc.credit, t.remaining_balance),
      }),
      { count: 0, cft: 0, sales: 0, received: 0, credit: 0 }
    );
  }, [filteredTrips]);

  const openEditModal = (t) => {
    setEditTrip(t);
    setEditForm({
      trip_date: t.trip_date,
      customer_id: t.customer_id,
      vehicle_number: t.vehicle_number,
      vehicle_type: t.vehicle_type,
      material_type_id: t.material_type_id || '',
      material_name: t.material_name,
      quantity_cft: String(t.quantity_cft),
      rate_per_cft: String(t.rate_per_cft),
      amount_received: String(t.amount_received),
      payment_mode: t.payment_mode,
      remarks: t.remarks || '',
    });
  };

  const handleSaveEdit = async (e) => {
    e.preventDefault();
    setSavingEdit(true);
    setError('');
    try {
      const total = mulRateQty(editForm.quantity_cft, editForm.rate_per_cft);
      const rec = Number(editForm.amount_received || 0);
      if (rec > total) {
        throw new Error('Amount received cannot exceed Total Amount.');
      }
      const mode = rec === 0 ? 'Credit' : editForm.payment_mode === 'Credit' ? 'Cash' : editForm.payment_mode;
      const { error: rpcErr } = await supabase.rpc('update_trip_entry', {
        p_business_id: businessId,
        p_trip_id: editTrip.id,
        p_trip_date: editForm.trip_date,
        p_customer_id: editForm.customer_id,
        p_vehicle_number: editForm.vehicle_number,
        p_vehicle_type: editForm.vehicle_type,
        p_material_type_id: editForm.material_type_id || null,
        p_material_name: editForm.material_name,
        p_quantity_cft: Number(editForm.quantity_cft),
        p_rate_per_cft: Number(editForm.rate_per_cft),
        p_amount_received: rec,
        p_payment_mode: mode,
        p_remarks: editForm.remarks.trim() || null,
      });
      if (rpcErr) throw rpcErr;
      setEditTrip(null);
      showSuccess('Trip updated.');
      await loadData();
    } catch (err) {
      setError(err.message);
      showError(err.message);
    } finally {
      setSavingEdit(false);
    }
  };

  const handleReverseTrip = async (e) => {
    e.preventDefault();
    if (!reverseReason.trim()) return;
    setReversing(true);
    setError('');
    try {
      const { error: rpcErr } = await supabase.rpc('reverse_financial_transaction', {
        p_business_id: businessId,
        p_table_name: 'trips',
        p_record_id: reverseTrip.id,
        p_reason: reverseReason.trim(),
      });
      if (rpcErr) throw rpcErr;
      setReverseTrip(null);
      setReverseReason('');
      showSuccess('Trip reversed and logged.');
      await loadData();
    } catch (err) {
      setError(err.message);
      showError(err.message);
    } finally {
      setReversing(false);
    }
  };

  const uniqueMaterialNames = useMemo(
    () => Array.from(new Set([...materials.map((m) => m.name), ...trips.map((t) => t.material_name)])).filter(Boolean),
    [materials, trips]
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-[#17191C]">Trip History</h1>
          <p className="text-sm text-gray-600">
            Search tractor, tipper, and tripper dispatches by vehicle, customer, date, or material.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {canExport && (
            <button
              type="button"
              onClick={() => exportTripsExcel({ trips: filteredTrips, dateFormat })}
              disabled={filteredTrips.length === 0}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-gray-300 bg-white hover:bg-gray-50 text-xs sm:text-sm font-semibold text-[#17191C] cursor-pointer disabled:opacity-50"
            >
              <Download className="w-4 h-4" /> Export Excel
            </button>
          )}
          {canAccessRoute(role, ['OWNER', 'MANAGER', 'OPERATOR']) && (
            <Link
              to="/trips/new"
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#E58A24] hover:bg-[#CF7816] text-white text-xs sm:text-sm font-semibold"
            >
              <PlusCircle className="w-4 h-4" /> Add Trip
            </Link>
          )}
        </div>
      </div>

      {error && (
        <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-sm text-[#DC3545]">
          {error}
        </div>
      )}

      {/* Filter Bar */}
      <div className="bg-white rounded-2xl border border-gray-200 p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="relative lg:col-span-2">
          <Search className="w-4 h-4 text-gray-400 absolute left-3 top-3" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search vehicle no, customer, or trip ID..."
            className="w-full pl-9 pr-3 py-2 rounded-lg border border-gray-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#E58A24]"
          />
        </div>
        <input
          type="date"
          value={fromDate}
          onChange={(e) => setFromDate(e.target.value)}
          className="px-3 py-2 rounded-lg border border-gray-300 text-sm"
          title="From Date"
        />
        <input
          type="date"
          value={toDate}
          onChange={(e) => setToDate(e.target.value)}
          className="px-3 py-2 rounded-lg border border-gray-300 text-sm"
          title="To Date"
        />
        <select
          value={materialFilter}
          onChange={(e) => setMaterialFilter(e.target.value)}
          className="px-3 py-2 rounded-lg border border-gray-300 bg-white text-sm"
        >
          <option value="">All Materials</option>
          {uniqueMaterialNames.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </select>

        <div className="lg:col-span-5 flex flex-wrap gap-2 text-xs">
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
              setFromDate('');
              setToDate('');
              setMaterialFilter('');
            }}
            className="px-2.5 py-1 rounded-md bg-gray-100 hover:bg-gray-200 font-semibold text-gray-700 cursor-pointer"
          >
            Clear Filters
          </button>
        </div>
      </div>

      {/* Totals Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        <div className="bg-white rounded-xl border border-gray-200 p-3.5">
          <p className="text-xs text-gray-500">Trips</p>
          <p className="text-lg font-bold text-[#17191C] tabular-nums">{totals.count}</p>
        </div>
        <div className="bg-white rounded-xl border border-gray-200 p-3.5">
          <p className="text-xs text-gray-500">Total CFT</p>
          <p className="text-lg font-bold text-[#17191C] tabular-nums">{formatCFT(totals.cft)}</p>
        </div>
        <div className="bg-white rounded-xl border border-gray-200 p-3.5">
          <p className="text-xs text-gray-500">Total Sales</p>
          <p className="text-lg font-bold text-[#17191C] tabular-nums">{formatINR(totals.sales)}</p>
        </div>
        <div className="bg-white rounded-xl border border-gray-200 p-3.5">
          <p className="text-xs text-gray-500">Cash Received</p>
          <p className="text-lg font-bold text-[#16834A] tabular-nums">{formatINR(totals.received)}</p>
        </div>
        <div className="bg-white rounded-xl border border-gray-200 p-3.5 col-span-2 sm:col-span-1">
          <p className="text-xs text-gray-500">Credit Balance</p>
          <p className="text-lg font-bold text-[#DC3545] tabular-nums">{formatINR(totals.credit)}</p>
        </div>
      </div>

      {/* Table */}
      <div className="bg-white rounded-2xl border border-gray-200 overflow-hidden shadow-xs">
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="bg-[#17191C] text-white text-xs uppercase">
              <tr>
                <th className="py-3 px-4">Date &amp; ID</th>
                <th className="py-3 px-4">Customer</th>
                <th className="py-3 px-4">Vehicle</th>
                <th className="py-3 px-4">Material</th>
                <th className="py-3 px-4 text-right">Qty (CFT)</th>
                <th className="py-3 px-4 text-right">Total</th>
                <th className="py-3 px-4 text-right">Received</th>
                <th className="py-3 px-4 text-right">Remaining</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {loading ? (
                <tr>
                  <td colSpan={9} className="py-8 text-center text-gray-500">
                    Loading trips...
                  </td>
                </tr>
              ) : filteredTrips.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-8 text-center text-gray-500">
                    No trip entries match your filters.
                  </td>
                </tr>
              ) : (
                filteredTrips.map((t) => (
                  <tr key={t.id} className="hover:bg-gray-50">
                    <td className="py-3 px-4 whitespace-nowrap">
                      <p className="font-semibold text-[#17191C]">{formatDate(t.trip_date, dateFormat)}</p>
                      <p className="text-[11px] text-gray-500 font-mono">{t.trip_code}</p>
                    </td>
                    <td className="py-3 px-4 font-medium">
                      {canExport ? (
                        <Link
                          to={`/customers/${t.customer_id}/khata`}
                          className="text-[#17191C] hover:text-[#E58A24] hover:underline"
                        >
                          {t.customerName}
                        </Link>
                      ) : (
                        t.customerName
                      )}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <p className="font-semibold text-[#17191C]">{t.vehicle_number}</p>
                      <p className="text-xs text-gray-500">{t.vehicle_type}</p>
                    </td>
                    <td className="py-3 px-4">{t.material_name}</td>
                    <td className="py-3 px-4 text-right tabular-nums">{t.quantity_cft}</td>
                    <td className="py-3 px-4 text-right font-semibold tabular-nums">
                      {formatINR(t.total_amount)}
                    </td>
                    <td className="py-3 px-4 text-right text-[#16834A] font-medium tabular-nums">
                      {formatINR(t.amount_received)}
                    </td>
                    <td
                      className={`py-3 px-4 text-right font-semibold tabular-nums ${
                        Number(t.remaining_balance) > 0 ? 'text-[#DC3545]' : 'text-[#16834A]'
                      }`}
                    >
                      {formatINR(t.remaining_balance)}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setViewTrip(t)}
                          title="View Details"
                          className="p-1.5 rounded-lg text-gray-500 hover:bg-gray-100 hover:text-[#17191C] cursor-pointer"
                        >
                          <Eye className="w-4 h-4" />
                        </button>
                        {canEdit && (
                          <button
                            type="button"
                            onClick={() => openEditModal(t)}
                            title="Edit Trip"
                            className="p-1.5 rounded-lg text-gray-500 hover:bg-amber-50 hover:text-[#E58A24] cursor-pointer"
                          >
                            <Edit3 className="w-4 h-4" />
                          </button>
                        )}
                        {isOwner && (
                          <button
                            type="button"
                            onClick={() => setReverseTrip(t)}
                            title="Reverse / Delete Trip (Owner)"
                            className="p-1.5 rounded-lg text-gray-500 hover:bg-red-50 hover:text-[#DC3545] cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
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

      {/* View Trip Modal */}
      {viewTrip && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white rounded-2xl shadow-xl overflow-hidden">
            <div className="bg-[#17191C] text-white px-5 py-4 flex items-center justify-between">
              <div>
                <h3 className="font-bold">Trip Details</h3>
                <p className="text-xs text-gray-300 font-mono">{viewTrip.trip_code}</p>
              </div>
              <button type="button" onClick={() => setViewTrip(null)} className="cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-5 space-y-2.5 text-sm">
              <div className="flex justify-between"><span className="text-gray-500">Date:</span><strong>{formatDate(viewTrip.trip_date, dateFormat)}</strong></div>
              <div className="flex justify-between"><span className="text-gray-500">Customer:</span><strong>{viewTrip.customerName}</strong></div>
              <div className="flex justify-between"><span className="text-gray-500">Vehicle:</span><strong>{viewTrip.vehicle_number} ({viewTrip.vehicle_type})</strong></div>
              <div className="flex justify-between"><span className="text-gray-500">Material:</span><strong>{viewTrip.material_name}</strong></div>
              <div className="flex justify-between"><span className="text-gray-500">Quantity:</span><strong>{formatCFT(viewTrip.quantity_cft)}</strong></div>
              <div className="flex justify-between"><span className="text-gray-500">Rate / CFT:</span><strong>{formatINR(viewTrip.rate_per_cft)}</strong></div>
              <hr className="border-gray-200" />
              <div className="flex justify-between"><span className="text-gray-500">Total Amount:</span><strong>{formatINR(viewTrip.total_amount)}</strong></div>
              <div className="flex justify-between"><span className="text-gray-500">Received ({viewTrip.payment_mode}):</span><strong className="text-[#16834A]">{formatINR(viewTrip.amount_received)}</strong></div>
              <div className="flex justify-between"><span className="text-gray-500">Remaining Balance:</span><strong className="text-[#DC3545]">{formatINR(viewTrip.remaining_balance)}</strong></div>
              {viewTrip.remarks && (
                <div className="pt-2 text-xs text-gray-600 bg-gray-50 p-3 rounded-lg">
                  <strong>Remarks:</strong> {viewTrip.remarks}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Edit Trip Modal */}
      {editTrip && editForm && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4 overflow-y-auto">
          <div className="w-full max-w-lg bg-white rounded-2xl shadow-xl overflow-hidden my-8">
            <div className="bg-[#17191C] text-white px-5 py-4 flex items-center justify-between">
              <h3 className="font-bold">Edit Trip ({editTrip.trip_code})</h3>
              <button type="button" onClick={() => setEditTrip(null)} className="cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSaveEdit} className="p-5 space-y-3.5 text-sm">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-gray-700 mb-1">Date</label>
                  <input
                    type="date"
                    required
                    value={editForm.trip_date}
                    onChange={(e) => setEditForm({ ...editForm, trip_date: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-gray-300"
                  />
                </div>
                <div>
                  <label className="block font-medium text-gray-700 mb-1">Customer</label>
                  <select
                    required
                    value={editForm.customer_id}
                    onChange={(e) => setEditForm({ ...editForm, customer_id: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-gray-300 bg-white"
                  >
                    {customers.map((c) => (
                      <option key={c.id} value={c.id}>{c.name}</option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-gray-700 mb-1">Vehicle Number</label>
                  <input
                    type="text"
                    required
                    value={editForm.vehicle_number}
                    onChange={(e) => setEditForm({ ...editForm, vehicle_number: e.target.value.toUpperCase() })}
                    className="w-full px-3 py-2 rounded-lg border border-gray-300 uppercase"
                  />
                </div>
                <div>
                  <label className="block font-medium text-gray-700 mb-1">Vehicle Type</label>
                  <select
                    value={editForm.vehicle_type}
                    onChange={(e) => setEditForm({ ...editForm, vehicle_type: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-gray-300 bg-white"
                  >
                    {vehicleTypes.map((vt) => (
                      <option key={vt} value={vt}>{vt}</option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block font-medium text-gray-700 mb-1">Material</label>
                  <select
                    value={editForm.material_type_id}
                    onChange={(e) => {
                      const found = materials.find((m) => m.id === e.target.value);
                      setEditForm({
                        ...editForm,
                        material_type_id: e.target.value,
                        material_name: found ? found.name : editForm.material_name,
                      });
                    }}
                    className="w-full px-3 py-2 rounded-lg border border-gray-300 bg-white"
                  >
                    {materials.map((m) => (
                      <option key={m.id} value={m.id}>{m.name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-gray-700 mb-1">Qty (CFT)</label>
                  <input
                    type="number"
                    min="0.01"
                    step="0.01"
                    required
                    value={editForm.quantity_cft}
                    onChange={(e) => setEditForm({ ...editForm, quantity_cft: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-gray-300"
                  />
                </div>
                <div>
                  <label className="block font-medium text-gray-700 mb-1">Rate (₹)</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    required
                    value={editForm.rate_per_cft}
                    onChange={(e) => setEditForm({ ...editForm, rate_per_cft: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-gray-300"
                  />
                </div>
              </div>
              <div className="p-3 rounded-lg bg-gray-50 flex justify-between text-xs font-semibold">
                <span>Total: {formatINR(mulRateQty(editForm.quantity_cft, editForm.rate_per_cft))}</span>
                <span>
                  Remaining:{' '}
                  {formatINR(
                    Math.max(
                      0,
                      subMoney(
                        mulRateQty(editForm.quantity_cft, editForm.rate_per_cft),
                        editForm.amount_received
                      )
                    )
                  )}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-gray-700 mb-1">Received (₹)</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={editForm.amount_received}
                    onChange={(e) => setEditForm({ ...editForm, amount_received: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-gray-300"
                  />
                </div>
                <div>
                  <label className="block font-medium text-gray-700 mb-1">Mode</label>
                  <select
                    value={Number(editForm.amount_received) === 0 ? 'Credit' : editForm.payment_mode === 'Credit' ? 'Cash' : editForm.payment_mode}
                    disabled={Number(editForm.amount_received) === 0}
                    onChange={(e) => setEditForm({ ...editForm, payment_mode: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-gray-300 bg-white"
                  >
                    {Number(editForm.amount_received) === 0 ? (
                      <option value="Credit">Credit</option>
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
                  {savingEdit ? 'Saving Changes...' : 'Save Changes'}
                </button>
                <button
                  type="button"
                  onClick={() => setEditTrip(null)}
                  className="px-4 py-2.5 rounded-lg border border-gray-300 font-semibold text-gray-700 cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Owner Reversal Modal */}
      {reverseTrip && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white rounded-2xl shadow-xl overflow-hidden">
            <div className="bg-[#DC3545] text-white px-5 py-4 flex items-center justify-between">
              <h3 className="font-bold">Reverse Trip ({reverseTrip.trip_code})</h3>
              <button type="button" onClick={() => setReverseTrip(null)} className="cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleReverseTrip} className="p-5 space-y-4 text-sm">
              <p className="text-gray-600">
                This will cancel the trip, reverse its linked Sale &amp; Khata balance, and record an
                entry in the Owner Audit Log.
              </p>
              <div>
                <label className="block font-medium text-gray-700 mb-1">Reason for Reversal *</label>
                <input
                  type="text"
                  required
                  value={reverseReason}
                  onChange={(e) => setReverseReason(e.target.value)}
                  placeholder="e.g. Duplicate entry / Wrong vehicle"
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
                  onClick={() => setReverseTrip(null)}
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
