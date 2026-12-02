// Conexão com o Google Agenda, direto do navegador (sem servidor).
// Permissão principal: calendar.app.created — o site só consegue criar as próprias
// agendas e mexer nelas ("Minha Rotina"). Não vê nem mexe no resto.
// Junto: calendar.calendarlist.readonly — só a LISTA de agendas (nomes), pra achar a
// "Minha Rotina" em outro aparelho e não criar outra repetida. Não dá acesso a eventos.
// Permissão opcional: calendar.events.readonly — só quando a pessoa pede pra IA
// analisar a agenda dela. É só leitura: nada fora da "Minha Rotina" é alterado.

import { NOME_AGENDA, montarEventosGoogle, rotinaDosEventosGoogle } from './rotina.js';

const ESCOPO_APP = 'https://www.googleapis.com/auth/calendar.app.created';
const ESCOPO_LISTA = 'https://www.googleapis.com/auth/calendar.calendarlist.readonly';
const ESCOPO = `${ESCOPO_APP} ${ESCOPO_LISTA}`;
export const ESCOPO_LEITURA = 'https://www.googleapis.com/auth/calendar.events.readonly';
// Pra procurar a rotina em outras agendas: ler eventos + ver a lista de agendas.
export const ESCOPO_IMPORTAR = `${ESCOPO_LEITURA} https://www.googleapis.com/auth/calendar.calendarlist.readonly`;
// Tudo de uma vez: o navegador só abre a janela do Google se ela vier direto de um toque,
// então quem precisa de mais de uma permissão pede todas juntas, numa janela só.
export const ESCOPO_COMPLETO = `${ESCOPO} ${ESCOPO_LEITURA}`;
const API = 'https://www.googleapis.com/calendar/v3';
const CHAVE_AGENDA = 'rotinaLeve.agendaId';
// Marca gravada na descrição da agenda: só mexemos em agendas que têm essa marca.
const MARCA = 'Rotina criada pelo Rotina Leve.';

export function googleDisponivel() {
  return Boolean(window.google?.accounts?.oauth2);
}

/** Abre a janela "Entrar com Google" e devolve um token de acesso (vale ~1h). */
export function pedirAcesso(clientId, escopo = ESCOPO) {
  return new Promise((resolve, reject) => {
    const cliente = window.google.accounts.oauth2.initTokenClient({
      client_id: clientId,
      scope: escopo,
      callback: (r) => {
        if (r.error) reject(new Error(r.error_description || r.error));
        else if (!window.google.accounts.oauth2.hasGrantedAllScopes(r, ...escopo.split(' '))) {
          reject(new Error('Sem essa permissão do Google não dá pra continuar. Tente de novo e marque a opção da agenda.'));
        } else resolve(r.access_token);
      },
      error_callback: (e) => reject(new Error(
        e?.type === 'popup_closed' ? 'A janela do Google foi fechada antes de terminar.'
          : e?.type === 'popup_failed_to_open' ? 'O navegador bloqueou a janela do Google. Permita janelas (pop-ups) para este site e tente de novo.'
            : 'Não foi possível abrir o login do Google.',
      )),
    });
    cliente.requestAccessToken();
  });
}

async function chamar(token, caminho, opcoes = {}) {
  const resp = await fetch(`${API}${caminho}`, {
    ...opcoes,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(opcoes.headers || {}) },
  });
  if (resp.status === 204) return null;
  const dados = await resp.json().catch(() => null);
  if (!resp.ok) {
    const erro = new Error(dados?.error?.message || `Erro ${resp.status} no Google Agenda`);
    erro.status = resp.status;
    throw erro;
  }
  return dados;
}

function lerLocal(chave) {
  try { return localStorage.getItem(chave); } catch { return null; }
}
function gravarLocal(chave, valor) {
  try { localStorage.setItem(chave, valor); } catch { /* sem armazenamento: tudo bem */ }
}

/** Acha a agenda "Minha Rotina" criada antes por este site (ou null). */
async function acharAgenda(token) {
  const salvo = lerLocal(CHAVE_AGENDA);
  if (salvo) {
    try {
      const cal = await chamar(token, `/calendars/${encodeURIComponent(salvo)}`);
      if (cal?.description?.includes(MARCA)) return salvo;
    } catch (e) {
      if (e.status !== 404 && e.status !== 403) throw e;
    }
  }
  // Outro aparelho ou navegador: procura na lista de agendas uma criada pelo site.
  let pagina;
  do {
    const q = new URLSearchParams({ maxResults: '250', minAccessRole: 'owner' });
    if (pagina) q.set('pageToken', pagina);
    const lista = await chamar(token, `/users/me/calendarList?${q}`);
    const achada = (lista?.items || []).find((c) => c.description?.includes(MARCA))
      || (lista?.items || []).find((c) => c.summary === NOME_AGENDA);
    if (achada) {
      // Confirma pela agenda em si (a descrição da lista pode vir vazia).
      const cal = await chamar(token, `/calendars/${encodeURIComponent(achada.id)}`).catch(() => null);
      if (cal?.description?.includes(MARCA)) {
        gravarLocal(CHAVE_AGENDA, achada.id);
        return achada.id;
      }
    }
    pagina = lista?.nextPageToken;
  } while (pagina);
  return null;
}

/** Acha a agenda do site ou cria uma nova. */
async function obterAgenda(token, timeZone) {
  const existente = await acharAgenda(token);
  if (existente) return existente;
  const nova = await chamar(token, '/calendars', {
    method: 'POST',
    body: JSON.stringify({ summary: NOME_AGENDA, description: MARCA, timeZone }),
  });
  gravarLocal(CHAVE_AGENDA, nova.id);
  return nova.id;
}

