-- Read-only checks for migration 20261206100100. Every row must show ok = t.

select 'claim_attempts exists with row level security enabled' as check_name,
       coalesce((select relrowsecurity from pg_class where oid = to_regclass('public.claim_attempts')), false) as ok
union all
select 'claim_attempts has only the four expected columns (no readable identifier)',
       (select array_agg(column_name::text order by ordinal_position) from information_schema.columns
         where table_schema = 'public' and table_name = 'claim_attempts')
       = array['id', 'key_kind', 'key_hash', 'attempted_at']
union all
select 'key_kind is ip, device or branch; key_hash is exactly 32 bytes',
       (select count(*) from pg_constraint where conrelid = 'public.claim_attempts'::regclass
         and conname in ('claim_attempts_key_kind_valid', 'claim_attempts_key_hash_length')) = 2
union all
select 'window count and pruning indexes exist',
       (select count(*) from pg_indexes where schemaname = 'public' and tablename = 'claim_attempts'
         and indexname in ('claim_attempts_key_time_idx', 'claim_attempts_attempted_at_idx')) = 2
union all
select 'no API role (anon, authenticated, service_role) has any privilege on claim_attempts',
       not exists (select 1 from information_schema.role_table_grants
                    where table_schema = 'public' and table_name = 'claim_attempts'
                      and grantee in ('anon', 'authenticated', 'service_role', 'PUBLIC'));
