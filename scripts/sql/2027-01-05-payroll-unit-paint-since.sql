/*
 * Unit paints count from Monday of last week (owner, Dec 8 2026: "Start it from last week Monday"),
 * not Dec 1. Applied on live with 2027-01-04-payroll-unit-paint.sql, the same day.
 */
update public.payroll_settings set value = '2026-11-30', updated_at = now() where key = 'appwork_paint_since';
