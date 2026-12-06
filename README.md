# Melhores do Ano — IBA

Site estático de votação para GitHub Pages, com nove categorias e integração com Supabase. Mantém os nomes e o visual do arquivo original.

Endereço após a implantação: https://btgforbies.github.io/Votacao_IBA/

## Estado inicial

Sem as credenciais públicas do Supabase, o site exibe **Votação em preparação** e não aceita envios. A opção `demo: true` em `assets/config.js` libera um ensaio identificado como demonstração, sem enviar votos. O modo oficial exige banco configurado e eleição aberta.

## Configurar a votação

1. Crie um projeto no plano Free do [Supabase](https://supabase.com/dashboard). Não é necessário contratar um plano pago para esta implementação; respeite os limites do serviço.
2. No SQL Editor desse projeto, execute [backend/setup.sql](backend/setup.sql). As tabelas ficam privadas; o site só pode chamar a função de envio. Em seguida, execute [backend/verify.sql](backend/verify.sql) para verificar permissões, validação, reenvio e encerramento. Os dados usados nessa verificação são desfeitos automaticamente.
3. Em `assets/config.js`, informe `supabaseUrl` com a URL HTTPS do projeto e `supabaseKey` com a chave **publishable** ou **anon**. Essas duas informações são públicas. Nunca inclua uma chave `service_role`, `sb_secret_...`, token de administração ou senha no repositório.
4. Mantenha `demo: false`. Para abrir a eleição, execute no SQL Editor:

```sql
update public.iba_elections set is_open = true
where id = 'iba-melhores-do-ano-2026';
```

5. Faça commit das configurações públicas em `main`. O workflow valida e publica os arquivos do site.

Para encerrar, execute o mesmo `update` com `is_open = false`. A apuração fica disponível apenas no projeto Supabase: execute [backend/results.sql](backend/results.sql). Os votos não ficam no GitHub e não são exibidos aos participantes.

## GitHub Pages

Em [Settings → Pages](https://github.com/BTGforbies/Votacao_IBA/settings/pages), selecione **GitHub Actions** como fonte. O workflow tenta habilitar Pages automaticamente; se o token da execução não tiver permissão para a configuração inicial, essa seleção precisa ser feita pelo administrador. Depois, execute novamente o workflow **Publicar votação no GitHub Pages** em Actions.

## Funcionamento e limites

- Seleção obrigatória por categoria, progresso salvo, revisão com edição, envio com tratamento de falhas e comprovante após confirmação do banco.
- Reenviar a mesma solicitação retorna o comprovante original; não duplica votos. O banco valida as nove escolhas e recusa alterações após o envio.
- O identificador fica no armazenamento do navegador. Isso evita repetição acidental no mesmo navegador, mas **não garante um voto por pessoa**: limpar os dados, usar modo anônimo ou trocar de dispositivo permite outra participação. Para uma eleição que precise dessa garantia, adicione autenticação ou códigos individuais antes de abrir.
- O projeto não coleta nome, e-mail ou telefone. O banco armazena identificador aleatório, escolhas, eleição e data de envio. A organização controla o projeto e a apuração.
- A ordem em `assets/categories.js` é usada nos votos. Não altere a ordem das categorias ou dos indicados durante uma eleição aberta; atualize também o SQL de validação e apuração ao criar outra eleição.

## Verificação local

Com Node.js 24 e Chrome/Chromium instalados:

```sh
node tests/smoke.mjs
```

O teste abre um navegador headless e verifica seleção obrigatória, restauração após recarregar, revisão, alteração de escolhas, demonstração, erro de rede, reenvio, proteção contra clique duplo, confirmação, modo sem banco, armazenamento indisponível e layout em celular. Usa uma API simulada localmente; não cria votos de teste no banco oficial. Defina `BROWSER_PATH` se o navegador estiver em outro local.

Para abrir o site manualmente, sirva esta pasta com um servidor HTTP estático. Os módulos JavaScript não são suportados ao abrir diretamente via `file://`.
