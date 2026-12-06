import { useEffect, useState } from 'react';
import {
  Building2,
  CheckCircle2,
  Layers,
  Plus,
  Save,
  Truck,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { supabase } from '../lib/supabase';
import { formatINR } from '../lib/formatters';

export default function SettingsPage() {
  const { business, businessId, settings, refreshWorkspace } = useAuth();
  const { showError, showSuccess } = useToast();

  // Business Details
  const [bizForm, setBizForm] = useState({
    name: '',
    address: '',
    phone: '',
    email: '',
    gst_number: '',
  });

  // General Settings
  const [cfgForm, setCfgForm] = useState({
    currency_code: 'INR',
    currency_symbol: '₹',
    date_format: 'DD/MM/YYYY',
    weekly_salary_start_day: 1,
    default_cft_rate: 0,
    enable_attendance: false,
    enable_overtime: false,
  });

  const [vehicleTypes, setVehicleTypes] = useState(['Tractor', 'Tipper', 'Tripper', 'Other']);
  const [newVehicleType, setNewVehicleType] = useState('');

  // Materials
  const [materials, setMaterials] = useState([]);
  const [loadingMats, setLoadingMats] = useState(true);
  const [newMat, setNewMat] = useState({ name: '', default_rate_per_cft: '' });
  const [editingMatId, setEditingMatId] = useState(null);
  const [editMatForm, setEditMatForm] = useState({ name: '', default_rate_per_cft: '' });

  const [savingBiz, setSavingBiz] = useState(false);
  const [savingCfg, setSavingCfg] = useState(false);
  const [savingMat, setSavingMat] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (business) {
      setBizForm({
        name: business.name || '',
        address: business.address || '',
        phone: business.phone || '',
        email: business.email || '',
        gst_number: business.gst_number || '',
      });
    }
    if (settings) {
      setCfgForm({
        currency_code: settings.currency_code || 'INR',
        currency_symbol: settings.currency_symbol || '₹',
        date_format: settings.date_format || 'DD/MM/YYYY',
        weekly_salary_start_day: settings.weekly_salary_start_day ?? 1,
        default_cft_rate: settings.default_cft_rate ?? 0,
        enable_attendance: Boolean(settings.enable_attendance),
        enable_overtime: Boolean(settings.enable_overtime),
      });
      if (Array.isArray(settings.vehicle_types) && settings.vehicle_types.length > 0) {
        setVehicleTypes(settings.vehicle_types);
      }
    }
  }, [business, settings]);

  const loadMaterials = async () => {
    if (!businessId || !supabase) return;
    setLoadingMats(true);
    const { data, error: err } = await supabase
      .from('material_types')
      .select('*')
      .eq('business_id', businessId)
      .order('name', { ascending: true });
    if (err) setError(err.message);
    else setMaterials(data || []);
    setLoadingMats(false);
  };

  useEffect(() => {
    loadMaterials();
  }, [businessId]);

  const flashSuccess = (msg) => {
    setError('');
    setMessage(msg);
    showSuccess(msg);
    setTimeout(() => setMessage(''), 3500);
  };

  const reportError = (err) => {
    const msg = typeof err === 'string' ? err : err?.message || 'Action failed.';
    setError(msg);
    showError(msg);
  };

  const handleSaveBusiness = async (e) => {
    e.preventDefault();
    setSavingBiz(true);
    setError('');
    try {
      const { error: err } = await supabase
        .from('businesses')
        .update({
          name: bizForm.name.trim(),
          address: bizForm.address.trim() || null,
          phone: bizForm.phone.trim() || null,
          email: bizForm.email.trim() || null,
          gst_number: bizForm.gst_number.trim() || null,
        })
        .eq('id', businessId);
      if (err) throw err;
      await refreshWorkspace();
      flashSuccess('Business profile updated.');
    } catch (err) {
      reportError(err);
    } finally {
      setSavingBiz(false);
    }
  };

  const handleSaveConfig = async (e) => {
    e.preventDefault();
    setSavingCfg(true);
    setError('');
    try {
      const { error: err } = await supabase
        .from('business_settings')
        .update({
          currency_code: cfgForm.currency_code,
          currency_symbol: cfgForm.currency_symbol,
          date_format: cfgForm.date_format,
          weekly_salary_start_day: Number(cfgForm.weekly_salary_start_day),
          default_cft_rate: Number(cfgForm.default_cft_rate || 0),
          enable_attendance: cfgForm.enable_attendance,
          enable_overtime: cfgForm.enable_overtime,
          vehicle_types: vehicleTypes,
        })
        .eq('business_id', businessId);
      if (err) throw err;
      await refreshWorkspace();
      flashSuccess('Preferences & Vehicle Types saved.');
    } catch (err) {
      reportError(err);
    } finally {
      setSavingCfg(false);
    }
  };

  const handleAddVehicleType = () => {
    const clean = newVehicleType.trim();
    if (!clean) return;
    if (vehicleTypes.some((v) => v.toLowerCase() === clean.toLowerCase())) {
      setError('That vehicle type already exists.');
      return;
    }
    setError('');
    setVehicleTypes([...vehicleTypes, clean]);
    setNewVehicleType('');
  };

  const handleRemoveVehicleType = (typeToRemove) => {
    if (vehicleTypes.length <= 1) {
      setError('At least one vehicle type must remain.');
      return;
    }
    setVehicleTypes(vehicleTypes.filter((v) => v !== typeToRemove));
  };

  const handleAddMaterial = async (e) => {
    e.preventDefault();
    if (!newMat.name.trim()) return;
    setSavingMat(true);
    setError('');
    try {
      const { error: err } = await supabase.from('material_types').insert({
        business_id: businessId,
        name: newMat.name.trim(),
        default_rate_per_cft: Number(newMat.default_rate_per_cft || 0),
        is_active: true,
      });
      if (err) throw err;
      setNewMat({ name: '', default_rate_per_cft: '' });
      await loadMaterials();
      flashSuccess('Material type added.');
    } catch (err) {
      reportError(err);
    } finally {
      setSavingMat(false);
    }
  };

  const handleSaveEditMaterial = async (id) => {
    setSavingMat(true);
    setError('');
    try {
      const { error: err } = await supabase
        .from('material_types')
        .update({
          name: editMatForm.name.trim(),
          default_rate_per_cft: Number(editMatForm.default_rate_per_cft || 0),
        })
        .eq('id', id)
        .eq('business_id', businessId);
      if (err) throw err;
      setEditingMatId(null);
      await loadMaterials();
      flashSuccess('Material updated.');
    } catch (err) {
      reportError(err);
    } finally {
      setSavingMat(false);
    }
  };

  const handleToggleMaterial = async (mat) => {
    setError('');
    const { error: err } = await supabase
      .from('material_types')
      .update({ is_active: !mat.is_active })
      .eq('id', mat.id)
      .eq('business_id', businessId);
    if (err) setError(err.message);
    else loadMaterials();
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl sm:text-2xl font-bold text-[#17191C]">Settings &amp; Masters</h1>
        <p className="text-sm text-gray-600 mt-0.5">
          Manage your stone crusher business profile, material rates, vehicle types, and payroll week rules.
        </p>
      </div>

      {error && (
        <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-sm text-[#DC3545]">
          {error}
        </div>
      )}
      {message && (
        <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-sm text-[#16834A] flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{message}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Business Details */}
        <form
          onSubmit={handleSaveBusiness}
          className="bg-white rounded-2xl border border-gray-200 p-6 space-y-4 shadow-xs"
        >
          <div className="flex items-center gap-2.5 pb-2 border-b border-gray-100">
            <Building2 className="w-5 h-5 text-[#E58A24]" />
            <h2 className="text-base font-bold text-[#17191C]">Business Profile</h2>
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Business Name *</label>
            <input
              type="text"
              required
              value={bizForm.name}
              onChange={(e) => setBizForm({ ...bizForm, name: e.target.value })}
              className="w-full px-3.5 py-2.5 rounded-lg border border-gray-300 focus:outline-none focus:ring-2 focus:ring-[#E58A24]"
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Site Address</label>
            <textarea
              rows={2}
              value={bizForm.address}
              onChange={(e) => setBizForm({ ...bizForm, address: e.target.value })}
              className="w-full px-3.5 py-2 rounded-lg border border-gray-300 focus:outline-none focus:ring-2 focus:ring-[#E58A24]"
              placeholder="Village / Highway / District"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Contact Phone</label>
              <input
                type="text"
                value={bizForm.phone}
                onChange={(e) => setBizForm({ ...bizForm, phone: e.target.value })}
                className="w-full px-3.5 py-2.5 rounded-lg border border-gray-300 focus:outline-none focus:ring-2 focus:ring-[#E58A24]"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">GST / Tax Number</label>
              <input
                type="text"
                value={bizForm.gst_number}
                onChange={(e) => setBizForm({ ...bizForm, gst_number: e.target.value })}
                className="w-full px-3.5 py-2.5 rounded-lg border border-gray-300 focus:outline-none focus:ring-2 focus:ring-[#E58A24]"
              />
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Business Email</label>
            <input
              type="email"
              value={bizForm.email}
              onChange={(e) => setBizForm({ ...bizForm, email: e.target.value })}
              className="w-full px-3.5 py-2.5 rounded-lg border border-gray-300 focus:outline-none focus:ring-2 focus:ring-[#E58A24]"
            />
          </div>

          <button
            type="submit"
            disabled={savingBiz}
            className="inline-flex items-center gap-2 py-2.5 px-5 rounded-lg bg-[#E58A24] hover:bg-[#CF7816] text-white text-sm font-semibold cursor-pointer disabled:opacity-60"
          >
            <Save className="w-4 h-4" />
            {savingBiz ? 'Saving...' : 'Save Business Profile'}
          </button>
        </form>

        {/* Format, Payroll & Vehicle Types */}
        <form
          onSubmit={handleSaveConfig}
          className="bg-white rounded-2xl border border-gray-200 p-6 space-y-4 shadow-xs"
        >
          <div className="flex items-center gap-2.5 pb-2 border-b border-gray-100">
            <Truck className="w-5 h-5 text-[#E58A24]" />
            <h2 className="text-base font-bold text-[#17191C]">Formats, Payroll &amp; Vehicle Types</h2>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Currency</label>
              <input
                type="text"
                readOnly
                value="INR (₹)"
                className="w-full px-3.5 py-2.5 rounded-lg border border-gray-200 bg-gray-50 text-gray-600"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Date Format</label>
              <select
                value={cfgForm.date_format}
                onChange={(e) => setCfgForm({ ...cfgForm, date_format: e.target.value })}
                className="w-full px-3.5 py-2.5 rounded-lg border border-gray-300 bg-white focus:outline-none focus:ring-2 focus:ring-[#E58A24]"
              >
                <option value="DD/MM/YYYY">DD/MM/YYYY (India)</option>
                <option value="YYYY-MM-DD">YYYY-MM-DD</option>
                <option value="MM/DD/YYYY">MM/DD/YYYY</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Weekly Salary Start Day</label>
              <select
                value={cfgForm.weekly_salary_start_day}
                onChange={(e) => setCfgForm({ ...cfgForm, weekly_salary_start_day: Number(e.target.value) })}
                className="w-full px-3.5 py-2.5 rounded-lg border border-gray-300 bg-white focus:outline-none focus:ring-2 focus:ring-[#E58A24]"
              >
                <option value={1}>Monday</option>
                <option value={0}>Sunday</option>
                <option value={6}>Saturday</option>
              </select>
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Fallback CFT Rate (₹)</label>
              <input
                type="number"
                min="0"
                step="0.01"
                value={cfgForm.default_cft_rate}
                onChange={(e) => setCfgForm({ ...cfgForm, default_cft_rate: e.target.value })}
                className="w-full px-3.5 py-2.5 rounded-lg border border-gray-300 focus:outline-none focus:ring-2 focus:ring-[#E58A24]"
              />
            </div>
          </div>

          <div className="flex flex-wrap gap-4 pt-1">
            <label className="inline-flex items-center gap-2 text-sm text-gray-700 cursor-pointer">
              <input
                type="checkbox"
                checked={cfgForm.enable_attendance}
                onChange={(e) => setCfgForm({ ...cfgForm, enable_attendance: e.target.checked })}
                className="rounded border-gray-300 text-[#E58A24] focus:ring-[#E58A24]"
              />
              Enable Attendance Days in Weekly Salary
            </label>
            <label className="inline-flex items-center gap-2 text-sm text-gray-700 cursor-pointer">
              <input
                type="checkbox"
                checked={cfgForm.enable_overtime}
                onChange={(e) => setCfgForm({ ...cfgForm, enable_overtime: e.target.checked })}
                className="rounded border-gray-300 text-[#E58A24] focus:ring-[#E58A24]"
              />
              Enable Overtime in Weekly Salary
            </label>
          </div>

          <div className="pt-2 border-t border-gray-100">
            <label className="block text-sm font-medium text-gray-700 mb-2">
              Vehicle Types (used in Trip Entry)
            </label>
            <div className="flex flex-wrap gap-2 mb-3">
              {vehicleTypes.map((vt) => (
                <span
                  key={vt}
                  className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-gray-100 text-xs font-semibold text-[#17191C] border border-gray-200"
                >
                  {vt}
                  <button
                    type="button"
                    onClick={() => handleRemoveVehicleType(vt)}
                    className="text-gray-400 hover:text-[#DC3545] cursor-pointer"
                    title={`Remove ${vt}`}
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </span>
              ))}
            </div>
            <div className="flex gap-2">
              <input
                type="text"
                value={newVehicleType}
                onChange={(e) => setNewVehicleType(e.target.value)}
                placeholder="Add vehicle type (e.g. Hyva)"
                className="flex-1 px-3 py-2 rounded-lg border border-gray-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#E58A24]"
              />
              <button
                type="button"
                onClick={handleAddVehicleType}
                className="px-3.5 py-2 rounded-lg bg-[#17191C] text-white text-sm font-semibold hover:bg-black cursor-pointer"
              >
                Add
              </button>
            </div>
            <p className="text-[11px] text-gray-500 mt-1">
              Click “Save Preferences” below after adding or removing vehicle types.
            </p>
          </div>

          <button
            type="submit"
            disabled={savingCfg}
            className="inline-flex items-center gap-2 py-2.5 px-5 rounded-lg bg-[#E58A24] hover:bg-[#CF7816] text-white text-sm font-semibold cursor-pointer disabled:opacity-60"
          >
            <Save className="w-4 h-4" />
            {savingCfg ? 'Saving...' : 'Save Preferences'}
          </button>
        </form>
      </div>

      {/* Material Types Master */}
      <div className="bg-white rounded-2xl border border-gray-200 p-6 shadow-xs space-y-4">
        <div className="flex items-center justify-between flex-wrap gap-2 pb-2 border-b border-gray-100">
          <div className="flex items-center gap-2.5">
            <Layers className="w-5 h-5 text-[#E58A24]" />
            <div>
              <h2 className="text-base font-bold text-[#17191C]">Material Types &amp; Default CFT Rates</h2>
              <p className="text-xs text-gray-500">
                Rates auto-fill when entering trips (operators can still adjust per load if needed).
              </p>
            </div>
          </div>
        </div>

        <form onSubmit={handleAddMaterial} className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <input
            type="text"
            required
            value={newMat.name}
            onChange={(e) => setNewMat({ ...newMat, name: e.target.value })}
            placeholder="Material name (e.g. 6mm grit)"
            className="px-3.5 py-2.5 rounded-lg border border-gray-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#E58A24]"
          />
          <input
            type="number"
            min="0"
            step="0.01"
            required
            value={newMat.default_rate_per_cft}
            onChange={(e) => setNewMat({ ...newMat, default_rate_per_cft: e.target.value })}
            placeholder="Default rate per CFT (₹)"
            className="px-3.5 py-2.5 rounded-lg border border-gray-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#E58A24]"
          />
          <button
            type="submit"
            disabled={savingMat}
            className="inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg bg-[#E58A24] hover:bg-[#CF7816] text-white text-sm font-semibold cursor-pointer disabled:opacity-60"
          >
            <Plus className="w-4 h-4" /> Add Material Type
          </button>
        </form>

        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="bg-gray-50 text-xs uppercase text-gray-600 border-y border-gray-200">
              <tr>
                <th className="py-3 px-4">Material Name</th>
                <th className="py-3 px-4">Default Rate / CFT</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {loadingMats ? (
                <tr>
                  <td colSpan={4} className="py-6 text-center text-gray-500">
                    Loading materials...
                  </td>
                </tr>
              ) : materials.length === 0 ? (
                <tr>
                  <td colSpan={4} className="py-6 text-center text-gray-500">
                    No material types found. Add your first material above.
                  </td>
                </tr>
              ) : (
                materials.map((mat) => (
                  <tr key={mat.id} className="hover:bg-gray-50/70">
                    <td className="py-3 px-4 font-medium text-[#17191C]">
                      {editingMatId === mat.id ? (
                        <input
                          type="text"
                          value={editMatForm.name}
                          onChange={(e) => setEditMatForm({ ...editMatForm, name: e.target.value })}
                          className="px-2.5 py-1.5 rounded border border-gray-300 text-sm w-full max-w-xs"
                        />
                      ) : (
                        mat.name
                      )}
                    </td>
                    <td className="py-3 px-4 tabular-nums">
                      {editingMatId === mat.id ? (
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={editMatForm.default_rate_per_cft}
                          onChange={(e) =>
                            setEditMatForm({ ...editMatForm, default_rate_per_cft: e.target.value })
                          }
                          className="px-2.5 py-1.5 rounded border border-gray-300 text-sm w-32"
                        />
                      ) : (
                        formatINR(mat.default_rate_per_cft)
                      )}
                    </td>
                    <td className="py-3 px-4">
                      <span
                        className={`inline-flex px-2.5 py-0.5 rounded-full text-xs font-semibold ${
                          mat.is_active
                            ? 'bg-emerald-50 text-[#16834A]'
                            : 'bg-gray-100 text-gray-500'
                        }`}
                      >
                        {mat.is_active ? 'Active' : 'Inactive'}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right space-x-2">
                      {editingMatId === mat.id ? (
                        <>
                          <button
                            type="button"
                            onClick={() => handleSaveEditMaterial(mat.id)}
                            className="text-xs font-semibold text-[#16834A] hover:underline cursor-pointer"
                          >
                            Save
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingMatId(null)}
                            className="text-xs font-semibold text-gray-500 hover:underline cursor-pointer"
                          >
                            Cancel
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingMatId(mat.id);
                              setEditMatForm({
                                name: mat.name,
                                default_rate_per_cft: mat.default_rate_per_cft,
                              });
                            }}
                            className="text-xs font-semibold text-[#E58A24] hover:underline cursor-pointer"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => handleToggleMaterial(mat)}
                            className="text-xs font-semibold text-gray-600 hover:underline cursor-pointer"
                          >
                            {mat.is_active ? 'Deactivate' : 'Activate'}
                          </button>
                        </>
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
  );
}
