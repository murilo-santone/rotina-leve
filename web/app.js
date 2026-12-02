import {
  DIAS, NOMES_DIAS, TIPOS, MAX_AVISOS_DIA, SEMANAS_PADRAO, OPCOES_SEMANAS,
  extrairBlocoRotina, validarRotina, eventosDoDia, avisosPorDia, hojeLocal, resumirCompromissos, dataCurta,
  temConteudo, descreverConteudo,
} from './rotina.js';
import {
  googleDisponivel, pedirAcesso, enviarRotina, removerRotina, buscarRotina, lerCompromissos, ESCOPO_LEITURA,
  importarDeOutrasAgendas, ESCOPO_IMPORTAR,
} from './google.js';

const CONFIG = window.ROTINA_CONFIG || {};
const CHAVE_ESTADO = 'rotinaLeve.estado';
const HISTORICO_ENVIADO = 30;
const MARCADOR_AGENDA = /\[\[ANALISAR_AGENDA\]\]/g;

const BOAS_VINDAS = `Oi! Eu vou te ajudar a montar uma rotina leve, que caiba na sua vida de verdade, e depois colocar ela no seu Google Agenda com avisos no celular.

**Como funciona com a sua agenda:**
- Eu crio uma agenda separada chamada **"Minha Rotina"** no seu Google Agenda. É só nela que eu mexo: seus compromissos e outros calendários ficam do jeito que estão.
- Já tem coisas na agenda e quer que eu leve em conta? É só pedir **"analisa minha agenda"**. Eu leio seus compromissos (só leitura) e adapto a rotina do jeito que você quiser.
- Já criou uma "Minha Rotina" aqui antes? Toque em **"Trazer minha rotina da agenda"**, na aba Minha semana.

Pra começar, me conta **o que você precisa**:
- **montar uma rotina** (estudo, academia, sono, um projeto...)? Me diz o que quer melhorar e por quê;
- ou só **colocar algo na agenda**? Ex.: "dia 04/12 tenho um evento às 20h".`;

// ---------- estado (fica só no navegador da pessoa) ----------

let estado = carregar();

function carregar() {
  try {
    const bruto = localStorage.getItem(CHAVE_ESTADO);
    if (bruto) {
      const e = JSON.parse(bruto);
      if (Array.isArray(e.mensagens)) return { mensagens: e.mensagens, rotina: e.rotina || null, enviada: Boolean(e.enviada), agendaPessoal: e.agendaPessoal || null };
    }
  } catch { /* começa do zero */ }
  return { mensagens: [{ papel: 'ia', texto: BOAS_VINDAS }], rotina: null, enviada: false };
}

function salvar() {
  try { localStorage.setItem(CHAVE_ESTADO, JSON.stringify(estado)); } catch { /* sem armazenamento */ }
}

// ---------- elementos ----------

const $ = (id) => document.getElementById(id);
const el = {
  mensagens: $('mensagens'), form: $('form-chat'), entrada: $('entrada'), enviar: $('btn-enviar'),
  infoLimite: $('info-limite'), semana: $('semana'), resumo: $('resumo-semana'), alertas: $('alertas'),
  btnAgenda: $('btn-agenda'), status: $('status-agenda'), selo: $('selo-semana'), selectSemanas: $('select-semanas'),
  formAtividade: $('form-atividade'), caixaAdicionar: $('caixa-adicionar'),
};

// ---------- texto simples com **negrito** e listas ----------

function escapar(s) {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function formatar(texto) {
  const linhas = escapar(texto).split('\n');
  let html = '';
  let emLista = false;
  for (const linha of linhas) {
    const item = /^\s*(?:[-*•]|\d+[.)])\s+(.*)$/.exec(linha);
    if (item) {
      if (!emLista) { html += '<ul>'; emLista = true; }
      html += `<li>${inline(item[1])}</li>`;
      continue;
    }
    if (emLista) { html += '</ul>'; emLista = false; }
    if (linha.trim() === '') html += '<div class="espaco"></div>';
    else if (/^#{1,4}\s+/.test(linha)) html += `<p><strong>${inline(linha.replace(/^#{1,4}\s+/, ''))}</strong></p>`;
    else html += `<p>${inline(linha)}</p>`;
  }
  if (emLista) html += '</ul>';
  return html;
}

function inline(s) {
  return s.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/(^|[^*])\*(?!\s)(.+?)\*(?!\*)/g, '$1<em>$2</em>');
}

