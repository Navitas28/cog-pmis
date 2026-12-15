-- Baseline: the whole schema as migrations 0000 to 0043 left it, squashed on 2026-12-15 for a fresh start.
-- Dumped from a database built by those migrations (pg_dump --schema-only), so hand-written parts such as
-- the period snapshot triggers are kept. Extensions are created by migrate.ts before this runs.

--
-- PostgreSQL database dump
--

--
-- Name: period_activity_snapshots_frozen(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.period_activity_snapshots_frozen() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'Activity snapshots are frozen';
END $$;

--
-- Name: period_snapshots_frozen(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.period_snapshots_frozen() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF (NEW.period_id, NEW.allocation_id, NEW.tenant_id, NEW.allocated_quantity, NEW.rate, NEW.plan_quantity, NEW.plan_cumulative_quantity,
      NEW.target_quantity, NEW.achieved_quantity, NEW.cumulative_quantity, NEW.ai_percent, NEW.measured_quantity, NEW.budget_rate)
     IS DISTINCT FROM
     (OLD.period_id, OLD.allocation_id, OLD.tenant_id, OLD.allocated_quantity, OLD.rate, OLD.plan_quantity, OLD.plan_cumulative_quantity,
      OLD.target_quantity, OLD.achieved_quantity, OLD.cumulative_quantity, OLD.ai_percent, OLD.measured_quantity, OLD.budget_rate) THEN
    RAISE EXCEPTION 'Period snapshot values are frozen; only reason, recovery action and task can change';
  END IF;
  RETURN NEW;
END $$;

--
-- Name: activities; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.activities (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    project_id uuid NOT NULL,
    parent_id uuid,
    wbs text NOT NULL,
    name text NOT NULL,
    sort integer DEFAULT 0 NOT NULL,
    is_summary boolean DEFAULT false NOT NULL,
    planned_start date,
    planned_finish date,
    actual_start date,
    actual_finish date,
    owner_name text,
    external_id text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    cost_curve text,
    link_location text,
    link_items text,
    source_activity_id text,
    source_fields jsonb,
    CONSTRAINT activities_cost_curve CHECK ((cost_curve = ANY (ARRAY['linear'::text, 'front_loaded'::text, 'back_loaded'::text, 's_curve'::text])))
);

--
-- Name: activity_allocations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.activity_allocations (
    activity_id uuid NOT NULL,
    allocation_id uuid NOT NULL,
    tenant_id uuid NOT NULL,
    weight numeric(12,4) DEFAULT '1'::numeric NOT NULL,
    CONSTRAINT activity_allocations_weight CHECK ((weight > (0)::numeric))
);

--
-- Name: activity_dependencies; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.activity_dependencies (
    predecessor_id uuid NOT NULL,
    successor_id uuid NOT NULL,
    kind text DEFAULT 'fs'::text NOT NULL,
    lag_days integer DEFAULT 0 NOT NULL,
    tenant_id uuid NOT NULL
);

--
-- Name: alignments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.alignments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    project_id uuid NOT NULL,
    name text NOT NULL,
    start_chainage numeric(20,4) DEFAULT '0'::numeric NOT NULL,
    end_chainage numeric(20,4) NOT NULL,
    geom extensions.geometry(Geometry,4326)
);

--
-- Name: allocations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.allocations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    project_id uuid NOT NULL,
    boq_item_id uuid NOT NULL,
    location_node_id uuid NOT NULL,
    quantity numeric(20,4) NOT NULL,
    from_chainage numeric(20,4),
    to_chainage numeric(20,4),
    side text,
    layer text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

--
-- Name: api_keys; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.api_keys (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    name text NOT NULL,
    prefix text NOT NULL,
    key_hash text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    revoked_at timestamp with time zone,
    last_used_at timestamp with time zone
);

--
-- Name: approval_requests; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.approval_requests (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    project_id uuid NOT NULL,
    record_type text NOT NULL,
    record_id uuid NOT NULL,
    title text NOT NULL,
    amount numeric(20,2),
    status text DEFAULT 'pending'::text NOT NULL,
    note text,
    submitted_by uuid NOT NULL,
    submitted_at timestamp with time zone DEFAULT now() NOT NULL,
    decided_at timestamp with time zone
);

--
-- Name: approval_steps; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.approval_steps (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    request_id uuid NOT NULL,
    "position" integer NOT NULL,
    name text NOT NULL,
    approver_role text,
    approver_id uuid,
    min_amount numeric(20,2),
    status text NOT NULL,
    decided_by uuid,
    decided_at timestamp with time zone,
    comment text,
    CONSTRAINT approval_steps_one_approver CHECK (((approver_role IS NULL) <> (approver_id IS NULL)))
);

--
-- Name: approval_workflows; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.approval_workflows (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    record_type text NOT NULL,
    steps jsonb NOT NULL,
    updated_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

--
-- Name: audit_log; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.audit_log (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    actor_id uuid,
    action text NOT NULL,
    entity_type text NOT NULL,
    entity_id uuid,
    before jsonb,
    after jsonb,
    source text NOT NULL,
    at timestamp with time zone DEFAULT now() NOT NULL
);

--
-- Name: baseline_activities; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.baseline_activities (
    baseline_id uuid NOT NULL,
    activity_id uuid NOT NULL,
    tenant_id uuid NOT NULL,
    planned_start date,
    planned_finish date,
    planned_value numeric(20,2) DEFAULT '0'::numeric NOT NULL
);

--
-- Name: baseline_allocations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.baseline_allocations (
    baseline_id uuid NOT NULL,
    activity_id uuid NOT NULL,
    allocation_id uuid NOT NULL,
    tenant_id uuid NOT NULL,
    planned_quantity numeric(20,4) NOT NULL,
    planned_value numeric(20,2) NOT NULL,
    planned_cost numeric(20,2) DEFAULT '0'::numeric NOT NULL,
    cost_curve text DEFAULT 'linear'::text NOT NULL,
    CONSTRAINT baseline_allocations_cost_curve CHECK ((cost_curve = ANY (ARRAY['linear'::text, 'front_loaded'::text, 'back_loaded'::text, 's_curve'::text])))
);

--
-- Name: baselines; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.baselines (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    project_id uuid NOT NULL,
    name text NOT NULL,
    active boolean DEFAULT true NOT NULL,
    frozen_at timestamp with time zone DEFAULT now() NOT NULL,
    frozen_by uuid
);

--
-- Name: boq_items; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.boq_items (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    project_id uuid NOT NULL,
    contract_id uuid NOT NULL,
    parent_id uuid,
    path extensions.ltree NOT NULL,
    depth integer DEFAULT 0 NOT NULL,
    sort integer DEFAULT 0 NOT NULL,
    code text NOT NULL,
    name text NOT NULL,
    description text,
    category text,
    unit text,
    quantity numeric(20,4),
    rate numeric(20,2),
    budget_quantity numeric(20,4),
    budget_rate numeric(20,2),
    is_leaf boolean DEFAULT true NOT NULL,
    status text DEFAULT 'draft'::text NOT NULL,
    non_tendered boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    original_quantity numeric(20,4),
    original_rate numeric(20,2)
);

--
-- Name: boq_revisions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.boq_revisions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    project_id uuid NOT NULL,
    contract_id uuid NOT NULL,
    number integer NOT NULL,
    mode text NOT NULL,
    file_name text,
    sheet text,
    summary jsonb DEFAULT '{}'::jsonb NOT NULL,
    variation_id uuid,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    import_batch_id uuid
);

--
-- Name: cash_transactions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.cash_transactions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    project_id uuid NOT NULL,
    direction text NOT NULL,
    basis text NOT NULL,
    amount numeric(20,2) NOT NULL,
    txn_date date NOT NULL,
    reference text,
    note text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    bill_id uuid,
    created_by uuid,
    CONSTRAINT cash_transactions_bill_inflow CHECK (((bill_id IS NULL) OR (direction = 'in'::text))),
    CONSTRAINT cash_transactions_inflow_received CHECK (((direction <> 'in'::text) OR (basis = 'received'::text)))
);

--
-- Name: comment_mentions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.comment_mentions (
    tenant_id uuid NOT NULL,
    comment_id uuid NOT NULL,
    identity_id uuid NOT NULL
);

--
-- Name: comments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.comments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    project_id uuid NOT NULL,
    entity_type text NOT NULL,
    entity_id uuid NOT NULL,
    body text NOT NULL,
    author_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

--
-- Name: contracts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.contracts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    project_id uuid NOT NULL,
    party_id uuid,
    direction text NOT NULL,
    contract_type text DEFAULT 'item_rate'::text NOT NULL,
    code text NOT NULL,
    name text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    payment_terms jsonb DEFAULT '{"creditDays": 30, "advanceAmount": "0", "retentionPercent": "0", "retentionRelease": [{"event": "completion", "percent": "50"}, {"event": "defect_liability_end", "percent": "50"}], "certificationDays": 14, "defectLiabilityMonths": 12, "advanceRecoveryPercent": "0"}'::jsonb NOT NULL
);

--
-- Name: cross_sections; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.cross_sections (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    project_id uuid NOT NULL,
    alignment_id uuid NOT NULL,
    carriageway_width_m numeric(12,3) NOT NULL,
    median_width_m numeric(12,3) NOT NULL,
    shoulder_width_m numeric(12,3) NOT NULL,
    layers jsonb DEFAULT '[]'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT cross_sections_widths CHECK (((carriageway_width_m > (0)::numeric) AND (median_width_m >= (0)::numeric) AND (shoulder_width_m >= (0)::numeric)))
);

--
-- Name: help_checklist_entries; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.help_checklist_entries (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    identity_id uuid NOT NULL,
    step_id text NOT NULL,
    status text NOT NULL,
    note text,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT help_checklist_entries_note CHECK (((status = ANY (ARRAY['not_started'::text, 'passed'::text])) OR (note IS NOT NULL))),
    CONSTRAINT help_checklist_entries_status CHECK ((status = ANY (ARRAY['not_started'::text, 'passed'::text, 'failed'::text, 'blocked'::text])))
);

--
-- Name: identities; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.identities (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    home_tenant_id uuid NOT NULL,
    email text NOT NULL,
    phone text,
    name text NOT NULL,
    password_hash text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT identities_phone_e164 CHECK ((phone ~ '^\+[1-9][0-9]{7,14}$'::text))
);

