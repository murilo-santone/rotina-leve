# Rotina Leve

Converse com uma IA, monte uma rotina realista e receba os avisos no celular pelo Google Agenda.
Grátis, sem baixar aplicativo e de código aberto.

**Site:** https://rotina-leve.muriloex37.workers.dev (em fase de teste)

## Como funciona pra quem usa

1. Entra no site (celular ou computador).
2. Conversa com a IA sobre objetivos e o dia a dia. A IA segue um método simples:
   objetivos → rotina real → gargalos → semana leve → mínimo do dia → check diário → revisão semanal.
3. Confere a semana na aba **Minha semana**. Dá pra tirar ou adicionar atividades à mão, sem IA.
4. Toca em **Mandar pra minha agenda**, entra com o Google e pronto: a rotina aparece numa agenda
   separada chamada **Minha Rotina**, repetindo pelo período escolhido (padrão: 1 mês, como teste),
   com avisos só nos momentos de ação.
5. Quando quiser mudar, volta no chat ("agora vou treinar de manhã"), confere e toca em
   **Atualizar minha agenda**.
6. Mudanças de um dia só também passam pelo chat: "dia 8 tenho consulta às 8h". A IA tira da rotina
   o que bate com esse horário só naquele dia, coloca a consulta (e remarca a atividade, se a pessoa
   quiser), e tudo aparece em **Mudanças pontuais**, na aba Minha semana.

Os avisos e o widget da tela inicial são os do próprio app Google Agenda.

A pessoa também pode pedir **"analisa minha agenda"**: com uma permissão extra, só de leitura, o site
lê os compromissos dos próximos 14 dias (título, dia e horário) e a IA adapta a rotina em volta deles,
ou traz o que a pessoa quiser pra "Minha Rotina". Nada fora da "Minha Rotina" é alterado.

Pra desistir, é só tocar em **Tirar a rotina da minha agenda**: o site apaga a agenda "Minha Rotina"
inteira, com tudo que ele criou. Depois, se quiser, tire o acesso do site em
https://myaccount.google.com/permissions.

## Pontos de atenção

- **Fase de teste:** o app do Google está em modo "Teste", então só quem foi cadastrado (até 100
  e-mails) consegue mandar a rotina pra agenda. O chat funciona pra qualquer um.
- **"O Google não verificou este app":** aparece no login enquanto o app não passa pela verificação
  do Google. É só tocar em **Continuar**.
- **Os avisos chegam pelo app Google Agenda:** a pessoa precisa dele no celular, com a mesma conta
  e as notificações ligadas.
- **A IA tem limite de uso:** 8 mensagens por minuto por pessoa (e, se o KV estiver ligado, um limite
  por dia). A cota gratuita do Gemini também tem limite, e o modelo às vezes fica sobrecarregado; o
  servidor tenta de novo e usa um modelo reserva antes de mostrar erro.
- **A IA pode errar:** por isso a semana sempre passa pela tela "Minha semana" antes de ir pra agenda.
- **A conversa fica só no aparelho:** em outro celular, "Trazer minha rotina da agenda" remonta a semana.
- **Mudanças de um dia só** feitas direto no Google Agenda podem ser substituídas ao atualizar pelo site.
- **Privacidade:** as mensagens passam pela IA do Google (Gemini). O site não guarda conversas em
  servidor. Detalhes em `web/privacidade.html`.
- **Saúde:** o Rotina Leve ajuda a organizar o tempo, mas não substitui profissionais de saúde.

O site mostra esses pontos numa caixa "Pontos de atenção" logo no topo.

## Como funciona por dentro

```
web/                 site (HTML, CSS e JS puro, sem build)
  app.js             tela: chat, semana, formulário
  rotina.js          lê a rotina que a IA manda e gera os eventos do Google
  google.js          login do Google e envio pra agenda (direto do navegador)
  config.js          configuração pública (ID do cliente Google)
  privacidade.html   política de privacidade
src/worker.js        Worker da Cloudflare: serve o site e encaminha /api/chat
src/chat.js          servidor do chat: guarda a chave da IA e aplica o limite de uso
wrangler.jsonc       configuração do Worker
lib/prompt.js        instruções da IA (o método da rotina)
tests/               testes automáticos (npm test)
```

- **IA:** Gemini Flash-Lite, do Google, que tem uma cota gratuita (o Gemini Flash fica de reserva se o
  principal estiver sobrecarregado). A chave fica só no servidor.
- **Limite:** 8 mensagens por minuto por pessoa (binding `ratelimits`, já configurado). Opcional, com
  KV: 40 mensagens por pessoa por dia e 1000 no site todo (configurável).
- **Erros da IA:** detalhes vão pro log do Worker (Observabilidade, linhas `[chat]`); a pessoa vê só
  uma mensagem simples.
