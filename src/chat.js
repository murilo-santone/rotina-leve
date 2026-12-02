// POST /api/chat — conversa com a IA (Gemini), guardando a chave no servidor.
// Chamado pelo src/worker.js. Variáveis de ambiente (Cloudflare → Worker → Configurações):
//   GEMINI_API_KEY   (obrigatória, segredo)  chave do Google AI Studio
//   GEMINI_MODEL     (opcional)              padrão: gemini-flash-latest
//   LIMITE_POR_DIA   (opcional)              mensagens por pessoa por dia, padrão 40
//   LIMITE_GLOBAL_DIA(opcional)              mensagens no site todo por dia, padrão 1000
//   LIMITES          (binding KV, opcional)  sem ele, não há limite (uso local)

import { SYSTEM_PROMPT } from '../lib/prompt.js';

const MAX_MENSAGENS = 30;        // histórico enviado à IA
const MAX_CHARS_MENSAGEM = 4000;
const MAX_CHARS_TOTAL = 40000;
const MAX_CHARS_ROTINA = 20000;
const TEMPO_LIMITE_IA_MS = 75000;

export async function tratarChat(request, env, fetchFn = fetch) {
  if (!env.GEMINI_API_KEY) {
    return json({ erro: 'O servidor ainda não tem a chave da IA configurada.' }, 500);
  }

  let corpo;
  try {
    corpo = await request.json();
  } catch {
    return json({ erro: 'Pedido inválido.' }, 400);
  }

  const mensagens = limparMensagens(corpo?.mensagens);
  if (!mensagens) return json({ erro: 'Conversa inválida ou longa demais.' }, 400);

  // Limite de uso
  const limitePessoa = numero(env.LIMITE_POR_DIA, 40);
  const limiteGlobal = numero(env.LIMITE_GLOBAL_DIA, 1000);
  let restantes = null;
  if (env.LIMITES) {
    const dia = new Date().toISOString().slice(0, 10);
    const ip = request.headers.get('CF-Connecting-IP') || 'desconhecido';
    const chavePessoa = `p:${dia}:${ip}`;
    const chaveGlobal = `g:${dia}`;
    const [usadoPessoa, usadoGlobal] = await Promise.all([
      env.LIMITES.get(chavePessoa).then((v) => Number(v) || 0),
      env.LIMITES.get(chaveGlobal).then((v) => Number(v) || 0),
    ]);
    if (usadoGlobal >= limiteGlobal) {
      return json({ erro: 'O chat atingiu o limite gratuito de hoje. Volte amanhã, ou monte a rotina pelo formulário em "Minha semana".', limite: true }, 429);
    }
    if (usadoPessoa >= limitePessoa) {
      return json({ erro: 'Você usou todas as mensagens de hoje. Volte amanhã, ou ajuste a rotina pelo formulário em "Minha semana".', limite: true, restantes: 0 }, 429);
    }
    const ttl = { expirationTtl: 60 * 60 * 48 };
    await Promise.all([
      env.LIMITES.put(chavePessoa, String(usadoPessoa + 1), ttl),
      env.LIMITES.put(chaveGlobal, String(usadoGlobal + 1), ttl),
    ]);
    restantes = limitePessoa - usadoPessoa - 1;
  }

  const instrucoes = montarInstrucoes(corpo);
  const modelo = env.GEMINI_MODEL || 'gemini-flash-latest';
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelo)}:generateContent`;

  let resp;
  try {
    resp = await fetchFn(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: instrucoes }] },
        contents: paraGemini(mensagens),
        generationConfig: { temperature: 0.7, maxOutputTokens: 8192 },
      }),
      signal: AbortSignal.timeout(TEMPO_LIMITE_IA_MS),
    });
  } catch (e) {
    const demorou = e?.name === 'TimeoutError' || e?.name === 'AbortError';
    console.error('[chat] falha ao chamar a IA:', e?.name, e?.message);
    return json({ erro: demorou ? 'A IA demorou demais pra responder. Tente de novo.' : 'Não consegui falar com a IA agora. Tente de novo em instantes.' }, demorou ? 504 : 502);
  }

  if (!resp.ok) {
    const detalhe = await resp.text().catch(() => '');
    console.error('[chat] IA respondeu', resp.status, modelo, detalhe.slice(0, 500));
  }
  if (resp.status === 429) {
    return json({ erro: 'A IA está sem fôlego agora (limite gratuito). Tente de novo em alguns minutos, ou use o formulário em "Minha semana".', limite: true }, 429);
  }
  if (!resp.ok) {
    return json({ erro: `A IA respondeu com erro (código ${resp.status}). Tente de novo em instantes.` }, 502);
  }

  const dados = await resp.json().catch(() => null);
  const partes = dados?.candidates?.[0]?.content?.parts || [];
  const texto = partes.filter((p) => !p.thought && typeof p.text === 'string').map((p) => p.text).join('').trim();
  if (!texto) {
    console.error('[chat] resposta vazia da IA:', JSON.stringify(dados).slice(0, 500));
    return json({ erro: 'A IA não conseguiu responder essa. Tente reformular a mensagem.' }, 502);
  }

  return json({ texto, restantes });
}

function montarInstrucoes(corpo) {
  let extra = '';
  const hoje = typeof corpo?.hoje === 'string' ? corpo.hoje.slice(0, 60) : '';
  if (hoje) extra += `\n\nCONTEXTO\nHoje é ${hoje}.`;
  if (corpo?.rotinaAtual && typeof corpo.rotinaAtual === 'object') {
    const r = JSON.stringify(corpo.rotinaAtual);
    if (r.length <= MAX_CHARS_ROTINA) {
      extra += `\nRotina atual da pessoa (o que está na tela "Minha semana", pode ter sido editada à mão):\n${r}`;
    }
  }
  return SYSTEM_PROMPT + extra;
}

function limparMensagens(lista) {
  if (!Array.isArray(lista) || lista.length === 0) return null;
  const recentes = lista.slice(-MAX_MENSAGENS);
  let total = 0;
  const saida = [];
  for (const m of recentes) {
    if (!m || (m.papel !== 'pessoa' && m.papel !== 'ia') || typeof m.texto !== 'string') return null;
    const texto = m.texto.slice(0, MAX_CHARS_MENSAGEM);
    total += texto.length;
    saida.push({ papel: m.papel, texto });
  }
  if (total > MAX_CHARS_TOTAL) return null;
  if (saida[saida.length - 1].papel !== 'pessoa') return null;
  return saida;
}

// Gemini espera papéis "user"/"model", começando por "user" e alternando.
function paraGemini(mensagens) {
  const contents = [];
  for (const m of mensagens) {
    const role = m.papel === 'pessoa' ? 'user' : 'model';
    const ultimo = contents[contents.length - 1];
    if (ultimo && ultimo.role === role) ultimo.parts[0].text += `\n\n${m.texto}`;
    else contents.push({ role, parts: [{ text: m.texto }] });
  }
  if (contents[0].role !== 'user') contents.unshift({ role: 'user', parts: [{ text: 'Oi!' }] });
  return contents;
}

function numero(valor, padrao) {
  const n = Number(valor);
  return Number.isFinite(n) && n > 0 ? n : padrao;
}

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}
