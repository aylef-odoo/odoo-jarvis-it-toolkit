const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
const script = html.match(/<script>([\s\S]*?)<\/script>/)?.[1];
assert.ok(script, 'Script del generatore non trovato');

function generator(company, employee, format = '7', opts = {}) {
  const nodes = new Map();
  const document = {
    querySelector(selector) {
      if (!nodes.has(selector)) nodes.set(selector, {
        addEventListener() {},
        value: '',
        checked: false,
        innerHTML: '',
      });
      return nodes.get(selector);
    },
    querySelectorAll() { return []; },
  };
  const field = (properties) => ({ addEventListener() {}, ...properties });
  nodes.set('#coAz', field({ value: company }));
  nodes.set('#empFormat', field({ value: format }));
  nodes.set('#hpd', field({ value: '8' }));
  nodes.set('#skipWknd', field({ checked: true }));
  nodes.set('#stateFilter', field({ value: 'Approvata' }));
  nodes.set('#period', field({ value: opts.period || '' }));
  nodes.set('#addPres', field({ checked: !!opts.pres }));
  nodes.set('#presRil', field({ value: 'ORD' }));
  nodes.set('#presUff', field({ value: '01' }));
  nodes.set('#extraHol', field({ value: opts.extraHol || '' }));
  const context = vm.createContext({ document });
  vm.runInContext(script, context);
  context.employeeCode = employee;
  context.rows = opts.rows || [['Mario Rossi', 'Ferie', '2026-09-01', '2026-09-01', '1 giorno', 'Approvata']];
  context.roster = opts.roster || [];
  vm.runInContext(`
    state.col = { employee: 0, type: 1, start: 2, end: 3, dur: 4, stato: 5 };
    state.rows = rows;
    state.emps.set('Mario Rossi', { code: employeeCode });
    state.types.set('Ferie', { code: 'FER' });
    state.roster = roster;
  `, context);
  return vm.runInContext('buildXml().xml', context);
}

test('azienda a 6 cifre e dipendente a 7 cifre nell’XML', () => {
  const xml = generator('9', '10');
  assert.match(xml, /<Dipendente CodAziendaUfficiale="000009" CodDipendenteUfficiale="0000010">/);
  assert.match(xml, /<Data>2026-09-01<\/Data>/);
});

test('codici già normalizzati restano invariati', () => {
  const xml = generator('000009', '0000010');
  assert.match(xml, /<Dipendente CodAziendaUfficiale="000009" CodDipendenteUfficiale="0000010">/);
});

test('si può scegliere un formato diverso quando richiesto', () => {
  assert.match(generator('9', '0000010', '6'), /CodDipendenteUfficiale="000010"/);
  assert.match(generator('9', '0000010', 'plain'), /CodDipendenteUfficiale="10"/);
});

test('sette cifre è il formato predefinito della pagina', () => {
  assert.match(html, /<option value="7" selected>7 cifre/);
});

test('presenze dedotte: giorni lavorativi meno assenze, formato ORD/01', () => {
  const xml = generator('9', '10', '7', {
    pres: true, period: '2026-12',
    rows: [
      ['Mario Rossi', 'Ferie', '2026-12-01', '2026-12-01', '1 giorno', 'Approvata'],
      ['Mario Rossi', 'Ferie', '2026-12-02', '2026-12-02', '2:30 ore', 'Approvata'],
    ],
    extraHol: '2026-12-07',
  });
  // 1/12 assenza intera: nessuna presenza
  assert.doesNotMatch(xml, /<CodGiustificativoRilPres>ORD<\/CodGiustificativoRilPres>\s*<CodGiustificativoUfficiale>01<\/CodGiustificativoUfficiale>\s*<Data>2026-12-01</);
  // 2/12: 8h - 2h30 = 5h30 -> 50 centesimi
  assert.match(xml, /<CodGiustificativoRilPres>ORD<\/CodGiustificativoRilPres>\s*<CodGiustificativoUfficiale>01<\/CodGiustificativoUfficiale>\s*<Data>2026-12-02<\/Data>\s*<NumOre>5<\/NumOre>\s*<NumMinuti>30<\/NumMinuti>\s*<NumMinutiInCentesimi>50<\/NumMinutiInCentesimi>\s*<GiornoDiRiposo>N<\/GiornoDiRiposo>\s*<GiornoChiusuraStraordinari>N<\/GiornoChiusuraStraordinari>/);
  // giornata piena
  assert.match(xml, /<Data>2026-12-03<\/Data>\s*<NumOre>8<\/NumOre>\s*<NumMinuti>00<\/NumMinuti>\s*<NumMinutiInCentesimi>00<\/NumMinutiInCentesimi>/);
  // weekend, patrono extra, 8/12, 25/12 e 26/12 esclusi
  for (const d of ['2026-12-05', '2026-12-06', '2026-12-07', '2026-12-08', '2026-12-25']) {
    assert.doesNotMatch(xml, new RegExp(`<Data>${d}</Data>`));
  }
  // dicembre 2026: 23 giorni lun-ven, meno 7, 8, 25 = 20; meno 1/12 assente = 19 presenze
  assert.equal((xml.match(/<CodGiustificativoRilPres>ORD</g) || []).length, 19);
});

test('presenze anche per chi è in anagrafica ma non ha assenze', () => {
  const xml = generator('9', '10', '7', {
    pres: true, period: '2026-10',
    roster: [{ code: '22', tokens: ['luigi', 'verdi'], key: 'luigi verdi' }],
  });
  assert.match(xml, /CodDipendenteUfficiale="0000022"/);
  // ottobre 2026: 22 giorni lun-ven, 4/10 è domenica
  const luigi = xml.split('CodDipendenteUfficiale="0000022"')[1];
  assert.equal((luigi.match(/<CodGiustificativoRilPres>ORD</g) || []).length, 22);
});

test('Pasquetta 2027 esclusa', () => {
  const xml = generator('9', '10', '7', { pres: true, period: '2027-03', rows: [] });
  assert.doesNotMatch(xml, /<Data>2027-03-29<\/Data>/);
  assert.match(xml, /<Data>2027-03-30<\/Data>/);
});
