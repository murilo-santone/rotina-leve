// POST /api/chat — conversa com a IA (Gemini), guardando a chave no servidor.
// Chamado pelo src/worker.js. Variáveis de ambiente (Cloudflare → Worker → Configurações):
//   GEMINI_API_KEY   (obrigatória, segredo)  chave do Google AI Studio
//   GEMINI_MODEL     (opcional)              padrão: gemini-flash-lite-latest
//   GEMINI_MODELO_RESERVA (opcional)         usado se o principal falhar, padrão gemini-flash-latest
//   GEMINI_RACIOCINIO(opcional)              nível de raciocínio, padrão low ("" desliga)
//   LIMITE_POR_DIA   (opcional)              mensagens por pessoa por dia, padrão 40
//   LIMITE_GLOBAL_DIA(opcional)              mensagens no site todo por dia, padrão 1000
//   LIMITES          (binding KV, opcional)  limite por dia; sem ele, só vale o limite por minuto
//   LIMITADOR        (binding ratelimits)    limite por minuto, configurado no wrangler.jsonc

import { SYSTEM_PROMPT } from '../lib/prompt.js';

const MAX_MENSAGENS = 30;        // histórico enviado à IA
const MAX_CHARS_MENSAGEM = 4000;
const MAX_CHARS_TOTAL = 40000;
const MAX_CHARS_ROTINA = 20000;
const MAX_CHARS_AGENDA = 12000;
const TEMPO_LIMITE_IA_MS = 60000;
const ESPERA_NOVA_TENTATIVA_MS = 1200;
const ERROS_PASSAGEIROS = new Set([429, 500, 502, 503, 504]);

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

  // Limite por minuto (binding "ratelimits" do wrangler.jsonc): evita rajadas e abuso.
  const ip = request.headers.get('CF-Connecting-IP') || 'desconhecido';
  if (env.LIMITADOR) {
    const { success } = await env.LIMITADOR.limit({ key: ip });
    if (!success) {
      return json({ erro: 'Calma, muitas mensagens seguidas! Espere um minutinho e tente de novo.', limite: true }, 429);
    }
  }

  // Limite por dia (opcional, precisa do KV "LIMITES")
  const limitePessoa = numero(env.LIMITE_POR_DIA, 40);
  const limiteGlobal = numero(env.LIMITE_GLOBAL_DIA, 1000);
  let restantes = null;
  if (env.LIMITES) {
    const dia = new Date().toISOString().slice(0, 10);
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
  // Principal: Flash-Lite (rápido e menos disputado na cota grátis). Reserva: Flash.
  const modelo = env.GEMINI_MODEL || 'gemini-flash-lite-latest';
  const reserva = env.GEMINI_MODELO_RESERVA ?? 'gemini-flash-latest'; // "" desliga
  const raciocinio = env.GEMINI_RACIOCINIO ?? 'low'; // "" desliga o ajuste

  const chamar = (nomeModelo, comRaciocinio) => {
    const generationConfig = { maxOutputTokens: 8192 };
    if (comRaciocinio) generationConfig.thinkingConfig = { thinkingLevel: raciocinio };
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(nomeModelo)}:streamGenerateContent?alt=sse`;
    return fetchFn(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: instrucoes }] },
        contents: paraGemini(mensagens),
        generationConfig,
      }),
      signal: AbortSignal.timeout(TEMPO_LIMITE_IA_MS),
    });
  };

  // Uma tentativa num modelo; se ele não aceitar o nível de raciocínio, repete sem.
  const tentar = async (nomeModelo) => {
    let r = await chamar(nomeModelo, Boolean(raciocinio));
    if (r.status === 400 && raciocinio) {
      const detalhe = await r.clone().text().catch(() => '');
      if (/thinking/i.test(detalhe)) {
        console.error('[chat] IA recusou thinkingLevel, tentando sem:', nomeModelo, detalhe.slice(0, 300));
        r = await chamar(nomeModelo, false);
      }
    }
    return r;
  };

  // Erros passageiros do Google (sobrecarga, cota do minuto): tenta de novo e depois o modelo reserva.
  const plano = [
    { modelo, espera: 0 },
    { modelo, espera: ESPERA_NOVA_TENTATIVA_MS },
    ...(reserva && reserva !== modelo ? [{ modelo: reserva, espera: 0 }] : []),
  ];
  let resp = null;
  let ultimoErro = null;
  for (const passo of plano) {
    if (passo.espera) await new Promise((ok) => setTimeout(ok, passo.espera));
    try {
      resp = await tentar(passo.modelo);
    } catch (e) {
      ultimoErro = e;
      resp = null;
      const demorou = e?.name === 'TimeoutError' || e?.name === 'AbortError';
      console.error('[chat] falha ao chamar a IA:', passo.modelo, e?.name, e?.message);
      if (demorou) break; // já esperamos muito; não vale repetir
      continue;
    }
    if (resp.ok) {
      if (passo.modelo !== modelo) console.error('[chat] respondido pelo modelo reserva:', passo.modelo);
      break;
    }
    const detalhe = await resp.clone().text().catch(() => '');
    console.error('[chat] IA respondeu', resp.status, passo.modelo, detalhe.slice(0, 500));
    if (!ERROS_PASSAGEIROS.has(resp.status)) break;
  }

  if (!resp) {
    const demorou = ultimoErro?.name === 'TimeoutError' || ultimoErro?.name === 'AbortError';
    return json({ erro: demorou ? 'A IA demorou demais pra responder. Tente de novo.' : 'Não consegui falar com a IA agora. Tente de novo em instantes.' }, demorou ? 504 : 502);
  }
  if (!resp.ok) {
    if (resp.status === 429) {
      return json({ erro: 'A IA está sem fôlego agora (limite gratuito). Tente de novo em alguns minutos, ou use o formulário em "Minha semana".', limite: true }, 429);
    }
    return json({ erro: 'A IA não conseguiu responder agora. Tente de novo em instantes.' }, 502);
  }

  // Repassa só o texto da resposta, pedaço por pedaço, enquanto a IA escreve.
  const headers = { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' };
  if (restantes !== null) headers['X-Restantes'] = String(restantes);
  return new Response(textoDoStream(resp.body), { status: 200, headers });
}

/** Converte o stream SSE do Gemini num stream só com o texto. */
export function textoDoStream(corpoSse) {
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  let buffer = '';
  let escreveu = false;
  const processarLinha = (linha, controller) => {
    if (!linha.startsWith('data:')) return;
    const bruto = linha.slice(5).trim();
    if (!bruto || bruto === '[DONE]') return;
    let dados;
    try { dados = JSON.parse(bruto); } catch { return; }
    const partes = dados?.candidates?.[0]?.content?.parts || [];
    const texto = partes.filter((p) => !p.thought && typeof p.text === 'string').map((p) => p.text).join('');
    if (texto) { escreveu = true; controller.enqueue(encoder.encode(texto)); }
    const fim = dados?.candidates?.[0]?.finishReason;
    if (fim && fim !== 'STOP') console.error('[chat] resposta terminou com', fim);
  };
  return corpoSse.pipeThrough(new TransformStream({
    transform(pedaco, controller) {
      buffer += decoder.decode(pedaco, { stream: true });
      const linhas = buffer.split(/\r?\n/);
      buffer = linhas.pop();
      for (const l of linhas) processarLinha(l, controller);
    },
    flush(controller) {
      buffer += decoder.decode();
      for (const l of buffer.split(/\r?\n/)) processarLinha(l, controller);
      if (!escreveu) console.error('[chat] resposta vazia da IA');
    },
  }));
}

function montarInstrucoes(corpo) {
  let extra = '';
  const hoje = typeof corpo?.hoje === 'string' ? corpo.hoje.slice(0, 80) : '';
  if (hoje) {
    extra += `\n\nCONTEXTO\nHoje é ${hoje}.`;
    const iso = /(\d{4}-\d{2}-\d{2})/.exec(hoje)?.[1];
    if (iso) extra += `\nPróximos dias (use pra acertar o dia da semana): ${proximosDias(iso, 28)}.`;
  }
  const agenda = corpo?.agendaPessoal;
  if (agenda && typeof agenda.compromissos === 'string') {
    const lidaEm = typeof agenda.lidaEm === 'string' ? agenda.lidaEm.slice(0, 60) : '';
    extra += `\nAgenda principal da pessoa, lida com a permissão dela${lidaEm ? ` em ${lidaEm}` : ''} (próximos 14 dias, só leitura; "repete" = evento recorrente, "livre" = não marca ocupado):\n${agenda.compromissos.slice(0, MAX_CHARS_AGENDA)}`;
  }
  if (corpo?.rotinaAtual && typeof corpo.rotinaAtual === 'object') {
    const r = JSON.stringify(corpo.rotinaAtual);
    if (r.length <= MAX_CHARS_ROTINA) {
      extra += `\nRotina atual da pessoa (o que está na tela "Minha semana", pode ter sido editada à mão):\n${r}`;
    }
  }
  return SYSTEM_PROMPT + extra;
}

const SIGLAS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
/** "qua 02/12 (2026-12-02), qui 03/12 (2026-12-03), ..." a partir de uma data AAAA-MM-DD. */
export function proximosDias(iso, n) {
  const [y, m, d] = iso.split('-').map(Number);
  const base = Date.UTC(y, m - 1, d);
  if (Number.isNaN(base)) return '';
  const dias = [];
  for (let i = 0; i < n; i++) {
    const dt = new Date(base + i * 86400000);
    const ymd = dt.toISOString().slice(0, 10);
    dias.push(`${SIGLAS[dt.getUTCDay()]} ${ymd.slice(8, 10)}/${ymd.slice(5, 7)} (${ymd})`);
  }
  return dias.join(', ');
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
