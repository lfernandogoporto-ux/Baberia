-- Agendar desde el panel (recepción y barberos) y cambiar la hora de una cita (equipo y cliente).
-- Ambas usan las mismas reglas que la reserva del cliente: horario, días libres, anticipación,
-- pausa entre citas y la grilla de horarios.

alter table public.appointments
  add column if not exists rescheduled_at timestamptz,
  add column if not exists reschedule_notified_at timestamptz,
  add column if not exists previous_starts_at timestamptz,
  add column if not exists previous_barber_id uuid references public.profiles(id);
create index if not exists appointments_previous_barber_idx on public.appointments (previous_barber_id);

-- ¿El horario está libre, sin contar una cita (la que se está moviendo)?
create or replace function public.slot_is_free_except(p_barber uuid, p_start timestamptz, p_end timestamptz, p_except uuid)
returns boolean language sql stable security definer set search_path = public as $$
  with b as (select make_interval(mins => buffer_minutes) as buf from shop_settings where id = 1)
  select not exists (
    select 1 from appointments a, b
    where a.barber_id = p_barber
      and a.id is distinct from p_except
      and (a.status in ('pending','confirmed','in_progress')
           or (a.status = 'held' and a.hold_expires_at > now()))
      and a.starts_at < p_end + b.buf
      and (case when a.status = 'in_progress' then greatest(a.ends_at, now()) else a.ends_at end) + b.buf > p_start
  ) and not exists (
    select 1 from time_off t where t.barber_id = p_barber and t.starts_at < p_end and t.ends_at > p_start
  )
$$;

-- ¿Se puede reservar a esa hora? Mismas reglas que get_available_slots, para un solo horario
create or replace function public.is_bookable(p_barber uuid, p_start timestamptz, p_minutes int, p_except uuid default null)
returns boolean language plpgsql stable security definer set search_path = public as $$
declare
  s public.shop_settings;
  d date;
  wh record;
  t0 timestamptz;
begin
  select * into s from shop_settings where id = 1;
  if p_minutes is null or p_minutes <= 0 then return false; end if;
  if not exists (select 1 from profiles where id = p_barber and active and is_barber) then return false; end if;
  d := (p_start at time zone s.timezone)::date;
  if d < (now() at time zone s.timezone)::date or d > (now() at time zone s.timezone)::date + s.max_days_ahead then return false; end if;
  if p_start < now() + make_interval(mins => s.min_notice_minutes) then return false; end if;
  for wh in select start_time, end_time from working_hours where barber_id = p_barber and weekday = extract(dow from d)::int loop
    t0 := (d + wh.start_time) at time zone s.timezone;
    if p_start >= t0
       and p_start + make_interval(mins => p_minutes) <= (d + wh.end_time) at time zone s.timezone
       and (extract(epoch from (p_start - t0))::int % (s.slot_step_minutes * 60)) = 0
       and public.slot_is_free_except(p_barber, p_start, p_start + make_interval(mins => p_minutes), p_except) then
      return true;
    end if;
  end loop;
  return false;
end $$;

-- Horarios libres para mover una cita (no cuenta la propia cita como ocupada)
create or replace function public.slots_for_move(p_appointment uuid, p_date date, p_barber uuid default null, p_phone text default null)
returns table(slot_start timestamptz) language plpgsql stable security definer set search_path = public as $$
declare
  s public.shop_settings;
  v_a public.appointments;
  v_barber uuid;
  v_minutes int;
  wh record;
  t timestamptz;
begin
  select * into s from shop_settings where id = 1;
  select * into v_a from appointments where id = p_appointment;
  if not found then return; end if;
  if not (public.is_front_desk() or (public.is_staff() and v_a.barber_id = auth.uid()) or public.owns_booking(p_appointment, p_phone)) then return; end if;
  v_barber := coalesce(p_barber, v_a.barber_id);
  if v_barber = v_a.barber_id then
    select coalesce(sum(minutes), 0) into v_minutes from appointment_items where appointment_id = p_appointment;
  else
    select coalesce(sum(public.effective_minutes(v_barber, i.service_id)), 0) into v_minutes from appointment_items i where i.appointment_id = p_appointment;
  end if;
  if v_minutes <= 0 then return; end if;
  for wh in select start_time, end_time from working_hours where barber_id = v_barber and weekday = extract(dow from p_date)::int order by start_time loop
    t := (p_date + wh.start_time) at time zone s.timezone;
    while t + make_interval(mins => v_minutes) <= (p_date + wh.end_time) at time zone s.timezone loop
      if public.is_bookable(v_barber, t, v_minutes, p_appointment) then slot_start := t; return next; end if;
      t := t + make_interval(mins => s.slot_step_minutes);
    end loop;
  end loop;
