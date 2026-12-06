-- ============================================================================
-- Mahalakshmi Stone Crusher Management Software
-- Migration 005: Phase 3 Weekly Salary Carry-Forward Cascade & Owner Correction
-- ============================================================================

-- Helper: Recalculate subsequent weekly salary records for an employee whenever
-- an earlier week is updated or paid, guaranteeing carry-forward never drifts.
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

-- Enhance update_salary_record_inputs to cascade changes into future weeks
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

-- Enhance record_salary_payment to cascade any balance change into subsequent weeks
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

-- Enhance reverse_financial_transaction to also cascade salary_payments reversals into future weeks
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
