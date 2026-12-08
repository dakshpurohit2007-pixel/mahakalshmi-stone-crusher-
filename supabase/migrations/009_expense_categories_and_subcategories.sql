-- ============================================================================
-- Mahalakshmi Stone Crusher Management Software
-- Migration 009: Structured Expense Categories, Subcategories, Partner
-- Withdrawals, Asset Fuel Tracking & Operating vs. Non-Operating Grouping
-- Safe to run multiple times (idempotent)
-- ============================================================================

-- 1. Add new columns to public.expenses
ALTER TABLE public.expenses
  ADD COLUMN IF NOT EXISTS subcategory TEXT,
  ADD COLUMN IF NOT EXISTS partner_name TEXT,
  ADD COLUMN IF NOT EXISTS expense_group TEXT NOT NULL DEFAULT 'BUSINESS_OPERATING';

-- 2. Update category & expense_group check constraints on public.expenses
ALTER TABLE public.expenses DROP CONSTRAINT IF EXISTS expenses_category_check;
ALTER TABLE public.expenses
  ADD CONSTRAINT expenses_category_check CHECK (
    category IN (
      'Diesel / Petrol',
      'Repair & Maintenance',
      'Operating Cost',
      'Partner Withdrawal',
      'Political',
      'Personal',
      'Miscellaneous',
      -- Legacy categories kept compatible for safe migration
      'Diesel',
      'Repair',
      'Service and maintenance',
      'Operating cost'
    )
  );

ALTER TABLE public.expenses DROP CONSTRAINT IF EXISTS expenses_expense_group_check;
ALTER TABLE public.expenses
  ADD CONSTRAINT expenses_expense_group_check CHECK (
    expense_group IN ('BUSINESS_OPERATING', 'NON_OPERATING_DRAWING')
  );

-- 3. Ensure machinery.asset_type supports all fleet/plant types cleanly
ALTER TABLE public.machinery DROP CONSTRAINT IF EXISTS machinery_asset_type_check;
ALTER TABLE public.machinery
  ADD CONSTRAINT machinery_asset_type_check CHECK (length(trim(asset_type)) > 0);

-- 4. Backfill legacy expense rows to structured categories, subcategories & groups
UPDATE public.expenses
SET
  category = 'Diesel / Petrol',
  subcategory = COALESCE(NULLIF(TRIM(subcategory), ''), 'Diesel'),
  expense_group = 'BUSINESS_OPERATING'
WHERE category = 'Diesel';

UPDATE public.expenses
SET
  category = 'Repair & Maintenance',
  subcategory = COALESCE(NULLIF(TRIM(subcategory), ''), 'Repair'),
  expense_group = 'BUSINESS_OPERATING'
WHERE category = 'Repair';

UPDATE public.expenses
SET
  category = 'Repair & Maintenance',
  subcategory = COALESCE(NULLIF(TRIM(subcategory), ''), 'Service & Maintenance'),
  expense_group = 'BUSINESS_OPERATING'
WHERE category = 'Service and maintenance';

UPDATE public.expenses
SET
  category = 'Operating Cost',
  subcategory = COALESCE(NULLIF(TRIM(subcategory), ''), 'Other Operating'),
  expense_group = 'BUSINESS_OPERATING'
WHERE category = 'Operating cost';

UPDATE public.expenses
SET
  subcategory = COALESCE(NULLIF(TRIM(subcategory), ''), 'General Misc'),
  expense_group = 'BUSINESS_OPERATING'
WHERE category = 'Miscellaneous';

UPDATE public.expenses
SET expense_group = 'NON_OPERATING_DRAWING'
WHERE category IN ('Partner Withdrawal', 'Personal')
  AND expense_group <> 'NON_OPERATING_DRAWING';

UPDATE public.expenses
SET expense_group = 'BUSINESS_OPERATING'
WHERE category NOT IN ('Partner Withdrawal', 'Personal')
  AND expense_group <> 'BUSINESS_OPERATING';

-- 5. Indexes for fast category, subcategory, expense_group, and asset filtering
CREATE INDEX IF NOT EXISTS idx_expenses_subcategory
  ON public.expenses(business_id, subcategory);

CREATE INDEX IF NOT EXISTS idx_expenses_expense_group
  ON public.expenses(business_id, expense_group);

CREATE INDEX IF NOT EXISTS idx_expenses_vehicle_id
  ON public.expenses(vehicle_id);

