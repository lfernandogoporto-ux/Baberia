-- Pruebas del control de asistencia (patrón AAA: preparar, actuar, comprobar).
-- Igual que database.test.sql: al final lanza una excepción y TODO se deshace, no queda ningún dato.
-- Si todas pasan, el mensaje final es "RESULTADO: n pruebas OK".
do $$
declare
  admin uuid := gen_random_uuid();
  b1 uuid := gen_random_uuid();
  b2 uuid := gen_random_uuid();
  rec uuid := gen_random_uuid();
  tz text := 'America/La_Paz';
  hoy date := (now() at time zone 'America/La_Paz')::date;
  ayer date := (now() at time zone 'America/La_Paz')::date - 1;
  antier date := (now() at time zone 'America/La_Paz')::date - 2;
  r jsonb; k jsonb; n int; ok int := 0; id1 uuid; x record;
begin
  -- ===== Preparación =====
  perform set_config('app.bypass_guard', 'on', true);
  insert into auth.users (id, email, raw_user_meta_data, instance_id, aud, role) values
    (admin, 'adm-asis@test.bo', '{"full_name":"Admin Asistencia"}', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'),
    (b1, 'b1-asis@test.bo', '{"full_name":"Barbero Puntual"}', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'),
    (b2, 'b2-asis@test.bo', '{"full_name":"Barbero Ausente"}', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'),
    (rec, 'rec-asis@test.bo', '{"full_name":"Recepción Asistencia"}', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated');
  update profiles set role = 'admin', is_barber = true where id = admin;
  update profiles set role = 'barber', is_barber = true where id in (b1, b2);
  update profiles set role = 'receptionist', is_barber = false where id = rec;
  perform set_config('app.bypass_guard', 'off', true);
  update shop_settings set attendance_enabled = true, latitude = -17.3935, longitude = -66.1570, checkin_radius_m = 100,
    attendance_mode = 'gps', attendance_require_gps = true, attendance_grace_minutes = 10 where id = 1;
  insert into working_hours (barber_id, weekday, start_time, end_time) values
    (b1, extract(dow from ayer)::int, '09:00', '17:00'),
    (b2, extract(dow from ayer)::int, '09:00', '17:00'),
    (b1, extract(dow from antier)::int, '09:00', '17:00');

  -- ===== 1. GPS: lejos no marca, cerca sí, y no deja marcar dos veces seguidas =====
  perform set_config('request.jwt.claims', json_build_object('sub', b1, 'role', 'authenticated')::text, true);
  begin perform attendance_mark(null, -17.45, -66.20); n := 0; exception when others then n := 1; end;
  assert n = 1, '1: marcó lejos del local';
  r := attendance_mark(null, -17.3936, -66.1571);
  assert r->>'action' = 'in' and r->>'method' = 'gps', '1: no marcó la llegada por GPS';
  begin perform attendance_mark(null, -17.3936, -66.1571); n := 0;
  exception when others then n := case when sqlerrm like '%hace un momento%' then 1 else 2 end; end;
  assert n = 1, format('1: dejó marcar dos veces seguidas (resultado %s)', n);
  ok := ok + 1;

  -- ===== 2. La pantalla del local recibe el código solo con su llave; las llaves no se pueden leer =====
  perform set_config('request.jwt.claims', json_build_object('sub', admin, 'role', 'authenticated')::text, true);
  update shop_settings set attendance_mode = 'qr_screen', attendance_require_gps = false where id = 1;
  k := attendance_admin_keys();
  perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
  execute 'set local role anon';
  r := attendance_screen_code(k->>'screen_key');
  assert r->>'active' = 'true' and r->>'code' like 's%', '2: la pantalla emparejada no recibió el código';
  begin perform attendance_screen_code('llave-falsa'); n := 0; exception when others then n := 1; end;
  assert n = 1, '2: una pantalla con llave falsa recibió el código';
  begin perform count(*) from attendance_keys; n := 0; exception when others then n := 1; end;
  assert n = 1, '2: un anónimo pudo leer las llaves';
  execute 'reset role';
  ok := ok + 1;

  -- ===== 3. Celular: recepción puede mostrar el código; un barbero no =====
  perform set_config('request.jwt.claims', json_build_object('sub', rec, 'role', 'authenticated')::text, true);
  assert attendance_screen_code(null)->>'active' = 'true', '3: recepción no pudo mostrar el código';
  perform set_config('request.jwt.claims', json_build_object('sub', b2, 'role', 'authenticated')::text, true);
  begin perform attendance_screen_code(null); n := 0; exception when others then n := 1; end;
  assert n = 1, '3: un barbero pudo generar el código sin la pantalla';
  ok := ok + 1;

  -- ===== 4. QR de pantalla: sin código, inválido o vencido no; el vigente sí; la función vieja no lo salta =====
  begin perform attendance_mark(null); n := 0; exception when others then n := 1; end;
  assert n = 1, '4: marcó sin código';
  begin perform attendance_mark('s1.abcdef'); n := 0; exception when others then n := 1; end;
  assert n = 1, '4: aceptó un código inventado';
  begin perform attendance_mark(attendance_code_for(attendance_window() - 2)); n := 0; exception when others then n := 1; end;
  assert n = 1, '4: aceptó un código vencido';
  begin perform check_in_out(-17.3936, -66.1571); n := 0; exception when others then n := 1; end;
  assert n = 1, '4: la función vieja saltó el QR';
  r := attendance_mark(attendance_code_for(attendance_window()));
  assert r->>'action' = 'in' and r->>'method' = 'qr_screen', '4: no marcó con el código vigente';
  ok := ok + 1;

  -- ===== 5. QR impreso: exige GPS y deja de valer al cambiarlo =====
  perform set_config('request.jwt.claims', json_build_object('sub', admin, 'role', 'authenticated')::text, true);
  update shop_settings set attendance_mode = 'qr_print' where id = 1;
  k := attendance_admin_keys();
  perform set_config('request.jwt.claims', json_build_object('sub', rec, 'role', 'authenticated')::text, true);
  begin perform attendance_mark(k->>'print_code'); n := 0; exception when others then n := 1; end;
  assert n = 1, '5: el QR impreso marcó sin ubicación';
  assert (attendance_mark(k->>'print_code', -17.3936, -66.1571))->>'method' = 'qr_print', '5: el QR impreso no marcó';
  perform set_config('request.jwt.claims', json_build_object('sub', admin, 'role', 'authenticated')::text, true);
  perform attendance_rotate('print');
  begin perform attendance_mark(k->>'print_code', -17.3936, -66.1571); n := 0; exception when others then n := 1; end;
  assert n = 1, '5: el QR impreso viejo siguió valiendo';
  ok := ok + 1;

  -- ===== 6. Solo el administrador ve las llaves, las cambia y corrige =====
  perform set_config('request.jwt.claims', json_build_object('sub', b1, 'role', 'authenticated')::text, true);
  begin perform attendance_admin_keys(); n := 0; exception when others then n := 1; end;
  assert n = 1, '6: un barbero vio las llaves';
  begin perform attendance_rotate('screen'); n := 0; exception when others then n := 1; end;
  assert n = 1, '6: un barbero cambió las llaves';
  begin perform attendance_add(b1, now() - interval '2 hours', now() - interval '1 hour', 'me lo pongo yo'); n := 0; exception when others then n := 1; end;
  assert n = 1, '6: un barbero se agregó asistencia';
  ok := ok + 1;

  -- ===== 7. Salida olvidada: se cierra sola a la hora de salida de su horario =====
  insert into attendance (staff_id, check_in_at) values (b1, (antier + time '09:05') at time zone tz) returning id into id1;
  perform count(*) from attendance_report(antier, hoy);
  assert (select auto_closed and check_out_at = (antier + time '17:00') at time zone tz from attendance where id = id1),
    '7: la salida olvidada no se cerró a la hora de salida';
  ok := ok + 1;

  -- ===== 8. Reporte: tarde, falta y a tiempo (con tolerancia de 10 min) =====
  insert into attendance (staff_id, check_in_at, check_out_at) values (b1, (ayer + time '09:25') at time zone tz, (ayer + time '17:00') at time zone tz);
  perform set_config('request.jwt.claims', json_build_object('sub', admin, 'role', 'authenticated')::text, true);
  select * into x from attendance_report(ayer, ayer) where staff_id = b1;
  assert x.status = 'tarde' and x.late_minutes = 25 and x.worked_minutes = 455,
    format('8: atraso mal calculado (%s, %s min tarde, %s min trabajados)', x.status, x.late_minutes, x.worked_minutes);
  select * into x from attendance_report(ayer, ayer) where staff_id = b2;
  assert x.status = 'falta', format('8: no marcó la falta (%s)', x.status);
  select * into x from attendance_report(antier, antier) where staff_id = b1;
  assert x.status = 'a_tiempo' and x.late_minutes = 0 and x.auto_closed, format('8: 5 min de atraso no está dentro de la tolerancia (%s)', x.status);
  ok := ok + 1;

  -- ===== 9. Con permiso registrado no es falta =====
  insert into time_off (barber_id, starts_at, ends_at) values (b2, ayer::timestamp at time zone tz, (ayer + 1)::timestamp at time zone tz);
  select * into x from attendance_report(ayer, ayer) where staff_id = b2;
  assert x.status = 'permiso', format('9: el permiso contó como falta (%s)', x.status);
  ok := ok + 1;

  -- ===== 10. Correcciones: nota obligatoria y queda quién corrigió =====
  begin perform attendance_fix(id1, (antier + time '08:55') at time zone tz, (antier + time '16:00') at time zone tz, ''); n := 0;
  exception when others then n := 1; end;
  assert n = 1, '10: corrigió sin nota';
  perform attendance_fix(id1, (antier + time '08:55') at time zone tz, (antier + time '16:00') at time zone tz, 'Se olvidó marcar la salida');
  assert (select edited_by = admin and not auto_closed and note is not null from attendance where id = id1), '10: la corrección no quedó registrada';
  id1 := attendance_add(b2, (antier + time '10:00') at time zone tz, (antier + time '12:00') at time zone tz, 'Celular sin batería');
  assert (select method = 'manual' and edited_by = admin from attendance where id = id1), '10: la marca manual no quedó como manual';
  ok := ok + 1;

  -- ===== 11. RLS: un barbero solo ve sus marcas y su propio reporte =====
  perform set_config('request.jwt.claims', json_build_object('sub', b2, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  assert (select count(*) from attendance where staff_id = b1) = 0, '11: un barbero vio las marcas de otro';
  assert (select count(*) from attendance_report(antier, hoy) where staff_id = b1) = 0, '11: un barbero vio el reporte de otro';
  begin update attendance set check_in_at = now() where staff_id = b2; get diagnostics n = row_count; exception when others then n := -1; end;
  assert n <= 0, '11: un barbero editó su propia asistencia';
  execute 'reset role';
  ok := ok + 1;

  -- ===== 12. Conectar la TV con un código de 6 dígitos =====
  perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
  execute 'set local role anon';
  r := attendance_pair_start();
  assert length(r->>'code') = 6 and attendance_pair_poll(r->>'device_token')->>'status' = 'waiting', '12: la TV no quedó esperando';
  begin perform count(*) from attendance_pairings; n := 0; exception when others then n := 1; end;
  assert n = 1, '12: un anónimo pudo leer los emparejamientos';
  begin perform attendance_pair_confirm(r->>'code'); n := 0; exception when others then n := 1; end;
  assert n = 1, '12: un anónimo conectó una pantalla';
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object('sub', b1, 'role', 'authenticated')::text, true);
  begin perform attendance_pair_confirm(r->>'code'); n := 0; exception when others then n := 1; end;
  assert n = 1, '12: un barbero conectó una pantalla';
  perform set_config('request.jwt.claims', json_build_object('sub', admin, 'role', 'authenticated')::text, true);
  begin perform attendance_pair_confirm('000000x'); n := 0; exception when others then n := 1; end;
  assert n = 1 or r->>'code' = '000000', '12: aceptó un código que no existe';
  perform attendance_pair_confirm(r->>'code');
  k := attendance_admin_keys();
  assert attendance_pair_poll(r->>'device_token')->>'screen_key' = k->>'screen_key', '12: la TV no recibió su llave';
  assert attendance_pair_poll(r->>'device_token')->>'status' = 'expired', '12: el código se pudo usar dos veces';
  -- Desconectar las pantallas deja sin servicio a la llave vieja
  perform attendance_rotate('screen');
  perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
  execute 'set local role anon';
  begin perform attendance_screen_code(k->>'screen_key'); n := 0; exception when others then n := 1; end;
  execute 'reset role';
  assert n = 1, '12: una pantalla desconectada siguió recibiendo códigos';
  ok := ok + 1;

  raise exception 'RESULTADO: % pruebas OK', ok;
end $$;
