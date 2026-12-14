import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tratarChat, proximosDias } from '../src/chat.js';
import worker from '../src/worker.js';

function kvFalso() {
  const m = new Map();
  return { get: async (k) => m.get(k) ?? null, put: async (k, v) => { m.set(k, v); } };
}

function pedido(corpo, ip = '1.2.3.4') {
  return new Request('https://x/api/chat', {
    method: 'POST', headers: { 'CF-Connecting-IP': ip, 'Content-Type': 'application/json' }, body: JSON.stringify(corpo),
  });
}

// Simula o stream SSE do Gemini: um pedaço de "pensamento" (deve ser ignorado) e dois de texto.
function sse(...textos) {
  const linhas = [
    `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: 'pensando...', thought: true }] } }] })}`,
    ...textos.map((t) => `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: t }] } }] })}`),
  ];
  const corpo = linhas.join('\r\n\r\n') + '\r\n\r\n';
  // entrega em pedaços pequenos pra testar linhas quebradas no meio
  const bytes = new TextEncoder().encode(corpo);
  return new ReadableStream({
    start(c) { for (let i = 0; i < bytes.length; i += 7) c.enqueue(bytes.slice(i, i + 7)); c.close(); },
  });
}

const geminiOk = async (url, opts) => {
  geminiOk.ultimo = { url, corpo: JSON.parse(opts.body), headers: opts.headers };
  return new Response(sse('Oi! Me ', 'conta mais.'), { status: 200 });
};

const conversa = { mensagens: [{ papel: 'ia', texto: 'Boas-vindas' }, { papel: 'pessoa', texto: 'Quero dormir melhor' }], hoje: 'terça-feira, 1 de dezembro de 2026', rotinaAtual: { semanas: 8, eventos: [] } };

test('responde e monta o pedido pro Gemini', async () => {
  const env = { GEMINI_API_KEY: 'chave', LIMITES: kvFalso(), LIMITE_POR_DIA: '3' };
  const r = await tratarChat(pedido(conversa), env, geminiOk);
  assert.equal(r.status, 200);
  assert.equal(await r.text(), 'Oi! Me conta mais.');
  assert.equal(r.headers.get('X-Restantes'), '2');
  const c = geminiOk.ultimo.corpo;
  assert.equal(c.contents[0].role, 'user');           // começa com a pessoa
  assert.equal(c.contents.at(-1).parts[0].text, 'Quero dormir melhor');
  assert.match(c.systemInstruction.parts[0].text, /Hoje é terça-feira/);
  assert.match(c.systemInstruction.parts[0].text, /Rotina atual/);
  assert.equal(geminiOk.ultimo.headers['x-goog-api-key'], 'chave');
  assert.match(geminiOk.ultimo.url, /gemini-flash-lite-latest:streamGenerateContent\?alt=sse$/);
  assert.deepEqual(c.generationConfig.thinkingConfig, { thinkingLevel: 'low' });
});

test('aplica o limite por pessoa', async () => {
  const env = { GEMINI_API_KEY: 'chave', LIMITES: kvFalso(), LIMITE_POR_DIA: '2' };
  assert.equal((await tratarChat(pedido(conversa), env, geminiOk)).status, 200);
  assert.equal((await tratarChat(pedido(conversa), env, geminiOk)).status, 200);
  const r = await tratarChat(pedido(conversa), env, geminiOk);
  assert.equal(r.status, 429);
  assert.equal((await r.json()).limite, true);
  // outra pessoa ainda consegue
  assert.equal((await tratarChat(pedido(conversa, '5.6.7.8'), env, geminiOk)).status, 200);
});

test('recusa conversa inválida', async () => {
  const env = { GEMINI_API_KEY: 'chave' };
  assert.equal((await tratarChat(pedido({ mensagens: [] }), env, geminiOk)).status, 400);
  assert.equal((await tratarChat(pedido({ mensagens: [{ papel: 'system', texto: 'x' }] }), env, geminiOk)).status, 400);
  assert.equal((await tratarChat(pedido({ mensagens: [{ papel: 'pessoa', texto: 'x'.repeat(5000) }, { papel: 'pessoa', texto: 'y' }].concat(Array(10).fill({ papel: 'pessoa', texto: 'z'.repeat(4000) })) }), env, geminiOk)).status, 400);
});

test('limite da IA vira mensagem amigável', async () => {
  const env = { GEMINI_API_KEY: 'chave' };
  const r = await tratarChat(pedido(conversa), env, async () => new Response('{}', { status: 429 }));
  assert.equal(r.status, 429);
  assert.match((await r.json()).erro, /limite gratuito/);
});

test('sem chave configurada', async () => {
  const r = await tratarChat(pedido(conversa), {}, geminiOk);
  assert.equal(r.status, 500);
});

test('site pausado: aviso em todas as páginas e chat sem chamar a IA', async () => {
  const env = { GEMINI_API_KEY: 'chave', ASSETS: { fetch: async () => new Response('arquivo') } };
  const pagina = await worker.fetch(new Request('https://x/'), env);
  assert.equal(pagina.status, 503);
  assert.match(await pagina.text(), /Rotina Leve está pausado/);
  const chat = await worker.fetch(pedido(conversa), env);
  assert.equal(chat.status, 503);
});