--
-- Name: import_batch_rows; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.import_batch_rows (
    tenant_id uuid NOT NULL,
    batch_id uuid NOT NULL,
    row_number integer NOT NULL,
    action text NOT NULL,
    business_key text DEFAULT ''::text NOT NULL,
    record_id uuid,
    "values" jsonb DEFAULT '{}'::jsonb NOT NULL,
    before jsonb,
    issues jsonb DEFAULT '[]'::jsonb NOT NULL,
    committed_values jsonb,
    CONSTRAINT import_batch_rows_action CHECK ((action = ANY (ARRAY['create'::text, 'update'::text, 'skip'::text, 'error'::text])))
);

--
-- Name: import_batches; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.import_batches (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    project_id uuid,
    entity text NOT NULL,
    identity_id uuid NOT NULL,
    membership_id uuid NOT NULL,
    file_name text NOT NULL,
    file_key text NOT NULL,
    file_size integer NOT NULL,
    reader text NOT NULL,
    sheet text,
    header_row integer DEFAULT 0 NOT NULL,
    mapping jsonb,
    status text DEFAULT 'uploaded'::text NOT NULL,
    error text,
    total_rows integer DEFAULT 0 NOT NULL,
    create_count integer DEFAULT 0 NOT NULL,
    update_count integer DEFAULT 0 NOT NULL,
    skip_count integer DEFAULT 0 NOT NULL,
    error_count integer DEFAULT 0 NOT NULL,
    warnings jsonb DEFAULT '[]'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    validated_at timestamp with time zone,
    committed_at timestamp with time zone,
    reverted_at timestamp with time zone,
    reverted_by uuid,
    parent_import_id uuid,
    pairs jsonb DEFAULT '[]'::jsonb NOT NULL,
    CONSTRAINT import_batches_status CHECK ((status = ANY (ARRAY['uploaded'::text, 'validating'::text, 'validated'::text, 'committing'::text, 'committed'::text, 'reverted'::text, 'failed'::text])))
);

--
-- Name: import_mappings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.import_mappings (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    identity_id uuid NOT NULL,
    entity text NOT NULL,
    mapping jsonb NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

--
-- Name: location_nodes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.location_nodes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    project_id uuid NOT NULL,
    parent_id uuid,
    node_type text NOT NULL,
    code text NOT NULL,
    name text NOT NULL,
    path extensions.ltree NOT NULL,
    sort integer DEFAULT 0 NOT NULL,
    alignment_id uuid,
    from_chainage numeric(20,4),
    to_chainage numeric(20,4),
    side text,
    weight numeric(20,4),
    geom extensions.geometry(Geometry,4326),
    attrs jsonb DEFAULT '{}'::jsonb NOT NULL
);

--
-- Name: login_failures; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.login_failures (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    method text NOT NULL,
    subject text NOT NULL,
    ip text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT login_failures_method CHECK ((method = ANY (ARRAY['otp'::text, 'password'::text])))
);

--
-- Name: measurements; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.measurements (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    project_id uuid NOT NULL,
    allocation_id uuid NOT NULL,
    number integer NOT NULL,
    measured_on date NOT NULL,
    rows jsonb NOT NULL,
    quantity numeric(20,4) NOT NULL,
    from_chainage numeric(20,4),
    to_chainage numeric(20,4),
    note text,
    status text DEFAULT 'draft'::text NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    submitted_at timestamp with time zone,
    decided_at timestamp with time zone
);

--
-- Name: media; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.media (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    project_id uuid NOT NULL,
    storage_key text NOT NULL,
    file_name text NOT NULL,
    mime_type text NOT NULL,
    size_bytes integer NOT NULL,
    taken_at timestamp with time zone,
    lat numeric(9,6),
    lon numeric(9,6),
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    thumb_key text,
    preview_key text,
    width integer,
    height integer
);

--
-- Name: media_links; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.media_links (
    tenant_id uuid NOT NULL,
    media_id uuid NOT NULL,
    entity_type text NOT NULL,
    entity_id uuid NOT NULL
);

--
-- Name: memberships; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.memberships (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    identity_id uuid NOT NULL,
    party_id uuid,
    role text NOT NULL,
    active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    notification_preferences jsonb DEFAULT '{"email": {}}'::jsonb NOT NULL
);

--
-- Name: node_shapes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.node_shapes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    project_id uuid NOT NULL,
    node_id uuid NOT NULL,
    source text NOT NULL,
    footprint extensions.geometry(Polygon,4326),
    base_elevation_m numeric(12,3),
    height_m numeric(12,3),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT node_shapes_height CHECK (((height_m IS NULL) OR (height_m > (0)::numeric))),
    CONSTRAINT node_shapes_source CHECK ((source = ANY (ARRAY['generated'::text, 'dxf'::text, 'ifc'::text])))
);

--
-- Name: notifications; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.notifications (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    recipient_id uuid NOT NULL,
    kind text NOT NULL,
    project_id uuid,
    entity_type text,
    entity_id uuid,
    task_id uuid,
    comment_id uuid,
    actor_id uuid,
    title text NOT NULL,
    body text,
    email_status text DEFAULT 'none'::text NOT NULL,
    email_sent_at timestamp with time zone,
    read_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT notifications_email_status CHECK ((email_status = ANY (ARRAY['none'::text, 'pending'::text, 'sent'::text])))
);

--
-- Name: observations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.observations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    project_id uuid NOT NULL,
    idempotency_key text NOT NULL,
    location_node_id uuid NOT NULL,
    allocation_id uuid,
    stage text,
    estimated_percent numeric(6,2) NOT NULL,
    from_chainage numeric(20,4),
    to_chainage numeric(20,4),
    layer text,
    confidence numeric(4,3) NOT NULL,
    model_name text NOT NULL,
    model_version text NOT NULL,
    capture_device_id text,
    captured_at timestamp with time zone NOT NULL,
    processed_at timestamp with time zone,
    evidence jsonb DEFAULT '[]'::jsonb NOT NULL,
    note text,
    status text NOT NULL,
    reject_reason text,
    reviewed_by uuid,
    reviewed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    activity_id uuid,
    "position" extensions.geometry(Point,4326),
    position_accuracy_m double precision,
    percent_of_range boolean DEFAULT false NOT NULL,
    CONSTRAINT observations_percent_of_range CHECK (((NOT percent_of_range) OR ((allocation_id IS NOT NULL) AND (from_chainage IS NOT NULL) AND (to_chainage IS NOT NULL) AND (estimated_percent = ANY (ARRAY[(0)::numeric, (100)::numeric]))))),
    CONSTRAINT observations_work CHECK (((allocation_id IS NOT NULL) OR (activity_id IS NOT NULL)))
);

--
-- Name: otp_challenges; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.otp_challenges (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    phone text NOT NULL,
    ip text NOT NULL,
    code_hash text NOT NULL,
    sent boolean NOT NULL,
    failed_attempts integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    consumed_at timestamp with time zone,
    CONSTRAINT otp_challenges_failed_attempts CHECK ((failed_attempts >= 0))
);

