import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extrairBlocoRotina, validarRotina, montarEventosGoogle, avisosPorDia, rotinaDosEventosGoogle, resumirCompromissos, diaDaData, temConteudo, descreverConteudo, adivinharTipo } from '../web/rotina.js';

const resposta = `Montei sua semana!

\`\`\`rotina
{ "semanas": 8, "eventos": [
  { "titulo": "Treino curto", "tipo": "saude", "dias": ["seg","qua","sex"], "inicio": "07:00", "fim": "07:20", "lembrete": 5, "nota": "antes do café" },
  { "titulo": "Desligar", "tipo": "desligar", "dias": ["Segunda","Terça","quarta","quinta","Sábado","dom"], "inicio": "23:30", "fim": "06:30", "lembrete": 0 },
  { "titulo": "Revisão", "tipo": "xyz", "dias": ["dom"], "inicio": "19:00", "fim": "20:00", "lembrete": null },
  { "titulo": "", "dias": ["seg"], "inicio": "10:00", "fim": "11:00" }
] }
\`\`\`
Confere lá em Minha semana.`;

test('separa o bloco da conversa', () => {
  const r = extrairBlocoRotina(resposta);
  assert.ok(r.textoLimpo.startsWith('Montei sua semana!') && r.textoLimpo.endsWith('Confere lá em Minha semana.'));
  assert.ok(!r.textoLimpo.includes('```'));
  assert.equal(r.dados.eventos.length, 4);
});

test('JSON quebrado é sinalizado', () => {
  const r = extrairBlocoRotina('oi ```rotina { quebrado ```');
  assert.equal(r.dados, null);
  assert.equal(r.erroJson, true);
});

test('valida e normaliza', () => {
  const { rotina, erros } = validarRotina(extrairBlocoRotina(resposta).dados);
  assert.equal(rotina.eventos.length, 3);
  assert.equal(erros.length, 1);
  assert.deepEqual(rotina.eventos[1].dias, ['seg', 'ter', 'qua', 'qui', 'sab', 'dom']);
  assert.equal(rotina.eventos[2].tipo, 'outro');
  assert.equal(rotina.eventos[2].lembrete, null);
  assert.equal(avisosPorDia(rotina).seg, 2);
  assert.equal(avisosPorDia(rotina).dom, 1);
});

test('sem período informado, usa 1 mês', () => {
  const { rotina } = validarRotina({ eventos: [{ titulo: 'x', dias: ['seg'], inicio: '10:00', fim: '11:00' }] });
  assert.equal(rotina.semanas, 4);
  const ev = montarEventosGoogle(rotina, { hoje: '2026-12-01', timeZone: 'America/Sao_Paulo' });
  assert.equal(ev[0].recurrence[0], 'RRULE:FREQ=WEEKLY;BYDAY=MO;COUNT=4');
  // lembrete de fim do período: último dia (01/12 + 27 dias), 19h, com aviso
  const fim = ev.at(-1);
  assert.equal(ev.length, 2);
  assert.equal(fim.start.dateTime, '2026-12-28T19:00:00');
  assert.equal(fim.end.dateTime, '2026-12-28T19:30:00');
  assert.equal(fim.recurrence, undefined);
  assert.deepEqual(fim.reminders.overrides, [{ method: 'popup', minutes: 0 }]);
});

