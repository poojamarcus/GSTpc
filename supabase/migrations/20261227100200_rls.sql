-- Row Level Security. (select ...) lets Postgres evaluate the role once per query.
grant select on public.roles to app_user;
create policy roles_read on public.roles for select to app_user
  using ((select app.current_role_code()) is not null);

grant select, insert on public.profiles to app_user;
grant update (full_name, role_code, is_active, password_set_at) on public.profiles to app_user;
create policy profiles_read on public.profiles for select to app_user
  using (((select app.current_role_code()) is not null and id = (select app.uid()))
         or (select app.has_role('founder')));
create policy profiles_insert on public.profiles for insert to app_user
  with check ((select app.has_role('founder')));
create policy profiles_update on public.profiles for update to app_user
  using ((select app.has_role('founder'))) with check ((select app.has_role('founder')));

grant select on public.settings to app_user;
grant update (value) on public.settings to app_user;
create policy settings_read on public.settings for select to app_user
  using ((select app.current_role_code()) is not null);
create policy settings_update on public.settings for update to app_user
  using ((select app.has_role('founder'))) with check ((select app.has_role('founder')));

grant select on public.notifications to app_user;
grant update (read_at) on public.notifications to app_user;
create policy notifications_read on public.notifications for select to app_user
  using ((select app.current_role_code()) is not null and user_id = (select app.uid()));
create policy notifications_update on public.notifications for update to app_user
  using ((select app.current_role_code()) is not null and user_id = (select app.uid()))
  with check (user_id = (select app.uid()));

grant select on public.audit_log to app_user;
create policy audit_read on public.audit_log for select to app_user
  using ((select app.has_role('founder', 'ca')));

grant select on public.sign_in_events to app_user;
create policy sign_ins_read on public.sign_in_events for select to app_user
  using (((select app.current_role_code()) is not null and user_id = (select app.uid()))
         or (select app.has_role('founder')));
