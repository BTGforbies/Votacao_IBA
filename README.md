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

O painel atualiza a cada cinco segundos e mostra rodadas recebidas, votos por categoria, líderes e empates. A contagem é mantida incrementalmente no banco: consultar o painel não exige reler todas as participações. Categorias sem votos exibem que aguardam participação. O acesso online utiliza uma sessão temporária mantida somente na memória da página. Recarregar o painel exige novo login. O botão Sair invalida a sessão no servidor.

**Encerrar votação** pede confirmação e bloqueia novos votos no banco. A classificação e o total recebido são preservados, e o painel continua disponível com o resultado final. Durante uma rodada, a página consulta o estado a cada 60 segundos e ao voltar para a aba. Antes de começar outra rodada, ela confirma novamente se a votação está aberta. O servidor recusa imediatamente qualquer envio após o encerramento, mesmo que a tela ainda não tenha atualizado.

Não há botão para reabrir a eleição ou apagar votos. Alterações de manutenção devem ser feitas pelo responsável pela hospedagem, sem remover dados já coletados.

## Funcionamento

Cada votação recebida contém exatamente uma escolha em cada uma das nove categorias. Os votos são gravados juntos. Repetir o mesmo envio retorna o comprovante original e não duplica a contagem. Não altere a ordem das categorias ou indicados durante a coleta.

Após o comprovante, **Votar novamente** inicia uma nova rodada com as escolhas vazias. O identificador muda a cada nova rodada; tentar novamente um envio cuja resposta se perdeu mantém o identificador anterior e não soma uma rodada por acidente. Para reduzir envios automatizados, a API exige um desafio de uso único vinculado à rodada e à conexão, com cinco segundos de espera e validade de 15 minutos. Cada conexão pode solicitar até 30 desafios por hora e registrar até 12 rodadas por hora e 30 por dia. Redes compartilhadas dividem esses limites. O projeto não coleta nome, e-mail ou telefone dos participantes; a API guarda somente um identificador criptográfico temporário da conexão para aplicar os limites. Esses controles reduzem abuso, mas não garantem que todo bot será bloqueado.

## Recuperação de senha

No painel, **Esqueci a senha** abre um formulário para digitar o código de recuperação e escolher uma nova senha de pelo menos 12 caracteres. O código é de uso único: após a redefinição, todas as sessões anteriores são invalidadas e esse código não pode ser usado novamente. O serviço limita tentativas por conexão e globalmente. Configure o hash SHA-256 do código como segredo de hospedagem `RECOVERY_CODE_HASH`. Nunca coloque o código nem seu hash nos arquivos públicos. Para permitir outra recuperação depois do primeiro uso, configure um novo código e atualize o segredo. O fluxo não usa e-mail ou serviço externo de envio.

O segredo `RATE_LIMIT_KEY` é obrigatório para a proteção da API online e deve ser uma sequência aleatória longa. A migração `0002_security.sql` cria as tabelas de desafios, limites e recuperação sem alterar os votos existentes. A publicação da API deve ocorrer antes da atualização do GitHub Pages, porque a nova interface solicita `/api/ballot-challenge` ao enviar votos.

## Capacidade e tráfego

A interface é distribuída pelo GitHub Pages; a gravação fica no serviço online com D1. As telas não dependem de um computador ligado. As consultas públicas periódicas foram reduzidas e o painel lê totais acumulados, com incorporação automática das participações anteriores à migração.

Os testes isolados verificam 1.000 rodadas, incluindo envios concorrentes, reenvios e contagens por categoria. Esse teste valida a gravação e a apuração; não equivale a um teste com 1.000 usuários reais simultâneos na hospedagem. Participações sem limite por pessoa não significam capacidade física ou cotas ilimitadas do provedor. O plano e as cotas da hospedagem Sites precisam ser confirmados antes de prometer capacidade sustentada específica.

## Publicação da interface

O workflow `.github/workflows/pages.yml` testa o código e publica `index.html`, `admin.html` e `assets/` no GitHub Pages ao atualizar `main`. O servidor online tem publicação independente. Uma alteração em `cloud-api/` precisa ser testada e publicada também na hospedagem Sites.

## Versão local de contingência

`server.mjs` e os iniciadores do Windows preservam a versão local anterior, que usa SQLite em `.data/votacao.sqlite`. Ela exige o computador ligado e acesso pela mesma rede. O banco local é separado do online: para a votação oficial, compartilhe o link do GitHub Pages e consulte o painel online.

As senhas, votos locais, logs e arquivos de teste em `.data/` e `.qa/` são ignorados pelo Git e não são publicados. Não remova esses arquivos se precisar preservar os registros locais anteriores. O servidor local também exige desafio e limita rodadas por conexão; sua senha continua no banco local, separada da recuperação por e-mail da API online.

## Testes

Com Node.js 24 e Chrome/Chromium:

```sh
node --test tests/server.test.mjs tests/cloud-api.test.mjs
node tests/smoke.mjs
```

Os testes usam bancos temporários e APIs de ensaio. Verificam múltiplas rodadas no mesmo navegador, 1.000 participações, reenvio, migração das contagens anteriores, validação, permissões, CORS, login, contagem, encerramento, progresso, revisão, empates, falhas e layout em celular. Não criam votos na votação em uso. `BROWSER_PATH` permite indicar outro navegador.