--
-- Name: parties; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.parties (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    name text NOT NULL,
    roles text[] DEFAULT '{}'::text[] NOT NULL,
    tax_id text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

--
-- Name: period_activity_snapshots; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.period_activity_snapshots (
    period_id uuid NOT NULL,
    activity_id uuid NOT NULL,
    tenant_id uuid NOT NULL,
    wbs text NOT NULL,
    name text NOT NULL,
    is_summary boolean NOT NULL,
    sort integer NOT NULL,
    status text NOT NULL,
    planned_start date,
    planned_finish date,
    actual_start date,
    actual_finish date,
    projected_start date,
    projected_finish date,
    delay_days integer,
    critical boolean NOT NULL,
    planned_percent numeric(6,2),
    achieved_percent numeric(6,2),
    done_percent numeric(6,2),
    measured_percent numeric(6,2)
);

--
-- Name: period_snapshots; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.period_snapshots (
    period_id uuid NOT NULL,
    allocation_id uuid NOT NULL,
    tenant_id uuid NOT NULL,
    plan_quantity numeric(20,4) NOT NULL,
    target_quantity numeric(20,4),
    achieved_quantity numeric(20,4) NOT NULL,
    cumulative_quantity numeric(20,4) NOT NULL,
    ai_percent numeric(6,2),
    reason text,
    recovery_action text,
    task_id uuid,
    allocated_quantity numeric(20,4) DEFAULT '0'::numeric NOT NULL,
    rate numeric(20,2),
    plan_cumulative_quantity numeric(20,4) DEFAULT '0'::numeric NOT NULL,
    measured_quantity numeric(20,4),
    budget_rate numeric(20,2)
);

--
-- Name: period_targets; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.period_targets (
    period_id uuid NOT NULL,
    allocation_id uuid NOT NULL,
    tenant_id uuid NOT NULL,
    target_quantity numeric(20,4) NOT NULL,
    reason text,
    recovery_action text,
    task_id uuid
);

--
-- Name: periods; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.periods (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    project_id uuid NOT NULL,
    kind text NOT NULL,
    start_date date NOT NULL,
    end_date date NOT NULL,
    status text DEFAULT 'open'::text NOT NULL,
    closed_at timestamp with time zone,
    closed_by uuid,
    baseline_id uuid,
    behind_threshold_pct numeric(5,2)
);

--
-- Name: portfolio_groups; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.portfolio_groups (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    parent_id uuid,
    name text NOT NULL,
    path extensions.ltree NOT NULL
);

--
-- Name: progress_entries; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.progress_entries (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    project_id uuid NOT NULL,
    allocation_id uuid NOT NULL,
    quantity numeric(20,4) NOT NULL,
    stage text,
    from_chainage numeric(20,4),
    to_chainage numeric(20,4),
    side text,
    work_date date NOT NULL,
    source text NOT NULL,
    observation_id uuid,
    note text,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    removes_range boolean DEFAULT false NOT NULL,
    seq bigint NOT NULL
);

--
-- Name: progress_entries_seq_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.progress_entries ALTER COLUMN seq ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.progress_entries_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

--
-- Name: project_imports; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.project_imports (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    project_id uuid,
    membership_id uuid NOT NULL,
    created_by uuid NOT NULL,
    source_file_key text NOT NULL,
    source_file_name text NOT NULL,
    source_file_size integer NOT NULL,
    source_reader text NOT NULL,
    converted_file_key text,
    schedule_project_key text,
    project_input jsonb NOT NULL,
    outline_roles jsonb DEFAULT '{}'::jsonb NOT NULL,
    calendar jsonb,
    summary jsonb DEFAULT '{}'::jsonb NOT NULL,
    status text DEFAULT 'uploaded'::text NOT NULL,
    error text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    committed_at timestamp with time zone,
    reverted_at timestamp with time zone,
    reverted_by uuid,
    CONSTRAINT project_imports_status CHECK ((status = ANY (ARRAY['uploaded'::text, 'previewed'::text, 'committing'::text, 'committed'::text, 'reverted'::text, 'failed'::text])))
);

--
-- Name: project_members; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.project_members (
    project_id uuid NOT NULL,
    membership_id uuid NOT NULL,
    tenant_id uuid NOT NULL
);

--
-- Name: projects; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.projects (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    code text NOT NULL,
    name text NOT NULL,
    customer_party_id uuid,
    portfolio_group_id uuid,
    vertical text NOT NULL,
    pack_version integer DEFAULT 1 NOT NULL,
    currency text DEFAULT 'INR'::text NOT NULL,
    city text,
    start_date date,
    end_date date,
    status text DEFAULT 'active'::text NOT NULL,
    label_overrides jsonb DEFAULT '{}'::jsonb NOT NULL,
    geom extensions.geometry(Geometry,4326),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    timezone text DEFAULT 'Asia/Kolkata'::text NOT NULL,
    settings jsonb DEFAULT '{}'::jsonb NOT NULL
);

--
-- Name: roles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.roles (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    key text NOT NULL,
    name text,
    description text,
    system boolean DEFAULT false NOT NULL,
    all_projects boolean DEFAULT false NOT NULL,
    permissions jsonb DEFAULT '{}'::jsonb NOT NULL,
    fields jsonb DEFAULT '[]'::jsonb NOT NULL,
    updated_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT roles_name CHECK ((system OR (name IS NOT NULL)))
);

--
-- Name: running_bill_lines; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.running_bill_lines (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    bill_id uuid NOT NULL,
    allocation_id uuid NOT NULL,
    boq_item_id uuid NOT NULL,
    sort integer DEFAULT 0 NOT NULL,
    measured_quantity numeric(20,4) NOT NULL,
    previous_quantity numeric(20,4) NOT NULL,
    previous_amount numeric(20,2) NOT NULL,
    claimed_quantity numeric(20,4) NOT NULL,
    claimed_amount numeric(20,2) NOT NULL,
    certified_quantity numeric(20,4),
    certified_amount numeric(20,2),
    reason text,
    comment text
);

--
-- Name: running_bills; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.running_bills (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    project_id uuid NOT NULL,
    contract_id uuid NOT NULL,
    number integer NOT NULL,
    bill_date date NOT NULL,
    measured_up_to date NOT NULL,
    status text DEFAULT 'draft'::text NOT NULL,
    terms jsonb NOT NULL,
    claimed_amount numeric(20,2) DEFAULT '0'::numeric NOT NULL,
    certified_amount numeric(20,2),
    previous_amount numeric(20,2) DEFAULT '0'::numeric NOT NULL,
    retention_amount numeric(20,2) DEFAULT '0'::numeric NOT NULL,
    advance_recovery numeric(20,2) DEFAULT '0'::numeric NOT NULL,
    net_payable numeric(20,2) DEFAULT '0'::numeric NOT NULL,
    certified_on date,
    certification_reference text,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    submitted_at timestamp with time zone,
    claimed_at timestamp with time zone,
    certified_at timestamp with time zone
);

--
-- Name: tasks; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tasks (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    project_id uuid,
    title text NOT NULL,
    assignee_id uuid,
    due_date date,
    status text DEFAULT 'open'::text NOT NULL,
    entity_type text,
    entity_id uuid,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    period_id uuid,
    done_at timestamp with time zone,
    description text,
    source_comment_id uuid,
    closed_by uuid,
    last_reminded_at timestamp with time zone
);

--
-- Name: tenants; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tenants (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    code text NOT NULL,
    name text NOT NULL,
    label_overrides jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    demo boolean DEFAULT false NOT NULL,
    settings jsonb DEFAULT '{}'::jsonb NOT NULL,
    test boolean DEFAULT false NOT NULL
);

--
-- Name: variation_lines; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.variation_lines (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    variation_id uuid NOT NULL,
    sort integer DEFAULT 0 NOT NULL,
    kind text NOT NULL,
    boq_item_id uuid,
    parent_item_id uuid,
    code text,
    name text,
    unit text,
    proposed_quantity numeric(20,4),
    proposed_rate numeric(20,2),
    effective_date date,
    approved_quantity numeric(20,4),
    approved_rate numeric(20,2),
    before_quantity numeric(20,4),
    before_rate numeric(20,2),
    status text DEFAULT 'proposed'::text NOT NULL,
    note text
);

--
-- Name: variations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.variations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    project_id uuid NOT NULL,
    contract_id uuid NOT NULL,
    number integer NOT NULL,
    title text NOT NULL,
    reason text NOT NULL,
    customer_reference text,
    description text,
    status text DEFAULT 'draft'::text NOT NULL,
    source text DEFAULT 'manual'::text NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    submitted_at timestamp with time zone,
    decided_at timestamp with time zone
);

--
-- Name: activities activities_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.activities
    ADD CONSTRAINT activities_pkey PRIMARY KEY (id);

--
-- Name: activity_allocations activity_allocations_activity_id_allocation_id_pk; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.activity_allocations
    ADD CONSTRAINT activity_allocations_activity_id_allocation_id_pk PRIMARY KEY (activity_id, allocation_id);

--
-- Name: activity_dependencies activity_dependencies_predecessor_id_successor_id_pk; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.activity_dependencies
    ADD CONSTRAINT activity_dependencies_predecessor_id_successor_id_pk PRIMARY KEY (predecessor_id, successor_id);

--
-- Name: alignments alignments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.alignments
    ADD CONSTRAINT alignments_pkey PRIMARY KEY (id);

--
-- Name: allocations allocations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.allocations
    ADD CONSTRAINT allocations_pkey PRIMARY KEY (id);

--
-- Name: api_keys api_keys_key_hash_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.api_keys
    ADD CONSTRAINT api_keys_key_hash_unique UNIQUE (key_hash);

--
-- Name: api_keys api_keys_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.api_keys
    ADD CONSTRAINT api_keys_pkey PRIMARY KEY (id);

--
-- Name: approval_requests approval_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.approval_requests
    ADD CONSTRAINT approval_requests_pkey PRIMARY KEY (id);

--
-- Name: approval_steps approval_steps_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.approval_steps
    ADD CONSTRAINT approval_steps_pkey PRIMARY KEY (id);

--
-- Name: approval_workflows approval_workflows_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.approval_workflows
    ADD CONSTRAINT approval_workflows_pkey PRIMARY KEY (id);

--
-- Name: audit_log audit_log_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.audit_log
    ADD CONSTRAINT audit_log_pkey PRIMARY KEY (id);

--
-- Name: baseline_activities baseline_activities_baseline_id_activity_id_pk; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.baseline_activities
    ADD CONSTRAINT baseline_activities_baseline_id_activity_id_pk PRIMARY KEY (baseline_id, activity_id);

--
-- Name: baseline_allocations baseline_allocations_baseline_id_activity_id_allocation_id_pk; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.baseline_allocations
    ADD CONSTRAINT baseline_allocations_baseline_id_activity_id_allocation_id_pk PRIMARY KEY (baseline_id, activity_id, allocation_id);

--
-- Name: baselines baselines_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.baselines
    ADD CONSTRAINT baselines_pkey PRIMARY KEY (id);

--
-- Name: boq_items boq_items_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.boq_items
    ADD CONSTRAINT boq_items_pkey PRIMARY KEY (id);

--
-- Name: boq_revisions boq_revisions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.boq_revisions
    ADD CONSTRAINT boq_revisions_pkey PRIMARY KEY (id);

--
-- Name: cash_transactions cash_transactions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cash_transactions
    ADD CONSTRAINT cash_transactions_pkey PRIMARY KEY (id);

--
-- Name: comment_mentions comment_mentions_comment_id_identity_id_pk; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.comment_mentions
    ADD CONSTRAINT comment_mentions_comment_id_identity_id_pk PRIMARY KEY (comment_id, identity_id);

--
-- Name: comments comments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.comments
    ADD CONSTRAINT comments_pkey PRIMARY KEY (id);

--
-- Name: contracts contracts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.contracts
    ADD CONSTRAINT contracts_pkey PRIMARY KEY (id);

--
-- Name: cross_sections cross_sections_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cross_sections
    ADD CONSTRAINT cross_sections_pkey PRIMARY KEY (id);

--
-- Name: help_checklist_entries help_checklist_entries_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.help_checklist_entries
    ADD CONSTRAINT help_checklist_entries_pkey PRIMARY KEY (id);

--
-- Name: identities identities_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.identities
    ADD CONSTRAINT identities_pkey PRIMARY KEY (id);

--
-- Name: import_batch_rows import_batch_rows_batch_id_row_number_pk; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.import_batch_rows
    ADD CONSTRAINT import_batch_rows_batch_id_row_number_pk PRIMARY KEY (batch_id, row_number);

--
-- Name: import_batches import_batches_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.import_batches
    ADD CONSTRAINT import_batches_pkey PRIMARY KEY (id);

--
-- Name: import_mappings import_mappings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.import_mappings
    ADD CONSTRAINT import_mappings_pkey PRIMARY KEY (id);

--
-- Name: location_nodes location_nodes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.location_nodes
    ADD CONSTRAINT location_nodes_pkey PRIMARY KEY (id);

--
-- Name: login_failures login_failures_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.login_failures
    ADD CONSTRAINT login_failures_pkey PRIMARY KEY (id);

--
-- Name: measurements measurements_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.measurements
    ADD CONSTRAINT measurements_pkey PRIMARY KEY (id);

--
-- Name: media_links media_links_media_id_entity_type_entity_id_pk; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.media_links
    ADD CONSTRAINT media_links_media_id_entity_type_entity_id_pk PRIMARY KEY (media_id, entity_type, entity_id);