test('gera eventos recorrentes do Google', () => {
  const { rotina } = validarRotina(extrairBlocoRotina(resposta).dados);
  // 2026-12-01 é uma terça-feira
  const ev = montarEventosGoogle(rotina, { hoje: '2026-12-01', timeZone: 'America/Sao_Paulo' });
  // treino: primeiro dia válido a partir de terça = quarta 02/12
  assert.equal(ev[0].start.dateTime, '2026-12-02T07:00:00');
  assert.equal(ev[0].end.dateTime, '2026-12-02T07:20:00');
  assert.equal(ev[0].recurrence[0], 'RRULE:FREQ=WEEKLY;BYDAY=MO,WE,FR;COUNT=24');
  assert.deepEqual(ev[0].reminders, { useDefault: false, overrides: [{ method: 'popup', minutes: 5 }] });
  assert.equal(ev[0].colorId, '10');
  assert.equal(ev[0].transparency, 'transparent');
  // desligar: começa hoje (terça) e termina no dia seguinte
  assert.equal(ev[1].start.dateTime, '2026-12-01T23:30:00');
  assert.equal(ev[1].end.dateTime, '2026-12-02T06:30:00');
  // revisão: domingo 06/12, sem aviso
  assert.equal(ev[2].start.dateTime, '2026-12-06T19:00:00');
  assert.deepEqual(ev[2].reminders.overrides, []);
  // fim do período usa o horário da revisão semanal; 8 semanas → 25/01/2027
  assert.equal(ev.length, 4);
  assert.equal(ev[3].start.dateTime, '2027-01-25T19:00:00');
});

test('ida e volta: rotina → eventos do Google → rotina', () => {
  const { rotina } = validarRotina(extrairBlocoRotina(resposta).dados);
  const enviados = montarEventosGoogle(rotina, { hoje: '2026-12-01', timeZone: 'America/Sao_Paulo' });
  // Simula o que a API devolve: dateTime com fuso, descrição, ids, e uma exceção de um dia só.
  const daApi = enviados.map((e, i) => ({
    ...e, id: `ev${i}`, status: 'confirmed',
    start: { dateTime: e.start.dateTime + '-03:00', timeZone: e.start.timeZone },
    end: { dateTime: e.end.dateTime + '-03:00', timeZone: e.end.timeZone },
  }));
  daApi.push({ id: 'ev0_x', recurringEventId: 'ev0', summary: 'Treino curto', start: { dateTime: '2026-12-04T09:00:00-03:00' }, end: { dateTime: '2026-12-04T09:20:00-03:00' } });
  // A pessoa mudou o horário da série inteira do treino direto no Google:
  daApi[0].start.dateTime = '2026-12-02T06:30:00-03:00';
  daApi[0].end.dateTime = '2026-12-02T06:50:00-03:00';

  const { rotina: volta, erros } = rotinaDosEventosGoogle(daApi);
  assert.deepEqual(erros, []);
  assert.equal(volta.semanas, 8);
  assert.equal(volta.eventos.length, 3); // sem o lembrete de fim nem a exceção
  assert.deepEqual(volta.eventos[0], { titulo: 'Treino curto', tipo: 'saude', dias: ['seg', 'qua', 'sex'], inicio: '06:30', fim: '06:50', lembrete: 5, nota: 'antes do café' });
  assert.equal(volta.eventos[1].inicio, '23:30');
  assert.equal(volta.eventos[1].fim, '06:30');
  assert.equal(volta.eventos[2].lembrete, null);
  assert.equal(volta.eventos[2].tipo, 'outro');
});

test('evento sem marca do site é reconhecido pela cor', () => {
  const { rotina } = rotinaDosEventosGoogle([{ summary: 'Foco', colorId: '9', recurrence: ['RRULE:FREQ=WEEKLY;BYDAY=TU,TH;COUNT=8'], start: { dateTime: '2026-12-01T19:00:00-03:00' }, end: { dateTime: '2026-12-01T20:00:00-03:00' }, reminders: { useDefault: false } }]);
  assert.equal(rotina.eventos[0].tipo, 'foco');
  assert.deepEqual(rotina.eventos[0].dias, ['ter', 'qui']);
  assert.equal(rotina.semanas, 4);
});

