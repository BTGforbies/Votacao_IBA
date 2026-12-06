-- Apuração privada: execute somente no SQL Editor do Supabase.
-- A ordem dos indicados é a mesma de assets/categories.js; índices começam em zero.
with nominees(category, name, nominee_names) as (
  values
    (1, 'Miss ou Mister Simpatia', array['Gladys Alencar','Dani Assunção (Dani)','Luis Fillipe Abreu','Israel Pedrosa']),
    (2, 'Dupla Inseparável', array['Tayla e Dani','Fernado e Fillipe','Najlah e Ana','Marcos e Victor']),
    (3, 'Revelação do Ano', array['Letícia Teixeira','Felipe Lima','Vitória Nascimento','Pedro Henrique Borges']),
    (4, 'Pastorzinho(a)', array['Victor Alencar','Tiago Nascimento','Gladys Alencar','Arthur']),
    (5, 'O Mais Participativo', array['Jullyane Araújo (Ju)','Vitória Nascimento','Ludmila Mota','Israel Pedrosa']),
    (6, 'Palhacinho(a)', array['Fernando Alencar','Victor Alencar','Marcos Baima','Najlah Alves']),
    (7, 'Worshipper de Milhões', array['Tiago Nascimento','Eloise Costa','Ana Santos','Felipe Lima']),
    (8, 'Mais Servo(a)', array['Eloise Costa','Tayla Alencar','Pedro Henrique Borges','Ana Santos']),
    (9, 'Destaque de Célula', array['Luis Felipe Abreu','Yasmin Falcão','Marlon','Lucas'])
), counts as (
  select position, choice, count(*) as votes
  from public.iba_ballots b,
    unnest(b.choices) with ordinality as c(choice, position)
  where b.election_id = 'iba-melhores-do-ano-2026'
  group by position, choice
)
select n.category, n.name as categoria, nominee as indicado, coalesce(c.votes, 0) as votos
from nominees n
cross join lateral unnest(n.nominee_names) with ordinality as candidate(nominee, position)
left join counts c on c.position = n.category and c.choice = candidate.position - 1
order by n.category, votos desc, indicado;