--
-- Name: media media_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.media
    ADD CONSTRAINT media_pkey PRIMARY KEY (id);

--
-- Name: memberships memberships_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.memberships
    ADD CONSTRAINT memberships_pkey PRIMARY KEY (id);

--
-- Name: node_shapes node_shapes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.node_shapes
    ADD CONSTRAINT node_shapes_pkey PRIMARY KEY (id);

--
-- Name: notifications notifications_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT notifications_pkey PRIMARY KEY (id);

--
-- Name: observations observations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.observations
    ADD CONSTRAINT observations_pkey PRIMARY KEY (id);

--
-- Name: otp_challenges otp_challenges_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.otp_challenges
    ADD CONSTRAINT otp_challenges_pkey PRIMARY KEY (id);

--
-- Name: parties parties_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.parties
    ADD CONSTRAINT parties_pkey PRIMARY KEY (id);

--
-- Name: period_activity_snapshots period_activity_snapshots_period_id_activity_id_pk; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.period_activity_snapshots
    ADD CONSTRAINT period_activity_snapshots_period_id_activity_id_pk PRIMARY KEY (period_id, activity_id);

--
-- Name: period_snapshots period_snapshots_period_id_allocation_id_pk; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.period_snapshots
    ADD CONSTRAINT period_snapshots_period_id_allocation_id_pk PRIMARY KEY (period_id, allocation_id);

--
-- Name: period_targets period_targets_period_id_allocation_id_pk; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.period_targets
    ADD CONSTRAINT period_targets_period_id_allocation_id_pk PRIMARY KEY (period_id, allocation_id);

--
-- Name: periods periods_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.periods
    ADD CONSTRAINT periods_pkey PRIMARY KEY (id);

--
-- Name: portfolio_groups portfolio_groups_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.portfolio_groups
    ADD CONSTRAINT portfolio_groups_pkey PRIMARY KEY (id);

--
-- Name: progress_entries progress_entries_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.progress_entries
    ADD CONSTRAINT progress_entries_pkey PRIMARY KEY (id);

--
-- Name: project_imports project_imports_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.project_imports
    ADD CONSTRAINT project_imports_pkey PRIMARY KEY (id);

--
-- Name: project_members project_members_project_id_membership_id_pk; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.project_members
    ADD CONSTRAINT project_members_project_id_membership_id_pk PRIMARY KEY (project_id, membership_id);

--
-- Name: projects projects_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.projects
    ADD CONSTRAINT projects_pkey PRIMARY KEY (id);

--
-- Name: roles roles_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.roles
    ADD CONSTRAINT roles_pkey PRIMARY KEY (id);

--
-- Name: running_bill_lines running_bill_lines_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.running_bill_lines
    ADD CONSTRAINT running_bill_lines_pkey PRIMARY KEY (id);

--
-- Name: running_bills running_bills_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.running_bills
    ADD CONSTRAINT running_bills_pkey PRIMARY KEY (id);

--
-- Name: tasks tasks_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tasks
    ADD CONSTRAINT tasks_pkey PRIMARY KEY (id);

--
-- Name: tenants tenants_code_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tenants
    ADD CONSTRAINT tenants_code_unique UNIQUE (code);

--
-- Name: tenants tenants_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tenants
    ADD CONSTRAINT tenants_pkey PRIMARY KEY (id);

--
-- Name: variation_lines variation_lines_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.variation_lines
    ADD CONSTRAINT variation_lines_pkey PRIMARY KEY (id);

--
-- Name: variations variations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.variations
    ADD CONSTRAINT variations_pkey PRIMARY KEY (id);

--
-- Name: activities_project; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX activities_project ON public.activities USING btree (project_id);

--
-- Name: activities_project_source_activity_id; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX activities_project_source_activity_id ON public.activities USING btree (project_id, source_activity_id) WHERE (source_activity_id IS NOT NULL);

--
-- Name: activities_project_wbs; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX activities_project_wbs ON public.activities USING btree (project_id, wbs);

--
-- Name: allocations_item; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX allocations_item ON public.allocations USING btree (boq_item_id);

--
-- Name: allocations_node; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX allocations_node ON public.allocations USING btree (location_node_id);

--
-- Name: allocations_project; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX allocations_project ON public.allocations USING btree (project_id);

--
-- Name: approval_requests_one_pending; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX approval_requests_one_pending ON public.approval_requests USING btree (tenant_id, record_type, record_id) WHERE (status = 'pending'::text);

--
-- Name: approval_requests_project; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX approval_requests_project ON public.approval_requests USING btree (project_id, status);

--
-- Name: approval_requests_record; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX approval_requests_record ON public.approval_requests USING btree (tenant_id, record_type, record_id);

--
-- Name: approval_steps_request_position; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX approval_steps_request_position ON public.approval_steps USING btree (request_id, "position");

--
-- Name: approval_workflows_tenant_type; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX approval_workflows_tenant_type ON public.approval_workflows USING btree (tenant_id, record_type);

--
-- Name: audit_log_entity; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX audit_log_entity ON public.audit_log USING btree (entity_type, entity_id);

--
-- Name: baseline_allocations_allocation; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX baseline_allocations_allocation ON public.baseline_allocations USING btree (allocation_id);

--
-- Name: boq_items_contract_code; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX boq_items_contract_code ON public.boq_items USING btree (contract_id, code);

--
-- Name: boq_items_path; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX boq_items_path ON public.boq_items USING gist (path);

--
-- Name: boq_items_project; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX boq_items_project ON public.boq_items USING btree (project_id);

--
-- Name: boq_revisions_contract_number; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX boq_revisions_contract_number ON public.boq_revisions USING btree (contract_id, number);

--
-- Name: cash_transactions_bill; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX cash_transactions_bill ON public.cash_transactions USING btree (bill_id);

--
-- Name: cash_transactions_project_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX cash_transactions_project_date ON public.cash_transactions USING btree (project_id, txn_date);

--
-- Name: comment_mentions_identity; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX comment_mentions_identity ON public.comment_mentions USING btree (tenant_id, identity_id);

--
-- Name: comments_entity; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX comments_entity ON public.comments USING btree (tenant_id, entity_type, entity_id, created_at);

--
-- Name: cross_sections_alignment; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX cross_sections_alignment ON public.cross_sections USING btree (alignment_id);

--
-- Name: cross_sections_project; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX cross_sections_project ON public.cross_sections USING btree (tenant_id, project_id);

--
-- Name: help_checklist_entries_step; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX help_checklist_entries_step ON public.help_checklist_entries USING btree (tenant_id, identity_id, step_id);

--
-- Name: identities_tenant_email; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX identities_tenant_email ON public.identities USING btree (home_tenant_id, email);

--
-- Name: identities_tenant_phone; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX identities_tenant_phone ON public.identities USING btree (home_tenant_id, phone);

--
-- Name: import_batch_rows_record; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX import_batch_rows_record ON public.import_batch_rows USING btree (tenant_id, record_id);

--
-- Name: import_batches_parent_import; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX import_batches_parent_import ON public.import_batches USING btree (tenant_id, parent_import_id);

--
-- Name: import_batches_project; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX import_batches_project ON public.import_batches USING btree (tenant_id, project_id, created_at);

--
-- Name: import_mappings_owner; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX import_mappings_owner ON public.import_mappings USING btree (tenant_id, identity_id, entity);

--
-- Name: location_nodes_path; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX location_nodes_path ON public.location_nodes USING gist (path);

--
-- Name: location_nodes_project; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX location_nodes_project ON public.location_nodes USING btree (project_id);

--
-- Name: location_nodes_project_code; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX location_nodes_project_code ON public.location_nodes USING btree (tenant_id, project_id, code);

--
-- Name: login_failures_created; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX login_failures_created ON public.login_failures USING btree (created_at);

--
-- Name: login_failures_ip; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX login_failures_ip ON public.login_failures USING btree (method, ip, created_at);

--
-- Name: login_failures_subject; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX login_failures_subject ON public.login_failures USING btree (method, subject, created_at);

--
-- Name: measurements_allocation; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX measurements_allocation ON public.measurements USING btree (allocation_id, status, measured_on);

--
-- Name: measurements_project_number; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX measurements_project_number ON public.measurements USING btree (project_id, number);

--
-- Name: media_links_entity; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX media_links_entity ON public.media_links USING btree (tenant_id, entity_type, entity_id);

--
-- Name: media_pending; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX media_pending ON public.media USING btree (status, created_at);

--
-- Name: media_project; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX media_project ON public.media USING btree (project_id, status);

--
-- Name: memberships_identity_v1; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX memberships_identity_v1 ON public.memberships USING btree (identity_id);

--
-- Name: node_shapes_node; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX node_shapes_node ON public.node_shapes USING btree (node_id);

--
-- Name: node_shapes_project; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX node_shapes_project ON public.node_shapes USING btree (tenant_id, project_id);

--
-- Name: notifications_recipient; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX notifications_recipient ON public.notifications USING btree (tenant_id, recipient_id, created_at);

--
-- Name: notifications_unread; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX notifications_unread ON public.notifications USING btree (tenant_id, recipient_id) WHERE (read_at IS NULL);

--
-- Name: observations_activity; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX observations_activity ON public.observations USING btree (activity_id, captured_at);

--
-- Name: observations_allocation; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX observations_allocation ON public.observations USING btree (allocation_id, captured_at);

--
-- Name: observations_project; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX observations_project ON public.observations USING btree (project_id);

--
-- Name: observations_tenant_idem; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX observations_tenant_idem ON public.observations USING btree (tenant_id, idempotency_key);

--
-- Name: otp_challenges_created; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX otp_challenges_created ON public.otp_challenges USING btree (created_at);

--
-- Name: otp_challenges_ip; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX otp_challenges_ip ON public.otp_challenges USING btree (ip, created_at);

--
-- Name: otp_challenges_phone; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX otp_challenges_phone ON public.otp_challenges USING btree (phone, created_at);

--
-- Name: periods_project_start; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX periods_project_start ON public.periods USING btree (project_id, start_date);

--
-- Name: progress_entries_allocation; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX progress_entries_allocation ON public.progress_entries USING btree (allocation_id);

