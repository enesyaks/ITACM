-- The resolution clock of a ticket now stands still while an approval is out.
-- Requests that are already waiting get that from the moment they were made, so
-- that their whole wait is credited when the approval ends. Finished tickets are
-- left as they were reported.
UPDATE tickets t
   SET sla_paused_at = GREATEST(ar.created_at, t.created_at),
       -- A breach recorded during the wait was only the wait. One from before it stays.
       resolve_breached_at = CASE WHEN t.resolve_due_at < ar.created_at THEN t.resolve_breached_at END
  FROM approval_requests ar
 WHERE ar.id = t.approval_request_id AND ar.status = 'pending' AND t.sla_paused_at IS NULL
   AND t.status NOT IN ('resolved', 'closed', 'cancelled');
