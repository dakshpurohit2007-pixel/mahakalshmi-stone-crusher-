-- ============================================================================
-- Mahalakshmi Stone Crusher Management Software
-- Migration 008: Consolidated Permissions, Non-Recursive RLS & RPC Fix
-- Safe to run multiple times (idempotent CREATE OR REPLACE / DROP POLICY IF EXISTS)
-- ============================================================================

-- 1. Ensure schema & table privileges for authenticated/anon roles
GRANT USAGE ON SCHEMA public TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO authenticated;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO authenticated;

-- 2. Ensure custom vehicle types work seamlessly
ALTER TABLE public.vehicles DROP CONSTRAINT IF EXISTS vehicles_vehicle_type_check;
ALTER TABLE public.vehicles ADD CONSTRAINT vehicles_vehicle_type_check CHECK (length(trim(vehicle_type)) > 0);

ALTER TABLE public.trips DROP CONSTRAINT IF EXISTS trips_vehicle_type_check;
ALTER TABLE public.trips ADD CONSTRAINT trips_vehicle_type_check CHECK (length(trim(vehicle_type)) > 0);

-- 3. Backfill missing public.profiles rows for any auth.users created before triggers
INSERT INTO public.profiles (id, full_name, email, phone)
SELECT
  u.id,
  COALESCE(
    NULLIF(TRIM(u.raw_user_meta_data->>'full_name'), ''),
    split_part(COALESCE(u.email, 'User'), '@', 1)
  ),
  u.email,
  u.raw_user_meta_data->>'phone'
FROM auth.users u
WHERE NOT EXISTS (
  SELECT 1 FROM public.profiles p WHERE p.id = u.id
);

-- Ensure any business owner listed in public.businesses has an active OWNER row in business_members
INSERT INTO public.business_members (business_id, user_id, role, is_active, invited_by)
SELECT b.id, b.owner_user_id, 'OWNER', true, b.owner_user_id
FROM public.businesses b
WHERE NOT EXISTS (
  SELECT 1
  FROM public.business_members bm
  WHERE bm.business_id = b.id AND bm.user_id = b.owner_user_id
);

UPDATE public.business_members bm
SET role = 'OWNER', is_active = true
FROM public.businesses b
WHERE bm.business_id = b.id
  AND bm.user_id = b.owner_user_id
  AND (bm.role <> 'OWNER' OR bm.is_active = false);

-- 4. SECURITY DEFINER Helpers (bypass RLS cleanly with zero recursion)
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

CREATE OR REPLACE FUNCTION public.shares_business_with(p_target_user_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.business_members bm1
    JOIN public.business_members bm2 ON bm1.business_id = bm2.business_id
    WHERE bm1.user_id = (select auth.uid())
      AND bm1.is_active = true
      AND bm2.user_id = p_target_user_id
  );
$$;

-- 5. Enable RLS on all 17 tables & rebuild non-recursive policies cleanly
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

-- profiles (non-recursive)
DROP POLICY IF EXISTS "profiles_select_self_or_teammate" ON public.profiles;
DROP POLICY IF EXISTS "profiles_insert_self" ON public.profiles;
DROP POLICY IF EXISTS "profiles_update_self" ON public.profiles;

CREATE POLICY "profiles_select_self_or_teammate"
  ON public.profiles FOR SELECT
  TO authenticated
  USING (
    id = (select auth.uid())
    OR public.shares_business_with(id)
  );

CREATE POLICY "profiles_insert_self"
  ON public.profiles FOR INSERT
  TO authenticated
  WITH CHECK (id = (select auth.uid()));

CREATE POLICY "profiles_update_self"
  ON public.profiles FOR UPDATE
  TO authenticated
  USING (id = (select auth.uid()))
  WITH CHECK (id = (select auth.uid()));

-- businesses
DROP POLICY IF EXISTS "businesses_select_member" ON public.businesses;
DROP POLICY IF EXISTS "businesses_update_owner" ON public.businesses;

CREATE POLICY "businesses_select_member"
  ON public.businesses FOR SELECT
  TO authenticated
  USING (public.is_business_member(id));

CREATE POLICY "businesses_update_owner"
  ON public.businesses FOR UPDATE
  TO authenticated
  USING (public.has_business_role(id, ARRAY['OWNER']))
  WITH CHECK (public.has_business_role(id, ARRAY['OWNER']));

-- business_members
DROP POLICY IF EXISTS "business_members_select_member" ON public.business_members;
DROP POLICY IF EXISTS "business_members_insert_owner_non_owner" ON public.business_members;
DROP POLICY IF EXISTS "business_members_update_owner_non_owner" ON public.business_members;
DROP POLICY IF EXISTS "business_members_delete_owner_non_owner" ON public.business_members;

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

CREATE POLICY "business_members_delete_owner_non_owner"
  ON public.business_members FOR DELETE
  TO authenticated
  USING (
    public.has_business_role(business_id, ARRAY['OWNER'])
    AND user_id <> (select auth.uid())
  );

-- business_settings
DROP POLICY IF EXISTS "business_settings_select_member" ON public.business_settings;
DROP POLICY IF EXISTS "business_settings_insert_owner" ON public.business_settings;
DROP POLICY IF EXISTS "business_settings_update_owner" ON public.business_settings;

CREATE POLICY "business_settings_select_member"
  ON public.business_settings FOR SELECT
  TO authenticated
  USING (public.is_business_member(business_id));

CREATE POLICY "business_settings_insert_owner"
  ON public.business_settings FOR INSERT
  TO authenticated
  WITH CHECK (public.has_business_role(business_id, ARRAY['OWNER']));

CREATE POLICY "business_settings_update_owner"
  ON public.business_settings FOR UPDATE
  TO authenticated
  USING (public.has_business_role(business_id, ARRAY['OWNER']))
  WITH CHECK (public.has_business_role(business_id, ARRAY['OWNER']));

-- material_types
DROP POLICY IF EXISTS "material_types_select_member" ON public.material_types;
DROP POLICY IF EXISTS "material_types_insert_owner" ON public.material_types;
DROP POLICY IF EXISTS "material_types_update_owner" ON public.material_types;
DROP POLICY IF EXISTS "material_types_delete_owner" ON public.material_types;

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

CREATE POLICY "material_types_delete_owner"
  ON public.material_types FOR DELETE
  TO authenticated
  USING (public.has_business_role(business_id, ARRAY['OWNER']));

-- vehicles
DROP POLICY IF EXISTS "vehicles_select_member" ON public.vehicles;
DROP POLICY IF EXISTS "vehicles_insert_owner_manager" ON public.vehicles;
DROP POLICY IF EXISTS "vehicles_update_owner_manager" ON public.vehicles;
DROP POLICY IF EXISTS "vehicles_delete_owner" ON public.vehicles;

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

CREATE POLICY "vehicles_delete_owner"
  ON public.vehicles FOR DELETE
  TO authenticated
  USING (public.has_business_role(business_id, ARRAY['OWNER']));

-- machinery
DROP POLICY IF EXISTS "machinery_select_permitted" ON public.machinery;
DROP POLICY IF EXISTS "machinery_insert_owner_manager" ON public.machinery;
DROP POLICY IF EXISTS "machinery_update_owner_manager" ON public.machinery;
DROP POLICY IF EXISTS "machinery_delete_owner" ON public.machinery;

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

CREATE POLICY "machinery_delete_owner"
  ON public.machinery FOR DELETE
  TO authenticated
  USING (public.has_business_role(business_id, ARRAY['OWNER']));

