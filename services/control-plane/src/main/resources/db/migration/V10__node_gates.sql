ALTER TABLE node_executions
    ADD COLUMN gate_id UUID,
    ADD COLUMN gate_revision INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN gate_state VARCHAR(24) NOT NULL DEFAULT 'NONE',
    ADD COLUMN active_version INTEGER NOT NULL DEFAULT 1,
    ADD COLUMN provenance VARCHAR(32),
    ADD COLUMN duration_ms BIGINT;

CREATE TABLE node_execution_versions (
    id UUID PRIMARY KEY,
    execution_id UUID NOT NULL REFERENCES executions(id) ON DELETE CASCADE,
    node_id UUID NOT NULL,
    version INTEGER NOT NULL CHECK (version > 0),
    node_type VARCHAR(128) NOT NULL,
    output_json JSONB NOT NULL,
    feedback TEXT,
    provenance VARCHAR(32) NOT NULL,
    prompt_tokens INTEGER,
    completion_tokens INTEGER,
    total_tokens INTEGER,
    duration_ms BIGINT,
    created_at TIMESTAMPTZ NOT NULL,
    UNIQUE (execution_id, node_id, version)
);

CREATE INDEX idx_node_exec_versions_run_node
    ON node_execution_versions (execution_id, node_id, version);