// ---------- chat ----------

function desenharMensagens() {
  el.mensagens.innerHTML = '';
  for (const m of estado.mensagens) {
    const div = document.createElement('div');
    div.className = `msg ${m.papel === 'pessoa' ? 'msg-pessoa' : 'msg-ia'}`;
    if (m.papel === 'ia') {
      const { textoLimpo, dados, erroJson } = extrairBlocoRotina(m.texto);
      const pedeAgenda = MARCADOR_AGENDA.test(textoLimpo);
      div.innerHTML = formatar(textoLimpo.replace(MARCADOR_AGENDA, '').trim());
      if (pedeAgenda) {
        const botao = document.createElement('button');
        botao.type = 'button';
        botao.className = 'nota-rotina';
        botao.textContent = '📅 Deixar a IA ler minha agenda (só leitura)';
        botao.addEventListener('click', analisarAgenda);
        div.appendChild(botao);
      }
      if (dados || erroJson) {
        const nota = document.createElement('button');
        nota.type = 'button';
        nota.className = 'nota-rotina';
        nota.textContent = erroJson ? '⚠️ A rotina veio com defeito. Peça pra IA mandar de novo.' : '📅 Semana atualizada. Toque pra ver.';
        if (!erroJson) nota.addEventListener('click', () => mostrarAba('semana'));
        div.appendChild(nota);
      }
    } else {
      div.textContent = m.texto;
    }
    el.mensagens.appendChild(div);
  }
  // Só as boas-vindas: mostra do começo. Depois disso, sempre a última mensagem.
  el.mensagens.scrollTop = estado.mensagens.length <= 1 ? 0 : el.mensagens.scrollHeight;
}

function mostrarDigitando(ligado) {
  let d = document.getElementById('digitando');
  if (ligado && !d) {
    d = document.createElement('div');
    d.id = 'digitando';
    d.className = 'msg msg-ia digitando';
    d.innerHTML = '<span></span><span></span><span></span>';
    d.setAttribute('aria-label', 'A IA está escrevendo');
    el.mensagens.appendChild(d);
    el.mensagens.scrollTop = el.mensagens.scrollHeight;
  } else if (!ligado && d) d.remove();
}

function erroNoChat(texto) {
  const div = document.createElement('div');
  div.className = 'msg msg-erro';
  div.textContent = texto;
  el.mensagens.appendChild(div);
  el.mensagens.scrollTop = el.mensagens.scrollHeight;
}

/** Texto que pode aparecer enquanto a resposta chega: esconde o bloco ```rotina (mesmo incompleto). */
function textoVisivelParcial(texto) {
  const inicio = texto.search(/```\s*r?o?t?i?n?a?\s*$|```rotina/i);
  return inicio === -1 ? texto : texto.slice(0, inicio);
}

async function enviarMensagem(texto) {
  estado.mensagens.push({ papel: 'pessoa', texto });
  salvar();
  desenharMensagens();
  el.enviar.disabled = true;
  el.entrada.disabled = true;
  mostrarDigitando(true);

  const desfazer = (mensagemErro) => {
    // A mensagem não foi respondida: devolve pra caixa de texto pra tentar de novo.
    mostrarDigitando(false);
    estado.mensagens.pop();
    salvar();
    desenharMensagens();
    el.entrada.value = texto;
    erroNoChat(mensagemErro);
  };

  const hoje = `${new Date().toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })} (${hojeLocal()})`;
  try {
    const resp = await fetch('/api/chat', {
      method: 'POST',
      signal: AbortSignal.timeout(150000),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mensagens: estado.mensagens.slice(-HISTORICO_ENVIADO), rotinaAtual: estado.rotina, agendaPessoal: estado.agendaPessoal || null, hoje }),
    });
    if (!resp.ok) {
      const dados = await resp.json().catch(() => ({}));
      desfazer(dados.erro || 'Algo deu errado. Tente de novo.');
      if (dados.limite && dados.restantes !== undefined) atualizarLimite(dados.restantes);
      return;
    }

    // A resposta chega aos pedaços: mostra enquanto a IA escreve.
    const restantes = resp.headers.get('X-Restantes');
    const leitor = resp.body.getReader();
    const decoder = new TextDecoder();
    let resposta = '';
    let bolha = null;
    for (;;) {
      const { done, value } = await leitor.read();
      if (done) break;
      resposta += decoder.decode(value, { stream: true });
      const visivel = textoVisivelParcial(resposta).trim();
      if (!visivel) continue;
      if (!bolha) {
        mostrarDigitando(false);
        bolha = document.createElement('div');
        bolha.className = 'msg msg-ia';
        el.mensagens.appendChild(bolha);
      }
      bolha.innerHTML = formatar(visivel);
      el.mensagens.scrollTop = el.mensagens.scrollHeight;
    }
    resposta += decoder.decode();
    resposta = resposta.trim();
    if (!resposta) {
      desfazer('A IA não conseguiu responder essa. Tente de novo ou reformule a mensagem.');
      return;
    }

    mostrarDigitando(false);
    estado.mensagens.push({ papel: 'ia', texto: resposta });
    aplicarRotinaDaResposta(resposta);
    salvar();
    desenharMensagens();
    atualizarLimite(restantes === null ? null : Number(restantes));
  } catch {
    desfazer('A resposta não chegou (sem conexão ou a IA demorou demais). Confira sua internet e tente de novo.');
  } finally {
    el.enviar.disabled = false;
    el.entrada.disabled = false;
    el.entrada.focus();
    ajustarAltura();
  }
}

