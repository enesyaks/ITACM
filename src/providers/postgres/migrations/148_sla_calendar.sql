-- Preserve the calendar used when the ticket was targeted, even after config edits.
ALTER TABLE tickets ADD COLUMN IF NOT EXISTS sla_calendar jsonb,
  ADD COLUMN IF NOT EXISTS first_sla_calendar jsonb,
  ADD COLUMN IF NOT EXISTS alone_sla_calendar jsonb;

CREATE OR REPLACE FUNCTION sla_work_due(origin timestamptz, duration interval, cal jsonb)
RETURNS timestamptz LANGUAGE plpgsql STABLE AS $$
DECLARE
  d date := (origin AT TIME ZONE 'Europe/Istanbul')::date;
  a timestamptz;
  b timestamptz;
  opening time := (cal->>'start')::time;
  closing time := (cal->>'end')::time;
BEGIN
  IF cal IS NULL OR origin IS NULL OR duration IS NULL OR duration <= interval '0' THEN
    RETURN origin + duration;
  END IF;
  IF opening IS NULL OR closing IS NULL OR closing <= opening THEN
    RAISE EXCEPTION 'Invalid SLA calendar';
  END IF;
  LOOP
    IF extract(isodow FROM d) <= 5 AND NOT (coalesce(cal->'holidays','[]'::jsonb) ? to_char(d,'YYYY-MM-DD')) THEN
      a := greatest(origin, (d + opening) AT TIME ZONE 'Europe/Istanbul');
      b := (d + closing) AT TIME ZONE 'Europe/Istanbul';
      IF a + duration <= b THEN RETURN a + duration; END IF;
      duration := duration - greatest(b - a, interval '0');
    END IF;
    d := d + 1;
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION sla_work_wait(started timestamptz, finished timestamptz, cal jsonb)
RETURNS interval LANGUAGE plpgsql STABLE AS $$
DECLARE
  d date := (started AT TIME ZONE 'Europe/Istanbul')::date;
  elapsed interval := interval '0';
  a timestamptz;
  b timestamptz;
BEGIN
  IF started IS NULL OR finished IS NULL THEN RETURN NULL; END IF;
  IF cal IS NULL THEN RETURN greatest(finished - started, interval '0'); END IF;
  WHILE d <= (finished AT TIME ZONE 'Europe/Istanbul')::date LOOP
    IF extract(isodow FROM d) <= 5 AND NOT (coalesce(cal->'holidays','[]'::jsonb) ? to_char(d,'YYYY-MM-DD')) THEN
      a := greatest(started, (d + (cal->>'start')::time) AT TIME ZONE 'Europe/Istanbul');
      b := least(finished, (d + (cal->>'end')::time) AT TIME ZONE 'Europe/Istanbul');
      elapsed := elapsed + greatest(b - a, interval '0');
    END IF;
    d := d + 1;
  END LOOP;
  RETURN elapsed;
END $$;
