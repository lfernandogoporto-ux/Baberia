-- Refuerzo de seguridad (defensa en profundidad). La app ya era segura por RLS; esto cierra una segunda capa.

-- 1. Un visitante sin cuenta nunca escribe directo en las tablas: todo lo que hace (reservar, fila,
--    comprobantes, calificar) pasa por funciones que validan. Se le quita el permiso de escribir.
revoke insert, update, delete, truncate, references, trigger on all tables in schema public from anon;
alter default privileges in schema public revoke insert, update, delete, truncate, references, trigger on tables from anon;

-- 2. Tablas con secretos: nadie las toca desde la API; solo las funciones del servidor
revoke all on public.app_secrets, public.attendance_keys, public.attendance_pairings from anon, authenticated;

-- 3. Clientes: el equipo los ve y edita, pero borrar es solo del administrador
drop policy if exists "clients_staff_all" on public.clients;
create policy "clients_staff_read" on public.clients for select using (public.is_staff());
create policy "clients_staff_insert" on public.clients for insert with check (public.is_staff());
create policy "clients_staff_update" on public.clients for update using (public.is_staff()) with check (public.is_staff());
create policy "clients_admin_delete" on public.clients for delete using (public.is_admin());

-- 4. Pagos: un barbero no puede cambiar el monto ni la forma de pago, ni tocar un pago ya revisado.
--    (Administración y recepción sí, para corregir errores.)
create or replace function public.guard_payment_update() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if coalesce(current_setting('app.bypass_guard', true), '') = 'on' then return new; end if;
  if auth.uid() is null or public.is_front_desk() then return new; end if;
  if new.amount is distinct from old.amount or new.method is distinct from old.method
     or new.appointment_id is distinct from old.appointment_id then
    raise exception 'Solo administración o recepción puede cambiar el monto o la forma de pago';
  end if;
  if old.status in ('confirmed', 'rejected') then
    raise exception 'Este pago ya fue revisado. Pide a administración que lo corrija.';
  end if;
  return new;
end $$;
revoke execute on function public.guard_payment_update() from public, anon, authenticated;
drop trigger if exists guard_payment_update on public.payments;
create trigger guard_payment_update before update on public.payments
  for each row execute function public.guard_payment_update();

-- 5. Índices para las dos llaves nuevas de asistencia (aviso de rendimiento de Supabase)
create index if not exists attendance_edited_by_idx on public.attendance (edited_by);
create index if not exists attendance_pairings_approved_by_idx on public.attendance_pairings (approved_by);
