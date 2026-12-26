-- Per-node Live AI Gate control state and versioned draft outputs.
-- Follows ee.run_pause_requests revision monotonicity so delayed deliveries
-- cannot overwrite a newer hold/approve/regenerate decision.
CREATE TABLE IF NOT EXISTS ee.node_gate_requests (
    run_id UUID NOT NULL,
    node_id UUID NOT NULL,
    gate_id UUID NOT NULL,
    revision BIGINT NOT NULL CHECK (revision > 0),
    hold_requested BOOLEAN NOT NULL DEFAULT FALSE,
    gate_state VARCHAR(24) NOT NULL DEFAULT 'NONE',
    active_version INTEGER NOT NULL DEFAULT 1,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (run_id, node_id)
);

CREATE TABLE IF NOT EXISTS ee.node_output_versions (
    run_id UUID NOT NULL,
    node_id UUID NOT NULL,
    version INTEGER NOT NULL CHECK (version > 0),
    node_type VARCHAR(128) NOT NULL,
    output_json JSONB NOT NULL,
    upstream_inputs_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    feedback TEXT,
    provenance VARCHAR(32) NOT NULL,
    usage_json JSONB,
    duration_ms BIGINT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (run_id, node_id, version)
);