-- customers
DROP POLICY IF EXISTS "customers_select_member" ON public.customers;
DROP POLICY IF EXISTS "customers_insert_permitted" ON public.customers;
DROP POLICY IF EXISTS "customers_update_permitted" ON public.customers;
DROP POLICY IF EXISTS "customers_delete_owner" ON public.customers;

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

CREATE POLICY "customers_delete_owner"
  ON public.customers FOR DELETE
  TO authenticated
  USING (public.has_business_role(business_id, ARRAY['OWNER']));

-- employees
DROP POLICY IF EXISTS "employees_select_owner_accountant" ON public.employees;
DROP POLICY IF EXISTS "employees_insert_owner_accountant" ON public.employees;
DROP POLICY IF EXISTS "employees_update_owner_accountant" ON public.employees;
DROP POLICY IF EXISTS "employees_delete_owner" ON public.employees;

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

CREATE POLICY "employees_delete_owner"
  ON public.employees FOR DELETE
  TO authenticated
  USING (public.has_business_role(business_id, ARRAY['OWNER']));

-- Financial & Audit tables SELECT policies
DROP POLICY IF EXISTS "trips_select_role_scoped" ON public.trips;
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

DROP POLICY IF EXISTS "sales_select_permitted" ON public.sales;
CREATE POLICY "sales_select_permitted"
  ON public.sales FOR SELECT
  TO authenticated
  USING (public.has_business_role(business_id, ARRAY['OWNER', 'MANAGER', 'ACCOUNTANT']));

DROP POLICY IF EXISTS "expenses_select_permitted" ON public.expenses;
CREATE POLICY "expenses_select_permitted"
  ON public.expenses FOR SELECT
  TO authenticated
  USING (public.has_business_role(business_id, ARRAY['OWNER', 'MANAGER', 'ACCOUNTANT']));

DROP POLICY IF EXISTS "salary_records_select_owner_accountant" ON public.salary_records;
CREATE POLICY "salary_records_select_owner_accountant"
  ON public.salary_records FOR SELECT
  TO authenticated
  USING (public.has_business_role(business_id, ARRAY['OWNER', 'ACCOUNTANT']));

DROP POLICY IF EXISTS "salary_payments_select_owner_accountant" ON public.salary_payments;
CREATE POLICY "salary_payments_select_owner_accountant"
  ON public.salary_payments FOR SELECT
  TO authenticated
  USING (public.has_business_role(business_id, ARRAY['OWNER', 'ACCOUNTANT']));

DROP POLICY IF EXISTS "customer_payments_select_permitted" ON public.customer_payments;
CREATE POLICY "customer_payments_select_permitted"
  ON public.customer_payments FOR SELECT
  TO authenticated
  USING (public.has_business_role(business_id, ARRAY['OWNER', 'MANAGER', 'ACCOUNTANT']));

DROP POLICY IF EXISTS "payment_transactions_select_permitted" ON public.payment_transactions;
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

DROP POLICY IF EXISTS "audit_logs_select_owner" ON public.audit_logs;
CREATE POLICY "audit_logs_select_owner"
  ON public.audit_logs FOR SELECT
  TO authenticated
  USING (public.has_business_role(business_id, ARRAY['OWNER']));

-- 6. Ensure private storage bucket and storage RLS policies exist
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

DROP POLICY IF EXISTS "receipts_select_member" ON storage.objects;
DROP POLICY IF EXISTS "receipts_insert_member" ON storage.objects;
DROP POLICY IF EXISTS "receipts_delete_owner" ON storage.objects;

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

-- 7. Harden get_my_workspace() to auto-heal missing profiles & Owner membership
CREATE OR REPLACE FUNCTION public.get_my_workspace()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := (select auth.uid());
  v_profile JSONB;
  v_membership RECORD;
  v_business JSONB;
  v_settings JSONB;
  v_initialized BOOLEAN;
  v_owned_biz_id UUID;
BEGIN
  SELECT EXISTS (SELECT 1 FROM public.businesses LIMIT 1) INTO v_initialized;

  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('authenticated', false, 'business_initialized', v_initialized);
  END IF;

  -- Auto-ensure profile exists for authenticated user
  INSERT INTO public.profiles (id, full_name, email, phone)
  SELECT
    u.id,
    COALESCE(NULLIF(TRIM(u.raw_user_meta_data->>'full_name'), ''), split_part(COALESCE(u.email, 'User'), '@', 1)),
    u.email,
    u.raw_user_meta_data->>'phone'
  FROM auth.users u
  WHERE u.id = v_uid
  ON CONFLICT (id) DO UPDATE
    SET email = COALESCE(EXCLUDED.email, public.profiles.email);

  -- Auto-heal OWNER membership if user is the registered owner_user_id of a business
  SELECT b.id INTO v_owned_biz_id
  FROM public.businesses b
  WHERE b.owner_user_id = v_uid
  ORDER BY b.created_at ASC
  LIMIT 1;

  IF v_owned_biz_id IS NOT NULL THEN
    INSERT INTO public.business_members (business_id, user_id, role, is_active, invited_by)
    VALUES (v_owned_biz_id, v_uid, 'OWNER', true, v_uid)
    ON CONFLICT (business_id, user_id) DO UPDATE
      SET role = 'OWNER', is_active = true;
  END IF;

  SELECT to_jsonb(p.*) INTO v_profile
  FROM public.profiles p
  WHERE p.id = v_uid;

  SELECT bm.* INTO v_membership
  FROM public.business_members bm
  WHERE bm.user_id = v_uid
    AND bm.is_active = true
  ORDER BY bm.created_at ASC
  LIMIT 1;

  IF v_membership IS NULL THEN
    RETURN jsonb_build_object(
      'authenticated', true,
      'business_initialized', v_initialized,
      'profile', v_profile,
      'membership', NULL,
      'business', NULL,
      'settings', NULL
    );
  END IF;

  SELECT to_jsonb(b.*) INTO v_business
  FROM public.businesses b
  WHERE b.id = v_membership.business_id;

  SELECT to_jsonb(bs.*) INTO v_settings
  FROM public.business_settings bs
  WHERE bs.business_id = v_membership.business_id;

  RETURN jsonb_build_object(
    'authenticated', true,
    'business_initialized', v_initialized,
    'profile', v_profile,
    'membership', jsonb_build_object(
      'id', v_membership.id,
      'business_id', v_membership.business_id,
      'role', v_membership.role,
      'is_active', v_membership.is_active
    ),
    'business', v_business,
    'settings', v_settings
  );
END;
$$;

