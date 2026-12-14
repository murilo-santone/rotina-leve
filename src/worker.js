// Ponto de entrada do Worker da Cloudflare.
// Serve os arquivos de web/ e encaminha /api/chat para a IA.

import { tratarChat } from './chat.js';

// Site pausado: todas as páginas mostram um aviso e o chat não chama a IA.
// Para voltar ao ar, troque para false e envie para o GitHub.
const PAUSADO = true;

const PAGINA_PAUSADA = `<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Rotina Leve</title>
  <style>
    :root { color-scheme: light dark; }
    body { margin: 0; min-height: 100dvh; display: grid; place-items: center; padding: 16px;
      font: 16px/1.5 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
      background: #f6f5f1; color: #1f2421; }
    @media (prefers-color-scheme: dark) { body { background: #141816; color: #e9ece9; } }
    main { max-width: 460px; text-align: center; }
    h1 { font-size: 1.4rem; margin: 0 0 8px; }
    p { margin: 0 0 10px; opacity: .85; }
  </style>
</head>
<body>
  <main>
    <h1>Rotina Leve está pausado</h1>
    <p>O site está temporariamente fora do ar. Obrigado pelo interesse!</p>
    <p>Se você já mandou sua rotina, ela continua no seu Google Agenda, na agenda “Minha Rotina”. Para removê-la, apague essa agenda nas configurações do Google Agenda.</p>
  </main>
</body>
</html>`;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (PAUSADO) {
      if (url.pathname.startsWith('/api/')) {
        return new Response(JSON.stringify({ erro: 'O Rotina Leve está pausado no momento.' }), {
          status: 503, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
        });
      }
      return new Response(PAGINA_PAUSADA, {
        status: 503,
        headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Retry-After': '86400' },
      });
    }
    if (url.pathname === '/api/chat') {
      if (request.method !== 'POST') {
        return new Response('Use POST', { status: 405, headers: { Allow: 'POST' } });
      }
      return tratarChat(request, env);
    }
    return env.ASSETS.fetch(request);
  },
};