--
-- Name: progress_entries_project_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX progress_entries_project_date ON public.progress_entries USING btree (project_id, work_date);

--
-- Name: project_imports_project; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX project_imports_project ON public.project_imports USING btree (tenant_id, project_id);

--
-- Name: project_imports_tenant; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX project_imports_tenant ON public.project_imports USING btree (tenant_id, created_at);

--
-- Name: projects_tenant_code; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX projects_tenant_code ON public.projects USING btree (tenant_id, code);

--
-- Name: roles_tenant_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX roles_tenant_key ON public.roles USING btree (tenant_id, key);

--
-- Name: running_bill_lines_allocation; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX running_bill_lines_allocation ON public.running_bill_lines USING btree (allocation_id);

--
-- Name: running_bill_lines_bill_allocation; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX running_bill_lines_bill_allocation ON public.running_bill_lines USING btree (bill_id, allocation_id);

--
-- Name: running_bills_contract_number; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX running_bills_contract_number ON public.running_bills USING btree (contract_id, number);

--
-- Name: running_bills_project; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX running_bills_project ON public.running_bills USING btree (project_id, status);

--
-- Name: tasks_assignee; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX tasks_assignee ON public.tasks USING btree (tenant_id, assignee_id, status);

--
-- Name: tasks_entity; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX tasks_entity ON public.tasks USING btree (tenant_id, entity_type, entity_id);

--
-- Name: tasks_overdue; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX tasks_overdue ON public.tasks USING btree (due_date) WHERE ((status = 'open'::text) AND (due_date IS NOT NULL));

--
-- Name: tasks_source_comment; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX tasks_source_comment ON public.tasks USING btree (source_comment_id);

--
-- Name: variation_lines_item; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX variation_lines_item ON public.variation_lines USING btree (boq_item_id);

--
-- Name: variation_lines_variation; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX variation_lines_variation ON public.variation_lines USING btree (variation_id);

--
-- Name: variations_contract_number; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX variations_contract_number ON public.variations USING btree (contract_id, number);

--
-- Name: variations_project; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX variations_project ON public.variations USING btree (project_id, status);

--
-- Name: period_activity_snapshots period_activity_snapshots_frozen; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER period_activity_snapshots_frozen BEFORE UPDATE ON public.period_activity_snapshots FOR EACH ROW EXECUTE FUNCTION public.period_activity_snapshots_frozen();

--
-- Name: period_snapshots period_snapshots_frozen; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER period_snapshots_frozen BEFORE UPDATE ON public.period_snapshots FOR EACH ROW EXECUTE FUNCTION public.period_snapshots_frozen();

--
-- Name: activities activities_project_id_projects_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.activities
    ADD CONSTRAINT activities_project_id_projects_id_fk FOREIGN KEY (project_id) REFERENCES public.projects(id) ON DELETE CASCADE;

--
-- Name: activities activities_tenant_id_tenants_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.activities
    ADD CONSTRAINT activities_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);

--
-- Name: activity_allocations activity_allocations_activity_id_activities_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.activity_allocations
    ADD CONSTRAINT activity_allocations_activity_id_activities_id_fk FOREIGN KEY (activity_id) REFERENCES public.activities(id) ON DELETE CASCADE;

--
-- Name: activity_allocations activity_allocations_allocation_id_allocations_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.activity_allocations
    ADD CONSTRAINT activity_allocations_allocation_id_allocations_id_fk FOREIGN KEY (allocation_id) REFERENCES public.allocations(id) ON DELETE CASCADE;

--
-- Name: activity_allocations activity_allocations_tenant_id_tenants_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.activity_allocations
    ADD CONSTRAINT activity_allocations_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);

--
-- Name: activity_dependencies activity_dependencies_predecessor_id_activities_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.activity_dependencies
    ADD CONSTRAINT activity_dependencies_predecessor_id_activities_id_fk FOREIGN KEY (predecessor_id) REFERENCES public.activities(id) ON DELETE CASCADE;

--
-- Name: activity_dependencies activity_dependencies_successor_id_activities_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.activity_dependencies
    ADD CONSTRAINT activity_dependencies_successor_id_activities_id_fk FOREIGN KEY (successor_id) REFERENCES public.activities(id) ON DELETE CASCADE;

--
-- Name: activity_dependencies activity_dependencies_tenant_id_tenants_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.activity_dependencies
    ADD CONSTRAINT activity_dependencies_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);

--
-- Name: alignments alignments_project_id_projects_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.alignments
    ADD CONSTRAINT alignments_project_id_projects_id_fk FOREIGN KEY (project_id) REFERENCES public.projects(id) ON DELETE CASCADE;

--
-- Name: alignments alignments_tenant_id_tenants_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.alignments
    ADD CONSTRAINT alignments_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);

--
-- Name: allocations allocations_boq_item_id_boq_items_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.allocations
    ADD CONSTRAINT allocations_boq_item_id_boq_items_id_fk FOREIGN KEY (boq_item_id) REFERENCES public.boq_items(id) ON DELETE CASCADE;

--
-- Name: allocations allocations_location_node_id_location_nodes_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.allocations
    ADD CONSTRAINT allocations_location_node_id_location_nodes_id_fk FOREIGN KEY (location_node_id) REFERENCES public.location_nodes(id) ON DELETE CASCADE;

--
-- Name: allocations allocations_project_id_projects_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.allocations
    ADD CONSTRAINT allocations_project_id_projects_id_fk FOREIGN KEY (project_id) REFERENCES public.projects(id) ON DELETE CASCADE;

--
-- Name: allocations allocations_tenant_id_tenants_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.allocations
    ADD CONSTRAINT allocations_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);

--
-- Name: api_keys api_keys_tenant_id_tenants_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.api_keys
    ADD CONSTRAINT api_keys_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);

--
-- Name: approval_requests approval_requests_project_id_projects_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.approval_requests
    ADD CONSTRAINT approval_requests_project_id_projects_id_fk FOREIGN KEY (project_id) REFERENCES public.projects(id) ON DELETE CASCADE;

--
-- Name: approval_requests approval_requests_submitted_by_identities_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.approval_requests
    ADD CONSTRAINT approval_requests_submitted_by_identities_id_fk FOREIGN KEY (submitted_by) REFERENCES public.identities(id);

--
-- Name: approval_requests approval_requests_tenant_id_tenants_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.approval_requests
    ADD CONSTRAINT approval_requests_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);

--
-- Name: approval_steps approval_steps_approver_id_identities_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.approval_steps
    ADD CONSTRAINT approval_steps_approver_id_identities_id_fk FOREIGN KEY (approver_id) REFERENCES public.identities(id);

--
-- Name: approval_steps approval_steps_decided_by_identities_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.approval_steps
    ADD CONSTRAINT approval_steps_decided_by_identities_id_fk FOREIGN KEY (decided_by) REFERENCES public.identities(id);

--
-- Name: approval_steps approval_steps_request_id_approval_requests_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.approval_steps
    ADD CONSTRAINT approval_steps_request_id_approval_requests_id_fk FOREIGN KEY (request_id) REFERENCES public.approval_requests(id) ON DELETE CASCADE;

--
-- Name: approval_steps approval_steps_role_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.approval_steps
    ADD CONSTRAINT approval_steps_role_fk FOREIGN KEY (tenant_id, approver_role) REFERENCES public.roles(tenant_id, key);

--
-- Name: approval_steps approval_steps_tenant_id_tenants_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.approval_steps
    ADD CONSTRAINT approval_steps_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);

--
-- Name: approval_workflows approval_workflows_tenant_id_tenants_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.approval_workflows
    ADD CONSTRAINT approval_workflows_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);

--
-- Name: approval_workflows approval_workflows_updated_by_identities_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.approval_workflows
    ADD CONSTRAINT approval_workflows_updated_by_identities_id_fk FOREIGN KEY (updated_by) REFERENCES public.identities(id);

--
-- Name: audit_log audit_log_tenant_id_tenants_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.audit_log
    ADD CONSTRAINT audit_log_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);

--
-- Name: baseline_activities baseline_activities_activity_id_activities_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.baseline_activities
    ADD CONSTRAINT baseline_activities_activity_id_activities_id_fk FOREIGN KEY (activity_id) REFERENCES public.activities(id) ON DELETE CASCADE;

--
-- Name: baseline_activities baseline_activities_baseline_id_baselines_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.baseline_activities
    ADD CONSTRAINT baseline_activities_baseline_id_baselines_id_fk FOREIGN KEY (baseline_id) REFERENCES public.baselines(id) ON DELETE CASCADE;

--
-- Name: baseline_activities baseline_activities_tenant_id_tenants_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.baseline_activities
    ADD CONSTRAINT baseline_activities_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);

--
-- Name: baseline_allocations baseline_allocations_activity_id_activities_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.baseline_allocations
    ADD CONSTRAINT baseline_allocations_activity_id_activities_id_fk FOREIGN KEY (activity_id) REFERENCES public.activities(id) ON DELETE CASCADE;

--
-- Name: baseline_allocations baseline_allocations_allocation_id_allocations_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.baseline_allocations
    ADD CONSTRAINT baseline_allocations_allocation_id_allocations_id_fk FOREIGN KEY (allocation_id) REFERENCES public.allocations(id) ON DELETE CASCADE;

--
-- Name: baseline_allocations baseline_allocations_baseline_id_baselines_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.baseline_allocations
    ADD CONSTRAINT baseline_allocations_baseline_id_baselines_id_fk FOREIGN KEY (baseline_id) REFERENCES public.baselines(id) ON DELETE CASCADE;

--
-- Name: baseline_allocations baseline_allocations_tenant_id_tenants_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.baseline_allocations
    ADD CONSTRAINT baseline_allocations_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);

--
-- Name: baselines baselines_frozen_by_identities_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.baselines
    ADD CONSTRAINT baselines_frozen_by_identities_id_fk FOREIGN KEY (frozen_by) REFERENCES public.identities(id);

--
-- Name: baselines baselines_project_id_projects_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.baselines
    ADD CONSTRAINT baselines_project_id_projects_id_fk FOREIGN KEY (project_id) REFERENCES public.projects(id) ON DELETE CASCADE;

--
-- Name: baselines baselines_tenant_id_tenants_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.baselines
    ADD CONSTRAINT baselines_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);

