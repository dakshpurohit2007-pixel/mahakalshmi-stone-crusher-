import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Calendar,
  IndianRupee,
  Layers,
  PlusCircle,
  TrendingUp,
  Truck,
  Users,
  Wallet,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { supabase } from '../lib/supabase';
import { formatCFT, formatDate, formatINR, todayISO } from '../lib/formatters';
import { fromPaise, toPaise } from '../lib/money';
import {
  computeCashBalancesUpTo,
  computeCustomerOutstanding,
  computePeriodMetrics,
  getPresetRange,
  shiftISO,
} from '../lib/analytics';
import { EXPENSE_GROUPS, normalizeExpenseRecord } from '../lib/expenseCategories';

const PIE_COLORS = [
  '#E58A24',
  '#3B82F6',
  '#17191C',
  '#F97316',
  '#64748B',
  '#9333EA',
  '#EC4899',
];

export default function DashboardPage() {
  const { business, businessId, role, settings } = useAuth();
  const dateFormat = settings?.date_format || 'DD/MM/YYYY';
  const weekStartDay = settings?.weekly_salary_start_day ?? 1;
  const canViewSalaries = ['OWNER', 'ACCOUNTANT'].includes(role);

  const [preset, setPreset] = useState('today'); // 'today' | 'yesterday' | 'week' | 'month' | 'custom'
  const [customStart, setCustomStart] = useState(todayISO());
  const [customEnd, setCustomEnd] = useState(todayISO());

  const [data, setData] = useState({
    trips: [],
    sales: [],
    expenses: [],
    customers: [],
    customerPayments: [],
    salaryRecords: [],
    salaryPayments: [],
    recentTransactions: [],
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!businessId || !supabase) return;
    let active = true;

    async function loadDashboard() {
      setLoading(true);
      setError('');
      try {
        const requests = [
          supabase
            .from('trips')
            .select('*, customers(name)')
            .eq('business_id', businessId)
            .eq('is_reversed', false)
            .order('trip_date', { ascending: false })
            .order('created_at', { ascending: false }),
          supabase
            .from('sales')
            .select('*')
            .eq('business_id', businessId)
            .eq('is_reversed', false),
          supabase
            .from('expenses')
            .select('*')
            .eq('business_id', businessId)
            .eq('is_reversed', false),
          supabase
            .from('customers')
            .select('id, name, mobile, opening_balance')
            .eq('business_id', businessId),
          supabase
            .from('customer_payments')
            .select('*')
            .eq('business_id', businessId)
            .eq('is_reversed', false),
          supabase
            .from('payment_transactions')
            .select('*')
            .eq('business_id', businessId)
            .eq('is_reversed', false)
            .order('transaction_date', { ascending: false })
            .order('created_at', { ascending: false })
            .limit(8),
        ];

        if (canViewSalaries) {
          requests.push(
            supabase
              .from('salary_records')
              .select('*, employees(name, designation)')
              .eq('business_id', businessId)
              .eq('is_reversed', false),
            supabase
              .from('salary_payments')
              .select('*')
              .eq('business_id', businessId)
              .eq('is_reversed', false)
          );
        }

        const results = await Promise.all(requests);
        const firstErr = results.find((r) => r.error)?.error;
        if (firstErr) throw firstErr;

        if (!active) return;
        setData({
          trips: results[0].data || [],
          sales: results[1].data || [],
          expenses: results[2].data || [],
          customers: results[3].data || [],
          customerPayments: results[4].data || [],
          recentTransactions: results[5].data || [],
          salaryRecords: canViewSalaries ? results[6]?.data || [] : [],
          salaryPayments: canViewSalaries ? results[7]?.data || [] : [],
        });
      } catch (err) {
        if (active) setError(err.message);
      } finally {
        if (active) setLoading(false);
      }
    }

    loadDashboard();
    return () => {
      active = false;
    };
  }, [businessId, canViewSalaries]);

  const activeRange = useMemo(() => {
    if (preset === 'custom') {
      return { start: customStart, end: customEnd, label: 'Custom Range' };
    }
    return getPresetRange(preset, weekStartDay);
  }, [preset, customStart, customEnd, weekStartDay]);

  const activeMetrics = useMemo(
    () =>
      computePeriodMetrics({
        start: activeRange.start,
        end: activeRange.end,
        ...data,
        isSingleDay: activeRange.start === activeRange.end,
      }),
    [activeRange, data]
  );

  const todayRange = useMemo(() => getPresetRange('today', weekStartDay), [weekStartDay]);
  const weekRange = useMemo(() => getPresetRange('week', weekStartDay), [weekStartDay]);
  const monthRange = useMemo(() => getPresetRange('month', weekStartDay), [weekStartDay]);

  const todaySummary = useMemo(
    () => computePeriodMetrics({ start: todayRange.start, end: todayRange.end, ...data, isSingleDay: true }),
    [todayRange, data]
  );
  const weekSummary = useMemo(
    () => computePeriodMetrics({ start: weekRange.start, end: weekRange.end, ...data }),
    [weekRange, data]
  );
  const monthSummary = useMemo(
    () => computePeriodMetrics({ start: monthRange.start, end: monthRange.end, ...data }),
    [monthRange, data]
  );

  const outstandingInfo = useMemo(
    () => computeCustomerOutstanding(data.customers, data.sales, data.customerPayments),
    [data.customers, data.sales, data.customerPayments]
  );

  const closingCash = useMemo(
    () =>
      computeCashBalancesUpTo({
        endDate: activeRange.end,
        trips: data.trips,
        customerPayments: data.customerPayments,
        expenses: data.expenses,
        salaryPayments: data.salaryPayments,
      }),
    [activeRange.end, data]
  );

  // Latest pending salaries summary per employee (from latest salary_records week)
  const pendingSalariesList = useMemo(() => {
    if (!canViewSalaries) return [];
    const sorted = [...data.salaryRecords].sort((a, b) =>
      b.week_end.localeCompare(a.week_end)
    );
    const seen = new Map();
    sorted.forEach((sr) => {
      if (!seen.has(sr.employee_id)) {
        seen.set(sr.employee_id, sr);
      }
    });
    return Array.from(seen.values())
      .filter((sr) => Number(sr.remaining_balance) > 0)
      .sort((a, b) => Number(b.remaining_balance) - Number(a.remaining_balance));
  }, [data.salaryRecords, canViewSalaries]);

  const totalPendingSalaryLiability = useMemo(
    () => fromPaise(pendingSalariesList.reduce((s, r) => s + toPaise(r.remaining_balance), 0)),
    [pendingSalariesList]
  );

  // Chart Data: Daily Sales & Operating Expense Trend over active range
  const chartSeries = useMemo(() => {
    const end = activeRange.end || todayISO();
    const start =
      activeRange.start && activeRange.start !== activeRange.end
        ? activeRange.start
        : shiftISO(end, -13);

    const dayMap = new Map();
    let cursor = start;
    let safety = 0;
    while (cursor <= end && safety < 62) {
      dayMap.set(cursor, {
        date: cursor,
        label: cursor.slice(5), // MM-DD
        salesPaise: 0,
        expensePaise: 0,
      });
      cursor = shiftISO(cursor, 1);
      safety += 1;
    }

    data.sales.forEach((s) => {
      const slot = dayMap.get(s.sale_date);
      if (slot) slot.salesPaise += toPaise(s.total_amount);
    });
    data.expenses.forEach((e) => {
      const norm = normalizeExpenseRecord(e);
      if (norm.expenseGroup !== EXPENSE_GROUPS.BUSINESS_OPERATING) return;
      const slot = dayMap.get(e.expense_date);
      if (slot) slot.expensePaise += toPaise(e.amount);
    });

    return Array.from(dayMap.values()).map((d) => ({
      label: d.label,
      sales: fromPaise(d.salesPaise),
      expenses: fromPaise(d.expensePaise),
    }));
  }, [activeRange, data.sales, data.expenses]);

  const expensePieData = useMemo(
    () => activeMetrics.expenseBreakdown.filter((e) => e.amount > 0),
    [activeMetrics.expenseBreakdown]
  );

  return (
    <div className="space-y-6">
      {/* Top Banner + Date Filter Bar */}
      <div className="bg-white rounded-2xl border border-gray-200 p-5 shadow-xs space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <h1 className="text-xl sm:text-2xl font-bold text-[#17191C]">
              {business?.name || 'Mahalakshmi Stone Crusher'} — Live Dashboard
            </h1>
            <p className="text-xs sm:text-sm text-gray-500 mt-0.5">
              Real-time sales, Khata dues, fuel/operating costs, drawings &amp; crusher profit ({activeRange.label}:{' '}
              {formatDate(activeRange.start, dateFormat)} – {formatDate(activeRange.end, dateFormat)})
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {[
              { id: 'today', label: 'Today' },
              { id: 'yesterday', label: 'Yesterday' },
              { id: 'week', label: 'This Week' },
              { id: 'month', label: 'This Month' },
              { id: 'custom', label: 'Custom' },
            ].map((btn) => (
              <button
                key={btn.id}
                type="button"
                onClick={() => setPreset(btn.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                  preset === btn.id
                    ? 'bg-[#E58A24] text-white'
                    : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                }`}
              >
                {btn.label}
              </button>
            ))}
          </div>
        </div>

        {preset === 'custom' && (
          <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-gray-100 text-sm">
            <Calendar className="w-4 h-4 text-[#E58A24]" />
            <input
              type="date"
              value={customStart}
              onChange={(e) => setCustomStart(e.target.value)}
              className="px-3 py-1.5 rounded-lg border border-gray-300 text-sm"
            />
            <span className="text-gray-400">to</span>
            <input
              type="date"
              value={customEnd}
              onChange={(e) => setCustomEnd(e.target.value)}
              className="px-3 py-1.5 rounded-lg border border-gray-300 text-sm"
            />
          </div>
        )}
      </div>

      {error && (
        <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-sm text-[#DC3545]">
          {error}
        </div>
      )}

      {/* Selected Period KPI Grid */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white rounded-xl border border-gray-200 p-4">
          <div className="flex items-center justify-between text-xs text-gray-500">
            <span>{activeRange.label} Sales</span>
            <TrendingUp className="w-4 h-4 text-[#E58A24]" />
          </div>
          <p className="text-xl sm:text-2xl font-extrabold text-[#17191C] mt-1 tabular-nums">
            {loading ? '—' : formatINR(activeMetrics.salesRevenue)}
          </p>
          <p className="text-[11px] text-gray-500 mt-1">
            {activeMetrics.tripCount} trips · {formatCFT(activeMetrics.totalCft)}
          </p>
        </div>

        <div className="bg-white rounded-xl border border-gray-200 p-4">
          <div className="flex items-center justify-between text-xs text-gray-500">
            <span>Cash Inflow (On-Trip + Khata)</span>
            <ArrowDownLeft className="w-4 h-4 text-[#16834A]" />
          </div>
          <p className="text-xl sm:text-2xl font-extrabold text-[#16834A] mt-1 tabular-nums">
            {loading ? '—' : formatINR(activeMetrics.totalCashReceived)}
          </p>
          <p className="text-[11px] text-gray-500 mt-1">
            Credit Sales: {formatINR(activeMetrics.creditSales)}
          </p>
        </div>

        <div className="bg-white rounded-xl border border-gray-200 p-4">
          <div className="flex items-center justify-between text-xs text-gray-500">
            <span>{activeRange.label} Operating Expenses</span>
            <Wallet className="w-4 h-4 text-[#DC3545]" />
          </div>
          <p className="text-xl sm:text-2xl font-extrabold text-[#DC3545] mt-1 tabular-nums">
            {loading ? '—' : formatINR(activeMetrics.operatingExpenses)}
          </p>
          <p className="text-[11px] text-gray-500 mt-1">
            {activeMetrics.nonOperatingDrawings > 0
              ? `Drawings/Personal: ${formatINR(activeMetrics.nonOperatingDrawings)}`
              : canViewSalaries
              ? `Salaries Paid: ${formatINR(activeMetrics.salaryPaid)}`
              : 'Excludes partner drawings'}
          </p>
        </div>

        <div className="bg-white rounded-xl border border-gray-200 p-4">
          <div className="flex items-center justify-between text-xs text-gray-500">
            <span>{activeRange.label} Net Crusher Profit</span>
            <IndianRupee className="w-4 h-4 text-[#16834A]" />
          </div>
          <p
            className={`text-xl sm:text-2xl font-extrabold mt-1 tabular-nums ${
              activeMetrics.operatingResult >= 0 ? 'text-[#16834A]' : 'text-[#DC3545]'
            }`}
          >
            {loading ? '—' : formatINR(activeMetrics.operatingResult)}
          </p>
          <p className="text-[11px] text-gray-500 mt-1">
            Cash Remaining: <strong>{formatINR(closingCash.totalCashRemaining)}</strong> · Dues:{' '}
            <strong className="text-[#DC3545]">{formatINR(outstandingInfo.totalOutstanding)}</strong>
          </p>
        </div>
      </div>

      {/* Quick Fuel & Expense Category Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        <div className="bg-amber-50/70 rounded-xl border border-amber-200 p-3">
          <p className="text-[11px] font-medium text-amber-800">Diesel ({activeRange.label})</p>
          <p className="text-base font-bold text-[#17191C] tabular-nums mt-0.5">
            {formatINR(activeMetrics.dieselTotal)}
          </p>
        </div>
        <div className="bg-yellow-50/70 rounded-xl border border-yellow-200 p-3">
          <p className="text-[11px] font-medium text-yellow-800">Petrol ({activeRange.label})</p>
          <p className="text-base font-bold text-[#17191C] tabular-nums mt-0.5">
            {formatINR(activeMetrics.petrolTotal)}
          </p>
        </div>
        <div className="bg-blue-50/70 rounded-xl border border-blue-200 p-3">
          <p className="text-[11px] font-medium text-blue-800">Repair &amp; Maint.</p>
          <p className="text-base font-bold text-[#17191C] tabular-nums mt-0.5">
            {formatINR(activeMetrics.repairMaintenanceTotal)}
          </p>
        </div>
        <div className="bg-orange-50/70 rounded-xl border border-orange-200 p-3">
          <p className="text-[11px] font-medium text-orange-800">Political</p>
          <p className="text-base font-bold text-[#17191C] tabular-nums mt-0.5">
            {formatINR(activeMetrics.politicalTotal)}
          </p>
        </div>
        <div className="bg-purple-50/70 rounded-xl border border-purple-200 p-3">
          <p className="text-[11px] font-medium text-purple-800">Partner Withdrawals</p>
          <p className="text-base font-bold text-purple-900 tabular-nums mt-0.5">
            {formatINR(activeMetrics.partnerWithdrawals)}
          </p>
        </div>
        <div className="bg-pink-50/70 rounded-xl border border-pink-200 p-3">
          <p className="text-[11px] font-medium text-pink-800">Personal Expenses</p>
          <p className="text-base font-bold text-pink-900 tabular-nums mt-0.5">
            {formatINR(activeMetrics.personalExpenses)}
          </p>
        </div>
      </div>

      {/* Daily / Weekly / Monthly Summary Trio */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Daily Summary */}
        <div className="bg-white rounded-2xl border border-gray-200 p-5 space-y-2.5 text-sm">
          <div className="flex items-center justify-between border-b border-gray-100 pb-2">
            <h2 className="font-bold text-[#17191C]">Today&apos;s Summary</h2>
            <span className="text-xs text-gray-400">{formatDate(todayRange.start, dateFormat)}</span>
          </div>
          <div className="flex justify-between"><span className="text-gray-600">Today&apos;s Sales:</span><strong className="tabular-nums">{formatINR(todaySummary.salesRevenue)}</strong></div>
          <div className="flex justify-between"><span className="text-gray-600">Operating Expenses:</span><strong className="tabular-nums text-[#DC3545]">{formatINR(todaySummary.operatingExpenses)}</strong></div>
          <div className="flex justify-between"><span className="text-gray-600">Partner / Personal Drawings:</span><strong className="tabular-nums text-purple-700">{formatINR(todaySummary.nonOperatingDrawings)}</strong></div>
          <div className="flex justify-between"><span className="text-gray-600">Cash Received (All):</span><strong className="tabular-nums text-[#16834A]">{formatINR(todaySummary.totalCashReceived)}</strong></div>
          <div className="flex justify-between"><span className="text-gray-600">Trips / CFT Sold:</span><strong className="tabular-nums">{todaySummary.tripCount} / {formatCFT(todaySummary.totalCft)}</strong></div>
          <div className="flex justify-between pt-2 border-t border-gray-100">
            <span className="font-semibold text-gray-700">Net Crusher Profit:</span>
            <strong className={todaySummary.operatingResult >= 0 ? 'text-[#16834A]' : 'text-[#DC3545]'}>
              {formatINR(todaySummary.operatingResult)}
            </strong>
          </div>
        </div>

        {/* Weekly Summary */}
        <div className="bg-white rounded-2xl border border-gray-200 p-5 space-y-2.5 text-sm">
          <div className="flex items-center justify-between border-b border-gray-100 pb-2">
            <h2 className="font-bold text-[#17191C]">This Week Summary</h2>
            <span className="text-xs text-gray-400">{formatDate(weekRange.start, dateFormat)} – Today</span>
          </div>
          <div className="flex justify-between"><span className="text-gray-600">Weekly Sales:</span><strong className="tabular-nums">{formatINR(weekSummary.salesRevenue)}</strong></div>
          <div className="flex justify-between"><span className="text-gray-600">Operating Expenses:</span><strong className="tabular-nums text-[#DC3545]">{formatINR(weekSummary.operatingExpenses)}</strong></div>
          <div className="flex justify-between"><span className="text-gray-600">Partner / Personal Drawings:</span><strong className="tabular-nums text-purple-700">{formatINR(weekSummary.nonOperatingDrawings)}</strong></div>
          <div className="flex justify-between"><span className="text-gray-600">Salary Payable (Sheet):</span><strong className="tabular-nums">{canViewSalaries ? formatINR(weekSummary.salaryTotalPayable) : 'Restricted'}</strong></div>
          <div className="flex justify-between"><span className="text-gray-600">Salary Paid:</span><strong className="tabular-nums text-[#16834A]">{canViewSalaries ? formatINR(weekSummary.salaryPaid) : 'Restricted'}</strong></div>
          <div className="flex justify-between pt-2 border-t border-gray-100">
            <span className="font-semibold text-gray-700">Salary Pending (Latest):</span>
            <strong className="text-[#DC3545] tabular-nums">
              {canViewSalaries ? formatINR(totalPendingSalaryLiability) : 'Restricted'}
            </strong>
          </div>
        </div>

        {/* Monthly Summary */}
        <div className="bg-white rounded-2xl border border-gray-200 p-5 space-y-2.5 text-sm">
          <div className="flex items-center justify-between border-b border-gray-100 pb-2">
            <h2 className="font-bold text-[#17191C]">This Month Summary</h2>
            <span className="text-xs text-gray-400">{formatDate(monthRange.start, dateFormat)} – Today</span>
          </div>
          <div className="flex justify-between"><span className="text-gray-600">Monthly Revenue:</span><strong className="tabular-nums">{formatINR(monthSummary.salesRevenue)}</strong></div>
          <div className="flex justify-between"><span className="text-gray-600">Operating Expenses:</span><strong className="tabular-nums text-[#DC3545]">{formatINR(monthSummary.operatingExpenses)}</strong></div>
          <div className="flex justify-between"><span className="text-gray-600">Partner / Personal Drawings:</span><strong className="tabular-nums text-purple-700">{formatINR(monthSummary.nonOperatingDrawings)}</strong></div>
          <div className="flex justify-between"><span className="text-gray-600">Monthly Salaries (Earned):</span><strong className="tabular-nums">{canViewSalaries ? formatINR(monthSummary.salaryExpense) : 'Restricted'}</strong></div>
          <div className="flex justify-between"><span className="text-gray-600">Net Cash Flow (Month):</span><strong className={`tabular-nums ${monthSummary.netCashFlow >= 0 ? 'text-[#16834A]' : 'text-[#DC3545]'}`}>{formatINR(monthSummary.netCashFlow)}</strong></div>
          <div className="flex justify-between pt-2 border-t border-gray-100">
            <span className="font-semibold text-gray-700">Monthly Crusher Profit:</span>
            <strong className={monthSummary.operatingResult >= 0 ? 'text-[#16834A]' : 'text-[#DC3545]'}>
              {formatINR(monthSummary.operatingResult)}
            </strong>
          </div>
        </div>
      </div>

      {/* Recharts Visuals */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Sales Trend */}
        <div className="bg-white rounded-2xl border border-gray-200 p-5">
          <h3 className="text-sm font-bold text-[#17191C] mb-3">Sales Trend (₹)</h3>
          <div className="h-60">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={chartSeries}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" />
                <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip formatter={(val) => formatINR(val)} />
                <Line type="monotone" dataKey="sales" name="Sales" stroke="#E58A24" strokeWidth={2.5} dot={{ r: 3 }} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Revenue vs Operating Expense Comparison */}
        <div className="bg-white rounded-2xl border border-gray-200 p-5">
          <h3 className="text-sm font-bold text-[#17191C] mb-3">Revenue vs. Operating Expenses</h3>
          <div className="h-60">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartSeries}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" />
                <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip formatter={(val) => formatINR(val)} />
                <Legend wrapperStyle={{ fontSize: '12px' }} />
                <Bar dataKey="sales" name="Sales" fill="#16834A" radius={[4, 4, 0, 0]} />
                <Bar dataKey="expenses" name="Operating Exp." fill="#DC3545" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Expense Breakdown */}
        <div className="bg-white rounded-2xl border border-gray-200 p-5">
          <h3 className="text-sm font-bold text-[#17191C] mb-3">
            Outflow Breakdown ({activeRange.label})
          </h3>
          {expensePieData.length === 0 ? (
            <div className="h-60 flex items-center justify-center text-xs text-gray-400">
              No expenses recorded in this period.
            </div>
          ) : (
            <div className="h-60">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={expensePieData}
                    dataKey="amount"
                    nameKey="category"
                    cx="50%"
                    cy="50%"
                    innerRadius={42}
                    outerRadius={75}
                    paddingAngle={2}
                  >
                    {expensePieData.map((entry, idx) => (
                      <Cell key={entry.category} fill={PIE_COLORS[idx % PIE_COLORS.length]} />
                    ))}
                  </Pie>
                  <Tooltip formatter={(val) => formatINR(val)} />
                  <Legend wrapperStyle={{ fontSize: '11px' }} />
                </PieChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </div>

      {/* Live Operational Feeds */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Recent Trip Entries */}
        <div className="bg-white rounded-2xl border border-gray-200 p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-[#17191C] flex items-center gap-2">
              <Truck className="w-4 h-4 text-[#E58A24]" /> Recent Trip Entries
            </h3>
            <Link to="/trips" className="text-xs font-semibold text-[#E58A24] hover:underline">
              View All
            </Link>
          </div>
          <div className="divide-y divide-gray-100 text-sm">
            {data.trips.slice(0, 6).length === 0 ? (
              <p className="py-4 text-xs text-gray-400">No trips recorded yet.</p>
            ) : (
              data.trips.slice(0, 6).map((t) => (
                <div key={t.id} className="py-2.5 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-semibold text-[#17191C] truncate">
                      {t.customers?.name} · {t.vehicle_number}
                    </p>
                    <p className="text-xs text-gray-500">
                      {formatDate(t.trip_date, dateFormat)} · {t.material_name} ({formatCFT(t.quantity_cft)})
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="font-bold tabular-nums">{formatINR(t.total_amount)}</p>
                    <p className="text-[11px] text-gray-500">
                      Rec: {formatINR(t.amount_received)}
                    </p>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Recent Payment Transactions */}
        <div className="bg-white rounded-2xl border border-gray-200 p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-[#17191C] flex items-center gap-2">
              <Layers className="w-4 h-4 text-[#E58A24]" /> Recent Transactions
            </h3>
            <Link to="/payments" className="text-xs font-semibold text-[#E58A24] hover:underline">
              View All
            </Link>
          </div>
          <div className="divide-y divide-gray-100 text-sm">
            {data.recentTransactions.length === 0 ? (
              <p className="py-4 text-xs text-gray-400">No transactions yet.</p>
            ) : (
              data.recentTransactions.slice(0, 6).map((tx) => (
                <div key={tx.id} className="py-2.5 flex items-center justify-between gap-2">
                  <div className="min-w-0 flex items-center gap-2">
                    {tx.direction === 'IN' ? (
                      <ArrowDownLeft className="w-4 h-4 text-[#16834A] shrink-0" />
                    ) : (
                      <ArrowUpRight className="w-4 h-4 text-[#DC3545] shrink-0" />
                    )}
                    <div className="min-w-0">
                      <p className="font-semibold text-[#17191C] truncate">{tx.party_name}</p>
                      <p className="text-xs text-gray-500">
                        {formatDate(tx.transaction_date, dateFormat)} · {tx.payment_type} ({tx.payment_mode})
                      </p>
                    </div>
                  </div>
                  <span
                    className={`font-bold tabular-nums shrink-0 ${
                      tx.direction === 'IN' ? 'text-[#16834A]' : 'text-[#DC3545]'
                    }`}
                  >
                    {tx.direction === 'IN' ? '+' : '-'}
                    {formatINR(tx.amount)}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Customer Outstanding Summary */}
        <div className="bg-white rounded-2xl border border-gray-200 p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-[#17191C] flex items-center gap-2">
              <Users className="w-4 h-4 text-[#DC3545]" /> Top Customer Dues
            </h3>
            <Link to="/customers" className="text-xs font-semibold text-[#E58A24] hover:underline">
              Open Khata
            </Link>
          </div>
          <div className="divide-y divide-gray-100 text-sm">
            {outstandingInfo.topDebtors.slice(0, 5).length === 0 ? (
              <p className="py-4 text-xs text-[#16834A]">All customer accounts are settled!</p>
            ) : (
              outstandingInfo.topDebtors.slice(0, 5).map((c) => (
                <Link
                  key={c.id}
                  to={`/customers/${c.id}/khata`}
                  className="py-2.5 flex items-center justify-between hover:bg-gray-50 rounded px-1"
                >
                  <span className="font-medium text-[#17191C]">{c.name}</span>
                  <span className="font-bold text-[#DC3545] tabular-nums">
                    {formatINR(c.outstanding)}
                  </span>
                </Link>
              ))
            )}
          </div>
        </div>

        {/* Pending Salaries Summary */}
        <div className="bg-white rounded-2xl border border-gray-200 p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-[#17191C] flex items-center gap-2">
              <PlusCircle className="w-4 h-4 text-[#E58A24]" /> Pending Salaries Summary
            </h3>
            {canViewSalaries && (
              <Link
                to="/salaries/weekly"
                className="text-xs font-semibold text-[#E58A24] hover:underline"
              >
                Open Payroll
              </Link>
            )}
          </div>
          {!canViewSalaries ? (
            <p className="py-4 text-xs text-gray-500">
              Salary details are restricted to Owner and Accountant roles.
            </p>
          ) : pendingSalariesList.length === 0 ? (
            <p className="py-4 text-xs text-[#16834A]">No unpaid weekly salary dues pending.</p>
          ) : (
            <div className="divide-y divide-gray-100 text-sm">
              {pendingSalariesList.slice(0, 5).map((sr) => (
                <div key={sr.id} className="py-2.5 flex items-center justify-between">
                  <div>
                    <p className="font-medium text-[#17191C]">{sr.employees?.name || 'Worker'}</p>
                    <p className="text-xs text-gray-500">
                      Week ending {formatDate(sr.week_end, dateFormat)} ({sr.payment_status})
                    </p>
                  </div>
                  <span className="font-bold text-[#DC3545] tabular-nums">
                    {formatINR(sr.remaining_balance)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
