-- Pruebas de agendar desde el panel y cambiar la hora de una cita (patrón AAA). Todo se deshace al final.
-- Si todas pasan, el mensaje final es "RESULTADO: n pruebas OK".
do $$
declare
  admin uuid := gen_random_uuid();
  b1 uuid := gen_random_uuid();
  b2 uuid := gen_random_uuid();
  rec uuid := gen_random_uuid();
  tz text := 'America/La_Paz';
  d date := (now() at time zone 'America/La_Paz')::date + 1;
  corte uuid; a1 uuid; a2 uuid; a3 uuid; cl uuid; n int; ok int := 0; r jsonb; x record;
  tel text := '5917' || lpad((floor(random() * 10000000))::int::text, 7, '0');
begin
  -- ===== Preparación =====
  perform set_config('app.bypass_guard', 'on', true);
  insert into auth.users (id, email, raw_user_meta_data, instance_id, aud, role) values
    (admin, 'adm-ag@test.bo', '{"full_name":"Admin Agenda"}', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'),
    (b1, 'b1-ag@test.bo', '{"full_name":"Barbero Uno"}', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'),
    (b2, 'b2-ag@test.bo', '{"full_name":"Barbero Dos"}', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'),
    (rec, 'rec-ag@test.bo', '{"full_name":"Recepción Agenda"}', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated');
  update profiles set role = 'admin', is_barber = false where id = admin;
  update profiles set role = 'barber', is_barber = true where id in (b1, b2);
  update profiles set role = 'receptionist', is_barber = false where id = rec;
  perform set_config('app.bypass_guard', 'off', true);
  update shop_settings set buffer_minutes = 5, slot_step_minutes = 15, min_notice_minutes = 0, cancel_limit_minutes = 60, max_days_ahead = 30 where id = 1;
  insert into working_hours (barber_id, weekday, start_time, end_time) values
    (b1, extract(dow from d)::int, '09:00', '12:00'), (b2, extract(dow from d)::int, '09:00', '12:00');
  insert into services (name, base_price, base_minutes) values ('TEST Corte Agenda', 30, 30) returning id into corte;

  -- ===== 1. Recepción agenda a un cliente nuevo que llamó =====
  perform set_config('request.jwt.claims', json_build_object('sub', rec, 'role', 'authenticated')::text, true);
  a1 := staff_book(b1, (d + time '09:00') at time zone tz, array[corte], 'Juan Llamada', tel);
  select * into x from appointments where id = a1;
  assert x.status = 'confirmed' and x.source = 'reservation' and x.created_by = rec and x.staff_notified_at is null,
    '1: la cita agendada por recepción no quedó confirmada o no se avisará al barbero';
  assert (select phone from clients where id = x.client_id) = tel, '1: el cliente no quedó con su celular';
  ok := ok + 1;

  -- ===== 2. No se puede agendar encima de otra cita, fuera de horario ni fuera de la grilla =====
  begin perform staff_book(b1, (d + time '09:00') at time zone tz, array[corte], 'Otro', '59170000002'); n := 0; exception when others then n := 1; end;
  assert n = 1, '2: agendó dos citas en el mismo horario';
  begin perform staff_book(b1, (d + time '13:00') at time zone tz, array[corte], 'Otro', '59170000002'); n := 0; exception when others then n := 1; end;
  assert n = 1, '2: agendó fuera del horario';
  begin perform staff_book(b1, (d + time '10:07') at time zone tz, array[corte], 'Otro', '59170000002'); n := 0; exception when others then n := 1; end;
  assert n = 1, '2: agendó fuera de la grilla de 15 minutos';
  ok := ok + 1;

  -- ===== 3. Un barbero se agenda a sí mismo, pero no a otro =====
  perform set_config('request.jwt.claims', json_build_object('sub', b1, 'role', 'authenticated')::text, true);
  a2 := staff_book(b1, (d + time '10:00') at time zone tz, array[corte], null, null, (select client_id from appointments where id = a1));
  assert (select staff_notified_at is not null from appointments where id = a2), '3: le avisaría al barbero de su propia cita';
  begin perform staff_book(b2, (d + time '10:00') at time zone tz, array[corte], 'Otro', '59170000002'); n := 0; exception when others then n := 1; end;
  assert n = 1, '3: un barbero agendó en la agenda de otro';
  ok := ok + 1;

  -- ===== 4. Un visitante sin cuenta no puede agendar desde el panel =====
  perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
  execute 'set local role anon';
  begin perform staff_book(b1, (d + time '11:00') at time zone tz, array[corte], 'Intruso', '59170000003'); n := 0; exception when others then n := 1; end;
  execute 'reset role';
  assert n = 1, '4: un anónimo agendó desde el panel';
  ok := ok + 1;

  -- ===== 5. El cliente cambia la hora con su celular; con otro celular no =====
  perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
  execute 'set local role anon';
  assert (select count(*) from slots_for_move(a1, d, null, tel)) > 0, '5: el cliente no ve horarios para mover';
  assert (select count(*) from slots_for_move(a1, d, null, '59170000999')) = 0, '5: un extraño vio horarios de una reserva ajena';
  begin perform reschedule_booking(a1, (d + time '11:00') at time zone tz, '59170000999'); n := 0; exception when others then n := 1; end;
  assert n = 1, '5: un extraño movió la cita';
  perform reschedule_booking(a1, (d + time '11:00') at time zone tz, tel);
  execute 'reset role';
  select * into x from appointments where id = a1;
  assert x.starts_at = (d + time '11:00') at time zone tz and x.previous_starts_at = (d + time '09:00') at time zone tz
     and x.rescheduled_at is not null and x.client_reminded_at is null and x.reschedule_notified_at is null,
    '5: la cita no quedó movida con su historial y avisos pendientes';
  ok := ok + 1;

  -- ===== 6. Mover a una hora que se cruza con la misma cita sí se puede (no choca consigo misma) =====
  perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
  perform reschedule_booking(a1, (d + time '11:15') at time zone tz, tel);
  assert (select starts_at from appointments where id = a1) = (d + time '11:15') at time zone tz, '6: no pudo correr la cita 15 minutos';
  -- …pero no encima de otra cita
  begin perform reschedule_booking(a1, (d + time '10:00') at time zone tz, tel); n := 0; exception when others then n := 1; end;
  assert n = 1, '6: movió la cita encima de otra';
  -- El cliente no puede cambiar de barbero
  begin perform reschedule_booking(a1, (d + time '09:00') at time zone tz, tel, b2); n := 0; exception when others then n := 1; end;
  assert n = 1, '6: el cliente cambió de barbero';
  ok := ok + 1;

  -- ===== 7. Recepción pasa la cita a otro barbero =====
  perform set_config('request.jwt.claims', json_build_object('sub', rec, 'role', 'authenticated')::text, true);
  perform reschedule_booking(a1, (d + time '09:00') at time zone tz, null, b2);
  select * into x from appointments where id = a1;
  assert x.barber_id = b2 and x.previous_barber_id = b1, '7: no pasó la cita al otro barbero';
  ok := ok + 1;

  -- ===== 8. Pasado el límite, el cliente ya no puede mover; recepción sí =====
  insert into appointments (client_id, barber_id, starts_at, ends_at, status, source)
  values ((select client_id from appointments where id = a1), b2, now() + interval '30 minutes', now() + interval '60 minutes', 'confirmed', 'reservation')
  returning id into a3;
  insert into appointment_items (appointment_id, service_id, name, price, minutes) values (a3, corte, 'TEST Corte Agenda', 30, 30);
  perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
  begin perform reschedule_booking(a3, (d + time '10:30') at time zone tz, tel); n := 0; exception when others then n := 1; end;
  assert n = 1, '8: el cliente movió una cita pasado el límite';
  assert not (get_booking(a3)->>'can_change')::boolean, '8: la reserva dice que todavía se puede cambiar';
  perform set_config('request.jwt.claims', json_build_object('sub', rec, 'role', 'authenticated')::text, true);
  perform reschedule_booking(a3, (d + time '10:30') at time zone tz);
  assert (select starts_at from appointments where id = a3) = (d + time '10:30') at time zone tz, '8: recepción no pudo mover la cita';
  ok := ok + 1;

  -- ===== 9. La reserva trae el barbero y si se puede cambiar =====
  r := get_booking(a1);
  assert r->>'barber_id' = b2::text and (r->>'can_change')::boolean and (r->>'rescheduled')::boolean, '9: a la reserva le faltan datos';
  ok := ok + 1;

  raise exception 'RESULTADO: % pruebas OK', ok;
end $$;
