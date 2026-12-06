-- Testes do banco: execute após setup.sql no SQL Editor.
-- Usa uma eleição temporária e desfaz todas as alterações ao terminar.
begin;
do $$
declare
  election text := '__verify__' || gen_random_uuid()::text;
  ballot uuid := gen_random_uuid();
  first_result jsonb;
  retry_result jsonb;
  rejected boolean;
begin
  if has_table_privilege('anon', 'public.iba_ballots', 'select')
    or has_table_privilege('anon', 'public.iba_ballots', 'insert')
    or has_table_privilege('anon', 'public.iba_ballots', 'update')
    or has_table_privilege('anon', 'public.iba_ballots', 'delete')
    or has_table_privilege('authenticated', 'public.iba_ballots', 'select')
    or has_table_privilege('anon', 'public.iba_elections', 'update') then
    raise exception 'FAIL: permissões de tabela expostas';
  end if;
  if not has_function_privilege('anon', 'public.submit_iba_ballot(uuid,text,integer[])', 'execute') then
    raise exception 'FAIL: envio público indisponível';
  end if;

  insert into public.iba_elections(id, is_open) values (election, true);
  first_result := public.submit_iba_ballot(ballot, election, array[0,1,2,3,0,1,2,3,0]);
  if first_result->>'receipt' <> ballot::text or first_result->>'submitted_at' is null then
    raise exception 'FAIL: comprovante inválido';
  end if;
  retry_result := public.submit_iba_ballot(ballot, election, array[0,1,2,3,0,1,2,3,0]);
  if first_result <> retry_result or (select count(*) from public.iba_ballots where id = ballot) <> 1 then
    raise exception 'FAIL: reenvio não é idempotente';
  end if;

  rejected := false;
  begin
    perform public.submit_iba_ballot(ballot, election, array[1,1,2,3,0,1,2,3,0]);
  exception when others then
    if sqlerrm = 'BALLOT_ALREADY_SUBMITTED' then rejected := true; else raise; end if;
  end;
  if not rejected then raise exception 'FAIL: alteração de voto aceita'; end if;

  rejected := false;
  begin
    perform public.submit_iba_ballot(gen_random_uuid(), election, array[0,1]);
  exception when others then
    if sqlerrm = 'INVALID_BALLOT' then rejected := true; else raise; end if;
  end;
  if not rejected then raise exception 'FAIL: cédula incompleta aceita'; end if;

  rejected := false;
  begin
    perform public.submit_iba_ballot(gen_random_uuid(), election, array[0,1,2,3,0,1,2,3,4]);
  exception when others then
    if sqlerrm = 'INVALID_BALLOT' then rejected := true; else raise; end if;
  end;
  if not rejected then raise exception 'FAIL: candidato inexistente aceito'; end if;

  update public.iba_elections set is_open = false where id = election;
  rejected := false;
  begin
    perform public.submit_iba_ballot(gen_random_uuid(), election, array[0,1,2,3,0,1,2,3,0]);
  exception when others then
    if sqlerrm = 'VOTING_CLOSED' then rejected := true; else raise; end if;
  end;
  if not rejected then raise exception 'FAIL: eleição encerrada aceitou voto'; end if;
  if public.submit_iba_ballot(ballot, election, array[0,1,2,3,0,1,2,3,0]) <> first_result then
    raise exception 'FAIL: comprovante não recuperado após encerramento';
  end if;
  raise notice 'PASS: permissões, validação, envio, reenvio, imutabilidade e encerramento.';
end;
$$;
rollback;