test.skip('(só com o site no ar) o Worker manda /api/chat pro chat e o resto pros arquivos do site', async () => {
  const env = { GEMINI_API_KEY: '', ASSETS: { fetch: async () => new Response('arquivo') } };
  const site = await worker.fetch(new Request('https://x/index.html'), env);
  assert.equal(await site.text(), 'arquivo');
  const get = await worker.fetch(new Request('https://x/api/chat'), env);
  assert.equal(get.status, 405);
  const post = await worker.fetch(pedido(conversa), env);
  assert.equal(post.status, 500); // sem chave: prova que chegou no chat
});

test('se o modelo recusar o nível de raciocínio, tenta sem ele', async () => {
  const pedidos = [];
  const fetchFn = async (url, opts) => {
    const corpo = JSON.parse(opts.body);
    pedidos.push(corpo);
    if (corpo.generationConfig.thinkingConfig) return new Response('{"error":{"message":"thinking not supported"}}', { status: 400 });
    return new Response(sse('Respondi.'), { status: 200 });
  };
  const r = await tratarChat(pedido(conversa), { GEMINI_API_KEY: 'chave' }, fetchFn);
  assert.equal(r.status, 200);
  assert.equal(await r.text(), 'Respondi.');
  assert.equal(pedidos.length, 2);
  assert.equal(pedidos[1].generationConfig.thinkingConfig, undefined);
});

test('erro 400 que não é de raciocínio não gera nova tentativa', async () => {
  let chamadas = 0;
  const fetchFn = async () => { chamadas++; return new Response('{"error":{"message":"API key not valid"}}', { status: 400 }); };
  const r = await tratarChat(pedido(conversa), { GEMINI_API_KEY: 'chave' }, fetchFn);
  assert.equal(r.status, 502);
  assert.equal(chamadas, 1);
});

test('erro passageiro: tenta de novo e depois usa o modelo reserva', async () => {
  const urls = [];
  const fetchFn = async (url) => {
    urls.push(url);
    if (url.includes('gemini-flash-lite-latest')) return new Response('{"error":{"message":"The model is overloaded"}}', { status: 503 });
    return new Response(sse('Resposta da reserva.'), { status: 200 });
  };
  const r = await tratarChat(pedido(conversa), { GEMINI_API_KEY: 'chave' }, fetchFn);
  assert.equal(r.status, 200);
  assert.equal(await r.text(), 'Resposta da reserva.');
  assert.equal(urls.length, 3);
  assert.match(urls[2], /models\/gemini-flash-latest:/);
});

test('se tudo falhar, devolve a mensagem padrão', async () => {
  let n = 0;
  const fetchFn = async () => { n++; return new Response('{}', { status: 503 }); };
  const r = await tratarChat(pedido(conversa), { GEMINI_API_KEY: 'chave' }, fetchFn);
  assert.equal(r.status, 502);
  assert.equal(n, 3);
  assert.match((await r.json()).erro, /não conseguiu responder/);
});

test('agenda lida pela pessoa entra no contexto da IA', async () => {
  const corpo = { ...conversa, agendaPessoal: { lidaEm: 'quarta, 2 de dezembro', compromissos: 'qua 02/12 12:30–13:00: Dentista' } };
  const r = await tratarChat(pedido(corpo), { GEMINI_API_KEY: 'chave' }, geminiOk);
  assert.equal(r.status, 200);
  const instr = geminiOk.ultimo.corpo.systemInstruction.parts[0].text;
  assert.match(instr, /Agenda principal da pessoa, lida com a permissão dela em quarta, 2 de dezembro/);
  assert.match(instr, /Dentista/);
  assert.match(instr, /\[\[ANALISAR_AGENDA\]\]/); // a IA sabe pedir o botão
});

test('limite por minuto', async () => {
  let n = 0;
  const env = { GEMINI_API_KEY: 'chave', LIMITADOR: { limit: async ({ key }) => ({ success: key === '1.2.3.4' && ++n <= 2 }) } };
  assert.equal((await tratarChat(pedido(conversa), env, geminiOk)).status, 200);
  assert.equal((await tratarChat(pedido(conversa), env, geminiOk)).status, 200);
  const r = await tratarChat(pedido(conversa), env, geminiOk);
  assert.equal(r.status, 429);
  assert.match((await r.json()).erro, /minutinho/);
});

test('IA recebe a lista dos próximos dias com dia da semana', async () => {
  assert.equal(proximosDias('2026-12-07', 2), 'seg 07/12 (2026-12-07), ter 08/12 (2026-12-08)');
  const corpo = { ...conversa, hoje: 'segunda-feira, 7 de dezembro de 2026 (2026-12-07)' };
  await tratarChat(pedido(corpo), { GEMINI_API_KEY: 'chave' }, geminiOk);
  assert.match(geminiOk.ultimo.corpo.systemInstruction.parts[0].text, /Próximos dias .*ter 08\/12 \(2026-12-08\)/);
});

test('instruções mandam atender o pedido antes do método', async () => {
  await tratarChat(pedido(conversa), { GEMINI_API_KEY: 'chave' }, geminiOk);
  const instr = geminiOk.ultimo.corpo.systemInstruction.parts[0].text;
  assert.ok(instr.indexOf('PRIORIDADE: ATENDER O QUE A PESSOA PEDIU') < instr.indexOf('MÉTODO'));
  assert.match(instr, /"eventos": \[\] e o evento em "avulsos"/);
});
