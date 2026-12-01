-- Pruebas del refuerzo de seguridad y de los avisos push (patrón AAA). Todo se deshace al final.
-- Si todas pasan, el mensaje final es "RESULTADO: n pruebas OK".
do $$
declare
  admin uuid := gen_random_uuid();
  b1 uuid := gen_random_uuid();
  rec uuid := gen_random_uuid();
  cl uuid; a1 uuid; a2 uuid; pay uuid; ok int := 0; n int; r jsonb;
  ep text := 'https://push.example.com/send/' || gen_random_uuid();
begin
  -- ===== Preparación =====
  perform set_config('app.bypass_guard', 'on', true);
  insert into auth.users (id, email, raw_user_meta_data, instance_id, aud, role) values
    (admin, 'adm-seg@test.bo', '{"full_name":"Admin Seg"}', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'),
    (b1, 'b1-seg@test.bo', '{"full_name":"Barbero Seg"}', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'),
    (rec, 'rec-seg@test.bo', '{"full_name":"Recepción Seg"}', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated');
  update profiles set role = 'admin', is_barber = true where id = admin;
  update profiles set role = 'barber', is_barber = true where id = b1;
  update profiles set role = 'receptionist', is_barber = false where id = rec;
  perform set_config('app.bypass_guard', 'off', true);
  insert into clients (full_name, phone) values ('Cliente Seguridad', '59179999001') returning id into cl;
  insert into appointments (client_id, barber_id, starts_at, ends_at, status, source)
    values (cl, b1, now() + interval '2 days', now() + interval '2 days 30 minutes', 'confirmed', 'reservation') returning id into a1;
  insert into appointments (client_id, barber_id, starts_at, ends_at, status, source)
    values (cl, b1, now() + interval '3 days', now() + interval '3 days 30 minutes', 'confirmed', 'reservation') returning id into a2;
  insert into payments (appointment_id, amount, method, status) values (a1, 30, 'qr', 'to_verify') returning id into pay;

  -- ===== 1. Un visitante sin cuenta no puede escribir directo en ninguna tabla =====
  perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
  execute 'set local role anon';
  begin insert into services (name, base_price, base_minutes) values ('Hackeo', 1, 5); n := 0; exception when insufficient_privilege then n := 1; end;
  assert n = 1, '1: un anónimo insertó un servicio';
  begin update shop_settings set name = 'Hackeada' where id = 1; n := 0; exception when insufficient_privilege then n := 1; end;
  assert n = 1, '1: un anónimo cambió el nombre del local';
  begin delete from appointments; n := 0; exception when insufficient_privilege then n := 1; end;
  assert n = 1, '1: un anónimo pudo intentar borrar citas';
  begin perform count(*) from app_secrets; n := 0; exception when insufficient_privilege then n := 1; end;
  assert n = 1, '1: un anónimo leyó los secretos';
  -- …pero sigue pudiendo ver lo público
  assert (select count(*) from services) >= 0, '1: el anónimo perdió la lectura de servicios';
  execute 'reset role';
  ok := ok + 1;

  -- ===== 2. Con sesión tampoco se leen los secretos =====
  perform set_config('request.jwt.claims', json_build_object('sub', admin, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  begin perform count(*) from app_secrets; n := 0; exception when insufficient_privilege then n := 1; end;
  assert n = 1, '2: un usuario con sesión leyó los secretos';
  begin perform count(*) from push_booking_links; n := 0; exception when insufficient_privilege then n := 1; end;
  assert n = 1, '2: un usuario leyó los enlaces de avisos';
  execute 'reset role';
  ok := ok + 1;

  -- ===== 3. Clientes: el barbero no borra; el administrador sí =====
  perform set_config('request.jwt.claims', json_build_object('sub', b1, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  delete from clients where phone = '59179999001';
  get diagnostics n = row_count;
  assert n = 0, '3: un barbero borró un cliente';
  update clients set notes = 'Prefiere degradado' where id = cl;
  get diagnostics n = row_count;
  assert n = 1, '3: el barbero ya no puede editar clientes';
  execute 'reset role';
  ok := ok + 1;

  -- ===== 4. Pagos: el barbero verifica un comprobante, pero no cambia montos ni pagos ya revisados =====
  perform set_config('request.jwt.claims', json_build_object('sub', b1, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  begin update payments set amount = 1 where id = pay; n := 0; exception when others then n := 1; end;
  assert n = 1, '4: un barbero cambió el monto de un pago';
  update payments set status = 'confirmed', verified_by = b1, verified_at = now() where id = pay;
  assert (select status from payments where id = pay) = 'confirmed', '4: el barbero no pudo confirmar el comprobante';
  begin update payments set status = 'rejected' where id = pay; n := 0; exception when others then n := 1; end;
  assert n = 1, '4: un barbero cambió un pago ya revisado';
  execute 'reset role';
  -- Recepción sí puede corregir
  perform set_config('request.jwt.claims', json_build_object('sub', rec, 'role', 'authenticated')::text, true);
  update payments set amount = 35 where id = pay;
  assert (select amount from payments where id = pay) = 35, '4: recepción no pudo corregir el monto';
  ok := ok + 1;

  -- ===== 5. Un mismo celular recibe avisos de varias reservas =====
  perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
  execute 'set local role anon';
  perform save_push_subscription(ep, 'clave-p256dh', 'clave-auth', a1);
  perform save_push_subscription(ep, 'clave-p256dh', 'clave-auth', a2);
  r := push_status(ep, a1);
  assert (r->>'device')::boolean and (r->>'booking')::boolean, '5: el celular no quedó ligado a la primera reserva';
  assert (push_status(ep, a2)->>'booking')::boolean, '5: el celular no quedó ligado a la segunda reserva';
  begin perform save_push_subscription('http://inseguro.com/x', 'a', 'b', a1); n := 0; exception when others then n := 1; end;
  assert n = 1, '5: aceptó una dirección de avisos insegura';
  begin perform save_push_subscription(ep, 'a', 'b', null); n := 0; exception when others then n := 1; end;
  assert n = 1, '5: un anónimo guardó avisos sin reserva';
  execute 'reset role';
  assert (select count(*) from push_booking_links where endpoint = ep) = 2 and (select count(*) from push_subscriptions where endpoint = ep) = 1,
    '5: no quedó un celular con dos reservas';
  ok := ok + 1;

  -- ===== 6. Con sesión, el celular queda ligado a la cuenta (barbero: sus citas) =====
  perform set_config('request.jwt.claims', json_build_object('sub', b1, 'role', 'authenticated')::text, true);
  perform save_push_subscription(ep || '-b1', 'k', 'a', null);
  assert (push_status(ep || '-b1', null)->>'account')::boolean, '6: el celular del barbero no quedó ligado a su cuenta';
  assert (select user_id from push_subscriptions where endpoint = ep || '-b1') = b1, '6: el celular quedó con otro dueño';
  ok := ok + 1;

  -- ===== 7. Las citas nuevas quedan pendientes de aviso; las existentes no se avisan de nuevo =====
  assert (select staff_notified_at is null and client_reminded_at is null and staff_reminded_at is null from appointments where id = a1),
    '7: una cita nueva no quedó pendiente de aviso';
  assert (select count(*) from shop_settings where id = 1 and staff_reminder_minutes = 15 and reminder_minutes between 5 and 1440) = 1,
    '7: faltan los tiempos de recordatorio';
  ok := ok + 1;

  -- ===== 8. Horario: se guarda completo o no cambia nada; solo el administrador =====
  perform set_config('request.jwt.claims', json_build_object('sub', admin, 'role', 'authenticated')::text, true);
  assert set_working_hours(b1, '[{"weekday":1,"start":"09:00","end":"13:00"},{"weekday":1,"start":"15:00","end":"19:00"},{"weekday":2,"start":"09:00","end":"19:00"}]'::jsonb) = 3,
    '8: no guardó los 3 tramos';
  begin perform set_working_hours(b1, '[{"weekday":1,"start":"09:00","end":"13:00"},{"weekday":1,"start":"12:00","end":"18:00"}]'::jsonb); n := 0;
  exception when others then n := 1; end;
  assert n = 1 and (select count(*) from working_hours where barber_id = b1) = 3, '8: un horario con cruces borró el anterior';
  perform set_config('request.jwt.claims', json_build_object('sub', b1, 'role', 'authenticated')::text, true);
  begin perform set_working_hours(b1, '[]'::jsonb); n := 0; exception when others then n := 1; end;
  assert n = 1 and (select count(*) from working_hours where barber_id = b1) = 3, '8: un barbero cambió su horario';
  ok := ok + 1;

  raise exception 'RESULTADO: % pruebas OK', ok;
end $$;
