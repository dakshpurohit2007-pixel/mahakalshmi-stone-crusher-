-- ============================================================================
-- Mahalakshmi Stone Crusher Management Software
-- Migration 004: Phase 2 Enhancements (Edit Trip, Edit Expense, Custom Vehicle Types)
-- ============================================================================

-- Allow Owner-configured custom vehicle types (non-empty text) instead of fixed 4 values
ALTER TABLE public.vehicles DROP CONSTRAINT IF EXISTS vehicles_vehicle_type_check;
ALTER TABLE public.vehicles ADD CONSTRAINT vehicles_vehicle_type_check CHECK (length(trim(vehicle_type)) > 0);

ALTER TABLE public.trips DROP CONSTRAINT IF EXISTS trips_vehicle_type_check;
ALTER TABLE public.trips ADD CONSTRAINT trips_vehicle_type_check CHECK (length(trim(vehicle_type)) > 0);

-- ----------------------------------------------------------------------------
-- Atomic RPC: update_trip_entry (Owner & Manager; updates trips, sales, payment_transactions & logs audit)
-- ----------------------------------------------------------------------------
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
  IF v_role NOT IN ('OWNER', 'MANAGER') THEN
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

  -- Sync linked payment_transactions row cleanly without creating duplicates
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

GRANT EXECUTE ON FUNCTION public.update_trip_entry(UUID, UUID, DATE, UUID, TEXT, TEXT, UUID, TEXT, NUMERIC, NUMERIC, NUMERIC, TEXT, TEXT) TO authenticated;

-- ----------------------------------------------------------------------------
-- Atomic RPC: update_expense (Owner, Manager, Accountant; syncs payment_transactions & logs audit)
-- ----------------------------------------------------------------------------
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
  IF v_role NOT IN ('OWNER', 'MANAGER', 'ACCOUNTANT') THEN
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

GRANT EXECUTE ON FUNCTION public.update_expense(UUID, UUID, DATE, TEXT, TEXT, NUMERIC, TEXT, UUID, UUID, TEXT, TEXT) TO authenticated;