function aplicarRotinaDaResposta(texto) {
  const { dados } = extrairBlocoRotina(texto);
  if (!dados) return;
  const { rotina, erros } = validarRotina(dados);
  if (!rotina) return;
  estado.rotina = rotina;
  estado.enviada = false;
  desenharSemana(erros);
  el.selo.hidden = false;
  el.selo.textContent = 'nova';
}

function atualizarLimite(restantes) {
  if (restantes === null || restantes === undefined) { el.infoLimite.textContent = ''; return; }
  el.infoLimite.textContent = restantes === 0
    ? 'Acabaram as mensagens de hoje. Amanhã tem mais!'
    : `Você ainda tem ${restantes} mensage${restantes === 1 ? 'm' : 'ns'} hoje.`;
}

function ajustarAltura() {
  el.entrada.style.height = 'auto';
  el.entrada.style.height = `${Math.min(el.entrada.scrollHeight, 160)}px`;
}

// ---------- semana ----------

function desenharSemana(erros = []) {
  const r = estado.rotina;
  el.semana.innerHTML = '';
  el.alertas.innerHTML = '';

  for (const erro of erros) adicionarAlerta(erro);

  const semanal = (r?.eventos?.length || 0) > 0;
  el.selectSemanas.closest('label').hidden = !semanal;
  if (!temConteudo(r)) {
    el.resumo.textContent = 'Converse com a IA e sua semana aparece aqui.';
    desenharPeriodo(SEMANAS_PADRAO);
    desenharPontuais();
    el.btnAgenda.disabled = true;
    el.btnAgenda.textContent = 'Mandar pra minha agenda';
    return;
  }
  if (!semanal) {
    // Só eventos de um dia (ex.: "dia 04/12 tenho um evento às 20h"), sem rotina semanal.
    el.resumo.textContent = `${descreverConteudo(r)}. Sem rotina semanal por enquanto.`;
    desenharPontuais();
    el.btnAgenda.disabled = false;
    el.btnAgenda.textContent = estado.enviada ? 'Atualizar minha agenda' : 'Mandar pra minha agenda';
    return;
  }

  desenharPeriodo(r.semanas);
  const total = r.eventos.reduce((s, e) => s + e.dias.length, 0);
  el.resumo.textContent = `${r.eventos.length} atividade${r.eventos.length === 1 ? '' : 's'}, ${total} bloco${total === 1 ? '' : 's'} por semana.`;

  const avisos = avisosPorDia(r);
  const cheios = DIAS.filter((d) => avisos[d] > MAX_AVISOS_DIA).map((d) => NOMES_DIAS[d]);
  if (cheios.length) {
    adicionarAlerta(`Muitos avisos em: ${cheios.join(', ')}. Mais de ${MAX_AVISOS_DIA} por dia costuma cansar e a gente passa a ignorar.`);
  }

  for (const dia of DIAS) {
    const lista = eventosDoDia(r, dia);
    const card = document.createElement('article');
    card.className = 'dia';
    const titulo = document.createElement('h3');
    titulo.textContent = NOMES_DIAS[dia];
    card.appendChild(titulo);
    if (lista.length === 0) {
      const vazio = document.createElement('p');
      vazio.className = 'sutil pequeno';
      vazio.textContent = 'Dia livre.';
      card.appendChild(vazio);
    }
    for (const e of lista) card.appendChild(cartaoAtividade(e, dia));
    el.semana.appendChild(card);
  }

  desenharPontuais();
  el.btnAgenda.disabled = false;
  el.btnAgenda.textContent = estado.enviada ? 'Atualizar minha agenda' : 'Mandar pra minha agenda';
}

