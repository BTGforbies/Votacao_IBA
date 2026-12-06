-- Execute uma vez no SQL Editor do seu projeto Supabase.
-- As tabelas não possuem políticas públicas de leitura ou escrita.
begin;

create table if not exists public.iba_elections (
  id text primary key,
  is_open boolean not null default false
);
create table if not exists public.iba_ballots (
  id uuid primary key,
  election_id text not null references public.iba_elections(id),
  choices integer[] not null,
  submitted_at timestamptz not null default now(),
  constraint iba_choices_valid check (
    array_ndims(choices) = 1 and array_lower(choices, 1) = 1
    and array_length(choices, 1) = 9
    and array_position(choices, null) is null
    and choices <@ array[0, 1, 2, 3]
  )
);
alter table public.iba_elections enable row level security;
alter table public.iba_ballots enable row level security;
revoke all on public.iba_elections, public.iba_ballots from anon, authenticated;

insert into public.iba_elections(id, is_open)
values ('iba-melhores-do-ano-2026', false)
on conflict (id) do nothing;

create or replace function public.submit_iba_ballot(
  p_ballot_id uuid, p_election_id text, p_choices integer[]
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  saved public.iba_ballots%rowtype;
  election_open boolean;
begin
  if p_ballot_id is null or p_election_id is null or p_choices is null
     or array_ndims(p_choices) is distinct from 1
     or array_lower(p_choices, 1) is distinct from 1
     or array_length(p_choices, 1) is distinct from 9
     or array_position(p_choices, null) is not null
     or not (p_choices <@ array[0, 1, 2, 3]) then
    raise exception 'INVALID_BALLOT';
  end if;

  -- Bloqueio compartilhado: encerrar a eleição espera pelos envios em andamento.
  select is_open into election_open from public.iba_elections
  where id = p_election_id for share;

  -- Um reenvio idêntico retorna o mesmo comprovante, inclusive após encerrar.
  select * into saved from public.iba_ballots where id = p_ballot_id;
  if saved.id is not null then
    if saved.election_id <> p_election_id or saved.choices <> p_choices then
      raise exception 'BALLOT_ALREADY_SUBMITTED';
    end if;
    return jsonb_build_object('receipt', saved.id, 'submitted_at', saved.submitted_at);
  end if;

  if election_open is distinct from true then
    raise exception 'VOTING_CLOSED';
  end if;

  insert into public.iba_ballots(id, election_id, choices)
  values (p_ballot_id, p_election_id, p_choices)
  on conflict (id) do nothing;
  select * into saved from public.iba_ballots where id = p_ballot_id;
  if saved.election_id <> p_election_id or saved.choices <> p_choices then
    raise exception 'BALLOT_ALREADY_SUBMITTED';
  end if;
  return jsonb_build_object('receipt', saved.id, 'submitted_at', saved.submitted_at);
end;
$$;

revoke all on function public.submit_iba_ballot(uuid, text, integer[]) from public;
grant execute on function public.submit_iba_ballot(uuid, text, integer[]) to anon, authenticated;
commit;