async function listarEventos(token, agendaId) {
  let pagina;
  const itens = [];
  do {
    const q = new URLSearchParams({ maxResults: '250', showDeleted: 'false' });
    if (pagina) q.set('pageToken', pagina);
    const r = await chamar(token, `/calendars/${encodeURIComponent(agendaId)}/events?${q}`);
    itens.push(...(r?.items || []));
    pagina = r?.nextPageToken;
  } while (pagina);
  return itens;
}

async function apagarEventos(token, agendaId, aoProgredir) {
  const ids = (await listarEventos(token, agendaId)).map((ev) => ev.id);
  for (let i = 0; i < ids.length; i++) {
    aoProgredir?.(`Limpando a rotina antiga (${i + 1}/${ids.length})…`);
    try {
      await chamar(token, `/calendars/${encodeURIComponent(agendaId)}/events/${encodeURIComponent(ids[i])}`, { method: 'DELETE' });
    } catch (e) {
      if (e.status !== 404 && e.status !== 410) throw e;
    }
  }
}

/**
 * Manda a rotina pra agenda "Minha Rotina": apaga o que o site colocou antes
 * e cria os eventos de novo. Os outros calendários da pessoa não são tocados.
 */
export async function enviarRotina(token, rotina, { hoje, timeZone, linkSite, aoProgredir }) {
  aoProgredir?.('Preparando a agenda "Minha Rotina"…');
  const agendaId = await obterAgenda(token, timeZone);
  await apagarEventos(token, agendaId, aoProgredir);
  const eventos = montarEventosGoogle(rotina, { hoje, timeZone, linkSite });
  for (let i = 0; i < eventos.length; i++) {
    aoProgredir?.(`Criando atividades (${i + 1}/${eventos.length})…`);
    await chamar(token, `/calendars/${encodeURIComponent(agendaId)}/events`, {
      method: 'POST',
      body: JSON.stringify(eventos[i]),
    });
  }
  return { agendaId, total: rotina.eventos.length, pontuais: (rotina.excecoes?.length || 0) + (rotina.avulsos?.length || 0) };
}

/**
 * Apaga a agenda "Minha Rotina" que este site criou, com todos os eventos dela.
 * Devolve false se não encontrou nenhuma. Outras agendas nunca são tocadas.
 */
export async function removerRotina(token) {
  const agendaId = await acharAgenda(token);
  if (!agendaId) return false;
  await chamar(token, `/calendars/${encodeURIComponent(agendaId)}`, { method: 'DELETE' });
  try { localStorage.removeItem(CHAVE_AGENDA); } catch { /* ok */ }
  return true;
}

/**
 * Lê a agenda "Minha Rotina" e remonta a rotina a partir dela.
 * Devolve null se a pessoa ainda não tem agenda criada pelo site.
 */
export async function buscarRotina(token) {
  const agendaId = await acharAgenda(token);
  if (!agendaId) return null;
  const itens = await listarEventos(token, agendaId);
  return rotinaDosEventosGoogle(itens);
}

/**
 * Lê (só leitura) os compromissos da agenda principal da pessoa nos próximos dias.
 * Usado quando ela pede pra IA analisar a agenda.
 */
export async function lerCompromissos(token, { dias = 14 } = {}) {
  const agora = new Date();
  const ate = new Date(agora.getTime() + dias * 24 * 60 * 60 * 1000);
  const q = new URLSearchParams({
    singleEvents: 'true', orderBy: 'startTime', maxResults: '250',
    timeMin: agora.toISOString(), timeMax: ate.toISOString(),
  });
  const r = await chamar(token, `/calendars/primary/events?${q}`);
  return r?.items || [];
}

/**
 * Procura atividades que se repetem toda semana nas OUTRAS agendas da pessoa
 * (as que não foram criadas pelo site) e monta uma rotina com elas.
 * Só leitura: nada nessas agendas é alterado. Ao mandar, o site cria a "Minha Rotina" nova.
 */
export async function importarDeOutrasAgendas(token) {
  const lista = await chamar(token, `/users/me/calendarList?${new URLSearchParams({ maxResults: '250', minAccessRole: 'owner' })}`);
  const agendas = (lista?.items || []).filter((c) => !c.description?.includes(MARCA));
  const itens = [];
  const origens = new Set();
  const agora = new Date().toISOString();
  for (const agenda of agendas) {
    let pagina;
    do {
      const q = new URLSearchParams({ singleEvents: 'false', timeMin: agora, maxResults: '250' });
      if (pagina) q.set('pageToken', pagina);
      const r = await chamar(token, `/calendars/${encodeURIComponent(agenda.id)}/events?${q}`).catch(() => null);
      for (const ev of r?.items || []) {
        const semanal = (ev.recurrence || []).some((x) => x.startsWith('RRULE:') && x.includes('FREQ=WEEKLY'));
        const minha = ev.organizer?.self !== false; // convites de outras pessoas ficam de fora
        if (semanal && minha && ev.start?.dateTime && ev.status !== 'cancelled') {
          // Exceções e remarcações antigas da pessoa não vêm junto: só a atividade da semana.
          itens.push({ ...ev, recurrence: ev.recurrence.filter((x) => x.startsWith('RRULE:')), extendedProperties: undefined });
          origens.add(agenda.primary ? 'principal' : (agenda.summaryOverride || agenda.summary || agenda.id));
        }
      }
      pagina = r?.nextPageToken;
    } while (pagina);
  }
  const resultado = rotinaDosEventosGoogle(itens, { externo: true });
  return { ...resultado, origens: [...origens] };
}