function desenharPeriodo(semanas) {
  const opcoes = [...OPCOES_SEMANAS];
  if (!opcoes.some((o) => o.semanas === semanas)) {
    opcoes.push({ semanas, nome: `${semanas} semana${semanas === 1 ? '' : 's'}` });
    opcoes.sort((a, b) => a.semanas - b.semanas);
  }
  el.selectSemanas.innerHTML = '';
  for (const o of opcoes) {
    const opt = document.createElement('option');
    opt.value = String(o.semanas);
    opt.textContent = o.nome;
    opt.selected = o.semanas === semanas;
    el.selectSemanas.appendChild(opt);
  }
}

function desenharPontuais() {
  const r = estado.rotina;
  const caixa = $('pontuais');
  const lista = $('lista-pontuais');
  lista.innerHTML = '';
  const hoje = hojeLocal();
  const itens = [
    ...(r?.excecoes || []).map((x) => ({ chave: x.data + '0', data: x.data, texto: `Sem ${x.titulo} nesse dia`, tipo: 'pulo', ref: x })),
    ...(r?.avulsos || []).map((a) => ({
      chave: a.data + '1' + a.inicio, data: a.data,
      texto: `${a.inicio}–${a.fim} ${a.titulo}${a.lembrete === null ? '' : ` · 🔔 ${a.lembrete === 0 ? 'na hora' : `${a.lembrete} min antes`}`}`,
      tipo: 'avulso', ref: a,
    })),
  ].sort((a, b) => a.chave.localeCompare(b.chave));
  caixa.hidden = itens.length === 0;
  for (const it of itens) {
    const li = document.createElement('li');
    li.className = `pontual ${it.tipo}${it.data < hoje ? ' passado' : ''}`;
    const data = document.createElement('strong');
    data.textContent = dataCurta(it.data);
    const texto = document.createElement('span');
    texto.textContent = it.texto;
    const remover = document.createElement('button');
    remover.type = 'button';
    remover.className = 'remover';
    remover.textContent = '×';
    remover.setAttribute('aria-label', `Desfazer: ${it.texto}, ${dataCurta(it.data)}`);
    remover.addEventListener('click', () => {
      if (it.tipo === 'pulo') r.excecoes = r.excecoes.filter((x) => x !== it.ref);
      else r.avulsos = r.avulsos.filter((x) => x !== it.ref);
      salvar();
      desenharSemana();
    });
    li.append(data, texto, remover);
    lista.appendChild(li);
  }
}

function cartaoAtividade(e, dia) {
  const item = document.createElement('div');
  item.className = `atividade tipo-${e.tipo}`;
  const hora = document.createElement('span');
  hora.className = 'hora';
  hora.textContent = `${e.inicio}–${e.fim}`;
  const corpo = document.createElement('div');
  corpo.className = 'corpo';
  const nome = document.createElement('strong');
  nome.textContent = e.titulo;
  const meta = document.createElement('span');
  meta.className = 'meta';
  meta.textContent = `${TIPOS[e.tipo].nome}${e.lembrete === null ? '' : ` · 🔔 ${e.lembrete === 0 ? 'na hora' : `${e.lembrete} min antes`}`}`;
  corpo.append(nome, meta);
  if (e.nota) {
    const nota = document.createElement('span');
    nota.className = 'nota';
    nota.textContent = e.nota;
    corpo.appendChild(nota);
  }
  const remover = document.createElement('button');
  remover.type = 'button';
  remover.className = 'remover';
  remover.setAttribute('aria-label', `Tirar "${e.titulo}" de ${NOMES_DIAS[dia]}`);
  remover.textContent = '×';
  remover.addEventListener('click', () => removerDoDia(e, dia));
  item.append(hora, corpo, remover);
  return item;
}

function removerDoDia(evento, dia) {
  evento.dias = evento.dias.filter((d) => d !== dia);
  if (evento.dias.length === 0) estado.rotina.eventos = estado.rotina.eventos.filter((e) => e !== evento);
  estado.enviada = false;
  salvar();
  desenharSemana();
}

