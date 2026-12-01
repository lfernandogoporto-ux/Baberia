-- Guardar el horario de un barbero en una sola operación: o se guarda completo o no cambia nada.
-- (Antes se borraba y después se insertaba; si se cortaba internet en medio, el barbero quedaba sin horario
--  y nadie podía reservarle.)
create or replace function public.set_working_hours(p_barber uuid, p_rows jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare
  r jsonb;
  n int := 0;
begin
  if not public.is_admin() then raise exception 'Solo el administrador puede cambiar horarios'; end if;
  if not exists (select 1 from profiles where id = p_barber and role <> 'client') then raise exception 'Esa persona no es del equipo'; end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 50 then raise exception 'Horario inválido'; end if;
  -- Validación: horas correctas y sin tramos que se crucen el mismo día
  for r in select * from jsonb_array_elements(p_rows) loop
    if (r->>'weekday')::int not between 0 and 6 then raise exception 'Día inválido'; end if;
    if (r->>'end')::time <= (r->>'start')::time then raise exception 'La hora de fin debe ser después del inicio'; end if;
  end loop;
  if exists (
    select 1 from jsonb_array_elements(p_rows) with ordinality a(x, i)
      join jsonb_array_elements(p_rows) with ordinality b(y, j) on a.i < b.j
     where (a.x->>'weekday') = (b.y->>'weekday')
       and (a.x->>'start')::time < (b.y->>'end')::time and (b.y->>'start')::time < (a.x->>'end')::time) then
    raise exception 'Hay tramos que se cruzan el mismo día';
  end if;
  delete from working_hours where barber_id = p_barber;
  insert into working_hours (barber_id, weekday, start_time, end_time)
  select p_barber, (x->>'weekday')::int, (x->>'start')::time, (x->>'end')::time from jsonb_array_elements(p_rows) x;
  get diagnostics n = row_count;
  return n;
end $$;
revoke execute on function public.set_working_hours(uuid, jsonb) from public, anon;
grant execute on function public.set_working_hours(uuid, jsonb) to authenticated;
