# Melhores do Ano — IBA

Votação interna com painel da organização e banco SQLite no próprio computador. Sem contas externas, bibliotecas ou instalação de pacotes. Requer Node.js 24 ou mais recente; neste computador o iniciador também utiliza o runtime do VS Code quando Node não está instalado separadamente.

## Iniciar

No Windows, dê dois cliques em `iniciar-votacao.cmd`. Ele inicia o servidor em segundo plano sem alterar a política de scripts do Windows. Também é possível usar o PowerShell, na pasta do projeto:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\iniciar-votacao.ps1 -Background
```

O servidor fica em segundo plano. Para executar no terminal, use `node server.mjs` ou `.\iniciar-votacao.ps1` sem `-Background`. `PORT` permite escolher outra porta; a padrão é 8787.

- Votação no computador: http://localhost:8787/
- Painel da organização: http://localhost:8787/admin.html
- Para celulares: use o endereço `http://IP-DO-COMPUTADOR:8787/` mostrado no log `.data/server.log`, na mesma rede Wi-Fi.
- Usuário: `admin`. A senha aleatória criada na primeira execução fica em `.data/acesso-admin.txt`.

Mantenha o computador ligado e o servidor em execução durante a votação. O IP pode mudar ao trocar de rede. Se o Windows pedir acesso à rede, permita apenas na rede privada do evento. O servidor não abre portas no roteador nem publica a rede interna na internet.

## Painel

O painel exige login e atualiza a cada cinco segundos. Mostra o total de votações recebidas, os votos por categoria, os líderes e os empates. A classificação usa o mesmo conjunto de votos que o servidor grava; categorias sem votos mostram que ainda aguardam participação.

O botão **Encerrar votação** pede confirmação e bloqueia novos votos no servidor. O resultado final continua disponível. Reiniciar o servidor preserva o encerramento e os votos; não reabre nem zera a eleição. A página de votação consulta o status a cada 15 segundos e ao voltar para a aba. Um envio feito após o encerramento é recusado imediatamente, mesmo se a página ainda não atualizou.

A senha fica armazenada como hash no banco e a sessão usa cookie HttpOnly. O painel não usa senhas no JavaScript nem no repositório. Ao sair, a sessão é invalidada. Reiniciar o servidor exige novo login.

## Dados e cópia de segurança

Os dados ficam em `.data/votacao.sqlite`. A pasta `.data/`, a senha, os logs e os votos são ignorados pelo Git e não são servidos pela aplicação. Para uma cópia simples e consistente, pare o servidor antes de copiar a pasta `.data` inteira para um local privado. Não exclua essa pasta durante a votação.

O controle evita duplicação acidental pelo mesmo navegador e identifica reenvios da mesma cédula. Não garante um voto por pessoa: limpar os dados do navegador ou usar outro aparelho permite votar novamente. Cada votação recebida contém nove escolhas e é gravada de uma vez. Não altere a ordem das categorias ou indicados depois de iniciar a coleta.

## GitHub Pages

O código também está em https://github.com/BTGforbies/Votacao_IBA. O GitHub Pages publica a interface estática, que informa o uso da rede interna. Ele não executa o servidor Node nem acessa o SQLite deste computador. Para a votação real, compartilhe o endereço da rede interna. A cópia do painel no Pages não permite login nem mostra votos locais.

## Testes

Com Node.js 24 e Chrome/Chromium:

```sh
node --test tests/server.test.mjs
node tests/smoke.mjs
```

Os testes usam bancos temporários e uma API de ensaio. Verificam gravação, reenvio, validação, permissões do painel, proteção de origem, persistência após reiniciar, bloqueio após encerrar, progresso, revisão, login, liderança, empates, falhas e celular. Nenhum voto de teste é gravado na eleição em uso. `BROWSER_PATH` permite indicar outro navegador.