function adicionarAlerta(texto) {
  const p = document.createElement('p');
  p.className = 'alerta';
  p.textContent = texto;
  el.alertas.appendChild(p);
}

function prepararFormulario() {
  const select = $('select-tipo');
  for (const [chave, t] of Object.entries(TIPOS)) {
    const o = document.createElement('option');
    o.value = chave;
    o.textContent = t.nome;
    select.appendChild(o);
  }
  const checks = $('checks-dias');
  for (const d of DIAS) {
    const label = document.createElement('label');
    label.className = 'check-dia';
    label.innerHTML = `<input type="checkbox" name="dias" value="${d}"><span>${NOMES_DIAS[d].slice(0, 3)}</span>`;
    checks.appendChild(label);
  }
  el.formAtividade.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const f = new FormData(el.formAtividade);
    const dias = f.getAll('dias');
    if (dias.length === 0) { adicionarAlerta('Escolha pelo menos um dia.'); return; }
    const novo = {
      titulo: f.get('titulo'), tipo: f.get('tipo'), dias, inicio: f.get('inicio'), fim: f.get('fim'),
      lembrete: f.get('lembrete') === '' ? null : Number(f.get('lembrete')), nota: f.get('nota'),
    };
    const base = estado.rotina || { semanas: SEMANAS_PADRAO, eventos: [] };
    const { rotina, erros } = validarRotina({ semanas: base.semanas, eventos: [...base.eventos, novo] });
    if (erros.length) { desenharSemana(erros); return; }
    estado.rotina = rotina;
    estado.enviada = false;
    salvar();
    el.formAtividade.reset();
    el.caixaAdicionar.open = false;
    desenharSemana();
  });
}

// ---------- Google Agenda ----------

function googlePronto() {
  if (!CONFIG.googleClientId) {
    mostrarStatus('Este site ainda não foi ligado ao Google (falta o googleClientId no config.js).', 'erro');
    return false;
  }
  if (!googleDisponivel()) {
    mostrarStatus('O login do Google ainda está carregando (ou foi bloqueado pelo navegador). Tente de novo em alguns segundos.', 'erro');
    return false;
  }
  return true;
}

async function tirarDaAgenda() {
  if (!googlePronto()) return;
  if (!confirm('Apagar a agenda "Minha Rotina" do seu Google Agenda, com todas as atividades e avisos que o site criou? Seus outros calendários não são tocados.')) return;
  try {
    mostrarStatus('Abrindo o login do Google…');
    const token = await pedirAcesso(CONFIG.googleClientId);
    mostrarStatus('Apagando a agenda "Minha Rotina"…');
    const apagou = await removerRotina(token);
    estado.enviada = false;
    salvar();
    desenharSemana();
    mostrarStatus(apagou
      ? 'Pronto, a agenda "Minha Rotina" foi apagada. Sua semana continua aqui no site, se quiser mandar de novo.'
      : 'Não encontrei nenhuma agenda criada pelo site na sua conta. Nada foi apagado.', 'ok');
  } catch (e) {
    mostrarStatus(e.message || 'Não deu certo. Tente de novo.', 'erro');
  }
}

async function trazerDaAgenda() {
  if (!googlePronto()) return;
  if (temConteudo(estado.rotina) && !estado.enviada
    && !confirm('A semana que está na tela ainda não foi pra agenda. Trocar ela pela rotina que está no Google Agenda?')) return;
  try {
    mostrarStatus('Abrindo o login do Google…');
    const token = await pedirAcesso(CONFIG.googleClientId);
    mostrarStatus('Lendo a agenda "Minha Rotina"…');
    const resultado = await buscarRotina(token);
    if (temConteudo(resultado?.rotina)) {
      // Rotina criada pelo site: continua usando a mesma agenda "Minha Rotina".
      usarRotinaDaAgenda(resultado);
      return;
    }
    // Não tem "Minha Rotina" do site: procura atividades que se repetem nas outras agendas.
    if (!confirm('Não achei uma agenda "Minha Rotina" criada por este site.\n\nQuer que eu procure atividades que se repetem toda semana nas suas outras agendas? É só leitura: nada nelas é alterado. Quando você mandar, eu crio a "Minha Rotina" separada.')) {
      mostrarStatus('');
      return;
    }
    mostrarStatus('Abrindo o login do Google pra ler suas agendas (só leitura)…');
    const tokenLeitura = await pedirAcesso(CONFIG.googleClientId, ESCOPO_IMPORTAR);
    mostrarStatus('Procurando sua rotina nas suas agendas…');
    const importado = await importarDeOutrasAgendas(tokenLeitura);
    if (!temConteudo(importado.rotina)) {
      mostrarStatus('Não encontrei atividades que se repetem toda semana nas suas agendas. Converse com a IA pra montar uma rotina.', 'erro');
      return;
    }
    usarRotinaImportada(importado);
  } catch (e) {
    mostrarStatus(e.message || 'Não deu certo. Tente de novo.', 'erro');
  }
}

