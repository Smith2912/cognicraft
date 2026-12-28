-- Initial CogniCraft PostgreSQL schema

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'enum_users_subscription_tier') THEN
    CREATE TYPE enum_users_subscription_tier AS ENUM ('free', 'pro');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'enum_users_ai_provider_preference') THEN
    CREATE TYPE enum_users_ai_provider_preference AS ENUM ('openrouter', 'gemini', 'auto');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'enum_nodes_status') THEN
    CREATE TYPE enum_nodes_status AS ENUM ('To Do', 'In Progress', 'Done', 'Blocked');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'enum_edges_source_handle') THEN
    CREATE TYPE enum_edges_source_handle AS ENUM ('top', 'bottom', 'left', 'right');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'enum_edges_target_handle') THEN
    CREATE TYPE enum_edges_target_handle AS ENUM ('top', 'bottom', 'left', 'right');
  END IF;
END$$;

CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY,
  username VARCHAR(255) NOT NULL UNIQUE,
  email VARCHAR(255) UNIQUE,
  avatar_url VARCHAR(255),
  password_hash VARCHAR(255),
  github_id VARCHAR(255) UNIQUE,
  subscription_tier enum_users_subscription_tier NOT NULL DEFAULT 'free',
  preferred_ai_model VARCHAR(255) DEFAULT 'openai/gpt-3.5-turbo',
  ai_provider_preference enum_users_ai_provider_preference NOT NULL DEFAULT 'auto',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS projects (
  id UUID PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  owner_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  github_repo_url VARCHAR(255),
  team_member_usernames JSONB NOT NULL DEFAULT '[]'::jsonb,
  team_members JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS nodes (
  id UUID PRIMARY KEY,
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT,
  status enum_nodes_status NOT NULL DEFAULT 'To Do',
  x_position INTEGER NOT NULL,
  y_position INTEGER NOT NULL,
  width INTEGER DEFAULT 200,
  height INTEGER DEFAULT 150,
  tags JSONB NOT NULL DEFAULT '[]'::jsonb,
  icon_id VARCHAR(255) DEFAULT 'github',
  github_issue_url VARCHAR(255),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_nodes_project_id ON nodes(project_id);

CREATE TABLE IF NOT EXISTS edges (
  id UUID PRIMARY KEY,
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  source_node_id UUID NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
  target_node_id UUID NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
  source_handle enum_edges_source_handle,
  target_handle enum_edges_target_handle,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_edges_project_id ON edges(project_id);
CREATE INDEX IF NOT EXISTS idx_edges_source_node_id ON edges(source_node_id);
CREATE INDEX IF NOT EXISTS idx_edges_target_node_id ON edges(target_node_id);
