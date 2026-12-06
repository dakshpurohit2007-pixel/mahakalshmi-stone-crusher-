-- ============================================================================
-- Mahalakshmi Stone Crusher Management Software
-- Migration 006: Phase 5 Owner User Management Audit-Logged RPC
-- ============================================================================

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

GRANT EXECUTE ON FUNCTION public.manage_business_member(UUID, UUID, TEXT, BOOLEAN) TO authenticated;
