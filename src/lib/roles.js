export const ROLES = {
  OWNER: 'OWNER',
  MANAGER: 'MANAGER',
  ACCOUNTANT: 'ACCOUNTANT',
  OPERATOR: 'OPERATOR',
};

export const ROLE_LABELS = {
  OWNER: 'Owner',
  MANAGER: 'Manager',
  ACCOUNTANT: 'Accountant',
  OPERATOR: 'Operator',
};

export const NAV_GROUPS = [
  {
    label: 'Operations',
    items: [
      { path: '/', label: 'Dashboard', icon: 'LayoutDashboard', roles: ['OWNER', 'MANAGER', 'ACCOUNTANT'], phase: 1 },
      { path: '/trips/new', label: 'Add New Trip', icon: 'PlusCircle', roles: ['OWNER', 'MANAGER', 'OPERATOR'], phase: 2 },
      { path: '/trips', label: 'Trip History', icon: 'Truck', roles: ['OWNER', 'MANAGER', 'ACCOUNTANT', 'OPERATOR'], phase: 2 },
      { path: '/sales', label: 'Daily Sales', icon: 'TrendingUp', roles: ['OWNER', 'MANAGER', 'ACCOUNTANT'], phase: 2 },
    ],
  },
  {
    label: 'Accounts & Expenses',
    items: [
      { path: '/customers', label: 'Customers & Khata', icon: 'Users', roles: ['OWNER', 'MANAGER', 'ACCOUNTANT'], phase: 2 },
      { path: '/expenses/new', label: 'Add Expense', icon: 'Receipt', roles: ['OWNER', 'MANAGER', 'ACCOUNTANT'], phase: 2 },
      { path: '/expenses', label: 'Expenses', icon: 'Wallet', roles: ['OWNER', 'MANAGER', 'ACCOUNTANT'], phase: 2 },
      { path: '/payments', label: 'Payment History', icon: 'ArrowLeftRight', roles: ['OWNER', 'MANAGER', 'ACCOUNTANT'], phase: 4 },
    ],
  },
  {
    label: 'Payroll & Machinery',
    items: [
      { path: '/employees', label: 'Employees', icon: 'UserCheck', roles: ['OWNER', 'ACCOUNTANT'], phase: 3 },
      { path: '/salaries/weekly', label: 'Weekly Salary', icon: 'CalendarDays', roles: ['OWNER', 'ACCOUNTANT'], phase: 3 },
      { path: '/salaries/history', label: 'Salary History', icon: 'History', roles: ['OWNER', 'ACCOUNTANT'], phase: 3 },
      { path: '/machinery', label: 'Machinery & Vehicles', icon: 'Wrench', roles: ['OWNER', 'MANAGER', 'ACCOUNTANT'], phase: 4 },
    ],
  },
  {
    label: 'Reports & Admin',
    items: [
      { path: '/reports', label: 'Financial Reports', icon: 'BarChart3', roles: ['OWNER', 'MANAGER', 'ACCOUNTANT'], phase: 5 },
      { path: '/users', label: 'User Management', icon: 'ShieldCheck', roles: ['OWNER'], phase: 5 },
      { path: '/settings', label: 'Settings', icon: 'Settings', roles: ['OWNER'], phase: 2 },
    ],
  },
];

export function canAccessRoute(role, allowedRoles) {
  if (!role) return false;
  if (!allowedRoles || allowedRoles.length === 0) return true;
  return allowedRoles.includes(role);
}

export function getDefaultHomeRoute(role) {
  if (role === ROLES.OPERATOR) return '/trips/new';
  return '/';
}
