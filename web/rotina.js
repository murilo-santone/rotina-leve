// Lógica pura da rotina: ler o bloco da IA, validar e gerar eventos do Google Agenda.
// Sem dependências; funciona no navegador e no Node (testes).

export const DIAS = ['seg', 'ter', 'qua', 'qui', 'sex', 'sab', 'dom'];

export const NOMES_DIAS = {
  seg: 'Segunda', ter: 'Terça', qua: 'Quarta', qui: 'Quinta', sex: 'Sexta', sab: 'Sábado', dom: 'Domingo',
};

// Índice JS (Date.getUTCDay): 0 = domingo
const INDICE_DIA = { dom: 0, seg: 1, ter: 2, qua: 3, qui: 4, sex: 5, sab: 6 };
const BYDAY = { dom: 'SU', seg: 'MO', ter: 'TU', qua: 'WE', qui: 'TH', sex: 'FR', sab: 'SA' };

// cor: cor no site; google: colorId de evento do Google Agenda
export const TIPOS = {
  foco: { nome: 'Foco', google: '9' },
  minimo: { nome: 'Mínimo do dia', google: '5' },
  saude: { nome: 'Saúde', google: '10' },
  estudo: { nome: 'Estudo / idioma', google: '7' },
  revisao: { nome: 'Revisão semanal', google: '3' },
  desligar: { nome: 'Desligar', google: '8' },
  compromisso: { nome: 'Compromisso', google: '2' },
  outro: { nome: 'Outro', google: '1' },
};

export const NOME_AGENDA = 'Minha Rotina';
export const MAX_AVISOS_DIA = 4;
export const SEMANAS_PADRAO = 4;
export const OPCOES_SEMANAS = [
  { semanas: 2, nome: '2 semanas' },
  { semanas: 4, nome: '1 mês (4 semanas)' },
  { semanas: 8, nome: '2 meses (8 semanas)' },
  { semanas: 12, nome: '3 meses (12 semanas)' },
];

const BLOCO = /```rotina\s*([\s\S]*?)```/i;

/** Separa o texto da conversa do bloco ```rotina```. */
export function extrairBlocoRotina(texto) {
  const m = BLOCO.exec(texto || '');
  if (!m) return { textoLimpo: (texto || '').trim(), dados: null, erroJson: false };
  const textoLimpo = (texto.slice(0, m.index) + texto.slice(m.index + m[0].length)).trim();
  try {
    return { textoLimpo, dados: JSON.parse(m[1]), erroJson: false };
  } catch {
    return { textoLimpo, dados: null, erroJson: true };
  }
}

function normalizarDia(d) {
  if (typeof d !== 'string') return null;
  const k = d.normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase().slice(0, 3);
  return INDICE_DIA[k] !== undefined ? k : null;
}

function normalizarHora(h) {
  if (typeof h !== 'string') return null;
  const m = /^(\d{1,2}):(\d{2})$/.exec(h.trim());
  if (!m) return null;
  const hh = Number(m[1]);
  const mm = Number(m[2]);
  if (hh > 23 || mm > 59) return null;
  return `${String(hh).padStart(2, '0')}:${m[2]}`;
}

function normalizarData(d) {
  if (typeof d !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(d.trim())) return null;
  const dt = parseData(d.trim());
  return Number.isNaN(dt.getTime()) || formatarData(dt) !== d.trim() ? null : d.trim();
}

const CHAVE_DO_INDICE = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sab'];

/** Dia da semana (seg, ter...) de uma data YYYY-MM-DD. */
export function diaDaData(ymd) {
  return CHAVE_DO_INDICE[parseData(ymd).getUTCDay()];
}

/** "ter 08/12" */
export function dataCurta(ymd) {
  return `${NOMES_DIAS[diaDaData(ymd)].slice(0, 3).toLowerCase()} ${ymd.slice(8, 10)}/${ymd.slice(5, 7)}`;
}

function lerLembrete(v) {
  if (v === null || v === undefined || v === false) return null;
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n >= 0 && n <= 1440 ? n : null;
}

