-- ============================================================================
-- Finanzas Pro PWA — Seguridad Familiar (Supabase Auth + RLS + Código Familiar)
-- ============================================================================
-- 1. Solo usuarios autenticados que pertenezcan a la familia (workspace_members)
--    pueden leer, insertar, editar o borrar el presupuesto compartido.
-- 2. El rol `anon` (público sin sesión) queda 100% bloqueado.
-- 3. Cada miembro de la familia inicia sesión con su Email y Contraseña y,
--    la primera vez, introduce el Código Familiar para vincularse al espacio.
-- ============================================================================

-- 1) Añadir columna de código familiar a la tabla existente (conserva tus datos)
alter table public.finanzas_workspaces
  add column if not exists family_code text;

-- Código inicial para tu espacio existente (puedes cambiarlo cuando quieras)
update public.finanzas_workspaces
set family_code = 'FAMILIA-2026'
where workspace_id = 'finanzas-2026'
  and (family_code is null or trim(family_code) = '');

alter table public.finanzas_workspaces
  drop constraint if exists finanzas_workspaces_family_code_check;

alter table public.finanzas_workspaces
  add constraint finanzas_workspaces_family_code_check
  check (family_code is null or char_length(trim(family_code)) between 6 and 64);

-- 2) Tabla de miembros de la familia por espacio compartido
create table if not exists public.workspace_members (
  workspace_id text not null references public.finanzas_workspaces(workspace_id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'member' check (role in ('owner', 'member')),
  joined_at timestamptz not null default now(),
  primary key (workspace_id, user_id)
);

create index if not exists idx_workspace_members_user_id
  on public.workspace_members (user_id);

-- 3) Revocar acceso público (anon) y conceder solo a usuarios autenticados
revoke all on public.finanzas_workspaces from anon, public;
revoke all on public.workspace_members from anon, public;

grant usage on schema public to authenticated;
grant select, insert, update, delete on public.finanzas_workspaces to authenticated;
grant select on public.workspace_members to authenticated;

-- 4) Habilitar RLS y limpiar políticas antiguas abiertas
alter table public.finanzas_workspaces enable row level security;
alter table public.workspace_members enable row level security;

drop policy if exists "Acceso por workspace_id" on public.finanzas_workspaces;
drop policy if exists "finanzas_workspaces_select" on public.finanzas_workspaces;
drop policy if exists "finanzas_workspaces_insert" on public.finanzas_workspaces;
drop policy if exists "finanzas_workspaces_update" on public.finanzas_workspaces;
drop policy if exists "finanzas_workspaces_delete" on public.finanzas_workspaces;

-- Políticas estrictas en workspace_members: cada miembro solo ve sus propias membresías
drop policy if exists "workspace_members_select_own" on public.workspace_members;
create policy "workspace_members_select_own"
  on public.workspace_members
  for select
  to authenticated
  using (user_id = (select auth.uid()));

-- Políticas estrictas en finanzas_workspaces: solo miembros autenticados de la familia
create policy "finanzas_workspaces_family_select"
  on public.finanzas_workspaces
  for select
  to authenticated
  using (
    exists (
      select 1
      from public.workspace_members wm
      where wm.workspace_id = finanzas_workspaces.workspace_id
        and wm.user_id = (select auth.uid())
    )
  );

create policy "finanzas_workspaces_family_insert"
  on public.finanzas_workspaces
  for insert
  to authenticated
  with check (
    exists (
      select 1
      from public.workspace_members wm
      where wm.workspace_id = finanzas_workspaces.workspace_id
        and wm.user_id = (select auth.uid())
    )
  );

create policy "finanzas_workspaces_family_update"
  on public.finanzas_workspaces
  for update
  to authenticated
  using (
    exists (
      select 1
      from public.workspace_members wm
      where wm.workspace_id = finanzas_workspaces.workspace_id
        and wm.user_id = (select auth.uid())
    )
  )
  with check (
    exists (
      select 1
      from public.workspace_members wm
      where wm.workspace_id = finanzas_workspaces.workspace_id
        and wm.user_id = (select auth.uid())
    )
  );

create policy "finanzas_workspaces_family_delete"
  on public.finanzas_workspaces
  for delete
  to authenticated
  using (
    exists (
      select 1
      from public.workspace_members wm
      where wm.workspace_id = finanzas_workspaces.workspace_id
        and wm.user_id = (select auth.uid())
    )
  );

-- 5) Función RPC segura para unirse a la familia con el Código Familiar
create or replace function public.join_family_workspace(p_code text)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid;
  v_ws_id text;
  v_role text;
begin
  v_uid := auth.uid();
  if v_uid is null then
    raise exception 'Debes iniciar sesión primero';
  end if;

  if p_code is null or char_length(trim(p_code)) < 6 then
    raise exception 'Código familiar inválido';
  end if;

  select fw.workspace_id
    into v_ws_id
  from public.finanzas_workspaces fw
  where fw.family_code = trim(p_code)
  limit 1;

  if v_ws_id is null then
    raise exception 'Código familiar incorrecto';
  end if;

  -- El primer miembro en vincularse recibe rol 'owner'; los siguientes 'member'
  select case when exists (select 1 from public.workspace_members where workspace_id = v_ws_id)
              then 'member'
              else 'owner'
         end
    into v_role;

  insert into public.workspace_members (workspace_id, user_id, role)
  values (v_ws_id, v_uid, v_role)
  on conflict (workspace_id, user_id) do nothing;

  return v_ws_id;
end;
$$;

revoke execute on function public.join_family_workspace(text) from public, anon;
grant execute on function public.join_family_workspace(text) to authenticated;
