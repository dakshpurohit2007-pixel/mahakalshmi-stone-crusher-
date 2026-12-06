import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { PlusCircle, Search, TrendingUp } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { supabase } from '../lib/supabase';
import { formatCFT, formatDate, formatINR, todayISO } from '../lib/formatters';
import { addMoney } from '../lib/money';
import { canAccessRoute } from '../lib/roles';

export default function DailySalesPage() {
  const { businessId, role, settings } = useAuth();
  const dateFormat = settings?.date_format || 'DD/MM/YYYY';

  const [sales, setSales] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [fromDate, setFromDate] = useState(todayISO());
  const [toDate, setToDate] = useState(todayISO());
  const [statusFilter, setStatusFilter] = useState('');
  const [search, setSearch] = useState('');

  useEffect(() => {
    if (!businessId || !supabase) return;
    let active = true;

    async function loadSales() {
      setLoading(true);
      setError('');
      try {
        const { data, error: err } = await supabase
          .from('sales')
          .select('*, customers(name), trips(trip_code, vehicle_number, vehicle_type, material_name, quantity_cft, rate_per_cft, payment_mode)')
          .eq('business_id', businessId)
          .eq('is_reversed', false)
          .order('sale_date', { ascending: false })
          .order('created_at', { ascending: false });

        if (err) throw err;
        if (active) setSales(data || []);
      } catch (err) {
        if (active) setError(err.message);
      } finally {
        if (active) setLoading(false);
      }
    }

    loadSales();
    return () => {
      active = false;
    };
  }, [businessId]);

  const filteredSales = useMemo(() => {
    const q = search.trim().toLowerCase();
    return sales.filter((s) => {
      if (fromDate && s.sale_date < fromDate) return false;
      if (toDate && s.sale_date > toDate) return false;
      if (statusFilter && s.payment_status !== statusFilter) return false;
      if (q) {
        const hay = `${s.sale_code} ${s.customers?.name || ''} ${s.trips?.vehicle_number || ''} ${s.trips?.material_name || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [sales, fromDate, toDate, statusFilter, search]);

  const kpis = useMemo(() => {
    return filteredSales.reduce(
      (acc, s) => ({
        trips: acc.trips + 1,
        cft: addMoney(acc.cft, s.trips?.quantity_cft || 0),
        revenue: addMoney(acc.revenue, s.total_amount),
        cash: addMoney(acc.cash, s.cash_received),
        credit: addMoney(acc.credit, s.credit_amount),
      }),
      { trips: 0, cft: 0, revenue: 0, cash: 0, credit: 0 }
    );
  }, [filteredSales]);

  const setQuickRange = (type) => {
    const now = new Date();
    const to = todayISO();
    if (type === 'today') {
      setFromDate(to);
      setToDate(to);
    } else if (type === 'month') {
      const start = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
      setFromDate(start);
      setToDate(to);
    } else {
      setFromDate('');
      setToDate('');
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-[#17191C]">Daily Sales</h1>
          <p className="text-sm text-gray-600">
            Sales revenue derived from dispatched trips (Cash received vs. Credit added to Khata).
          </p>
        </div>
        {canAccessRoute(role, ['OWNER', 'MANAGER', 'OPERATOR']) && (
          <Link
            to="/trips/new"
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#E58A24] hover:bg-[#CF7816] text-white text-sm font-semibold"
          >
            <PlusCircle className="w-4 h-4" /> Record New Sale / Trip
          </Link>
        )}
      </div>

      {error && (
        <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-sm text-[#DC3545]">
          {error}
        </div>
      )}

      {/* Filter Bar */}
      <div className="bg-white rounded-2xl border border-gray-200 p-4 space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="relative">
            <Search className="w-4 h-4 text-gray-400 absolute left-3 top-3" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Customer, vehicle, or material..."
              className="w-full pl-9 pr-3 py-2 rounded-lg border border-gray-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#E58A24]"
            />
          </div>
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
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="px-3 py-2 rounded-lg border border-gray-300 bg-white text-sm"
          >
            <option value="">All Statuses</option>
            <option value="Paid">Paid</option>
            <option value="Partially Paid">Partially Paid</option>
            <option value="Credit">Credit</option>
          </select>
        </div>

        <div className="flex flex-wrap gap-2 text-xs">
          <button
            type="button"
            onClick={() => setQuickRange('today')}
            className="px-2.5 py-1 rounded-md bg-gray-100 hover:bg-gray-200 font-semibold text-gray-700 cursor-pointer"
          >
            Today
          </button>
          <button
            type="button"
            onClick={() => setQuickRange('month')}
            className="px-2.5 py-1 rounded-md bg-gray-100 hover:bg-gray-200 font-semibold text-gray-700 cursor-pointer"
          >
            This Month
          </button>
          <button
            type="button"
            onClick={() => setQuickRange('all')}
            className="px-2.5 py-1 rounded-md bg-gray-100 hover:bg-gray-200 font-semibold text-gray-700 cursor-pointer"
          >
            All Time
          </button>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="bg-white rounded-xl border border-gray-200 p-4">
          <p className="text-xs text-gray-500">Sales Count</p>
          <p className="text-xl font-bold text-[#17191C] tabular-nums mt-1">{kpis.trips}</p>
        </div>
        <div className="bg-white rounded-xl border border-gray-200 p-4">
          <p className="text-xs text-gray-500">CFT Sold</p>
          <p className="text-xl font-bold text-[#17191C] tabular-nums mt-1">{formatCFT(kpis.cft)}</p>
        </div>
        <div className="bg-white rounded-xl border border-gray-200 p-4">
          <div className="flex items-center justify-between text-xs text-gray-500">
            <span>Total Sales</span>
            <TrendingUp className="w-3.5 h-3.5 text-[#E58A24]" />
          </div>
          <p className="text-xl font-bold text-[#17191C] tabular-nums mt-1">{formatINR(kpis.revenue)}</p>
        </div>
        <div className="bg-white rounded-xl border border-gray-200 p-4">
          <p className="text-xs text-gray-500">Cash Received (On-Trip)</p>
          <p className="text-xl font-bold text-[#16834A] tabular-nums mt-1">{formatINR(kpis.cash)}</p>
        </div>
        <div className="bg-white rounded-xl border border-gray-200 p-4 col-span-2 lg:col-span-1">
          <p className="text-xs text-gray-500">Credit Sales</p>
          <p className="text-xl font-bold text-[#DC3545] tabular-nums mt-1">{formatINR(kpis.credit)}</p>
        </div>
      </div>

      {/* Sales Table */}
      <div className="bg-white rounded-2xl border border-gray-200 overflow-hidden shadow-xs">
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="bg-[#17191C] text-white text-xs uppercase">
              <tr>
                <th className="py-3 px-4">Date &amp; Sale ID</th>
                <th className="py-3 px-4">Customer</th>
                <th className="py-3 px-4">Material &amp; Vehicle</th>
                <th className="py-3 px-4 text-right">CFT</th>
                <th className="py-3 px-4 text-right">Total Sale</th>
                <th className="py-3 px-4 text-right">Cash Recv</th>
                <th className="py-3 px-4 text-right">Credit</th>
                <th className="py-3 px-4">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {loading ? (
                <tr>
                  <td colSpan={8} className="py-8 text-center text-gray-500">
                    Loading daily sales...
                  </td>
                </tr>
              ) : filteredSales.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-8 text-center text-gray-500">
                    No sales recorded for the selected dates.
                  </td>
                </tr>
              ) : (
                filteredSales.map((s) => (
                  <tr key={s.id} className="hover:bg-gray-50">
                    <td className="py-3 px-4 whitespace-nowrap">
                      <p className="font-semibold text-[#17191C]">{formatDate(s.sale_date, dateFormat)}</p>
                      <p className="text-[11px] text-gray-500 font-mono">{s.sale_code}</p>
                    </td>
                    <td className="py-3 px-4 font-medium">
                      <Link
                        to={`/customers/${s.customer_id}/khata`}
                        className="text-[#17191C] hover:text-[#E58A24] hover:underline"
                      >
                        {s.customers?.name || 'Customer'}
                      </Link>
                    </td>
                    <td className="py-3 px-4">
                      <p className="font-medium text-[#17191C]">{s.trips?.material_name}</p>
                      <p className="text-xs text-gray-500">
                        {s.trips?.vehicle_number} · {s.trips?.trip_code}
                      </p>
                    </td>
                    <td className="py-3 px-4 text-right tabular-nums">
                      {s.trips?.quantity_cft ?? 0}
                    </td>
                    <td className="py-3 px-4 text-right font-semibold tabular-nums">
                      {formatINR(s.total_amount)}
                    </td>
                    <td className="py-3 px-4 text-right text-[#16834A] font-medium tabular-nums">
                      {formatINR(s.cash_received)}
                    </td>
                    <td className="py-3 px-4 text-right text-[#DC3545] font-medium tabular-nums">
                      {formatINR(s.credit_amount)}
                    </td>
                    <td className="py-3 px-4">
                      <span
                        className={`inline-flex px-2.5 py-0.5 rounded-full text-xs font-semibold ${
                          s.payment_status === 'Paid'
                            ? 'bg-emerald-50 text-[#16834A]'
                            : s.payment_status === 'Partially Paid'
                            ? 'bg-amber-50 text-[#E58A24]'
                            : 'bg-red-50 text-[#DC3545]'
                        }`}
                      >
                        {s.payment_status}
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
