BEGIN;

ALTER TABLE users ADD COLUMN IF NOT EXISTS group_name varchar(32) NOT NULL DEFAULT 'GRP 10';

CREATE TABLE IF NOT EXISTS notifications (
    id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    message varchar(500) NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS notification_recipients (
    notification_id integer NOT NULL REFERENCES notifications(id) ON DELETE CASCADE,
    user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    read_at timestamptz,
    PRIMARY KEY (user_id, notification_id)
);

COMMIT;
