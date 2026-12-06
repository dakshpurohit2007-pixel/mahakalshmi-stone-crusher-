-- ============================================================================
-- Mahalakshmi Stone Crusher Management Software
-- Migration 003: Atomic PostgreSQL RPC Functions & Helpers
-- ============================================================================

-- Helper: Generate readable sequential code per business & prefix
CREATE OR REPLACE FUNCTION public.next_doc_code(
  p_business_id UUID,
  p_prefix TEXT,
  p_date DATE,
  p_table TEXT
)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_date_part TEXT := to_char(COALESCE(p_date, CURRENT_DATE), 'YYYYMMDD');
  v_count INTEGER := 0;
BEGIN
  IF p_table = 'trips' THEN
    SELECT COUNT(*) + 1 INTO v_count FROM public.trips WHERE business_id = p_business_id AND trip_date = p_date;
  ELSIF p_table = 'sales' THEN
    SELECT COUNT(*) + 1 INTO v_count FROM public.sales WHERE business_id = p_business_id AND sale_date = p_date;
  ELSIF p_table = 'expenses' THEN
    SELECT COUNT(*) + 1 INTO v_count FROM public.expenses WHERE business_id = p_business_id AND expense_date = p_date;
  ELSIF p_table = 'customer_payments' THEN
    SELECT COUNT(*) + 1 INTO v_count FROM public.customer_payments WHERE business_id = p_business_id AND payment_date = p_date;
  ELSIF p_table = 'salary_payments' THEN
    SELECT COUNT(*) + 1 INTO v_count FROM public.salary_payments WHERE business_id = p_business_id AND payment_date = p_date;
  ELSIF p_table = 'payment_transactions' THEN
    SELECT COUNT(*) + 1 INTO v_count FROM public.payment_transactions WHERE business_id = p_business_id AND transaction_date = p_date;
  END IF;

  RETURN p_prefix || '-' || v_date_part || '-' || lpad(v_count::TEXT, 4, '0') || '-' || upper(substr(replace(gen_random_uuid()::TEXT, '-', ''), 1, 4));
END;
$$;

-- ----------------------------------------------------------------------------
-- 1. Check whether initial Owner/Business setup has already occurred
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.check_business_initialized()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (SELECT 1 FROM public.businesses LIMIT 1);
$$;

GRANT EXECUTE ON FUNCTION public.check_business_initialized() TO anon, authenticated;

