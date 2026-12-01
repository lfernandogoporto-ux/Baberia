-- Control de asistencia del equipo
--  · Tres formas de marcar: QR que cambia cada 30 s (en la TV, una tablet o el celular del encargado),
--    QR impreso pegado en el local, o solo ubicación (GPS). El GPS puede exigirse además del QR.
--  · Puntualidad y faltas comparando con el horario de cada uno (con minutos de tolerancia).
--  · Salidas olvidadas: se cierran solas a la hora de salida del horario y quedan señaladas.
--  · Correcciones del administrador con nota obligatoria (queda quién y cuándo).

-- ===== Ajustes (públicos: no tienen nada secreto) =====
alter table public.shop_settings
  add column if not exists attendance_mode text not null default 'gps'
    check (attendance_mode in ('gps', 'qr_screen', 'qr_print')),
  add column if not exists attendance_require_gps boolean not null default true,
  add column if not exists attendance_grace_minutes int not null default 10
    check (attendance_grace_minutes between 0 and 120);

-- ===== Marcas: cómo se marcó y si alguien la corrigió =====
alter table public.attendance
  add column if not exists method text not null default 'gps' check (method in ('gps', 'qr_screen', 'qr_print', 'manual')),
  add column if not exists auto_closed boolean not null default false,
  add column if not exists edited_by uuid references public.profiles(id),
  add column if not exists edited_at timestamptz,
  add column if not exists note text;

-- Las correcciones solo por función (dejan nota y responsable), no editando la tabla directo
drop policy if exists "attendance_admin_fix" on public.attendance;

-- ===== Llaves secretas: nadie las lee directo, solo las funciones =====
create table if not exists public.attendance_keys (
  id int primary key default 1 check (id = 1),
  secret text not null default replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''),
  screen_key text not null default replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''),
  rotated_at timestamptz not null default now()
);
insert into public.attendance_keys (id) values (1) on conflict (id) do nothing;
alter table public.attendance_keys enable row level security; -- sin políticas: nadie la puede leer ni cambiar
revoke all on public.attendance_keys from anon, authenticated;

-- Ventana de 30 segundos y código de esa ventana
create or replace function public.attendance_window() returns bigint
language sql stable set search_path = public as $$ select floor(extract(epoch from now()) / 30)::bigint $$;

create or replace function public.attendance_code_for(p_window bigint) returns text
language sql stable security definer set search_path = public as $$
  select 's' || p_window::text || '.' || left(encode(sha256(convert_to(k.secret || ':' || p_window::text, 'UTF8')), 'hex'), 12)
  from attendance_keys k where k.id = 1
$$;

create or replace function public.attendance_print_code() returns text
language sql stable security definer set search_path = public as $$
  select 'p.' || left(encode(sha256(convert_to(k.secret || ':print', 'UTF8')), 'hex'), 16) from attendance_keys k where k.id = 1
$$;

-- Cierra las marcas que quedaron abiertas en días anteriores, a la hora de salida de su horario
create or replace function public.attendance_close_forgotten() returns int
language plpgsql security definer set search_path = public as $$
declare
  v_tz text := (select timezone from shop_settings where id = 1);
  n int;
begin
  update attendance a set
    auto_closed = true,
    check_out_at = least(now(), greatest(a.check_in_at, coalesce(
      (select ((a.check_in_at at time zone v_tz)::date + max(w.end_time)) at time zone v_tz
         from working_hours w
        where w.barber_id = a.staff_id and w.weekday = extract(dow from (a.check_in_at at time zone v_tz))::int),
      a.check_in_at + interval '8 hours')))
  where a.check_out_at is null
    and (a.check_in_at at time zone v_tz)::date < (now() at time zone v_tz)::date;
  get diagnostics n = row_count;
  return n;
end $$;

