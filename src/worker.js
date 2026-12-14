// Ponto de entrada do Worker da Cloudflare.
// Os arquivos de web/ são servidos automaticamente (veja wrangler.jsonc);
// o Worker só é chamado para o que não é arquivo, como /api/chat.

import { tratarChat } from './chat.js';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/api/chat') {
      if (request.method !== 'POST') {
        return new Response('Use POST', { status: 405, headers: { Allow: 'POST' } });
      }
      return tratarChat(request, env);
    }
    return env.ASSETS.fetch(request);
  },
};
