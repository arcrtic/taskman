-- =====================================================================
-- To-Do App (GRP 10) — PostgreSQL schema
-- Tables: users (with User/Admin role) and tasks (each task belongs to a user)
--
-- Run this file while connected to the "todo_app" database:
--   psql -U postgres -d todo_app -f database/schema.sql
-- WARNING: it drops and re-creates the tables, so all existing data is lost.
-- Use it for local development only.
-- =====================================================================

DROP TABLE IF EXISTS task_activity;
DROP FUNCTION IF EXISTS record_task_activity() CASCADE;
DROP VIEW  IF EXISTS user_task_stats;
DROP TABLE IF EXISTS notification_recipients;
DROP TABLE IF EXISTS notifications;
DROP TABLE IF EXISTS tasks;
DROP TABLE IF EXISTS users;
DROP FUNCTION IF EXISTS set_updated_at();

-- ---------------------------------------------------------------------
-- users: everyone who can log in. "role" decides User vs Admin.
-- ---------------------------------------------------------------------
CREATE TABLE users (
    id            INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name          VARCHAR(100) NOT NULL,
    email         VARCHAR(255) NOT NULL,
    group_name    varchar(32) NOT NULL DEFAULT 'GRP 10',
    permissions   TEXT[] NOT NULL DEFAULT '{}' CHECK (permissions <@ ARRAY['view_users', 'view_tasks']::text[]),
    password_hash TEXT         NOT NULL,          -- bcrypt hash, never the plain password
    role          VARCHAR(10)  NOT NULL DEFAULT 'user'
                  CHECK (role IN ('user', 'admin')),
    is_active     BOOLEAN      NOT NULL DEFAULT TRUE, -- admin can deactivate a user ("Manage users")
    created_at    TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at    TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

-- One account per email, ignoring upper/lower case (Test@x.com = test@x.com)
CREATE UNIQUE INDEX users_email_unique ON users (LOWER(email));

-- ---------------------------------------------------------------------
-- tasks: every task belongs to exactly one user (user_id).
-- Deleting a user also deletes their tasks (ON DELETE CASCADE).
-- ---------------------------------------------------------------------
CREATE TABLE tasks (
    id           INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id      INTEGER      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    title        VARCHAR(200) NOT NULL CHECK (LENGTH(TRIM(title)) > 0),
    description  TEXT,
    status       VARCHAR(10)  NOT NULL DEFAULT 'pending'
                 CHECK (status IN ('pending', 'completed')),
    priority     VARCHAR(10)  NOT NULL DEFAULT 'medium'
                 CHECK (priority IN ('low', 'medium', 'high')),
    due_date     DATE,
    completed_at TIMESTAMPTZ,                     -- set when status becomes 'completed'
    created_at   TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at   TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

-- Fast lookups for "my tasks" and the Pending / Completed filters
CREATE INDEX tasks_user_id_idx        ON tasks (user_id);
CREATE INDEX tasks_user_id_status_idx ON tasks (user_id, status);

-- ---------------------------------------------------------------------
-- Keep updated_at correct automatically on every UPDATE
-- ---------------------------------------------------------------------
CREATE FUNCTION set_updated_at() RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at := NOW();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER users_set_updated_at BEFORE UPDATE ON users
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER tasks_set_updated_at BEFORE UPDATE ON tasks
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ---------------------------------------------------------------------
-- Admin dashboard: task statistics per user (read-only view)
--   SELECT * FROM user_task_stats;
-- ---------------------------------------------------------------------
CREATE VIEW user_task_stats AS
SELECT
    u.id                                              AS user_id,
    u.name,
    u.email,
    u.role,
    u.is_active,
    COUNT(t.id)                                       AS total_tasks,
    COUNT(t.id) FILTER (WHERE t.status = 'pending')   AS pending_tasks,
    COUNT(t.id) FILTER (WHERE t.status = 'completed') AS completed_tasks
FROM users u
LEFT JOIN tasks t ON t.user_id = u.id
GROUP BY u.id;

CREATE TABLE notifications (
    id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    message varchar(500) NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE notification_recipients (
    notification_id integer NOT NULL REFERENCES notifications(id) ON DELETE CASCADE,
    user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    read_at timestamptz,
    PRIMARY KEY (user_id, notification_id)
);

ALTER TABLE tasks ADD COLUMN recurrence text CHECK (recurrence IN ('daily','weekly','monthly')),
  ADD COLUMN previous_occurrence integer UNIQUE,
  ADD CHECK (recurrence IS NULL OR due_date IS NOT NULL);

-- Keep completion snapshots available even when the original task is deleted.
CREATE TABLE task_activity (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  task_id integer NOT NULL,
  user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  event text NOT NULL,
  title text NOT NULL,
  due_date date,
  previous_due date,
  occurred_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX activity_user_time ON task_activity(user_id, occurred_at);
CREATE INDEX activity_task ON task_activity(task_id, id);

INSERT INTO task_activity(task_id,user_id,event,title,due_date,occurred_at)
SELECT id,user_id,'created',title,due_date,created_at FROM tasks;
INSERT INTO task_activity(task_id,user_id,event,title,due_date,occurred_at)
SELECT id,user_id,'completed',title,due_date,completed_at FROM tasks WHERE completed_at IS NOT NULL;

CREATE FUNCTION record_task_activity() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  event_name text;
  interval_step interval;
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO task_activity(task_id,user_id,event,title,due_date)
    VALUES (NEW.id,NEW.user_id,'created',NEW.title,NEW.due_date);
  ELSIF NEW.due_date IS DISTINCT FROM OLD.due_date THEN
    INSERT INTO task_activity(task_id,user_id,event,title,due_date,previous_due)
    VALUES (NEW.id,NEW.user_id,'rescheduled',NEW.title,NEW.due_date,OLD.due_date);
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.status = OLD.status THEN RETURN NEW; END IF;
  IF NEW.status = 'completed' THEN
    event_name := 'completed';
    IF NEW.recurrence IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM task_activity WHERE task_id=NEW.id AND event='recurrence scheduled'
    ) THEN
      interval_step := CASE NEW.recurrence WHEN 'daily' THEN interval '1 day'
        WHEN 'weekly' THEN interval '7 days' ELSE interval '1 month' END;
      INSERT INTO tasks(user_id,title,description,priority,due_date,recurrence,previous_occurrence)
      VALUES(NEW.user_id,NEW.title,NEW.description,NEW.priority,NEW.due_date+interval_step,NEW.recurrence,NEW.id);
      INSERT INTO task_activity(task_id,user_id,event,title,due_date)
      VALUES(NEW.id,NEW.user_id,'recurrence scheduled',NEW.title,NEW.due_date+interval_step);
    END IF;
  ELSIF TG_OP='UPDATE' THEN event_name := 'reopened';
  ELSE RETURN NEW;
  END IF;
  INSERT INTO task_activity(task_id,user_id,event,title,due_date)
  VALUES(NEW.id,NEW.user_id,event_name,NEW.title,NEW.due_date);
  RETURN NEW;
END $$;
CREATE TRIGGER tasks_record_activity AFTER INSERT OR UPDATE ON tasks
FOR EACH ROW EXECUTE FUNCTION record_task_activity();
