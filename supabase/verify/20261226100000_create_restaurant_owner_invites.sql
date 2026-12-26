-- Read-only checks for migration 20261226100000. Every row must show ok = t.

select 'restaurant_owner_invites exists with RLS enabled and no policy' as check_name,
       coalesce((select c.relrowsecurity from pg_class c
                  where c.oid = to_regclass('private.restaurant_owner_invites')), false)
       and not exists (select 1 from pg_policies
                        where schemaname = 'private' and tablename = 'restaurant_owner_invites') as ok
union all
select 'no API role has any privilege on the invitations',
       (select count(*)
          from unnest(array['anon','authenticated','service_role']) r(name)
         where has_table_privilege(r.name, 'private.restaurant_owner_invites',
                                   'select,insert,update,delete,truncate,references,trigger')) = 0
union all
select 'the email is the key and must be stored lower-cased and trimmed',
       (select count(*) from pg_constraint
         where conrelid = to_regclass('private.restaurant_owner_invites')
           and conname in ('restaurant_owner_invites_pkey',
                           'restaurant_owner_invites_email_normalized',
                           'restaurant_owner_invites_restaurant_needs_used_at')) = 3
union all
select 'deleting a restaurant keeps its invitation row (ON DELETE SET NULL)',
       exists (select 1 from pg_constraint
                where conname = 'restaurant_owner_invites_restaurant_fkey'
                  and conrelid = to_regclass('private.restaurant_owner_invites')
                  and confdeltype = 'n');
