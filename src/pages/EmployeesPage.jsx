import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  BookOpen,
  CalendarDays,
  Download,
  Edit3,
  Plus,
  Search,
  UserCheck,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { supabase } from '../lib/supabase';
import { formatDate, formatINR, todayISO } from '../lib/formatters';
import { fromPaise, toPaise } from '../lib/money';
import { exportEmployeeSalaryStatementPDF } from '../lib/exports';

export default function EmployeesPage() {
  const { business, businessId, settings } = useAuth();
  const { showError, showSuccess } = useToast();
  const dateFormat = settings?.date_format || 'DD/MM/YYYY';

  const [employees, setEmployees] = useState([]);
  const [salaryRecords, setSalaryRecords] = useState([]);
  const [salaryPayments, setSalaryPayments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [search, setSearch] = useState('');
  const [showInactive, setShowInactive] = useState(false);

  // Add/Edit Modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editingEmp, setEditingEmp] = useState(null);
  const [form, setForm] = useState({
    name: '',
    mobile: '',
    designation: 'Crusher Operator',
    salary_type: 'Weekly salary',
    base_rate: '',
    joining_date: todayISO(),
    is_active: true,
    notes: '',
  });
  const [saving, setSaving] = useState(false);
  const [modalError, setModalError] = useState('');

  // Individual Employee Salary Ledger Modal
  const [ledgerEmp, setLedgerEmp] = useState(null);

  const loadEmployees = async () => {
    if (!businessId || !supabase) return;
    setLoading(true);
    setError('');
    try {
      const [empRes, recRes, payRes] = await Promise.all([
        supabase
          .from('employees')
          .select('*')
          .eq('business_id', businessId)
          .order('name', { ascending: true }),
        supabase
          .from('salary_records')
          .select('*')
          .eq('business_id', businessId)
          .eq('is_reversed', false)
          .order('week_start', { ascending: false }),
        supabase
          .from('salary_payments')
          .select('*')
          .eq('business_id', businessId)
          .eq('is_reversed', false)
          .order('payment_date', { ascending: false }),
      ]);

      if (empRes.error) throw empRes.error;
      if (recRes.error) throw recRes.error;
      if (payRes.error) throw payRes.error;

      setEmployees(empRes.data || []);
      setSalaryRecords(recRes.data || []);
      setSalaryPayments(payRes.data || []);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadEmployees();
  }, [businessId]);

  const latestPendingByEmp = useMemo(() => {
    const map = new Map();
    // salaryRecords sorted week_start DESC; first entry per employee is their latest week's remaining_balance
    salaryRecords.forEach((r) => {
      if (!map.has(r.employee_id)) {
        map.set(r.employee_id, Number(r.remaining_balance || 0));
      }
    });
    return map;
  }, [salaryRecords]);

  const filteredEmployees = useMemo(() => {
    const q = search.trim().toLowerCase();
    return employees.filter((e) => {
      if (!showInactive && !e.is_active) return false;
      if (q) {
        const hay = `${e.name} ${e.mobile || ''} ${e.designation}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [employees, search, showInactive]);

  const totalPendingAll = useMemo(
    () =>
      fromPaise(
        employees.reduce((sum, e) => sum + toPaise(latestPendingByEmp.get(e.id) || 0), 0)
      ),
    [employees, latestPendingByEmp]
  );

  const openAdd = () => {
    setEditingEmp(null);
    setModalError('');
    setForm({
      name: '',
      mobile: '',
      designation: 'Crusher Operator',
      salary_type: 'Weekly salary',
      base_rate: '',
      joining_date: todayISO(),
      is_active: true,
      notes: '',
    });
    setModalOpen(true);
  };

  const openEdit = (e) => {
    setEditingEmp(e);
    setModalError('');
    setForm({
      name: e.name,
      mobile: e.mobile || '',
      designation: e.designation,
      salary_type: e.salary_type,
      base_rate: String(e.base_rate),
      joining_date: e.joining_date || todayISO(),
      is_active: Boolean(e.is_active),
      notes: e.notes || '',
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
        designation: form.designation.trim(),
        salary_type: form.salary_type,
        base_rate: Math.max(0, Number(form.base_rate || 0)),
        joining_date: form.joining_date,
        is_active: form.is_active,
        notes: form.notes.trim() || null,
      };

      if (editingEmp) {
        const { error: err } = await supabase
          .from('employees')
          .update(payload)
          .eq('id', editingEmp.id)
          .eq('business_id', businessId);
        if (err) throw err;
        showSuccess('Employee updated successfully.');
      } else {
        const { error: err } = await supabase
          .from('employees')
          .insert({ ...payload, business_id: businessId });
        if (err) throw err;
        showSuccess('Employee added successfully.');
      }
      setModalOpen(false);
      await loadEmployees();
    } catch (err) {
      const msg = err?.message || 'Failed to save employee.';
      setModalError(msg);
      setError(msg);
      showError(msg);
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (emp) => {
    setError('');
    const { error: err } = await supabase
      .from('employees')
      .update({ is_active: !emp.is_active })
      .eq('id', emp.id)
      .eq('business_id', businessId);
    if (err) setError(err.message);
    else loadEmployees();
  };

  const ledgerRecords = useMemo(
    () => (ledgerEmp ? salaryRecords.filter((r) => r.employee_id === ledgerEmp.id) : []),
    [ledgerEmp, salaryRecords]
  );

  const ledgerPayments = useMemo(
    () => (ledgerEmp ? salaryPayments.filter((p) => p.employee_id === ledgerEmp.id) : []),
    [ledgerEmp, salaryPayments]
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-[#17191C]">Employees</h1>
          <p className="text-sm text-gray-600">
            Manage crusher staff, wage types, and view individual salary ledgers.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link
            to="/salaries/weekly"
            className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-lg border border-gray-300 bg-white hover:bg-gray-50 text-xs sm:text-sm font-semibold text-[#17191C]"
          >
            <CalendarDays className="w-4 h-4 text-[#E58A24]" /> Weekly Salary Sheet
          </Link>
          <button
            type="button"
            onClick={openAdd}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-lg bg-[#E58A24] hover:bg-[#CF7816] text-white text-xs sm:text-sm font-semibold cursor-pointer"
          >
            <Plus className="w-4 h-4" /> Add Employee
          </button>
        </div>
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
            <span>Active Workers</span>
            <UserCheck className="w-4 h-4 text-[#E58A24]" />
          </div>
          <p className="text-2xl font-bold text-[#17191C] mt-1 tabular-nums">
            {employees.filter((e) => e.is_active).length}
          </p>
        </div>
        <div className="bg-white rounded-xl border border-gray-200 p-4">
          <p className="text-xs text-gray-500">Total Staff Records</p>
          <p className="text-2xl font-bold text-[#17191C] mt-1 tabular-nums">{employees.length}</p>
        </div>
        <div className="bg-white rounded-xl border border-gray-200 p-4">
          <p className="text-xs text-gray-500">Current Unpaid Salary Liability</p>
          <p
            className={`text-2xl font-bold mt-1 tabular-nums ${
              totalPendingAll > 0 ? 'text-[#DC3545]' : 'text-[#16834A]'
            }`}
          >
            {formatINR(totalPendingAll)}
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
            placeholder="Search employee name, mobile, or designation..."
            className="w-full pl-9 pr-3 py-2 rounded-lg border border-gray-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#E58A24]"
          />
        </div>
        <label className="inline-flex items-center gap-2 text-sm text-gray-600 cursor-pointer">
          <input
            type="checkbox"
            checked={showInactive}
            onChange={(e) => setShowInactive(e.target.checked)}
            className="rounded border-gray-300 text-[#E58A24]"
          />
          Show Inactive Workers
        </label>
      </div>

      {/* Employee Table */}
      <div className="bg-white rounded-2xl border border-gray-200 overflow-hidden shadow-xs">
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="bg-[#17191C] text-white text-xs uppercase">
              <tr>
                <th className="py-3 px-4">Employee</th>
                <th className="py-3 px-4">Designation</th>
                <th className="py-3 px-4">Salary Type</th>
                <th className="py-3 px-4 text-right">Base Rate</th>
                <th className="py-3 px-4">Joined</th>
                <th className="py-3 px-4 text-right">Latest Pending</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {loading ? (
                <tr>
                  <td colSpan={8} className="py-8 text-center text-gray-500">
                    Loading employees...
                  </td>
                </tr>
              ) : filteredEmployees.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-8 text-center text-gray-500">
                    No employees found. Click “Add Employee” to get started.
                  </td>
                </tr>
              ) : (
                filteredEmployees.map((emp) => {
                  const pending = latestPendingByEmp.get(emp.id) || 0;
                  return (
                    <tr key={emp.id} className="hover:bg-gray-50">
                      <td className="py-3 px-4">
                        <p className="font-bold text-[#17191C]">{emp.name}</p>
                        <p className="text-xs text-gray-500">{emp.mobile || 'No mobile'}</p>
                      </td>
                      <td className="py-3 px-4 text-gray-700">{emp.designation}</td>
                      <td className="py-3 px-4 text-gray-600">{emp.salary_type}</td>
                      <td className="py-3 px-4 text-right font-semibold tabular-nums">
                        {formatINR(emp.base_rate)}
                        <span className="text-[11px] font-normal text-gray-400">
                          {emp.salary_type === 'Daily wage' ? '/day' : '/wk'}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-gray-600 whitespace-nowrap">
                        {formatDate(emp.joining_date, dateFormat)}
                      </td>
                      <td
                        className={`py-3 px-4 text-right font-bold tabular-nums ${
                          pending > 0 ? 'text-[#DC3545]' : 'text-[#16834A]'
                        }`}
                      >
                        {formatINR(pending)}
                      </td>
                      <td className="py-3 px-4">
                        <span
                          className={`inline-flex px-2.5 py-0.5 rounded-full text-xs font-semibold ${
                            emp.is_active
                              ? 'bg-emerald-50 text-[#16834A]'
                              : 'bg-gray-100 text-gray-500'
                          }`}
                        >
                          {emp.is_active ? 'Active' : 'Inactive'}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setLedgerEmp(emp)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#17191C] hover:bg-black text-white text-xs font-semibold cursor-pointer"
                          >
                            <BookOpen className="w-3.5 h-3.5" /> Ledger
                          </button>
                          <button
                            type="button"
                            onClick={() => openEdit(emp)}
                            title="Edit Employee"
                            className="p-1.5 rounded-lg text-gray-500 hover:bg-amber-50 hover:text-[#E58A24] cursor-pointer"
                          >
                            <Edit3 className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleToggleActive(emp)}
                            className="text-xs font-semibold text-gray-600 hover:underline cursor-pointer"
                          >
                            {emp.is_active ? 'Deactivate' : 'Activate'}
                          </button>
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

      {/* Add/Edit Employee Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white rounded-2xl shadow-xl overflow-hidden">
            <div className="bg-[#17191C] text-white px-5 py-4 flex items-center justify-between">
              <h3 className="font-bold">
                {editingEmp ? `Edit ${editingEmp.name}` : 'Add New Employee'}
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
                <label className="block font-medium text-gray-700 mb-1">Employee Name *</label>
                <input
                  type="text"
                  required
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  className="w-full px-3.5 py-2.5 rounded-lg border border-gray-300"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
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
                  <label className="block font-medium text-gray-700 mb-1">Designation *</label>
                  <input
                    type="text"
                    required
                    value={form.designation}
                    onChange={(e) => setForm({ ...form, designation: e.target.value })}
                    placeholder="Operator / Helper / Driver"
                    className="w-full px-3.5 py-2.5 rounded-lg border border-gray-300"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-gray-700 mb-1">Salary Type *</label>
                  <select
                    value={form.salary_type}
                    onChange={(e) => setForm({ ...form, salary_type: e.target.value })}
                    className="w-full px-3.5 py-2.5 rounded-lg border border-gray-300 bg-white"
                  >
                    <option value="Weekly salary">Weekly salary</option>
                    <option value="Daily wage">Daily wage</option>
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-gray-700 mb-1">
                    {form.salary_type === 'Daily wage' ? 'Daily Rate (₹) *' : 'Weekly Salary (₹) *'}
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    required
                    value={form.base_rate}
                    onChange={(e) => setForm({ ...form, base_rate: e.target.value })}
                    className="w-full px-3.5 py-2.5 rounded-lg border border-gray-300 tabular-nums"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-gray-700 mb-1">Joining Date *</label>
                  <input
                    type="date"
                    required
                    value={form.joining_date}
                    onChange={(e) => setForm({ ...form, joining_date: e.target.value })}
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
              </div>
              <div className="flex gap-2 pt-2">
                <button
                  type="submit"
                  disabled={saving}
                  className="flex-1 py-2.5 rounded-lg bg-[#E58A24] hover:bg-[#CF7816] text-white font-semibold cursor-pointer"
                >
                  {saving ? 'Saving...' : 'Save Employee'}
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

      {/* Individual Employee Salary Ledger Modal */}
      {ledgerEmp && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4 overflow-y-auto">
          <div className="w-full max-w-4xl bg-white rounded-2xl shadow-xl overflow-hidden my-8">
            <div className="bg-[#17191C] text-white px-6 py-4 flex items-center justify-between gap-3">
              <div>
                <h3 className="font-bold text-lg">{ledgerEmp.name} — Salary Ledger</h3>
                <p className="text-xs text-gray-300">
                  {ledgerEmp.designation} · {ledgerEmp.salary_type} ({formatINR(ledgerEmp.base_rate)})
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    exportEmployeeSalaryStatementPDF({
                      business,
                      employee: ledgerEmp,
                      records: ledgerRecords,
                      payments: ledgerPayments,
                      dateFormat,
                    })
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#E58A24] hover:bg-[#CF7816] text-white text-xs font-semibold cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" /> Statement PDF
                </button>
                <button type="button" onClick={() => setLedgerEmp(null)} className="cursor-pointer p-1">
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="p-6 space-y-6 max-h-[75vh] overflow-y-auto">
              <div>
                <h4 className="text-sm font-bold text-[#17191C] mb-2">Weekly Calculations &amp; Carry-Forward</h4>
                <div className="overflow-x-auto border border-gray-200 rounded-xl">
                  <table className="w-full text-xs sm:text-sm text-left">
                    <thead className="bg-gray-50 text-xs uppercase text-gray-600 border-b border-gray-200">
                      <tr>
                        <th className="py-2.5 px-3">Week</th>
                        <th className="py-2.5 px-3 text-right">Earned</th>
                        <th className="py-2.5 px-3 text-right">Prev Pending</th>
                        <th className="py-2.5 px-3 text-right">OT / Adv</th>
                        <th className="py-2.5 px-3 text-right">Total Payable</th>
                        <th className="py-2.5 px-3 text-right">Paid</th>
                        <th className="py-2.5 px-3 text-right">Remaining</th>
                        <th className="py-2.5 px-3">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                      {ledgerRecords.length === 0 ? (
                        <tr>
                          <td colSpan={8} className="py-6 text-center text-gray-500">
                            No weekly salary sheets generated for this employee yet.
                          </td>
                        </tr>
                      ) : (
                        ledgerRecords.map((r) => (
                          <tr key={r.id}>
                            <td className="py-2.5 px-3 whitespace-nowrap font-medium">
                              {formatDate(r.week_start, dateFormat)} – {formatDate(r.week_end, dateFormat)}
                            </td>
                            <td className="py-2.5 px-3 text-right tabular-nums">{formatINR(r.salary_earned)}</td>
                            <td className="py-2.5 px-3 text-right tabular-nums text-[#E58A24]">
                              {formatINR(r.previous_pending)}
                            </td>
                            <td className="py-2.5 px-3 text-right tabular-nums text-xs text-gray-600">
                              +{formatINR(r.overtime_amount)} / -{formatINR(r.advance_deduction)}
                            </td>
                            <td className="py-2.5 px-3 text-right font-semibold tabular-nums">
                              {formatINR(r.total_payable)}
                            </td>
                            <td className="py-2.5 px-3 text-right tabular-nums text-[#16834A]">
                              {formatINR(r.amount_paid)}
                            </td>
                            <td
                              className={`py-2.5 px-3 text-right font-bold tabular-nums ${
                                Number(r.remaining_balance) > 0 ? 'text-[#DC3545]' : 'text-[#16834A]'
                              }`}
                            >
                              {formatINR(r.remaining_balance)}
                            </td>
                            <td className="py-2.5 px-3">
                              <span
                                className={`inline-flex px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                                  r.payment_status === 'Paid'
                                    ? 'bg-emerald-50 text-[#16834A]'
                                    : r.payment_status === 'Partially Paid'
                                    ? 'bg-amber-50 text-[#E58A24]'
                                    : 'bg-red-50 text-[#DC3545]'
                                }`}
                              >
                                {r.payment_status}
                              </span>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              <div>
                <h4 className="text-sm font-bold text-[#17191C] mb-2">Recorded Salary Installments</h4>
                <div className="overflow-x-auto border border-gray-200 rounded-xl">
                  <table className="w-full text-xs sm:text-sm text-left">
                    <thead className="bg-gray-50 text-xs uppercase text-gray-600 border-b border-gray-200">
                      <tr>
                        <th className="py-2.5 px-3">Payment ID</th>
                        <th className="py-2.5 px-3">Date</th>
                        <th className="py-2.5 px-3">Mode</th>
                        <th className="py-2.5 px-3">Ref No</th>
                        <th className="py-2.5 px-3 text-right">Amount</th>
                        <th className="py-2.5 px-3">Remarks</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                      {ledgerPayments.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="py-5 text-center text-gray-500">
                            No salary payments recorded yet.
                          </td>
                        </tr>
                      ) : (
                        ledgerPayments.map((p) => (
                          <tr key={p.id}>
                            <td className="py-2.5 px-3 font-mono text-xs">{p.payment_code}</td>
                            <td className="py-2.5 px-3">{formatDate(p.payment_date, dateFormat)}</td>
                            <td className="py-2.5 px-3">{p.payment_mode}</td>
                            <td className="py-2.5 px-3">{p.reference_number || '—'}</td>
                            <td className="py-2.5 px-3 text-right font-semibold text-[#16834A] tabular-nums">
                              {formatINR(p.amount)}
                            </td>
                            <td className="py-2.5 px-3 text-gray-600">{p.remarks || '—'}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