-- 6. RLS Policies for public.expenses (OWNER, MANAGER, ACCOUNTANT)
ALTER TABLE public.expenses ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "expenses_select_permitted" ON public.expenses;
DROP POLICY IF EXISTS "expenses_insert_permitted" ON public.expenses;
DROP POLICY IF EXISTS "expenses_update_permitted" ON public.expenses;
DROP POLICY IF EXISTS "expenses_delete_owner" ON public.expenses;

CREATE POLICY "expenses_select_permitted"
  ON public.expenses FOR SELECT
  TO authenticated
  USING (public.has_business_role(business_id, ARRAY['OWNER', 'MANAGER', 'ACCOUNTANT']));

CREATE POLICY "expenses_insert_permitted"
  ON public.expenses FOR INSERT
  TO authenticated
  WITH CHECK (public.has_business_role(business_id, ARRAY['OWNER', 'MANAGER', 'ACCOUNTANT']));

CREATE POLICY "expenses_update_permitted"
  ON public.expenses FOR UPDATE
  TO authenticated
  USING (public.has_business_role(business_id, ARRAY['OWNER', 'MANAGER', 'ACCOUNTANT']))
  WITH CHECK (public.has_business_role(business_id, ARRAY['OWNER', 'MANAGER', 'ACCOUNTANT']));

CREATE POLICY "expenses_delete_owner"
  ON public.expenses FOR DELETE
  TO authenticated
  USING (public.has_business_role(business_id, ARRAY['OWNER']));

