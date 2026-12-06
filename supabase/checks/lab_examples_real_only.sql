-- READ-ONLY check: is lab_examples empty, or does it hold only real cases?
-- Changes nothing. Run in the Supabase SQL Editor after migration
-- 20261210000000_test_cases.sql.
--
-- 1. The summary: one row per lab. "verdict" says it all.
select
  l.name as lab,
  count(e.id) as examples,
  count(e.id) filter (where c.is_test) as from_test_cases,
  count(e.id) filter (
    where public.normalise_biopsy_no(c.biopsy_no) in
      (select public.normalise_biopsy_no(x) from unnest(l.test_biopsy_numbers) as x)
  ) as from_listed_test_numbers,
  (select count(*) from public.lab_edits d join public.cases dc on dc.id = d.case_id
     where d.lab_id = l.id and dc.is_test) as edits_from_test_cases,
  case
    when count(e.id) = 0 then 'EMPTY'
    when count(e.id) filter (where c.is_test) > 0 then 'HAS TEST CASES: see the list below'
    else 'ONLY REAL CASES'
  end as verdict
from public.labs l
left join public.lab_examples e on e.lab_id = l.id
left join public.cases c on c.id = e.case_id
group by l.id, l.name, l.test_biopsy_numbers
order by l.name;

-- 2. Every example, newest first, with its case's biopsy number and test flag.
--    (The example itself holds no biopsy number; it's looked up from the case.)
select
  e.created_at,
  c.biopsy_no,
  c.is_test,
  e.specimen_type,
  e.site,
  e.lab_id <> c.lab_id as lab_mismatch   -- should always be false
from public.lab_examples e
join public.cases c on c.id = e.case_id
order by e.created_at desc;
