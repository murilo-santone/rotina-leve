import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extrairBlocoRotina, validarRotina, montarEventosGoogle, avisosPorDia } from '../web/rotina.js';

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