-- 7. Replace record_expense RPC with subcategory, partner_name & expense_group support
DROP FUNCTION IF EXISTS public.record_expense(UUID, DATE, TEXT, TEXT, NUMERIC, TEXT, UUID, UUID, TEXT, TEXT, TEXT);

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
  p_idempotency_key TEXT DEFAULT NULL,
  p_subcategory TEXT DEFAULT NULL,
  p_partner_name TEXT DEFAULT NULL,
  p_expense_group TEXT DEFAULT NULL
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
  v_category TEXT := TRIM(COALESCE(p_category, ''));
  v_subcategory TEXT := NULLIF(TRIM(p_subcategory), '');
  v_partner_name TEXT := NULLIF(TRIM(p_partner_name), '');
  v_expense_group TEXT;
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
      RETURN jsonb_build_object(
        'expense_id', v_existing.id,
        'expense_code', v_existing.expense_code,
        'duplicate_prevented', true
      );
    END IF;
  END IF;

  IF v_amount <= 0 THEN
    RAISE EXCEPTION 'Expense amount must be greater than zero';
  END IF;

  IF NULLIF(v_category, '') IS NULL THEN
    RAISE EXCEPTION 'Expense category is required';
  END IF;

  IF NULLIF(TRIM(p_description), '') IS NULL THEN
    RAISE EXCEPTION 'Expense description is required';
  END IF;

  v_expense_group := COALESCE(
    NULLIF(TRIM(p_expense_group), ''),
    CASE
      WHEN v_category IN ('Partner Withdrawal', 'Personal') THEN 'NON_OPERATING_DRAWING'
      ELSE 'BUSINESS_OPERATING'
    END
  );

  IF v_expense_group NOT IN ('BUSINESS_OPERATING', 'NON_OPERATING_DRAWING') THEN
    RAISE EXCEPTION 'Invalid expense group: %', v_expense_group;
  END IF;

  v_expense_code := public.next_doc_code(p_business_id, 'EXP', p_expense_date, 'expenses');
  v_txn_code := public.next_doc_code(p_business_id, 'TXN', p_expense_date, 'payment_transactions');
  v_party := v_category
    || COALESCE(' (' || v_subcategory || ')', '')
    || COALESCE(' [' || v_partner_name || ']', '')
    || ' — ' || LEFT(TRIM(p_description), 60);

  INSERT INTO public.expenses (
    business_id, expense_code, expense_date, category, subcategory, partner_name,
    expense_group, description, amount, payment_mode, machinery_id, vehicle_id,
    receipt_path, remarks, idempotency_key, created_by
  )
  VALUES (
    p_business_id, v_expense_code, p_expense_date, v_category, v_subcategory, v_partner_name,
    v_expense_group, TRIM(p_description), v_amount, p_payment_mode, p_machinery_id, p_vehicle_id,
    NULLIF(TRIM(p_receipt_path), ''), NULLIF(TRIM(p_remarks), ''), p_idempotency_key, v_uid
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

  INSERT INTO public.audit_logs (
    business_id, actor_user_id, actor_role, action, table_name, record_id, summary, new_data
  )
  VALUES (
    p_business_id, v_uid, v_role, 'INSERT', 'expenses', v_expense_id,
    'Recorded expense ' || v_expense_code || ' (' || v_category || COALESCE(' / ' || v_subcategory, '') || ', ₹' || v_amount || ')',
    jsonb_build_object(
      'expense_id', v_expense_id,
      'category', v_category,
      'subcategory', v_subcategory,
      'partner_name', v_partner_name,
      'expense_group', v_expense_group,
      'amount', v_amount,
      'machinery_id', p_machinery_id,
      'vehicle_id', p_vehicle_id
    )
  );

  RETURN jsonb_build_object('expense_id', v_expense_id, 'expense_code', v_expense_code);
END;
$$;

-- 8. Replace update_expense RPC with subcategory, partner_name & expense_group support
DROP FUNCTION IF EXISTS public.update_expense(UUID, UUID, DATE, TEXT, TEXT, NUMERIC, TEXT, UUID, UUID, TEXT, TEXT);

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
  p_remarks TEXT DEFAULT NULL,
  p_subcategory TEXT DEFAULT NULL,
  p_partner_name TEXT DEFAULT NULL,
  p_expense_group TEXT DEFAULT NULL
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
  v_category TEXT := TRIM(COALESCE(p_category, ''));
  v_subcategory TEXT := NULLIF(TRIM(p_subcategory), '');
  v_partner_name TEXT := NULLIF(TRIM(p_partner_name), '');
  v_expense_group TEXT;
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

  IF NULLIF(v_category, '') IS NULL THEN
    RAISE EXCEPTION 'Expense category is required';
  END IF;

  IF NULLIF(TRIM(p_description), '') IS NULL THEN
    RAISE EXCEPTION 'Expense description is required';
  END IF;

  v_expense_group := COALESCE(
    NULLIF(TRIM(p_expense_group), ''),
    CASE
      WHEN v_category IN ('Partner Withdrawal', 'Personal') THEN 'NON_OPERATING_DRAWING'
      ELSE 'BUSINESS_OPERATING'
    END
  );

  IF v_expense_group NOT IN ('BUSINESS_OPERATING', 'NON_OPERATING_DRAWING') THEN
    RAISE EXCEPTION 'Invalid expense group: %', v_expense_group;
  END IF;

  v_party := v_category
    || COALESCE(' (' || v_subcategory || ')', '')
    || COALESCE(' [' || v_partner_name || ']', '')
    || ' — ' || LEFT(TRIM(p_description), 60);

  UPDATE public.expenses
  SET expense_date = p_expense_date,
      category = v_category,
      subcategory = v_subcategory,
      partner_name = v_partner_name,
      expense_group = v_expense_group,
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

  INSERT INTO public.audit_logs (
    business_id, actor_user_id, actor_role, action, table_name, record_id, summary, old_data, new_data
  )
  VALUES (
    p_business_id, v_uid, v_role, 'UPDATE', 'expenses', p_expense_id,
    'Edited expense ' || v_old.expense_code || ' (' || v_category || COALESCE(' / ' || v_subcategory, '') || ', ₹' || v_amount || ')',
    jsonb_build_object(
      'category', v_old.category,
      'subcategory', v_old.subcategory,
      'partner_name', v_old.partner_name,
      'expense_group', v_old.expense_group,
      'amount', v_old.amount,
      'description', v_old.description
    ),
    jsonb_build_object(
      'category', v_category,
      'subcategory', v_subcategory,
      'partner_name', v_partner_name,
      'expense_group', v_expense_group,
      'amount', v_amount,
      'description', TRIM(p_description)
    )
  );

  RETURN jsonb_build_object('expense_id', p_expense_id, 'expense_code', v_old.expense_code);
END;
$$;

GRANT EXECUTE ON FUNCTION public.record_expense(UUID, DATE, TEXT, TEXT, NUMERIC, TEXT, UUID, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.update_expense(UUID, UUID, DATE, TEXT, TEXT, NUMERIC, TEXT, UUID, UUID, TEXT, TEXT, TEXT, TEXT, TEXT) TO authenticated;