--
-- Name: boq_items boq_items_contract_id_contracts_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.boq_items
    ADD CONSTRAINT boq_items_contract_id_contracts_id_fk FOREIGN KEY (contract_id) REFERENCES public.contracts(id) ON DELETE CASCADE;

--
-- Name: boq_items boq_items_project_id_projects_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.boq_items
    ADD CONSTRAINT boq_items_project_id_projects_id_fk FOREIGN KEY (project_id) REFERENCES public.projects(id) ON DELETE CASCADE;

--
-- Name: boq_items boq_items_tenant_id_tenants_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.boq_items
    ADD CONSTRAINT boq_items_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);

--
-- Name: boq_revisions boq_revisions_contract_id_contracts_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.boq_revisions
    ADD CONSTRAINT boq_revisions_contract_id_contracts_id_fk FOREIGN KEY (contract_id) REFERENCES public.contracts(id) ON DELETE CASCADE;

--
-- Name: boq_revisions boq_revisions_created_by_identities_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.boq_revisions
    ADD CONSTRAINT boq_revisions_created_by_identities_id_fk FOREIGN KEY (created_by) REFERENCES public.identities(id);

--
-- Name: boq_revisions boq_revisions_import_batch_id_import_batches_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.boq_revisions
    ADD CONSTRAINT boq_revisions_import_batch_id_import_batches_id_fk FOREIGN KEY (import_batch_id) REFERENCES public.import_batches(id) ON DELETE SET NULL;

--
-- Name: boq_revisions boq_revisions_project_id_projects_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.boq_revisions
    ADD CONSTRAINT boq_revisions_project_id_projects_id_fk FOREIGN KEY (project_id) REFERENCES public.projects(id) ON DELETE CASCADE;

--
-- Name: boq_revisions boq_revisions_tenant_id_tenants_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.boq_revisions
    ADD CONSTRAINT boq_revisions_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);

--
-- Name: boq_revisions boq_revisions_variation_id_variations_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.boq_revisions
    ADD CONSTRAINT boq_revisions_variation_id_variations_id_fk FOREIGN KEY (variation_id) REFERENCES public.variations(id) ON DELETE SET NULL;

--
-- Name: cash_transactions cash_transactions_bill_id_running_bills_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cash_transactions
    ADD CONSTRAINT cash_transactions_bill_id_running_bills_id_fk FOREIGN KEY (bill_id) REFERENCES public.running_bills(id);

--
-- Name: cash_transactions cash_transactions_created_by_identities_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cash_transactions
    ADD CONSTRAINT cash_transactions_created_by_identities_id_fk FOREIGN KEY (created_by) REFERENCES public.identities(id);

--
-- Name: cash_transactions cash_transactions_project_id_projects_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cash_transactions
    ADD CONSTRAINT cash_transactions_project_id_projects_id_fk FOREIGN KEY (project_id) REFERENCES public.projects(id) ON DELETE CASCADE;

--
-- Name: cash_transactions cash_transactions_tenant_id_tenants_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cash_transactions
    ADD CONSTRAINT cash_transactions_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);

--
-- Name: comment_mentions comment_mentions_comment_id_comments_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.comment_mentions
    ADD CONSTRAINT comment_mentions_comment_id_comments_id_fk FOREIGN KEY (comment_id) REFERENCES public.comments(id) ON DELETE CASCADE;

--
-- Name: comment_mentions comment_mentions_identity_id_identities_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.comment_mentions
    ADD CONSTRAINT comment_mentions_identity_id_identities_id_fk FOREIGN KEY (identity_id) REFERENCES public.identities(id) ON DELETE CASCADE;

--
-- Name: comment_mentions comment_mentions_tenant_id_tenants_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.comment_mentions
    ADD CONSTRAINT comment_mentions_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);

--
-- Name: comments comments_author_id_identities_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.comments
    ADD CONSTRAINT comments_author_id_identities_id_fk FOREIGN KEY (author_id) REFERENCES public.identities(id);

--
-- Name: comments comments_project_id_projects_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.comments
    ADD CONSTRAINT comments_project_id_projects_id_fk FOREIGN KEY (project_id) REFERENCES public.projects(id) ON DELETE CASCADE;

--
-- Name: comments comments_tenant_id_tenants_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.comments
    ADD CONSTRAINT comments_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);

--
-- Name: contracts contracts_party_id_parties_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.contracts
    ADD CONSTRAINT contracts_party_id_parties_id_fk FOREIGN KEY (party_id) REFERENCES public.parties(id);

--
-- Name: contracts contracts_project_id_projects_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.contracts
    ADD CONSTRAINT contracts_project_id_projects_id_fk FOREIGN KEY (project_id) REFERENCES public.projects(id) ON DELETE CASCADE;

--
-- Name: contracts contracts_tenant_id_tenants_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.contracts
    ADD CONSTRAINT contracts_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);

--
-- Name: cross_sections cross_sections_alignment_id_alignments_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cross_sections
    ADD CONSTRAINT cross_sections_alignment_id_alignments_id_fk FOREIGN KEY (alignment_id) REFERENCES public.alignments(id) ON DELETE CASCADE;

--
-- Name: cross_sections cross_sections_project_id_projects_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cross_sections
    ADD CONSTRAINT cross_sections_project_id_projects_id_fk FOREIGN KEY (project_id) REFERENCES public.projects(id) ON DELETE CASCADE;

--
-- Name: cross_sections cross_sections_tenant_id_tenants_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cross_sections
    ADD CONSTRAINT cross_sections_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);

--
-- Name: help_checklist_entries help_checklist_entries_identity_id_identities_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.help_checklist_entries
    ADD CONSTRAINT help_checklist_entries_identity_id_identities_id_fk FOREIGN KEY (identity_id) REFERENCES public.identities(id) ON DELETE CASCADE;

--
-- Name: help_checklist_entries help_checklist_entries_tenant_id_tenants_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.help_checklist_entries
    ADD CONSTRAINT help_checklist_entries_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);

--
-- Name: identities identities_home_tenant_id_tenants_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.identities
    ADD CONSTRAINT identities_home_tenant_id_tenants_id_fk FOREIGN KEY (home_tenant_id) REFERENCES public.tenants(id);

--
-- Name: import_batch_rows import_batch_rows_batch_id_import_batches_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.import_batch_rows
    ADD CONSTRAINT import_batch_rows_batch_id_import_batches_id_fk FOREIGN KEY (batch_id) REFERENCES public.import_batches(id) ON DELETE CASCADE;

--
-- Name: import_batch_rows import_batch_rows_tenant_id_tenants_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.import_batch_rows
    ADD CONSTRAINT import_batch_rows_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);

--
-- Name: import_batches import_batches_identity_id_identities_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.import_batches
    ADD CONSTRAINT import_batches_identity_id_identities_id_fk FOREIGN KEY (identity_id) REFERENCES public.identities(id);

--
-- Name: import_batches import_batches_membership_id_memberships_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.import_batches
    ADD CONSTRAINT import_batches_membership_id_memberships_id_fk FOREIGN KEY (membership_id) REFERENCES public.memberships(id);

--
-- Name: import_batches import_batches_parent_import_id_project_imports_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.import_batches
    ADD CONSTRAINT import_batches_parent_import_id_project_imports_id_fk FOREIGN KEY (parent_import_id) REFERENCES public.project_imports(id);

--
-- Name: import_batches import_batches_project_id_projects_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.import_batches
    ADD CONSTRAINT import_batches_project_id_projects_id_fk FOREIGN KEY (project_id) REFERENCES public.projects(id) ON DELETE CASCADE;

--
-- Name: import_batches import_batches_reverted_by_identities_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.import_batches
    ADD CONSTRAINT import_batches_reverted_by_identities_id_fk FOREIGN KEY (reverted_by) REFERENCES public.identities(id);

--
-- Name: import_batches import_batches_tenant_id_tenants_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.import_batches
    ADD CONSTRAINT import_batches_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);

--
-- Name: import_mappings import_mappings_identity_id_identities_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.import_mappings
    ADD CONSTRAINT import_mappings_identity_id_identities_id_fk FOREIGN KEY (identity_id) REFERENCES public.identities(id) ON DELETE CASCADE;

--
-- Name: import_mappings import_mappings_tenant_id_tenants_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.import_mappings
    ADD CONSTRAINT import_mappings_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);

--
-- Name: location_nodes location_nodes_alignment_id_alignments_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.location_nodes
    ADD CONSTRAINT location_nodes_alignment_id_alignments_id_fk FOREIGN KEY (alignment_id) REFERENCES public.alignments(id);

--
-- Name: location_nodes location_nodes_project_id_projects_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.location_nodes
    ADD CONSTRAINT location_nodes_project_id_projects_id_fk FOREIGN KEY (project_id) REFERENCES public.projects(id) ON DELETE CASCADE;

--
-- Name: location_nodes location_nodes_tenant_id_tenants_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.location_nodes
    ADD CONSTRAINT location_nodes_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);

--
-- Name: measurements measurements_allocation_id_allocations_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.measurements
    ADD CONSTRAINT measurements_allocation_id_allocations_id_fk FOREIGN KEY (allocation_id) REFERENCES public.allocations(id);

--
-- Name: measurements measurements_created_by_identities_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.measurements
    ADD CONSTRAINT measurements_created_by_identities_id_fk FOREIGN KEY (created_by) REFERENCES public.identities(id);

--
-- Name: measurements measurements_project_id_projects_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.measurements
    ADD CONSTRAINT measurements_project_id_projects_id_fk FOREIGN KEY (project_id) REFERENCES public.projects(id) ON DELETE CASCADE;

--
-- Name: measurements measurements_tenant_id_tenants_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.measurements
    ADD CONSTRAINT measurements_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);

--
-- Name: media media_created_by_identities_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.media
    ADD CONSTRAINT media_created_by_identities_id_fk FOREIGN KEY (created_by) REFERENCES public.identities(id);

--
-- Name: media_links media_links_media_id_media_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.media_links
    ADD CONSTRAINT media_links_media_id_media_id_fk FOREIGN KEY (media_id) REFERENCES public.media(id) ON DELETE CASCADE;

--
-- Name: media_links media_links_tenant_id_tenants_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.media_links
    ADD CONSTRAINT media_links_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);