/** Coloca na tela a rotina lida da agenda e avisa a IA pelo chat. */
function usarRotinaDaAgenda(resultado) {
  estado.rotina = resultado.rotina;
  estado.enviada = true;
  estado.mensagens.push({
    papel: 'ia',
    texto: `Trouxe sua rotina da agenda: **${descreverConteudo(resultado.rotina)}**, do jeito que está no Google Agenda agora. Ela está em "Minha semana".\n\nO que você quer mudar? Pode me contar como foram os últimos dias também.`,
  });
  salvar();
  desenharMensagens();
  desenharSemana(resultado.erros);
  mostrarStatus('Rotina carregada da agenda. Converse com a IA pra ajustar e depois toque em "Atualizar minha agenda".', 'ok');
}

/** Rotina lida de outra agenda: entra na tela como nova; ao mandar, vira uma "Minha Rotina" separada. */
function usarRotinaImportada(importado) {
  estado.rotina = importado.rotina;
  estado.enviada = false;
  const nomes = importado.origens.map((o) => (o === 'principal' ? 'na sua agenda principal' : `na agenda "${o}"`));
  const onde = nomes.length ? nomes.join(' e ') : 'nas suas agendas';
  estado.mensagens.push({
    papel: 'ia',
    texto: `Achei ${onde} **${descreverConteudo(importado.rotina)}** e coloquei em "Minha semana".

- Confira os horários e me diga se quer mudar alguma coisa.
- Quando tocar em **Mandar pra minha agenda**, eu crio a agenda separada **"Minha Rotina"**. A sua agenda antiga não é alterada.
- Depois, se quiser, apague os eventos antigos de lá pra não receber aviso em dobro.`,
  });
  salvar();
  desenharMensagens();
  desenharSemana(importado.erros);
  mostrarStatus('Rotina encontrada nas suas agendas. Confira e toque em "Mandar pra minha agenda" pra criar a "Minha Rotina".', 'ok');
}

/** Pessoa pediu pra IA analisar a agenda: lê os compromissos (só leitura) e manda pra conversa. */
async function analisarAgenda() {
  if (!googlePronto()) { erroNoChat(el.status.textContent); return; }
  try {
    erroOuAviso('Abrindo o login do Google pra ler sua agenda (só leitura)…');
    const token = await pedirAcesso(CONFIG.googleClientId, ESCOPO_LEITURA);
    const itens = await lerCompromissos(token, { dias: 14 });
    const texto = resumirCompromissos(itens);
    estado.agendaPessoal = {
      lidaEm: new Date().toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' }),
      compromissos: texto || '(nenhum compromisso nos próximos 14 dias)',
    };
    salvar();
    removerAviso();
    const n = texto ? texto.split('\n').length : 0;
    enviarMensagem(`Li minha agenda: ${n} compromisso${n === 1 ? '' : 's'} nos próximos 14 dias. Analisa e me ajuda a encaixar a rotina.`);
  } catch (e) {
    removerAviso();
    erroNoChat(e.message || 'Não consegui ler sua agenda. Tente de novo.');
  }
}

function erroOuAviso(texto) {
  removerAviso();
  const div = document.createElement('div');
  div.id = 'aviso-chat';
  div.className = 'msg msg-erro aviso';
  div.textContent = texto;
  el.mensagens.appendChild(div);
  el.mensagens.scrollTop = el.mensagens.scrollHeight;
}
function removerAviso() { document.getElementById('aviso-chat')?.remove(); }

