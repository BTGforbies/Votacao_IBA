# Melhores do Ano — IBA

Votação online com nove categorias, progresso salvo, revisão e painel protegido para acompanhar a apuração e encerrar o recebimento de votos.

- Votação: https://btgforbies.github.io/Votacao_IBA/
- Painel: https://btgforbies.github.io/Votacao_IBA/admin.html
- Repositório: https://github.com/BTGforbies/Votacao_IBA

## Hospedagem

A interface é publicada pelo GitHub Pages. Os votos são gravados em um serviço com banco D1 hospedado no Sites, configurado em `assets/config.js`. O computador da organização não precisa ficar ligado e os participantes podem acessar por qualquer rede com internet.

O diretório `cloud-api/` contém o código, a configuração e as migrações do serviço. A hospedagem provisiona o banco e aplica as migrações ao publicar. As migrações aplicadas são imutáveis; alterações futuras exigem uma nova migração. Não coloque senhas, tokens ou chaves administrativas nos arquivos públicos.

## Painel da organização

Entre com o usuário `admin` e a senha entregue à organização. No computador usado para configurar o projeto, ela fica no arquivo privado `.data/acesso-admin.txt`. A senha não está no GitHub; o serviço usa um verificador de senha configurado como segredo de hospedagem.

O painel atualiza a cada cinco segundos e mostra votações recebidas, votos por categoria, líderes e empates. Categorias sem votos exibem que aguardam participação. O acesso online utiliza uma sessão temporária mantida somente na memória da página. Recarregar o painel exige novo login. O botão Sair invalida a sessão no servidor.

**Encerrar votação** pede confirmação e bloqueia novos votos no banco. A classificação e o total recebido são preservados, e o painel continua disponível com o resultado final. A página de votação consulta o estado a cada 15 segundos e ao voltar para a aba; o servidor recusa imediatamente qualquer envio após o encerramento, mesmo que a tela ainda não tenha atualizado.

Não há botão para reabrir a eleição ou apagar votos. Alterações de manutenção devem ser feitas pelo responsável pela hospedagem, sem remover dados já coletados.

## Funcionamento

Cada votação recebida contém exatamente uma escolha em cada uma das nove categorias. Os votos são gravados juntos. Repetir o mesmo envio retorna o comprovante original e não duplica a contagem. Não altere a ordem das categorias ou indicados durante a coleta.

O identificador fica no navegador. Isso evita repetição acidental no mesmo navegador, mas não garante um voto por pessoa: limpar os dados ou usar outro aparelho permite outra participação. O projeto não coleta nome, e-mail ou telefone dos participantes.

## Publicação da interface

O workflow `.github/workflows/pages.yml` testa o código e publica `index.html`, `admin.html` e `assets/` no GitHub Pages ao atualizar `main`. O servidor online tem publicação independente. Uma alteração em `cloud-api/` precisa ser testada e publicada também na hospedagem Sites.

## Versão local de contingência

`server.mjs` e os iniciadores do Windows preservam a versão local anterior, que usa SQLite em `.data/votacao.sqlite`. Ela exige o computador ligado e acesso pela mesma rede. O banco local é separado do online: para a votação oficial, compartilhe o link do GitHub Pages e consulte o painel online.

As senhas, votos locais, logs e arquivos de teste em `.data/` e `.qa/` são ignorados pelo Git e não são publicados. Não remova esses arquivos se precisar preservar os registros locais anteriores.

## Testes

Com Node.js 24 e Chrome/Chromium:

```sh
node --test tests/server.test.mjs tests/cloud-api.test.mjs
node tests/smoke.mjs
```

Os testes usam bancos temporários e APIs de ensaio. Verificam gravação, reenvio, validação, permissões, CORS, login, contagem, encerramento, progresso, revisão, empates, falhas e layout em celular. Não criam votos na eleição em uso. `BROWSER_PATH` permite indicar outro navegador.
