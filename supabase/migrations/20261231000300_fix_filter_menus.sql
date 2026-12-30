-- Supabase refuses a DELETE without a WHERE when a script calls the function, so the filter menus were
-- never filled. This gives that DELETE a WHERE, then fills the menus. Safe to run twice.
do $fix$
declare
  code text := pg_get_functiondef('public.refresh_database_menus()'::regprocedure);
begin
  code := replace(code, 'delete from public.db_saved_menus;', 'delete from public.db_saved_menus where list is not null;');
  if position('delete from public.db_saved_menus where list is not null;' in code) = 0 then
    raise exception 'refresh_database_menus() is not the expected version';
  end if;
  execute code;
end
$fix$;

select public.refresh_database_menus();

select count(*) as filter_lists from public.db_saved_menus;