-- 8. Fix NULL-role fallthrough in all financial RPCs (v_role IS NULL OR NOT (...))
CREATE OR REPLACE FUNCTION public.create_trip_entry(
  p_business_id UUID,
  p_trip_date DATE,
  p_customer_id UUID,
  p_vehicle_id UUID,
  p_vehicle_number TEXT,
  p_vehicle_type TEXT,
  p_material_type_id UUID,
  p_material_name TEXT,
  p_quantity_cft NUMERIC,
  p_rate_per_cft NUMERIC,
  p_amount_received NUMERIC,
  p_payment_mode TEXT,
  p_remarks TEXT DEFAULT NULL,
  p_idempotency_key TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := (select auth.uid());
  v_role TEXT := public.current_user_role(p_business_id);
  v_existing_trip RECORD;
  v_customer_name TEXT;
  v_total NUMERIC(14,2);
  v_received NUMERIC(14,2);
  v_remaining NUMERIC(14,2);
  v_status TEXT;
  v_trip_code TEXT;
  v_sale_code TEXT;
  v_txn_code TEXT;
  v_trip_id UUID;
  v_sale_id UUID;
BEGIN
  IF v_role IS NULL OR v_role NOT IN ('OWNER', 'MANAGER', 'OPERATOR') THEN
    RAISE EXCEPTION 'Permission denied: your account does not have an active OWNER, MANAGER, or OPERATOR role for this business.';
  END IF;

  IF p_idempotency_key IS NOT NULL THEN
    SELECT id, trip_code INTO v_existing_trip
    FROM public.trips
    WHERE business_id = p_business_id AND idempotency_key = p_idempotency_key;
    IF v_existing_trip IS NOT NULL THEN
      RETURN jsonb_build_object('trip_id', v_existing_trip.id, 'trip_code', v_existing_trip.trip_code, 'duplicate_prevented', true);
    END IF;
  END IF;

  IF p_quantity_cft IS NULL OR p_quantity_cft <= 0 THEN
    RAISE EXCEPTION 'Quantity in CFT must be greater than zero';
  END IF;

  IF p_rate_per_cft IS NULL OR p_rate_per_cft < 0 THEN
    RAISE EXCEPTION 'Rate per CFT cannot be negative';
  END IF;

  v_total := ROUND(p_quantity_cft * p_rate_per_cft, 2);
  v_received := ROUND(COALESCE(p_amount_received, 0), 2);

  IF v_received < 0 OR v_received > v_total THEN
    RAISE EXCEPTION 'Amount received must be between 0 and total amount (%)', v_total;
  END IF;

  v_remaining := v_total - v_received;
  v_status := CASE
    WHEN v_received = 0 THEN 'Credit'
    WHEN v_remaining = 0 THEN 'Paid'
    ELSE 'Partially Paid'
  END;

  SELECT name INTO v_customer_name
  FROM public.customers
  WHERE id = p_customer_id AND business_id = p_business_id;

  IF v_customer_name IS NULL THEN
    RAISE EXCEPTION 'Customer not found in this business';
  END IF;

  v_trip_code := public.next_doc_code(p_business_id, 'TRP', p_trip_date, 'trips');
  v_sale_code := public.next_doc_code(p_business_id, 'SAL', p_trip_date, 'sales');

  INSERT INTO public.trips (
    business_id, trip_code, trip_date, customer_id, vehicle_id, vehicle_number,
    vehicle_type, material_type_id, material_name, quantity_cft, rate_per_cft,
    total_amount, amount_received, remaining_balance, payment_mode, remarks,
    idempotency_key, created_by
  )
  VALUES (
    p_business_id, v_trip_code, p_trip_date, p_customer_id, p_vehicle_id, UPPER(TRIM(p_vehicle_number)),
    TRIM(p_vehicle_type), p_material_type_id, TRIM(COALESCE(NULLIF(p_material_name, ''), 'Other')), ROUND(p_quantity_cft, 2), ROUND(p_rate_per_cft, 2),
    v_total, v_received, v_remaining, p_payment_mode, NULLIF(TRIM(p_remarks), ''),
    p_idempotency_key, v_uid
  )
  RETURNING id INTO v_trip_id;

  INSERT INTO public.sales (
    business_id, trip_id, sale_code, sale_date, customer_id,
    total_amount, cash_received, credit_amount, payment_status, created_by
  )
  VALUES (
    p_business_id, v_trip_id, v_sale_code, p_trip_date, p_customer_id,
    v_total, v_received, v_remaining, v_status, v_uid
  )
  RETURNING id INTO v_sale_id;

  IF v_received > 0 THEN
    IF p_payment_mode = 'Credit' THEN
      RAISE EXCEPTION 'Select Cash, UPI, or Bank transfer when amount received is greater than 0';
    END IF;
    v_txn_code := public.next_doc_code(p_business_id, 'TXN', p_trip_date, 'payment_transactions');
    INSERT INTO public.payment_transactions (
      business_id, transaction_code, transaction_date, payment_type, direction,
      party_name, customer_id, related_table, related_id, related_reference,
      amount, payment_mode, remarks, created_by
    )
    VALUES (
      p_business_id, v_txn_code, p_trip_date, 'Customer payment received', 'IN',
      v_customer_name, p_customer_id, 'trips', v_trip_id, v_trip_code,
      v_received, p_payment_mode, COALESCE(NULLIF(TRIM(p_remarks), ''), 'On-trip payment'), v_uid
    );
  END IF;

  INSERT INTO public.audit_logs (business_id, actor_user_id, actor_role, action, table_name, record_id, summary, new_data)
  VALUES (
    p_business_id, v_uid, v_role, 'INSERT', 'trips', v_trip_id,
    'Recorded trip ' || v_trip_code || ' for ' || v_customer_name || ' (' || ROUND(p_quantity_cft, 2) || ' CFT, ₹' || v_total || ')',
    jsonb_build_object('trip_id', v_trip_id, 'sale_id', v_sale_id, 'total_amount', v_total, 'amount_received', v_received)
  );

  RETURN jsonb_build_object(
    'trip_id', v_trip_id,
    'trip_code', v_trip_code,
    'sale_id', v_sale_id,
    'total_amount', v_total,
    'remaining_balance', v_remaining
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.record_customer_payment(
  p_business_id UUID,
  p_customer_id UUID,
  p_payment_date DATE,
  p_amount NUMERIC,
  p_payment_mode TEXT,
  p_reference_number TEXT DEFAULT NULL,
  p_remarks TEXT DEFAULT NULL,
  p_trip_id UUID DEFAULT NULL,
  p_is_adjustment BOOLEAN DEFAULT false,
  p_idempotency_key TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := (select auth.uid());
  v_role TEXT := public.current_user_role(p_business_id);
  v_existing RECORD;
  v_customer_name TEXT;
  v_payment_code TEXT;
  v_txn_code TEXT;
  v_payment_id UUID;
  v_amount NUMERIC(14,2) := ROUND(COALESCE(p_amount, 0), 2);
BEGIN
  IF v_role IS NULL OR v_role NOT IN ('OWNER', 'ACCOUNTANT') THEN
    RAISE EXCEPTION 'Permission denied: only OWNER or ACCOUNTANT can record customer payments.';
  END IF;

  IF p_idempotency_key IS NOT NULL THEN
    SELECT id, payment_code INTO v_existing
    FROM public.customer_payments
    WHERE business_id = p_business_id AND idempotency_key = p_idempotency_key;
    IF v_existing IS NOT NULL THEN
      RETURN jsonb_build_object('payment_id', v_existing.id, 'payment_code', v_existing.payment_code, 'duplicate_prevented', true);
    END IF;
  END IF;

  IF v_amount <= 0 THEN
    RAISE EXCEPTION 'Payment amount must be greater than zero';
  END IF;

  SELECT name INTO v_customer_name
  FROM public.customers
  WHERE id = p_customer_id AND business_id = p_business_id;

  IF v_customer_name IS NULL THEN
    RAISE EXCEPTION 'Customer not found';
  END IF;

  v_payment_code := public.next_doc_code(p_business_id, 'CPY', p_payment_date, 'customer_payments');
  v_txn_code := public.next_doc_code(p_business_id, 'TXN', p_payment_date, 'payment_transactions');

  INSERT INTO public.customer_payments (
    business_id, customer_id, trip_id, payment_code, payment_date,
    amount, payment_mode, is_adjustment, reference_number, remarks,
    idempotency_key, created_by
  )
  VALUES (
    p_business_id, p_customer_id, p_trip_id, v_payment_code, p_payment_date,
    v_amount, p_payment_mode, COALESCE(p_is_adjustment, false), NULLIF(TRIM(p_reference_number), ''),
    NULLIF(TRIM(p_remarks), ''), p_idempotency_key, v_uid
  )
  RETURNING id INTO v_payment_id;

  INSERT INTO public.payment_transactions (
    business_id, transaction_code, transaction_date, payment_type, direction,
    party_name, customer_id, related_table, related_id, related_reference,
    amount, payment_mode, reference_number, remarks, created_by
  )
  VALUES (
    p_business_id, v_txn_code, p_payment_date, 'Customer payment received', 'IN',
    v_customer_name, p_customer_id, 'customer_payments', v_payment_id, v_payment_code,
    v_amount, p_payment_mode, NULLIF(TRIM(p_reference_number), ''), NULLIF(TRIM(p_remarks), ''), v_uid
  );

  INSERT INTO public.audit_logs (business_id, actor_user_id, actor_role, action, table_name, record_id, summary, new_data)
  VALUES (
    p_business_id, v_uid, v_role, 'INSERT', 'customer_payments', v_payment_id,
    'Recorded customer payment ' || v_payment_code || ' from ' || v_customer_name || ' (₹' || v_amount || ')',
    jsonb_build_object('payment_id', v_payment_id, 'customer_id', p_customer_id, 'amount', v_amount)
  );

  RETURN jsonb_build_object('payment_id', v_payment_id, 'payment_code', v_payment_code);
END;
$$;

CREATE OR REPLACE FUNCTION public.record_expense(
  p_business_id UUID,
  p_expense_date DATE,
  p_category TEXT,
  p_description TEXT,
  p_amount NUMERIC,
  p_payment_mode TEXT,
  p_machinery_id UUID DEFAULT NULL,
  p_vehicle_id UUID DEFAULT NULL,
  p_receipt_path TEXT DEFAULT NULL,
  p_remarks TEXT DEFAULT NULL,
  p_idempotency_key TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := (select auth.uid());
  v_role TEXT := public.current_user_role(p_business_id);
  v_existing RECORD;
  v_amount NUMERIC(14,2) := ROUND(COALESCE(p_amount, 0), 2);
  v_expense_code TEXT;
  v_txn_code TEXT;
  v_expense_id UUID;
  v_party TEXT;
BEGIN
  IF v_role IS NULL OR v_role NOT IN ('OWNER', 'MANAGER', 'ACCOUNTANT') THEN
    RAISE EXCEPTION 'Permission denied: your account cannot record expenses.';
  END IF;

  IF p_idempotency_key IS NOT NULL THEN
    SELECT id, expense_code INTO v_existing
    FROM public.expenses
    WHERE business_id = p_business_id AND idempotency_key = p_idempotency_key;
    IF v_existing IS NOT NULL THEN
      RETURN jsonb_build_object('expense_id', v_existing.id, 'expense_code', v_existing.expense_code, 'duplicate_prevented', true);
    END IF;
  END IF;

  IF v_amount <= 0 THEN
    RAISE EXCEPTION 'Expense amount must be greater than zero';
  END IF;

  IF NULLIF(TRIM(p_description), '') IS NULL THEN
    RAISE EXCEPTION 'Expense description is required';
  END IF;

  v_expense_code := public.next_doc_code(p_business_id, 'EXP', p_expense_date, 'expenses');
  v_txn_code := public.next_doc_code(p_business_id, 'TXN', p_expense_date, 'payment_transactions');
  v_party := p_category || ' — ' || LEFT(TRIM(p_description), 60);

  INSERT INTO public.expenses (
    business_id, expense_code, expense_date, category, description,
    amount, payment_mode, machinery_id, vehicle_id, receipt_path, remarks,
    idempotency_key, created_by
  )
  VALUES (
    p_business_id, v_expense_code, p_expense_date, p_category, TRIM(p_description),
    v_amount, p_payment_mode, p_machinery_id, p_vehicle_id, NULLIF(TRIM(p_receipt_path), ''), NULLIF(TRIM(p_remarks), ''),
    p_idempotency_key, v_uid
  )
  RETURNING id INTO v_expense_id;

  INSERT INTO public.payment_transactions (
    business_id, transaction_code, transaction_date, payment_type, direction,
    party_name, related_table, related_id, related_reference,
    amount, payment_mode, remarks, created_by
  )
  VALUES (
    p_business_id, v_txn_code, p_expense_date, 'Expense payment', 'OUT',
    v_party, 'expenses', v_expense_id, v_expense_code,
    v_amount, p_payment_mode, NULLIF(TRIM(p_remarks), ''), v_uid
  );

  INSERT INTO public.audit_logs (business_id, actor_user_id, actor_role, action, table_name, record_id, summary, new_data)
  VALUES (
    p_business_id, v_uid, v_role, 'INSERT', 'expenses', v_expense_id,
    'Recorded expense ' || v_expense_code || ' (' || p_category || ', ₹' || v_amount || ')',
    jsonb_build_object('expense_id', v_expense_id, 'category', p_category, 'amount', v_amount, 'machinery_id', p_machinery_id)
  );

  RETURN jsonb_build_object('expense_id', v_expense_id, 'expense_code', v_expense_code);
END;
$$;

CREATE OR REPLACE FUNCTION public.generate_weekly_salaries(
  p_business_id UUID,
  p_week_start DATE,
  p_week_end DATE
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := (select auth.uid());
  v_role TEXT := public.current_user_role(p_business_id);
  v_emp RECORD;
  v_prev_pending NUMERIC(14,2);
  v_existing RECORD;
  v_earned NUMERIC(14,2);
  v_paid NUMERIC(14,2);
  v_total_payable NUMERIC(14,2);
  v_remaining NUMERIC(14,2);
  v_status TEXT;
  v_created_count INTEGER := 0;
  v_updated_count INTEGER := 0;
BEGIN
  IF v_role IS NULL OR v_role NOT IN ('OWNER', 'ACCOUNTANT') THEN
    RAISE EXCEPTION 'Permission denied: only OWNER or ACCOUNTANT can generate weekly salaries.';
  END IF;

  IF p_week_end < p_week_start THEN
    RAISE EXCEPTION 'Week end date must be on or after week start date';
  END IF;

  FOR v_emp IN
    SELECT *
    FROM public.employees
    WHERE business_id = p_business_id
      AND is_active = true
    ORDER BY name ASC
  LOOP
    SELECT COALESCE(sr.remaining_balance, 0) INTO v_prev_pending
    FROM public.salary_records sr
    WHERE sr.business_id = p_business_id
      AND sr.employee_id = v_emp.id
      AND sr.is_reversed = false
      AND sr.week_end < p_week_start
    ORDER BY sr.week_end DESC
    LIMIT 1;

    v_prev_pending := COALESCE(v_prev_pending, 0);

    SELECT * INTO v_existing
    FROM public.salary_records
    WHERE business_id = p_business_id
      AND employee_id = v_emp.id
      AND week_start = p_week_start
      AND week_end = p_week_end
    FOR UPDATE;

    IF v_existing IS NULL THEN
      v_earned := CASE
        WHEN v_emp.salary_type = 'Weekly salary' THEN ROUND(v_emp.base_rate, 2)
        ELSE ROUND(v_emp.base_rate * 6, 2)
      END;
      v_total_payable := GREATEST(0, v_earned + v_prev_pending);
      v_remaining := v_total_payable;
      v_status := CASE WHEN v_remaining = 0 THEN 'Paid' ELSE 'Unpaid' END;

      INSERT INTO public.salary_records (
        business_id, employee_id, week_start, week_end,
        attendance_days, overtime_amount, salary_earned, previous_pending,
        advance_deduction, total_payable, amount_paid, remaining_balance,
        payment_status, created_by
      )
      VALUES (
        p_business_id, v_emp.id, p_week_start, p_week_end,
        CASE WHEN v_emp.salary_type = 'Daily wage' THEN 6 ELSE 0 END,
        0, v_earned, v_prev_pending,
        0, v_total_payable, 0, v_remaining,
        v_status, v_uid
      );
      v_created_count := v_created_count + 1;
    ELSE
      SELECT COALESCE(SUM(sp.amount), 0) INTO v_paid
      FROM public.salary_payments sp
      WHERE sp.salary_record_id = v_existing.id
        AND sp.is_reversed = false;

      v_total_payable := GREATEST(0, v_existing.salary_earned + v_existing.overtime_amount + v_prev_pending - v_existing.advance_deduction);
      v_remaining := GREATEST(0, v_total_payable - v_paid);
      v_status := CASE
        WHEN v_remaining = 0 THEN 'Paid'
        WHEN v_paid > 0 THEN 'Partially Paid'
        ELSE 'Unpaid'
      END;

      UPDATE public.salary_records
      SET previous_pending = v_prev_pending,
          total_payable = v_total_payable,
          amount_paid = v_paid,
          remaining_balance = v_remaining,
          payment_status = v_status
      WHERE id = v_existing.id;
      v_updated_count := v_updated_count + 1;
    END IF;
  END LOOP;

  RETURN jsonb_build_object(
    'created_count', v_created_count,
    'updated_count', v_updated_count
  );
END;
$$;

-- 8b. Consolidated RPC definitions from Phases 2-5 with NULL-role safety
CREATE OR REPLACE FUNCTION public.manage_business_member(
  p_business_id UUID,
  p_member_id UUID,
  p_role TEXT,
  p_is_active BOOLEAN
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := (select auth.uid());
  v_target RECORD;
  v_email TEXT;
BEGIN
  IF NOT public.has_business_role(p_business_id, ARRAY['OWNER']) THEN
    RAISE EXCEPTION 'Only the business OWNER can manage staff roles or status';
  END IF;

  SELECT * INTO v_target
  FROM public.business_members
  WHERE id = p_member_id AND business_id = p_business_id
  FOR UPDATE;

  IF v_target IS NULL THEN
    RAISE EXCEPTION 'Staff member record not found';
  END IF;

  IF v_target.user_id = v_uid THEN
    RAISE EXCEPTION 'You cannot modify your own OWNER account';
  END IF;

  IF p_role NOT IN ('MANAGER', 'ACCOUNTANT', 'OPERATOR') THEN
    RAISE EXCEPTION 'Invalid role. Allowed roles: MANAGER, ACCOUNTANT, OPERATOR';
  END IF;

  UPDATE public.business_members
  SET role = p_role,
      is_active = COALESCE(p_is_active, true)
  WHERE id = p_member_id;

  SELECT email INTO v_email FROM public.profiles WHERE id = v_target.user_id;

  INSERT INTO public.audit_logs (business_id, actor_user_id, actor_role, action, table_name, record_id, summary, old_data, new_data)
  VALUES (
    p_business_id,
    v_uid,
    'OWNER',
    'ROLE_CHANGE',
    'business_members',
    p_member_id,
    'Updated ' || COALESCE(v_email, v_target.user_id::TEXT) || ' -> role: ' || p_role || ', active: ' || COALESCE(p_is_active, true)::TEXT,
    jsonb_build_object('role', v_target.role, 'is_active', v_target.is_active),
    jsonb_build_object('role', p_role, 'is_active', COALESCE(p_is_active, true))
  );

  RETURN jsonb_build_object('member_id', p_member_id, 'role', p_role, 'is_active', COALESCE(p_is_active, true));
END;
$$;

CREATE OR REPLACE FUNCTION public.update_trip_entry(
  p_business_id UUID,
  p_trip_id UUID,
  p_trip_date DATE,
  p_customer_id UUID,
  p_vehicle_number TEXT,
  p_vehicle_type TEXT,
  p_material_type_id UUID,
  p_material_name TEXT,
  p_quantity_cft NUMERIC,
  p_rate_per_cft NUMERIC,
  p_amount_received NUMERIC,
  p_payment_mode TEXT,
  p_remarks TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := (select auth.uid());
  v_role TEXT := public.current_user_role(p_business_id);
  v_old RECORD;
  v_customer_name TEXT;
  v_total NUMERIC(14,2);
  v_received NUMERIC(14,2);
  v_remaining NUMERIC(14,2);
  v_status TEXT;
  v_txn_code TEXT;
BEGIN
  IF v_role IS NULL OR v_role NOT IN ('OWNER', 'MANAGER') THEN
    RAISE EXCEPTION 'Only OWNER or MANAGER can edit trip entries';
  END IF;

  SELECT * INTO v_old
  FROM public.trips
  WHERE id = p_trip_id AND business_id = p_business_id AND is_reversed = false
  FOR UPDATE;

  IF v_old IS NULL THEN
    RAISE EXCEPTION 'Active trip record not found';
  END IF;

  IF p_quantity_cft IS NULL OR p_quantity_cft <= 0 THEN
    RAISE EXCEPTION 'Quantity in CFT must be greater than zero';
  END IF;

  IF p_rate_per_cft IS NULL OR p_rate_per_cft < 0 THEN
    RAISE EXCEPTION 'Rate per CFT cannot be negative';
  END IF;

  v_total := ROUND(p_quantity_cft * p_rate_per_cft, 2);
  v_received := ROUND(COALESCE(p_amount_received, 0), 2);

  IF v_received < 0 OR v_received > v_total THEN
    RAISE EXCEPTION 'Amount received must be between 0 and total amount (%)', v_total;
  END IF;

  IF v_received > 0 AND p_payment_mode = 'Credit' THEN
    RAISE EXCEPTION 'Select Cash, UPI, or Bank transfer when amount received is greater than 0';
  END IF;

  v_remaining := v_total - v_received;
  v_status := CASE
    WHEN v_received = 0 THEN 'Credit'
    WHEN v_remaining = 0 THEN 'Paid'
    ELSE 'Partially Paid'
  END;

  SELECT name INTO v_customer_name
  FROM public.customers
  WHERE id = p_customer_id AND business_id = p_business_id;

  IF v_customer_name IS NULL THEN
    RAISE EXCEPTION 'Customer not found';
  END IF;

  UPDATE public.trips
  SET trip_date = p_trip_date,
      customer_id = p_customer_id,
      vehicle_number = UPPER(TRIM(p_vehicle_number)),
      vehicle_type = TRIM(p_vehicle_type),
      material_type_id = p_material_type_id,
      material_name = TRIM(p_material_name),
      quantity_cft = ROUND(p_quantity_cft, 2),
      rate_per_cft = ROUND(p_rate_per_cft, 2),
      total_amount = v_total,
      amount_received = v_received,
      remaining_balance = v_remaining,
      payment_mode = p_payment_mode,
      remarks = NULLIF(TRIM(p_remarks), '')
  WHERE id = p_trip_id;

  UPDATE public.sales
  SET sale_date = p_trip_date,
      customer_id = p_customer_id,
      total_amount = v_total,
      cash_received = v_received,
      credit_amount = v_remaining,
      payment_status = v_status
  WHERE trip_id = p_trip_id AND business_id = p_business_id;

  IF v_received > 0 THEN
    UPDATE public.payment_transactions
    SET transaction_date = p_trip_date,
        party_name = v_customer_name,
        customer_id = p_customer_id,
        amount = v_received,
        payment_mode = p_payment_mode,
        remarks = COALESCE(NULLIF(TRIM(p_remarks), ''), 'On-trip payment'),
        is_reversed = false
    WHERE related_table = 'trips' AND related_id = p_trip_id AND business_id = p_business_id;

    IF NOT FOUND THEN
      v_txn_code := public.next_doc_code(p_business_id, 'TXN', p_trip_date, 'payment_transactions');
      INSERT INTO public.payment_transactions (
        business_id, transaction_code, transaction_date, payment_type, direction,
        party_name, customer_id, related_table, related_id, related_reference,
        amount, payment_mode, remarks, created_by
      )
      VALUES (
        p_business_id, v_txn_code, p_trip_date, 'Customer payment received', 'IN',
        v_customer_name, p_customer_id, 'trips', p_trip_id, v_old.trip_code,
        v_received, p_payment_mode, COALESCE(NULLIF(TRIM(p_remarks), ''), 'On-trip payment'), v_uid
      );
    END IF;
  ELSE
    UPDATE public.payment_transactions
    SET is_reversed = true
    WHERE related_table = 'trips' AND related_id = p_trip_id AND business_id = p_business_id;
  END IF;

  INSERT INTO public.audit_logs (business_id, actor_user_id, actor_role, action, table_name, record_id, summary, old_data, new_data)
  VALUES (
    p_business_id, v_uid, v_role, 'UPDATE', 'trips', p_trip_id,
    'Edited trip ' || v_old.trip_code || ' (' || ROUND(p_quantity_cft, 2) || ' CFT, ₹' || v_total || ')',
    jsonb_build_object('total_amount', v_old.total_amount, 'amount_received', v_old.amount_received, 'quantity_cft', v_old.quantity_cft),
    jsonb_build_object('total_amount', v_total, 'amount_received', v_received, 'quantity_cft', ROUND(p_quantity_cft, 2))
  );

  RETURN jsonb_build_object('trip_id', p_trip_id, 'trip_code', v_old.trip_code, 'total_amount', v_total, 'remaining_balance', v_remaining);
END;
$$;

CREATE OR REPLACE FUNCTION public.update_expense(
  p_business_id UUID,
  p_expense_id UUID,
  p_expense_date DATE,
  p_category TEXT,
  p_description TEXT,
  p_amount NUMERIC,
  p_payment_mode TEXT,
  p_machinery_id UUID DEFAULT NULL,
  p_vehicle_id UUID DEFAULT NULL,
  p_receipt_path TEXT DEFAULT NULL,
  p_remarks TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := (select auth.uid());
  v_role TEXT := public.current_user_role(p_business_id);
  v_old RECORD;
  v_amount NUMERIC(14,2) := ROUND(COALESCE(p_amount, 0), 2);
  v_party TEXT;
BEGIN
  IF v_role IS NULL OR v_role NOT IN ('OWNER', 'MANAGER', 'ACCOUNTANT') THEN
    RAISE EXCEPTION 'You do not have permission to edit expenses';
  END IF;

  SELECT * INTO v_old
  FROM public.expenses
  WHERE id = p_expense_id AND business_id = p_business_id AND is_reversed = false
  FOR UPDATE;

  IF v_old IS NULL THEN
    RAISE EXCEPTION 'Active expense record not found';
  END IF;

  IF v_amount <= 0 THEN
    RAISE EXCEPTION 'Expense amount must be greater than zero';
  END IF;

  IF NULLIF(TRIM(p_description), '') IS NULL THEN
    RAISE EXCEPTION 'Expense description is required';
  END IF;

  v_party := p_category || ' — ' || LEFT(TRIM(p_description), 60);

  UPDATE public.expenses
  SET expense_date = p_expense_date,
      category = p_category,
      description = TRIM(p_description),
      amount = v_amount,
      payment_mode = p_payment_mode,
      machinery_id = p_machinery_id,
      vehicle_id = p_vehicle_id,
      receipt_path = COALESCE(NULLIF(TRIM(p_receipt_path), ''), receipt_path),
      remarks = NULLIF(TRIM(p_remarks), '')
  WHERE id = p_expense_id;

  UPDATE public.payment_transactions
  SET transaction_date = p_expense_date,
      party_name = v_party,
      amount = v_amount,
      payment_mode = p_payment_mode,
      remarks = NULLIF(TRIM(p_remarks), '')
  WHERE related_table = 'expenses' AND related_id = p_expense_id AND business_id = p_business_id;

  INSERT INTO public.audit_logs (business_id, actor_user_id, actor_role, action, table_name, record_id, summary, old_data, new_data)
  VALUES (
    p_business_id, v_uid, v_role, 'UPDATE', 'expenses', p_expense_id,
    'Edited expense ' || v_old.expense_code || ' (' || p_category || ', ₹' || v_amount || ')',
    jsonb_build_object('category', v_old.category, 'amount', v_old.amount, 'description', v_old.description),
    jsonb_build_object('category', p_category, 'amount', v_amount, 'description', TRIM(p_description))
  );

  RETURN jsonb_build_object('expense_id', p_expense_id, 'expense_code', v_old.expense_code);
END;
$$;

CREATE OR REPLACE FUNCTION public.sync_subsequent_salary_weeks(
  p_business_id UUID,
  p_employee_id UUID,
  p_from_week_end DATE
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_prev_rem NUMERIC(14,2);
  v_rec RECORD;
  v_paid NUMERIC(14,2);
  v_total NUMERIC(14,2);
  v_rem NUMERIC(14,2);
  v_status TEXT;
BEGIN
  SELECT COALESCE(remaining_balance, 0) INTO v_prev_rem
  FROM public.salary_records
  WHERE business_id = p_business_id
    AND employee_id = p_employee_id
    AND is_reversed = false
    AND week_end <= p_from_week_end
  ORDER BY week_end DESC
  LIMIT 1;

  v_prev_rem := COALESCE(v_prev_rem, 0);

  FOR v_rec IN
    SELECT *
    FROM public.salary_records
    WHERE business_id = p_business_id
      AND employee_id = p_employee_id
      AND is_reversed = false
      AND week_start > p_from_week_end
    ORDER BY week_start ASC
    FOR UPDATE
  LOOP
    SELECT COALESCE(SUM(amount), 0) INTO v_paid
    FROM public.salary_payments
    WHERE salary_record_id = v_rec.id AND is_reversed = false;

    v_total := GREATEST(0, v_rec.salary_earned + v_rec.overtime_amount + v_prev_rem - v_rec.advance_deduction);
    IF v_paid > v_total THEN
      RAISE EXCEPTION 'Future week (% to %) already has ₹% paid, which exceeds updated payable ₹%. Reverse future payment first.',
        v_rec.week_start, v_rec.week_end, v_paid, v_total;
    END IF;

    v_rem := v_total - v_paid;
    v_status := CASE
      WHEN v_rem = 0 THEN 'Paid'
      WHEN v_paid > 0 THEN 'Partially Paid'
      ELSE 'Unpaid'
    END;

    UPDATE public.salary_records
    SET previous_pending = v_prev_rem,
        total_payable = v_total,
        amount_paid = v_paid,
        remaining_balance = v_rem,
        payment_status = v_status
    WHERE id = v_rec.id;

    v_prev_rem := v_rem;
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION public.update_salary_record_inputs(
  p_business_id UUID,
  p_salary_record_id UUID,
  p_attendance_days NUMERIC,
  p_overtime_amount NUMERIC,
  p_salary_earned NUMERIC,
  p_advance_deduction NUMERIC,
  p_remarks TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := (select auth.uid());
  v_role TEXT := public.current_user_role(p_business_id);
  v_rec RECORD;
  v_paid NUMERIC(14,2);
  v_total_payable NUMERIC(14,2);
  v_remaining NUMERIC(14,2);
  v_status TEXT;
BEGIN
  IF v_role IS NULL OR v_role NOT IN ('OWNER', 'ACCOUNTANT') THEN
    RAISE EXCEPTION 'Only OWNER or ACCOUNTANT can update salary records';
  END IF;

  SELECT * INTO v_rec
  FROM public.salary_records
  WHERE id = p_salary_record_id AND business_id = p_business_id
  FOR UPDATE;

  IF v_rec IS NULL THEN
    RAISE EXCEPTION 'Salary record not found';
  END IF;

  SELECT COALESCE(SUM(amount), 0) INTO v_paid
  FROM public.salary_payments
  WHERE salary_record_id = v_rec.id AND is_reversed = false;

  v_total_payable := GREATEST(0, ROUND(p_salary_earned, 2) + ROUND(p_overtime_amount, 2) + v_rec.previous_pending - ROUND(p_advance_deduction, 2));
  IF v_paid > v_total_payable THEN
    RAISE EXCEPTION 'Total payable (₹%) cannot be reduced below amount already paid (₹%)', v_total_payable, v_paid;
  END IF;

  v_remaining := v_total_payable - v_paid;
  v_status := CASE
    WHEN v_remaining = 0 THEN 'Paid'
    WHEN v_paid > 0 THEN 'Partially Paid'
    ELSE 'Unpaid'
  END;

  UPDATE public.salary_records
  SET attendance_days = GREATEST(0, ROUND(COALESCE(p_attendance_days, 0), 2)),
      overtime_amount = GREATEST(0, ROUND(COALESCE(p_overtime_amount, 0), 2)),
      salary_earned = GREATEST(0, ROUND(COALESCE(p_salary_earned, 0), 2)),
      advance_deduction = GREATEST(0, ROUND(COALESCE(p_advance_deduction, 0), 2)),
      total_payable = v_total_payable,
      amount_paid = v_paid,
      remaining_balance = v_remaining,
      payment_status = v_status,
      remarks = NULLIF(TRIM(p_remarks), '')
  WHERE id = v_rec.id;

  PERFORM public.sync_subsequent_salary_weeks(p_business_id, v_rec.employee_id, v_rec.week_end);

  INSERT INTO public.audit_logs (business_id, actor_user_id, actor_role, action, table_name, record_id, summary, old_data, new_data)
  VALUES (
    p_business_id, v_uid, v_role, 'UPDATE', 'salary_records', v_rec.id,
    'Updated weekly salary inputs (Total payable ₹' || v_total_payable || ', Remaining ₹' || v_remaining || ')',
    jsonb_build_object('salary_earned', v_rec.salary_earned, 'overtime_amount', v_rec.overtime_amount, 'advance_deduction', v_rec.advance_deduction, 'total_payable', v_rec.total_payable),
    jsonb_build_object('salary_earned', ROUND(p_salary_earned, 2), 'overtime_amount', ROUND(p_overtime_amount, 2), 'advance_deduction', ROUND(p_advance_deduction, 2), 'total_payable', v_total_payable)
  );

  RETURN jsonb_build_object('total_payable', v_total_payable, 'remaining_balance', v_remaining, 'payment_status', v_status);
END;
$$;

CREATE OR REPLACE FUNCTION public.record_salary_payment(
  p_business_id UUID,
  p_salary_record_id UUID,
  p_payment_date DATE,
  p_amount NUMERIC,
  p_payment_mode TEXT,
  p_reference_number TEXT DEFAULT NULL,
  p_remarks TEXT DEFAULT NULL,
  p_idempotency_key TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := (select auth.uid());
  v_role TEXT := public.current_user_role(p_business_id);
  v_existing RECORD;
  v_rec RECORD;
  v_emp_name TEXT;
  v_amount NUMERIC(14,2) := ROUND(COALESCE(p_amount, 0), 2);
  v_new_paid NUMERIC(14,2);
  v_new_remaining NUMERIC(14,2);
  v_new_status TEXT;
  v_pay_code TEXT;
  v_txn_code TEXT;
  v_payment_id UUID;
BEGIN
  IF v_role IS NULL OR v_role NOT IN ('OWNER', 'ACCOUNTANT') THEN
    RAISE EXCEPTION 'Only OWNER or ACCOUNTANT can record salary payments';
  END IF;

  IF p_idempotency_key IS NOT NULL THEN
    SELECT id, payment_code INTO v_existing
    FROM public.salary_payments
    WHERE business_id = p_business_id AND idempotency_key = p_idempotency_key;
    IF v_existing IS NOT NULL THEN
      RETURN jsonb_build_object('payment_id', v_existing.id, 'payment_code', v_existing.payment_code, 'duplicate_prevented', true);
    END IF;
  END IF;

  IF v_amount <= 0 THEN
    RAISE EXCEPTION 'Salary payment amount must be greater than zero';
  END IF;

  SELECT * INTO v_rec
  FROM public.salary_records
  WHERE id = p_salary_record_id AND business_id = p_business_id
  FOR UPDATE;

  IF v_rec IS NULL THEN
    RAISE EXCEPTION 'Salary record not found';
  END IF;

  IF v_amount > v_rec.remaining_balance THEN
    RAISE EXCEPTION 'Payment (₹%) exceeds remaining payable salary (₹%)', v_amount, v_rec.remaining_balance;
  END IF;

  SELECT name INTO v_emp_name FROM public.employees WHERE id = v_rec.employee_id;

  v_pay_code := public.next_doc_code(p_business_id, 'SPY', p_payment_date, 'salary_payments');
  v_txn_code := public.next_doc_code(p_business_id, 'TXN', p_payment_date, 'payment_transactions');

  INSERT INTO public.salary_payments (
    business_id, salary_record_id, employee_id, payment_code, payment_date,
    amount, payment_mode, reference_number, remarks, idempotency_key, created_by
  )
  VALUES (
    p_business_id, v_rec.id, v_rec.employee_id, v_pay_code, p_payment_date,
    v_amount, p_payment_mode, NULLIF(TRIM(p_reference_number), ''), NULLIF(TRIM(p_remarks), ''), p_idempotency_key, v_uid
  )
  RETURNING id INTO v_payment_id;

  SELECT COALESCE(SUM(amount), 0) INTO v_new_paid
  FROM public.salary_payments
  WHERE salary_record_id = v_rec.id AND is_reversed = false;

  v_new_remaining := GREATEST(0, v_rec.total_payable - v_new_paid);
  v_new_status := CASE
    WHEN v_new_remaining = 0 THEN 'Paid'
    WHEN v_new_paid > 0 THEN 'Partially Paid'
    ELSE 'Unpaid'
  END;

  UPDATE public.salary_records
  SET amount_paid = v_new_paid,
      remaining_balance = v_new_remaining,
      payment_status = v_new_status
  WHERE id = v_rec.id;

  PERFORM public.sync_subsequent_salary_weeks(p_business_id, v_rec.employee_id, v_rec.week_end);

  INSERT INTO public.payment_transactions (
    business_id, transaction_code, transaction_date, payment_type, direction,
    party_name, employee_id, related_table, related_id, related_reference,
    amount, payment_mode, reference_number, remarks, created_by
  )
  VALUES (
    p_business_id, v_txn_code, p_payment_date, 'Employee salary payment', 'OUT',
    v_emp_name, v_rec.employee_id, 'salary_payments', v_payment_id, v_pay_code,
    v_amount, p_payment_mode, NULLIF(TRIM(p_reference_number), ''), NULLIF(TRIM(p_remarks), ''), v_uid
  );

  INSERT INTO public.audit_logs (business_id, actor_user_id, actor_role, action, table_name, record_id, summary, new_data)
  VALUES (
    p_business_id, v_uid, v_role, 'INSERT', 'salary_payments', v_payment_id,
    'Paid salary ' || v_pay_code || ' to ' || v_emp_name || ' (₹' || v_amount || ')',
    jsonb_build_object('payment_id', v_payment_id, 'salary_record_id', v_rec.id, 'amount', v_amount)
  );

  RETURN jsonb_build_object(
    'payment_id', v_payment_id,
    'payment_code', v_pay_code,
    'amount_paid', v_new_paid,
    'remaining_balance', v_new_remaining,
    'payment_status', v_new_status
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.reverse_financial_transaction(
  p_business_id UUID,
  p_table_name TEXT,
  p_record_id UUID,
  p_reason TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := (select auth.uid());
  v_role TEXT := public.current_user_role(p_business_id);
  v_sp RECORD;
  v_new_paid NUMERIC(14,2);
  v_sr RECORD;
  v_new_rem NUMERIC(14,2);
  v_new_status TEXT;
BEGIN
  IF v_role IS NULL OR v_role <> 'OWNER' THEN
    RAISE EXCEPTION 'Only the business OWNER is authorized to reverse financial transactions';
  END IF;

  IF NULLIF(TRIM(p_reason), '') IS NULL THEN
    RAISE EXCEPTION 'A reversal reason is required for the audit log';
  END IF;

  IF p_table_name = 'trips' THEN
    UPDATE public.trips
    SET is_reversed = true, reversed_at = now(), reversed_by = v_uid, reversal_reason = TRIM(p_reason)
    WHERE id = p_record_id AND business_id = p_business_id AND is_reversed = false;
    IF NOT FOUND THEN RAISE EXCEPTION 'Active trip not found'; END IF;

    UPDATE public.sales SET is_reversed = true WHERE trip_id = p_record_id AND business_id = p_business_id;
    UPDATE public.payment_transactions SET is_reversed = true
    WHERE related_table = 'trips' AND related_id = p_record_id AND business_id = p_business_id;

  ELSIF p_table_name = 'expenses' THEN
    UPDATE public.expenses
    SET is_reversed = true, reversed_at = now(), reversed_by = v_uid, reversal_reason = TRIM(p_reason)
    WHERE id = p_record_id AND business_id = p_business_id AND is_reversed = false;
    IF NOT FOUND THEN RAISE EXCEPTION 'Active expense not found'; END IF;

    UPDATE public.payment_transactions SET is_reversed = true
    WHERE related_table = 'expenses' AND related_id = p_record_id AND business_id = p_business_id;

  ELSIF p_table_name = 'customer_payments' THEN
    UPDATE public.customer_payments
    SET is_reversed = true, reversed_at = now(), reversed_by = v_uid, reversal_reason = TRIM(p_reason)
    WHERE id = p_record_id AND business_id = p_business_id AND is_reversed = false;
    IF NOT FOUND THEN RAISE EXCEPTION 'Active customer payment not found'; END IF;

    UPDATE public.payment_transactions SET is_reversed = true
    WHERE related_table = 'customer_payments' AND related_id = p_record_id AND business_id = p_business_id;

  ELSIF p_table_name = 'salary_payments' THEN
    SELECT * INTO v_sp FROM public.salary_payments
    WHERE id = p_record_id AND business_id = p_business_id AND is_reversed = false
    FOR UPDATE;
    IF v_sp IS NULL THEN RAISE EXCEPTION 'Active salary payment not found'; END IF;

    UPDATE public.salary_payments
    SET is_reversed = true, reversed_at = now(), reversed_by = v_uid, reversal_reason = TRIM(p_reason)
    WHERE id = p_record_id;

    UPDATE public.payment_transactions SET is_reversed = true
    WHERE related_table = 'salary_payments' AND related_id = p_record_id AND business_id = p_business_id;

    SELECT * INTO v_sr FROM public.salary_records WHERE id = v_sp.salary_record_id FOR UPDATE;
    SELECT COALESCE(SUM(amount), 0) INTO v_new_paid FROM public.salary_payments WHERE salary_record_id = v_sr.id AND is_reversed = false;
    v_new_rem := GREATEST(0, v_sr.total_payable - v_new_paid);
    v_new_status := CASE WHEN v_new_rem = 0 THEN 'Paid' WHEN v_new_paid > 0 THEN 'Partially Paid' ELSE 'Unpaid' END;

    UPDATE public.salary_records
    SET amount_paid = v_new_paid, remaining_balance = v_new_rem, payment_status = v_new_status
    WHERE id = v_sr.id;

    PERFORM public.sync_subsequent_salary_weeks(p_business_id, v_sr.employee_id, v_sr.week_end);

  ELSE
    RAISE EXCEPTION 'Unsupported table for reversal: %', p_table_name;
  END IF;

  INSERT INTO public.audit_logs (business_id, actor_user_id, actor_role, action, table_name, record_id, summary, new_data)
  VALUES (
    p_business_id, v_uid, 'OWNER', 'REVERSE', p_table_name, p_record_id,
    'Reversed ' || p_table_name || ' record (' || p_record_id::TEXT || '): ' || TRIM(p_reason),
    jsonb_build_object('reason', TRIM(p_reason))
  );

  RETURN jsonb_build_object('reversed', true, 'table_name', p_table_name, 'record_id', p_record_id);
END;
$$;

-- 9. Grant EXECUTE on all public RPC functions cleanly
GRANT EXECUTE ON FUNCTION public.check_business_initialized() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_my_workspace() TO authenticated;
GRANT EXECUTE ON FUNCTION public.initialize_owner_business(TEXT, TEXT, TEXT, TEXT, INTEGER) TO authenticated;
GRANT EXECUTE ON FUNCTION public.assign_business_member_by_email(UUID, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.manage_business_member(UUID, UUID, TEXT, BOOLEAN) TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_trip_entry(UUID, DATE, UUID, UUID, TEXT, TEXT, UUID, TEXT, NUMERIC, NUMERIC, NUMERIC, TEXT, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.update_trip_entry(UUID, UUID, DATE, UUID, TEXT, TEXT, UUID, TEXT, NUMERIC, NUMERIC, NUMERIC, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.record_customer_payment(UUID, UUID, DATE, NUMERIC, TEXT, TEXT, TEXT, UUID, BOOLEAN, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.record_expense(UUID, DATE, TEXT, TEXT, NUMERIC, TEXT, UUID, UUID, TEXT, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.update_expense(UUID, UUID, DATE, TEXT, TEXT, NUMERIC, TEXT, UUID, UUID, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.generate_weekly_salaries(UUID, DATE, DATE) TO authenticated;
GRANT EXECUTE ON FUNCTION public.update_salary_record_inputs(UUID, UUID, NUMERIC, NUMERIC, NUMERIC, NUMERIC, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.record_salary_payment(UUID, UUID, DATE, NUMERIC, TEXT, TEXT, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.reverse_financial_transaction(UUID, TEXT, UUID, TEXT) TO authenticated;
