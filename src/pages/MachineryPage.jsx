import { useEffect, useMemo, useState } from 'react';
import {
  Edit3,
  Eye,
  Fuel,
  LayoutGrid,
  List,
  Plus,
  Search,
  Truck,
  Wrench,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { supabase } from '../lib/supabase';
import { formatDate, formatINR, formatNumber, newIdempotencyKey, todayISO } from '../lib/formatters';
import { fromPaise, toPaise } from '../lib/money';
import { canAccessRoute } from '../lib/roles';
import {
  EXPENSE_CATEGORIES_CONFIG,
  MACHINERY_ASSET_TYPES,
  classifyAssetExpense,
  getCategoryConfig,
  getSubcategoriesForCategory,
  normalizeExpenseRecord,
} from '../lib/expenseCategories';

const ASSET_EXPENSE_CATEGORIES = EXPENSE_CATEGORIES_CONFIG.filter((c) =>
  ['Diesel / Petrol', 'Repair & Maintenance', 'Operating Cost', 'Miscellaneous'].includes(c.value)
);

const STATUS_OPTIONS = [
  { value: 'Active', label: 'Active' },
  { value: 'Under Maintenance', label: 'Maintenance' },
  { value: 'Inactive', label: 'Inactive' },
];

function emptyAssetStats() {
  return { diesel: 0, petrol: 0, repair: 0, service: 0, other: 0, total: 0, count: 0 };
}

function accumulateAssetStat(map, id, expense) {
  if (!id) return;
  const cur = map.get(id) || emptyAssetStats();
  const amt = toPaise(expense.amount);
  const bucket = classifyAssetExpense(expense);
  cur[bucket] += amt;
  cur.total += amt;
  cur.count += 1;
  map.set(id, cur);
}

export default function MachineryPage() {
  const { businessId, role, settings } = useAuth();
  const { showError, showSuccess } = useToast();
  const dateFormat = settings?.date_format || 'DD/MM/YYYY';
  const canEditAssets = canAccessRoute(role, ['OWNER', 'MANAGER']);

  const vehicleTypes = useMemo(() => {
    if (Array.isArray(settings?.vehicle_types) && settings.vehicle_types.length > 0) {
      return settings.vehicle_types;
    }
    return ['Tractor', 'Tipper', 'Tripper', 'Other'];
  }, [settings]);

  const [activeTab, setActiveTab] = useState('machinery'); // 'machinery' | 'vehicles'
  const [viewMode, setViewMode] = useState('cards'); // 'cards' | 'table'
  const [machinery, setMachinery] = useState([]);
  const [vehicles, setVehicles] = useState([]);
  const [expenses, setExpenses] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState('');

  // Add/Edit Machinery Modal
  const [machModalOpen, setMachModalOpen] = useState(false);
  const [editingMach, setEditingMach] = useState(null);
  const [machForm, setMachForm] = useState({
    name: '',
    asset_type: 'Crusher machine',
    registration_number: '',
    identification_details: '',
    operating_hours: '0',
    status: 'Active',
    notes: '',
  });
  const [savingMach, setSavingMach] = useState(false);
  const [machModalError, setMachModalError] = useState('');

  // Add/Edit Vehicle Modal
  const [vehModalOpen, setVehModalOpen] = useState(false);
  const [editingVeh, setEditingVeh] = useState(null);
  const [vehForm, setVehForm] = useState({
    vehicle_number: '',
    vehicle_type: 'Tipper',
    owner_type: 'OWNED',
    driver_name: '',
    driver_phone: '',
    notes: '',
    is_active: true,
  });
  const [savingVeh, setSavingVeh] = useState(false);
  const [vehModalError, setVehModalError] = useState('');

  // Asset Maintenance Detail Drawer/Modal
  const [selectedAsset, setSelectedAsset] = useState(null); // { kind: 'machinery' | 'vehicle', data }
  const [logExpOpen, setLogExpOpen] = useState(false);
  const [expForm, setExpForm] = useState({
    expense_date: todayISO(),
    category: 'Diesel / Petrol',
    subcategory: 'Diesel',
    description: '',
    amount: '',
    payment_mode: 'Cash',
    remarks: '',
  });
  const [idempotencyKey, setIdempotencyKey] = useState(() => newIdempotencyKey());
  const [savingExp, setSavingExp] = useState(false);
  const [expModalError, setExpModalError] = useState('');

  const loadAll = async () => {
    if (!businessId || !supabase) return;
    setLoading(true);
    setError('');
    try {
      const [mRes, vRes, eRes] = await Promise.all([
        supabase
          .from('machinery')
          .select('*')
          .eq('business_id', businessId)
          .order('name', { ascending: true }),
        supabase
          .from('vehicles')
          .select('*')
          .eq('business_id', businessId)
          .order('vehicle_number', { ascending: true }),
        supabase
          .from('expenses')
          .select('*')
          .eq('business_id', businessId)
          .eq('is_reversed', false)
          .order('expense_date', { ascending: false })
          .order('created_at', { ascending: false }),
      ]);

      if (mRes.error) throw mRes.error;
      if (vRes.error) throw vRes.error;
      if (eRes.error) throw eRes.error;

      setMachinery(mRes.data || []);
      setVehicles(vRes.data || []);
      setExpenses(
        (eRes.data || []).map((e) => {
          const norm = normalizeExpenseRecord(e);
          return {
            ...e,
            normCategory: norm.category,
            normSubcategory: norm.subcategory,
          };
        })
      );
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
  }, [businessId]);

  const costStatsByMachinery = useMemo(() => {
    const map = new Map();
    expenses.forEach((e) => accumulateAssetStat(map, e.machinery_id, e));
    return map;
  }, [expenses]);

  const costStatsByVehicle = useMemo(() => {
    const map = new Map();
    expenses.forEach((e) => accumulateAssetStat(map, e.vehicle_id, e));
    return map;
  }, [expenses]);

  const filteredMachinery = useMemo(() => {
    const q = search.trim().toLowerCase();
    return machinery.filter((m) => {
      if (typeFilter && m.asset_type !== typeFilter) return false;
      if (q) {
        const hay = `${m.name} ${m.asset_type} ${m.registration_number || ''} ${m.identification_details || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [machinery, search, typeFilter]);

  const filteredVehicles = useMemo(() => {
    const q = search.trim().toLowerCase();
    return vehicles.filter((v) => {
      if (q) {
        const hay = `${v.vehicle_number} ${v.vehicle_type} ${v.driver_name || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [vehicles, search]);

  const fleetFuelSummary = useMemo(() => {
    let diesel = 0;
    let petrol = 0;
    let repairService = 0;
    let total = 0;
    expenses.forEach((e) => {
      if (!e.machinery_id && !e.vehicle_id) return;
      const amt = toPaise(e.amount);
      const bucket = classifyAssetExpense(e);
      if (bucket === 'diesel') diesel += amt;
      else if (bucket === 'petrol') petrol += amt;
      else if (bucket === 'repair' || bucket === 'service') repairService += amt;
      total += amt;
    });
    return {
      diesel: fromPaise(diesel),
      petrol: fromPaise(petrol),
      repairService: fromPaise(repairService),
      total: fromPaise(total),
    };
  }, [expenses]);

  const openAddMach = () => {
    setEditingMach(null);
    setMachModalError('');
    setMachForm({
      name: '',
      asset_type: 'Crusher machine',
      registration_number: '',
      identification_details: '',
      operating_hours: '0',
      status: 'Active',
      notes: '',
    });
    setMachModalOpen(true);
  };

  const openEditMach = (m) => {
    setEditingMach(m);
    setMachModalError('');
    setMachForm({
      name: m.name,
      asset_type: m.asset_type,
      registration_number: m.registration_number || '',
      identification_details: m.identification_details || '',
      operating_hours: String(m.operating_hours ?? 0),
      status: m.status || 'Active',
      notes: m.notes || '',
    });
    setMachModalOpen(true);
  };

  const handleSaveMachinery = async (e) => {
    e.preventDefault();
    if (!machForm.name.trim()) return;
    if (!businessId) {
      const msg = 'Business workspace not loaded. Please refresh or run SQL setup.';
      setMachModalError(msg);
      showError(msg);
      return;
    }
    setSavingMach(true);
    setError('');
    setMachModalError('');
    try {
      const payload = {
        name: machForm.name.trim(),
        asset_type: machForm.asset_type,
        registration_number: machForm.registration_number.trim() || null,
        identification_details: machForm.identification_details.trim() || null,
        operating_hours: Math.max(0, Number(machForm.operating_hours || 0)),
        status: machForm.status,
        notes: machForm.notes.trim() || null,
      };
      if (editingMach) {
        const { error: err } = await supabase
          .from('machinery')
          .update(payload)
          .eq('id', editingMach.id)
          .eq('business_id', businessId);
        if (err) throw err;
        showSuccess('Machinery updated.');
      } else {
        const { error: err } = await supabase
          .from('machinery')
          .insert({ ...payload, business_id: businessId });
        if (err) throw err;
        showSuccess('Machinery added.');
      }
      setMachModalOpen(false);
      await loadAll();
    } catch (err) {
      const msg = err?.message || 'Failed to save machinery.';
      setMachModalError(msg);
      setError(msg);
      showError(msg);
    } finally {
      setSavingMach(false);
    }
  };

  const openAddVeh = () => {
    setEditingVeh(null);
    setVehModalError('');
    setVehForm({
      vehicle_number: '',
      vehicle_type: vehicleTypes[0] || 'Tipper',
      owner_type: 'OWNED',
      driver_name: '',
      driver_phone: '',
      notes: '',
      is_active: true,
    });
    setVehModalOpen(true);
  };

  const openEditVeh = (v) => {
    setEditingVeh(v);
    setVehModalError('');
    setVehForm({
      vehicle_number: v.vehicle_number,
      vehicle_type: v.vehicle_type,
      owner_type: v.owner_type || 'OWNED',
      driver_name: v.driver_name || '',
      driver_phone: v.driver_phone || '',
      notes: v.notes || '',
      is_active: Boolean(v.is_active),
    });
    setVehModalOpen(true);
  };

  const handleSaveVehicle = async (e) => {
    e.preventDefault();
    if (!vehForm.vehicle_number.trim()) return;
    if (!businessId) {
      const msg = 'Business workspace not loaded. Please refresh or run SQL setup.';
      setVehModalError(msg);
      showError(msg);
      return;
    }
    setSavingVeh(true);
    setError('');
    setVehModalError('');
    try {
      const payload = {
        vehicle_number: vehForm.vehicle_number.trim().toUpperCase(),
        vehicle_type: vehForm.vehicle_type,
        owner_type: vehForm.owner_type,
        driver_name: vehForm.driver_name.trim() || null,
        driver_phone: vehForm.driver_phone.trim() || null,
        notes: vehForm.notes.trim() || null,
        is_active: vehForm.is_active,
      };
      if (editingVeh) {
        const { error: err } = await supabase
          .from('vehicles')
          .update(payload)
          .eq('id', editingVeh.id)
          .eq('business_id', businessId);
        if (err) throw err;
        showSuccess('Vehicle updated.');
      } else {
        const { error: err } = await supabase
          .from('vehicles')
          .insert({ ...payload, business_id: businessId });
        if (err) throw err;
        showSuccess('Vehicle added.');
      }
      setVehModalOpen(false);
      await loadAll();
    } catch (err) {
      const msg = err?.message || 'Failed to save vehicle.';
      setVehModalError(msg);
      setError(msg);
      showError(msg);
    } finally {
      setSavingVeh(false);
    }
  };

  const selectedAssetExpenses = useMemo(() => {
    if (!selectedAsset) return [];
    if (selectedAsset.kind === 'machinery') {
      return expenses.filter((e) => e.machinery_id === selectedAsset.data.id);
    }
    return expenses.filter((e) => e.vehicle_id === selectedAsset.data.id);
  }, [selectedAsset, expenses]);

  const selectedAssetStats = useMemo(() => {
    if (!selectedAsset) return emptyAssetStats();
    const map = selectedAsset.kind === 'machinery' ? costStatsByMachinery : costStatsByVehicle;
    const raw = map.get(selectedAsset.data.id) || emptyAssetStats();
    return {
      diesel: fromPaise(raw.diesel),
      petrol: fromPaise(raw.petrol),
      repair: fromPaise(raw.repair),
      service: fromPaise(raw.service),
      other: fromPaise(raw.other),
      total: fromPaise(raw.total),
    };
  }, [selectedAsset, costStatsByMachinery, costStatsByVehicle]);

  const handleLogAssetExpense = async (e) => {
    e.preventDefault();
    if (!selectedAsset) return;
    setSavingExp(true);
    setError('');
    setExpModalError('');
    try {
      const cfg = getCategoryConfig(expForm.category);
      const { error: rpcErr } = await supabase.rpc('record_expense', {
        p_business_id: businessId,
        p_expense_date: expForm.expense_date,
        p_category: expForm.category,
        p_description: expForm.description.trim(),
        p_amount: Number(expForm.amount),
        p_payment_mode: expForm.payment_mode,
        p_machinery_id: selectedAsset.kind === 'machinery' ? selectedAsset.data.id : null,
        p_vehicle_id: selectedAsset.kind === 'vehicle' ? selectedAsset.data.id : null,
        p_receipt_path: null,
        p_remarks: expForm.remarks.trim() || null,
        p_idempotency_key: idempotencyKey,
        p_subcategory: expForm.subcategory || null,
        p_partner_name: null,
        p_expense_group: cfg.expenseGroup,
      });
      if (rpcErr) throw rpcErr;

      setLogExpOpen(false);
      showSuccess('Asset expense logged.');
      setIdempotencyKey(newIdempotencyKey());
      setExpForm({
        expense_date: todayISO(),
        category: 'Diesel / Petrol',
        subcategory: 'Diesel',
        description: '',
        amount: '',
        payment_mode: 'Cash',
        remarks: '',
      });
      await loadAll();
    } catch (err) {
      const msg = err?.message || 'Failed to log asset expense.';
      setExpModalError(msg);
      setError(msg);
      showError(msg);
    } finally {
      setSavingExp(false);
    }
  };

  const handleViewReceipt = async (receiptPath) => {
    try {
      const { data, error: signErr } = await supabase.storage
        .from('business-receipts')
        .createSignedUrl(receiptPath, 120);
      if (signErr) throw signErr;
      window.open(data.signedUrl, '_blank', 'noopener,noreferrer');
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-[#17191C]">
            Machinery &amp; Vehicle Management
          </h1>
          <p className="text-sm text-gray-600">
            Track each crusher, JCB, loader, tractor, and vehicle&apos;s Diesel, Petrol, Repair/Service, and Running Cost separately.
          </p>
        </div>

        {canEditAssets && (
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={openAddMach}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-lg bg-[#E58A24] hover:bg-[#CF7816] text-white text-xs sm:text-sm font-semibold cursor-pointer"
            >
              <Plus className="w-4 h-4" /> Add Machinery / Asset
            </button>
            <button
              type="button"
              onClick={openAddVeh}
              className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-lg border border-gray-300 bg-white hover:bg-gray-50 text-xs sm:text-sm font-semibold text-[#17191C] cursor-pointer"
            >
              <Truck className="w-4 h-4" /> Add Vehicle
            </button>
          </div>
        )}
      </div>

      {error && (
        <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-sm text-[#DC3545]">
          {error}
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="bg-white rounded-xl border border-gray-200 p-4">
          <div className="flex items-center justify-between text-xs text-gray-500">
            <span>Assets &amp; Vehicles</span>
            <Wrench className="w-4 h-4 text-[#E58A24]" />
          </div>
          <p className="text-xl font-bold text-[#17191C] mt-1 tabular-nums">
            {machinery.length} <span className="text-xs font-normal text-gray-500">Mach</span> ·{' '}
            {vehicles.length} <span className="text-xs font-normal text-gray-500">Veh</span>
          </p>
        </div>
        <div className="bg-amber-50/70 rounded-xl border border-amber-200 p-4">
          <div className="flex items-center justify-between text-xs text-amber-800 font-medium">
            <span>Total Diesel</span>
            <Fuel className="w-4 h-4 text-amber-700" />
          </div>
          <p className="text-xl font-bold text-[#17191C] mt-1 tabular-nums">
            {formatINR(fleetFuelSummary.diesel)}
          </p>
        </div>
        <div className="bg-yellow-50/70 rounded-xl border border-yellow-200 p-4">
          <div className="flex items-center justify-between text-xs text-yellow-800 font-medium">
            <span>Total Petrol</span>
            <Fuel className="w-4 h-4 text-yellow-700" />
          </div>
          <p className="text-xl font-bold text-[#17191C] mt-1 tabular-nums">
            {formatINR(fleetFuelSummary.petrol)}
          </p>
        </div>
        <div className="bg-blue-50/70 rounded-xl border border-blue-200 p-4">
          <div className="flex items-center justify-between text-xs text-blue-800 font-medium">
            <span>Repair &amp; Service</span>
            <Wrench className="w-4 h-4 text-blue-700" />
          </div>
          <p className="text-xl font-bold text-[#17191C] mt-1 tabular-nums">
            {formatINR(fleetFuelSummary.repairService)}
          </p>
        </div>
        <div className="bg-red-50/70 rounded-xl border border-red-200 p-4 col-span-2 lg:col-span-1">
          <div className="flex items-center justify-between text-xs text-red-700 font-medium">
            <span>Total Running Cost</span>
            <Fuel className="w-4 h-4 text-[#DC3545]" />
          </div>
          <p className="text-xl font-extrabold text-[#DC3545] mt-1 tabular-nums">
            {formatINR(fleetFuelSummary.total)}
          </p>
        </div>
      </div>

      {/* Tabs + View Mode + Search */}
      <div className="bg-white rounded-2xl border border-gray-200 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-100 pb-3">
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setActiveTab('machinery')}
              className={`px-4 py-2 rounded-lg text-sm font-semibold cursor-pointer transition-colors ${
                activeTab === 'machinery'
                  ? 'bg-[#17191C] text-white'
                  : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
              }`}
            >
              Machinery &amp; Plant Assets ({machinery.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('vehicles')}
              className={`px-4 py-2 rounded-lg text-sm font-semibold cursor-pointer transition-colors ${
                activeTab === 'vehicles'
                  ? 'bg-[#17191C] text-white'
                  : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
              }`}
            >
              Vehicles Register ({vehicles.length})
            </button>
          </div>

          <div className="inline-flex rounded-lg border border-gray-200 p-0.5 bg-gray-50">
            <button
              type="button"
              onClick={() => setViewMode('cards')}
              className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-semibold cursor-pointer ${
                viewMode === 'cards' ? 'bg-white shadow-xs text-[#17191C]' : 'text-gray-500'
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5" /> Cards
            </button>
            <button
              type="button"
              onClick={() => setViewMode('table')}
              className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-semibold cursor-pointer ${
                viewMode === 'table' ? 'bg-white shadow-xs text-[#17191C]' : 'text-gray-500'
              }`}
            >
              <List className="w-3.5 h-3.5" /> Table
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="relative sm:col-span-2">
            <Search className="w-4 h-4 text-gray-400 absolute left-3 top-3" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search machine name, registration number, or vehicle..."
              className="w-full pl-9 pr-3 py-2 rounded-lg border border-gray-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#E58A24]"
            />
          </div>
          {activeTab === 'machinery' && (
            <select
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value)}
              className="px-3 py-2 rounded-lg border border-gray-300 bg-white text-sm"
            >
              <option value="">All Asset Types</option>
              {MACHINERY_ASSET_TYPES.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          )}
        </div>
      </div>

      {/* Machinery Tab */}
      {activeTab === 'machinery' ? (
        viewMode === 'cards' ? (
          loading ? (
            <div className="bg-white rounded-2xl border border-gray-200 p-8 text-center text-gray-500">
              Loading machinery...
            </div>
          ) : filteredMachinery.length === 0 ? (
            <div className="bg-white rounded-2xl border border-gray-200 p-8 text-center text-gray-500">
              No machinery added yet. Click &ldquo;Add Machinery / Asset&rdquo; to register your crusher, JCB, loader, tractor, or generator.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {filteredMachinery.map((m) => {
                const st = costStatsByMachinery.get(m.id) || emptyAssetStats();
                return (
                  <div
                    key={m.id}
                    className="bg-white rounded-2xl border border-gray-200 p-5 shadow-xs flex flex-col justify-between gap-4"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h3 className="font-bold text-base text-[#17191C] truncate">{m.name}</h3>
                        <p className="text-xs text-gray-500">
                          {m.asset_type}
                          {m.registration_number ? ` · ${m.registration_number}` : ''} ·{' '}
                          {formatNumber(m.operating_hours)} hrs
                        </p>
                      </div>
                      <span
                        className={`inline-flex px-2.5 py-0.5 rounded-full text-xs font-semibold shrink-0 ${
                          m.status === 'Active'
                            ? 'bg-emerald-50 text-[#16834A]'
                            : m.status === 'Under Maintenance'
                            ? 'bg-amber-50 text-[#E58A24]'
                            : 'bg-gray-100 text-gray-500'
                        }`}
                      >
                        {m.status === 'Under Maintenance' ? 'Maintenance' : m.status}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-2.5 text-xs">
                      <div className="bg-amber-50/70 border border-amber-100 rounded-xl p-2.5">
                        <p className="text-amber-800">Diesel</p>
                        <p className="text-sm font-bold text-[#17191C] tabular-nums mt-0.5">
                          {formatINR(fromPaise(st.diesel))}
                        </p>
                      </div>
                      <div className="bg-yellow-50/70 border border-yellow-100 rounded-xl p-2.5">
                        <p className="text-yellow-800">Petrol</p>
                        <p className="text-sm font-bold text-[#17191C] tabular-nums mt-0.5">
                          {formatINR(fromPaise(st.petrol))}
                        </p>
                      </div>
                      <div className="bg-blue-50/70 border border-blue-100 rounded-xl p-2.5">
                        <p className="text-blue-800">Repair / Service</p>
                        <p className="text-sm font-bold text-[#17191C] tabular-nums mt-0.5">
                          {formatINR(fromPaise(st.repair + st.service))}
                        </p>
                      </div>
                      <div className="bg-red-50 border border-red-200 rounded-xl p-2.5">
                        <p className="text-red-700 font-medium">Total Running Cost</p>
                        <p className="text-sm font-extrabold text-[#DC3545] tabular-nums mt-0.5">
                          {formatINR(fromPaise(st.total))}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center justify-between pt-2 border-t border-gray-100">
                      <button
                        type="button"
                        onClick={() => setSelectedAsset({ kind: 'machinery', data: m })}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#17191C] hover:bg-black text-white text-xs font-semibold cursor-pointer"
                      >
                        <Eye className="w-3.5 h-3.5" /> Detail Ledger ({st.count})
                      </button>
                      {canEditAssets && (
                        <button
                          type="button"
                          onClick={() => openEditMach(m)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold text-gray-600 hover:bg-amber-50 hover:text-[#E58A24] cursor-pointer"
                        >
                          <Edit3 className="w-3.5 h-3.5" /> Edit
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )
        ) : (
          <div className="bg-white rounded-2xl border border-gray-200 overflow-hidden shadow-xs">
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-[#17191C] text-white text-xs uppercase">
                  <tr>
                    <th className="py-3 px-4">Asset Name &amp; Type</th>
                    <th className="py-3 px-4">Reg / ID</th>
                    <th className="py-3 px-4 text-right">Hours</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4 text-right">Diesel</th>
                    <th className="py-3 px-4 text-right">Petrol</th>
                    <th className="py-3 px-4 text-right">Repair &amp; Service</th>
                    <th className="py-3 px-4 text-right">Total Running Cost</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {loading ? (
                    <tr>
                      <td colSpan={9} className="py-8 text-center text-gray-500">
                        Loading machinery...
                      </td>
                    </tr>
                  ) : filteredMachinery.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="py-8 text-center text-gray-500">
                        No machinery added yet.
                      </td>
                    </tr>
                  ) : (
                    filteredMachinery.map((m) => {
                      const st = costStatsByMachinery.get(m.id) || emptyAssetStats();
                      return (
                        <tr key={m.id} className="hover:bg-gray-50">
                          <td className="py-3 px-4">
                            <p className="font-bold text-[#17191C]">{m.name}</p>
                            <p className="text-xs text-gray-500">{m.asset_type}</p>
                          </td>
                          <td className="py-3 px-4 text-gray-600">
                            <p className="font-mono text-xs">{m.registration_number || '—'}</p>
                            {m.identification_details && (
                              <p className="text-xs text-gray-400">{m.identification_details}</p>
                            )}
                          </td>
                          <td className="py-3 px-4 text-right tabular-nums text-gray-700">
                            {formatNumber(m.operating_hours)} hrs
                          </td>
                          <td className="py-3 px-4">
                            <span
                              className={`inline-flex px-2.5 py-0.5 rounded-full text-xs font-semibold ${
                                m.status === 'Active'
                                  ? 'bg-emerald-50 text-[#16834A]'
                                  : m.status === 'Under Maintenance'
                                  ? 'bg-amber-50 text-[#E58A24]'
                                  : 'bg-gray-100 text-gray-500'
                              }`}
                            >
                              {m.status === 'Under Maintenance' ? 'Maintenance' : m.status}
                            </span>
                          </td>
                          <td className="py-3 px-4 text-right tabular-nums">
                            {formatINR(fromPaise(st.diesel))}
                          </td>
                          <td className="py-3 px-4 text-right tabular-nums">
                            {formatINR(fromPaise(st.petrol))}
                          </td>
                          <td className="py-3 px-4 text-right tabular-nums">
                            {formatINR(fromPaise(st.repair + st.service))}
                          </td>
                          <td className="py-3 px-4 text-right font-bold text-[#DC3545] tabular-nums">
                            {formatINR(fromPaise(st.total))}
                          </td>
                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => setSelectedAsset({ kind: 'machinery', data: m })}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#17191C] hover:bg-black text-white text-xs font-semibold cursor-pointer"
                              >
                                <Eye className="w-3.5 h-3.5" /> Ledger ({st.count})
                              </button>
                              {canEditAssets && (
                                <button
                                  type="button"
                                  onClick={() => openEditMach(m)}
                                  className="p-1.5 rounded-lg text-gray-500 hover:bg-amber-50 hover:text-[#E58A24] cursor-pointer"
                                >
                                  <Edit3 className="w-4 h-4" />
                                </button>
                              )}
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
        )
      ) : viewMode === 'cards' ? (
        filteredVehicles.length === 0 ? (
          <div className="bg-white rounded-2xl border border-gray-200 p-8 text-center text-gray-500">
            No vehicles registered yet.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {filteredVehicles.map((v) => {
              const st = costStatsByVehicle.get(v.id) || emptyAssetStats();
              return (
                <div
                  key={v.id}
                  className="bg-white rounded-2xl border border-gray-200 p-5 shadow-xs flex flex-col justify-between gap-4"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="font-bold font-mono text-base text-[#17191C]">
                        {v.vehicle_number}
                      </h3>
                      <p className="text-xs text-gray-500">
                        {v.vehicle_type} · {v.owner_type}
                        {v.driver_name ? ` · Driver: ${v.driver_name}` : ''}
                      </p>
                    </div>
                    <span
                      className={`inline-flex px-2.5 py-0.5 rounded-full text-xs font-semibold shrink-0 ${
                        v.is_active
                          ? 'bg-emerald-50 text-[#16834A]'
                          : 'bg-gray-100 text-gray-500'
                      }`}
                    >
                      {v.is_active ? 'Active' : 'Inactive'}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5 text-xs">
                    <div className="bg-amber-50/70 border border-amber-100 rounded-xl p-2.5">
                      <p className="text-amber-800">Diesel</p>
                      <p className="text-sm font-bold text-[#17191C] tabular-nums mt-0.5">
                        {formatINR(fromPaise(st.diesel))}
                      </p>
                    </div>
                    <div className="bg-yellow-50/70 border border-yellow-100 rounded-xl p-2.5">
                      <p className="text-yellow-800">Petrol</p>
                      <p className="text-sm font-bold text-[#17191C] tabular-nums mt-0.5">
                        {formatINR(fromPaise(st.petrol))}
                      </p>
                    </div>
                    <div className="bg-blue-50/70 border border-blue-100 rounded-xl p-2.5">
                      <p className="text-blue-800">Repair / Service</p>
                      <p className="text-sm font-bold text-[#17191C] tabular-nums mt-0.5">
                        {formatINR(fromPaise(st.repair + st.service))}
                      </p>
                    </div>
                    <div className="bg-red-50 border border-red-200 rounded-xl p-2.5">
                      <p className="text-red-700 font-medium">Total Running Cost</p>
                      <p className="text-sm font-extrabold text-[#DC3545] tabular-nums mt-0.5">
                        {formatINR(fromPaise(st.total))}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center justify-between pt-2 border-t border-gray-100">
                    <button
                      type="button"
                      onClick={() => setSelectedAsset({ kind: 'vehicle', data: v })}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#17191C] hover:bg-black text-white text-xs font-semibold cursor-pointer"
                    >
                      <Eye className="w-3.5 h-3.5" /> Detail Ledger ({st.count})
                    </button>
                    {canEditAssets && (
                      <button
                        type="button"
                        onClick={() => openEditVeh(v)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold text-gray-600 hover:bg-amber-50 hover:text-[#E58A24] cursor-pointer"
                      >
                        <Edit3 className="w-3.5 h-3.5" /> Edit
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )
      ) : (
        <div className="bg-white rounded-2xl border border-gray-200 overflow-hidden shadow-xs">
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-[#17191C] text-white text-xs uppercase">
                <tr>
                  <th className="py-3 px-4">Vehicle Number</th>
                  <th className="py-3 px-4">Type &amp; Ownership</th>
                  <th className="py-3 px-4">Driver</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Diesel</th>
                  <th className="py-3 px-4 text-right">Petrol</th>
                  <th className="py-3 px-4 text-right">Repair &amp; Service</th>
                  <th className="py-3 px-4 text-right">Total Running Cost</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {filteredVehicles.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="py-8 text-center text-gray-500">
                      No vehicles registered yet.
                    </td>
                  </tr>
                ) : (
                  filteredVehicles.map((v) => {
                    const st = costStatsByVehicle.get(v.id) || emptyAssetStats();
                    return (
                      <tr key={v.id} className="hover:bg-gray-50">
                        <td className="py-3 px-4 font-bold font-mono text-[#17191C]">
                          {v.vehicle_number}
                        </td>
                        <td className="py-3 px-4">
                          <span>{v.vehicle_type}</span>
                          <span className="ml-2 text-xs px-2 py-0.5 rounded bg-gray-100 text-gray-600">
                            {v.owner_type}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-gray-600">
                          {v.driver_name || '—'} {v.driver_phone ? `(${v.driver_phone})` : ''}
                        </td>
                        <td className="py-3 px-4">
                          <span
                            className={`inline-flex px-2.5 py-0.5 rounded-full text-xs font-semibold ${
                              v.is_active
                                ? 'bg-emerald-50 text-[#16834A]'
                                : 'bg-gray-100 text-gray-500'
                            }`}
                          >
                            {v.is_active ? 'Active' : 'Inactive'}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-right tabular-nums">
                          {formatINR(fromPaise(st.diesel))}
                        </td>
                        <td className="py-3 px-4 text-right tabular-nums">
                          {formatINR(fromPaise(st.petrol))}
                        </td>
                        <td className="py-3 px-4 text-right tabular-nums">
                          {formatINR(fromPaise(st.repair + st.service))}
                        </td>
                        <td className="py-3 px-4 text-right font-bold text-[#DC3545] tabular-nums">
                          {formatINR(fromPaise(st.total))}
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setSelectedAsset({ kind: 'vehicle', data: v })}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#17191C] hover:bg-black text-white text-xs font-semibold cursor-pointer"
                            >
                              <Eye className="w-3.5 h-3.5" /> Ledger ({st.count})
                            </button>
                            {canEditAssets && (
                              <button
                                type="button"
                                onClick={() => openEditVeh(v)}
                                className="p-1.5 rounded-lg text-gray-500 hover:bg-amber-50 hover:text-[#E58A24] cursor-pointer"
                              >
                                <Edit3 className="w-4 h-4" />
                              </button>
                            )}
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
      )}

      {/* Add/Edit Machinery Modal */}
      {machModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white rounded-2xl shadow-xl overflow-hidden">
            <div className="bg-[#17191C] text-white px-5 py-4 flex items-center justify-between">
              <h3 className="font-bold">
                {editingMach ? `Edit ${editingMach.name}` : 'Add Machinery / Fleet Asset'}
              </h3>
              <button type="button" onClick={() => setMachModalOpen(false)} className="cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSaveMachinery} className="p-5 space-y-3.5 text-sm">
              {machModalError && (
                <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-[#DC3545] font-medium">
                  {machModalError}
                </div>
              )}
              <div>
                <label className="block font-medium text-gray-700 mb-1">Machine / Asset Name *</label>
                <input
                  type="text"
                  required
                  value={machForm.name}
                  onChange={(e) => setMachForm({ ...machForm, name: e.target.value })}
                  placeholder="e.g. Crusher Machine / JCB / Tractor 1"
                  className="w-full px-3.5 py-2.5 rounded-lg border border-gray-300"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-gray-700 mb-1">Asset Type *</label>
                  <select
                    value={machForm.asset_type}
                    onChange={(e) => setMachForm({ ...machForm, asset_type: e.target.value })}
                    className="w-full px-3 py-2.5 rounded-lg border border-gray-300 bg-white"
                  >
                    {MACHINERY_ASSET_TYPES.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-gray-700 mb-1">Status *</label>
                  <select
                    value={machForm.status}
                    onChange={(e) => setMachForm({ ...machForm, status: e.target.value })}
                    className="w-full px-3 py-2.5 rounded-lg border border-gray-300 bg-white"
                  >
                    {STATUS_OPTIONS.map((s) => (
                      <option key={s.value} value={s.value}>
                        {s.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-gray-700 mb-1">Registration / Serial No</label>
                  <input
                    type="text"
                    value={machForm.registration_number}
                    onChange={(e) => setMachForm({ ...machForm, registration_number: e.target.value })}
                    className="w-full px-3 py-2.5 rounded-lg border border-gray-300"
                  />
                </div>
                <div>
                  <label className="block font-medium text-gray-700 mb-1">Operating Hours</label>
                  <input
                    type="number"
                    min="0"
                    step="0.5"
                    value={machForm.operating_hours}
                    onChange={(e) => setMachForm({ ...machForm, operating_hours: e.target.value })}
                    className="w-full px-3 py-2.5 rounded-lg border border-gray-300 tabular-nums"
                  />
                </div>
              </div>
              <div>
                <label className="block font-medium text-gray-700 mb-1">Identification Details</label>
                <input
                  type="text"
                  value={machForm.identification_details}
                  onChange={(e) => setMachForm({ ...machForm, identification_details: e.target.value })}
                  placeholder="Engine no, capacity, model year, etc."
                  className="w-full px-3.5 py-2.5 rounded-lg border border-gray-300"
                />
              </div>
              <div>
                <label className="block font-medium text-gray-700 mb-1">Notes</label>
                <input
                  type="text"
                  value={machForm.notes}
                  onChange={(e) => setMachForm({ ...machForm, notes: e.target.value })}
                  className="w-full px-3.5 py-2.5 rounded-lg border border-gray-300"
                />
              </div>
              <div className="flex gap-2 pt-2">
                <button
                  type="submit"
                  disabled={savingMach}
                  className="flex-1 py-2.5 rounded-lg bg-[#E58A24] hover:bg-[#CF7816] text-white font-semibold cursor-pointer"
                >
                  {savingMach ? 'Saving...' : 'Save Asset'}
                </button>
                <button
                  type="button"
                  onClick={() => setMachModalOpen(false)}
                  className="px-4 py-2.5 rounded-lg border border-gray-300 font-semibold text-gray-700 cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Add/Edit Vehicle Modal */}
      {vehModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white rounded-2xl shadow-xl overflow-hidden">
            <div className="bg-[#17191C] text-white px-5 py-4 flex items-center justify-between">
              <h3 className="font-bold">{editingVeh ? `Edit ${editingVeh.vehicle_number}` : 'Add Vehicle'}</h3>
              <button type="button" onClick={() => setVehModalOpen(false)} className="cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSaveVehicle} className="p-5 space-y-3.5 text-sm">
              {vehModalError && (
                <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-[#DC3545] font-medium">
                  {vehModalError}
                </div>
              )}
              <div>
                <label className="block font-medium text-gray-700 mb-1">Vehicle Number *</label>
                <input
                  type="text"
                  required
                  value={vehForm.vehicle_number}
                  onChange={(e) => setVehForm({ ...vehForm, vehicle_number: e.target.value.toUpperCase() })}
                  placeholder="KA-01-AB-1234"
                  className="w-full px-3.5 py-2.5 rounded-lg border border-gray-300 uppercase"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-gray-700 mb-1">Vehicle Type</label>
                  <select
                    value={vehForm.vehicle_type}
                    onChange={(e) => setVehForm({ ...vehForm, vehicle_type: e.target.value })}
                    className="w-full px-3 py-2.5 rounded-lg border border-gray-300 bg-white"
                  >
                    {vehicleTypes.map((vt) => (
                      <option key={vt} value={vt}>
                        {vt}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-gray-700 mb-1">Ownership</label>
                  <select
                    value={vehForm.owner_type}
                    onChange={(e) => setVehForm({ ...vehForm, owner_type: e.target.value })}
                    className="w-full px-3 py-2.5 rounded-lg border border-gray-300 bg-white"
                  >
                    <option value="OWNED">OWNED</option>
                    <option value="HIRED">HIRED</option>
                    <option value="CUSTOMER">CUSTOMER</option>
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-gray-700 mb-1">Driver Name</label>
                  <input
                    type="text"
                    value={vehForm.driver_name}
                    onChange={(e) => setVehForm({ ...vehForm, driver_name: e.target.value })}
                    className="w-full px-3 py-2.5 rounded-lg border border-gray-300"
                  />
                </div>
                <div>
                  <label className="block font-medium text-gray-700 mb-1">Driver Phone</label>
                  <input
                    type="tel"
                    value={vehForm.driver_phone}
                    onChange={(e) => setVehForm({ ...vehForm, driver_phone: e.target.value })}
                    className="w-full px-3 py-2.5 rounded-lg border border-gray-300"
                  />
                </div>
              </div>
              <div className="flex gap-2 pt-2">
                <button
                  type="submit"
                  disabled={savingVeh}
                  className="flex-1 py-2.5 rounded-lg bg-[#E58A24] hover:bg-[#CF7816] text-white font-semibold cursor-pointer"
                >
                  {savingVeh ? 'Saving...' : 'Save Vehicle'}
                </button>
                <button
                  type="button"
                  onClick={() => setVehModalOpen(false)}
                  className="px-4 py-2.5 rounded-lg border border-gray-300 font-semibold text-gray-700 cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Linked Cost & Maintenance History Modal */}
      {selectedAsset && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4 overflow-y-auto">
          <div className="w-full max-w-4xl bg-white rounded-2xl shadow-xl overflow-hidden my-8">
            <div className="bg-[#17191C] text-white px-6 py-4 flex items-center justify-between gap-3">
              <div>
                <h3 className="font-bold text-lg">
                  {selectedAsset.kind === 'machinery'
                    ? selectedAsset.data.name
                    : selectedAsset.data.vehicle_number}{' '}
                  — Operating &amp; Fuel Ledger
                </h3>
                <p className="text-xs text-gray-300">
                  {selectedAsset.kind === 'machinery'
                    ? `${selectedAsset.data.asset_type} · ${selectedAsset.data.registration_number || 'No Reg No'}`
                    : `${selectedAsset.data.vehicle_type} · ${selectedAsset.data.owner_type}`}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setIdempotencyKey(newIdempotencyKey());
                    setLogExpOpen((v) => !v);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#E58A24] hover:bg-[#CF7816] text-white text-xs font-semibold cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" /> Log Asset Expense
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedAsset(null);
                    setLogExpOpen(false);
                  }}
                  className="cursor-pointer p-1"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="p-6 space-y-5 max-h-[78vh] overflow-y-auto">
              {/* Cost Breakdown Cards */}
              <div className="grid grid-cols-2 sm:grid-cols-6 gap-3">
                <div className="bg-amber-50/70 rounded-xl border border-amber-200 p-3">
                  <p className="text-xs text-amber-800">Diesel</p>
                  <p className="text-base font-bold text-[#17191C] tabular-nums">
                    {formatINR(selectedAssetStats.diesel)}
                  </p>
                </div>
                <div className="bg-yellow-50/70 rounded-xl border border-yellow-200 p-3">
                  <p className="text-xs text-yellow-800">Petrol</p>
                  <p className="text-base font-bold text-[#17191C] tabular-nums">
                    {formatINR(selectedAssetStats.petrol)}
                  </p>
                </div>
                <div className="bg-blue-50/70 rounded-xl border border-blue-200 p-3">
                  <p className="text-xs text-blue-800">Repair</p>
                  <p className="text-base font-bold text-[#17191C] tabular-nums">
                    {formatINR(selectedAssetStats.repair)}
                  </p>
                </div>
                <div className="bg-gray-50 rounded-xl border border-gray-200 p-3">
                  <p className="text-xs text-gray-500">Service / Spares</p>
                  <p className="text-base font-bold text-[#17191C] tabular-nums">
                    {formatINR(selectedAssetStats.service)}
                  </p>
                </div>
                <div className="bg-gray-50 rounded-xl border border-gray-200 p-3">
                  <p className="text-xs text-gray-500">Other</p>
                  <p className="text-base font-bold text-[#17191C] tabular-nums">
                    {formatINR(selectedAssetStats.other)}
                  </p>
                </div>
                <div className="bg-red-50 rounded-xl border border-red-200 p-3 col-span-2 sm:col-span-1">
                  <p className="text-xs text-red-700 font-medium">Total Running</p>
                  <p className="text-base font-extrabold text-[#DC3545] tabular-nums">
                    {formatINR(selectedAssetStats.total)}
                  </p>
                </div>
              </div>

              {/* Inline Single-Source Expense Logger */}
              {logExpOpen && (
                <form
                  onSubmit={handleLogAssetExpense}
                  className="bg-amber-50/60 border border-amber-200 rounded-xl p-4 space-y-3 text-sm"
                >
                  {expModalError && (
                    <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-[#DC3545] font-medium">
                      {expModalError}
                    </div>
                  )}
                  <p className="font-bold text-[#17191C] text-xs uppercase tracking-wide">
                    Log Expense (writes once to shared Expenses register)
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-5 gap-3">
                    <input
                      type="date"
                      required
                      value={expForm.expense_date}
                      onChange={(e) => setExpForm({ ...expForm, expense_date: e.target.value })}
                      className="px-3 py-2 rounded-lg border border-gray-300 bg-white"
                    />
                    <select
                      value={expForm.category}
                      onChange={(e) => {
                        const nextCat = e.target.value;
                        const cfg = getCategoryConfig(nextCat);
                        setExpForm({
                          ...expForm,
                          category: nextCat,
                          subcategory: cfg.defaultSubcategory,
                        });
                      }}
                      className="px-3 py-2 rounded-lg border border-gray-300 bg-white"
                    >
                      {ASSET_EXPENSE_CATEGORIES.map((c) => (
                        <option key={c.value} value={c.value}>
                          {c.label}
                        </option>
                      ))}
                    </select>
                    <select
                      value={expForm.subcategory}
                      onChange={(e) => setExpForm({ ...expForm, subcategory: e.target.value })}
                      className="px-3 py-2 rounded-lg border border-gray-300 bg-white"
                    >
                      {getSubcategoriesForCategory(expForm.category).map((sub) => (
                        <option key={sub} value={sub}>
                          {sub}
                        </option>
                      ))}
                    </select>
                    <input
                      type="number"
                      min="0.01"
                      step="0.01"
                      required
                      placeholder="Amount (₹)"
                      value={expForm.amount}
                      onChange={(e) => setExpForm({ ...expForm, amount: e.target.value })}
                      className="px-3 py-2 rounded-lg border border-gray-300 bg-white tabular-nums"
                    />
                    <select
                      value={expForm.payment_mode}
                      onChange={(e) => setExpForm({ ...expForm, payment_mode: e.target.value })}
                      className="px-3 py-2 rounded-lg border border-gray-300 bg-white"
                    >
                      <option value="Cash">Cash</option>
                      <option value="UPI">UPI</option>
                      <option value="Bank transfer">Bank transfer</option>
                    </select>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <input
                      type="text"
                      required
                      placeholder="Description (e.g. 50L Diesel / Hydraulic oil & filter change)"
                      value={expForm.description}
                      onChange={(e) => setExpForm({ ...expForm, description: e.target.value })}
                      className="px-3 py-2 rounded-lg border border-gray-300 bg-white"
                    />
                    <input
                      type="text"
                      placeholder="Remarks (optional)"
                      value={expForm.remarks}
                      onChange={(e) => setExpForm({ ...expForm, remarks: e.target.value })}
                      className="px-3 py-2 rounded-lg border border-gray-300 bg-white"
                    />
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="submit"
                      disabled={savingExp}
                      className="px-4 py-2 rounded-lg bg-[#E58A24] hover:bg-[#CF7816] text-white font-semibold text-xs cursor-pointer"
                    >
                      {savingExp ? 'Saving...' : 'Save Linked Expense'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setLogExpOpen(false)}
                      className="px-3 py-2 rounded-lg border border-gray-300 bg-white text-xs font-semibold cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              )}

              {/* Chronological Log */}
              <div className="border border-gray-200 rounded-xl overflow-x-auto">
                <table className="w-full text-xs sm:text-sm text-left">
                  <thead className="bg-gray-50 text-xs uppercase text-gray-600 border-b border-gray-200">
                    <tr>
                      <th className="py-2.5 px-3">Date &amp; ID</th>
                      <th className="py-2.5 px-3">Category &amp; Subcategory</th>
                      <th className="py-2.5 px-3">Description</th>
                      <th className="py-2.5 px-3">Mode</th>
                      <th className="py-2.5 px-3 text-right">Amount</th>
                      <th className="py-2.5 px-3 text-center">Receipt</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {selectedAssetExpenses.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-6 text-center text-gray-500">
                          No expenses linked to this asset yet.
                        </td>
                      </tr>
                    ) : (
                      selectedAssetExpenses.map((e) => (
                        <tr key={e.id}>
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            <p className="font-semibold">{formatDate(e.expense_date, dateFormat)}</p>
                            <p className="text-[11px] text-gray-500 font-mono">{e.expense_code}</p>
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            <p className="font-semibold text-[#17191C]">{e.normCategory}</p>
                            <p className="text-xs text-gray-500">{e.normSubcategory}</p>
                          </td>
                          <td className="py-2.5 px-3">
                            <p>{e.description}</p>
                            {e.remarks && <p className="text-xs text-gray-500">{e.remarks}</p>}
                          </td>
                          <td className="py-2.5 px-3">{e.payment_mode}</td>
                          <td className="py-2.5 px-3 text-right font-bold text-[#DC3545] tabular-nums">
                            {formatINR(e.amount)}
                          </td>
                          <td className="py-2.5 px-3 text-center">
                            {e.receipt_path ? (
                              <button
                                type="button"
                                onClick={() => handleViewReceipt(e.receipt_path)}
                                className="text-xs font-semibold text-[#E58A24] hover:underline cursor-pointer"
                              >
                                View
                              </button>
                            ) : (
                              '—'
                            )}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
