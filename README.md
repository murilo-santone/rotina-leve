# Rotina Leve

O Rotina Leve ajuda você a organizar a sua rotina com o apoio de uma inteligência artificial. Depois de uma conversa simples, a rotina vai para o seu Google Agenda, e o celular avisa no horário de cada atividade.

É gratuito, funciona no navegador (sem instalar aplicativo) e tem código aberto.

> **Status:** o projeto está pausado temporariamente. O site exibe apenas um aviso e a IA não está respondendo.

**Endereço:** https://rotina-leve.muriloex37.workers.dev

## Como usar

1. Abra o site e converse com a IA. Você pode pedir para montar uma rotina completa ou apenas para incluir um compromisso, por exemplo: "dia 04/12 tenho um evento às 20h".
2. Confira o resultado na aba **Minha semana**. Ali é possível remover ou adicionar atividades.
3. Toque em **Mandar pra minha agenda** e entre com a sua conta Google.
4. Para fazer alterações depois, basta pedir na conversa e tocar em **Atualizar minha agenda**.

## Como o site usa a sua agenda

- O site cria uma agenda separada, chamada **Minha Rotina**, e altera somente ela. Seus compromissos e suas outras agendas permanecem como estão.
- Se você pedir, a IA pode **analisar a sua agenda** para encaixar a rotina nos seus compromissos. Essa leitura é opcional e não altera nada.
- O botão **Trazer minha rotina da agenda** recupera a rotina em outro aparelho. Se ainda não houver uma Minha Rotina, ele procura atividades semanais nas suas agendas, apenas para leitura, e cria uma nova Minha Rotina quando você enviar.
- Para desistir, use **Tirar a rotina da minha agenda**. Todo o conteúdo criado pelo site será removido.

## Pontos de atenção

- **Fase de teste:** para enviar a rotina à agenda, seu e-mail do Google precisa ser cadastrado pelo responsável. Durante o login, aparecerá o aviso "O Google não verificou este app"; isso é esperado. Basta tocar em **Continuar**.
- **Notificações:** os avisos chegam pelo aplicativo Google Agenda. Mantenha-o instalado e com as notificações ativadas.
- **Limite de uso:** a IA atende um número limitado de mensagens e, às vezes, fica ocupada. Nesses casos, aguarde alguns instantes e tente novamente.
- **Conferência:** a IA pode cometer erros. Revise os horários antes de enviar.
- **Privacidade:** a conversa fica salva apenas no seu aparelho. As mensagens são processadas pela IA do Google (Gemini); evite compartilhar dados sensíveis. Mais detalhes em [Privacidade](web/privacidade.html).
- **Saúde:** o Rotina Leve não substitui o acompanhamento de profissionais de saúde.

## Para desenvolvedores

O site é feito em HTML, CSS e JavaScript, sem etapas de compilação, e roda na Cloudflare. A IA utilizada é o Gemini, do Google.

```
web/         páginas do site
src/         servidor do chat (Cloudflare Worker)
lib/         instruções da IA
tests/       testes automáticos
```

Para publicar a sua própria versão, você precisará de contas gratuitas no GitHub, no Google Cloud e na Cloudflare:

1. **Chave da IA:** crie uma chave em https://aistudio.google.com/apikey. Não ative o faturamento caso queira evitar qualquer cobrança.
2. **Cloudflare:** importe este repositório em Workers & Pages e cadastre a chave como segredo com o nome `GEMINI_API_KEY`.
3. **Google Cloud:** ative a Google Calendar API, configure a tela de consentimento com os escopos `calendar.app.created`, `calendar.calendarlist.readonly` e `calendar.events.readonly`, e crie um cliente OAuth do tipo Aplicativo da Web com o endereço do site.
4. Informe o ID do cliente no arquivo `web/config.js`.

Para colocar o site no ar novamente, altere `PAUSADO` para `false` em `src/worker.js`.

Para executar localmente: `npm run dev`. Para rodar os testes: `npm test`.

Contribuições são bem-vindas por meio de issues e pull requests.

## Licença

MIT. Consulte o arquivo `LICENSE`.
