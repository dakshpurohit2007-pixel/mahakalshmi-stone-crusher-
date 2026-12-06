import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { isSupabaseConfigured, supabase } from '../lib/supabase';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [session, setSession] = useState(null);
  const [workspace, setWorkspace] = useState(null);
  const [businessInitialized, setBusinessInitialized] = useState(true);
  const [loading, setLoading] = useState(true);
  const [workspaceError, setWorkspaceError] = useState(null);
  const [passwordRecoveryMode, setPasswordRecoveryMode] = useState(false);

  const loadWorkspace = useCallback(async (activeSession) => {
    if (!isSupabaseConfigured || !supabase) {
      setLoading(false);
      return;
    }

    setWorkspaceError(null);
    try {
      if (!activeSession) {
        const { data: initFlag, error: initErr } = await supabase.rpc('check_business_initialized');
        if (initErr) throw initErr;
        setBusinessInitialized(Boolean(initFlag));
        setWorkspace(null);
        return;
      }

      const { data, error } = await supabase.rpc('get_my_workspace');
      if (error) throw error;

      // Safety fallback: if profiles row is still missing on older SQL deployments, ensure it cleanly
      if (data?.authenticated && !data?.profile && activeSession?.user) {
        await supabase.from('profiles').upsert({
          id: activeSession.user.id,
          email: activeSession.user.email || null,
          full_name:
            activeSession.user.user_metadata?.full_name ||
            (activeSession.user.email ? activeSession.user.email.split('@')[0] : 'User'),
          phone: activeSession.user.user_metadata?.phone || null,
        });
      }

      setBusinessInitialized(Boolean(data?.business_initialized));
      setWorkspace(data);
    } catch (err) {
      console.error('Failed to load workspace:', err);
      setWorkspaceError(
        err?.message || 'Unable to connect to Supabase database. Please verify SQL migrations are applied.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isSupabaseConfigured || !supabase) {
      setLoading(false);
      return;
    }

    let mounted = true;
    supabase.auth.getSession().then(({ data: { session: initialSession } }) => {
      if (!mounted) return;
      setSession(initialSession);
      loadWorkspace(initialSession);
    });

    const { data: listener } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (!mounted) return;
      if (event === 'PASSWORD_RECOVERY') {
        setPasswordRecoveryMode(true);
      }
      setSession(nextSession);
      setLoading(true);
      loadWorkspace(nextSession);
    });

    return () => {
      mounted = false;
      listener.subscription.unsubscribe();
    };
  }, [loadWorkspace]);

  const refreshWorkspace = useCallback(async () => {
    if (!supabase) return;
    setLoading(true);
    const {
      data: { session: currentSession },
    } = await supabase.auth.getSession();
    setSession(currentSession);
    await loadWorkspace(currentSession);
  }, [loadWorkspace]);

  const signOut = useCallback(async () => {
    if (!supabase) return;
    setPasswordRecoveryMode(false);
    await supabase.auth.signOut();
    setSession(null);
    setWorkspace(null);
  }, []);

  const value = {
    isConfigured: isSupabaseConfigured,
    session,
    user: session?.user ?? null,
    profile: workspace?.profile ?? null,
    membership: workspace?.membership ?? null,
    role: workspace?.membership?.role ?? null,
    business: workspace?.business ?? null,
    businessId: workspace?.membership?.business_id ?? null,
    settings: workspace?.settings ?? null,
    businessInitialized,
    loading,
    workspaceError,
    passwordRecoveryMode,
    clearPasswordRecovery: () => setPasswordRecoveryMode(false),
    refreshWorkspace,
    signOut,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