- **Google Agenda:** o site pede a permissão `calendar.app.created`. Com ela, só consegue criar
  a agenda "Minha Rotina" e mexer nela. Os eventos guardam o tipo e a dica de cada atividade, pra
  o site conseguir remontar a rotina depois ("Trazer minha rotina da agenda").
- **"Analisa minha agenda" (opcional):** só quando a pessoa pede, o site pede também
  `calendar.events.readonly` e manda pra IA título, dia e horário dos próximos 14 dias.
- **Dados:** a conversa e a semana ficam no navegador da pessoa. Não há banco de dados.

A IA responde normalmente e, quando monta ou muda a rotina, termina a mensagem com um bloco
` ```rotina ` em JSON. O site lê esse bloco, mostra a semana e esconde o bloco da conversa.

## Colocar no ar (tudo grátis)

Você vai precisar de três contas gratuitas: **GitHub**, **Google** e **Cloudflare**.

### 1. Chave da IA (Google AI Studio)
1. Acesse https://aistudio.google.com/apikey e crie uma chave de API.
2. Guarde a chave. Ela é secreta: não coloque no código nem mande pra ninguém.
3. Não ative faturamento nesse projeto se quiser ter certeza de que nunca vai ser cobrado.

### 2. Código no GitHub
Crie um repositório e envie esta pasta.

### 3. Site no ar (Cloudflare Workers)
1. No painel da Cloudflare: **Workers & Pages → Criar → Importar um repositório Git** e escolha o repositório.
   O nome do Worker precisa ser igual ao `name` do `wrangler.jsonc` (`rotina-leve`).
2. Deixe o comando de build vazio e o de deploy como `npx wrangler deploy`. A Cloudflare lê o
   `wrangler.jsonc` sozinha.
3. Depois do primeiro deploy, em **Configurações → Variáveis e segredos**, adicione `GEMINI_API_KEY`
   como **Segredo**.
4. O limite por minuto já vem ligado. Opcional, para o limite por dia: em **Armazenamento e bancos
   de dados → KV**, crie um namespace (ex.: `rotina-limites`), copie o ID e descomente o trecho
   `kv_namespaces` no `wrangler.jsonc`.
5. Opcional, como variáveis de texto: `LIMITE_POR_DIA`, `LIMITE_GLOBAL_DIA`, `GEMINI_MODEL`
   (padrão `gemini-flash-lite-latest`), `GEMINI_MODELO_RESERVA` (padrão `gemini-flash-latest`)
   e `GEMINI_RACIOCINIO` (padrão `low`).
6. O site fica em `https://rotina-leve.SEU-USUARIO.workers.dev`.

### 4. Login do Google (Google Cloud)
1. Acesse https://console.cloud.google.com e crie um projeto. Não precisa de cartão.
2. **APIs e serviços → Biblioteca:** ative a **Google Calendar API**.
3. **Tela de consentimento OAuth (Google Auth Platform):** tipo **Externo**. Preencha nome do app,
   e-mail de suporte, link da página inicial e link da política de privacidade
   (`https://rotina-leve.SEU-USUARIO.workers.dev/privacidade`).
4. **Acesso a dados / Escopos:** adicione `https://www.googleapis.com/auth/calendar.app.created`,
   `https://www.googleapis.com/auth/calendar.calendarlist.readonly` (só a lista de agendas, pra achar
   a "Minha Rotina" em outro aparelho) e,
   para o "analisa minha agenda", `https://www.googleapis.com/auth/calendar.events.readonly`.
5. **Público-alvo:** deixe em **Teste** e, em **Usuários de teste**, adicione o e-mail de cada pessoa
   que for testar (até 100). Quem não estiver na lista recebe "acesso bloqueado" ao mandar pra agenda.
6. **Clientes → Criar cliente:** tipo **Aplicativo da Web**. Em **Origens JavaScript autorizadas**,
   coloque o endereço do site, ex.: `https://rotina-leve.SEU-USUARIO.workers.dev`
   (e `http://localhost:8787` pra testar no computador).
7. Copie o **ID do cliente** e cole em `web/config.js`, no campo `googleClientId`. Envie pro GitHub.

### 5. Abrir pro público
Enquanto o app estiver em **Teste**, só os e-mails cadastrados conseguem entrar, até 100.
Pra liberar pra todo mundo, mude para **Em produção** e peça a **verificação** ao Google.
A verificação é gratuita e pede: domínio verificado, política de privacidade e um vídeo curto
mostrando o login e a agenda sendo criada.

## Rodar no seu computador

```bash
cp .dev.vars.example .dev.vars   # e cole sua chave do Gemini
npm run dev                      # abre em http://localhost:8787
npm test                         # testes automáticos
```

## Contribuir

Ideias e correções são bem-vindas: abra uma issue ou um pull request.
Para mudar o jeito da IA conversar, edite `lib/prompt.js`.

## Licença

MIT. Veja o arquivo `LICENSE`.
