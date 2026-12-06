import { useState } from 'react';
import { Navigate } from 'react-router-dom';
import { Building2, Eye, EyeOff, KeyRound, Lock, Mail, UserPlus } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { supabase } from '../lib/supabase';
import SetupRequiredPage from './SetupRequiredPage';

export default function LoginPage() {
  const { isConfigured, session, businessInitialized, loading, workspaceError, refreshWorkspace } =
    useAuth();

  const [mode, setMode] = useState('signin'); // 'signin' | 'owner_setup' | 'staff_register' | 'forgot'
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [businessName, setBusinessName] = useState('Mahalakshmi Stone Crusher');
  const [phone, setPhone] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  if (!isConfigured || workspaceError) {
    return <SetupRequiredPage errorMessage={workspaceError} onRetry={refreshWorkspace} />;
  }

  if (!loading && session) {
    return <Navigate to="/" replace />;
  }

  const handleSignIn = async (e) => {
    e.preventDefault();
    setError('');
    setNotice('');
    setSubmitting(true);
    try {
      const { error: signInErr } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      });
      if (signInErr) throw signInErr;
    } catch (err) {
      setError(err?.message || 'Sign in failed. Please check your email and password.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleOwnerSetup = async (e) => {
    e.preventDefault();
    setError('');
    setNotice('');
    setSubmitting(true);
    try {
      const { data: signUpData, error: signUpErr } = await supabase.auth.signUp({
        email: email.trim(),
        password,
        options: {
          data: {
            full_name: fullName.trim(),
            phone: phone.trim(),
          },
        },
      });
      if (signUpErr) throw signUpErr;

      if (signUpData.session) {
        const { error: rpcErr } = await supabase.rpc('initialize_owner_business', {
          p_business_name: businessName.trim(),
          p_owner_name: fullName.trim(),
          p_phone: phone.trim(),
        });
        if (rpcErr) throw rpcErr;
        await refreshWorkspace();
      } else {
        setNotice(
          'Owner account created! Please check your email inbox to confirm your email, then return here and Sign In to complete your business setup.'
        );
        setMode('signin');
      }
    } catch (err) {
      setError(err?.message || 'Could not create Owner account.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleStaffRegister = async (e) => {
    e.preventDefault();
    setError('');
    setNotice('');
    setSubmitting(true);
    try {
      const { data, error: signUpErr } = await supabase.auth.signUp({
        email: email.trim(),
        password,
        options: {
          data: {
            full_name: fullName.trim(),
            phone: phone.trim(),
          },
        },
      });
      if (signUpErr) throw signUpErr;

      if (data.session) {
        await refreshWorkspace();
      } else {
        setNotice(
          'Staff account created! Confirm your email if prompted, then ask the Business Owner to assign your role in User Management.'
        );
        setMode('signin');
      }
    } catch (err) {
      setError(err?.message || 'Could not register staff account.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleForgotPassword = async (e) => {
    e.preventDefault();
    setError('');
    setNotice('');
    setSubmitting(true);
    try {
      const { error: resetErr } = await supabase.auth.resetPasswordForEmail(email.trim(), {
        redirectTo: window.location.origin,
      });
      if (resetErr) throw resetErr;
      setNotice('Password reset link sent! Please check your email inbox.');
    } catch (err) {
      setError(err?.message || 'Failed to send password reset email.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#17191C] flex flex-col justify-center items-center p-4">
      <div className="w-full max-w-md bg-white rounded-2xl shadow-2xl overflow-hidden border border-gray-200">
        <div className="bg-[#17191C] text-white px-6 py-6 border-b border-white/10 text-center">
          <div className="w-12 h-12 mx-auto rounded-xl bg-[#E58A24] flex items-center justify-center font-extrabold text-lg text-white mb-3 shadow-md">
            CO
          </div>
          <h1 className="text-xl font-bold tracking-tight">Mahalakshmi Stone Crusher</h1>
          <p className="text-xs text-gray-400 mt-1">Crusher Operations, Khata, Payroll &amp; Accounts</p>
        </div>

        {/* Mode Tabs */}
        <div className="flex border-b border-gray-200 bg-gray-50 text-xs sm:text-sm font-semibold">
          <button
            type="button"
            onClick={() => {
              setMode('signin');
              setError('');
            }}
            className={`flex-1 py-3 text-center transition-colors cursor-pointer ${
              mode === 'signin'
                ? 'bg-white text-[#E58A24] border-b-2 border-[#E58A24]'
                : 'text-gray-600 hover:text-[#17191C]'
            }`}
          >
            Sign In
          </button>

          {!businessInitialized ? (
            <button
              type="button"
              onClick={() => {
                setMode('owner_setup');
                setError('');
              }}
              className={`flex-1 py-3 text-center transition-colors cursor-pointer ${
                mode === 'owner_setup'
                  ? 'bg-white text-[#E58A24] border-b-2 border-[#E58A24]'
                  : 'text-gray-600 hover:text-[#17191C]'
              }`}
            >
              First-Time Owner Setup
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                setMode('staff_register');
                setError('');
              }}
              className={`flex-1 py-3 text-center transition-colors cursor-pointer ${
                mode === 'staff_register'
                  ? 'bg-white text-[#E58A24] border-b-2 border-[#E58A24]'
                  : 'text-gray-600 hover:text-[#17191C]'
              }`}
            >
              Register Staff
            </button>
          )}
        </div>

        <div className="p-6 space-y-4">
          {error && (
            <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-[#DC3545]">
              {error}
            </div>
          )}
          {notice && (
            <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-sm text-[#16834A]">
              {notice}
            </div>
          )}

          {mode === 'signin' && (
            <form onSubmit={handleSignIn} className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Email Address</label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-gray-400 absolute left-3.5 top-3" />
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="owner@example.com"
                    className="w-full pl-10 pr-3.5 py-2.5 rounded-lg border border-gray-300 focus:outline-none focus:ring-2 focus:ring-[#E58A24]"
                  />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-sm font-medium text-gray-700">Password</label>
                  <button
                    type="button"
                    onClick={() => {
                      setMode('forgot');
                      setError('');
                      setNotice('');
                    }}
                    className="text-xs font-medium text-[#E58A24] hover:underline cursor-pointer"
                  >
                    Forgot password?
                  </button>
                </div>
                <div className="relative">
                  <Lock className="w-4 h-4 text-gray-400 absolute left-3.5 top-3" />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter password"
                    className="w-full pl-10 pr-10 py-2.5 rounded-lg border border-gray-300 focus:outline-none focus:ring-2 focus:ring-[#E58A24]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    className="absolute right-3 top-2.5 text-gray-400 hover:text-gray-600 cursor-pointer"
                    aria-label="Toggle password visibility"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full py-2.5 px-4 rounded-lg bg-[#E58A24] hover:bg-[#CF7816] text-white font-semibold transition-colors disabled:opacity-60 cursor-pointer"
              >
                {submitting ? 'Signing In...' : 'Sign In'}
              </button>
            </form>
          )}

          {mode === 'owner_setup' && !businessInitialized && (
            <form onSubmit={handleOwnerSetup} className="space-y-3.5">
              <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900 flex gap-2">
                <Building2 className="w-4 h-4 text-[#E58A24] shrink-0 mt-0.5" />
                <span>
                  This one-time screen registers the <strong>Business Owner</strong> and locks owner
                  self-assignment permanently afterward.
                </span>
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Business Name *</label>
                <input
                  type="text"
                  required
                  value={businessName}
                  onChange={(e) => setBusinessName(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-lg border border-gray-300 focus:outline-none focus:ring-2 focus:ring-[#E58A24]"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Owner Name *</label>
                  <input
                    type="text"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Full name"
                    className="w-full px-3.5 py-2 rounded-lg border border-gray-300 focus:outline-none focus:ring-2 focus:ring-[#E58A24]"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Mobile</label>
                  <input
                    type="tel"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="10-digit mobile"
                    className="w-full px-3.5 py-2 rounded-lg border border-gray-300 focus:outline-none focus:ring-2 focus:ring-[#E58A24]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Owner Email *</label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="owner@example.com"
                  className="w-full px-3.5 py-2 rounded-lg border border-gray-300 focus:outline-none focus:ring-2 focus:ring-[#E58A24]"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  Password (min 6 characters) *
                </label>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Choose a strong password"
                  className="w-full px-3.5 py-2 rounded-lg border border-gray-300 focus:outline-none focus:ring-2 focus:ring-[#E58A24]"
                />
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full py-2.5 px-4 rounded-lg bg-[#E58A24] hover:bg-[#CF7816] text-white font-semibold transition-colors disabled:opacity-60 cursor-pointer"
              >
                {submitting ? 'Setting Up Owner Account...' : 'Create Owner Account & Business'}
              </button>
            </form>
          )}

          {mode === 'staff_register' && businessInitialized && (
            <form onSubmit={handleStaffRegister} className="space-y-3.5">
              <div className="p-3 rounded-lg bg-gray-50 border border-gray-200 text-xs text-gray-700 flex gap-2">
                <UserPlus className="w-4 h-4 text-[#E58A24] shrink-0 mt-0.5" />
                <span>
                  Create your staff login here. Afterward, ask the <strong>Owner</strong> to approve
                  your account and assign your role (Manager, Accountant, or Operator).
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Full Name *</label>
                  <input
                    type="text"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Staff name"
                    className="w-full px-3.5 py-2 rounded-lg border border-gray-300 focus:outline-none focus:ring-2 focus:ring-[#E58A24]"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Mobile</label>
                  <input
                    type="tel"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="10-digit mobile"
                    className="w-full px-3.5 py-2 rounded-lg border border-gray-300 focus:outline-none focus:ring-2 focus:ring-[#E58A24]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Email *</label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="staff@example.com"
                  className="w-full px-3.5 py-2 rounded-lg border border-gray-300 focus:outline-none focus:ring-2 focus:ring-[#E58A24]"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  Password (min 6 characters) *
                </label>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Create password"
                  className="w-full px-3.5 py-2 rounded-lg border border-gray-300 focus:outline-none focus:ring-2 focus:ring-[#E58A24]"
                />
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full py-2.5 px-4 rounded-lg bg-[#E58A24] hover:bg-[#CF7816] text-white font-semibold transition-colors disabled:opacity-60 cursor-pointer"
              >
                {submitting ? 'Creating Staff Account...' : 'Create Staff Account'}
              </button>
            </form>
          )}

          {mode === 'forgot' && (
            <form onSubmit={handleForgotPassword} className="space-y-4">
              <div className="flex items-center gap-2 text-sm font-semibold text-[#17191C]">
                <KeyRound className="w-4 h-4 text-[#E58A24]" />
                <span>Reset Your Password</span>
              </div>
              <p className="text-xs text-gray-600">
                Enter your registered email address and we will send you a password reset link.
              </p>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className="w-full px-3.5 py-2.5 rounded-lg border border-gray-300 focus:outline-none focus:ring-2 focus:ring-[#E58A24]"
              />
              <div className="flex gap-2">
                <button
                  type="submit"
                  disabled={submitting}
                  className="flex-1 py-2.5 px-4 rounded-lg bg-[#E58A24] hover:bg-[#CF7816] text-white font-semibold text-sm cursor-pointer"
                >
                  {submitting ? 'Sending...' : 'Send Reset Link'}
                </button>
                <button
                  type="button"
                  onClick={() => setMode('signin')}
                  className="py-2.5 px-4 rounded-lg border border-gray-300 text-sm font-semibold text-gray-700 hover:bg-gray-50 cursor-pointer"
                >
                  Back
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
