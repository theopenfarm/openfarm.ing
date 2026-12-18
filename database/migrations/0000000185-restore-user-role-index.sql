-- The scoped auth table rebuild can omit the reverse lookup from migration 103.
CREATE INDEX IF NOT EXISTS user_roles_role_id_index ON user_roles (role_id);
