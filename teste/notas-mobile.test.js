const test = require('node:test');
const assert = require('node:assert/strict');
const { iniciar } = require('./chrome-util.js');

const PORTA = 9878;

test('Radio mobile 390x844 na aba Notas: barra lateral acima do .nt-topo e sem overflow horizontal', async () => {
  const s = await iniciar({ porta: PORTA, largura: 390, altura: 844 });
  try {
    await s.call('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await s.call('Page.navigate', { url: `http://127.0.0.1:${PORTA}/` });
    await s.esperaApp('notas');
    await s.ev(`if (!ntLateralAberta()) ntLateralAlterna();`);
    await new Promise((r) => setTimeout(r, 150));
    const mob = await s.ev(`(() => {
      const lat = document.getElementById('nt_lat');
      const topo = document.querySelector('.nt-topo');
      const fundo = document.querySelector('.nt-lat-fundo');
      const rTopo = topo.getBoundingClientRect();
      const y = Math.min(Math.max(10, Math.round(rTopo.top + rTopo.height / 2)), 800);
      const hit = document.elementFromPoint(100, y);
      return {
        zLat: Number(getComputedStyle(lat).zIndex) || 0,
        zTopo: Number(getComputedStyle(topo).zIndex) || 0,
        hitInsideLat: !!(lat && hit && lat.contains(hit)),
        overflowX: document.documentElement.scrollWidth > window.innerWidth,
        hasFundo: !!fundo && getComputedStyle(fundo).display !== 'none',
      };
    })()`);
    assert.ok(mob.zLat > mob.zTopo, `zLat (${mob.zLat}) deve ser > zTopo (${mob.zTopo})`);
    assert.equal(mob.hitInsideLat, true, 'ponto sobre a altura do .nt-topo deve atingir .nt-lat');
    assert.equal(mob.overflowX, false, 'sem overflow horizontal em 390px');
    assert.equal(mob.hasFundo, true, 'fundo escuro deve aparecer');

    await s.ev(`document.querySelector('.nt-lat-fundo').click()`);
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(await s.ev(`!ntLateralAberta()`), true, 'clicar no fundo fecha a barra lateral');
    assert.deepEqual(s.erros, [], 'Sem erros JS em runtime: ' + s.erros.join('; '));
  } finally {
    await s.fim();
  }
});
