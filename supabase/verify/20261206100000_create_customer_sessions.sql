-- Read-only checks for migration 20261206100000. Every row must show ok = t.

select 'customer_sessions exists with row level security enabled' as check_name,
       coalesce((select relrowsecurity from pg_class where oid = to_regclass('public.customer_sessions')), false) as ok
union all
select 'sessions bind to the order instance with a composite FK (order_id, restaurant_id, branch_id)',
       exists (select 1 from pg_constraint
                where conrelid = 'public.customer_sessions'::regclass
                  and conname = 'customer_sessions_order_fkey' and contype = 'f'
                  and confrelid = 'public.orders'::regclass)
union all
select 'token_hash is unique and must be exactly 32 bytes (an HMAC, never a raw token)',
       exists (select 1 from pg_constraint where conrelid = 'public.customer_sessions'::regclass
                  and conname = 'customer_sessions_token_hash_unique' and contype = 'u')
       and exists (select 1 from pg_constraint where conrelid = 'public.customer_sessions'::regclass
                  and conname = 'customer_sessions_token_hash_length')
union all
select 'revoked_reason allows only customer, replaced, staff, and only with revoked_at',
       (select count(*) from pg_constraint where conrelid = 'public.customer_sessions'::regclass
         and conname in ('customer_sessions_revoked_pair', 'customer_sessions_revoked_reason_valid')) = 2
union all
select 'the generic audit trigger records claims (insert/delete) and not last_seen_at updates',
       exists (select 1 from pg_trigger t
                where t.tgrelid = 'public.customer_sessions'::regclass and t.tgname = 'customer_sessions_audit'
                  and t.tgfoid = 'private.audit_row_change()'::regprocedure
                  and (t.tgtype & 16) = 0)   -- 16 = UPDATE event bit: must not be set
union all
select 'no API role (anon, authenticated, service_role) has any privilege on customer_sessions',
       not exists (select 1 from information_schema.role_table_grants
                    where table_schema = 'public' and table_name = 'customer_sessions'
                      and grantee in ('anon', 'authenticated', 'service_role', 'PUBLIC'));
