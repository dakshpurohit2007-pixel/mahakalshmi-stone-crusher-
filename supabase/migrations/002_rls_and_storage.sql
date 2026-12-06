-- ============================================================================
-- Mahalakshmi Stone Crusher Management Software
-- Migration 002: Row Level Security (RLS), Role Helpers & Private Storage
-- ============================================================================

-- ----------------------------------------------------------------------------
-- SECURITY DEFINER Role & Membership Helpers
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.current_user_business_id()
RETURNS UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT bm.business_id
  FROM public.business_members bm
  WHERE bm.user_id = (select auth.uid())
    AND bm.is_active = true
  ORDER BY bm.created_at ASC
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.current_user_role(p_business_id UUID)
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT bm.role
  FROM public.business_members bm
  WHERE bm.business_id = p_business_id
    AND bm.user_id = (select auth.uid())
    AND bm.is_active = true
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.is_business_member(p_business_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.business_members bm
    WHERE bm.business_id = p_business_id
      AND bm.user_id = (select auth.uid())
      AND bm.is_active = true
  );
$$;

CREATE OR REPLACE FUNCTION public.has_business_role(p_business_id UUID, p_roles TEXT[])
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.business_members bm
    WHERE bm.business_id = p_business_id
      AND bm.user_id = (select auth.uid())
      AND bm.is_active = true
      AND bm.role = ANY(p_roles)
  );
$$;

-- ----------------------------------------------------------------------------
-- Enable RLS on ALL 17 tables
-- ----------------------------------------------------------------------------
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.businesses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.business_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.business_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.material_types ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vehicles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.machinery ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.employees ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.trips ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sales ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.expenses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.salary_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.salary_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customer_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

-- ----------------------------------------------------------------------------
-- 1. profiles
-- ----------------------------------------------------------------------------
CREATE POLICY "profiles_select_self_or_teammate"
  ON public.profiles FOR SELECT
  TO authenticated
  USING (
    id = (select auth.uid())
    OR EXISTS (
      SELECT 1
      FROM public.business_members bm1
      JOIN public.business_members bm2 ON bm1.business_id = bm2.business_id
      WHERE bm1.user_id = (select auth.uid())
        AND bm1.is_active = true
        AND bm2.user_id = profiles.id
    )
  );

CREATE POLICY "profiles_update_self"
  ON public.profiles FOR UPDATE
  TO authenticated
  USING (id = (select auth.uid()))
  WITH CHECK (id = (select auth.uid()));

-- ----------------------------------------------------------------------------
-- 2. businesses
-- ----------------------------------------------------------------------------
CREATE POLICY "businesses_select_member"
  ON public.businesses FOR SELECT
  TO authenticated
  USING (public.is_business_member(id));

CREATE POLICY "businesses_update_owner"
  ON public.businesses FOR UPDATE
  TO authenticated
  USING (public.has_business_role(id, ARRAY['OWNER']))
  WITH CHECK (public.has_business_role(id, ARRAY['OWNER']));

-- ----------------------------------------------------------------------------
-- 3. business_members (Never allow client-side self-assignment to OWNER)
-- ----------------------------------------------------------------------------
CREATE POLICY "business_members_select_member"
  ON public.business_members FOR SELECT
  TO authenticated
  USING (
    user_id = (select auth.uid())
    OR public.has_business_role(business_id, ARRAY['OWNER'])
  );

CREATE POLICY "business_members_insert_owner_non_owner"
  ON public.business_members FOR INSERT
  TO authenticated
  WITH CHECK (
    public.has_business_role(business_id, ARRAY['OWNER'])
    AND role IN ('MANAGER', 'ACCOUNTANT', 'OPERATOR')
  );

CREATE POLICY "business_members_update_owner_non_owner"
  ON public.business_members FOR UPDATE
  TO authenticated
  USING (
    public.has_business_role(business_id, ARRAY['OWNER'])
    AND user_id <> (select auth.uid())
  )
  WITH CHECK (
    public.has_business_role(business_id, ARRAY['OWNER'])
    AND role IN ('MANAGER', 'ACCOUNTANT', 'OPERATOR')
  );

-- ----------------------------------------------------------------------------
-- 4. business_settings
-- ----------------------------------------------------------------------------
CREATE POLICY "business_settings_select_member"
  ON public.business_settings FOR SELECT
  TO authenticated
  USING (public.is_business_member(business_id));

