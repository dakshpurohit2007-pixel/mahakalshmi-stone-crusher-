import { AlertTriangle, CheckCircle2, Database, KeyRound, RefreshCw } from 'lucide-react';

export default function SetupRequiredPage({ errorMessage, onRetry }) {
  return (
    <div className="min-h-screen bg-[#F3F4F6] flex items-center justify-center p-4">
      <div className="w-full max-w-2xl bg-white rounded-2xl shadow-lg border border-gray-200 overflow-hidden">
        <div className="bg-[#17191C] text-white px-6 py-5 flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-[#E58A24] flex items-center justify-center shrink-0">
            <Database className="w-5 h-5 text-white" />
          </div>
          <div>
            <h1 className="text-lg font-bold">Connect Your Supabase Database</h1>
            <p className="text-xs text-gray-300">One-time setup to store all stone crusher records securely</p>
          </div>
        </div>

        <div className="p-6 space-y-5">
          {errorMessage && (
            <div className="flex items-start gap-3 p-4 rounded-xl bg-red-50 border border-red-200 text-sm text-[#DC3545]">
              <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold">Database Connection Message</p>
                <p className="mt-0.5 text-red-700">{errorMessage}</p>
              </div>
            </div>
          )}

          <div className="space-y-3">
            <div className="flex items-start gap-3 p-4 rounded-xl bg-gray-50 border border-gray-200">
              <KeyRound className="w-5 h-5 text-[#E58A24] shrink-0 mt-0.5" />
              <div className="text-sm text-gray-700 space-y-1">
                <p className="font-semibold text-[#17191C]">Step 1: Add Supabase Keys to `.env`</p>
                <p>
                  Copy <code>.env.example</code> to <code>.env</code> in the project folder and paste your{' '}
                  <strong>Project URL</strong> and <strong>Anon / Publishable Key</strong> from Supabase
                  Settings → API.
                </p>
              </div>
            </div>

            <div className="flex items-start gap-3 p-4 rounded-xl bg-gray-50 border border-gray-200">
              <CheckCircle2 className="w-5 h-5 text-[#16834A] shrink-0 mt-0.5" />
              <div className="text-sm text-gray-700 space-y-1">
                <p className="font-semibold text-[#17191C]">Step 2: Run the 3 SQL Migration Files</p>
                <p>
                  In Supabase Dashboard → <strong>SQL Editor</strong>, run{' '}
                  <code>001_schema.sql</code>, <code>002_rls_and_storage.sql</code>, and{' '}
                  <code>003_rpc_functions.sql</code> from <code>supabase/migrations/</code> in order.
                </p>
              </div>
            </div>
          </div>

          {onRetry && (
            <button
              type="button"
              onClick={onRetry}
              className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg bg-[#E58A24] hover:bg-[#CF7816] text-white font-semibold text-sm cursor-pointer"
            >
              <RefreshCw className="w-4 h-4" /> Retry Connection
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