export function minutos(hhmm) {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

/** Valida e normaliza uma rotina. Eventos inválidos são descartados e listados em `erros`. */
export function validarRotina(dados) {
  const erros = [];
  if (!dados || typeof dados !== 'object' || !Array.isArray(dados.eventos)) {
    return { rotina: null, erros: ['A rotina veio sem a lista de eventos.'] };
  }
  const semanasNum = Math.round(Number(dados.semanas));
  const semanas = Number.isFinite(semanasNum) && semanasNum >= 1 && semanasNum <= 26 ? semanasNum : SEMANAS_PADRAO;

  const eventos = [];
  dados.eventos.slice(0, 80).forEach((e, i) => {
    const titulo = typeof e?.titulo === 'string' ? e.titulo.trim().slice(0, 80) : '';
    const dias = [...new Set((Array.isArray(e?.dias) ? e.dias : []).map(normalizarDia).filter(Boolean))]
      .sort((a, b) => DIAS.indexOf(a) - DIAS.indexOf(b));
    const inicio = normalizarHora(e?.inicio);
    const fim = normalizarHora(e?.fim);
    if (!titulo || dias.length === 0 || !inicio || !fim || inicio === fim) {
      erros.push(`Atividade ${i + 1}${titulo ? ` ("${titulo}")` : ''} ignorada: faltou nome, dia ou horário válido.`);
      return;
    }
    const tipo = TIPOS[e?.tipo] ? e.tipo : 'outro';
    const lembrete = lerLembrete(e?.lembrete);
    const nota = typeof e?.nota === 'string' ? e.nota.trim().slice(0, 300) : '';
    eventos.push({ titulo, tipo, dias, inicio, fim, lembrete, nota });
  });
  if (dados.eventos.length > 80) erros.push('Só as 80 primeiras atividades foram usadas.');

  // Mudanças de um dia só: tirar uma atividade da rotina numa data...
  const excecoes = [];
  (Array.isArray(dados.excecoes) ? dados.excecoes : []).slice(0, 60).forEach((x) => {
    const data = normalizarData(x?.data);
    const titulo = typeof x?.titulo === 'string' ? x.titulo.trim() : '';
    const ev = eventos.find((e) => e.titulo === titulo);
    if (!data || !ev) {
      erros.push(`Mudança pontual ignorada: não achei a atividade "${titulo}"${data ? ` em ${dataCurta(data)}` : ''}.`);
      return;
    }
    if (!ev.dias.includes(diaDaData(data))) {
      erros.push(`Mudança pontual ignorada: "${titulo}" não acontece em ${dataCurta(data)}.`);
      return;
    }
    if (!excecoes.some((y) => y.data === data && y.titulo === titulo)) excecoes.push({ data, titulo });
  });

  // ...e atividades avulsas, só numa data (consulta, compromisso, horário remarcado).
  const avulsos = [];
  (Array.isArray(dados.avulsos) ? dados.avulsos : []).slice(0, 60).forEach((a, i) => {
    const data = normalizarData(a?.data);
    const titulo = typeof a?.titulo === 'string' ? a.titulo.trim().slice(0, 80) : '';
    const inicio = normalizarHora(a?.inicio);
    const fim = normalizarHora(a?.fim);
    if (!data || !titulo || !inicio || !fim || inicio === fim) {
      erros.push(`Atividade avulsa ${i + 1}${titulo ? ` ("${titulo}")` : ''} ignorada: faltou data, nome ou horário válido.`);
      return;
    }
    avulsos.push({
      data, titulo, tipo: TIPOS[a?.tipo] ? a.tipo : 'compromisso', inicio, fim,
      lembrete: lerLembrete(a?.lembrete), nota: typeof a?.nota === 'string' ? a.nota.trim().slice(0, 300) : '',
    });
  });
  excecoes.sort((a, b) => a.data.localeCompare(b.data));
  avulsos.sort((a, b) => (a.data + a.inicio).localeCompare(b.data + b.inicio));

  return { rotina: { semanas, eventos, excecoes, avulsos }, erros };
}

const PALAVRAS_TIPO = [
  ['desligar', /🌙|desligar|dormir|celular longe|sono/i],
  ['minimo', /✅|m[íi]nimo do dia/i],
  ['revisao', /📊|revis[ãa]o/i],
  ['saude', /💪|🏃|🧘|treino|academia|calistenia|corrida|caminhada|alongamento|exerc[íi]cio|muscula/i],
  ['estudo', /📚|🎧|🇺🇸|🇬🇧|estud|ingl[êe]s|espanhol|idioma|aula|leitura|curso|teacher|podcast/i],
  ['foco', /🎯|foco|projeto|deep work/i],
  ['compromisso', /trabalho|reuni[ãa]o|consulta|m[ée]dico|dentista/i],
];

/** Adivinha o tipo de uma atividade pelo título (pra eventos que não foram criados pelo site). */
export function adivinharTipo(titulo) {
  const t = titulo || '';
  for (const [tipo, re] of PALAVRAS_TIPO) if (re.test(t)) return tipo;
  return 'outro';
}

/** A rotina tem algo pra mandar pra agenda? (atividades semanais ou eventos de um dia só) */
export function temConteudo(r) {
  return Boolean(r && ((r.eventos?.length || 0) + (r.avulsos?.length || 0)));
}

/** "6 atividades semanais e 1 evento de um dia só" */
export function descreverConteudo(r) {
  const s = r?.eventos?.length || 0;
  const a = r?.avulsos?.length || 0;
  const partes = [];
  if (s) partes.push(`${s} atividade${s === 1 ? '' : 's'} semana${s === 1 ? 'l' : 'is'}`);
  if (a) partes.push(`${a} evento${a === 1 ? '' : 's'} de um dia só`);
  return partes.join(' e ') || 'nada';
}

/** Eventos de um dia, em ordem de horário. */
export function eventosDoDia(rotina, dia) {
  return (rotina?.eventos || [])
    .filter((e) => e.dias.includes(dia))
    .sort((a, b) => minutos(a.inicio) - minutos(b.inicio));
}

/** Quantos avisos cada dia tem. */
export function avisosPorDia(rotina) {
  const r = {};
  for (const d of DIAS) r[d] = eventosDoDia(rotina, d).filter((e) => e.lembrete !== null).length;
  return r;
}

// ---------- datas (tudo em "data de calendário", sem fuso) ----------

function parseData(ymd) {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

function formatarData(dt) {
  return dt.toISOString().slice(0, 10);
}

function somarDias(ymd, n) {
  const dt = parseData(ymd);
  dt.setUTCDate(dt.getUTCDate() + n);
  return formatarData(dt);
}

/** Data local de hoje (YYYY-MM-DD) no navegador. */
export function hojeLocal(agora = new Date()) {
  const y = agora.getFullYear();
  const m = String(agora.getMonth() + 1).padStart(2, '0');
  const d = String(agora.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Converte a rotina em eventos da API do Google Agenda (eventos recorrentes).
 * Cada atividade começa no primeiro dia válido a partir de `hoje` e se repete
 * semanalmente por `rotina.semanas` semanas.
 */
export function montarEventosGoogle(rotina, { hoje, timeZone, linkSite = '' }) {
  const diaHoje = parseData(hoje).getUTCDay();
  const eventos = rotina.eventos.map((e) => {
    const indices = e.dias.map((d) => INDICE_DIA[d]);
    let desloc = 0;
    while (!indices.includes((diaHoje + desloc) % 7)) desloc++;
    const dataInicio = somarDias(hoje, desloc);
    const viraDia = minutos(e.fim) <= minutos(e.inicio);
    const dataFim = viraDia ? somarDias(dataInicio, 1) : dataInicio;
    const byday = e.dias.map((d) => BYDAY[d]).join(',');
    const pulos = (rotina.excecoes || [])
      .filter((x) => x.titulo === e.titulo && x.data >= dataInicio)
      .map((x) => `${x.data.replace(/-/g, '')}T${e.inicio.replace(':', '')}00`);
    const descricao = [e.nota, 'Criado pelo Rotina Leve.'].filter(Boolean).join('\n\n');
    return {
      summary: e.titulo,
      description: descricao,
      colorId: TIPOS[e.tipo].google,
      // Rotina não ocupa a agenda: a pessoa continua "livre" pra reuniões e convites.
      transparency: e.tipo === 'compromisso' ? 'opaque' : 'transparent',
      start: { dateTime: `${dataInicio}T${e.inicio}:00`, timeZone },
      end: { dateTime: `${dataFim}T${e.fim}:00`, timeZone },
      recurrence: [
        `RRULE:FREQ=WEEKLY;BYDAY=${byday};COUNT=${rotina.semanas * e.dias.length}`,
        ...(pulos.length ? [`EXDATE;TZID=${timeZone}:${pulos.join(',')}`] : []),
      ],
      reminders: {
        useDefault: false,
        overrides: e.lembrete === null ? [] : [{ method: 'popup', minutes: e.lembrete }],
      },
      // Guardado no evento pra o site conseguir remontar a rotina depois.
      extendedProperties: { private: { rotinaLeveTipo: e.tipo, rotinaLeveNota: e.nota || '' } },
    };
  });
  for (const a of rotina.avulsos || []) {
    if (a.data < hoje) continue;
    const dataFim = minutos(a.fim) <= minutos(a.inicio) ? somarDias(a.data, 1) : a.data;
    eventos.push({
      summary: a.titulo,
      description: [a.nota, 'Criado pelo Rotina Leve.'].filter(Boolean).join('\n\n'),
      colorId: TIPOS[a.tipo].google,
      transparency: a.tipo === 'compromisso' ? 'opaque' : 'transparent',
      start: { dateTime: `${a.data}T${a.inicio}:00`, timeZone },
      end: { dateTime: `${dataFim}T${a.fim}:00`, timeZone },
      reminders: { useDefault: false, overrides: a.lembrete === null ? [] : [{ method: 'popup', minutes: a.lembrete }] },
      extendedProperties: { private: { rotinaLeveAvulso: '1', rotinaLeveTipo: a.tipo, rotinaLeveNota: a.nota || '' } },
    });
  }
  // Lembrete de revisar a rotina só faz sentido se existe rotina semanal.
  if (rotina.eventos.length) eventos.push(eventoFimDoPeriodo(rotina, { hoje, timeZone, linkSite }));
  return eventos;
}

/** Lembrete no último dia do período, pra pessoa revisar e renovar a rotina. */
export function eventoFimDoPeriodo(rotina, { hoje, timeZone, linkSite = '' }) {
  const ultimoDia = somarDias(hoje, rotina.semanas * 7 - 1);
  const revisao = rotina.eventos.find((e) => e.tipo === 'revisao');
  const inicio = revisao ? revisao.inicio : '19:00';
  const fimMin = minutos(inicio) + 30;
  const fim = fimMin >= 24 * 60 ? '23:59' : `${String(Math.floor(fimMin / 60)).padStart(2, '0')}:${String(fimMin % 60).padStart(2, '0')}`;
  const periodo = rotina.semanas === 4 ? '1 mês' : `${rotina.semanas} semana${rotina.semanas === 1 ? '' : 's'}`;
  const descricao = [
    `Hoje termina o período de teste da sua rotina (${periodo}). Depois de hoje, as atividades param de aparecer na agenda.`,
    'Olhe como foi: o que funcionou, o que não funcionou. Volte no Rotina Leve, conte pra IA e mande a rotina ajustada de novo.',
    linkSite,
    'Criado pelo Rotina Leve.',
  ].filter(Boolean).join('\n\n');
  return {
    summary: '📊 Fim do teste: revise sua rotina',
    description: descricao,
    colorId: TIPOS.revisao.google,
    transparency: 'transparent',
    start: { dateTime: `${ultimoDia}T${inicio}:00`, timeZone },
    end: { dateTime: `${ultimoDia}T${fim}:00`, timeZone },
    reminders: { useDefault: false, overrides: [{ method: 'popup', minutes: 0 }] },
    extendedProperties: { private: { rotinaLeveFimPeriodo: '1' } },
  };
}

const DIA_DO_BYDAY = Object.fromEntries(Object.entries(BYDAY).map(([dia, cod]) => [cod, dia]));
const TIPO_DA_COR = Object.fromEntries(Object.entries(TIPOS).map(([tipo, t]) => [t.google, tipo]));

/**
 * Faz o caminho contrário: a partir dos eventos da agenda "Minha Rotina"
 * (como a API do Google devolve), remonta a rotina. Assim a IA conversa em cima
 * do que está de fato na agenda, inclusive mudanças feitas direto no Google.
 * Exceções de um dia só (eventos com recurringEventId) são ignoradas.
 */
export function rotinaDosEventosGoogle(itens, { externo = false } = {}) {
  // externo = eventos de agendas que NÃO foram criadas pelo site (ex.: a agenda principal).
  // Nesse caso as cores são da pessoa, então o tipo é adivinhado pelo título.
  const tipoDe = (ev, privado, padrao) => privado.rotinaLeveTipo
    || (externo ? adivinharTipo(ev.summary) : TIPO_DA_COR[ev.colorId]) || padrao;
  const eventos = [];
  const excecoes = [];
  const avulsos = [];
  let semanas = null;
  const notaDe = (ev, privado) => (ev.description || '').replace(/\n*\s*Criado pelo Rotina Leve\.?\s*$/, '').trim() || privado.rotinaLeveNota || '';
  const lembreteDe = (ev) => {
    const popup = (ev.reminders?.overrides || []).find((o) => o.method === 'popup');
    return ev.reminders?.useDefault ? 10 : (popup ? popup.minutes : null);
  };
  for (const ev of itens || []) {
    if (!ev || ev.status === 'cancelled' || ev.recurringEventId) continue;
    const privado = ev.extendedProperties?.private || {};
    if (privado.rotinaLeveFimPeriodo) continue;
    if (privado.rotinaLeveAvulso && ev.start?.dateTime && ev.end?.dateTime) {
      avulsos.push({
        data: ev.start.dateTime.slice(0, 10), titulo: ev.summary || '', tipo: tipoDe(ev, privado, 'compromisso'),
        inicio: ev.start.dateTime.slice(11, 16), fim: ev.end.dateTime.slice(11, 16), lembrete: lembreteDe(ev), nota: notaDe(ev, privado),
      });
      continue;
    }
    for (const linha of (ev.recurrence || []).filter((r) => r.startsWith('EXDATE'))) {
      for (const valor of linha.slice(linha.indexOf(':') + 1).split(',')) {
        const m = /^(\d{4})(\d{2})(\d{2})/.exec(valor.trim());
        if (m) excecoes.push({ data: `${m[1]}-${m[2]}-${m[3]}`, titulo: ev.summary || '' });
      }
    }
    const regra = (ev.recurrence || []).find((r) => r.startsWith('RRULE:'));
    const inicioDt = ev.start?.dateTime;
    const fimDt = ev.end?.dateTime;
    if (!regra || !inicioDt || !fimDt) continue; // evento solto ou de dia inteiro: não é da rotina
    const partes = Object.fromEntries(regra.slice(6).split(';').map((p) => p.split('=')));
    if (partes.FREQ !== 'WEEKLY') continue;
    const dias = (partes.BYDAY || '').split(',').map((c) => DIA_DO_BYDAY[c.replace(/^[+-]?\d+/, '')]).filter(Boolean);
    if (dias.length === 0) dias.push(DIAS[(parseData(inicioDt.slice(0, 10)).getUTCDay() + 6) % 7]);
    if (semanas === null && partes.COUNT) semanas = Math.round(Number(partes.COUNT) / dias.length);
    eventos.push({
      titulo: ev.summary || '',
      tipo: tipoDe(ev, privado, 'outro'),
      dias,
      inicio: inicioDt.slice(11, 16),
      fim: fimDt.slice(11, 16),
      lembrete: lembreteDe(ev),
      nota: notaDe(ev, privado),
    });
  }
  return validarRotina({ semanas: semanas ?? SEMANAS_PADRAO, eventos, excecoes, avulsos });
}

const SIGLA_DIA = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];

/**
 * Resume os compromissos da agenda principal em linhas curtas pra IA.
 * Só título, dia e horário: descrição, local e convidados ficam de fora.
 */
export function resumirCompromissos(itens, { maximo = 200 } = {}) {
  const linhas = [];
  for (const ev of itens || []) {
    if (!ev || ev.status === 'cancelled') continue;
    const titulo = (ev.summary || '(sem título)').replace(/\s+/g, ' ').trim().slice(0, 80);
    const extras = [];
    if (ev.recurringEventId) extras.push('repete');
    if (ev.transparency === 'transparent') extras.push('livre');
    const sufixo = extras.length ? ` (${extras.join(', ')})` : '';
    if (ev.start?.date) {
      const d = parseData(ev.start.date);
      linhas.push(`${SIGLA_DIA[d.getUTCDay()]} ${ev.start.date.slice(8, 10)}/${ev.start.date.slice(5, 7)} dia inteiro: ${titulo}${sufixo}`);
    } else if (ev.start?.dateTime && ev.end?.dateTime) {
      const data = ev.start.dateTime.slice(0, 10);
      const d = parseData(data);
      linhas.push(`${SIGLA_DIA[d.getUTCDay()]} ${data.slice(8, 10)}/${data.slice(5, 7)} ${ev.start.dateTime.slice(11, 16)}–${ev.end.dateTime.slice(11, 16)}: ${titulo}${sufixo}`);
    }
    if (linhas.length >= maximo) break;
  }
  return linhas.join('\n');
}