--
-- Name: media media_project_id_projects_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.media
    ADD CONSTRAINT media_project_id_projects_id_fk FOREIGN KEY (project_id) REFERENCES public.projects(id) ON DELETE CASCADE;

--
-- Name: media media_tenant_id_tenants_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.media
    ADD CONSTRAINT media_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);

--
-- Name: memberships memberships_identity_id_identities_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.memberships
    ADD CONSTRAINT memberships_identity_id_identities_id_fk FOREIGN KEY (identity_id) REFERENCES public.identities(id) ON DELETE CASCADE;

--
-- Name: memberships memberships_party_id_parties_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.memberships
    ADD CONSTRAINT memberships_party_id_parties_id_fk FOREIGN KEY (party_id) REFERENCES public.parties(id);

--
-- Name: memberships memberships_role_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.memberships
    ADD CONSTRAINT memberships_role_fk FOREIGN KEY (tenant_id, role) REFERENCES public.roles(tenant_id, key);

--
-- Name: memberships memberships_tenant_id_tenants_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.memberships
    ADD CONSTRAINT memberships_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);

--
-- Name: node_shapes node_shapes_node_id_location_nodes_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.node_shapes
    ADD CONSTRAINT node_shapes_node_id_location_nodes_id_fk FOREIGN KEY (node_id) REFERENCES public.location_nodes(id) ON DELETE CASCADE;

--
-- Name: node_shapes node_shapes_project_id_projects_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.node_shapes
    ADD CONSTRAINT node_shapes_project_id_projects_id_fk FOREIGN KEY (project_id) REFERENCES public.projects(id) ON DELETE CASCADE;

--
-- Name: node_shapes node_shapes_tenant_id_tenants_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.node_shapes
    ADD CONSTRAINT node_shapes_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);

--
-- Name: notifications notifications_actor_id_identities_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT notifications_actor_id_identities_id_fk FOREIGN KEY (actor_id) REFERENCES public.identities(id);

--
-- Name: notifications notifications_comment_id_comments_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT notifications_comment_id_comments_id_fk FOREIGN KEY (comment_id) REFERENCES public.comments(id) ON DELETE CASCADE;

--
-- Name: notifications notifications_project_id_projects_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT notifications_project_id_projects_id_fk FOREIGN KEY (project_id) REFERENCES public.projects(id) ON DELETE CASCADE;

--
-- Name: notifications notifications_recipient_id_identities_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT notifications_recipient_id_identities_id_fk FOREIGN KEY (recipient_id) REFERENCES public.identities(id) ON DELETE CASCADE;

--
-- Name: notifications notifications_task_id_tasks_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT notifications_task_id_tasks_id_fk FOREIGN KEY (task_id) REFERENCES public.tasks(id) ON DELETE CASCADE;

--
-- Name: notifications notifications_tenant_id_tenants_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT notifications_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);

--
-- Name: observations observations_activity_id_activities_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.observations
    ADD CONSTRAINT observations_activity_id_activities_id_fk FOREIGN KEY (activity_id) REFERENCES public.activities(id) ON DELETE CASCADE;

--
-- Name: observations observations_allocation_id_allocations_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.observations
    ADD CONSTRAINT observations_allocation_id_allocations_id_fk FOREIGN KEY (allocation_id) REFERENCES public.allocations(id) ON DELETE CASCADE;

--
-- Name: observations observations_location_node_id_location_nodes_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.observations
    ADD CONSTRAINT observations_location_node_id_location_nodes_id_fk FOREIGN KEY (location_node_id) REFERENCES public.location_nodes(id) ON DELETE CASCADE;

--
-- Name: observations observations_project_id_projects_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.observations
    ADD CONSTRAINT observations_project_id_projects_id_fk FOREIGN KEY (project_id) REFERENCES public.projects(id) ON DELETE CASCADE;

--
-- Name: observations observations_reviewed_by_identities_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.observations
    ADD CONSTRAINT observations_reviewed_by_identities_id_fk FOREIGN KEY (reviewed_by) REFERENCES public.identities(id);

--
-- Name: observations observations_tenant_id_tenants_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.observations
    ADD CONSTRAINT observations_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);

--
-- Name: parties parties_tenant_id_tenants_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.parties
    ADD CONSTRAINT parties_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);

--
-- Name: period_activity_snapshots period_activity_snapshots_activity_id_activities_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.period_activity_snapshots
    ADD CONSTRAINT period_activity_snapshots_activity_id_activities_id_fk FOREIGN KEY (activity_id) REFERENCES public.activities(id);

--
-- Name: period_activity_snapshots period_activity_snapshots_period_id_periods_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.period_activity_snapshots
    ADD CONSTRAINT period_activity_snapshots_period_id_periods_id_fk FOREIGN KEY (period_id) REFERENCES public.periods(id) ON DELETE CASCADE;

--
-- Name: period_activity_snapshots period_activity_snapshots_tenant_id_tenants_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.period_activity_snapshots
    ADD CONSTRAINT period_activity_snapshots_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);

--
-- Name: period_snapshots period_snapshots_allocation_id_allocations_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.period_snapshots
    ADD CONSTRAINT period_snapshots_allocation_id_allocations_id_fk FOREIGN KEY (allocation_id) REFERENCES public.allocations(id);

--
-- Name: period_snapshots period_snapshots_period_id_periods_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.period_snapshots
    ADD CONSTRAINT period_snapshots_period_id_periods_id_fk FOREIGN KEY (period_id) REFERENCES public.periods(id) ON DELETE CASCADE;

--
-- Name: period_snapshots period_snapshots_tenant_id_tenants_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.period_snapshots
    ADD CONSTRAINT period_snapshots_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);

--
-- Name: period_targets period_targets_allocation_id_allocations_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.period_targets
    ADD CONSTRAINT period_targets_allocation_id_allocations_id_fk FOREIGN KEY (allocation_id) REFERENCES public.allocations(id) ON DELETE CASCADE;

--
-- Name: period_targets period_targets_period_id_periods_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.period_targets
    ADD CONSTRAINT period_targets_period_id_periods_id_fk FOREIGN KEY (period_id) REFERENCES public.periods(id) ON DELETE CASCADE;

--
-- Name: period_targets period_targets_tenant_id_tenants_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.period_targets
    ADD CONSTRAINT period_targets_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);

--
-- Name: periods periods_baseline_id_baselines_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.periods
    ADD CONSTRAINT periods_baseline_id_baselines_id_fk FOREIGN KEY (baseline_id) REFERENCES public.baselines(id);

--
-- Name: periods periods_closed_by_identities_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.periods
    ADD CONSTRAINT periods_closed_by_identities_id_fk FOREIGN KEY (closed_by) REFERENCES public.identities(id);

--
-- Name: periods periods_project_id_projects_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.periods
    ADD CONSTRAINT periods_project_id_projects_id_fk FOREIGN KEY (project_id) REFERENCES public.projects(id) ON DELETE CASCADE;

--
-- Name: periods periods_tenant_id_tenants_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.periods
    ADD CONSTRAINT periods_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);

--
-- Name: portfolio_groups portfolio_groups_tenant_id_tenants_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.portfolio_groups
    ADD CONSTRAINT portfolio_groups_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);

--
-- Name: progress_entries progress_entries_allocation_id_allocations_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.progress_entries
    ADD CONSTRAINT progress_entries_allocation_id_allocations_id_fk FOREIGN KEY (allocation_id) REFERENCES public.allocations(id) ON DELETE CASCADE;

--
-- Name: progress_entries progress_entries_created_by_identities_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.progress_entries
    ADD CONSTRAINT progress_entries_created_by_identities_id_fk FOREIGN KEY (created_by) REFERENCES public.identities(id);

--
-- Name: progress_entries progress_entries_project_id_projects_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.progress_entries
    ADD CONSTRAINT progress_entries_project_id_projects_id_fk FOREIGN KEY (project_id) REFERENCES public.projects(id) ON DELETE CASCADE;

--
-- Name: progress_entries progress_entries_tenant_id_tenants_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.progress_entries
    ADD CONSTRAINT progress_entries_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);

--
-- Name: project_imports project_imports_created_by_identities_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.project_imports
    ADD CONSTRAINT project_imports_created_by_identities_id_fk FOREIGN KEY (created_by) REFERENCES public.identities(id);

--
-- Name: project_imports project_imports_membership_id_memberships_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.project_imports
    ADD CONSTRAINT project_imports_membership_id_memberships_id_fk FOREIGN KEY (membership_id) REFERENCES public.memberships(id);

--
-- Name: project_imports project_imports_project_id_projects_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.project_imports
    ADD CONSTRAINT project_imports_project_id_projects_id_fk FOREIGN KEY (project_id) REFERENCES public.projects(id) ON DELETE CASCADE;

--
-- Name: project_imports project_imports_reverted_by_identities_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.project_imports
    ADD CONSTRAINT project_imports_reverted_by_identities_id_fk FOREIGN KEY (reverted_by) REFERENCES public.identities(id);

--
-- Name: project_imports project_imports_tenant_id_tenants_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.project_imports
    ADD CONSTRAINT project_imports_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);

--
-- Name: project_members project_members_membership_id_memberships_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.project_members
    ADD CONSTRAINT project_members_membership_id_memberships_id_fk FOREIGN KEY (membership_id) REFERENCES public.memberships(id) ON DELETE CASCADE;

--
-- Name: project_members project_members_project_id_projects_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.project_members
    ADD CONSTRAINT project_members_project_id_projects_id_fk FOREIGN KEY (project_id) REFERENCES public.projects(id) ON DELETE CASCADE;

--
-- Name: project_members project_members_tenant_id_tenants_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.project_members
    ADD CONSTRAINT project_members_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);

--
-- Name: projects projects_customer_party_id_parties_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.projects
    ADD CONSTRAINT projects_customer_party_id_parties_id_fk FOREIGN KEY (customer_party_id) REFERENCES public.parties(id);

--
-- Name: projects projects_portfolio_group_id_portfolio_groups_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.projects
    ADD CONSTRAINT projects_portfolio_group_id_portfolio_groups_id_fk FOREIGN KEY (portfolio_group_id) REFERENCES public.portfolio_groups(id);

--
-- Name: projects projects_tenant_id_tenants_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.projects
    ADD CONSTRAINT projects_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);

