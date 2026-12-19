CREATE TABLE IF NOT EXISTS storage_policy (
 id boolean PRIMARY KEY DEFAULT true CHECK(id),
 read_days int NOT NULL DEFAULT 30 CHECK(read_days BETWEEN 7 AND 365),
 unread_days int NOT NULL DEFAULT 90 CHECK(unread_days BETWEEN read_days AND 730),
 mail_days int NOT NULL DEFAULT 30 CHECK(mail_days BETWEEN 7 AND 365),
 alert int NOT NULL DEFAULT 0
);
INSERT INTO storage_policy DEFAULT VALUES ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS storage_daily(day date PRIMARY KEY DEFAULT current_date, bytes bigint NOT NULL, free bigint NOT NULL);
CREATE INDEX IF NOT EXISTS handover_doc_match ON handover_documents(employee_id,handover_id,kind,byte_size);
CREATE INDEX IF NOT EXISTS ticket_by_employee_time ON tickets(requester_employee_id,created_at DESC);
CREATE INDEX IF NOT EXISTS audit_entity_time ON system_audit_log(entity_type,entity_id,created_at DESC);
CREATE INDEX IF NOT EXISTS ticket_status_time ON tickets(status,created_at DESC);
CREATE INDEX IF NOT EXISTS notifications_expiry ON notifications(created_at);
CREATE INDEX IF NOT EXISTS ticket_page_time ON tickets(created_at DESC NULLS LAST,id);