CREATE POLICY "business_settings_update_owner"
  ON public.business_settings FOR UPDATE
  TO authenticated
  USING (public.has_business_role(business_id, ARRAY['OWNER']))
  WITH CHECK (public.has_business_role(business_id, ARRAY['OWNER']));

-- ----------------------------------------------------------------------------
-- 5. material_types
-- ----------------------------------------------------------------------------
CREATE POLICY "material_types_select_member"
  ON public.material_types FOR SELECT
  TO authenticated
  USING (public.is_business_member(business_id));

CREATE POLICY "material_types_insert_owner"
  ON public.material_types FOR INSERT
  TO authenticated
  WITH CHECK (public.has_business_role(business_id, ARRAY['OWNER']));

CREATE POLICY "material_types_update_owner"
  ON public.material_types FOR UPDATE
  TO authenticated
  USING (public.has_business_role(business_id, ARRAY['OWNER']))
  WITH CHECK (public.has_business_role(business_id, ARRAY['OWNER']));

-- ----------------------------------------------------------------------------
-- 6. vehicles
-- ----------------------------------------------------------------------------
CREATE POLICY "vehicles_select_member"
  ON public.vehicles FOR SELECT
  TO authenticated
  USING (public.is_business_member(business_id));

CREATE POLICY "vehicles_insert_owner_manager"
  ON public.vehicles FOR INSERT
  TO authenticated
  WITH CHECK (public.has_business_role(business_id, ARRAY['OWNER', 'MANAGER']));

CREATE POLICY "vehicles_update_owner_manager"
  ON public.vehicles FOR UPDATE
  TO authenticated
  USING (public.has_business_role(business_id, ARRAY['OWNER', 'MANAGER']))
  WITH CHECK (public.has_business_role(business_id, ARRAY['OWNER', 'MANAGER']));

-- ----------------------------------------------------------------------------
-- 7. machinery
-- ----------------------------------------------------------------------------
CREATE POLICY "machinery_select_permitted"
  ON public.machinery FOR SELECT
  TO authenticated
  USING (public.has_business_role(business_id, ARRAY['OWNER', 'MANAGER', 'ACCOUNTANT']));

CREATE POLICY "machinery_insert_owner_manager"
  ON public.machinery FOR INSERT
  TO authenticated
  WITH CHECK (public.has_business_role(business_id, ARRAY['OWNER', 'MANAGER']));

CREATE POLICY "machinery_update_owner_manager"
  ON public.machinery FOR UPDATE
  TO authenticated
  USING (public.has_business_role(business_id, ARRAY['OWNER', 'MANAGER']))
  WITH CHECK (public.has_business_role(business_id, ARRAY['OWNER', 'MANAGER']));

-- ----------------------------------------------------------------------------
-- 8. customers
-- ----------------------------------------------------------------------------
CREATE POLICY "customers_select_member"
  ON public.customers FOR SELECT
  TO authenticated
  USING (public.is_business_member(business_id));

CREATE POLICY "customers_insert_permitted"
  ON public.customers FOR INSERT
  TO authenticated
  WITH CHECK (public.has_business_role(business_id, ARRAY['OWNER', 'MANAGER', 'ACCOUNTANT']));

CREATE POLICY "customers_update_permitted"
  ON public.customers FOR UPDATE
  TO authenticated
  USING (public.has_business_role(business_id, ARRAY['OWNER', 'MANAGER', 'ACCOUNTANT']))
  WITH CHECK (public.has_business_role(business_id, ARRAY['OWNER', 'MANAGER', 'ACCOUNTANT']));

-- ----------------------------------------------------------------------------
-- 9. employees
-- ----------------------------------------------------------------------------
CREATE POLICY "employees_select_owner_accountant"
  ON public.employees FOR SELECT
  TO authenticated
  USING (public.has_business_role(business_id, ARRAY['OWNER', 'ACCOUNTANT']));

CREATE POLICY "employees_insert_owner_accountant"
  ON public.employees FOR INSERT
  TO authenticated
  WITH CHECK (public.has_business_role(business_id, ARRAY['OWNER', 'ACCOUNTANT']));

CREATE POLICY "employees_update_owner_accountant"
  ON public.employees FOR UPDATE
  TO authenticated
  USING (public.has_business_role(business_id, ARRAY['OWNER', 'ACCOUNTANT']))
  WITH CHECK (public.has_business_role(business_id, ARRAY['OWNER', 'ACCOUNTANT']));