--
-- Name: roles roles_tenant_id_tenants_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.roles
    ADD CONSTRAINT roles_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);

--
-- Name: roles roles_updated_by_identities_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.roles
    ADD CONSTRAINT roles_updated_by_identities_id_fk FOREIGN KEY (updated_by) REFERENCES public.identities(id);

--
-- Name: running_bill_lines running_bill_lines_allocation_id_allocations_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.running_bill_lines
    ADD CONSTRAINT running_bill_lines_allocation_id_allocations_id_fk FOREIGN KEY (allocation_id) REFERENCES public.allocations(id);

--
-- Name: running_bill_lines running_bill_lines_bill_id_running_bills_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.running_bill_lines
    ADD CONSTRAINT running_bill_lines_bill_id_running_bills_id_fk FOREIGN KEY (bill_id) REFERENCES public.running_bills(id) ON DELETE CASCADE;

--
-- Name: running_bill_lines running_bill_lines_boq_item_id_boq_items_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.running_bill_lines
    ADD CONSTRAINT running_bill_lines_boq_item_id_boq_items_id_fk FOREIGN KEY (boq_item_id) REFERENCES public.boq_items(id);

--
-- Name: running_bill_lines running_bill_lines_tenant_id_tenants_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.running_bill_lines
    ADD CONSTRAINT running_bill_lines_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);

--
-- Name: running_bills running_bills_contract_id_contracts_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.running_bills
    ADD CONSTRAINT running_bills_contract_id_contracts_id_fk FOREIGN KEY (contract_id) REFERENCES public.contracts(id) ON DELETE CASCADE;

--
-- Name: running_bills running_bills_created_by_identities_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.running_bills
    ADD CONSTRAINT running_bills_created_by_identities_id_fk FOREIGN KEY (created_by) REFERENCES public.identities(id);

--
-- Name: running_bills running_bills_project_id_projects_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.running_bills
    ADD CONSTRAINT running_bills_project_id_projects_id_fk FOREIGN KEY (project_id) REFERENCES public.projects(id) ON DELETE CASCADE;

--
-- Name: running_bills running_bills_tenant_id_tenants_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.running_bills
    ADD CONSTRAINT running_bills_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);

--
-- Name: tasks tasks_assignee_id_identities_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tasks
    ADD CONSTRAINT tasks_assignee_id_identities_id_fk FOREIGN KEY (assignee_id) REFERENCES public.identities(id);

--
-- Name: tasks tasks_closed_by_identities_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tasks
    ADD CONSTRAINT tasks_closed_by_identities_id_fk FOREIGN KEY (closed_by) REFERENCES public.identities(id);

--
-- Name: tasks tasks_created_by_identities_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tasks
    ADD CONSTRAINT tasks_created_by_identities_id_fk FOREIGN KEY (created_by) REFERENCES public.identities(id);

--
-- Name: tasks tasks_period_id_periods_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tasks
    ADD CONSTRAINT tasks_period_id_periods_id_fk FOREIGN KEY (period_id) REFERENCES public.periods(id) ON DELETE CASCADE;

--
-- Name: tasks tasks_project_id_projects_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tasks
    ADD CONSTRAINT tasks_project_id_projects_id_fk FOREIGN KEY (project_id) REFERENCES public.projects(id) ON DELETE CASCADE;

--
-- Name: tasks tasks_source_comment_id_comments_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tasks
    ADD CONSTRAINT tasks_source_comment_id_comments_id_fk FOREIGN KEY (source_comment_id) REFERENCES public.comments(id) ON DELETE SET NULL;

--
-- Name: tasks tasks_tenant_id_tenants_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tasks
    ADD CONSTRAINT tasks_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);

--
-- Name: variation_lines variation_lines_boq_item_id_boq_items_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.variation_lines
    ADD CONSTRAINT variation_lines_boq_item_id_boq_items_id_fk FOREIGN KEY (boq_item_id) REFERENCES public.boq_items(id) ON DELETE SET NULL;

--
-- Name: variation_lines variation_lines_parent_item_id_boq_items_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.variation_lines
    ADD CONSTRAINT variation_lines_parent_item_id_boq_items_id_fk FOREIGN KEY (parent_item_id) REFERENCES public.boq_items(id) ON DELETE SET NULL;

--
-- Name: variation_lines variation_lines_tenant_id_tenants_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.variation_lines
    ADD CONSTRAINT variation_lines_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);

--
-- Name: variation_lines variation_lines_variation_id_variations_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.variation_lines
    ADD CONSTRAINT variation_lines_variation_id_variations_id_fk FOREIGN KEY (variation_id) REFERENCES public.variations(id) ON DELETE CASCADE;

--
-- Name: variations variations_contract_id_contracts_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.variations
    ADD CONSTRAINT variations_contract_id_contracts_id_fk FOREIGN KEY (contract_id) REFERENCES public.contracts(id) ON DELETE CASCADE;

--
-- Name: variations variations_created_by_identities_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.variations
    ADD CONSTRAINT variations_created_by_identities_id_fk FOREIGN KEY (created_by) REFERENCES public.identities(id);

--
-- Name: variations variations_project_id_projects_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.variations
    ADD CONSTRAINT variations_project_id_projects_id_fk FOREIGN KEY (project_id) REFERENCES public.projects(id) ON DELETE CASCADE;

--
-- Name: variations variations_tenant_id_tenants_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.variations
    ADD CONSTRAINT variations_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);

--
-- Name: activities; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.activities ENABLE ROW LEVEL SECURITY;

--
-- Name: activity_allocations; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.activity_allocations ENABLE ROW LEVEL SECURITY;

--
-- Name: activity_dependencies; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.activity_dependencies ENABLE ROW LEVEL SECURITY;

--
-- Name: alignments; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.alignments ENABLE ROW LEVEL SECURITY;

--
-- Name: allocations; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.allocations ENABLE ROW LEVEL SECURITY;

--
-- Name: api_keys; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.api_keys ENABLE ROW LEVEL SECURITY;

--
-- Name: approval_requests; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.approval_requests ENABLE ROW LEVEL SECURITY;

--
-- Name: approval_steps; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.approval_steps ENABLE ROW LEVEL SECURITY;

--
-- Name: approval_workflows; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.approval_workflows ENABLE ROW LEVEL SECURITY;

--
-- Name: audit_log; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.audit_log ENABLE ROW LEVEL SECURITY;

--
-- Name: baseline_activities; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.baseline_activities ENABLE ROW LEVEL SECURITY;

--
-- Name: baseline_allocations; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.baseline_allocations ENABLE ROW LEVEL SECURITY;

--
-- Name: baselines; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.baselines ENABLE ROW LEVEL SECURITY;

--
-- Name: boq_items; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.boq_items ENABLE ROW LEVEL SECURITY;

--
-- Name: boq_revisions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.boq_revisions ENABLE ROW LEVEL SECURITY;

--
-- Name: cash_transactions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.cash_transactions ENABLE ROW LEVEL SECURITY;

--
-- Name: comment_mentions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.comment_mentions ENABLE ROW LEVEL SECURITY;

--
-- Name: comments; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.comments ENABLE ROW LEVEL SECURITY;

--
-- Name: contracts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.contracts ENABLE ROW LEVEL SECURITY;

--
-- Name: cross_sections; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.cross_sections ENABLE ROW LEVEL SECURITY;

--
-- Name: help_checklist_entries; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.help_checklist_entries ENABLE ROW LEVEL SECURITY;

--
-- Name: identities; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.identities ENABLE ROW LEVEL SECURITY;

--
-- Name: import_batch_rows; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.import_batch_rows ENABLE ROW LEVEL SECURITY;

--
-- Name: import_batches; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.import_batches ENABLE ROW LEVEL SECURITY;

--
-- Name: import_mappings; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.import_mappings ENABLE ROW LEVEL SECURITY;

--
-- Name: location_nodes; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.location_nodes ENABLE ROW LEVEL SECURITY;

--
-- Name: login_failures; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.login_failures ENABLE ROW LEVEL SECURITY;

--
-- Name: measurements; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.measurements ENABLE ROW LEVEL SECURITY;

--
-- Name: media; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.media ENABLE ROW LEVEL SECURITY;

--
-- Name: media_links; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.media_links ENABLE ROW LEVEL SECURITY;

--
-- Name: memberships; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.memberships ENABLE ROW LEVEL SECURITY;

--
-- Name: node_shapes; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.node_shapes ENABLE ROW LEVEL SECURITY;

--
-- Name: notifications; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;

--
-- Name: observations; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.observations ENABLE ROW LEVEL SECURITY;

--
-- Name: otp_challenges; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.otp_challenges ENABLE ROW LEVEL SECURITY;

--
-- Name: parties; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.parties ENABLE ROW LEVEL SECURITY;

--
-- Name: period_activity_snapshots; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.period_activity_snapshots ENABLE ROW LEVEL SECURITY;

--
-- Name: period_snapshots; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.period_snapshots ENABLE ROW LEVEL SECURITY;

--
-- Name: period_targets; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.period_targets ENABLE ROW LEVEL SECURITY;

--
-- Name: periods; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.periods ENABLE ROW LEVEL SECURITY;

--
-- Name: portfolio_groups; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.portfolio_groups ENABLE ROW LEVEL SECURITY;

--
-- Name: progress_entries; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.progress_entries ENABLE ROW LEVEL SECURITY;

--
-- Name: project_imports; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.project_imports ENABLE ROW LEVEL SECURITY;

--
-- Name: project_members; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.project_members ENABLE ROW LEVEL SECURITY;

--
-- Name: projects; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.projects ENABLE ROW LEVEL SECURITY;

--
-- Name: roles; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.roles ENABLE ROW LEVEL SECURITY;

--
-- Name: running_bill_lines; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.running_bill_lines ENABLE ROW LEVEL SECURITY;

--
-- Name: running_bills; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.running_bills ENABLE ROW LEVEL SECURITY;

--
-- Name: tasks; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.tasks ENABLE ROW LEVEL SECURITY;

--
-- Name: tenants; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.tenants ENABLE ROW LEVEL SECURITY;

--
-- Name: variation_lines; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.variation_lines ENABLE ROW LEVEL SECURITY;

--
-- Name: variations; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.variations ENABLE ROW LEVEL SECURITY;

--
-- PostgreSQL database dump complete
--
