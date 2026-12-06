import { useState } from 'react';
import { Link, Outlet, useLocation } from 'react-router-dom';
import {
  ArrowLeftRight,
  BarChart3,
  CalendarDays,
  History,
  LayoutDashboard,
  LogOut,
  Menu,
  PlusCircle,
  Receipt,
  Settings,
  ShieldCheck,
  TrendingUp,
  Truck,
  UserCheck,
  Users,
  Wallet,
  Wrench,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { canAccessRoute, NAV_GROUPS, ROLE_LABELS } from '../lib/roles';

const ICON_MAP = {
  LayoutDashboard,
  PlusCircle,
  Truck,
  TrendingUp,
  Users,
  Receipt,
  Wallet,
  ArrowLeftRight,
  UserCheck,
  CalendarDays,
  History,
  Wrench,
  BarChart3,
  ShieldCheck,
  Settings,
};

export default function AppShell() {
  const { business, profile, role, signOut } = useAuth();
  const [mobileOpen, setMobileOpen] = useState(false);
  const location = useLocation();

  const businessName = business?.name || 'Stone Crusher Ops';
  const displayName = profile?.full_name || profile?.email || 'Staff User';
  const roleLabel = ROLE_LABELS[role] || role;

  const renderNavLinks = (onNavigate) => (
    <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
      {NAV_GROUPS.map((group) => {
        const visibleItems = group.items.filter((item) => canAccessRoute(role, item.roles));
        if (visibleItems.length === 0) return null;

        return (
          <div key={group.label}>
            <p className="px-3 mb-2 text-[11px] font-semibold uppercase tracking-wider text-gray-400">
              {group.label}
            </p>
            <div className="space-y-1">
              {visibleItems.map((item) => {
                const Icon = ICON_MAP[item.icon] || LayoutDashboard;
                const isActive =
                  item.path === '/'
                    ? location.pathname === '/'
                    : location.pathname === item.path ||
                      (item.path === '/customers' && location.pathname.startsWith('/customers/'));

                return (
                  <Link
                    key={item.path}
                    to={item.path}
                    onClick={onNavigate}
                    className={`flex items-center justify-between px-3 py-2.5 rounded-lg text-sm font-medium transition-colors ${
                      isActive
                        ? 'bg-[#E58A24] text-white shadow-sm'
                        : 'text-gray-300 hover:bg-white/10 hover:text-white'
                    }`}
                  >
                    <span className="flex items-center gap-3">
                      <Icon className="w-4 h-4 shrink-0" />
                      <span>{item.label}</span>
                    </span>
                    {item.phase > 4 && (
                      <span
                        className={`text-[10px] px-1.5 py-0.5 rounded font-semibold ${
                          isActive ? 'bg-black/20 text-white' : 'bg-white/10 text-gray-400'
                        }`}
                      >
                        P{item.phase}
                      </span>
                    )}
                  </Link>
                );
              })}
            </div>
          </div>
        );
      })}
    </nav>
  );

  return (
    <div className="min-h-screen flex bg-[#F3F4F6] text-[#17191C]">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-68 lg:flex-col lg:fixed lg:inset-y-0 bg-[#17191C] text-white border-r border-white/10 no-print">
        <div className="flex items-center gap-3 px-5 h-16 border-b border-white/10 shrink-0">
          <div className="w-9 h-9 rounded-lg bg-[#E58A24] flex items-center justify-center font-bold text-white shadow-sm">
            CO
          </div>
          <div className="min-w-0">
            <h1 className="text-sm font-bold truncate text-white">{businessName}</h1>
            <p className="text-[11px] text-gray-400">Crusher Management</p>
          </div>
        </div>

        {renderNavLinks(undefined)}

        <div className="p-4 border-t border-white/10 shrink-0">
          <div className="flex items-center justify-between gap-2 bg-white/5 rounded-lg px-3 py-2.5">
            <div className="min-w-0">
              <p className="text-xs font-semibold text-white truncate">{displayName}</p>
              <p className="text-[11px] text-[#E58A24] font-medium">{roleLabel}</p>
            </div>
            <button
              type="button"
              onClick={signOut}
              title="Sign Out"
              className="p-2 rounded-lg text-gray-300 hover:bg-white/10 hover:text-white transition-colors cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden no-print">
          <div
            className="fixed inset-0 bg-black/60 backdrop-blur-xs"
            onClick={() => setMobileOpen(false)}
          />
          <aside className="fixed inset-y-0 left-0 w-72 max-w-[85vw] bg-[#17191C] text-white flex flex-col z-50 shadow-2xl">
            <div className="flex items-center justify-between px-5 h-16 border-b border-white/10">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-8 h-8 rounded-lg bg-[#E58A24] flex items-center justify-center font-bold text-white shrink-0">
                  CO
                </div>
                <span className="text-sm font-bold truncate">{businessName}</span>
              </div>
              <button
                type="button"
                onClick={() => setMobileOpen(false)}
                className="p-2 rounded-lg text-gray-300 hover:bg-white/10"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {renderNavLinks(() => setMobileOpen(false))}

            <div className="p-4 border-t border-white/10">
              <button
                type="button"
                onClick={() => {
                  setMobileOpen(false);
                  signOut();
                }}
                className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg bg-white/10 hover:bg-white/15 text-sm font-medium text-white"
              >
                <LogOut className="w-4 h-4" />
                Sign Out ({displayName})
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 lg:pl-68">
        <header className="sticky top-0 z-30 h-16 bg-[#17191C] text-white border-b border-white/10 px-4 sm:px-6 flex items-center justify-between gap-3 no-print">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden p-2 -ml-2 rounded-lg text-gray-200 hover:bg-white/10"
              aria-label="Open menu"
            >
              <Menu className="w-6 h-6" />
            </button>
            <div className="min-w-0">
              <p className="text-sm font-semibold text-white truncate lg:hidden">{businessName}</p>
              <p className="hidden lg:block text-sm font-medium text-gray-200 truncate">
                {businessName} — Live Operations Portal
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            {canAccessRoute(role, ['OWNER', 'MANAGER', 'OPERATOR']) && (
              <Link
                to="/trips/new"
                className="inline-flex items-center gap-1.5 bg-[#E58A24] hover:bg-[#CF7816] text-white text-xs sm:text-sm font-semibold px-3 sm:px-4 py-2 rounded-lg transition-colors shadow-sm"
              >
                <PlusCircle className="w-4 h-4" />
                <span>Add Trip</span>
              </Link>
            )}
            <span className="hidden sm:inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold bg-white/10 text-gray-200 border border-white/10">
              {roleLabel}
            </span>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 max-w-7xl w-full mx-auto">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
