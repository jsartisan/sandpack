CREATE TABLE IF NOT EXISTS todos (
  id serial PRIMARY KEY,
  title text NOT NULL,
  done boolean NOT NULL DEFAULT false
);

TRUNCATE todos RESTART IDENTITY;

INSERT INTO todos (title, done) VALUES
  ('Open a WebSocket from the sandbox', true),
  ('Relay the bytes to Postgres over TCP', true),
  ('Query a real database from Sandpack', false);
