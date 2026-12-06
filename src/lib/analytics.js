import { fromPaise, toPaise } from './money.js';
import { todayISO } from './formatters.js';

export const ALL_EXPENSE_CATEGORIES = [
  'Diesel',
  'Repair',
  'Service and maintenance',
  'Operating cost',
  'Miscellaneous',
];

export function toLocalISO(d) {
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

export function shiftISO(iso, deltaDays) {
  const [y, m, d] = iso.split('-').map(Number);
  return toLocalISO(new Date(y, m - 1, d + deltaDays));
}

export function getPresetRange(preset, weekStartDay = 1) {
  const today = todayISO();
  if (preset === 'today') return { start: today, end: today, label: 'Today' };
  if (preset === 'yesterday') {
    const yest = shiftISO(today, -1);
    return { start: yest, end: yest, label: 'Yesterday' };
  }
  if (preset === 'week') {
    const [y, m, d] = today.split('-').map(Number);
    const start = new Date(y, m - 1, d);
    const diff = (start.getDay() - weekStartDay + 7) % 7;
    start.setDate(start.getDate() - diff);
    return { start: toLocalISO(start), end: today, label: 'This Week' };
  }
  if (preset === 'month') {
    return { start: `${today.slice(0, 7)}-01`, end: today, label: 'This Month' };
  }
  return { start: today, end: today, label: 'Custom Range' };
}

export function computeCustomerOutstanding(customers, sales, customerPayments) {
  const openMap = new Map();
  const creditMap = new Map();
  const paidMap = new Map();

  (customers || []).forEach((c) => {
    openMap.set(c.id, toPaise(c.opening_balance));
  });
  (sales || []).forEach((s) => {
    creditMap.set(s.customer_id, (creditMap.get(s.customer_id) || 0) + toPaise(s.credit_amount));
  });
  (customerPayments || []).forEach((p) => {
    paidMap.set(p.customer_id, (paidMap.get(p.customer_id) || 0) + toPaise(p.amount));
  });

  let totalPaise = 0;
  const perCustomer = (customers || []).map((c) => {
    const balPaise = (openMap.get(c.id) || 0) + (creditMap.get(c.id) || 0) - (paidMap.get(c.id) || 0);
    if (balPaise > 0) totalPaise += balPaise;
    return {
      id: c.id,
      name: c.name,
      mobile: c.mobile,
      outstanding: fromPaise(balPaise),
    };
  });

  return {
    totalOutstanding: fromPaise(totalPaise),
    topDebtors: perCustomer
      .filter((c) => c.outstanding > 0)
      .sort((a, b) => b.outstanding - a.outstanding),
  };
}

export function computePeriodMetrics({
  start,
  end,
  trips = [],
  sales = [],
  expenses = [],
  customerPayments = [],
  salaryRecords = [],
  salaryPayments = [],
  isSingleDay = false,
}) {
  const inRange = (d) => Boolean(d) && (!start || d >= start) && (!end || d <= end);

  const rangeTrips = trips.filter((t) => inRange(t.trip_date));
  const rangeSales = sales.filter((s) => inRange(s.sale_date));
  const rangeExpenses = expenses.filter((e) => inRange(e.expense_date));
  const rangeKhataPayments = customerPayments.filter((p) => inRange(p.payment_date));
  const rangeSalaryRecords = salaryRecords.filter((sr) => inRange(sr.week_end));
  const rangeSalaryPayments = salaryPayments.filter((sp) => inRange(sp.payment_date));

  let totalCftPaise = 0;
  rangeTrips.forEach((t) => {
    totalCftPaise += toPaise(t.quantity_cft);
  });

  let salesRevenuePaise = 0;
  let onTripCashPaise = 0;
  let creditSalesPaise = 0;
  rangeSales.forEach((s) => {
    salesRevenuePaise += toPaise(s.total_amount);
    onTripCashPaise += toPaise(s.cash_received);
    creditSalesPaise += toPaise(s.credit_amount);
  });

  let khataCollectionsPaise = 0;
  rangeKhataPayments.forEach((p) => {
    khataCollectionsPaise += toPaise(p.amount);
  });

  const catMap = new Map(ALL_EXPENSE_CATEGORIES.map((c) => [c, { category: c, count: 0, paise: 0 }]));
  let totalExpensesPaise = 0;
  rangeExpenses.forEach((e) => {
    const p = toPaise(e.amount);
    totalExpensesPaise += p;
    const entry = catMap.get(e.category) || { category: e.category, count: 0, paise: 0 };
    entry.count += 1;
    entry.paise += p;
    catMap.set(e.category, entry);
  });

  // Accrued salary expense for weeks ending in range (excludes previous_pending to avoid double counting!)
  let salaryExpensePaise = 0;
  let salaryTotalPayablePaise = 0;
  let salaryPendingPaise = 0;
  rangeSalaryRecords.forEach((sr) => {
    const netEarned = Math.max(
      0,
      toPaise(sr.salary_earned) + toPaise(sr.overtime_amount) - toPaise(sr.advance_deduction)
    );
    salaryExpensePaise += netEarned;
    salaryTotalPayablePaise += toPaise(sr.total_payable);
    salaryPendingPaise += toPaise(sr.remaining_balance);
  });

  let salaryPaidPaise = 0;
  rangeSalaryPayments.forEach((sp) => {
    salaryPaidPaise += toPaise(sp.amount);
  });

  const salaryForOperatingPaise = isSingleDay
    ? salaryExpensePaise > 0
      ? salaryExpensePaise
      : salaryPaidPaise
    : salaryExpensePaise;

  const operatingResultPaise = salesRevenuePaise - totalExpensesPaise - salaryForOperatingPaise;
  const totalCashReceivedPaise = onTripCashPaise + khataCollectionsPaise;
  const netCashFlowPaise = totalCashReceivedPaise - totalExpensesPaise - salaryPaidPaise;

  return {
    tripCount: rangeTrips.length,
    totalCft: fromPaise(totalCftPaise),
    salesRevenue: fromPaise(salesRevenuePaise),
    onTripCash: fromPaise(onTripCashPaise),
    creditSales: fromPaise(creditSalesPaise),
    khataCollections: fromPaise(khataCollectionsPaise),
    totalCashReceived: fromPaise(totalCashReceivedPaise),
    totalExpenses: fromPaise(totalExpensesPaise),
    salaryExpense: fromPaise(salaryExpensePaise),
    salaryTotalPayable: fromPaise(salaryTotalPayablePaise),
    salaryPaid: fromPaise(salaryPaidPaise),
    salaryPending: fromPaise(salaryPendingPaise),
    operatingResult: fromPaise(operatingResultPaise),
    netCashFlow: fromPaise(netCashFlowPaise),
    expenseBreakdown: Array.from(catMap.values()).map((r) => ({
      category: r.category,
      count: r.count,
      amount: fromPaise(r.paise),
    })),
  };
}