test('resume compromissos da agenda pra IA, sem detalhes pessoais', () => {
  const texto = resumirCompromissos([
    { summary: 'Dentista', description: 'segredo', location: 'Rua X', start: { dateTime: '2026-12-02T12:30:00-03:00' }, end: { dateTime: '2026-12-02T13:00:00-03:00' } },
    { summary: '💪 Treino', recurringEventId: 'abc', transparency: 'transparent', start: { dateTime: '2026-12-03T06:45:00-03:00' }, end: { dateTime: '2026-12-03T07:05:00-03:00' } },
    { summary: 'Feriado', start: { date: '2026-12-25' }, end: { date: '2026-12-26' } },
    { summary: 'Cancelado', status: 'cancelled', start: { dateTime: '2026-12-04T10:00:00-03:00' }, end: { dateTime: '2026-12-04T11:00:00-03:00' } },
  ]);
  assert.equal(texto, 'qua 02/12 12:30–13:00: Dentista\nqui 03/12 06:45–07:05: 💪 Treino (repete, livre)\nsex 25/12 dia inteiro: Feriado');
  assert.ok(!texto.includes('segredo') && !texto.includes('Rua X'));
});

const comPontuais = {
  semanas: 4,
  eventos: [
    { titulo: '📚 Estudo', tipo: 'estudo', dias: ['seg', 'ter', 'qua', 'qui', 'sex'], inicio: '07:00', fim: '08:00', lembrete: 5 },
    { titulo: '💪 Academia', tipo: 'saude', dias: ['ter', 'qui'], inicio: '18:30', fim: '19:30', lembrete: 10 },
  ],
  excecoes: [
    { data: '2026-12-08', titulo: '📚 Estudo' },
    { data: '2026-12-08', titulo: '💪 Academia' },   // ter: ok
    { data: '2026-12-09', titulo: '💪 Academia' },   // qua: academia não acontece -> erro
    { data: '2026-12-10', titulo: 'Não existe' },    // erro
  ],
  avulsos: [
    { data: '2026-12-08', titulo: '🩺 Consulta', inicio: '08:00', fim: '09:00', lembrete: 60 },
    { data: '2026-12-08', titulo: '📚 Estudo', tipo: 'estudo', inicio: '20:00', fim: '21:00', lembrete: 5, nota: 'remarcado' },
    { data: '2026-11-20', titulo: 'Passado', inicio: '10:00', fim: '11:00' },
    { data: '2026-13-40', titulo: 'Data ruim', inicio: '10:00', fim: '11:00' },
  ],
};

test('mudanças pontuais: valida exceções e avulsos', () => {
  assert.equal(diaDaData('2026-12-08'), 'ter');
  const { rotina, erros } = validarRotina(comPontuais);
  assert.deepEqual(rotina.excecoes, [{ data: '2026-12-08', titulo: '📚 Estudo' }, { data: '2026-12-08', titulo: '💪 Academia' }]);
  assert.equal(rotina.avulsos.length, 3);
  assert.equal(rotina.avulsos.find((a) => a.titulo === '🩺 Consulta').tipo, 'compromisso'); // padrão
  assert.equal(erros.length, 3);
  assert.match(erros.join(' '), /não acontece em qua 09\/12/);
  assert.match(erros.join(' '), /não achei a atividade "Não existe"/);
});

test('mudanças pontuais viram EXDATE e eventos de um dia só no Google', () => {
  const { rotina } = validarRotina(comPontuais);
  const ev = montarEventosGoogle(rotina, { hoje: '2026-12-01', timeZone: 'America/Sao_Paulo' });
  const estudo = ev.find((e) => e.summary === '📚 Estudo' && e.recurrence);
  assert.deepEqual(estudo.recurrence, ['RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;COUNT=20', 'EXDATE;TZID=America/Sao_Paulo:20261208T070000']);
  const academia = ev.find((e) => e.summary === '💪 Academia');
  assert.equal(academia.recurrence[1], 'EXDATE;TZID=America/Sao_Paulo:20261208T183000');
  const consulta = ev.find((e) => e.summary === '🩺 Consulta');
  assert.equal(consulta.recurrence, undefined);
  assert.equal(consulta.start.dateTime, '2026-12-08T08:00:00');
  assert.equal(consulta.transparency, 'opaque');
  assert.deepEqual(consulta.reminders.overrides, [{ method: 'popup', minutes: 60 }]);
  assert.ok(!ev.some((e) => e.summary === 'Passado'), 'avulso que já passou não vai pra agenda');
  assert.equal(ev.at(-1).summary, '📊 Fim do teste: revise sua rotina');
});

