export const EXPENSE_GROUPS = {
  BUSINESS_OPERATING: 'BUSINESS_OPERATING',
  NON_OPERATING_DRAWING: 'NON_OPERATING_DRAWING',
};

export const EXPENSE_GROUP_LABELS = {
  BUSINESS_OPERATING: 'Crusher Operating',
  NON_OPERATING_DRAWING: 'Drawing / Personal',
};

export const MACHINERY_ASSET_TYPES = [
  'Crusher machine',
  'JCB',
  'Loader',
  'Generator',
  'Tractor',
  'Tipper',
  'Tripper',
  'Other machinery',
];

export const EXPENSE_CATEGORIES_CONFIG = [
  {
    value: 'Diesel / Petrol',
    label: 'Diesel / Petrol (Fuel)',
    subcategories: ['Diesel', 'Petrol'],
    defaultSubcategory: 'Diesel',
    expenseGroup: EXPENSE_GROUPS.BUSINESS_OPERATING,
    assetMode: 'required',
    badgeClass: 'bg-amber-50 text-amber-800 border border-amber-200',
  },
  {
    value: 'Repair & Maintenance',
    label: 'Repair & Maintenance',
    subcategories: ['Repair', 'Service & Maintenance', 'Spare Parts / Tyres'],
    defaultSubcategory: 'Repair',
    expenseGroup: EXPENSE_GROUPS.BUSINESS_OPERATING,
    assetMode: 'optional',
    badgeClass: 'bg-blue-50 text-blue-800 border border-blue-200',
  },
  {
    value: 'Operating Cost',
    label: 'Operating Cost',
    subcategories: [
      'Electricity / Power',
      'Blasting / Royalty',
      'Site Food & Tea',
      'Office & Stationery',
      'Transport / Freight',
      'Other Operating',
    ],
    defaultSubcategory: 'Electricity / Power',
    expenseGroup: EXPENSE_GROUPS.BUSINESS_OPERATING,
    assetMode: 'none',
    badgeClass: 'bg-gray-100 text-[#17191C] border border-gray-200',
  },
  {
    value: 'Partner Withdrawal',
    label: 'Partner Withdrawal',
    subcategories: ['Partner 1', 'Partner 2', 'Custom Partner'],
    defaultSubcategory: 'Partner 1',
    expenseGroup: EXPENSE_GROUPS.NON_OPERATING_DRAWING,
    assetMode: 'none',
    badgeClass: 'bg-purple-50 text-purple-800 border border-purple-200',
  },
  {
    value: 'Political',
    label: 'Political',
    subcategories: [
      'Donation / Chanda',
      'Event / Function',
      'Local / Village Contribution',
      'Other Political',
    ],
    defaultSubcategory: 'Donation / Chanda',
    expenseGroup: EXPENSE_GROUPS.BUSINESS_OPERATING,
    assetMode: 'none',
    badgeClass: 'bg-orange-50 text-orange-800 border border-orange-200',
  },
  {
    value: 'Personal',
    label: 'Personal',
    subcategories: [
      'Household / Family',
      'Personal Travel / Fuel',
      'Medical / Shopping',
      'Other Personal',
    ],
    defaultSubcategory: 'Household / Family',
    expenseGroup: EXPENSE_GROUPS.NON_OPERATING_DRAWING,
    assetMode: 'none',
    badgeClass: 'bg-pink-50 text-pink-800 border border-pink-200',
  },
  {
    value: 'Miscellaneous',
    label: 'Miscellaneous',
    subcategories: ['General Misc'],
    defaultSubcategory: 'General Misc',
    expenseGroup: EXPENSE_GROUPS.BUSINESS_OPERATING,
    assetMode: 'none',
    badgeClass: 'bg-slate-100 text-slate-700 border border-slate-200',
  },
];

export const ALL_EXPENSE_CATEGORIES = EXPENSE_CATEGORIES_CONFIG.map((c) => c.value);

export const OPERATING_EXPENSE_CATEGORIES = EXPENSE_CATEGORIES_CONFIG
  .filter((c) => c.expenseGroup === EXPENSE_GROUPS.BUSINESS_OPERATING)
  .map((c) => c.value);

export const NON_OPERATING_EXPENSE_CATEGORIES = EXPENSE_CATEGORIES_CONFIG
  .filter((c) => c.expenseGroup === EXPENSE_GROUPS.NON_OPERATING_DRAWING)
  .map((c) => c.value);

const LEGACY_CATEGORY_MAP = {
  Diesel: { category: 'Diesel / Petrol', subcategory: 'Diesel' },
  Repair: { category: 'Repair & Maintenance', subcategory: 'Repair' },
  'Service and maintenance': { category: 'Repair & Maintenance', subcategory: 'Service & Maintenance' },
  'Operating cost': { category: 'Operating Cost', subcategory: 'Other Operating' },
  Miscellaneous: { category: 'Miscellaneous', subcategory: 'General Misc' },
};

export function getCategoryConfig(category) {
  const mapped = LEGACY_CATEGORY_MAP[category];
  const resolved = mapped ? mapped.category : category;
  return (
    EXPENSE_CATEGORIES_CONFIG.find((c) => c.value === resolved) ||
    EXPENSE_CATEGORIES_CONFIG[EXPENSE_CATEGORIES_CONFIG.length - 1]
  );
}

export function getSubcategoriesForCategory(category) {
  return getCategoryConfig(category).subcategories;
}

export function getDefaultSubcategory(category) {
  return getCategoryConfig(category).defaultSubcategory;
}

export function getExpenseGroupForCategory(category) {
  return getCategoryConfig(category).expenseGroup;
}

export function normalizeExpenseRecord(expense) {
  const rawCategory = expense?.category || 'Miscellaneous';
  const legacy = LEGACY_CATEGORY_MAP[rawCategory];
  const category = legacy ? legacy.category : rawCategory;
  const cfg = getCategoryConfig(category);
  const subcategory =
    (expense?.subcategory && expense.subcategory.trim()) ||
    legacy?.subcategory ||
    cfg.defaultSubcategory;
  const expenseGroup =
    expense?.expense_group === EXPENSE_GROUPS.NON_OPERATING_DRAWING ||
    expense?.expense_group === EXPENSE_GROUPS.BUSINESS_OPERATING
      ? expense.expense_group
      : cfg.expenseGroup;
  const partnerName = expense?.partner_name ? expense.partner_name.trim() : '';

  return {
    category,
    subcategory,
    partnerName,
    expenseGroup,
  };
}

export function classifyAssetExpense(expense) {
  const { category, subcategory } = normalizeExpenseRecord(expense);
  if (category === 'Diesel / Petrol') {
    return subcategory === 'Petrol' ? 'petrol' : 'diesel';
  }
  if (category === 'Repair & Maintenance') {
    if (subcategory === 'Repair') return 'repair';
    return 'service';
  }
  return 'other';
}

export function getAllSubcategoryOptions() {
  const seen = new Set();
  const list = [];
  EXPENSE_CATEGORIES_CONFIG.forEach((cfg) => {
    cfg.subcategories.forEach((sub) => {
      if (!seen.has(sub)) {
        seen.add(sub);
        list.push(sub);
      }
    });
  });
  return list;
}
