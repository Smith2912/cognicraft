-- Add tags JSONB column to nodes
ALTER TABLE nodes
ADD COLUMN IF NOT EXISTS tags JSONB NOT NULL DEFAULT '[]'::jsonb;
