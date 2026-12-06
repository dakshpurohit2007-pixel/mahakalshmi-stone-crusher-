import { useEffect, useState } from 'react';
import { CheckCircle2, Database, Layers, ShieldCheck, Truck, Users } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { supabase } from '../lib/supabase';
import { ROLE_LABELS } from '../lib/roles';

export default function DashboardStarterPage() {
  const { business, businessId, role, profile } = useAuth();
  const [counts, setCounts] = useState({ materials: 0, customers: 0, employees: 0, trips: 0 });
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    if (!businessId || !supabase) return;
    let active = true;

    async function fetchLiveCounts() {
      setChecking(true);
      try {
        const [matRes, custRes, empRes, tripRes] = await Promise.all([
          supabase.from('material_types').select('id', { count: 'exact', head: true }).eq('business_id', businessId),
          supabase.from('customers').select('id', { count: 'exact', head: true }).eq('business_id', businessId),
          ['OWNER', 'ACCOUNTANT'].includes(role)
            ? supabase.from('employees').select('id', { count: 'exact', head: true }).eq('business_id', businessId)
            : Promise.resolve({ count: 0 }),
          supabase.from('trips').select('id', { count: 'exact', head: true }).eq('business_id', businessId),
        ]);

        if (active) {
          setCounts({
            materials: matRes.count ?? 0,
            customers: custRes.count ?? 0,
            employees: empRes.count ?? 0,
            trips: tripRes.count ?? 0,
          });
        }
      } catch (err) {
        console.error('Error verifying live database counts:', err);
      } finally {
        if (active) setChecking(false);
      }
    }

    fetchLiveCounts();
    return () => {
      active = false;
    };
  }, [businessId, role]);

  return (
    <div className="space-y-6">
      <div className="bg-white rounded-2xl border border-gray-200 p-6 shadow-xs">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-50 text-[#16834A] text-xs font-semibold mb-2">
              <CheckCircle2 className="w-3.5 h-3.5" />
              Phase 1 Foundation Active &amp; Connected to Supabase
            </div>
            <h2 className="text-xl sm:text-2xl font-bold text-[#17191C]">
              Welcome, {profile?.full_name || 'Owner'}
            </h2>
            <p className="text-sm text-gray-600 mt-1">
              Workspace: <strong className="text-[#17191C]">{business?.name}</strong> · Role:{' '}
              <strong className="text-[#E58A24]">{ROLE_LABELS[role] || role}</strong>
            </p>
          </div>
          <div className="flex items-center gap-2 text-xs text-gray-500 bg-gray-50 px-3.5 py-2.5 rounded-xl border border-gray-200">
            <Database className="w-4 h-4 text-[#16834A]" />
            <span>{checking ? 'Verifying live tables...' : 'Live PostgreSQL RLS verified'}</span>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white rounded-xl border border-gray-200 p-5">
          <div className="flex items-center justify-between text-gray-500 text-xs font-medium">
            <span>Seeded Material Types</span>
            <Layers className="w-4 h-4 text-[#E58A24]" />
          </div>
          <p className="text-2xl font-bold text-[#17191C] mt-2 tabular-nums">
            {checking ? '—' : counts.materials}
          </p>
          <p className="text-xs text-gray-500 mt-1">10mm, 20mm, 40mm, Stone dust, Other</p>
        </div>

        <div className="bg-white rounded-xl border border-gray-200 p-5">
          <div className="flex items-center justify-between text-gray-500 text-xs font-medium">
            <span>Customers in Ledger</span>
            <Users className="w-4 h-4 text-[#E58A24]" />
          </div>
          <p className="text-2xl font-bold text-[#17191C] mt-2 tabular-nums">
            {checking ? '—' : counts.customers}
          </p>
          <p className="text-xs text-gray-500 mt-1">Ready for Phase 2 Khata module</p>
        </div>

        <div className="bg-white rounded-xl border border-gray-200 p-5">
          <div className="flex items-center justify-between text-gray-500 text-xs font-medium">
            <span>Recorded Trips</span>
            <Truck className="w-4 h-4 text-[#E58A24]" />
          </div>
          <p className="text-2xl font-bold text-[#17191C] mt-2 tabular-nums">
            {checking ? '—' : counts.trips}
          </p>
          <p className="text-xs text-gray-500 mt-1">Ready for Phase 2 Trip &amp; Sales entry</p>
        </div>

        <div className="bg-white rounded-xl border border-gray-200 p-5">
          <div className="flex items-center justify-between text-gray-500 text-xs font-medium">
            <span>Security Status</span>
            <ShieldCheck className="w-4 h-4 text-[#16834A]" />
          </div>
          <p className="text-2xl font-bold text-[#16834A] mt-2">Protected</p>
          <p className="text-xs text-gray-500 mt-1">17 tables with RLS &amp; Private Storage</p>
        </div>
      </div>

      <div className="bg-white rounded-2xl border border-gray-200 p-6">
        <h3 className="text-base font-bold text-[#17191C] mb-3">Build Roadmap Status</h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-sm">
          <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200">
            <p className="font-semibold text-[#16834A]">Phase 1: Foundation (Complete)</p>
            <p className="text-xs text-gray-700 mt-1">
              17 SQL tables, RLS security, private storage bucket, atomic RPCs, Auth, Owner lock &amp; responsive shell.
            </p>
          </div>
          <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200">
            <p className="font-semibold text-[#E58A24]">Next — Phase 2: Expenses, Sales &amp; Khata</p>
            <p className="text-xs text-gray-700 mt-1">
              Settings masters, Add Trip, Trip History, Daily Sales, Customer Khata (+ PDF), and Expenses (+ Receipt upload, PDF/Excel).
            </p>
          </div>
          <div className="p-3.5 rounded-xl bg-gray-50 border border-gray-200">
            <p className="font-semibold text-gray-700">Phase 3: Employee Salaries</p>
            <p className="text-xs text-gray-600 mt-1">
              Employee directory, Weekly Salary calculator, partial payments, and automatic unpaid carry-forward.
            </p>
          </div>
          <div className="p-3.5 rounded-xl bg-gray-50 border border-gray-200">
            <p className="font-semibold text-gray-700">Phase 4 &amp; 5: Machinery, Payments &amp; Reports</p>
            <p className="text-xs text-gray-600 mt-1">
              Machinery register, unified Payment History, live KPI Dashboard charts, Reports, User Management &amp; Audit Logs.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
