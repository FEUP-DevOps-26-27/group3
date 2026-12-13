#!/bin/sh
# Runs once, when the database is first created (docker-entrypoint-initdb.d).
# POSTGRES_USER owns the schema and runs the migrations; the service itself
# connects as APP_DB_USER, which can read and write rows but cannot change
# the schema (least privilege).
set -eu

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<EOSQL
CREATE ROLE "$APP_DB_USER" LOGIN PASSWORD '$APP_DB_PASSWORD';
GRANT CONNECT ON DATABASE "$POSTGRES_DB" TO "$APP_DB_USER";
GRANT USAGE ON SCHEMA public TO "$APP_DB_USER";
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
-- Tables and sequences the migrations create later.
ALTER DEFAULT PRIVILEGES FOR ROLE "$POSTGRES_USER" IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO "$APP_DB_USER";
ALTER DEFAULT PRIVILEGES FOR ROLE "$POSTGRES_USER" IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO "$APP_DB_USER";
EOSQL