async function mandarParaAgenda() {
  el.status.className = 'status';
  if (!googlePronto()) return;
  if (estado.enviada && !confirm('Atualizar a agenda "Minha Rotina" com esta semana? Mudanças feitas direto no Google Agenda em um dia só (ex.: "somente este evento") vão ser substituídas.')) return;
  el.btnAgenda.disabled = true;
  try {
    mostrarStatus('Abrindo o login do Google…');
    const token = await pedirAcesso(CONFIG.googleClientId);
    if (!estado.enviada) {
      // Primeira vez neste aparelho: confere se já existe uma "Minha Rotina" na agenda.
      mostrarStatus('Conferindo se você já tem uma "Minha Rotina"…');
      const existente = await buscarRotina(token);
      if (temConteudo(existente?.rotina) && !confirm(`Você já tem uma agenda "Minha Rotina" com ${descreverConteudo(existente.rotina)}.\n\nOK = substituir pela semana desta tela.\nCancelar = trazer a rotina da agenda pra cá, sem mudar nada.`)) {
        usarRotinaDaAgenda(existente);
        return;
      }
    }
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/Sao_Paulo';
    await enviarRotina(token, estado.rotina, {
      hoje: hojeLocal(), timeZone, linkSite: location.origin + location.pathname, aoProgredir: (t) => mostrarStatus(t),
    });
    estado.enviada = true;
    salvar();
    const fimPeriodo = estado.rotina.eventos.length ? ' No último dia do período, um lembrete avisa pra revisar a rotina.' : '';
    mostrarStatus(`Pronto! ${descreverConteudo(estado.rotina)} na agenda "Minha Rotina". Abra o Google Agenda no celular pra conferir — os avisos já estão ligados.${fimPeriodo}`, 'ok');
    el.btnAgenda.textContent = 'Atualizar minha agenda';
  } catch (e) {
    mostrarStatus(e.message || 'Não deu certo. Tente de novo.', 'erro');
  } finally {
    el.btnAgenda.disabled = !temConteudo(estado.rotina);
  }
}

function mostrarStatus(texto, tipo = '') {
  el.status.textContent = texto;
  el.status.className = `status ${tipo}`;
}

// ---------- abas (celular) ----------

function mostrarAba(qual) {
  document.body.dataset.aba = qual;
  $('aba-chat').setAttribute('aria-selected', String(qual === 'chat'));
  $('aba-semana').setAttribute('aria-selected', String(qual === 'semana'));
  if (qual === 'semana') el.selo.hidden = true;
}

// ---------- início ----------

function iniciar() {
  prepararFormulario();
  desenharMensagens();
  desenharSemana();
  mostrarAba('chat');

  if (CONFIG.repositorio) $('link-codigo').href = CONFIG.repositorio;
  else $('link-codigo').removeAttribute('href');

  $('aba-chat').addEventListener('click', () => mostrarAba('chat'));
  $('aba-semana').addEventListener('click', () => mostrarAba('semana'));
  el.btnAgenda.addEventListener('click', mandarParaAgenda);
  $('btn-remover-agenda').addEventListener('click', tirarDaAgenda);
  $('btn-trazer-agenda').addEventListener('click', trazerDaAgenda);
  $('btn-analisar').addEventListener('click', analisarAgenda);
  el.selectSemanas.addEventListener('change', () => {
    if (!estado.rotina) return;
    estado.rotina.semanas = Number(el.selectSemanas.value);
    estado.enviada = false;
    salvar();
    desenharSemana();
  });

  el.form.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const texto = el.entrada.value.trim();
    if (!texto) return;
    el.entrada.value = '';
    ajustarAltura();
    enviarMensagem(texto);
  });
  el.entrada.addEventListener('input', ajustarAltura);
  el.entrada.addEventListener('keydown', (ev) => {
    // Enter envia no computador; no celular o Enter quebra linha.
    if (ev.key === 'Enter' && !ev.shiftKey && window.matchMedia('(pointer: fine)').matches) {
      ev.preventDefault();
      el.form.requestSubmit();
    }
  });

  $('btn-recomecar').addEventListener('click', () => {
    if (!confirm('Apagar a conversa e a semana deste aparelho? (O que já foi pro Google Agenda continua lá.)')) return;
    estado = { mensagens: [{ papel: 'ia', texto: BOAS_VINDAS }], rotina: null, enviada: false, agendaPessoal: null };
    salvar();
    desenharMensagens();
    desenharSemana();
    atualizarLimite(null);
    mostrarStatus('');
    mostrarAba('chat');
  });
}

iniciar();
