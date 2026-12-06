import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  BookOpen,
  Edit3,
  Plus,
  Search,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { supabase } from '../lib/supabase';
import { formatINR } from '../lib/formatters';
import { fromPaise, toPaise } from '../lib/money';
import { canAccessRoute } from '../lib/roles';

export default function CustomersPage() {
  const { businessId, role } = useAuth();
  const { showError, showSuccess } = useToast();
  const canManage = canAccessRoute(role, ['OWNER', 'MANAGER', 'ACCOUNTANT']);

  const [customers, setCustomers] = useState([]);
  const [salesByCustomer, setSalesByCustomer] = useState(new Map());
  const [paymentsByCustomer, setPaymentsByCustomer] = useState(new Map());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [search, setSearch] = useState('');
  const [pendingOnly, setPendingOnly] = useState(false);
  const [showInactive, setShowInactive] = useState(false);

  // Add/Edit Modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editingCustomer, setEditingCustomer] = useState(null);
  const [form, setForm] = useState({
    name: '',
    mobile: '',
    address: '',
    opening_balance: '0',
    is_active: true,
    notes: '',
  });
  const [saving, setSaving] = useState(false);
  const [modalError, setModalError] = useState('');

  const loadCustomers = async () => {
    if (!businessId || !supabase) return;
    setLoading(true);
    setError('');
    try {
      const [custRes, salesRes, payRes] = await Promise.all([
        supabase
          .from('customers')
          .select('*')
          .eq('business_id', businessId)
          .order('name', { ascending: true }),
        supabase
          .from('sales')
          .select('customer_id, total_amount, cash_received, credit_amount')
          .eq('business_id', businessId)
          .eq('is_reversed', false),
        supabase
          .from('customer_payments')
          .select('customer_id, amount')
          .eq('business_id', businessId)
          .eq('is_reversed', false),
      ]);

      if (custRes.error) throw custRes.error;
      if (salesRes.error) throw salesRes.error;
      if (payRes.error) throw payRes.error;

      const sMap = new Map();
      (salesRes.data || []).forEach((s) => {
        const cur = sMap.get(s.customer_id) || { total: 0, cash: 0, credit: 0, count: 0 };
        cur.total += toPaise(s.total_amount);
        cur.cash += toPaise(s.cash_received);
        cur.credit += toPaise(s.credit_amount);
        cur.count += 1;
        sMap.set(s.customer_id, cur);
      });

      const pMap = new Map();
      (payRes.data || []).forEach((p) => {
        pMap.set(p.customer_id, (pMap.get(p.customer_id) || 0) + toPaise(p.amount));
      });

      setCustomers(custRes.data || []);
      setSalesByCustomer(sMap);
      setPaymentsByCustomer(pMap);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadCustomers();
  }, [businessId]);

  const enrichedCustomers = useMemo(() => {
    return customers.map((c) => {
      const s = salesByCustomer.get(c.id) || { total: 0, cash: 0, credit: 0, count: 0 };
      const laterPaidPaise = paymentsByCustomer.get(c.id) || 0;
      const openingPaise = toPaise(c.opening_balance);
      const outstandingPaise = openingPaise + s.credit - laterPaidPaise;
      return {
        ...c,
        tripCount: s.count,
        totalPurchases: fromPaise(s.total),
        totalPaid: fromPaise(s.cash + laterPaidPaise),
        outstanding: fromPaise(outstandingPaise),
      };
    });
  }, [customers, salesByCustomer, paymentsByCustomer]);

  const filteredCustomers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return enrichedCustomers.filter((c) => {
      if (!showInactive && !c.is_active) return false;
      if (pendingOnly && c.outstanding <= 0) return false;
      if (q) {
        const hay = `${c.name} ${c.mobile || ''} ${c.address || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [enrichedCustomers, search, pendingOnly, showInactive]);

  const totalOutstandingAll = useMemo(
    () =>
      fromPaise(
        enrichedCustomers.reduce((sum, c) => sum + Math.max(0, toPaise(c.outstanding)), 0)
      ),
    [enrichedCustomers]
  );

  const pendingCount = useMemo(
    () => enrichedCustomers.filter((c) => c.outstanding > 0).length,
    [enrichedCustomers]
  );

  const openAdd = () => {
    setEditingCustomer(null);
    setModalError('');
    setForm({
      name: '',
      mobile: '',
      address: '',
      opening_balance: '0',
      is_active: true,
      notes: '',
    });
    setModalOpen(true);
  };

  const openEdit = (c) => {
    setEditingCustomer(c);
    setModalError('');
    setForm({
      name: c.name,
      mobile: c.mobile || '',
      address: c.address || '',
      opening_balance: String(c.opening_balance ?? 0),
      is_active: Boolean(c.is_active),
      notes: c.notes || '',
    });
    setModalOpen(true);
  };

  const handleSave = async (e) => {
    e.preventDefault();
    if (!form.name.trim()) return;
    if (!businessId) {
      const msg = 'Business workspace not loaded. Please refresh or run SQL setup.';
      setModalError(msg);
      showError(msg);
      return;
    }
    setSaving(true);
    setError('');
    setModalError('');
    try {
      const payload = {
        name: form.name.trim(),
        mobile: form.mobile.trim() || null,
        address: form.address.trim() || null,
        opening_balance: Math.max(0, Number(form.opening_balance || 0)),
        is_active: form.is_active,
        notes: form.notes.trim() || null,
      };

      if (editingCustomer) {
        const { error: err } = await supabase
          .from('customers')
          .update(payload)
          .eq('id', editingCustomer.id)
          .eq('business_id', businessId);
        if (err) throw err;
        showSuccess('Customer updated successfully.');
      } else {
        const { error: err } = await supabase
          .from('customers')
          .insert({ ...payload, business_id: businessId });
        if (err) throw err;
        showSuccess('Customer added successfully.');
      }
      setModalOpen(false);
      await loadCustomers();
    } catch (err) {
      const msg = err?.message || 'Failed to save customer.';
      setModalError(msg);
      setError(msg);
      showError(msg);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-[#17191C]">Customers &amp; Khata</h1>
          <p className="text-sm text-gray-600">
            Track running customer balances, credit purchases, and pending payment dues.
          </p>
        </div>
        {canManage && (
          <button
            type="button"
            onClick={openAdd}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-lg bg-[#E58A24] hover:bg-[#CF7816] text-white text-sm font-semibold cursor-pointer"
          >
            <Plus className="w-4 h-4" /> Add Customer
          </button>
        )}
      </div>

      {error && (
        <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-sm text-[#DC3545]">
          {error}
        </div>
      )}

      {/* Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white rounded-xl border border-gray-200 p-4">
          <div className="flex items-center justify-between text-xs text-gray-500">
            <span>Total Customers</span>
            <Users className="w-4 h-4 text-[#E58A24]" />
          </div>
          <p className="text-2xl font-bold text-[#17191C] mt-1 tabular-nums">{customers.length}</p>
        </div>
        <div className="bg-white rounded-xl border border-gray-200 p-4">
          <p className="text-xs text-gray-500">Customers with Pending Dues</p>
          <p className="text-2xl font-bold text-[#E58A24] mt-1 tabular-nums">{pendingCount}</p>
        </div>
        <div className="bg-white rounded-xl border border-gray-200 p-4">
          <p className="text-xs text-gray-500">Total Market Outstanding</p>
          <p className="text-2xl font-bold text-[#DC3545] mt-1 tabular-nums">
            {formatINR(totalOutstandingAll)}
          </p>
        </div>
      </div>

      {/* Filters */}
      <div className="bg-white rounded-2xl border border-gray-200 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-gray-400 absolute left-3 top-3" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search customer name, mobile, or address..."
            className="w-full pl-9 pr-3 py-2 rounded-lg border border-gray-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#E58A24]"
          />
        </div>
        <div className="flex flex-wrap items-center gap-4 text-sm">
          <label className="inline-flex items-center gap-2 cursor-pointer font-medium text-gray-700">
            <input
              type="checkbox"
              checked={pendingOnly}
              onChange={(e) => setPendingOnly(e.target.checked)}
              className="rounded border-gray-300 text-[#E58A24]"
            />
            Pending Payment List Only
          </label>
          <label className="inline-flex items-center gap-2 cursor-pointer text-gray-600">
            <input
              type="checkbox"
              checked={showInactive}
              onChange={(e) => setShowInactive(e.target.checked)}
              className="rounded border-gray-300 text-[#E58A24]"
            />
            Show Inactive
          </label>
        </div>
      </div>

      {/* Customer Table */}
      <div className="bg-white rounded-2xl border border-gray-200 overflow-hidden shadow-xs">
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="bg-[#17191C] text-white text-xs uppercase">
              <tr>
                <th className="py-3 px-4">Customer</th>
                <th className="py-3 px-4">Mobile &amp; Address</th>
                <th className="py-3 px-4 text-right">Opening Bal</th>
                <th className="py-3 px-4 text-right">Total Purchases</th>
                <th className="py-3 px-4 text-right">Total Paid</th>
                <th className="py-3 px-4 text-right">Current Outstanding</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {loading ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-gray-500">
                    Loading customers...
                  </td>
                </tr>
              ) : filteredCustomers.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-gray-500">
                    No customers match your filter.
                  </td>
                </tr>
              ) : (
                filteredCustomers.map((c) => (
                  <tr key={c.id} className="hover:bg-gray-50">
                    <td className="py-3 px-4">
                      <Link
                        to={`/customers/${c.id}/khata`}
                        className="font-bold text-[#17191C] hover:text-[#E58A24] hover:underline"
                      >
                        {c.name}
                      </Link>
                      {!c.is_active && (
                        <span className="ml-2 text-[10px] px-2 py-0.5 rounded-full bg-gray-100 text-gray-500">
                          Inactive
                        </span>
                      )}
                      <p className="text-xs text-gray-500">{c.tripCount} trips</p>
                    </td>
                    <td className="py-3 px-4 text-gray-600">
                      <p>{c.mobile || '—'}</p>
                      <p className="text-xs text-gray-400 truncate max-w-xs">{c.address || ''}</p>
                    </td>
                    <td className="py-3 px-4 text-right tabular-nums text-gray-700">
                      {formatINR(c.opening_balance)}
                    </td>
                    <td className="py-3 px-4 text-right tabular-nums">
                      {formatINR(c.totalPurchases)}
                    </td>
                    <td className="py-3 px-4 text-right tabular-nums text-[#16834A]">
                      {formatINR(c.totalPaid)}
                    </td>
                    <td
                      className={`py-3 px-4 text-right font-bold tabular-nums ${
                        c.outstanding > 0 ? 'text-[#DC3545]' : 'text-[#16834A]'
                      }`}
                    >
                      {formatINR(c.outstanding)}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-2">
                        <Link
                          to={`/customers/${c.id}/khata`}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#17191C] hover:bg-black text-white text-xs font-semibold"
                        >
                          <BookOpen className="w-3.5 h-3.5" /> Khata
                        </Link>
                        {canManage && (
                          <button
                            type="button"
                            onClick={() => openEdit(c)}
                            title="Edit Customer"
                            className="p-1.5 rounded-lg text-gray-500 hover:bg-amber-50 hover:text-[#E58A24] cursor-pointer"
                          >
                            <Edit3 className="w-4 h-4" />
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

      {/* Add/Edit Customer Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white rounded-2xl shadow-xl overflow-hidden">
            <div className="bg-[#17191C] text-white px-5 py-4 flex items-center justify-between">
              <h3 className="font-bold">
                {editingCustomer ? 'Edit Customer' : 'Add New Customer'}
              </h3>
              <button type="button" onClick={() => setModalOpen(false)} className="cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSave} className="p-5 space-y-3.5 text-sm">
              {modalError && (
                <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-[#DC3545] font-medium">
                  {modalError}
                </div>
              )}
              <div>
                <label className="block font-medium text-gray-700 mb-1">Customer Name *</label>
                <input
                  type="text"
                  required
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  className="w-full px-3.5 py-2.5 rounded-lg border border-gray-300"
                />
              </div>
              <div>
                <label className="block font-medium text-gray-700 mb-1">Mobile Number</label>
                <input
                  type="tel"
                  value={form.mobile}
                  onChange={(e) => setForm({ ...form, mobile: e.target.value })}
                  className="w-full px-3.5 py-2.5 rounded-lg border border-gray-300"
                />
              </div>
              <div>
                <label className="block font-medium text-gray-700 mb-1">Address</label>
                <input
                  type="text"
                  value={form.address}
                  onChange={(e) => setForm({ ...form, address: e.target.value })}
                  className="w-full px-3.5 py-2.5 rounded-lg border border-gray-300"
                />
              </div>
              <div>
                <label className="block font-medium text-gray-700 mb-1">Opening Balance (₹)</label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={form.opening_balance}
                  onChange={(e) => setForm({ ...form, opening_balance: e.target.value })}
                  className="w-full px-3.5 py-2.5 rounded-lg border border-gray-300"
                />
              </div>
              <div>
                <label className="block font-medium text-gray-700 mb-1">Notes</label>
                <input
                  type="text"
                  value={form.notes}
                  onChange={(e) => setForm({ ...form, notes: e.target.value })}
                  className="w-full px-3.5 py-2.5 rounded-lg border border-gray-300"
                />
              </div>
              {editingCustomer && (
                <label className="inline-flex items-center gap-2 cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    checked={form.is_active}
                    onChange={(e) => setForm({ ...form, is_active: e.target.checked })}
                    className="rounded border-gray-300"
                  />
                  <span>Active Customer</span>
                </label>
              )}
              <div className="flex gap-2 pt-2">
                <button
                  type="submit"
                  disabled={saving}
                  className="flex-1 py-2.5 rounded-lg bg-[#E58A24] hover:bg-[#CF7816] text-white font-semibold cursor-pointer"
                >
                  {saving ? 'Saving...' : 'Save Customer'}
                </button>
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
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
