-- Only run in the disposable database created by the performance harness.
DO $$ BEGIN IF current_database()<>'itacm_storage_bench' OR EXISTS(SELECT FROM employees)
 THEN RAISE EXCEPTION 'Use an empty benchmark instance'; END IF; END $$;
INSERT INTO employees(full_name,email) SELECT 'Bench '||i,i||'@bench.invalid' FROM generate_series(1,10000)i;
INSERT INTO assets(asset_tag,category,brand,model,qr_code_string)
 SELECT 'B-'||i,'Laptop','Example','Test '||i,'B-'||i FROM generate_series(1,50000)i;
INSERT INTO tickets(number,subject,requester_employee_id,created_at)
 SELECT 'INC-'||row_number() OVER(),'Equipment '||i,e.id,now()-i*interval '3 days' FROM employees e CROSS JOIN generate_series(1,10)i;
INSERT INTO handovers(employee_id,employee_name,it_user_id,items,transaction_date)
 SELECT id,full_name,'bench','[{"assetTag":"B-1","brand":"Example","model":"Test"}]',now()-i*interval '1 day'
 FROM employees CROSS JOIN generate_series(1,25)i;
INSERT INTO system_audit_log(action,entity_type,entity_id,summary,created_at)
 SELECT 'asset.update','asset',(i%50000)::text,'Benchmark update '||i,now()-i*interval '10 seconds' FROM generate_series(1,1000000)i;
INSERT INTO users(username,email,password_hash,role)
 SELECT 'Admin '||i,'test'||i||'@bench.invalid','disabled','Admin' FROM generate_series(1,100)i;
ANALYZE;
UPDATE app_settings SET ticketing_enabled=true;
