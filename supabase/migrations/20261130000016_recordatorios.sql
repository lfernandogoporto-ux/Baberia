-- Recordatorios y avisos push, versión 2
--  · Tiempo distinto para el cliente (reminder_minutes, ya existía) y para el barbero (staff_reminder_minutes).
--  · Marcas separadas: el aviso del cliente y el del barbero salen cada uno a su hora.
--  · Un mismo celular puede recibir avisos de varias reservas (antes solo de la última).
--  · Al cliente con cuenta se le avisa de todas sus citas con activarlo una vez.
--  · Aviso al barbero de reservas nuevas y de cancelaciones.

alter table public.shop_settings
  add column if not exists staff_reminder_minutes int not null default 15 check (staff_reminder_minutes between 5 and 1440),
  add column if not exists notify_staff_bookings boolean not null default true;

alter table public.appointments
  add column if not exists client_reminded_at timestamptz,
  add column if not exists staff_reminded_at timestamptz,
  add column if not exists staff_notified_at timestamptz,
  add column if not exists cancel_notified_at timestamptz;

-- Lo que ya se avisó con el sistema anterior no se repite, y las citas viejas no llegan como "nuevas"
update public.appointments set client_reminded_at = reminder_sent_at, staff_reminded_at = reminder_sent_at
 where reminder_sent_at is not null and client_reminded_at is null;
update public.appointments set staff_notified_at = now() where staff_notified_at is null;
update public.appointments set cancel_notified_at = now() where status = 'cancelled' and cancel_notified_at is null;

-- Índice para que la función encuentre rápido lo pendiente
create index if not exists appointments_pending_notice_idx on public.appointments (starts_at)
  where client_reminded_at is null or staff_reminded_at is null or staff_notified_at is null;

-- Celular ↔ reservas (muchas por celular)
create table if not exists public.push_booking_links (
  endpoint text not null references public.push_subscriptions(endpoint) on delete cascade,
  appointment_id uuid not null references public.appointments(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (endpoint, appointment_id)
);
create index if not exists push_booking_links_appointment_idx on public.push_booking_links (appointment_id);
alter table public.push_booking_links enable row level security; -- sin políticas: solo funciones
revoke all on public.push_booking_links from anon, authenticated;
insert into public.push_booking_links (endpoint, appointment_id)
select endpoint, appointment_id from public.push_subscriptions where appointment_id is not null
on conflict do nothing;

-- Guarda el celular. Con sesión queda ligado a la cuenta (barbero: sus citas; cliente: todas sus reservas).
-- Con una reserva, además queda ligado a esa reserva (sirve también sin cuenta).
create or replace function public.save_push_subscription(p_endpoint text, p_p256dh text, p_auth text, p_appointment uuid default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_appointment is null and auth.uid() is null then raise exception 'Falta la reserva o la sesión'; end if;
  if coalesce(p_endpoint, '') !~ '^https://' or length(p_endpoint) > 1000 or length(coalesce(p_p256dh, '')) > 200 or length(coalesce(p_auth, '')) > 100 then
    raise exception 'Suscripción de avisos inválida';
  end if;
  if p_appointment is not null and not exists (select 1 from appointments where id = p_appointment and status in ('pending', 'confirmed')) then
    raise exception 'Reserva no encontrada';
  end if;
  insert into push_subscriptions (endpoint, p256dh, auth, user_id, appointment_id)
  values (p_endpoint, p_p256dh, p_auth, auth.uid(), p_appointment)
  on conflict (endpoint) do update set p256dh = excluded.p256dh, auth = excluded.auth,
    user_id = coalesce(excluded.user_id, push_subscriptions.user_id),
    appointment_id = coalesce(excluded.appointment_id, push_subscriptions.appointment_id);
  if p_appointment is not null then
    insert into push_booking_links (endpoint, appointment_id) values (p_endpoint, p_appointment) on conflict do nothing;
  end if;
end $$;
revoke execute on function public.save_push_subscription(text, text, text, uuid) from public;
grant execute on function public.save_push_subscription(text, text, text, uuid) to anon, authenticated;

-- ¿Este celular ya recibe avisos? (para no volver a pedirlo en la app)
create or replace function public.push_status(p_endpoint text, p_appointment uuid default null) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'device', exists (select 1 from push_subscriptions s where s.endpoint = p_endpoint),
    'account', auth.uid() is not null and exists (select 1 from push_subscriptions s where s.endpoint = p_endpoint and s.user_id = auth.uid()),
    'booking', p_appointment is not null and exists (select 1 from push_booking_links l where l.endpoint = p_endpoint and l.appointment_id = p_appointment))
$$;
revoke execute on function public.push_status(text, uuid) from public;
grant execute on function public.push_status(text, uuid) to anon, authenticated;