-- Inicio del horario de hoy de una persona (el primer bloque) y minutos de atraso
create or replace function public.attendance_late_minutes(p_staff uuid, p_at timestamptz) returns int
language sql stable security definer set search_path = public as $$
  with s as (select timezone as tz, attendance_grace_minutes as grace from shop_settings where id = 1),
  st as (select min(w.start_time) as t from working_hours w, s
          where w.barber_id = p_staff and w.weekday = extract(dow from (p_at at time zone s.tz))::int)
  select case when st.t is null then 0 else
    (case when m > s.grace then m else 0 end) end
  from s, st, lateral (select floor(extract(epoch from ((p_at at time zone s.tz) - ((p_at at time zone s.tz)::date + st.t))) / 60)::int as m) x
$$;

-- ===== Marcar llegada o salida =====
create or replace function public.attendance_mark(p_code text default null, p_lat double precision default null, p_lng double precision default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  s public.shop_settings;
  d int;
  w bigint;
  v_method text;
  v_open uuid;
  v_last timestamptz;
  v_today date;
  v_late int;
begin
  if not public.is_staff() then raise exception 'No autorizado'; end if;
  select * into s from shop_settings where id = 1;
  if not s.attendance_enabled then raise exception 'El control de asistencia está desactivado'; end if;
  perform public.attendance_close_forgotten();

  -- 1. Código QR según la forma elegida
  if s.attendance_mode = 'qr_screen' then
    if coalesce(p_code, '') = '' then raise exception 'Escanea el código QR de la pantalla del local para marcar.'; end if;
    w := public.attendance_window();
    if p_code not in (public.attendance_code_for(w), public.attendance_code_for(w - 1)) then
      raise exception 'El código venció o no es válido. Escanea el que se ve ahora en la pantalla.';
    end if;
    v_method := 'qr_screen';
  elsif s.attendance_mode = 'qr_print' then
    if p_code is distinct from public.attendance_print_code() then
      raise exception 'Ese no es el código QR del local. Escanea el que está pegado en el local.';
    end if;
    v_method := 'qr_print';
  else
    v_method := 'gps';
  end if;

  -- 2. Ubicación: siempre en GPS y QR impreso; en QR de pantalla, si el administrador lo pide
  if s.attendance_mode <> 'qr_screen' or s.attendance_require_gps then
    if s.latitude is null or s.longitude is null then
      raise exception 'El administrador todavía no marcó la ubicación del local';
    end if;
    if p_lat is null or p_lng is null then
      raise exception 'Necesitamos tu ubicación para marcar. Activa el GPS y el permiso de ubicación.';
    end if;
    d := round(public.distance_m(s.latitude, s.longitude, p_lat, p_lng));
    if d > s.checkin_radius_m then
      raise exception 'Estás a % m del local. Acércate a menos de % m para marcar.', d, s.checkin_radius_m;
    end if;
  end if;

  -- 3. Evita marcar dos veces seguidas por error
  select greatest(max(check_in_at), max(check_out_at)) into v_last from attendance where staff_id = auth.uid();
  if v_last is not null and v_last > now() - interval '1 minute' then
    raise exception 'Ya marcaste hace un momento. Espera un minuto si quieres marcar otra vez.';
  end if;

  -- 4. Salida si hay una llegada abierta hoy; si no, llegada
  v_today := (now() at time zone s.timezone)::date;
  select id into v_open from attendance
   where staff_id = auth.uid() and check_out_at is null and (check_in_at at time zone s.timezone)::date = v_today
   order by check_in_at desc limit 1;
  if v_open is not null then
    update attendance set check_out_at = now(), out_distance_m = d where id = v_open;
    return jsonb_build_object('action', 'out', 'at', now(), 'distance', d, 'method', v_method);
  end if;
  insert into attendance (staff_id, in_distance_m, method) values (auth.uid(), d, v_method);
  v_late := public.attendance_late_minutes(auth.uid(), now());
  return jsonb_build_object('action', 'in', 'at', now(), 'distance', d, 'method', v_method, 'late_minutes', v_late);
end $$;

-- La función anterior sigue existiendo, pero obedece la forma elegida (no sirve para saltarse el QR)
create or replace function public.check_in_out(p_lat double precision, p_lng double precision)
returns jsonb language sql security definer set search_path = public as $$
  select public.attendance_mark(null, p_lat, p_lng)
$$;

-- ===== Código para la pantalla del local =====
-- Lo pide la TV o tablet emparejada (con su llave) o el celular de administración/recepción con sesión
create or replace function public.attendance_screen_code(p_key text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  s public.shop_settings;
  w bigint;
begin
  if not ((p_key is not null and p_key = (select screen_key from attendance_keys where id = 1)) or public.is_front_desk()) then
    raise exception 'Pantalla no autorizada. Vuelve a abrir el enlace de asistencia desde la app.';
  end if;
  select * into s from shop_settings where id = 1;
  if not s.attendance_enabled or s.attendance_mode <> 'qr_screen' then
    return jsonb_build_object('active', false, 'shop', s.name);
  end if;
  w := public.attendance_window();
  return jsonb_build_object('active', true, 'shop', s.name, 'code', public.attendance_code_for(w),
    'expires_at', to_timestamp((w + 1) * 30), 'server_now', now());
end $$;

-- ===== Solo administración: enlace de la pantalla, QR impreso y cambiar llaves =====
create or replace function public.attendance_admin_keys() returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Solo el administrador'; end if;
  return (select jsonb_build_object('screen_key', k.screen_key, 'print_code', public.attendance_print_code(), 'rotated_at', k.rotated_at)
          from attendance_keys k where k.id = 1);
end $$;

-- 'screen': desconecta las pantallas emparejadas. 'print': invalida el QR impreso (y cambia los códigos de pantalla)
create or replace function public.attendance_rotate(p_what text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_new text := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
begin
  if not public.is_admin() then raise exception 'Solo el administrador'; end if;
  if p_what = 'screen' then update attendance_keys set screen_key = v_new, rotated_at = now() where id = 1;
  elsif p_what = 'print' then update attendance_keys set secret = v_new, rotated_at = now() where id = 1;
  else raise exception 'Opción inválida'; end if;
  return public.attendance_admin_keys();
end $$;

-- ===== Correcciones del administrador (nota obligatoria) =====
create or replace function public.attendance_fix(p_id uuid, p_in timestamptz, p_out timestamptz, p_note text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Solo el administrador puede corregir la asistencia'; end if;
  if length(trim(coalesce(p_note, ''))) < 3 then raise exception 'Escribe el motivo de la corrección'; end if;
  if p_in is null then raise exception 'Falta la hora de llegada'; end if;
  if p_out is not null and p_out <= p_in then raise exception 'La salida debe ser después de la llegada'; end if;
  if p_in > now() + interval '5 minutes' then raise exception 'La llegada no puede ser en el futuro'; end if;
  update attendance set check_in_at = p_in, check_out_at = p_out, auto_closed = false,
    edited_by = auth.uid(), edited_at = now(), note = left(trim(p_note), 300)
  where id = p_id;
  if not found then raise exception 'No existe esa marca'; end if;
end $$;

create or replace function public.attendance_add(p_staff uuid, p_in timestamptz, p_out timestamptz, p_note text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if not public.is_admin() then raise exception 'Solo el administrador puede agregar asistencia'; end if;
  if length(trim(coalesce(p_note, ''))) < 3 then raise exception 'Escribe el motivo (por ejemplo: se le acabó la batería)'; end if;
  if not exists (select 1 from profiles where id = p_staff and role <> 'client') then raise exception 'Esa persona no es del equipo'; end if;
  if p_in is null then raise exception 'Falta la hora de llegada'; end if;
  if p_out is not null and p_out <= p_in then raise exception 'La salida debe ser después de la llegada'; end if;
  if p_in > now() + interval '5 minutes' then raise exception 'La llegada no puede ser en el futuro'; end if;
  insert into attendance (staff_id, check_in_at, check_out_at, method, edited_by, edited_at, note)
  values (p_staff, p_in, p_out, 'manual', auth.uid(), now(), left(trim(p_note), 300))
  returning id into v_id;
  return v_id;
end $$;

-- ===== Reporte: un renglón por persona y día con horario o con marca =====
-- status: a_tiempo, tarde, falta, permiso, pendiente (aún no le toca), sin_horario (marcó un día sin horario)
create or replace function public.attendance_report(p_from date, p_to date)
returns table(staff_id uuid, name text, day date, sched_start time, sched_end time, first_in timestamptz, last_out timestamptz,
              worked_minutes int, late_minutes int, status text, auto_closed boolean, edited boolean, is_open boolean, marks int)
language plpgsql security definer set search_path = public as $$
declare
  v_tz text;
  v_grace int;
  v_today date;
  v_now time;
begin
  if not public.is_staff() then raise exception 'No autorizado'; end if;
  if p_to < p_from or p_to - p_from > 92 then raise exception 'Elige un periodo de hasta 3 meses'; end if;
  perform public.attendance_close_forgotten();
  select timezone, attendance_grace_minutes into v_tz, v_grace from shop_settings where id = 1;
  v_today := (now() at time zone v_tz)::date;
  v_now := (now() at time zone v_tz)::time;
  return query
  with staff as (
    select p.id, p.full_name from profiles p
     where p.active and p.role <> 'client' and (public.is_admin() or p.id = auth.uid())),
  days as (select g::date as dd from generate_series(p_from, least(p_to, v_today), interval '1 day') g),
  sched as (
    select w.barber_id, days.dd, min(w.start_time) as st, max(w.end_time) as en
      from working_hours w join days on w.weekday = extract(dow from days.dd)::int
     group by w.barber_id, days.dd),
  offs as (
    select distinct t.barber_id, days.dd from time_off t join days
      on t.starts_at < ((days.dd + 1)::timestamp at time zone v_tz) and t.ends_at > (days.dd::timestamp at time zone v_tz)),
  att as (
    select a.staff_id as sid, (a.check_in_at at time zone v_tz)::date as dd, min(a.check_in_at) as fi, max(a.check_out_at) as lo,
           sum(extract(epoch from (coalesce(a.check_out_at, now()) - a.check_in_at)) / 60)::int as mins,
           bool_or(a.auto_closed) as ac, bool_or(a.edited_at is not null) as ed, bool_or(a.check_out_at is null) as op, count(*)::int as n
      from attendance a
     where (a.check_in_at at time zone v_tz)::date between p_from and p_to
     group by 1, 2),
  base as (
    select st.id, st.full_name, d.dd, sc.st, sc.en, att.fi, att.lo, att.mins, att.ac, att.ed, att.op, att.n,
           (o.barber_id is not null) as is_off,
           case when att.fi is not null and sc.st is not null
                then floor(extract(epoch from ((att.fi at time zone v_tz) - (d.dd + sc.st))) / 60)::int end as delay
      from staff st cross join days d
      left join sched sc on sc.barber_id = st.id and sc.dd = d.dd
      left join att on att.sid = st.id and att.dd = d.dd
      left join offs o on o.barber_id = st.id and o.dd = d.dd
     where sc.st is not null or att.fi is not null)
  select b.id, b.full_name, b.dd, b.st, b.en, b.fi, b.lo, coalesce(b.mins, 0),
         case when b.delay > v_grace then b.delay else 0 end,
         case
           when b.fi is null and b.is_off then 'permiso'
           when b.fi is null and (b.dd < v_today or v_now > b.st + make_interval(mins => v_grace)) then 'falta'
           when b.fi is null then 'pendiente'
           when b.st is null then 'sin_horario'
           when b.delay > v_grace then 'tarde'
           else 'a_tiempo'
         end,
         coalesce(b.ac, false), coalesce(b.ed, false), coalesce(b.op, false), coalesce(b.n, 0)
    from base b
   order by b.dd desc, b.full_name;
end $$;

-- ===== Permisos de ejecución =====
revoke execute on function public.attendance_window() from public, anon, authenticated;
revoke execute on function public.attendance_code_for(bigint) from public, anon, authenticated;
revoke execute on function public.attendance_print_code() from public, anon, authenticated;
revoke execute on function public.attendance_close_forgotten() from public, anon, authenticated;
revoke execute on function public.attendance_late_minutes(uuid, timestamptz) from public, anon, authenticated;
revoke execute on function public.attendance_mark(text, double precision, double precision) from public, anon;
revoke execute on function public.check_in_out(double precision, double precision) from public, anon;
revoke execute on function public.attendance_admin_keys() from public, anon;
revoke execute on function public.attendance_rotate(text) from public, anon;
revoke execute on function public.attendance_fix(uuid, timestamptz, timestamptz, text) from public, anon;
revoke execute on function public.attendance_add(uuid, timestamptz, timestamptz, text) from public, anon;
revoke execute on function public.attendance_report(date, date) from public, anon;
grant execute on function public.attendance_mark(text, double precision, double precision) to authenticated;
grant execute on function public.check_in_out(double precision, double precision) to authenticated;
grant execute on function public.attendance_admin_keys() to authenticated;
grant execute on function public.attendance_rotate(text) to authenticated;
grant execute on function public.attendance_fix(uuid, timestamptz, timestamptz, text) to authenticated;
grant execute on function public.attendance_add(uuid, timestamptz, timestamptz, text) to authenticated;
grant execute on function public.attendance_report(date, date) to authenticated;
grant execute on function public.attendance_screen_code(text) to anon, authenticated;

-- La lista de asistencia se actualiza en vivo en el panel
alter publication supabase_realtime add table public.attendance;

-- ===== Conectar una TV o tablet sin escribir enlaces largos (como Netflix en la TV) =====
-- La pantalla abre /marcar y muestra un código de 6 dígitos; el administrador lo escribe en la app y listo.
create table if not exists public.attendance_pairings (
  code text primary key,
  device_token text not null unique,
  created_at timestamptz not null default now(),
  approved_at timestamptz,
  approved_by uuid references public.profiles(id)
);
alter table public.attendance_pairings enable row level security; -- sin políticas: solo por funciones
revoke all on public.attendance_pairings from anon, authenticated;

create or replace function public.attendance_pair_start() returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_code text; v_token text := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
begin
  delete from attendance_pairings where created_at < now() - interval '15 minutes';
  if (select count(*) from attendance_pairings) >= 30 then
    raise exception 'Hay demasiadas pantallas esperando. Intenta en unos minutos.';
  end if;
  loop
    v_code := lpad(floor(random() * 1000000)::int::text, 6, '0');
    exit when not exists (select 1 from attendance_pairings where code = v_code);
  end loop;
  insert into attendance_pairings (code, device_token) values (v_code, v_token);
  return jsonb_build_object('code', v_code, 'device_token', v_token, 'expires_at', now() + interval '15 minutes');
end $$;

create or replace function public.attendance_pair_poll(p_token text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare p public.attendance_pairings;
begin
  select * into p from attendance_pairings where device_token = p_token and created_at > now() - interval '15 minutes';
  if not found then return jsonb_build_object('status', 'expired'); end if;
  if p.approved_at is null then return jsonb_build_object('status', 'waiting'); end if;
  delete from attendance_pairings where code = p.code;
  return jsonb_build_object('status', 'ok', 'screen_key', (select screen_key from attendance_keys where id = 1));
end $$;

create or replace function public.attendance_pair_confirm(p_code text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Solo el administrador puede conectar pantallas'; end if;
  update attendance_pairings set approved_at = now(), approved_by = auth.uid()
   where code = regexp_replace(coalesce(p_code, ''), '\D', '', 'g') and approved_at is null
     and created_at > now() - interval '15 minutes';
  if not found then raise exception 'Ese código no existe o ya venció. Mira el que muestra la pantalla ahora.'; end if;
end $$;

revoke execute on function public.attendance_pair_start() from public;
revoke execute on function public.attendance_pair_poll(text) from public;
revoke execute on function public.attendance_pair_confirm(text) from public, anon;
grant execute on function public.attendance_pair_start() to anon, authenticated;
grant execute on function public.attendance_pair_poll(text) to anon, authenticated;
grant execute on function public.attendance_pair_confirm(text) to authenticated;
