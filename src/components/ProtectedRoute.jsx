import { useState } from 'react';
import { Navigate } from 'react-router-dom';
import { Building2, Clock, LogOut, RefreshCw, ShieldAlert } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { supabase } from '../lib/supabase';
import { canAccessRoute, getDefaultHomeRoute, ROLE_LABELS } from '../lib/roles';
import SetupRequiredPage from '../pages/SetupRequiredPage';

function OwnerInitializeCard() {
  const { profile, refreshWorkspace, signOut } = useAuth();
  const [businessName, setBusinessName] = useState('Mahalakshmi Stone Crusher');
  const [ownerName, setOwnerName] = useState(profile?.full_name || '');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [salaryStartDay, setSalaryStartDay] = useState(1);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const handleInitialize = async (e) => {
    e.preventDefault();
    setError('');
    setSaving(true);
    try {
      const { error: rpcErr } = await supabase.rpc('initialize_owner_business', {
        p_business_name: businessName,
        p_owner_name: ownerName,
        p_phone: phone,
        p_address: address,
        p_weekly_salary_start_day: Number(salaryStartDay),
      });
      if (rpcErr) throw rpcErr;
      await refreshWorkspace();
    } catch (err) {
      setError(err?.message || 'Could not initialize business.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F3F4F6] flex items-center justify-center p-4">
      <div className="w-full max-w-lg bg-white rounded-2xl shadow-lg border border-gray-200 overflow-hidden">
        <div className="bg-[#17191C] text-white px-6 py-5 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#E58A24] flex items-center justify-center">
              <Building2 className="w-5 h-5 text-white" />
            </div>
            <div>
              <h1 className="text-lg font-bold">Initial Business Setup</h1>
              <p className="text-xs text-gray-300">First registered user becomes the Business Owner</p>
            </div>
          </div>
          <button
            type="button"
            onClick={signOut}
            className="text-xs text-gray-300 hover:text-white flex items-center gap-1 cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" /> Sign Out
          </button>
        </div>

        <form onSubmit={handleInitialize} className="p-6 space-y-4">
          {error && (
            <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-[#DC3545]">
              {error}
            </div>
          )}

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">
              Stone Crusher Business Name *
            </label>
            <input
              type="text"
              required
              value={businessName}
              onChange={(e) => setBusinessName(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-lg border border-gray-300 focus:outline-none focus:ring-2 focus:ring-[#E58A24]"
              placeholder="e.g. Mahalakshmi Stone Crusher"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Owner Full Name</label>
              <input
                type="text"
                value={ownerName}
                onChange={(e) => setOwnerName(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-lg border border-gray-300 focus:outline-none focus:ring-2 focus:ring-[#E58A24]"
                placeholder="Your name"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Mobile Number</label>
              <input
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-lg border border-gray-300 focus:outline-none focus:ring-2 focus:ring-[#E58A24]"
                placeholder="10-digit mobile"
              />
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Crusher Site Address</label>
            <input
              type="text"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-lg border border-gray-300 focus:outline-none focus:ring-2 focus:ring-[#E58A24]"
              placeholder="Village / Highway / District"
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">
              Weekly Salary Period Starts On
            </label>
            <select
              value={salaryStartDay}
              onChange={(e) => setSalaryStartDay(Number(e.target.value))}
              className="w-full px-3.5 py-2.5 rounded-lg border border-gray-300 bg-white focus:outline-none focus:ring-2 focus:ring-[#E58A24]"
            >
              <option value={1}>Monday (Mon – Sun)</option>
              <option value={0}>Sunday (Sun – Sat)</option>
              <option value={6}>Saturday (Sat – Fri)</option>
            </select>
          </div>

          <button
            type="submit"
            disabled={saving}
            className="w-full py-3 px-4 rounded-lg bg-[#E58A24] hover:bg-[#CF7816] text-white font-semibold transition-colors disabled:opacity-60 cursor-pointer"
          >
            {saving ? 'Creating Business Workspace...' : 'Complete Owner Setup & Open Dashboard'}
          </button>
        </form>
      </div>
    </div>
  );
}

function PendingApprovalCard() {
  const { user, refreshWorkspace, signOut } = useAuth();
  return (
    <div className="min-h-screen bg-[#F3F4F6] flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-white rounded-2xl shadow-lg border border-gray-200 p-6 text-center space-y-4">
        <div className="w-14 h-14 mx-auto rounded-2xl bg-amber-50 border border-amber-200 flex items-center justify-center text-[#E58A24]">
          <Clock className="w-7 h-7" />
        </div>
        <h1 className="text-xl font-bold text-[#17191C]">Waiting for Owner Approval</h1>
        <p className="text-sm text-gray-600 leading-relaxed">
          Your login account (<span className="font-semibold text-[#17191C]">{user?.email}</span>) is
          ready, but the Business Owner has not assigned your role yet.
        </p>
        <div className="bg-gray-50 rounded-xl p-3.5 text-xs text-gray-600 text-left border border-gray-200">
          Please ask the <strong>Owner</strong> to open <strong>User Management</strong>, enter your
          email address above, and assign your role (Manager, Accountant, or Operator).
        </div>
        <div className="flex gap-3 pt-2">
          <button
            type="button"
            onClick={refreshWorkspace}
            className="flex-1 inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg bg-[#E58A24] hover:bg-[#CF7816] text-white text-sm font-semibold cursor-pointer"
          >
            <RefreshCw className="w-4 h-4" /> Check Again
          </button>
          <button
            type="button"
            onClick={signOut}
            className="inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg border border-gray-300 bg-white hover:bg-gray-50 text-gray-700 text-sm font-semibold cursor-pointer"
          >
            <LogOut className="w-4 h-4" /> Sign Out
          </button>
        </div>
      </div>
    </div>
  );
}

export default function ProtectedRoute({ allowedRoles, redirectOperatorFromHome = false, children }) {
  const {
    isConfigured,
    session,
    membership,
    role,
    businessInitialized,
    loading,
    workspaceError,
    refreshWorkspace,
  } = useAuth();

  if (!isConfigured || workspaceError) {
    return <SetupRequiredPage errorMessage={workspaceError} onRetry={refreshWorkspace} />;
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-[#F3F4F6] flex flex-col items-center justify-center gap-3 p-4">
        <div className="w-10 h-10 rounded-xl bg-[#17191C] flex items-center justify-center">
          <div className="w-5 h-5 border-2 border-[#E58A24] border-t-transparent rounded-full animate-spin" />
        </div>
        <p className="text-sm font-medium text-gray-600">Loading CrusherOps workspace...</p>
      </div>
    );
  }

  if (!session) {
    return <Navigate to="/login" replace />;
  }

  if (!businessInitialized) {
    return <OwnerInitializeCard />;
  }

  if (!membership) {
    return <PendingApprovalCard />;
  }

  if (redirectOperatorFromHome && role === 'OPERATOR') {
    return <Navigate to={getDefaultHomeRoute(role)} replace />;
  }

  if (!canAccessRoute(role, allowedRoles)) {
    return (
      <div className="bg-white rounded-2xl border border-gray-200 p-8 text-center max-w-lg mx-auto mt-8 space-y-3">
        <div className="w-12 h-12 mx-auto rounded-xl bg-red-50 text-[#DC3545] flex items-center justify-center">
          <ShieldAlert className="w-6 h-6" />
        </div>
        <h2 className="text-lg font-bold text-[#17191C]">Access Restricted</h2>
        <p className="text-sm text-gray-600">
          Your current role (<strong>{ROLE_LABELS[role] || role}</strong>) does not have permission to view this page.
        </p>
      </div>
    );
  }

  return children;
}
