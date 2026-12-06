import { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  ClipboardList,
  Search,
  ShieldCheck,
  UserPlus,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { supabase } from '../lib/supabase';
import { formatDate } from '../lib/formatters';
import { ROLE_LABELS } from '../lib/roles';

const ASSIGNABLE_ROLES = ['MANAGER', 'ACCOUNTANT', 'OPERATOR'];

export default function UsersPage() {
  const { businessId, user, settings } = useAuth();
  const dateFormat = settings?.date_format || 'DD/MM/YYYY';

  const [activeTab, setActiveTab] = useState('users'); // 'users' | 'audit'
  const [members, setMembers] = useState([]);
  const [auditLogs, setAuditLogs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Invite/Assign by Email
  const [emailInput, setEmailInput] = useState('');
  const [roleInput, setRoleInput] = useState('OPERATOR');
  const [assigning, setAssigning] = useState(false);

  // Audit filters
  const [auditSearch, setAuditSearch] = useState('');
  const [actionFilter, setActionFilter] = useState('');

  const loadData = async () => {
    if (!businessId || !supabase) return;
    setLoading(true);
    setError('');
    try {
      const [memRes, profRes, logRes] = await Promise.all([
        supabase
          .from('business_members')
          .select('*')
          .eq('business_id', businessId)
          .order('created_at', { ascending: true }),
        supabase.from('profiles').select('id, full_name, email, phone'),
        supabase
          .from('audit_logs')
          .select('*')
          .eq('business_id', businessId)
          .order('created_at', { ascending: false })
          .limit(200),
      ]);

      if (memRes.error) throw memRes.error;
      if (logRes.error) throw logRes.error;

      const profMap = new Map((profRes.data || []).map((p) => [p.id, p]));
      setMembers(
        (memRes.data || []).map((m) => ({
          ...m,
          profile: profMap.get(m.user_id) || null,
        }))
      );
      setAuditLogs(logRes.data || []);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [businessId]);

  const handleAssignUser = async (e) => {
    e.preventDefault();
    if (!emailInput.trim()) return;
    setAssigning(true);
    setError('');
    setNotice('');
    try {
      const { error: rpcErr } = await supabase.rpc('assign_business_member_by_email', {
        p_business_id: businessId,
        p_email: emailInput.trim(),
        p_role: roleInput,
      });
      if (rpcErr) throw rpcErr;
      setNotice(`Assigned ${ROLE_LABELS[roleInput]} access to ${emailInput.trim()}.`);
      setEmailInput('');
      await loadData();
    } catch (err) {
      setError(err.message);
    } finally {
      setAssigning(false);
    }
  };

  const handleUpdateMember = async (member, nextRole, nextActive) => {
    setError('');
    setNotice('');
    try {
      const { error: rpcErr } = await supabase.rpc('manage_business_member', {
        p_business_id: businessId,
        p_member_id: member.id,
        p_role: nextRole,
        p_is_active: nextActive,
      });
      if (rpcErr) throw rpcErr;
      setNotice('Staff permissions updated and recorded in Audit Log.');
      await loadData();
    } catch (err) {
      setError(err.message);
    }
  };

  const filteredLogs = useMemo(() => {
    const q = auditSearch.trim().toLowerCase();
    return auditLogs.filter((l) => {
      if (actionFilter && l.action !== actionFilter) return false;
      if (q) {
        const hay = `${l.summary} ${l.table_name} ${l.action} ${l.actor_role || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [auditLogs, auditSearch, actionFilter]);

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl sm:text-2xl font-bold text-[#17191C]">User Management &amp; Audit Logs</h1>
        <p className="text-sm text-gray-600">
          Owner-only control over staff access roles and full financial activity audit history.
        </p>
      </div>

      {error && (
        <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-sm text-[#DC3545]">
          {error}
        </div>
      )}
      {notice && (
        <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-sm text-[#16834A] flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {/* Tabs */}
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => setActiveTab('users')}
          className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-lg text-sm font-semibold cursor-pointer ${
            activeTab === 'users'
              ? 'bg-[#17191C] text-white'
              : 'bg-white border border-gray-200 text-gray-700 hover:bg-gray-50'
          }`}
        >
          <ShieldCheck className="w-4 h-4 text-[#E58A24]" />
          Staff &amp; Roles ({members.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('audit')}
          className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-lg text-sm font-semibold cursor-pointer ${
            activeTab === 'audit'
              ? 'bg-[#17191C] text-white'
              : 'bg-white border border-gray-200 text-gray-700 hover:bg-gray-50'
          }`}
        >
          <ClipboardList className="w-4 h-4 text-[#E58A24]" />
          Audit Logs ({auditLogs.length})
        </button>
      </div>

      {activeTab === 'users' ? (
        <div className="space-y-5">
          {/* Assign Staff Card */}
          <div className="bg-white rounded-2xl border border-gray-200 p-5 shadow-xs space-y-4">
            <div className="flex items-start gap-3 p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
              <UserPlus className="w-4 h-4 text-[#E58A24] shrink-0 mt-0.5" />
              <div>
                <p className="font-bold">How to Add a New Staff Member (2 Simple Steps):</p>
                <p className="mt-0.5">
                  1. Ask your Manager, Accountant, or Operator to open the app&apos;s Login page and click{' '}
                  <strong>Register Staff</strong> using their email address.
                  <br />
                  2. Enter their email below, choose their role, and click <strong>Assign Role</strong>.
                  Only one Owner exists per business—staff cannot promote themselves.
                </p>
              </div>
            </div>

            <form onSubmit={handleAssignUser} className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <input
                type="email"
                required
                value={emailInput}
                onChange={(e) => setEmailInput(e.target.value)}
                placeholder="staff.email@example.com"
                className="sm:col-span-2 px-3.5 py-2.5 rounded-lg border border-gray-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#E58A24]"
              />
              <select
                value={roleInput}
                onChange={(e) => setRoleInput(e.target.value)}
                className="px-3.5 py-2.5 rounded-lg border border-gray-300 bg-white text-sm"
              >
                {ASSIGNABLE_ROLES.map((r) => (
                  <option key={r} value={r}>
                    {ROLE_LABELS[r]}
                  </option>
                ))}
              </select>
              <button
                type="submit"
                disabled={assigning}
                className="py-2.5 px-4 rounded-lg bg-[#E58A24] hover:bg-[#CF7816] text-white text-sm font-semibold cursor-pointer disabled:opacity-60"
              >
                {assigning ? 'Assigning...' : 'Assign Role'}
              </button>
            </form>
          </div>

          {/* Role Reference */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <div className="bg-white rounded-xl border border-gray-200 p-3.5">
              <p className="font-bold text-[#17191C]">OWNER</p>
              <p className="text-gray-600 mt-1">Full access, settings, user management, reversals &amp; audit logs.</p>
            </div>
            <div className="bg-white rounded-xl border border-gray-200 p-3.5">
              <p className="font-bold text-[#17191C]">MANAGER</p>
              <p className="text-gray-600 mt-1">Manage sales, trips, expenses, machinery &amp; permitted reports.</p>
            </div>
            <div className="bg-white rounded-xl border border-gray-200 p-3.5">
              <p className="font-bold text-[#17191C]">ACCOUNTANT</p>
              <p className="text-gray-600 mt-1">Customer Khata, record payments, employee salaries &amp; financial reports.</p>
            </div>
            <div className="bg-white rounded-xl border border-gray-200 p-3.5">
              <p className="font-bold text-[#17191C]">OPERATOR</p>
              <p className="text-gray-600 mt-1">Add daily trips and view only permitted trip records.</p>
            </div>
          </div>

          {/* Staff Table */}
          <div className="bg-white rounded-2xl border border-gray-200 overflow-hidden shadow-xs">
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-[#17191C] text-white text-xs uppercase">
                  <tr>
                    <th className="py-3 px-4">Name &amp; Email</th>
                    <th className="py-3 px-4">Mobile</th>
                    <th className="py-3 px-4">Role</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4">Added</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {loading ? (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-gray-500">
                        Loading staff accounts...
                      </td>
                    </tr>
                  ) : (
                    members.map((m) => {
                      const isSelfOwner = m.user_id === user?.id || m.role === 'OWNER';
                      return (
                        <tr key={m.id} className="hover:bg-gray-50">
                          <td className="py-3 px-4">
                            <p className="font-bold text-[#17191C]">
                              {m.profile?.full_name || 'Staff Member'}
                            </p>
                            <p className="text-xs text-gray-500">{m.profile?.email || m.user_id}</p>
                          </td>
                          <td className="py-3 px-4 text-gray-600">{m.profile?.phone || '—'}</td>
                          <td className="py-3 px-4">
                            {isSelfOwner ? (
                              <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-[#17191C] text-white">
                                Owner (Locked)
                              </span>
                            ) : (
                              <select
                                value={m.role}
                                onChange={(e) => handleUpdateMember(m, e.target.value, m.is_active)}
                                className="px-2.5 py-1.5 rounded-lg border border-gray-300 bg-white text-xs font-semibold"
                              >
                                {ASSIGNABLE_ROLES.map((r) => (
                                  <option key={r} value={r}>
                                    {ROLE_LABELS[r]}
                                  </option>
                                ))}
                              </select>
                            )}
                          </td>
                          <td className="py-3 px-4">
                            <span
                              className={`inline-flex px-2.5 py-0.5 rounded-full text-xs font-semibold ${
                                m.is_active
                                  ? 'bg-emerald-50 text-[#16834A]'
                                  : 'bg-red-50 text-[#DC3545]'
                              }`}
                            >
                              {m.is_active ? 'Active' : 'Disabled'}
                            </span>
                          </td>
                          <td className="py-3 px-4 text-gray-600 whitespace-nowrap">
                            {formatDate(m.created_at, dateFormat)}
                          </td>
                          <td className="py-3 px-4 text-right">
                            {!isSelfOwner && (
                              <button
                                type="button"
                                onClick={() => handleUpdateMember(m, m.role, !m.is_active)}
                                className={`text-xs font-semibold hover:underline cursor-pointer ${
                                  m.is_active ? 'text-[#DC3545]' : 'text-[#16834A]'
                                }`}
                              >
                                {m.is_active ? 'Disable Access' : 'Enable Access'}
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : (
        /* Audit Logs Tab */
        <div className="space-y-4">
          <div className="bg-white rounded-2xl border border-gray-200 p-4 grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="relative sm:col-span-2">
              <Search className="w-4 h-4 text-gray-400 absolute left-3 top-3" />
              <input
                type="text"
                value={auditSearch}
                onChange={(e) => setAuditSearch(e.target.value)}
                placeholder="Search audit summary, table, or role..."
                className="w-full pl-9 pr-3 py-2 rounded-lg border border-gray-300 text-sm"
              />
            </div>
            <select
              value={actionFilter}
              onChange={(e) => setActionFilter(e.target.value)}
              className="px-3 py-2 rounded-lg border border-gray-300 bg-white text-sm"
            >
              <option value="">All Actions</option>
              <option value="INSERT">INSERT</option>
              <option value="UPDATE">UPDATE</option>
              <option value="REVERSE">REVERSE</option>
              <option value="ROLE_CHANGE">ROLE_CHANGE</option>
              <option value="BUSINESS_INIT">BUSINESS_INIT</option>
            </select>
          </div>

          <div className="bg-white rounded-2xl border border-gray-200 overflow-hidden shadow-xs">
            <div className="overflow-x-auto">
              <table className="w-full text-xs sm:text-sm text-left">
                <thead className="bg-[#17191C] text-white text-xs uppercase">
                  <tr>
                    <th className="py-3 px-4">Date &amp; Time</th>
                    <th className="py-3 px-4">Role</th>
                    <th className="py-3 px-4">Action</th>
                    <th className="py-3 px-4">Module / Table</th>
                    <th className="py-3 px-4">Summary</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {filteredLogs.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-8 text-center text-gray-500">
                        No audit log entries match your filter.
                      </td>
                    </tr>
                  ) : (
                    filteredLogs.map((log) => (
                      <tr key={log.id} className="hover:bg-gray-50">
                        <td className="py-3 px-4 whitespace-nowrap text-gray-600">
                          {new Date(log.created_at).toLocaleString('en-IN')}
                        </td>
                        <td className="py-3 px-4 font-semibold text-[#17191C]">
                          {log.actor_role || 'SYSTEM'}
                        </td>
                        <td className="py-3 px-4">
                          <span
                            className={`inline-flex px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                              log.action === 'REVERSE'
                                ? 'bg-red-50 text-[#DC3545]'
                                : log.action === 'UPDATE' || log.action === 'ROLE_CHANGE'
                                ? 'bg-amber-50 text-[#E58A24]'
                                : 'bg-emerald-50 text-[#16834A]'
                            }`}
                          >
                            {log.action}
                          </span>
                        </td>
                        <td className="py-3 px-4 font-mono text-xs text-gray-600">
                          {log.table_name}
                        </td>
                        <td className="py-3 px-4 text-[#17191C]">{log.summary}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
