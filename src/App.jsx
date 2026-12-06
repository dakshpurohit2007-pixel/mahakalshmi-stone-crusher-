import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider } from './context/AuthContext';
import AppShell from './components/AppShell';
import ProtectedRoute from './components/ProtectedRoute';
import LoginPage from './pages/LoginPage';
import DashboardStarterPage from './pages/DashboardStarterPage';
import PhasePlaceholderPage from './pages/PhasePlaceholderPage';
import ResetPasswordModal from './components/ResetPasswordModal';

export default function App() {
  return (
    <AuthProvider>
      <ResetPasswordModal />
      <BrowserRouter>
        <Routes>
          <Route path="/login" element={<LoginPage />} />

          <Route
            element={
              <ProtectedRoute allowedRoles={['OWNER', 'MANAGER', 'ACCOUNTANT', 'OPERATOR']}>
                <AppShell />
              </ProtectedRoute>
            }
          >
            <Route
              path="/"
              element={
                <ProtectedRoute
                  allowedRoles={['OWNER', 'MANAGER', 'ACCOUNTANT']}
                  redirectOperatorFromHome
                >
                  <DashboardStarterPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/sales"
              element={
                <ProtectedRoute allowedRoles={['OWNER', 'MANAGER', 'ACCOUNTANT']}>
                  <PhasePlaceholderPage
                    title="Daily Sales"
                    phase={2}
                    description="View daily cash sales, credit sales, CFT sold, and filterable sales records."
                  />
                </ProtectedRoute>
              }
            />
            <Route
              path="/trips/new"
              element={
                <ProtectedRoute allowedRoles={['OWNER', 'MANAGER', 'OPERATOR']}>
                  <PhasePlaceholderPage
                    title="Add New Trip"
                    phase={2}
                    description="Fast mobile-friendly entry for tractor, tipper, and tripper CFT loads."
                  />
                </ProtectedRoute>
              }
            />
            <Route
              path="/trips"
              element={
                <ProtectedRoute allowedRoles={['OWNER', 'MANAGER', 'ACCOUNTANT', 'OPERATOR']}>
                  <PhasePlaceholderPage
                    title="Trip History"
                    phase={2}
                    description="Searchable trip register by vehicle number, customer, date, and material."
                  />
                </ProtectedRoute>
              }
            />
            <Route
              path="/expenses"
              element={
                <ProtectedRoute allowedRoles={['OWNER', 'MANAGER', 'ACCOUNTANT']}>
                  <PhasePlaceholderPage
                    title="Daily Expenses"
                    phase={2}
                    description="Track Diesel, Repair, Service, Operating, and Miscellaneous expenses with receipts."
                  />
                </ProtectedRoute>
              }
            />
            <Route
              path="/expenses/new"
              element={
                <ProtectedRoute allowedRoles={['OWNER', 'MANAGER', 'ACCOUNTANT']}>
                  <PhasePlaceholderPage
                    title="Add Expense"
                    phase={2}
                    description="Record daily expenses, link to machinery/vehicles, and upload private receipts."
                  />
                </ProtectedRoute>
              }
            />
            <Route
              path="/customers"
              element={
                <ProtectedRoute allowedRoles={['OWNER', 'MANAGER', 'ACCOUNTANT']}>
                  <PhasePlaceholderPage
                    title="Customers"
                    phase={2}
                    description="Manage customer directory, pending payment list, and opening balances."
                  />
                </ProtectedRoute>
              }
            />
            <Route
              path="/customers/:id/khata"
              element={
                <ProtectedRoute allowedRoles={['OWNER', 'MANAGER', 'ACCOUNTANT']}>
                  <PhasePlaceholderPage
                    title="Customer Khata (Ledger)"
                    phase={2}
                    description="Running customer ledger with purchases, payments received, and PDF export."
                  />
                </ProtectedRoute>
              }
            />
            <Route
              path="/employees"
              element={
                <ProtectedRoute allowedRoles={['OWNER', 'ACCOUNTANT']}>
                  <PhasePlaceholderPage
                    title="Employees"
                    phase={3}
                    description="Manage staff directory, weekly/daily wage rates, and joining dates."
                  />
                </ProtectedRoute>
              }
            />
            <Route
              path="/salaries/weekly"
              element={
                <ProtectedRoute allowedRoles={['OWNER', 'ACCOUNTANT']}>
                  <PhasePlaceholderPage
                    title="Weekly Salary"
                    phase={3}
                    description="Calculate weekly payable salaries with automatic unpaid carry-forward."
                  />
                </ProtectedRoute>
              }
            />
            <Route
              path="/salaries/history"
              element={
                <ProtectedRoute allowedRoles={['OWNER', 'ACCOUNTANT']}>
                  <PhasePlaceholderPage
                    title="Salary History"
                    phase={3}
                    description="Individual salary statements, partial payment logs, and weekly summaries."
                  />
                </ProtectedRoute>
              }
            />
            <Route
              path="/machinery"
              element={
                <ProtectedRoute allowedRoles={['OWNER', 'MANAGER', 'ACCOUNTANT']}>
                  <PhasePlaceholderPage
                    title="Machinery & Vehicles"
                    phase={4}
                    description="Manage crusher machines, JCB, loaders, generators, and linked maintenance costs."
                  />
                </ProtectedRoute>
              }
            />
            <Route
              path="/payments"
              element={
                <ProtectedRoute allowedRoles={['OWNER', 'MANAGER', 'ACCOUNTANT']}>
                  <PhasePlaceholderPage
                    title="Payment History"
                    phase={4}
                    description="Unified incoming and outgoing payment history with zero double-counting."
                  />
                </ProtectedRoute>
              }
            />
            <Route
              path="/reports"
              element={
                <ProtectedRoute allowedRoles={['OWNER', 'MANAGER', 'ACCOUNTANT']}>
                  <PhasePlaceholderPage
                    title="Financial Reports"
                    phase={5}
                    description="Daily, Weekly, Monthly, and Custom Date Range financial statements with Print/PDF/Excel."
                  />
                </ProtectedRoute>
              }
            />
            <Route
              path="/users"
              element={
                <ProtectedRoute allowedRoles={['OWNER']}>
                  <PhasePlaceholderPage
                    title="User Management"
                    phase={5}
                    description="Assign Manager, Accountant, and Operator roles and inspect Owner audit logs."
                  />
                </ProtectedRoute>
              }
            />
            <Route
              path="/settings"
              element={
                <ProtectedRoute allowedRoles={['OWNER']}>
                  <PhasePlaceholderPage
                    title="Business Settings"
                    phase={2}
                    description="Configure business details, material types, vehicle types, default CFT rates, and salary week start."
                  />
                </ProtectedRoute>
              }
            />
          </Route>

          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
}