-- ----------------------------------------------------------------------------
-- 10. trips (Operators see their own entered trips; Owner/Manager/Accountant see all)
-- ----------------------------------------------------------------------------
CREATE POLICY "trips_select_role_scoped"
  ON public.trips FOR SELECT
  TO authenticated
  USING (
    public.has_business_role(business_id, ARRAY['OWNER', 'MANAGER', 'ACCOUNTANT'])
    OR (
      public.has_business_role(business_id, ARRAY['OPERATOR'])
      AND created_by = (select auth.uid())
    )
  );

-- ----------------------------------------------------------------------------
-- 11. sales
-- ----------------------------------------------------------------------------
CREATE POLICY "sales_select_permitted"
  ON public.sales FOR SELECT
  TO authenticated
  USING (public.has_business_role(business_id, ARRAY['OWNER', 'MANAGER', 'ACCOUNTANT']));

-- ----------------------------------------------------------------------------
-- 12. expenses
-- ----------------------------------------------------------------------------
CREATE POLICY "expenses_select_permitted"
  ON public.expenses FOR SELECT
  TO authenticated
  USING (public.has_business_role(business_id, ARRAY['OWNER', 'MANAGER', 'ACCOUNTANT']));

-- ----------------------------------------------------------------------------
-- 13. salary_records
-- ----------------------------------------------------------------------------
CREATE POLICY "salary_records_select_owner_accountant"
  ON public.salary_records FOR SELECT
  TO authenticated
  USING (public.has_business_role(business_id, ARRAY['OWNER', 'ACCOUNTANT']));

-- ----------------------------------------------------------------------------
-- 14. salary_payments
-- ----------------------------------------------------------------------------
CREATE POLICY "salary_payments_select_owner_accountant"
  ON public.salary_payments FOR SELECT
  TO authenticated
  USING (public.has_business_role(business_id, ARRAY['OWNER', 'ACCOUNTANT']));

-- ----------------------------------------------------------------------------
-- 15. customer_payments
-- ----------------------------------------------------------------------------
CREATE POLICY "customer_payments_select_permitted"
  ON public.customer_payments FOR SELECT
  TO authenticated
  USING (public.has_business_role(business_id, ARRAY['OWNER', 'MANAGER', 'ACCOUNTANT']));

-- ----------------------------------------------------------------------------
-- 16. payment_transactions
-- ----------------------------------------------------------------------------
CREATE POLICY "payment_transactions_select_permitted"
  ON public.payment_transactions FOR SELECT
  TO authenticated
  USING (
    public.has_business_role(business_id, ARRAY['OWNER', 'ACCOUNTANT'])
    OR (
      public.has_business_role(business_id, ARRAY['MANAGER'])
      AND payment_type <> 'Employee salary payment'
    )
  );

-- ----------------------------------------------------------------------------
-- 17. audit_logs (Owner read-only)
-- ----------------------------------------------------------------------------
CREATE POLICY "audit_logs_select_owner"
  ON public.audit_logs FOR SELECT
  TO authenticated
  USING (public.has_business_role(business_id, ARRAY['OWNER']));

-- ----------------------------------------------------------------------------
-- Private Supabase Storage Bucket: business-receipts
-- ----------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'business-receipts',
  'business-receipts',
  false,
  10485760,
  ARRAY['image/jpeg', 'image/png', 'image/webp', 'application/pdf']
)
ON CONFLICT (id) DO UPDATE
  SET public = false,
      file_size_limit = 10485760,
      allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];

-- Path format: <business_id>/expenses/<filename>
CREATE POLICY "receipts_select_member"
  ON storage.objects FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'business-receipts'
    AND (storage.foldername(name))[1] ~* '^[0-9a-f-]{36}$'
    AND public.has_business_role(((storage.foldername(name))[1])::uuid, ARRAY['OWNER', 'MANAGER', 'ACCOUNTANT'])
  );

CREATE POLICY "receipts_insert_member"
  ON storage.objects FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'business-receipts'
    AND (storage.foldername(name))[1] ~* '^[0-9a-f-]{36}$'
    AND public.has_business_role(((storage.foldername(name))[1])::uuid, ARRAY['OWNER', 'MANAGER', 'ACCOUNTANT'])
  );

CREATE POLICY "receipts_delete_owner"
  ON storage.objects FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'business-receipts'
    AND (storage.foldername(name))[1] ~* '^[0-9a-f-]{36}$'
    AND public.has_business_role(((storage.foldername(name))[1])::uuid, ARRAY['OWNER'])
  );