end $$;

-- ===== A. Agendar desde el panel =====
create or replace function public.staff_book(p_barber uuid, p_start timestamptz, p_service_ids uuid[],
  p_name text default null, p_phone text default null, p_client uuid default null, p_notes text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_minutes int; v_n int; v_id uuid; v_client uuid := p_client;
  ph text := regexp_replace(coalesce(p_phone, ''), '\D', '', 'g');
begin
  if not (public.is_front_desk() or (public.is_staff() and p_barber = auth.uid())) then
    raise exception 'Solo recepción, administración o el propio barbero pueden agendar';
  end if;
  perform pg_advisory_xact_lock(hashtext(p_barber::text));

  select count(*), coalesce(sum(public.effective_minutes(p_barber, sv.id)), 0) into v_n, v_minutes
  from services sv left join barber_services bs on bs.barber_id = p_barber and bs.service_id = sv.id
  where sv.id = any(p_service_ids) and sv.active and coalesce(bs.enabled, true);
  if v_n = 0 or v_n <> (select count(distinct x) from unnest(p_service_ids) x) then raise exception 'Servicios inválidos'; end if;
  if not public.is_bookable(p_barber, p_start, v_minutes) then raise exception 'Ese horario ya no está disponible'; end if;

  if v_client is not null then
    if not exists (select 1 from clients where id = v_client) then raise exception 'Cliente no encontrado'; end if;
  else
    if length(trim(coalesce(p_name, ''))) < 2 then raise exception 'Escribe el nombre del cliente'; end if;
    if length(ph) < 7 then raise exception 'Escribe un celular válido'; end if;
    if length(ph) = 8 then ph := '591' || ph; end if;
    insert into clients (full_name, phone) values (trim(p_name), ph)
    on conflict (phone) do update set phone = excluded.phone
    returning id into v_client;
  end if;

  insert into appointments (barber_id, client_id, starts_at, ends_at, status, source, created_by, notes, staff_notified_at)
  values (p_barber, v_client, p_start, p_start + make_interval(mins => v_minutes), 'confirmed', 'reservation', auth.uid(),
          nullif(left(trim(coalesce(p_notes, '')), 300), ''),
          case when p_barber = auth.uid() then now() end) -- si se agenda a sí mismo, no hace falta avisarle
  returning id into v_id;
  insert into appointment_items (appointment_id, service_id, name, price, minutes)
  select v_id, sv.id, sv.name, public.effective_price(p_barber, sv.id), public.effective_minutes(p_barber, sv.id)
  from services sv where sv.id = any(p_service_ids);
  return v_id;
end $$;

-- ===== B. Cambiar la hora (y, para el equipo, también el barbero) =====
create or replace function public.reschedule_booking(p_appointment uuid, p_new_start timestamptz, p_phone text default null, p_barber uuid default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  s public.shop_settings;
  v_a public.appointments;
  v_staff boolean;
  v_barber uuid;
  v_minutes int;
begin
  select * into s from shop_settings where id = 1;
  select * into v_a from appointments where id = p_appointment for update;
  if not found then raise exception 'No encontramos esa reserva'; end if;
  v_staff := public.is_front_desk() or (public.is_staff() and v_a.barber_id = auth.uid() and coalesce(p_barber, v_a.barber_id) = auth.uid());
  if not v_staff then
    if not public.owns_booking(p_appointment, p_phone) then raise exception 'No encontramos esa reserva con ese celular'; end if;
    if p_barber is not null and p_barber <> v_a.barber_id then raise exception 'Para cambiar de barbero, escribe a la barbería'; end if;
    if v_a.starts_at - make_interval(mins => s.cancel_limit_minutes) < now() then
      raise exception 'Ya no se puede cambiar desde la app. Llama a la barbería.';
    end if;
  end if;
  if v_a.status not in ('pending', 'confirmed') then raise exception 'Esta cita ya no se puede mover'; end if;

  v_barber := coalesce(p_barber, v_a.barber_id);
  perform pg_advisory_xact_lock(hashtext(v_barber::text));
  if v_barber <> v_a.barber_id then
    if exists (select 1 from appointment_items i left join barber_services bs on bs.barber_id = v_barber and bs.service_id = i.service_id
               where i.appointment_id = p_appointment and (i.service_id is null or coalesce(bs.enabled, true) = false)) then
      raise exception 'Ese barbero no hace alguno de estos servicios';
    end if;
    select coalesce(sum(public.effective_minutes(v_barber, i.service_id)), 0) into v_minutes from appointment_items i where i.appointment_id = p_appointment;
  else
    select coalesce(sum(minutes), 0) into v_minutes from appointment_items where appointment_id = p_appointment;
  end if;
  if not public.is_bookable(v_barber, p_new_start, v_minutes, p_appointment) then raise exception 'Ese horario ya no está disponible'; end if;

  update appointments set
    previous_starts_at = v_a.starts_at, previous_barber_id = v_a.barber_id,
    barber_id = v_barber, starts_at = p_new_start, ends_at = p_new_start + make_interval(mins => v_minutes),
    client_reminded_at = null, staff_reminded_at = null, reminder_sent_at = null,
    rescheduled_at = now(),
    reschedule_notified_at = case when v_barber = auth.uid() then now() end
  where id = p_appointment;
  -- Con otro barbero, se usan su precio y su tiempo para esos servicios
  if v_barber <> v_a.barber_id then
    update appointment_items i set price = public.effective_price(v_barber, i.service_id), minutes = public.effective_minutes(v_barber, i.service_id)
    where i.appointment_id = p_appointment;
  end if;
end $$;

-- La reserva del cliente ahora incluye barbero, duración y si se puede mover
create or replace function public.get_booking(p_appointment uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', a.id, 'status', a.status, 'starts_at', a.starts_at, 'ends_at', a.ends_at,
    'total_price', a.total_price, 'hold_expires_at', a.hold_expires_at,
    'barber', p.full_name, 'barber_id', a.barber_id,
    'services', coalesce((select jsonb_agg(jsonb_build_object('name', i.name, 'price', i.price, 'minutes', i.minutes))
                          from appointment_items i where i.appointment_id = a.id), '[]'::jsonb),
    'stars', (select stars from ratings r where r.appointment_id = a.id),
    'card_token', case when (select loyalty_enabled from shop_settings where id = 1) then c.card_token end,
    'mine', auth.uid() is not null and c.user_id = auth.uid(),
    'linked', c.user_id is not null,
    'can_change', a.status in ('pending', 'confirmed')
      and a.starts_at - make_interval(mins => (select cancel_limit_minutes from shop_settings where id = 1)) > now(),
    'rescheduled', a.rescheduled_at is not null)
  from appointments a join profiles p on p.id = a.barber_id left join clients c on c.id = a.client_id
  where a.id = p_appointment
$$;

revoke execute on function public.slot_is_free_except(uuid, timestamptz, timestamptz, uuid) from public, anon, authenticated;
revoke execute on function public.is_bookable(uuid, timestamptz, int, uuid) from public, anon, authenticated;
revoke execute on function public.staff_book(uuid, timestamptz, uuid[], text, text, uuid, text) from public, anon;
revoke execute on function public.slots_for_move(uuid, date, uuid, text) from public;
revoke execute on function public.reschedule_booking(uuid, timestamptz, text, uuid) from public;
grant execute on function public.staff_book(uuid, timestamptz, uuid[], text, text, uuid, text) to authenticated;
grant execute on function public.slots_for_move(uuid, date, uuid, text) to anon, authenticated;
grant execute on function public.reschedule_booking(uuid, timestamptz, text, uuid) to anon, authenticated;
