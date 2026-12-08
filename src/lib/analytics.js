import { fromPaise, toPaise } from './money.js';
import { todayISO } from './formatters.js';
import {
  ALL_EXPENSE_CATEGORIES,
  EXPENSE_GROUPS,
  NON_OPERATING_EXPENSE_CATEGORIES,
  OPERATING_EXPENSE_CATEGORIES,
  normalizeExpenseRecord,
} from './expenseCategories.js';

export { ALL_EXPENSE_CATEGORIES };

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

export function computeCashBalancesUpTo({
  endDate,
  trips = [],
  customerPayments = [],
  expenses = [],
  salaryPayments = [],
}) {
  const upTo = (d) => Boolean(d) && (!endDate || d <= endDate);
  let handInPaise = 0;
  let bankInPaise = 0;
  let handOutPaise = 0;
  let bankOutPaise = 0;

  const addIn = (mode, amt) => {
    const p = toPaise(amt);
    if (p <= 0) return;
    if (mode === 'Cash') handInPaise += p;
    else if (mode === 'UPI' || mode === 'Bank transfer') bankInPaise += p;
  };

  const addOut = (mode, amt) => {
    const p = toPaise(amt);
    if (p <= 0) return;
    if (mode === 'Cash') handOutPaise += p;
    else bankOutPaise += p;
  };

  trips.forEach((t) => {
    if (upTo(t.trip_date) && Number(t.amount_received) > 0) {
      addIn(t.payment_mode, t.amount_received);
    }
  });

  customerPayments.forEach((p) => {
    if (upTo(p.payment_date) && !p.is_adjustment) {
      addIn(p.payment_mode, p.amount);
    }
  });

  expenses.forEach((e) => {
    if (upTo(e.expense_date)) {
      addOut(e.payment_mode, e.amount);
    }
  });

  salaryPayments.forEach((sp) => {
    if (upTo(sp.payment_date)) {
      addOut(sp.payment_mode, sp.amount);
    }
  });

  const cashInHand = fromPaise(handInPaise - handOutPaise);
  const cashInBank = fromPaise(bankInPaise - bankOutPaise);
  return {
    cashInHand,
    cashInBank,
    totalCashRemaining: fromPaise(handInPaise - handOutPaise + (bankInPaise - bankOutPaise)),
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

  const catMap = new Map(
    ALL_EXPENSE_CATEGORIES.map((c) => [
      c,
      {
        category: c,
        expenseGroup: NON_OPERATING_EXPENSE_CATEGORIES.includes(c)
          ? EXPENSE_GROUPS.NON_OPERATING_DRAWING
          : EXPENSE_GROUPS.BUSINESS_OPERATING,
        count: 0,
        paise: 0,
        subMap: new Map(),
      },
    ])
  );

  let operatingExpensesPaise = 0;
  let partnerWithdrawalsPaise = 0;
  let personalExpensesPaise = 0;
  let dieselPaise = 0;
  let petrolPaise = 0;
  let repairMaintenancePaise = 0;
  let operatingCostPaise = 0;
  let politicalPaise = 0;
  let miscPaise = 0;
  const partnerMap = new Map();

  rangeExpenses.forEach((e) => {
    const p = toPaise(e.amount);
    const norm = normalizeExpenseRecord(e);
    const entry = catMap.get(norm.category) || {
      category: norm.category,
      expenseGroup: norm.expenseGroup,
      count: 0,
      paise: 0,
      subMap: new Map(),
    };
    entry.count += 1;
    entry.paise += p;

    const subKey = norm.subcategory || 'General';
    const subEntry = entry.subMap.get(subKey) || { subcategory: subKey, count: 0, paise: 0 };
    subEntry.count += 1;
    subEntry.paise += p;
    entry.subMap.set(subKey, subEntry);
    catMap.set(norm.category, entry);

    if (norm.expenseGroup === EXPENSE_GROUPS.NON_OPERATING_DRAWING) {
      if (norm.category === 'Partner Withdrawal') {
        partnerWithdrawalsPaise += p;
        const pName = norm.partnerName || norm.subcategory || 'Unspecified Partner';
        const pEntry = partnerMap.get(pName) || { partnerName: pName, count: 0, paise: 0 };
        pEntry.count += 1;
        pEntry.paise += p;
        partnerMap.set(pName, pEntry);
      } else {
        personalExpensesPaise += p;
      }
    } else {
      operatingExpensesPaise += p;
      if (norm.category === 'Diesel / Petrol') {
        if (norm.subcategory === 'Petrol') petrolPaise += p;
        else dieselPaise += p;
      } else if (norm.category === 'Repair & Maintenance') {
        repairMaintenancePaise += p;
      } else if (norm.category === 'Operating Cost') {
        operatingCostPaise += p;
      } else if (norm.category === 'Political') {
        politicalPaise += p;
      } else {
        miscPaise += p;
      }
    }
  });

  const nonOperatingDrawingsPaise = partnerWithdrawalsPaise + personalExpensesPaise;
  const totalCashOutflowExpensesPaise = operatingExpensesPaise + nonOperatingDrawingsPaise;

  // Accrued salary expense for weeks ending in range (excludes previous_pending to avoid double counting)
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

  // Crusher Operating Profit excludes Partner Withdrawals & Personal Expenses
  const operatingResultPaise = salesRevenuePaise - operatingExpensesPaise - salaryForOperatingPaise;
  const totalCashReceivedPaise = onTripCashPaise + khataCollectionsPaise;
  const cashBeforeDrawingsPaise = totalCashReceivedPaise - operatingExpensesPaise - salaryPaidPaise;
  const netCashFlowPaise = cashBeforeDrawingsPaise - nonOperatingDrawingsPaise;

  const toBreakdownList = (categories) =>
    categories.map((cat) => {
      const r = catMap.get(cat) || {
        category: cat,
        expenseGroup: NON_OPERATING_EXPENSE_CATEGORIES.includes(cat)
          ? EXPENSE_GROUPS.NON_OPERATING_DRAWING
          : EXPENSE_GROUPS.BUSINESS_OPERATING,
        count: 0,
        paise: 0,
        subMap: new Map(),
      };
      return {
        category: r.category,
        expenseGroup: r.expenseGroup,
        count: r.count,
        amount: fromPaise(r.paise),
        subcategories: Array.from(r.subMap.values()).map((s) => ({
          subcategory: s.subcategory,
          count: s.count,
          amount: fromPaise(s.paise),
        })),
      };
    });

  const operatingExpenseBreakdown = toBreakdownList(OPERATING_EXPENSE_CATEGORIES);
  const drawingBreakdown = toBreakdownList(NON_OPERATING_EXPENSE_CATEGORIES);
  const expenseBreakdown = [...operatingExpenseBreakdown, ...drawingBreakdown];

  return {
    tripCount: rangeTrips.length,
    totalCft: fromPaise(totalCftPaise),
    salesRevenue: fromPaise(salesRevenuePaise),
    onTripCash: fromPaise(onTripCashPaise),
    creditSales: fromPaise(creditSalesPaise),
    khataCollections: fromPaise(khataCollectionsPaise),
    totalCashReceived: fromPaise(totalCashReceivedPaise),
    // Expense totals (operatingExpenses excludes Partner Withdrawals & Personal)
    totalExpenses: fromPaise(operatingExpensesPaise),
    operatingExpenses: fromPaise(operatingExpensesPaise),
    partnerWithdrawals: fromPaise(partnerWithdrawalsPaise),
    personalExpenses: fromPaise(personalExpensesPaise),
    nonOperatingDrawings: fromPaise(nonOperatingDrawingsPaise),
    totalCashOutflowExpenses: fromPaise(totalCashOutflowExpensesPaise),
    // Granular operating totals
    dieselTotal: fromPaise(dieselPaise),
    petrolTotal: fromPaise(petrolPaise),
    fuelTotal: fromPaise(dieselPaise + petrolPaise),
    repairMaintenanceTotal: fromPaise(repairMaintenancePaise),
    operatingCostTotal: fromPaise(operatingCostPaise),
    politicalTotal: fromPaise(politicalPaise),
    miscTotal: fromPaise(miscPaise),
    // Salaries & Profit vs Cash Flow
    salaryExpense: fromPaise(salaryExpensePaise),
    salaryTotalPayable: fromPaise(salaryTotalPayablePaise),
    salaryPaid: fromPaise(salaryPaidPaise),
    salaryPending: fromPaise(salaryPendingPaise),
    operatingResult: fromPaise(operatingResultPaise),
    cashBeforeDrawings: fromPaise(cashBeforeDrawingsPaise),
    netCashFlow: fromPaise(netCashFlowPaise),
    // Breakdowns
    expenseBreakdown,
    operatingExpenseBreakdown,
    drawingBreakdown,
    partnerBreakdown: Array.from(partnerMap.values())
      .map((p) => ({
        partnerName: p.partnerName,
        count: p.count,
        amount: fromPaise(p.paise),
      }))
      .sort((a, b) => b.amount - a.amount),
  };
}
