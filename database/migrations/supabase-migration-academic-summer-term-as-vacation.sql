-- Merge the old row if the renamed seed row was also inserted, then normalize
-- the surviving row. This is safe to run repeatedly.
delete from public.academic_dates old_row
using public.academic_dates vacation_row
where lower(old_row.title) = 'summer term'
  and old_row.starts_on = date '2027-05-31'
  and lower(vacation_row.title) = 'summer term vacation'
  and vacation_row.starts_on = old_row.starts_on;

update public.academic_dates
set title = 'Summer Term Vacation',
    date_type = 'break',
    details = 'Summer term dates are treated as vacation: May 31–July 16, 2027.',
    updated_at = now()
where lower(title) in ('summer term', 'summer term vacation')
  and starts_on = date '2027-05-31';

notify pgrst, 'reload schema';
