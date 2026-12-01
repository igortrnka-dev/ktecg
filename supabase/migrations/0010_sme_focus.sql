-- Sales focus on small and mid-sized companies (owner, 2026-12-01): updates the stored company profile that Claude
-- works from, where it still has the old wording. A profile edited by hand is left as it is (edit it in Nastavenia).
-- The Claude prompts carry the rule themselves too, so this migration is optional. Safe to run more than once.

update settings
set value = to_jsonb(replace(value #>> '{}', 'EPC and installation contractors, mid-size and larger, in the countries above',
  'EPC and installation contractors, small and mid-sized (about 10-250 employees, not large corporations), in the countries above')),
  updated_at = now()
where key = 'company_profile'
  and jsonb_typeof(value) = 'string'
  and value #>> '{}' like '%mid-size and larger%';
