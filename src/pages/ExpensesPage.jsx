import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Download,
  Edit3,
  Eye,
  FileText,
  PlusCircle,
  RotateCcw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { supabase } from '../lib/supabase';
import { formatDate, formatINR, todayISO } from '../lib/formatters';
import { fromPaise, toPaise } from '../lib/money';
import { exportExpensesExcel, exportExpensesPDF } from '../lib/exports';
import {
  EXPENSE_CATEGORIES_CONFIG,
  EXPENSE_GROUPS,
  getAllSubcategoryOptions,
  getCategoryConfig,
  getSubcategoriesForCategory,
  normalizeExpenseRecord,
} from '../lib/expenseCategories';

function startOfWeekISO(weekStartDay = 1) {
  const d = new Date();
  const diff = (d.getDay() - weekStartDay + 7) % 7;
  d.setDate(d.getDate() - diff);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

export default function ExpensesPage() {
  const { business, businessId, role, settings } = useAuth();
  const { showError, showSuccess } = useToast();
  const dateFormat = settings?.date_format || 'DD/MM/YYYY';
  const weekStartDay = settings?.weekly_salary_start_day ?? 1;
  const isOwner = role === 'OWNER';

  const [expenses, setExpenses] = useState([]);
  const [machinery, setMachinery] = useState([]);
  const [vehicles, setVehicles] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Filters
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [subcategoryFilter, setSubcategoryFilter] = useState('');
  const [assetFilter, setAssetFilter] = useState(''); // '' | 'none' | 'm:<id>' | 'v:<id>'
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');

  // Modals
  const [editItem, setEditItem] = useState(null);
  const [editForm, setEditForm] = useState(null);
  const [savingEdit, setSavingEdit] = useState(false);

  const [deleteItem, setDeleteItem] = useState(null);
  const [deleteReason, setDeleteReason] = useState('');
  const [deleting, setDeleting] = useState(false);

  const loadExpenses = async () => {
    if (!businessId || !supabase) return;
    setLoading(true);
    setError('');
    try {
      const [expRes, mRes, vRes] = await Promise.all([
        supabase
          .from('expenses')
          .select('*, machinery(name, asset_type), vehicles(vehicle_number, vehicle_type)')
          .eq('business_id', businessId)
          .eq('is_reversed', false)
          .order('expense_date', { ascending: false })
          .order('created_at', { ascending: false }),
        supabase
          .from('machinery')
          .select('id, name, asset_type')
          .eq('business_id', businessId)
          .order('name', { ascending: true }),
        supabase
          .from('vehicles')
          .select('id, vehicle_number, vehicle_type')
          .eq('business_id', businessId)
          .order('vehicle_number', { ascending: true }),
      ]);

      if (expRes.error) throw expRes.error;
      setExpenses(
        (expRes.data || []).map((e) => {
          const norm = normalizeExpenseRecord(e);
          return {
            ...e,
            normCategory: norm.category,
            normSubcategory: norm.subcategory,
            partnerName: norm.partnerName,
            normGroup: norm.expenseGroup,
            assetLabel: e.machinery
              ? `${e.machinery.name} (${e.machinery.asset_type})`
              : e.vehicles
              ? `${e.vehicles.vehicle_number} (${e.vehicles.vehicle_type})`
              : '',
          };
        })
      );
      setMachinery(mRes.data || []);
      setVehicles(vRes.data || []);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadExpenses();
  }, [businessId]);

  const subcategoryOptions = useMemo(() => {
    if (categoryFilter) return getSubcategoriesForCategory(categoryFilter);
    return getAllSubcategoryOptions();
  }, [categoryFilter]);

  const periodTotals = useMemo(() => {
    const today = todayISO();
    const weekStart = startOfWeekISO(weekStartDay);
    const monthStart = `${today.slice(0, 7)}-01`;

    let daily = 0;
    let weekly = 0;
    let monthly = 0;

    expenses.forEach((e) => {
      const p = toPaise(e.amount);
      if (e.expense_date === today) daily += p;
      if (e.expense_date >= weekStart && e.expense_date <= today) weekly += p;
      if (e.expense_date >= monthStart && e.expense_date <= today) monthly += p;
    });

    return {
      daily: fromPaise(daily),
      weekly: fromPaise(weekly),
      monthly: fromPaise(monthly),
    };
  }, [expenses, weekStartDay]);

  const filteredExpenses = useMemo(() => {
    const q = search.trim().toLowerCase();
    return expenses.filter((e) => {
      if (categoryFilter && e.normCategory !== categoryFilter) return false;
      if (subcategoryFilter && e.normSubcategory !== subcategoryFilter) return false;
      if (assetFilter === 'none' && (e.machinery_id || e.vehicle_id)) return false;
      if (assetFilter.startsWith('m:') && e.machinery_id !== assetFilter.slice(2)) return false;
      if (assetFilter.startsWith('v:') && e.vehicle_id !== assetFilter.slice(2)) return false;
      if (fromDate && e.expense_date < fromDate) return false;
      if (toDate && e.expense_date > toDate) return false;
      if (q) {
        const hay = `${e.expense_code} ${e.description} ${e.normCategory} ${e.normSubcategory} ${e.partnerName || ''} ${e.assetLabel} ${e.remarks || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [expenses, search, categoryFilter, subcategoryFilter, assetFilter, fromDate, toDate]);

  const filteredTotal = useMemo(
    () => fromPaise(filteredExpenses.reduce((sum, e) => sum + toPaise(e.amount), 0)),
    [filteredExpenses]
  );

  // Summary cards: Diesel, Petrol, Partner Withdrawals, Political, Personal (across filtered view)
  const categorySummaryCards = useMemo(() => {
    let diesel = 0;
    let petrol = 0;
    let partner = 0;
    let political = 0;
    let personal = 0;

    filteredExpenses.forEach((e) => {
      const p = toPaise(e.amount);
      if (e.normCategory === 'Diesel / Petrol') {
        if (e.normSubcategory === 'Petrol') petrol += p;
        else diesel += p;
      } else if (e.normCategory === 'Partner Withdrawal') {
        partner += p;
      } else if (e.normCategory === 'Political') {
        political += p;
      } else if (e.normCategory === 'Personal') {
        personal += p;
      }
    });

    return {
      diesel: fromPaise(diesel),
      petrol: fromPaise(petrol),
      partner: fromPaise(partner),
      political: fromPaise(political),
      personal: fromPaise(personal),
    };
  }, [filteredExpenses]);

  const handleViewReceipt = async (receiptPath) => {
    setError('');
    try {
      const { data, error: signErr } = await supabase.storage
        .from('business-receipts')
        .createSignedUrl(receiptPath, 120);
      if (signErr) throw signErr;
      window.open(data.signedUrl, '_blank', 'noopener,noreferrer');
    } catch (err) {
      setError(err?.message || 'Unable to generate secure receipt link.');
    }
  };

  const openEditModal = (exp) => {
    const cfg = getCategoryConfig(exp.normCategory);
    setEditItem(exp);
    setEditForm({
      expense_date: exp.expense_date,
      category: exp.normCategory,
      subcategory: exp.normSubcategory || cfg.defaultSubcategory,
      partner_name: exp.partnerName || '',
      description: exp.description,
      amount: String(exp.amount),
      payment_mode: exp.payment_mode,
      asset_ref: exp.machinery_id
        ? `m:${exp.machinery_id}`
        : exp.vehicle_id
        ? `v:${exp.vehicle_id}`
        : '',
      remarks: exp.remarks || '',
    });
  };

  const handleEditCategoryChange = (nextCat) => {
    const cfg = getCategoryConfig(nextCat);
    const nextSub = cfg.defaultSubcategory;
    setEditForm((prev) => ({
      ...prev,
      category: nextCat,
      subcategory: nextSub,
      partner_name:
        nextCat === 'Partner Withdrawal' ? (nextSub === 'Custom Partner' ? '' : nextSub) : '',
      asset_ref: cfg.assetMode === 'none' ? '' : prev.asset_ref,
    }));
  };

  const handleSaveEdit = async (e) => {
    e.preventDefault();
    const cfg = getCategoryConfig(editForm.category);
    if (cfg.assetMode === 'required' && !editForm.asset_ref) {
      showError('Please select a specific Vehicle or Machine for Diesel / Petrol fuel.');
      return;
    }
    if (editForm.category === 'Partner Withdrawal' && !editForm.partner_name.trim()) {
      showError('Please enter the Partner Name.');
      return;
    }

    setSavingEdit(true);
    setError('');
    try {
      let machineryId = null;
      let vehicleId = null;
      if (editForm.asset_ref.startsWith('m:')) machineryId = editForm.asset_ref.slice(2);
      if (editForm.asset_ref.startsWith('v:')) vehicleId = editForm.asset_ref.slice(2);

      const partnerNameToSave =
        editForm.category === 'Partner Withdrawal'
          ? editForm.partner_name.trim() || editForm.subcategory
          : null;

      const { error: rpcErr } = await supabase.rpc('update_expense', {
        p_business_id: businessId,
        p_expense_id: editItem.id,
        p_expense_date: editForm.expense_date,
        p_category: editForm.category,
        p_description: editForm.description.trim(),
        p_amount: Number(editForm.amount),
        p_payment_mode: editForm.payment_mode,
        p_machinery_id: machineryId,
        p_vehicle_id: vehicleId,
        p_receipt_path: null,
        p_remarks: editForm.remarks.trim() || null,
        p_subcategory: editForm.subcategory || null,
        p_partner_name: partnerNameToSave,
        p_expense_group: cfg.expenseGroup,
      });
      if (rpcErr) throw rpcErr;
      setEditItem(null);
      showSuccess('Expense updated.');
      await loadExpenses();
    } catch (err) {
      setError(err.message);
      showError(err.message);
    } finally {
      setSavingEdit(false);
    }
  };

  const handleReverseExpense = async (e) => {
    e.preventDefault();
    if (!deleteReason.trim()) return;
    setDeleting(true);
    setError('');
    try {
      const { error: rpcErr } = await supabase.rpc('reverse_financial_transaction', {
        p_business_id: businessId,
        p_table_name: 'expenses',
        p_record_id: deleteItem.id,
        p_reason: deleteReason.trim(),
      });
      if (rpcErr) throw rpcErr;
      setDeleteItem(null);
      setDeleteReason('');
      showSuccess('Expense reversed and logged.');
      await loadExpenses();
    } catch (err) {
      setError(err.message);
      showError(err.message);
    } finally {
      setDeleting(false);
    }
  };

  const clearFilters = () => {
    setSearch('');
    setCategoryFilter('');
    setSubcategoryFilter('');
    setAssetFilter('');
    setFromDate('');
    setToDate('');
  };

  const hasActiveFilters = Boolean(
    search || categoryFilter || subcategoryFilter || assetFilter || fromDate || toDate
  );

  const filterSummary = `Category: ${categoryFilter || 'All'} | Subcategory: ${
    subcategoryFilter || 'All'
  } | From: ${fromDate || 'Start'} | To: ${toDate || 'Today'}`;

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-[#17191C]">Daily Expenses</h1>
          <p className="text-sm text-gray-600">
            Filter by category, subcategory, and vehicle/crusher — track operating costs separately from drawings.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={filteredExpenses.length === 0}
            onClick={() =>
              exportExpensesPDF({
                business,
                expenses: filteredExpenses,
                totalAmount: filteredTotal,
                filterSummary,
                dateFormat,
              })
            }
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-gray-300 bg-white hover:bg-gray-50 text-xs sm:text-sm font-semibold text-[#17191C] cursor-pointer disabled:opacity-50"
          >
            <FileText className="w-4 h-4" /> PDF
          </button>
          <button
            type="button"
            disabled={filteredExpenses.length === 0}
            onClick={() => exportExpensesExcel({ expenses: filteredExpenses, dateFormat })}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-gray-300 bg-white hover:bg-gray-50 text-xs sm:text-sm font-semibold text-[#17191C] cursor-pointer disabled:opacity-50"
          >
            <Download className="w-4 h-4" /> Excel
          </button>
          <Link
            to="/expenses/new"
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#E58A24] hover:bg-[#CF7816] text-white text-xs sm:text-sm font-semibold"
          >
            <PlusCircle className="w-4 h-4" /> Add Expense
          </Link>
        </div>
      </div>

      {error && (
        <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-sm text-[#DC3545]">
          {error}
        </div>
      )}

      {/* Daily / Weekly / Monthly Totals */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white rounded-xl border border-gray-200 p-4">
          <p className="text-xs text-gray-500">Today&apos;s Outflows</p>
          <p className="text-xl font-bold text-[#17191C] tabular-nums mt-1">
            {formatINR(periodTotals.daily)}
          </p>
        </div>
        <div className="bg-white rounded-xl border border-gray-200 p-4">
          <p className="text-xs text-gray-500">This Week&apos;s Outflows</p>
          <p className="text-xl font-bold text-[#17191C] tabular-nums mt-1">
            {formatINR(periodTotals.weekly)}
          </p>
        </div>
        <div className="bg-white rounded-xl border border-gray-200 p-4">
          <p className="text-xs text-gray-500">This Month&apos;s Outflows</p>
          <p className="text-xl font-bold text-[#17191C] tabular-nums mt-1">
            {formatINR(periodTotals.monthly)}
          </p>
        </div>
        <div className="bg-white rounded-xl border border-gray-200 p-4">
          <p className="text-xs text-gray-500">Filtered Total ({filteredExpenses.length})</p>
          <p className="text-xl font-bold text-[#E58A24] tabular-nums mt-1">
            {formatINR(filteredTotal)}
          </p>
        </div>
      </div>

      {/* Category Summary Strip: Diesel, Petrol, Partner Withdrawals, Political, Personal */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        <div className="bg-amber-50/70 rounded-xl border border-amber-200 p-3.5">
          <p className="text-xs font-medium text-amber-800">Diesel (Fuel)</p>
          <p className="text-lg font-bold text-[#17191C] tabular-nums mt-0.5">
            {formatINR(categorySummaryCards.diesel)}
          </p>
        </div>
        <div className="bg-yellow-50/70 rounded-xl border border-yellow-200 p-3.5">
          <p className="text-xs font-medium text-yellow-800">Petrol (Fuel)</p>
          <p className="text-lg font-bold text-[#17191C] tabular-nums mt-0.5">
            {formatINR(categorySummaryCards.petrol)}
          </p>
        </div>
        <div className="bg-purple-50/70 rounded-xl border border-purple-200 p-3.5">
          <p className="text-xs font-medium text-purple-800">Partner Withdrawals</p>
          <p className="text-lg font-bold text-purple-900 tabular-nums mt-0.5">
            {formatINR(categorySummaryCards.partner)}
          </p>
        </div>
        <div className="bg-orange-50/70 rounded-xl border border-orange-200 p-3.5">
          <p className="text-xs font-medium text-orange-800">Political</p>
          <p className="text-lg font-bold text-[#17191C] tabular-nums mt-0.5">
            {formatINR(categorySummaryCards.political)}
          </p>
        </div>
        <div className="bg-pink-50/70 rounded-xl border border-pink-200 p-3.5 col-span-2 sm:col-span-1">
          <p className="text-xs font-medium text-pink-800">Personal</p>
          <p className="text-lg font-bold text-pink-900 tabular-nums mt-0.5">
            {formatINR(categorySummaryCards.personal)}
          </p>
        </div>
      </div>

      {/* Filters */}
      <div className="bg-white rounded-2xl border border-gray-200 p-4 space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
          <div className="relative lg:col-span-2">
            <Search className="w-4 h-4 text-gray-400 absolute left-3 top-3" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search description, partner, ID, vehicle..."
              className="w-full pl-9 pr-3 py-2 rounded-lg border border-gray-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#E58A24]"
            />
          </div>
          <select
            value={categoryFilter}
            onChange={(e) => {
              setCategoryFilter(e.target.value);
              setSubcategoryFilter('');
            }}
            className="px-3 py-2 rounded-lg border border-gray-300 bg-white text-sm"
          >
            <option value="">All Categories</option>
            {EXPENSE_CATEGORIES_CONFIG.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </select>
          <select
            value={subcategoryFilter}
            onChange={(e) => setSubcategoryFilter(e.target.value)}
            className="px-3 py-2 rounded-lg border border-gray-300 bg-white text-sm"
          >
            <option value="">All Subcategories</option>
            {subcategoryOptions.map((sub) => (
              <option key={sub} value={sub}>
                {sub}
              </option>
            ))}
          </select>
          <select
            value={assetFilter}
            onChange={(e) => setAssetFilter(e.target.value)}
            className="px-3 py-2 rounded-lg border border-gray-300 bg-white text-sm lg:col-span-2"
          >
            <option value="">All Vehicles &amp; Crushers</option>
            <option value="none">General / Not Linked to Vehicle</option>
            {machinery.length > 0 && (
              <optgroup label="Machinery & Plant Assets">
                {machinery.map((m) => (
                  <option key={m.id} value={`m:${m.id}`}>
                    {m.name} ({m.asset_type})
                  </option>
                ))}
              </optgroup>
            )}
            {vehicles.length > 0 && (
              <optgroup label="Registered Vehicles">
                {vehicles.map((v) => (
                  <option key={v.id} value={`v:${v.id}`}>
                    {v.vehicle_number} ({v.vehicle_type})
                  </option>
                ))}
              </optgroup>
            )}
          </select>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="text-xs text-gray-500">From:</span>
            <input
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="px-3 py-1.5 rounded-lg border border-gray-300 text-sm"
            />
            <span className="text-xs text-gray-500">To:</span>
            <input
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="px-3 py-1.5 rounded-lg border border-gray-300 text-sm"
            />
          </div>
          {hasActiveFilters && (
            <button
              type="button"
              onClick={clearFilters}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-gray-100 hover:bg-gray-200 text-xs font-semibold text-gray-700 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" /> Clear Filters
            </button>
          )}
        </div>
      </div>

      {/* Expense Table */}
      <div className="bg-white rounded-2xl border border-gray-200 overflow-hidden shadow-xs">
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="bg-[#17191C] text-white text-xs uppercase">
              <tr>
                <th className="py-3 px-4">Date &amp; ID</th>
                <th className="py-3 px-4">Category &amp; Subcategory</th>
                <th className="py-3 px-4">Description &amp; Vehicle / Partner</th>
                <th className="py-3 px-4">Mode</th>
                <th className="py-3 px-4 text-right">Amount</th>
                <th className="py-3 px-4 text-center">Receipt</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {loading ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-gray-500">
                    Loading expenses...
                  </td>
                </tr>
              ) : filteredExpenses.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-gray-500">
                    No expenses found for the selected filters.
                  </td>
                </tr>
              ) : (
                filteredExpenses.map((e) => {
                  const cfg = getCategoryConfig(e.normCategory);
                  const isDrawing = e.normGroup === EXPENSE_GROUPS.NON_OPERATING_DRAWING;
                  return (
                    <tr key={e.id} className="hover:bg-gray-50">
                      <td className="py-3 px-4 whitespace-nowrap">
                        <p className="font-semibold text-[#17191C]">
                          {formatDate(e.expense_date, dateFormat)}
                        </p>
                        <p className="text-[11px] text-gray-500 font-mono">{e.expense_code}</p>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="flex flex-col items-start gap-1">
                          <span className={`px-2.5 py-0.5 rounded-full text-xs font-semibold ${cfg.badgeClass}`}>
                            {e.normCategory}
                          </span>
                          <div className="flex items-center gap-1.5">
                            <span className="text-xs font-medium text-gray-700">
                              {e.normSubcategory}
                            </span>
                            {isDrawing && (
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-purple-100 text-purple-800 font-semibold">
                                Cash Flow Only
                              </span>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        <p className="font-medium text-[#17191C]">{e.description}</p>
                        {(e.assetLabel || e.partnerName || e.remarks) && (
                          <p className="text-xs text-gray-500">
                            {[
                              e.assetLabel,
                              e.partnerName ? `Partner: ${e.partnerName}` : '',
                              e.remarks,
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </p>
                        )}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap text-gray-600">{e.payment_mode}</td>
                      <td className="py-3 px-4 text-right font-bold text-[#DC3545] tabular-nums whitespace-nowrap">
                        {formatINR(e.amount)}
                      </td>
                      <td className="py-3 px-4 text-center">
                        {e.receipt_path ? (
                          <button
                            type="button"
                            onClick={() => handleViewReceipt(e.receipt_path)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-50 text-[#E58A24] hover:bg-amber-100 text-xs font-semibold cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" /> View
                          </button>
                        ) : (
                          <span className="text-xs text-gray-400">—</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openEditModal(e)}
                            title="Edit Expense"
                            className="p-1.5 rounded-lg text-gray-500 hover:bg-amber-50 hover:text-[#E58A24] cursor-pointer"
                          >
                            <Edit3 className="w-4 h-4" />
                          </button>
                          {isOwner && (
                            <button
                              type="button"
                              onClick={() => setDeleteItem(e)}
                              title="Delete / Reverse Expense (Owner)"
                              className="p-1.5 rounded-lg text-gray-500 hover:bg-red-50 hover:text-[#DC3545] cursor-pointer"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Edit Expense Modal */}
      {editItem && editForm && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white rounded-2xl shadow-xl overflow-hidden">
            <div className="bg-[#17191C] text-white px-5 py-4 flex items-center justify-between">
              <h3 className="font-bold">Edit Expense ({editItem.expense_code})</h3>
              <button type="button" onClick={() => setEditItem(null)} className="cursor-pointer">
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
                    value={editForm.expense_date}
                    onChange={(e) => setEditForm({ ...editForm, expense_date: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-gray-300"
                  />
                </div>
                <div>
                  <label className="block font-medium text-gray-700 mb-1">Category</label>
                  <select
                    value={editForm.category}
                    onChange={(e) => handleEditCategoryChange(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-gray-300 bg-white"
                  >
                    {EXPENSE_CATEGORIES_CONFIG.map((c) => (
                      <option key={c.value} value={c.value}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-gray-700 mb-1">Subcategory</label>
                  <select
                    value={editForm.subcategory}
                    onChange={(e) => {
                      const sub = e.target.value;
                      setEditForm((prev) => ({
                        ...prev,
                        subcategory: sub,
                        partner_name:
                          prev.category === 'Partner Withdrawal'
                            ? sub === 'Custom Partner'
                              ? ''
                              : sub
                            : prev.partner_name,
                      }));
                    }}
                    className="w-full px-3 py-2 rounded-lg border border-gray-300 bg-white"
                  >
                    {getSubcategoriesForCategory(editForm.category).map((sub) => (
                      <option key={sub} value={sub}>
                        {sub}
                      </option>
                    ))}
                  </select>
                </div>

                {editForm.category === 'Partner Withdrawal' && (
                  <div>
                    <label className="block font-medium text-gray-700 mb-1">Partner Name</label>
                    <input
                      type="text"
                      required={editForm.subcategory === 'Custom Partner'}
                      value={editForm.partner_name}
                      onChange={(e) => setEditForm({ ...editForm, partner_name: e.target.value })}
                      className="w-full px-3 py-2 rounded-lg border border-gray-300"
                    />
                  </div>
                )}
              </div>

              {getCategoryConfig(editForm.category).assetMode !== 'none' && (
                <div>
                  <label className="block font-medium text-gray-700 mb-1">
                    Vehicle / Machine{' '}
                    {getCategoryConfig(editForm.category).assetMode === 'required' ? '*' : ''}
                  </label>
                  <select
                    required={getCategoryConfig(editForm.category).assetMode === 'required'}
                    value={editForm.asset_ref}
                    onChange={(e) => setEditForm({ ...editForm, asset_ref: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-gray-300 bg-white"
                  >
                    <option value="">
                      {getCategoryConfig(editForm.category).assetMode === 'required'
                        ? '— Select Vehicle or Machine —'
                        : 'General / None'}
                    </option>
                    {machinery.map((m) => (
                      <option key={m.id} value={`m:${m.id}`}>
                        {m.name} ({m.asset_type})
                      </option>
                    ))}
                    {vehicles.map((v) => (
                      <option key={v.id} value={`v:${v.id}`}>
                        {v.vehicle_number} ({v.vehicle_type})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label className="block font-medium text-gray-700 mb-1">Description</label>
                <input
                  type="text"
                  required
                  value={editForm.description}
                  onChange={(e) => setEditForm({ ...editForm, description: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-gray-300"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-gray-700 mb-1">Amount (₹)</label>
                  <input
                    type="number"
                    min="0.01"
                    step="0.01"
                    required
                    value={editForm.amount}
                    onChange={(e) => setEditForm({ ...editForm, amount: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-gray-300"
                  />
                </div>
                <div>
                  <label className="block font-medium text-gray-700 mb-1">Mode</label>
                  <select
                    value={editForm.payment_mode}
                    onChange={(e) => setEditForm({ ...editForm, payment_mode: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-gray-300 bg-white"
                  >
                    <option value="Cash">Cash</option>
                    <option value="UPI">UPI</option>
                    <option value="Bank transfer">Bank transfer</option>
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
                  {savingEdit ? 'Saving...' : 'Save Changes'}
                </button>
                <button
                  type="button"
                  onClick={() => setEditItem(null)}
                  className="px-4 py-2.5 rounded-lg border border-gray-300 font-semibold text-gray-700 cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Owner Delete/Reversal Modal */}
      {deleteItem && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white rounded-2xl shadow-xl overflow-hidden">
            <div className="bg-[#DC3545] text-white px-5 py-4 flex items-center justify-between">
              <h3 className="font-bold">Delete Expense ({deleteItem.expense_code})</h3>
              <button type="button" onClick={() => setDeleteItem(null)} className="cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleReverseExpense} className="p-5 space-y-4 text-sm">
              <p className="text-gray-600">
                Only the Owner can remove expenses. This reverses the financial entry and records a
                permanent note in the Audit Log.
              </p>
              <div>
                <label className="block font-medium text-gray-700 mb-1">Reason for Deletion *</label>
                <input
                  type="text"
                  required
                  value={deleteReason}
                  onChange={(e) => setDeleteReason(e.target.value)}
                  placeholder="e.g. Entered twice by mistake"
                  className="w-full px-3.5 py-2.5 rounded-lg border border-gray-300"
                />
              </div>
              <div className="flex gap-2">
                <button
                  type="submit"
                  disabled={deleting}
                  className="flex-1 py-2.5 rounded-lg bg-[#DC3545] hover:bg-red-700 text-white font-semibold cursor-pointer"
                >
                  {deleting ? 'Removing...' : 'Confirm Delete'}
                </button>
                <button
                  type="button"
                  onClick={() => setDeleteItem(null)}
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
