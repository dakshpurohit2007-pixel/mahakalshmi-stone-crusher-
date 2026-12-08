import { useEffect, useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  Download,
  FileText,
  Printer,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { supabase } from '../lib/supabase';
import { formatCFT, formatDate, formatINR, todayISO } from '../lib/formatters';
import { fromPaise, toPaise } from '../lib/money';
import {
  computeCashBalancesUpTo,
  computeCustomerOutstanding,
  computePeriodMetrics,
  shiftISO,
  toLocalISO,
} from '../lib/analytics';
import { classifyAssetExpense } from '../lib/expenseCategories';
import { exportFinancialReportExcel, exportFinancialReportPDF } from '../lib/exports';

function getWeekBounds(anchorISO, weekStartDay = 1) {
  const [y, m, d] = anchorISO.split('-').map(Number);
  const start = new Date(y, m - 1, d);
  const diff = (start.getDay() - weekStartDay + 7) % 7;
  start.setDate(start.getDate() - diff);
  const end = new Date(start);
  end.setDate(start.getDate() + 6);
  return { start: toLocalISO(start), end: toLocalISO(end) };
}

function getMonthBounds(ym) {
  const [y, m] = ym.split('-').map(Number);
  const start = toLocalISO(new Date(y, m - 1, 1));
  const end = toLocalISO(new Date(y, m, 0));
  return { start, end };
}

export default function ReportsPage() {
  const { business, businessId, role, settings } = useAuth();
  const dateFormat = settings?.date_format || 'DD/MM/YYYY';
  const weekStartDay = settings?.weekly_salary_start_day ?? 1;
  const canViewSalaries = ['OWNER', 'ACCOUNTANT'].includes(role);

  const [mode, setMode] = useState('daily'); // 'daily' | 'weekly' | 'monthly' | 'custom'
  const [dailyDate, setDailyDate] = useState(todayISO());
  const [weekAnchor, setWeekAnchor] = useState(todayISO());
  const [monthValue, setMonthValue] = useState(todayISO().slice(0, 7));
  const [customStart, setCustomStart] = useState(`${todayISO().slice(0, 7)}-01`);
  const [customEnd, setCustomEnd] = useState(todayISO());

  const [raw, setRaw] = useState({
    trips: [],
    sales: [],
    expenses: [],
    customers: [],
    customerPayments: [],
    salaryRecords: [],
    salaryPayments: [],
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!businessId || !supabase) return;
    let active = true;

    async function loadReportsData() {
      setLoading(true);
      setError('');
      try {
        const reqs = [
          supabase.from('trips').select('*').eq('business_id', businessId).eq('is_reversed', false),
          supabase.from('sales').select('*').eq('business_id', businessId).eq('is_reversed', false),
          supabase
            .from('expenses')
            .select('*, machinery(id, name, asset_type), vehicles(id, vehicle_number, vehicle_type)')
            .eq('business_id', businessId)
            .eq('is_reversed', false),
          supabase.from('customers').select('id, name, mobile, opening_balance').eq('business_id', businessId),
          supabase.from('customer_payments').select('*').eq('business_id', businessId).eq('is_reversed', false),
        ];

        if (canViewSalaries) {
          reqs.push(
            supabase.from('salary_records').select('*').eq('business_id', businessId).eq('is_reversed', false),
            supabase.from('salary_payments').select('*').eq('business_id', businessId).eq('is_reversed', false)
          );
        }

        const res = await Promise.all(reqs);
        const firstErr = res.find((r) => r.error)?.error;
        if (firstErr) throw firstErr;

        if (!active) return;
        setRaw({
          trips: res[0].data || [],
          sales: res[1].data || [],
          expenses: res[2].data || [],
          customers: res[3].data || [],
          customerPayments: res[4].data || [],
          salaryRecords: canViewSalaries ? res[5]?.data || [] : [],
          salaryPayments: canViewSalaries ? res[6]?.data || [] : [],
        });
      } catch (err) {
        if (active) setError(err.message);
      } finally {
        if (active) setLoading(false);
      }
    }

    loadReportsData();
    return () => {
      active = false;
    };
  }, [businessId, canViewSalaries]);

  const { start, end, reportTitle, periodLabel } = useMemo(() => {
    if (mode === 'daily') {
      return {
        start: dailyDate,
        end: dailyDate,
        reportTitle: 'Daily Financial Report',
        periodLabel: formatDate(dailyDate, dateFormat),
      };
    }
    if (mode === 'weekly') {
      const b = getWeekBounds(weekAnchor, weekStartDay);
      return {
        start: b.start,
        end: b.end,
        reportTitle: 'Weekly Financial Report',
        periodLabel: `${formatDate(b.start, dateFormat)} to ${formatDate(b.end, dateFormat)}`,
      };
    }
    if (mode === 'monthly') {
      const b = getMonthBounds(monthValue);
      return {
        start: b.start,
        end: b.end,
        reportTitle: 'Monthly Financial Report',
        periodLabel: `${formatDate(b.start, dateFormat)} to ${formatDate(b.end, dateFormat)}`,
      };
    }
    return {
      start: customStart,
      end: customEnd,
      reportTitle: 'Custom Range Financial Report',
      periodLabel: `${formatDate(customStart, dateFormat)} to ${formatDate(customEnd, dateFormat)}`,
    };
  }, [mode, dailyDate, weekAnchor, monthValue, customStart, customEnd, weekStartDay, dateFormat]);

  const metrics = useMemo(
    () =>
      computePeriodMetrics({
        start,
        end,
        ...raw,
        isSingleDay: mode === 'daily',
      }),
    [start, end, raw, mode]
  );

  const outstandingInfo = useMemo(
    () => computeCustomerOutstanding(raw.customers, raw.sales, raw.customerPayments),
    [raw.customers, raw.sales, raw.customerPayments]
  );

  const closingCash = useMemo(
    () =>
      computeCashBalancesUpTo({
        endDate: end,
        trips: raw.trips,
        customerPayments: raw.customerPayments,
        expenses: raw.expenses,
        salaryPayments: raw.salaryPayments,
      }),
    [end, raw]
  );

  // Per-Vehicle & Crusher Fuel / Running Cost Breakdown for Selected Period
  const vehicleFuelBreakdown = useMemo(() => {
    const map = new Map();
    raw.expenses.forEach((e) => {
      if (!e.expense_date || (start && e.expense_date < start) || (end && e.expense_date > end)) {
        return;
      }
      if (!e.machinery_id && !e.vehicle_id) return;
      const key = e.machinery_id ? `m:${e.machinery_id}` : `v:${e.vehicle_id}`;
      const label = e.machinery
        ? `${e.machinery.name} (${e.machinery.asset_type})`
        : e.vehicles
        ? `${e.vehicles.vehicle_number} (${e.vehicles.vehicle_type})`
        : 'Asset';

      const cur = map.get(key) || {
        key,
        label,
        diesel: 0,
        petrol: 0,
        repairService: 0,
        other: 0,
        total: 0,
      };
      const amt = toPaise(e.amount);
      const bucket = classifyAssetExpense(e);
      if (bucket === 'diesel') cur.diesel += amt;
      else if (bucket === 'petrol') cur.petrol += amt;
      else if (bucket === 'repair' || bucket === 'service') cur.repairService += amt;
      else cur.other += amt;
      cur.total += amt;
      map.set(key, cur);
    });

    return Array.from(map.values())
      .map((r) => ({
        ...r,
        diesel: fromPaise(r.diesel),
        petrol: fromPaise(r.petrol),
        repairService: fromPaise(r.repairService),
        other: fromPaise(r.other),
        total: fromPaise(r.total),
      }))
      .sort((a, b) => b.total - a.total);
  }, [raw.expenses, start, end]);

  const summaryPayload = useMemo(
    () => ({
      ...metrics,
      customerOutstanding: outstandingInfo.totalOutstanding,
      closingCashInHand: closingCash.cashInHand,
      closingCashInBank: closingCash.cashInBank,
      closingCashRemaining: closingCash.totalCashRemaining,
    }),
    [metrics, outstandingInfo.totalOutstanding, closingCash]
  );

  const overviewChartData = useMemo(
    () => [
      { name: 'Sales Revenue', amount: metrics.salesRevenue, color: '#16834A' },
      { name: 'Operating Exp.', amount: metrics.operatingExpenses, color: '#DC3545' },
      ...(canViewSalaries
        ? [{ name: 'Salaries', amount: mode === 'daily' ? metrics.salaryPaid : metrics.salaryExpense, color: '#E58A24' }]
        : []),
      {
        name: 'Crusher Profit',
        amount: metrics.operatingResult,
        color: metrics.operatingResult >= 0 ? '#16834A' : '#DC3545',
      },
      { name: 'Drawings/Pers.', amount: metrics.nonOperatingDrawings, color: '#9333EA' },
    ],
    [metrics, canViewSalaries, mode]
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 no-print">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-[#17191C]">Financial Reports &amp; Analysis</h1>
          <p className="text-sm text-gray-600">
            Separate Crusher Operating Profit from Partner Withdrawals &amp; Personal Expenses, with Actual Cash Remaining.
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
            disabled={loading}
            onClick={() =>
              exportFinancialReportPDF({
                business,
                reportTitle,
                periodLabel,
                summary: summaryPayload,
                operatingBreakdown: metrics.operatingExpenseBreakdown,
                drawingBreakdown: metrics.drawingBreakdown,
                expenseBreakdown: metrics.expenseBreakdown,
                dateFormat,
              })
            }
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-gray-300 bg-white hover:bg-gray-50 text-xs sm:text-sm font-semibold text-[#17191C] cursor-pointer"
          >
            <FileText className="w-4 h-4" /> PDF
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={() =>
              exportFinancialReportExcel({
                reportTitle,
                periodLabel,
                summary: summaryPayload,
                operatingBreakdown: metrics.operatingExpenseBreakdown,
                drawingBreakdown: metrics.drawingBreakdown,
                expenseBreakdown: metrics.expenseBreakdown,
              })
            }
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#E58A24] hover:bg-[#CF7816] text-white text-xs sm:text-sm font-semibold cursor-pointer"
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

      {/* Report Mode & Date Controls */}
      <div className="bg-white rounded-2xl border border-gray-200 p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4 no-print">
        <div className="flex flex-wrap gap-2">
          {[
            { id: 'daily', label: 'Daily Report' },
            { id: 'weekly', label: 'Weekly Report' },
            { id: 'monthly', label: 'Monthly Report' },
            { id: 'custom', label: 'Custom Date Range' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setMode(tab.id)}
              className={`px-3.5 py-2 rounded-lg text-xs sm:text-sm font-semibold cursor-pointer transition-colors ${
                mode === tab.id
                  ? 'bg-[#17191C] text-white'
                  : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2 text-sm">
          {mode === 'daily' && (
            <input
              type="date"
              value={dailyDate}
              onChange={(e) => setDailyDate(e.target.value)}
              className="px-3 py-2 rounded-lg border border-gray-300"
            />
          )}

          {mode === 'weekly' && (
            <>
              <button
                type="button"
                onClick={() => setWeekAnchor((prev) => shiftISO(prev, -7))}
                className="px-3 py-2 rounded-lg border border-gray-300 hover:bg-gray-50 text-xs font-semibold cursor-pointer"
              >
                Prev Week
              </button>
              <input
                type="date"
                value={weekAnchor}
                onChange={(e) => setWeekAnchor(e.target.value)}
                className="px-3 py-2 rounded-lg border border-gray-300"
              />
              <button
                type="button"
                onClick={() => setWeekAnchor((prev) => shiftISO(prev, 7))}
                className="px-3 py-2 rounded-lg border border-gray-300 hover:bg-gray-50 text-xs font-semibold cursor-pointer"
              >
                Next Week
              </button>
            </>
          )}

          {mode === 'monthly' && (
            <input
              type="month"
              value={monthValue}
              onChange={(e) => setMonthValue(e.target.value)}
              className="px-3 py-2 rounded-lg border border-gray-300"
            />
          )}

          {mode === 'custom' && (
            <>
              <input
                type="date"
                value={customStart}
                onChange={(e) => setCustomStart(e.target.value)}
                className="px-3 py-2 rounded-lg border border-gray-300"
              />
              <span className="text-gray-400">to</span>
              <input
                type="date"
                value={customEnd}
                onChange={(e) => setCustomEnd(e.target.value)}
                className="px-3 py-2 rounded-lg border border-gray-300"
              />
            </>
          )}
        </div>
      </div>

      {/* Printable Header with Net Crusher Profit & Actual Cash Remaining */}
      <div className="bg-[#17191C] text-white rounded-2xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-bold">
            {business?.name || 'Mahalakshmi Stone Crusher'} — {reportTitle}
          </h2>
          <p className="text-xs text-gray-300">Period: {periodLabel}</p>
        </div>
        <div className="flex flex-wrap gap-6">
          <div className="text-left lg:text-right">
            <p className="text-xs text-gray-400">
              Net Crusher Profit (Excludes Partner/Personal)
            </p>
            <p
              className={`text-2xl font-extrabold tabular-nums ${
                metrics.operatingResult >= 0 ? 'text-emerald-400' : 'text-red-400'
              }`}
            >
              {loading ? '—' : formatINR(metrics.operatingResult)}
            </p>
          </div>
          <div className="text-left lg:text-right border-l border-gray-700 pl-6">
            <p className="text-xs text-gray-400">Actual Cash Remaining (Hand + Bank)</p>
            <p
              className={`text-2xl font-extrabold tabular-nums ${
                closingCash.totalCashRemaining >= 0 ? 'text-amber-400' : 'text-red-400'
              }`}
            >
              {loading ? '—' : formatINR(closingCash.totalCashRemaining)}
            </p>
          </div>
        </div>
      </div>

      {/* Accounting Breakdown Cards: Sales vs Crusher Operating Expenses */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="bg-white rounded-2xl border border-gray-200 p-5 space-y-3 text-sm">
          <h3 className="font-bold text-[#17191C] border-b border-gray-100 pb-2">
            Sales Revenue &amp; Customer Cash Flow (No Double-Counting)
          </h3>
          <div className="flex justify-between">
            <span className="text-gray-600">Total Trips Dispatched:</span>
            <strong className="tabular-nums">{metrics.tripCount}</strong>
          </div>
          <div className="flex justify-between">
            <span className="text-gray-600">Total Aggregate Sold:</span>
            <strong className="tabular-nums">{formatCFT(metrics.totalCft)}</strong>
          </div>
          <div className="flex justify-between pt-2 border-t border-gray-100">
            <span className="font-semibold text-[#17191C]">Total Sales Revenue (Accrued):</span>
            <strong className="text-[#16834A] tabular-nums">{formatINR(metrics.salesRevenue)}</strong>
          </div>
          <div className="flex justify-between pl-3 text-xs">
            <span className="text-gray-500">↳ On-Trip Cash / UPI / Bank Received:</span>
            <span className="tabular-nums">{formatINR(metrics.onTripCash)}</span>
          </div>
          <div className="flex justify-between pl-3 text-xs">
            <span className="text-gray-500">↳ Credit Sales Added to Khata:</span>
            <span className="tabular-nums">{formatINR(metrics.creditSales)}</span>
          </div>
          <div className="flex justify-between pt-2 border-t border-gray-100">
            <span className="text-gray-600">Later Khata Payments Received (Cash Flow Only):</span>
            <strong className="text-[#16834A] tabular-nums">{formatINR(metrics.khataCollections)}</strong>
          </div>
          <div className="flex justify-between">
            <span className="text-gray-600">Total Customer Cash Inflow in Period:</span>
            <strong className="tabular-nums">{formatINR(metrics.totalCashReceived)}</strong>
          </div>
          <div className="flex justify-between pt-2 border-t border-gray-100">
            <span className="font-semibold text-gray-700">Current Total Customer Outstanding (All-Time):</span>
            <strong className="text-[#DC3545] tabular-nums">
              {formatINR(outstandingInfo.totalOutstanding)}
            </strong>
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-gray-200 p-5 space-y-2.5 text-sm">
          <h3 className="font-bold text-[#17191C] border-b border-gray-100 pb-2">
            Crusher Operating Expenses &amp; Net Crusher Profit
          </h3>
          {metrics.operatingExpenseBreakdown.map((cat) => (
            <div key={cat.category} className="space-y-1">
              <div className="flex justify-between">
                <span className="font-medium text-gray-800">
                  {cat.category} <span className="text-xs text-gray-400">({cat.count})</span>
                </span>
                <strong className="tabular-nums">{formatINR(cat.amount)}</strong>
              </div>
              {cat.subcategories.length > 0 && (
                <div className="pl-3 space-y-0.5">
                  {cat.subcategories.map((sub) => (
                    <div key={sub.subcategory} className="flex justify-between text-xs text-gray-500">
                      <span>
                        ↳ {sub.subcategory} ({sub.count})
                      </span>
                      <span className="tabular-nums">{formatINR(sub.amount)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ))}
          <div className="flex justify-between pt-2 border-t border-gray-100">
            <span className="font-semibold text-[#17191C]">Total Crusher Operating Expenses:</span>
            <strong className="text-[#DC3545] tabular-nums">
              {formatINR(metrics.operatingExpenses)}
            </strong>
          </div>
          <div className="flex justify-between">
            <span className="text-gray-600">Salary Expense (Weekly Earned in Period):</span>
            <strong className="tabular-nums">
              {canViewSalaries ? formatINR(metrics.salaryExpense) : 'Restricted'}
            </strong>
          </div>
          <div className="flex justify-between pt-2 border-t border-gray-100 text-base">
            <span className="font-bold text-[#17191C]">Net Crusher Profit:</span>
            <strong className={metrics.operatingResult >= 0 ? 'text-[#16834A]' : 'text-[#DC3545]'}>
              {formatINR(metrics.operatingResult)}
            </strong>
          </div>
          <p className="text-[11px] text-gray-500">
            Net Crusher Profit = Sales Revenue − Crusher Operating Expenses (Fuel, Repair, Operating Cost, Political, Misc) − Salary Expense.
          </p>
        </div>
      </div>

      {/* Partner Withdrawals, Personal Expenses & Actual Cash Remaining */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="bg-white rounded-2xl border border-purple-200 p-5 space-y-3 text-sm">
          <h3 className="font-bold text-purple-950 border-b border-purple-100 pb-2">
            Partner Withdrawals &amp; Personal Expenses (Non-Operating)
          </h3>
          {metrics.drawingBreakdown.map((cat) => (
            <div key={cat.category} className="space-y-1">
              <div className="flex justify-between">
                <span className="font-medium text-gray-800">
                  {cat.category} <span className="text-xs text-gray-400">({cat.count})</span>
                </span>
                <strong className="tabular-nums text-purple-900">{formatINR(cat.amount)}</strong>
              </div>
              {cat.subcategories.length > 0 && (
                <div className="pl-3 space-y-0.5">
                  {cat.subcategories.map((sub) => (
                    <div key={sub.subcategory} className="flex justify-between text-xs text-gray-500">
                      <span>
                        ↳ {sub.subcategory} ({sub.count})
                      </span>
                      <span className="tabular-nums">{formatINR(sub.amount)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ))}

          {metrics.partnerBreakdown.length > 0 && (
            <div className="pt-2 border-t border-purple-100 space-y-1">
              <p className="text-xs font-semibold text-purple-800 uppercase">By Partner Name</p>
              {metrics.partnerBreakdown.map((p) => (
                <div key={p.partnerName} className="flex justify-between text-xs">
                  <span className="text-gray-700">
                    {p.partnerName} ({p.count})
                  </span>
                  <strong className="tabular-nums text-purple-900">{formatINR(p.amount)}</strong>
                </div>
              ))}
            </div>
          )}

          <div className="flex justify-between pt-2 border-t border-purple-100 text-base">
            <span className="font-bold text-purple-950">Total Drawings &amp; Personal:</span>
            <strong className="text-purple-900 tabular-nums">
              {formatINR(metrics.nonOperatingDrawings)}
            </strong>
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-amber-200 p-5 space-y-2.5 text-sm">
          <h3 className="font-bold text-[#17191C] border-b border-amber-100 pb-2">
            Cash Flow &amp; Actual Cash Remaining in Hand / Bank
          </h3>
          <div className="flex justify-between">
            <span className="text-gray-600">Period Customer Cash Inflow:</span>
            <strong className="text-[#16834A] tabular-nums">{formatINR(metrics.totalCashReceived)}</strong>
          </div>
          <div className="flex justify-between">
            <span className="text-gray-600">Less: Crusher Operating Expenses:</span>
            <strong className="text-[#DC3545] tabular-nums">−{formatINR(metrics.operatingExpenses)}</strong>
          </div>
          <div className="flex justify-between">
            <span className="text-gray-600">Less: Salary Cash Paid (Period):</span>
            <strong className="text-[#DC3545] tabular-nums">
              {canViewSalaries ? `−${formatINR(metrics.salaryPaid)}` : 'Restricted'}
            </strong>
          </div>
          <div className="flex justify-between pt-1 border-t border-gray-100">
            <span className="font-semibold text-gray-800">Crusher Cash Surplus (Before Drawings):</span>
            <strong className="tabular-nums">{formatINR(metrics.cashBeforeDrawings)}</strong>
          </div>
          <div className="flex justify-between">
            <span className="text-gray-600">Less: Partner Withdrawals &amp; Personal:</span>
            <strong className="text-purple-800 tabular-nums">
              −{formatINR(metrics.nonOperatingDrawings)}
            </strong>
          </div>
          <div className="flex justify-between pt-2 border-t border-gray-200 font-bold">
            <span className="text-[#17191C]">Net Cash Flow (Selected Period):</span>
            <strong className={metrics.netCashFlow >= 0 ? 'text-[#16834A]' : 'text-[#DC3545]'}>
              {formatINR(metrics.netCashFlow)}
            </strong>
          </div>

          <div className="mt-3 p-3.5 rounded-xl bg-amber-50 border border-amber-200 space-y-1.5">
            <p className="text-xs font-bold uppercase text-amber-900">
              Closing Cash Remaining (All-Time Up to {formatDate(end, dateFormat)})
            </p>
            <div className="flex justify-between text-xs">
              <span className="text-gray-700">Cash in Hand (Cash Mode):</span>
              <strong className="tabular-nums">{formatINR(closingCash.cashInHand)}</strong>
            </div>
            <div className="flex justify-between text-xs">
              <span className="text-gray-700">Bank / UPI Balance:</span>
              <strong className="tabular-nums">{formatINR(closingCash.cashInBank)}</strong>
            </div>
            <div className="flex justify-between pt-1.5 border-t border-amber-200 text-base">
              <span className="font-bold text-[#17191C]">Actual Cash Remaining:</span>
              <strong
                className={`tabular-nums ${
                  closingCash.totalCashRemaining >= 0 ? 'text-[#16834A]' : 'text-[#DC3545]'
                }`}
              >
                {formatINR(closingCash.totalCashRemaining)}
              </strong>
            </div>
            {!canViewSalaries && (
              <p className="text-[11px] text-amber-800">
                Note: Manager role excludes salary cash payouts from closing cash calculation.
              </p>
            )}
          </div>
        </div>
      </div>

      {/* Vehicle / Crusher-Wise Fuel & Running Cost Summary */}
      <div className="bg-white rounded-2xl border border-gray-200 overflow-hidden shadow-xs">
        <div className="px-5 py-4 border-b border-gray-100 flex items-center justify-between">
          <div>
            <h3 className="text-sm font-bold text-[#17191C]">
              Vehicle &amp; Crusher-Wise Fuel and Running Cost ({periodLabel})
            </h3>
            <p className="text-xs text-gray-500">
              Individual Diesel, Petrol, Repair/Service, and Total Running Cost per linked asset in this period.
            </p>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="bg-[#17191C] text-white text-xs uppercase">
              <tr>
                <th className="py-2.5 px-4">Vehicle / Crusher</th>
                <th className="py-2.5 px-4 text-right">Diesel</th>
                <th className="py-2.5 px-4 text-right">Petrol</th>
                <th className="py-2.5 px-4 text-right">Repair &amp; Service</th>
                <th className="py-2.5 px-4 text-right">Other</th>
                <th className="py-2.5 px-4 text-right">Total Cost</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {vehicleFuelBreakdown.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-6 text-center text-gray-500 text-xs">
                    No vehicle or crusher-linked expenses in this period.
                  </td>
                </tr>
              ) : (
                vehicleFuelBreakdown.map((row) => (
                  <tr key={row.key} className="hover:bg-gray-50">
                    <td className="py-2.5 px-4 font-semibold text-[#17191C]">{row.label}</td>
                    <td className="py-2.5 px-4 text-right tabular-nums">{formatINR(row.diesel)}</td>
                    <td className="py-2.5 px-4 text-right tabular-nums">{formatINR(row.petrol)}</td>
                    <td className="py-2.5 px-4 text-right tabular-nums">{formatINR(row.repairService)}</td>
                    <td className="py-2.5 px-4 text-right tabular-nums">{formatINR(row.other)}</td>
                    <td className="py-2.5 px-4 text-right font-bold text-[#DC3545] tabular-nums">
                      {formatINR(row.total)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Visual Summary Chart */}
      <div className="bg-white rounded-2xl border border-gray-200 p-5 no-print">
        <h3 className="text-sm font-bold text-[#17191C] mb-3">Financial Overview ({periodLabel})</h3>
        <div className="h-64">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={overviewChartData}>
              <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" />
              <XAxis dataKey="name" tick={{ fontSize: 12 }} />
              <YAxis tick={{ fontSize: 11 }} />
              <Tooltip formatter={(val) => formatINR(val)} />
              <Bar dataKey="amount" radius={[6, 6, 0, 0]}>
                {overviewChartData.map((entry) => (
                  <Cell key={entry.name} fill={entry.color} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>
    </div>
  );
}