test('mudanças pontuais voltam da agenda', () => {
  const { rotina } = validarRotina(comPontuais);
  const daApi = montarEventosGoogle(rotina, { hoje: '2026-12-01', timeZone: 'America/Sao_Paulo' }).map((e, i) => ({
    ...e, id: `e${i}`, start: { dateTime: e.start.dateTime + '-03:00' }, end: { dateTime: e.end.dateTime + '-03:00' },
  }));
  const { rotina: volta, erros } = rotinaDosEventosGoogle(daApi);
  assert.deepEqual(erros, []);
  assert.deepEqual(volta.excecoes, rotina.excecoes);
  assert.deepEqual(volta.avulsos, rotina.avulsos.filter((a) => a.data >= '2026-12-01'));
});

test('só um evento de um dia, sem rotina semanal', () => {
  const { rotina, erros } = validarRotina({ eventos: [], avulsos: [{ data: '2026-12-04', titulo: '🎉 Evento', inicio: '20:00', fim: '22:00', lembrete: 60 }] });
  assert.deepEqual(erros, []);
  assert.ok(temConteudo(rotina));
  assert.equal(descreverConteudo(rotina), '1 evento de um dia só');
  const ev = montarEventosGoogle(rotina, { hoje: '2026-12-02', timeZone: 'America/Sao_Paulo' });
  assert.equal(ev.length, 1, 'sem lembrete de fim do período');
  assert.equal(ev[0].summary, '🎉 Evento');
  assert.equal(ev[0].recurrence, undefined);
  assert.equal(ev[0].start.dateTime, '2026-12-04T20:00:00');
  assert.ok(!temConteudo({ eventos: [], avulsos: [] }));
  assert.equal(descreverConteudo({ eventos: [{}, {}], avulsos: [{}] }), '2 atividades semanais e 1 evento de um dia só');
});

test('importar rotina de outra agenda: tipo pelo título, não pela cor da pessoa', () => {
  assert.equal(adivinharTipo('💪 Calistenia mínima (15 min)'), 'saude');
  assert.equal(adivinharTipo('🎧 Inglês no transporte'), 'estudo');
  assert.equal(adivinharTipo('🌙 Desligar: celular longe da cama'), 'desligar');
  assert.equal(adivinharTipo('✅ Mínimo do dia'), 'minimo');
  assert.equal(adivinharTipo('📊 Revisão semanal'), 'revisao');
  assert.equal(adivinharTipo('🎯 Projeto do amigo'), 'foco');
  assert.equal(adivinharTipo('🧹 Pausa + vassoura rápida'), 'outro');
  const itens = [
    { summary: '💪 Calistenia mínima (15 min)', colorId: '7', recurrence: ['RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE'], start: { dateTime: '2026-11-30T19:15:00-03:00' }, end: { dateTime: '2026-11-30T19:30:00-03:00' }, reminders: { useDefault: false, overrides: [{ method: 'popup', minutes: 0 }] }, description: 'Antes de sentar no sofá.' },
  ];
  const { rotina } = rotinaDosEventosGoogle(itens, { externo: true });
  assert.deepEqual(rotina.eventos[0], { titulo: '💪 Calistenia mínima (15 min)', tipo: 'saude', dias: ['seg', 'ter', 'qua'], inicio: '19:15', fim: '19:30', lembrete: 0, nota: 'Antes de sentar no sofá.' });
  assert.equal(rotina.semanas, 4, 'sem COUNT: período padrão');
  // sem externo, colorId 7 seria lido como "estudo"
  assert.equal(rotinaDosEventosGoogle(itens).rotina.eventos[0].tipo, 'estudo');
});
