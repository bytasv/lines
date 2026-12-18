CREATE TABLE workflow_packages (
    user_id TEXT NOT NULL,
    digest TEXT NOT NULL,
    data JSONB NOT NULL,
    created_at TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (user_id, digest)
);
ALTER TABLE workflow_packages ENABLE ROW LEVEL SECURITY;
