-- Remove the tentative marker while retaining the supplied 2027 holiday dates.
do $$
begin
  if to_regclass('public.academic_dates') is not null then
    update public.academic_dates
    set details = null
    where starts_on >= date '2027-01-01'
      and starts_on < date '2028-01-01'
      and details like 'Tentative lunar date%';

    alter table public.academic_dates drop column if exists is_tentative;
  end if;
end
$$;

notify pgrst, 'reload schema';
