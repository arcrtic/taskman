BEGIN;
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
COMMIT;
