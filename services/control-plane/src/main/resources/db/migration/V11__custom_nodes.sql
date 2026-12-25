CREATE TABLE custom_node_definitions (
    id UUID PRIMARY KEY,
    workspace_id UUID NOT NULL,
    project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    node_type VARCHAR(128) NOT NULL,
    display_name VARCHAR(128) NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    category VARCHAR(32) NOT NULL DEFAULT 'action',
    visibility VARCHAR(24) NOT NULL DEFAULT 'PRIVATE',
    manifest_json JSONB NOT NULL,
    connector_spec_json JSONB NOT NULL,
    created_by UUID NOT NULL,
    created_at TIMESTAMPTZ NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL,
    UNIQUE (project_id, node_type)
);

CREATE INDEX idx_custom_nodes_workspace_vis
    ON custom_node_definitions (workspace_id, visibility);
