-- Official exam, vacation, and summer-term date ranges from LNMIIT's 2026-27 calendar.
insert into public.academic_dates (title, starts_on, ends_on, date_type, details, source_url)
values
  (
    'Odd Semester Mid Term Examination', '2026-10-05', '2026-10-10', 'exam',
    'Odd semester mid-term examinations run October 5–10, 2026.',
    'https://lnmiit.ac.in/uploaded_files/Academic-Calendar-2026-27.pdf'
  ),
  (
    'Odd Semester End Term Examination', '2026-12-04', '2026-12-15', 'exam',
    'Odd semester end-term examinations run December 4–15, 2026.',
    'https://lnmiit.ac.in/uploaded_files/Academic-Calendar-2026-27.pdf'
  ),
  (
    'Odd Semester Student Vacation', '2026-12-16', '2027-01-01', 'break',
    'Student vacation runs December 16, 2026–January 1, 2027.',
    'https://lnmiit.ac.in/uploaded_files/Academic-Calendar-2026-27.pdf'
  ),
  (
    'Odd Semester Faculty Vacation', '2026-12-16', '2027-01-01', 'break',
    'Faculty vacation runs December 16, 2026–January 1, 2027.',
    'https://lnmiit.ac.in/uploaded_files/Academic-Calendar-2026-27.pdf'
  ),
  (
    'Even Semester Mid Term Examination', '2027-03-01', '2027-03-06', 'exam',
    'Even semester mid-term examinations run March 1–6, 2027.',
    'https://lnmiit.ac.in/uploaded_files/Academic-Calendar-2026-27.pdf'
  ),
  (
    'Even Semester End Term Examination', '2027-05-06', '2027-05-19', 'exam',
    'Even semester end-term examinations run May 6–19, 2027.',
    'https://lnmiit.ac.in/uploaded_files/Academic-Calendar-2026-27.pdf'
  ),
  (
    'Student Vacation', '2027-05-20', '2027-07-30', 'break',
    'Student vacation runs May 20–July 30, 2027.',
    'https://lnmiit.ac.in/uploaded_files/Academic-Calendar-2026-27.pdf'
  ),
  (
    'Faculty Vacation', '2027-05-20', '2027-07-20', 'break',
    'Faculty vacation runs May 20–July 20, 2027.',
    'https://lnmiit.ac.in/uploaded_files/Academic-Calendar-2026-27.pdf'
  ),
  (
    'Summer Term Vacation', '2027-05-31', '2027-07-16', 'break',
    'Summer term dates are treated as vacation: May 31–July 16, 2027.',
    'https://lnmiit.ac.in/uploaded_files/Academic-Calendar-2026-27.pdf'
  )
on conflict (lower(title), starts_on) do update
set ends_on = excluded.ends_on,
    date_type = excluded.date_type,
    details = excluded.details,
    source_url = excluded.source_url,
    updated_at = now();

notify pgrst, 'reload schema';