-- ----------------------------------------------------------------------------
-- 2. Initialize the first business & assign the calling user as OWNER (one-time lock)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.initialize_owner_business(
  p_business_name TEXT,
  p_owner_name TEXT DEFAULT NULL,
  p_phone TEXT DEFAULT NULL,
  p_address TEXT DEFAULT NULL,
  p_weekly_salary_start_day INTEGER DEFAULT 1
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := (select auth.uid());
  v_business_id UUID;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  IF NULLIF(TRIM(p_business_name), '') IS NULL THEN
    RAISE EXCEPTION 'Business name is required';
  END IF;

  -- Serialize first-owner setup to prevent race conditions
  PERFORM pg_advisory_xact_lock(982451);

  IF EXISTS (SELECT 1 FROM public.businesses LIMIT 1) THEN
    RAISE EXCEPTION 'A business is already initialized. Ask the Owner to add your account.';
  END IF;

  -- Ensure profile exists and update name/phone if provided
  INSERT INTO public.profiles (id, full_name, email, phone)
  SELECT
    u.id,
    COALESCE(NULLIF(TRIM(p_owner_name), ''), NULLIF(TRIM(u.raw_user_meta_data->>'full_name'), ''), split_part(COALESCE(u.email, 'Owner'), '@', 1)),
    u.email,
    COALESCE(NULLIF(TRIM(p_phone), ''), u.raw_user_meta_data->>'phone')
  FROM auth.users u
  WHERE u.id = v_uid
  ON CONFLICT (id) DO UPDATE
    SET full_name = COALESCE(NULLIF(TRIM(p_owner_name), ''), public.profiles.full_name),
        phone = COALESCE(NULLIF(TRIM(p_phone), ''), public.profiles.phone);

  INSERT INTO public.businesses (name, address, phone, owner_user_id, is_initialized)
  VALUES (TRIM(p_business_name), NULLIF(TRIM(p_address), ''), NULLIF(TRIM(p_phone), ''), v_uid, true)
  RETURNING id INTO v_business_id;

  INSERT INTO public.business_members (business_id, user_id, role, is_active, invited_by)
  VALUES (v_business_id, v_uid, 'OWNER', true, v_uid);

  INSERT INTO public.business_settings (
    business_id,
    weekly_salary_start_day
  )
  VALUES (
    v_business_id,
    COALESCE(p_weekly_salary_start_day, 1)
  );

  -- Seed default aggregate/stone material types (Owner can edit/add in Settings)
  INSERT INTO public.material_types (business_id, name, default_rate_per_cft)
  VALUES
    (v_business_id, '10mm aggregate', 32.00),
    (v_business_id, '20mm aggregate', 30.00),
    (v_business_id, '40mm aggregate', 28.00),
    (v_business_id, 'Stone dust', 22.00),
    (v_business_id, 'Other', 0.00);

  INSERT INTO public.audit_logs (business_id, actor_user_id, actor_role, action, table_name, record_id, summary, new_data)
  VALUES (
    v_business_id,
    v_uid,
    'OWNER',
    'BUSINESS_INIT',
    'businesses',
    v_business_id,
    'Initialized business "' || TRIM(p_business_name) || '" and assigned initial OWNER',
    jsonb_build_object('business_name', TRIM(p_business_name), 'owner_user_id', v_uid)
  );

  RETURN jsonb_build_object(
    'business_id', v_business_id,
    'role', 'OWNER'
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.initialize_owner_business(TEXT, TEXT, TEXT, TEXT, INTEGER) TO authenticated;

-- ----------------------------------------------------------------------------
-- 3. Get current user's workspace context (profile, membership, business, settings)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_my_workspace()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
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
BEGIN
  SELECT EXISTS (SELECT 1 FROM public.businesses LIMIT 1) INTO v_initialized;

  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('authenticated', false, 'business_initialized', v_initialized);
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

GRANT EXECUTE ON FUNCTION public.get_my_workspace() TO authenticated;

-- ----------------------------------------------------------------------------
-- 4. Owner-only User Management: Assign existing registered user by email
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.assign_business_member_by_email(
  p_business_id UUID,
  p_email TEXT,
  p_role TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := (select auth.uid());
  v_target_user RECORD;
  v_member_id UUID;
BEGIN
  IF NOT public.has_business_role(p_business_id, ARRAY['OWNER']) THEN
    RAISE EXCEPTION 'Only the business OWNER can manage users';
  END IF;

  IF p_role NOT IN ('MANAGER', 'ACCOUNTANT', 'OPERATOR') THEN
    RAISE EXCEPTION 'Invalid role. Allowed roles: MANAGER, ACCOUNTANT, OPERATOR';
  END IF;

  SELECT id, full_name, email INTO v_target_user
  FROM public.profiles
  WHERE LOWER(TRIM(email)) = LOWER(TRIM(p_email))
  LIMIT 1;

  IF v_target_user IS NULL THEN
    RAISE EXCEPTION 'No registered account found for %. Ask this staff member to register an account on the Login page first.', p_email;
  END IF;

  IF v_target_user.id = v_uid THEN
    RAISE EXCEPTION 'You cannot change your own OWNER role';
  END IF;

  INSERT INTO public.business_members (business_id, user_id, role, is_active, invited_by)
  VALUES (p_business_id, v_target_user.id, p_role, true, v_uid)
  ON CONFLICT (business_id, user_id) DO UPDATE
    SET role = EXCLUDED.role,
        is_active = true,
        invited_by = v_uid
  RETURNING id INTO v_member_id;

  INSERT INTO public.audit_logs (business_id, actor_user_id, actor_role, action, table_name, record_id, summary, new_data)
  VALUES (
    p_business_id,
    v_uid,
    'OWNER',
    'ROLE_CHANGE',
    'business_members',
    v_member_id,
    'Assigned role ' || p_role || ' to ' || COALESCE(v_target_user.email, v_target_user.id::TEXT),
    jsonb_build_object('user_id', v_target_user.id, 'email', v_target_user.email, 'role', p_role)
  );

  RETURN jsonb_build_object('member_id', v_member_id, 'user_id', v_target_user.id, 'role', p_role);
END;
$$;

GRANT EXECUTE ON FUNCTION public.assign_business_member_by_email(UUID, TEXT, TEXT) TO authenticated;

-- ----------------------------------------------------------------------------
-- 5. Atomic RPC: create_trip_entry
-- ----------------------------------------------------------------------------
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
  IF v_role NOT IN ('OWNER', 'MANAGER', 'OPERATOR') THEN
    RAISE EXCEPTION 'You do not have permission to create trip entries';
  END IF;

  -- Idempotency check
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

  IF v_received = 0 THEN
    v_status := 'Credit';
  ELSIF v_remaining = 0 THEN
    v_status := 'Paid';
  ELSE
    v_status := 'Partially Paid';
  END IF;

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
    p_vehicle_type, p_material_type_id, TRIM(p_material_name), ROUND(p_quantity_cft, 2), ROUND(p_rate_per_cft, 2),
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

  -- Log upfront cash/UPI/bank received on-site in unified payment_transactions (never counted as extra sale)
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

GRANT EXECUTE ON FUNCTION public.create_trip_entry(UUID, DATE, UUID, UUID, TEXT, TEXT, UUID, TEXT, NUMERIC, NUMERIC, NUMERIC, TEXT, TEXT, TEXT) TO authenticated;

-- ----------------------------------------------------------------------------
-- 6. Atomic RPC: record_customer_payment (reduces Khata balance, never a new sale)
-- ----------------------------------------------------------------------------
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
  IF v_role NOT IN ('OWNER', 'ACCOUNTANT') THEN
    RAISE EXCEPTION 'Only OWNER or ACCOUNTANT can record customer payments';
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

GRANT EXECUTE ON FUNCTION public.record_customer_payment(UUID, UUID, DATE, NUMERIC, TEXT, TEXT, TEXT, UUID, BOOLEAN, TEXT) TO authenticated;

-- ----------------------------------------------------------------------------
-- 7. Atomic RPC: record_expense (shared single source for Expenses & Machinery)
-- ----------------------------------------------------------------------------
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
  IF v_role NOT IN ('OWNER', 'MANAGER', 'ACCOUNTANT') THEN
    RAISE EXCEPTION 'You do not have permission to record expenses';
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

GRANT EXECUTE ON FUNCTION public.record_expense(UUID, DATE, TEXT, TEXT, NUMERIC, TEXT, UUID, UUID, TEXT, TEXT, TEXT) TO authenticated;

-- ----------------------------------------------------------------------------
-- 8. Atomic RPC: generate_weekly_salaries (with automatic unpaid carry-forward)
-- ----------------------------------------------------------------------------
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
  IF v_role NOT IN ('OWNER', 'ACCOUNTANT') THEN
    RAISE EXCEPTION 'Only OWNER or ACCOUNTANT can generate weekly salaries';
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
    -- Carry forward remaining_balance from the latest prior week record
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
      -- Reopening/re-syncing never duplicates or erases existing salary_payments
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

GRANT EXECUTE ON FUNCTION public.generate_weekly_salaries(UUID, DATE, DATE) TO authenticated;

-- ----------------------------------------------------------------------------
-- 9. Atomic RPC: update_salary_record_inputs (safe recalculation without touching payments)
-- ----------------------------------------------------------------------------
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
  IF v_role NOT IN ('OWNER', 'ACCOUNTANT') THEN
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
    RAISE EXCEPTION 'Total payable (%) cannot be reduced below amount already paid (%)', v_total_payable, v_paid;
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

  INSERT INTO public.audit_logs (business_id, actor_user_id, actor_role, action, table_name, record_id, summary, old_data, new_data)
  VALUES (
    p_business_id, v_uid, v_role, 'UPDATE', 'salary_records', v_rec.id,
    'Updated weekly salary inputs (Total payable ₹' || v_total_payable || ', Remaining ₹' || v_remaining || ')',
    jsonb_build_object('salary_earned', v_rec.salary_earned, 'total_payable', v_rec.total_payable),
    jsonb_build_object('salary_earned', ROUND(p_salary_earned, 2), 'total_payable', v_total_payable)
  );

  RETURN jsonb_build_object('total_payable', v_total_payable, 'remaining_balance', v_remaining, 'payment_status', v_status);
END;
$$;

GRANT EXECUTE ON FUNCTION public.update_salary_record_inputs(UUID, UUID, NUMERIC, NUMERIC, NUMERIC, NUMERIC, TEXT) TO authenticated;

-- ----------------------------------------------------------------------------
-- 10. Atomic RPC: record_salary_payment
-- ----------------------------------------------------------------------------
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
  IF v_role NOT IN ('OWNER', 'ACCOUNTANT') THEN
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

GRANT EXECUTE ON FUNCTION public.record_salary_payment(UUID, UUID, DATE, NUMERIC, TEXT, TEXT, TEXT, TEXT) TO authenticated;

-- ----------------------------------------------------------------------------
-- 11. Atomic RPC: reverse_financial_transaction (OWNER authorization only)
-- ----------------------------------------------------------------------------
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
  IF v_role <> 'OWNER' THEN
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

GRANT EXECUTE ON FUNCTION public.reverse_financial_transaction(UUID, TEXT, UUID, TEXT) TO authenticated;
