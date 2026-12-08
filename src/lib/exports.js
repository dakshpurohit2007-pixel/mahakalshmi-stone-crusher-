import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as XLSX from 'xlsx';
import { formatDate, formatNumber } from './formatters';

function pdfMoney(value) {
  const num = Number(value ?? 0);
  return `Rs. ${new Intl.NumberFormat('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number.isFinite(num) ? num : 0)}`;
}

export function exportCustomerLedgerPDF({
  business,
  customer,
  ledgerRows,
  summary,
  dateFormat = 'DD/MM/YYYY',
}) {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const businessName = business?.name || 'Mahalakshmi Stone Crusher';

  doc.setFillColor(23, 25, 28);
  doc.rect(0, 0, 210, 26, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(15);
  doc.text(businessName, 14, 12);
  doc.setFontSize(9);
  doc.setTextColor(220, 220, 220);
  const subLine = [business?.address, business?.phone].filter(Boolean).join('  |  ') || 'Customer Khata Statement';
  doc.text(subLine, 14, 19);

  doc.setTextColor(23, 25, 28);
  doc.setFontSize(12);
  doc.text(`Customer Khata Ledger: ${customer.name}`, 14, 35);
  doc.setFontSize(9);
  doc.setTextColor(90, 95, 102);
  doc.text(
    `Mobile: ${customer.mobile || 'N/A'}   |   Address: ${customer.address || 'N/A'}   |   Generated: ${formatDate(new Date().toISOString(), dateFormat)}`,
    14,
    41
  );

  // Summary box
  doc.setFillColor(243, 244, 246);
  doc.roundedRect(14, 46, 182, 18, 2, 2, 'F');
  doc.setTextColor(23, 25, 28);
  doc.setFontSize(8.5);
  doc.text(`Opening Balance: ${pdfMoney(summary.openingBalance)}`, 18, 53);
  doc.text(`Total Purchases: ${pdfMoney(summary.totalPurchases)}`, 72, 53);
  doc.text(`Total Paid: ${pdfMoney(summary.totalPaid)}`, 132, 53);
  doc.setFontSize(10);
  doc.setTextColor(summary.currentOutstanding > 0 ? 220 : 22, summary.currentOutstanding > 0 ? 53 : 131, summary.currentOutstanding > 0 ? 69 : 74);
  doc.text(`Current Outstanding Balance: ${pdfMoney(summary.currentOutstanding)}`, 18, 60);

  autoTable(doc, {
    startY: 69,
    head: [['Date', 'Ref / Code', 'Particulars', 'Purchase (+)', 'Received (-)', 'Balance']],
    body: ledgerRows.map((r) => [
      r.dateLabel,
      r.refCode,
      r.particulars,
      r.debit > 0 ? pdfMoney(r.debit) : '-',
      r.credit > 0 ? pdfMoney(r.credit) : '-',
      pdfMoney(r.runningBalance),
    ]),
    styles: { fontSize: 8, cellPadding: 2.5 },
    headStyles: { fillColor: [23, 25, 28], textColor: [255, 255, 255] },
    columnStyles: {
      3: { halign: 'right' },
      4: { halign: 'right' },
      5: { halign: 'right', fontStyle: 'bold' },
    },
    margin: { left: 14, right: 14 },
  });

  const safeName = (customer.name || 'customer').replace(/[^a-z0-9]+/gi, '_').toLowerCase();
  doc.save(`khata_${safeName}.pdf`);
}

export function exportExpensesPDF({
  business,
  expenses,
  totalAmount,
  filterSummary,
  dateFormat = 'DD/MM/YYYY',
}) {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const businessName = business?.name || 'Mahalakshmi Stone Crusher';

  doc.setFillColor(23, 25, 28);
  doc.rect(0, 0, 297, 22, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(14);
  doc.text(`${businessName} — Expense Report`, 14, 11);
  doc.setFontSize(9);
  doc.setTextColor(220, 220, 220);
  doc.text(`${filterSummary}   |   Total Expenses: ${pdfMoney(totalAmount)}`, 14, 17);

  autoTable(doc, {
    startY: 28,
    head: [['Expense ID', 'Date', 'Category', 'Subcategory / Partner', 'Group', 'Description', 'Mode', 'Vehicle / Machine', 'Amount', 'Remarks']],
    body: expenses.map((e) => [
      e.expense_code,
      formatDate(e.expense_date, dateFormat),
      e.normCategory || e.category,
      [e.normSubcategory || e.subcategory, e.partnerName || e.partner_name].filter(Boolean).join(' / ') || '-',
      e.normGroup === 'NON_OPERATING_DRAWING' || e.expense_group === 'NON_OPERATING_DRAWING'
        ? 'Drawing/Personal'
        : 'Operating',
      e.description,
      e.payment_mode,
      e.assetLabel || '-',
      pdfMoney(e.amount),
      e.remarks || '-',
    ]),
    styles: { fontSize: 7.5, cellPadding: 2.2 },
    headStyles: { fillColor: [23, 25, 28], textColor: [255, 255, 255] },
    columnStyles: { 8: { halign: 'right', fontStyle: 'bold' } },
    margin: { left: 14, right: 14 },
  });

  doc.save(`expenses_report_${new Date().toISOString().slice(0, 10)}.pdf`);
}

export function exportExpensesExcel({ expenses, dateFormat = 'DD/MM/YYYY' }) {
  const rows = expenses.map((e) => ({
    'Expense ID': e.expense_code,
    Date: formatDate(e.expense_date, dateFormat),
    Category: e.normCategory || e.category,
    Subcategory: e.normSubcategory || e.subcategory || '',
    'Partner Name': e.partnerName || e.partner_name || '',
    'Expense Group':
      e.normGroup === 'NON_OPERATING_DRAWING' || e.expense_group === 'NON_OPERATING_DRAWING'
        ? 'Drawing / Personal'
        : 'Crusher Operating',
    Description: e.description,
    'Payment Mode': e.payment_mode,
    'Vehicle / Machine': e.assetLabel || '',
    'Amount (INR)': Number(e.amount),
    Remarks: e.remarks || '',
  }));

  const worksheet = XLSX.utils.json_to_sheet(rows);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Expenses');
  XLSX.writeFile(workbook, `expenses_report_${new Date().toISOString().slice(0, 10)}.xlsx`);
}

export function exportTripsExcel({ trips, dateFormat = 'DD/MM/YYYY' }) {
  const rows = trips.map((t) => ({
    'Trip ID': t.trip_code,
    Date: formatDate(t.trip_date, dateFormat),
    Customer: t.customerName || '',
    'Vehicle Number': t.vehicle_number,
    'Vehicle Type': t.vehicle_type,
    Material: t.material_name,
    'Quantity (CFT)': Number(formatNumber(t.quantity_cft).replace(/,/g, '')),
    'Rate / CFT (INR)': Number(t.rate_per_cft),
    'Total Amount (INR)': Number(t.total_amount),
    'Received (INR)': Number(t.amount_received),
    'Remaining (INR)': Number(t.remaining_balance),
    'Payment Mode': t.payment_mode,
    Remarks: t.remarks || '',
  }));

  const worksheet = XLSX.utils.json_to_sheet(rows);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Trips_Sales');
  XLSX.writeFile(workbook, `trips_sales_${new Date().toISOString().slice(0, 10)}.xlsx`);
}

export function exportWeeklySalaryPDF({
  business,
  weekStart,
  weekEnd,
  records,
  totals,
  dateFormat = 'DD/MM/YYYY',
}) {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const businessName = business?.name || 'Mahalakshmi Stone Crusher';

  doc.setFillColor(23, 25, 28);
  doc.rect(0, 0, 297, 22, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(14);
  doc.text(`${businessName} — Weekly Salary Sheet`, 14, 11);
  doc.setFontSize(9);
  doc.setTextColor(220, 220, 220);
  doc.text(
    `Week: ${formatDate(weekStart, dateFormat)} to ${formatDate(weekEnd, dateFormat)}   |   Total Payable: ${pdfMoney(totals.payable)}   |   Paid: ${pdfMoney(totals.paid)}   |   Pending: ${pdfMoney(totals.pending)}`,
    14,
    17
  );

  autoTable(doc, {
    startY: 28,
    head: [[
      'Employee',
      'Designation',
      'Earned',
      'Prev Pending',
      'Overtime',
      'Advance',
      'Total Payable',
      'Paid',
      'Remaining',
      'Status',
    ]],
    body: records.map((r) => [
      r.employees?.name || 'Employee',
      r.employees?.designation || '',
      pdfMoney(r.salary_earned),
      pdfMoney(r.previous_pending),
      pdfMoney(r.overtime_amount),
      pdfMoney(r.advance_deduction),
      pdfMoney(r.total_payable),
      pdfMoney(r.amount_paid),
      pdfMoney(r.remaining_balance),
      r.payment_status,
    ]),
    styles: { fontSize: 8, cellPadding: 2.5 },
    headStyles: { fillColor: [23, 25, 28], textColor: [255, 255, 255] },
    columnStyles: {
      2: { halign: 'right' },
      3: { halign: 'right' },
      4: { halign: 'right' },
      5: { halign: 'right' },
      6: { halign: 'right', fontStyle: 'bold' },
      7: { halign: 'right' },
      8: { halign: 'right', fontStyle: 'bold' },
    },
    margin: { left: 14, right: 14 },
  });

  doc.save(`weekly_salary_${weekStart}_to_${weekEnd}.pdf`);
}

export function exportEmployeeSalaryStatementPDF({
  business,
  employee,
  records,
  payments,
  dateFormat = 'DD/MM/YYYY',
}) {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const businessName = business?.name || 'Mahalakshmi Stone Crusher';

  doc.setFillColor(23, 25, 28);
  doc.rect(0, 0, 210, 25, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(14);
  doc.text(`${businessName} — Salary Statement`, 14, 11);
  doc.setFontSize(9);
  doc.setTextColor(220, 220, 220);
  doc.text([business?.address, business?.phone].filter(Boolean).join('  |  ') || 'Employee Payroll Ledger', 14, 18);

  doc.setTextColor(23, 25, 28);
  doc.setFontSize(11);
  doc.text(`Employee: ${employee.name} (${employee.designation})`, 14, 34);
  doc.setFontSize(9);
  doc.setTextColor(90, 95, 102);
  doc.text(
    `Type: ${employee.salary_type}   |   Base Rate: ${pdfMoney(employee.base_rate)}   |   Mobile: ${employee.mobile || 'N/A'}`,
    14,
    40
  );

  autoTable(doc, {
    startY: 46,
    head: [['Week Period', 'Earned', 'Prev Pending', 'OT / Adv', 'Payable', 'Paid', 'Remaining', 'Status']],
    body: records.map((r) => [
      `${formatDate(r.week_start, dateFormat)} - ${formatDate(r.week_end, dateFormat)}`,
      pdfMoney(r.salary_earned),
      pdfMoney(r.previous_pending),
      `+${Number(r.overtime_amount)} / -${Number(r.advance_deduction)}`,
      pdfMoney(r.total_payable),
      pdfMoney(r.amount_paid),
      pdfMoney(r.remaining_balance),
      r.payment_status,
    ]),
    styles: { fontSize: 7.5, cellPadding: 2 },
    headStyles: { fillColor: [23, 25, 28], textColor: [255, 255, 255] },
    margin: { left: 14, right: 14 },
  });

  const nextY = (doc.lastAutoTable?.finalY || 90) + 10;
  doc.setFontSize(10);
  doc.setTextColor(23, 25, 28);
  doc.text('Salary Payment Installments', 14, nextY);

  autoTable(doc, {
    startY: nextY + 4,
    head: [['Payment ID', 'Date', 'Mode', 'Ref No', 'Amount', 'Remarks']],
    body:
      payments.length > 0
        ? payments.map((p) => [
            p.payment_code,
            formatDate(p.payment_date, dateFormat),
            p.payment_mode,
            p.reference_number || '-',
            pdfMoney(p.amount),
            p.remarks || '-',
          ])
        : [['-', '-', '-', '-', 'No payments recorded', '-']],
    styles: { fontSize: 8, cellPadding: 2 },
    headStyles: { fillColor: [22, 131, 74], textColor: [255, 255, 255] },
    margin: { left: 14, right: 14 },
  });

  const safeName = (employee.name || 'employee').replace(/[^a-z0-9]+/gi, '_').toLowerCase();
  doc.save(`salary_statement_${safeName}.pdf`);
}

export function exportPaymentHistoryPDF({
  business,
  transactions,
  totals,
  filterSummary,
  dateFormat = 'DD/MM/YYYY',
}) {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const businessName = business?.name || 'Mahalakshmi Stone Crusher';

  doc.setFillColor(23, 25, 28);
  doc.rect(0, 0, 297, 22, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(14);
  doc.text(`${businessName} — Unified Payment History`, 14, 11);
  doc.setFontSize(9);
  doc.setTextColor(220, 220, 220);
  doc.text(
    `${filterSummary}   |   Inflow: ${pdfMoney(totals.inflow)}   |   Outflow: ${pdfMoney(totals.outflow)}   |   Net Cash Flow: ${pdfMoney(totals.net)}`,
    14,
    17
  );

  autoTable(doc, {
    startY: 28,
    head: [['Transaction ID', 'Date', 'Payment Type', 'Flow', 'Party / Details', 'Ref Doc', 'Mode', 'Ref No', 'Amount']],
    body: transactions.map((t) => [
      t.transaction_code,
      formatDate(t.transaction_date, dateFormat),
      t.payment_type,
      t.direction,
      t.party_name,
      t.related_reference || '-',
      t.payment_mode,
      t.reference_number || '-',
      `${t.direction === 'IN' ? '+' : '-'}${pdfMoney(t.amount)}`,
    ]),
    styles: { fontSize: 7.5, cellPadding: 2.2 },
    headStyles: { fillColor: [23, 25, 28], textColor: [255, 255, 255] },
    columnStyles: { 8: { halign: 'right', fontStyle: 'bold' } },
    margin: { left: 14, right: 14 },
  });

  doc.save(`payment_history_${new Date().toISOString().slice(0, 10)}.pdf`);
}

export function exportPaymentHistoryExcel({ transactions, dateFormat = 'DD/MM/YYYY' }) {
  const rows = transactions.map((t) => ({
    'Transaction ID': t.transaction_code,
    Date: formatDate(t.transaction_date, dateFormat),
    'Payment Type': t.payment_type,
    Direction: t.direction,
    'Party / Description': t.party_name,
    'Related Reference': t.related_reference || '',
    'Payment Mode': t.payment_mode,
    'Reference Number': t.reference_number || '',
    'Amount (INR)': Number(t.amount),
    Remarks: t.remarks || '',
  }));

  const worksheet = XLSX.utils.json_to_sheet(rows);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Payment_History');
  XLSX.writeFile(workbook, `payment_history_${new Date().toISOString().slice(0, 10)}.xlsx`);
}

export function exportFinancialReportPDF({
  business,
  reportTitle,
  periodLabel,
  summary,
  operatingBreakdown = [],
  drawingBreakdown = [],
  expenseBreakdown = [],
  dateFormat = 'DD/MM/YYYY',
}) {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const businessName = business?.name || 'Mahalakshmi Stone Crusher';

  doc.setFillColor(23, 25, 28);
  doc.rect(0, 0, 210, 26, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(15);
  doc.text(businessName, 14, 12);
  doc.setFontSize(9);
  doc.setTextColor(220, 220, 220);
  doc.text(`${reportTitle}  |  Period: ${periodLabel}`, 14, 19);

  doc.setTextColor(23, 25, 28);
  doc.setFontSize(11);
  doc.text('Financial Summary (Operating Profit vs. Cash Flow)', 14, 35);
  doc.setFontSize(8.5);
  doc.setTextColor(90, 95, 102);
  doc.text(`Generated: ${formatDate(new Date().toISOString(), dateFormat)}`, 14, 40);

  autoTable(doc, {
    startY: 45,
    head: [['Metric', 'Value']],
    body: [
      ['Total Trips', String(summary.tripCount)],
      ['Total Quantity Sold (CFT)', `${formatNumber(summary.totalCft)} CFT`],
      ['Sales Revenue (Accrued from Trips)', pdfMoney(summary.salesRevenue)],
      ['  - On-Trip Cash/UPI/Bank Received', pdfMoney(summary.onTripCash)],
      ['  - Credit Sales Added to Khata', pdfMoney(summary.creditSales)],
      ['Later Customer Khata Collections (Cash Flow Only)', pdfMoney(summary.khataCollections)],
      ['Total Customer Payments Received (Cash Inflow)', pdfMoney(summary.totalCashReceived)],
      ['Current Total Customer Outstanding (All-Time)', pdfMoney(summary.customerOutstanding)],
      ['Crusher Operating Expenses (Fuel, Repair, Operating, Political, Misc)', pdfMoney(summary.operatingExpenses ?? summary.totalExpenses)],
      ['Salary Expense (Earned in Period)', pdfMoney(summary.salaryExpense)],
      ['Net Crusher Profit (Sales - Operating Expenses - Salary Expense)', pdfMoney(summary.operatingResult)],
      ['Partner Withdrawals (Non-Operating)', pdfMoney(summary.partnerWithdrawals ?? 0)],
      ['Personal Expenses (Non-Operating)', pdfMoney(summary.personalExpenses ?? 0)],
      ['Salary Cash Paid (Payouts in Period)', pdfMoney(summary.salaryPaid)],
      ['Net Period Cash Flow (Inflow - All Outflows)', pdfMoney(summary.netCashFlow)],
      ...(summary.closingCashRemaining !== undefined
        ? [
            ['Actual Cash Remaining in Hand (All-Time Closing)', pdfMoney(summary.closingCashInHand ?? 0)],
            ['Actual Bank / UPI Balance (All-Time Closing)', pdfMoney(summary.closingCashInBank ?? 0)],
            ['Total Actual Cash Remaining (Hand + Bank)', pdfMoney(summary.closingCashRemaining)],
          ]
        : []),
    ],
    styles: { fontSize: 8.2, cellPadding: 2.2 },
    headStyles: { fillColor: [23, 25, 28], textColor: [255, 255, 255] },
    columnStyles: { 1: { halign: 'right', fontStyle: 'bold' } },
    margin: { left: 14, right: 14 },
  });

  const opRows = operatingBreakdown.length > 0 ? operatingBreakdown : expenseBreakdown;
  const opTableBody = [];
  opRows.forEach((row) => {
    opTableBody.push([row.category, String(row.count), pdfMoney(row.amount)]);
    (row.subcategories || []).forEach((sub) => {
      opTableBody.push([`   ↳ ${sub.subcategory}`, String(sub.count), pdfMoney(sub.amount)]);
    });
  });

  const nextY = (doc.lastAutoTable?.finalY || 140) + 8;
  doc.setFontSize(11);
  doc.setTextColor(23, 25, 28);
  doc.text('Crusher Operating Expenses Breakdown', 14, nextY);

  autoTable(doc, {
    startY: nextY + 3,
    head: [['Category / Subcategory', 'Count', 'Total Amount']],
    body: opTableBody,
    styles: { fontSize: 8, cellPadding: 2.2 },
    headStyles: { fillColor: [229, 138, 36], textColor: [255, 255, 255] },
    columnStyles: { 1: { halign: 'right' }, 2: { halign: 'right', fontStyle: 'bold' } },
    margin: { left: 14, right: 14 },
  });

  if (drawingBreakdown.length > 0) {
    const drawBody = [];
    drawingBreakdown.forEach((row) => {
      drawBody.push([row.category, String(row.count), pdfMoney(row.amount)]);
      (row.subcategories || []).forEach((sub) => {
        drawBody.push([`   ↳ ${sub.subcategory}`, String(sub.count), pdfMoney(sub.amount)]);
      });
    });

    const nextY2 = (doc.lastAutoTable?.finalY || 200) + 8;
    doc.setFontSize(11);
    doc.setTextColor(23, 25, 28);
    doc.text('Partner Withdrawals & Personal Expenses (Non-Operating)', 14, nextY2);

    autoTable(doc, {
      startY: nextY2 + 3,
      head: [['Category / Subcategory', 'Count', 'Total Amount']],
      body: drawBody,
      styles: { fontSize: 8, cellPadding: 2.2 },
      headStyles: { fillColor: [107, 33, 168], textColor: [255, 255, 255] },
      columnStyles: { 1: { halign: 'right' }, 2: { halign: 'right', fontStyle: 'bold' } },
      margin: { left: 14, right: 14 },
    });
  }

  doc.save(`financial_report_${new Date().toISOString().slice(0, 10)}.pdf`);
}

export function exportFinancialReportExcel({
  reportTitle,
  periodLabel,
  summary,
  operatingBreakdown = [],
  drawingBreakdown = [],
  expenseBreakdown = [],
}) {
  const summaryRows = [
    { Report: reportTitle, Period: periodLabel, Metric: 'Total Trips', Value: summary.tripCount },
    { Report: reportTitle, Period: periodLabel, Metric: 'Total CFT Sold', Value: summary.totalCft },
    { Report: reportTitle, Period: periodLabel, Metric: 'Sales Revenue (INR)', Value: summary.salesRevenue },
    { Report: reportTitle, Period: periodLabel, Metric: 'On-Trip Cash Received (INR)', Value: summary.onTripCash },
    { Report: reportTitle, Period: periodLabel, Metric: 'Credit Sales (INR)', Value: summary.creditSales },
    { Report: reportTitle, Period: periodLabel, Metric: 'Later Khata Collections (INR)', Value: summary.khataCollections },
    { Report: reportTitle, Period: periodLabel, Metric: 'Total Customer Cash Inflow (INR)', Value: summary.totalCashReceived },
    { Report: reportTitle, Period: periodLabel, Metric: 'Total Customer Outstanding (INR)', Value: summary.customerOutstanding },
    { Report: reportTitle, Period: periodLabel, Metric: 'Crusher Operating Expenses (INR)', Value: summary.operatingExpenses ?? summary.totalExpenses },
    { Report: reportTitle, Period: periodLabel, Metric: 'Salary Expense (INR)', Value: summary.salaryExpense },
    { Report: reportTitle, Period: periodLabel, Metric: 'Net Crusher Profit (INR)', Value: summary.operatingResult },
    { Report: reportTitle, Period: periodLabel, Metric: 'Partner Withdrawals (INR)', Value: summary.partnerWithdrawals ?? 0 },
    { Report: reportTitle, Period: periodLabel, Metric: 'Personal Expenses (INR)', Value: summary.personalExpenses ?? 0 },
    { Report: reportTitle, Period: periodLabel, Metric: 'Salary Paid (INR)', Value: summary.salaryPaid },
    { Report: reportTitle, Period: periodLabel, Metric: 'Net Period Cash Flow (INR)', Value: summary.netCashFlow },
    ...(summary.closingCashRemaining !== undefined
      ? [
          { Report: reportTitle, Period: periodLabel, Metric: 'Actual Cash in Hand Closing (INR)', Value: summary.closingCashInHand ?? 0 },
          { Report: reportTitle, Period: periodLabel, Metric: 'Actual Bank / UPI Closing (INR)', Value: summary.closingCashInBank ?? 0 },
          { Report: reportTitle, Period: periodLabel, Metric: 'Total Actual Cash Remaining (INR)', Value: summary.closingCashRemaining },
        ]
      : []),
  ];

  const allCats = [...operatingBreakdown, ...drawingBreakdown];
  const sourceCats = allCats.length > 0 ? allCats : expenseBreakdown;
  const catRows = [];
  sourceCats.forEach((r) => {
    catRows.push({
      Group: r.expenseGroup === 'NON_OPERATING_DRAWING' ? 'Drawing / Personal' : 'Crusher Operating',
      Category: r.category,
      Subcategory: '(Total)',
      Transactions: r.count,
      'Total Amount (INR)': r.amount,
    });
    (r.subcategories || []).forEach((s) => {
      catRows.push({
        Group: r.expenseGroup === 'NON_OPERATING_DRAWING' ? 'Drawing / Personal' : 'Crusher Operating',
        Category: r.category,
        Subcategory: s.subcategory,
        Transactions: s.count,
        'Total Amount (INR)': s.amount,
      });
    });
  });

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(summaryRows), 'Summary');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(catRows), 'Expense_Categories');
  XLSX.writeFile(wb, `financial_report_${new Date().toISOString().slice(0, 10)}.xlsx`);
}

export function exportSalaryHistoryPDF({
  business,
  payments,
  totalPaid,
  filterSummary,
  dateFormat = 'DD/MM/YYYY',
}) {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const businessName = business?.name || 'Mahalakshmi Stone Crusher';

  doc.setFillColor(23, 25, 28);
  doc.rect(0, 0, 297, 22, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(14);
  doc.text(`${businessName} — Salary Payment History`, 14, 11);
  doc.setFontSize(9);
  doc.setTextColor(220, 220, 220);
  doc.text(`${filterSummary}   |   Total Salary Paid: ${pdfMoney(totalPaid)}`, 14, 17);

  autoTable(doc, {
    startY: 28,
    head: [['Payment ID', 'Date', 'Employee', 'Week Period', 'Mode', 'Ref No', 'Amount', 'Remarks']],
    body: payments.map((p) => [
      p.payment_code,
      formatDate(p.payment_date, dateFormat),
      p.employeeName || '',
      p.weekLabel || '-',
      p.payment_mode,
      p.reference_number || '-',
      pdfMoney(p.amount),
      p.remarks || '-',
    ]),
    styles: { fontSize: 8, cellPadding: 2.5 },
    headStyles: { fillColor: [23, 25, 28], textColor: [255, 255, 255] },
    columnStyles: { 6: { halign: 'right', fontStyle: 'bold' } },
    margin: { left: 14, right: 14 },
  });

  doc.save(`salary_history_${new Date().toISOString().slice(0, 10)}.pdf`);
}
