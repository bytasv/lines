-- Gen AI: jobs and their runs, the asset library, and the models on offer.

-- CreateTable
CREATE TABLE "gen_jobs" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "client_key" TEXT NOT NULL,
    "read_key_hash" TEXT,
    "session_id" TEXT,
    "workflow_step" INTEGER,
    "request_id" TEXT,
    "provider" TEXT NOT NULL DEFAULT 'wiro',
    "model_slug" TEXT NOT NULL,
    "prompt" TEXT NOT NULL,
    "settings" JSONB NOT NULL,
    "count" INTEGER NOT NULL,
    "refs" JSONB NOT NULL,
    "folder_id" TEXT,
    "view" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'queued',
    "estimate_usd" DOUBLE PRECISION NOT NULL,
    "actual_usd" DOUBLE PRECISION,
    "error" JSONB,
    "cancel_requested_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMPTZ(3),

    CONSTRAINT "gen_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "gen_tasks" (
    "id" TEXT NOT NULL,
    "job_id" TEXT NOT NULL,
    "index" INTEGER NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 1,
    "status" TEXT NOT NULL DEFAULT 'queued',
    "provider_task_id" TEXT,
    "submit_nonce" TEXT,
    "actual_usd" DOUBLE PRECISION,
    "error" JSONB,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "next_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "claimed_until" TIMESTAMPTZ(3),
    "submitted_at" TIMESTAMPTZ(3),
    "killed_at" TIMESTAMPTZ(3),
    "saved_at" TIMESTAMPTZ(3),

    CONSTRAINT "gen_tasks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "assets" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "folder_id" TEXT,
    "job_id" TEXT,
    "task_id" TEXT,
    "kind" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "r2_key" TEXT NOT NULL,
    "thumb_key" TEXT,
    "poster_key" TEXT,
    "mime" TEXT NOT NULL,
    "bytes" INTEGER NOT NULL,
    "width" INTEGER,
    "height" INTEGER,
    "duration_s" DOUBLE PRECISION,
    "peaks" JSONB,
    "cost_usd" DOUBLE PRECISION,
    "starred" BOOLEAN NOT NULL DEFAULT false,
    "deleted_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "assets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "asset_folders" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "parent_id" TEXT,
    "name" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "asset_folders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "gen_models" (
    "slug" TEXT NOT NULL,
    "edit_slug" TEXT,
    "type" TEXT NOT NULL,
    "schema" JSONB NOT NULL,
    "price" JSONB NOT NULL,
    "featured" BOOLEAN NOT NULL DEFAULT false,
    "retired_at" TIMESTAMPTZ(3),
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "gen_models_pkey" PRIMARY KEY ("slug")
);

-- CreateIndex
CREATE UNIQUE INDEX "gen_jobs_read_key_hash_key" ON "gen_jobs"("read_key_hash");

-- CreateIndex
CREATE INDEX "gen_jobs_user_id_created_at_idx" ON "gen_jobs"("user_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "gen_jobs_user_id_session_id_idx" ON "gen_jobs"("user_id", "session_id");

-- CreateIndex
CREATE UNIQUE INDEX "gen_jobs_user_id_client_key_key" ON "gen_jobs"("user_id", "client_key");

-- CreateIndex
CREATE UNIQUE INDEX "gen_tasks_provider_task_id_key" ON "gen_tasks"("provider_task_id");

-- CreateIndex
CREATE UNIQUE INDEX "gen_tasks_submit_nonce_key" ON "gen_tasks"("submit_nonce");

-- CreateIndex
CREATE INDEX "gen_tasks_job_id_index_idx" ON "gen_tasks"("job_id", "index");

-- CreateIndex
CREATE INDEX "gen_tasks_status_next_at_idx" ON "gen_tasks"("status", "next_at");

-- CreateIndex
CREATE INDEX "assets_user_id_deleted_at_created_at_idx" ON "assets"("user_id", "deleted_at", "created_at" DESC);

-- CreateIndex
CREATE INDEX "assets_job_id_idx" ON "assets"("job_id");

-- CreateIndex
-- NULLS NOT DISTINCT (Postgres 15): the top level has no parent, and two folders of one
-- name there would otherwise not clash.
CREATE UNIQUE INDEX "asset_folders_user_id_parent_id_name_key" ON "asset_folders"("user_id", "parent_id", "name") NULLS NOT DISTINCT;

-- AddForeignKey
ALTER TABLE "gen_tasks" ADD CONSTRAINT "gen_tasks_job_id_fkey" FOREIGN KEY ("job_id") REFERENCES "gen_jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assets" ADD CONSTRAINT "assets_job_id_fkey" FOREIGN KEY ("job_id") REFERENCES "gen_jobs"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assets" ADD CONSTRAINT "assets_folder_id_fkey" FOREIGN KEY ("folder_id") REFERENCES "asset_folders"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- As every table: see the row_level_security migration.
ALTER TABLE "gen_jobs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "gen_tasks" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "assets" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "asset_folders" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "gen_models" ENABLE ROW LEVEL SECURITY;
