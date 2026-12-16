CREATE TABLE IF NOT EXISTS ticket_tasks(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id uuid NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  scheduled date NOT NULL,
  kind text NOT NULL CHECK (kind IN ('support','maintenance')),
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ticket_task_calendar ON ticket_tasks(scheduled,ticket_id);
CREATE INDEX IF NOT EXISTS ticket_tasks_by_ticket ON ticket_tasks(ticket_id);
