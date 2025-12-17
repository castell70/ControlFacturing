// Main application (module)
import * as db from './db.js';
import jsQR from 'jsqr';
import * as XLSX from 'xlsx';

const app = document.getElementById('app');
const shellTpl = document.getElementById('tpl-shell').content;
const setupTpl = document.getElementById('tpl-setup').content;
const recipesTpl = document.getElementById('tpl-recipes').content;
const boardTpl = document.getElementById('tpl-board').content;

let videoStream = null;
let scanActive = false;
let scanInterval = null;

// Utilities
const uid = (n=8)=>Math.random().toString(36).slice(2,2+n);
const nowISO = ()=>new Date().toISOString();

function saveSettings(s){
  localStorage.setItem('cf_settings', JSON.stringify(s));
}
function loadSettings(){
  return JSON.parse(localStorage.getItem('cf_settings')||'{}');
}
function resetAll(){
  localStorage.clear();
  // clear IDB stores
  indexedDB.deleteDatabase('control-facturing');
  location.reload();
}

/* Modal-based message/decision helpers */
function _ensureMsgElements(){
  const modal = document.getElementById('msgModal');
  const body = document.getElementById('msgBody');
  const title = document.getElementById('msgTitle');
  const ok = document.getElementById('msgOk');
  const cancel = document.getElementById('msgCancel');
  const close = document.getElementById('msgClose');
  return {modal, body, title, ok, cancel, close};
}

/**
 * showAlert(message, title?) - displays a message box, resolves when user acknowledges
 */
export async function showAlert(message, title = 'Aviso'){
  const els = _ensureMsgElements();
  if(!els.modal) return; // fallback
  els.title.textContent = title;
  els.body.textContent = message;
  els.cancel.style.display = 'none';
  els.modal.classList.remove('hidden');
  els.modal.setAttribute('aria-hidden','false');

  return new Promise(res=>{
    function done(){
      els.modal.classList.add('hidden');
      els.modal.setAttribute('aria-hidden','true');
      cleanup();
      res();
    }
    function cleanup(){
      els.ok.removeEventListener('click', done);
      els.close.removeEventListener('click', done);
    }
    els.ok.addEventListener('click', done);
    els.close.addEventListener('click', done);
  });
}

/**
 * showConfirm(message, title?) - displays confirm box, resolves true/false
 */
export async function showConfirm(message, title = 'Confirmar'){
  const els = _ensureMsgElements();
  if(!els.modal) return confirm(message); // ultimate fallback
  els.title.textContent = title;
  els.body.textContent = message;
  els.cancel.style.display = '';
  els.modal.classList.remove('hidden');
  els.modal.setAttribute('aria-hidden','false');

  return new Promise(res=>{
    function ok(){
      els.modal.classList.add('hidden');
      els.modal.setAttribute('aria-hidden','true');
      cleanup();
      res(true);
    }
    function cancel(){
      els.modal.classList.add('hidden');
      els.modal.setAttribute('aria-hidden','true');
      cleanup();
      res(false);
    }
    function cleanup(){
      els.ok.removeEventListener('click', ok);
      els.cancel.removeEventListener('click', cancel);
      els.close.removeEventListener('click', cancel);
    }
    els.ok.addEventListener('click', ok);
    els.cancel.addEventListener('click', cancel);
    els.close.addEventListener('click', cancel);
  });
}

// Routing & render
function renderShell(){
  app.innerHTML='';
  app.appendChild(document.importNode(shellTpl,true));
  document.querySelectorAll('.tab').forEach(btn=>{
    btn.addEventListener('click', ()=>navigate(btn.dataset.route));
  });
  // initial route
  navigate('setup');
}

async function navigate(route){
  const main = document.getElementById('main');
  main.innerHTML = '';
  if(route==='setup'){
    main.appendChild(document.importNode(setupTpl,true));
    initSetup();
  } else if(route==='recipes'){
    main.appendChild(document.importNode(recipesTpl,true));
    initRecipes();
  } else if(route==='board'){
    main.appendChild(document.importNode(boardTpl,true));
    initBoard();
  }
}

// Setup screen
function initSetup(){
  const settings = loadSettings();
  const companyName = document.getElementById('companyName');
  const industry = document.getElementById('industry');
  const model = document.getElementById('model');
  const companiesList = document.getElementById('companiesList');
  companyName.value = settings.name || '';
  industry.value = settings.industry || '';
  model.value = settings.model || '';

  async function refreshCompanies(){
    const comps = await db.getAll('companies');
    companiesList.innerHTML = '';
    if(!comps.length){
      companiesList.innerHTML = '<div style="padding:10px;color:var(--muted)">No hay empresas guardadas.</div>';
      return;
    }
    comps.sort((a,b)=>a.name.localeCompare(b.name)).forEach(c=>{
      const div = document.createElement('div'); div.className='item';
      div.innerHTML = `<div>
        <strong>${c.name}</strong><br><small>${c.industry || ''} • ${c.model || ''}</small>
      </div>
      <div>
        <button data-id="${c.id}" class="edit-company">Editar</button>
        <button data-id="${c.id}" class="delete-company">Borrar</button>
      </div>`;
      companiesList.appendChild(div);
    });
    companiesList.querySelectorAll('.edit-company').forEach(b=>{
      b.onclick = async ()=>{
        const id = b.dataset.id;
        const all = await db.getAll('companies');
        const c = all.find(x=>x.id===id);
        if(!c) return;
        companyName.value = c.name || '';
        industry.value = c.industry || '';
        model.value = c.model || '';
        document.getElementById('saveSetup').dataset.edit = id;
      };
    });
    companiesList.querySelectorAll('.delete-company').forEach(b=>{
      b.onclick = async ()=>{
        if(!(await showConfirm('Borrar empresa?'))) return;
        await db.del('companies', b.dataset.id);
        // if deleting current selected, clear edit flag
        const sbtn = document.getElementById('saveSetup');
        if(sbtn.dataset.edit === b.dataset.id) sbtn.dataset.edit = '';
        refreshCompanies();
      };
    });
  }

  document.getElementById('saveSetup').onclick = async ()=>{
    const nameVal = companyName.value.trim();
    if(!nameVal){ await showAlert('Nombre requerido'); return; }
    // save global settings as before
    saveSettings({name: nameVal, industry: industry.value, model: model.value});
    // also persist as a company entry in IDB
    const sbtn = document.getElementById('saveSetup');
    const companyObj = {
      id: sbtn.dataset.edit || uid(8),
      name: nameVal,
      industry: industry.value,
      model: model.value,
      updated: nowISO()
    };
    await db.put('companies', companyObj);
    sbtn.dataset.edit = '';
    await showAlert('Configuración guardada localmente.');
    companyName.value = '';
    industry.value = '';
    model.value = '';
    refreshCompanies();
  };

  document.getElementById('resetData').onclick = async ()=>{ if(await showConfirm('Borrar todos los datos locales?')) resetAll(); };

  // Export all data as JSON
  const exportBtn = document.getElementById('exportData');
  if(exportBtn){
    exportBtn.addEventListener('click', async ()=>{
      try {
        await showAlert('Iniciando descarga de JSON...', 'Exportar JSON');
      } catch(e){}
      const companies = await db.getAll('companies');
      const recipes = await db.getAll('recipes');
      const batches = await db.getAll('batches');
      const settings = loadSettings();
      const payload = {meta:{exportedAt: nowISO()}, settings, companies, recipes, batches};
      const blob = new Blob([JSON.stringify(payload, null, 2)], {type:'application/json'});
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `control-facturing-export-${new Date().toISOString().slice(0,19).replace(/[:T]/g,'-')}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      await showAlert('Exportación completada. El archivo JSON ha sido descargado.', 'Exportar JSON');
    });
  }

  // Import JSON file (prompt user to confirm overwrite of existing stores)
  const importBtn = document.getElementById('importData');
  const importFile = document.getElementById('importFile');
  if(importBtn && importFile){
    importBtn.addEventListener('click', ()=> importFile.click());
    importFile.addEventListener('change', async (ev)=>{
      const f = ev.target.files && ev.target.files[0];
      if(!f) return;
      try{
        // notify start of load
        await showAlert('Cargando archivo JSON...', 'Importar JSON');
        const txt = await f.text();
        const data = JSON.parse(txt);
        // Basic validation and explicit modal confirmation
        if(!(await showConfirm('Importar datos desde el archivo JSON seleccionado? Esto añadirá/actualizará registros en la base de datos local.'))) {
          await showAlert('Importación cancelada por el usuario.', 'Importar JSON');
          importFile.value = '';
          return;
        }
        // Merge/put companies, recipes, batches
        if(Array.isArray(data.companies)){
          for(const c of data.companies){
            if(c && c.id) await db.put('companies', c);
          }
        }
        if(Array.isArray(data.recipes)){
          for(const r of data.recipes){
            if(r && r.id) await db.put('recipes', r);
          }
        }
        if(Array.isArray(data.batches)){
          for(const b of data.batches){
            if(b && b.id) await db.put('batches', b);
          }
        }
        // Restore settings if present
        if(data.settings && typeof data.settings === 'object'){
          saveSettings(data.settings);
        }
        await showAlert('Importación completada. Puede que necesite recargar la página para ver todos los cambios.', 'Importar JSON');
        // refresh companies list
        refreshCompanies().catch(()=>{});
      } catch(err){
        console.error(err);
        await showAlert('Error al importar: ' + (err.message||err), 'Importar JSON');
      } finally {
        // clear input so same file can be re-selected later
        importFile.value = '';
      }
    });
  }

  // initial load of companies
  refreshCompanies();
}

// Recipes screen
async function initRecipes(){
  const rName = document.getElementById('r-name');
  const rDesc = document.getElementById('r-desc');
  const rMats = document.getElementById('r-materials');
  const rSteps = document.getElementById('r-steps');
  const rSave = document.getElementById('r-save');
  const rClear = document.getElementById('r-clear');
  const list = document.getElementById('recipesList');
  const rCompany = document.getElementById('r-company');

  async function loadCompaniesToSelect(){
    rCompany.innerHTML = '<option value="">-- seleccionar --</option>';
    const comps = await db.getAll('companies');
    comps.sort((a,b)=>a.name.localeCompare(b.name)).forEach(c=>{
      const o = document.createElement('option');
      o.value = c.id;
      o.textContent = c.name;
      rCompany.appendChild(o);
    });
  }

  // refresh recipes list; if companyFilter is provided, only show recipes for that company
  async function refresh(companyFilter = ''){
    const recs = await db.getAll('recipes');
    list.innerHTML = '';
    const filtered = companyFilter ? recs.filter(r=> (r.companyId||'') === companyFilter ) : recs;
    if(filtered.length === 0){
      list.innerHTML = '<div style="padding:10px;color:var(--muted)">No hay recetas para la empresa seleccionada.</div>';
      return;
    }
    filtered.sort((a,b)=>a.name.localeCompare(b.name)).forEach(r=>{
      const compName = r.companyName ? `<small style="display:block;color:var(--muted)">${r.companyName}</small>` : '';
      const div = document.createElement('div'); div.className='item';
      div.innerHTML = `<div>
        <strong>${r.name}</strong><br><small>${r.description||''}</small>
        ${compName}
      </div>
      <div>
        <button data-id="${r.id}" class="edit">Editar</button>
        <button data-id="${r.id}" class="delete">Borrar</button>
      </div>`;
      list.appendChild(div);
    });
    list.querySelectorAll('.edit').forEach(b=>{
      b.onclick = async ()=> {
        const id = b.dataset.id;
        const recs = await db.getAll('recipes');
        const r = recs.find(x=>x.id===id);
        if(!r) return;
        rName.value = r.name; rDesc.value = r.description||'';
        rMats.value = (r.materials||[]).map(m=>`${m.name}:${m.qty}`).join('\n');
        rSteps.value = (r.steps||[]).join('\n');
        rCompany.value = r.companyId || '';
        rSave.dataset.edit = id;
      };
    });
    list.querySelectorAll('.delete').forEach(b=>{
      b.onclick = async ()=> {
        if(!(await showConfirm('Borrar receta?'))) return;
        await db.del('recipes', b.dataset.id);
        // refresh using current company selection
        refresh(rCompany.value || '');
      };
    });
  }

  rSave.onclick = async ()=>{
    const name = rName.value.trim();
    if(!name){ await showAlert('Nombre requerido'); return; }
    const materialLines = rMats.value.split('\n').map(l=>l.trim()).filter(Boolean);
    const materials = materialLines.map(l=>{
      const [name, qty] = l.split(':').map(s=>s? s.trim() : '');
      return {name: name||'?', qty: qty||''};
    });
    const steps = rSteps.value.split('\n').map(s=>s.trim()).filter(Boolean);
    // capture selected company id and name for convenience
    const companyId = rCompany.value || null;
    const company = companyId ? (await db.getAll('companies')).find(c=>c.id===companyId) : null;
    const obj = {
      id: rSave.dataset.edit || uid(8),
      name,
      description: rDesc.value,
      companyId: companyId,
      companyName: company ? company.name : '',
      materials,
      steps,
      updated: nowISO()
    };
    await db.put('recipes', obj);
    rSave.dataset.edit = '';
    rName.value=''; rDesc.value=''; rMats.value=''; rSteps.value='';
    // keep the selected company to allow multiple recipes for same company
    await refresh(rCompany.value || '');
  };
  rClear.onclick = ()=>{ rSave.dataset.edit=''; rName.value=''; rDesc.value=''; rMats.value=''; rSteps.value=''; rCompany.value=''; };

  await loadCompaniesToSelect();
  // when user changes company selection, refresh list to show only that company's recipes
  rCompany.addEventListener('change', ()=> refresh(rCompany.value || ''));
  // initial refresh shows all if no company selected
  await refresh('');
}

// Board screen
async function initBoard(){
  const video = document.getElementById('qrVideo');
  const canvas = document.getElementById('qrCanvas');
  const startCam = document.getElementById('startCam');
  const stopCam = document.getElementById('stopCam');
  const manualStart = document.getElementById('manualStart');
  const selectRecipe = document.getElementById('selectRecipe');
  const selectCompany = document.getElementById('selectCompany');
  const createBatch = document.getElementById('createBatch');
  const batchQty = document.getElementById('batchQty');
  const batchHours = document.getElementById('batchHours');
  const batchesList = document.getElementById('batchesList');
  const exportCsv = document.getElementById('exportCsv');
  const exportXlsx = document.getElementById('exportXlsx');

  function stopScanner(){
    scanActive=false;
    if(scanInterval) { clearInterval(scanInterval); scanInterval=null; }
    if(videoStream){
      videoStream.getTracks().forEach(t=>t.stop());
      videoStream=null;
    }
    video.srcObject = null;
  }

  async function startScanner(){
    stopScanner();
    try {
      const s = await navigator.mediaDevices.getUserMedia({video:{facingMode:'environment'}});
      videoStream = s;
      video.srcObject = s;
      video.play();
      scanActive = true;
      const ctx = canvas.getContext('2d');
      scanInterval = setInterval(()=>{
        if(video.videoWidth===0 || video.videoHeight===0) return;
        canvas.width = video.videoWidth; canvas.height = video.videoHeight;
        ctx.drawImage(video,0,0,canvas.width,canvas.height);
        const img = ctx.getImageData(0,0,canvas.width,canvas.height);
        const code = jsQR(img.data, img.width, img.height);
        if(code){
          handleScanned(code.data);
        }
      }, 300);
    } catch(e){
      await showAlert('No se pudo acceder a la cámara: ' + (e.message||e));
    }
  }

  async function handleScanned(text){
    // QR format: JSON with {type:'batch', recipeId, qty, batchRef}
    let payload;
    try { payload = JSON.parse(text); } catch(e){ payload = {raw:text}; }
    if(payload.type==='batch' && payload.recipeId){
      await createBatchFromQR(payload.recipeId, payload.qty || 1, payload.batchRef || null);
    } else {
      // unknown - offer to create a batch with raw label
      if(await showConfirm('QR leído: \"'+text+'\". Crear lote con este identificador?')){
        await createBatchFromQR(null,1,text);
      }
    }
  }

  // load recipes into select; if companyId provided only include recipes for that company
  async function loadRecipesToSelect(companyId = ''){
    selectRecipe.innerHTML = '<option value="">-- seleccionar --</option>';
    const recs = await db.getAll('recipes');
    const filtered = companyId ? recs.filter(r=> (r.companyId||'') === companyId ) : recs;
    // sort by name
    filtered.sort((a,b)=> (a.name||'').localeCompare(b.name||'') ).forEach(r=>{
      const o=document.createElement('option');
      o.value=r.id; o.textContent=r.name;
      selectRecipe.appendChild(o);
    });
  }

  async function loadCompaniesToSelectBoard(){
    if(!selectCompany) return;
    selectCompany.innerHTML = '<option value="">-- seleccionar --</option>';
    const comps = await db.getAll('companies');
    comps.sort((a,b)=>a.name.localeCompare(b.name)).forEach(c=>{
      const o = document.createElement('option');
      o.value = c.id;
      o.textContent = c.name;
      selectCompany.appendChild(o);
    });
    // when board company selector changes, reload recipes to show only matching company recipes
    selectCompany.addEventListener('change', async ()=>{
      await loadRecipesToSelect(selectCompany.value || '');
    });
  }

  async function createBatchFromQR(recipeId, qty=1, batchRef=null, companyId=null){
    // attach company info if present
    let companyName = '';
    if(companyId){
      const comps = await db.getAll('companies');
      const c = comps.find(x=>x.id===companyId);
      if(c) companyName = c.name || '';
    }
    const batch = {
      id: uid(10),
      created: nowISO(),
      recipeId: recipeId,
      qty: Number(qty)||1,
      hours: Number(batchHours?.value) || 0,
      ref: batchRef || ('REF-'+uid(4)),
      status: 'active',
      companyId: companyId || null,
      companyName: companyName,
      history: [{when:nowISO(), ev:'started', note:'QR'}]
    };
    await db.put('batches', batch);
    renderBatches();
  }

  createBatch.onclick = async ()=>{
    const recId = selectRecipe.value || null;
    const compId = selectCompany ? (selectCompany.value || null) : null;
    // Validation: require both company and recipe before creating a batch
    if(!compId || !recId){
      if(!compId && !recId){
        await showAlert('Seleccione la empresa y la receta antes de crear un lote.');
      } else if(!compId){
        await showAlert('Seleccione la empresa antes de crear un lote.');
      } else {
        await showAlert('Seleccione la receta antes de crear un lote.');
      }
      return;
    }
    const qty = Number(batchQty.value) || 1;
    const hours = Number(batchHours?.value) || 0;
    await createBatchFromQR(recId, qty, null, compId);
  };

  manualStart.onclick = async ()=>{
    // require company and recipe selection for manual start
    const compId = selectCompany ? (selectCompany.value || null) : null;
    const recId = selectRecipe ? (selectRecipe.value || null) : null;

    if(!compId || !recId){
      if(!compId && !recId){
        await showAlert('Seleccione la empresa y la receta antes de iniciar manualmente un lote.');
      } else if(!compId){
        await showAlert('Seleccione la empresa antes de iniciar manualmente un lote.');
      } else {
        await showAlert('Seleccione la receta antes de iniciar manualmente un lote.');
      }
      return;
    }

    // confirm creation using modal confirm dialog and use current qty field
    const compName = (selectCompany.options[selectCompany.selectedIndex] || {}).text || '';
    const recName = (selectRecipe.options[selectRecipe.selectedIndex] || {}).text || '';
    const qty = Number(batchQty.value) || 1;

    const ok = await showConfirm(`Crear lote manual para:\nEmpresa: ${compName}\nReceta: ${recName}\nCantidad prevista: ${qty}\n\n¿Desea continuar?`, 'Iniciar lote manual');
    if(!ok) {
      await showAlert('Inicio manual cancelado.', 'Iniciar lote manual');
      return;
    }

    // create batch using selected company and recipe; ref left to auto-generated
    await createBatchFromQR(recId, qty, null, compId);
    await showAlert('Lote manual creado correctamente.', 'Iniciar lote manual');
  };

  startCam.onclick = ()=>startScanner();
  stopCam.onclick = ()=>stopScanner();

  // Helper to open modal for editing batch
  function _getEditModalEls(){
    return {
      modal: document.getElementById('editBatchModal'),
      ref: document.getElementById('editRef'),
      qty: document.getElementById('editQty'),
      hours: document.getElementById('editHours'),
      cancel: document.getElementById('editCancel'),
      accept: document.getElementById('editAccept'),
      close: document.getElementById('editClose')
    };
  }

  let _currentEditingBatchId = null;
  function openEditModalForBatch(batch){
    const els = _getEditModalEls();
    if(!els.modal) return;
    _currentEditingBatchId = batch.id;
    els.ref.value = batch.ref || '';
    els.qty.value = batch.qty || 1;
    els.hours.value = batch.hours || 0;
    els.modal.classList.remove('hidden');
    els.modal.setAttribute('aria-hidden','false');
  }
  function closeEditModal(){
    const els = _getEditModalEls();
    if(!els.modal) return;
    els.modal.classList.add('hidden');
    els.modal.setAttribute('aria-hidden','true');
    _currentEditingBatchId = null;
  }

  // modal buttons
  (function wireEditModalButtons(){
    const els = _getEditModalEls();
    if(!els.modal) return;
    els.cancel.addEventListener('click', ()=> closeEditModal());
    els.close.addEventListener('click', ()=> closeEditModal());
    els.accept.addEventListener('click', async ()=>{
      if(!_currentEditingBatchId) return closeEditModal();
      try {
        const all = await db.getAll('batches');
        const b = all.find(x=>x.id===_currentEditingBatchId);
        if(!b) return closeEditModal();
        // read values and validate
        const newRef = (els.ref.value||'').trim();
        const nq = Number(els.qty.value);
        const nh = Number(els.hours.value);
        if(!newRef){ await showAlert('Referencia es requerida'); return; }
        b.ref = newRef;
        b.qty = Number.isFinite(nq) && nq > 0 ? nq : b.qty;
        b.hours = Number.isFinite(nh) && nh >= 0 ? nh : b.hours;
        b.updated = nowISO();
        b.history = b.history || [];
        b.history.push({when:nowISO(), ev:'edited', note:'edición desde modal'});
        await db.put('batches', b);
        closeEditModal();
        await renderBatches();
        renderMetrics();
      } catch(err){
        console.error(err);
        await showAlert('Error guardando cambios: '+(err.message||err));
      }
    });
  })();

  async function renderBatches(){
    const batches = await db.getAll('batches');
    const recipes = await db.getAll('recipes');
    batchesList.innerHTML = '';
    batches.sort((a,b)=>a.created < b.created ? 1 : -1).forEach(b=>{
      const r = recipes.find(x=>x.id===b.recipeId);
      const companyLabel = b.companyName ? `${b.companyName} • ` : (b.companyId ? `empresa:${b.companyId} • ` : '');
      const div = document.createElement('div'); div.className='item';
      div.innerHTML = `<div>
        <strong>${b.ref || ('Lote '+b.id)}</strong><br>
        <small>${companyLabel}${r? r.name : (b.recipeId?('rec:'+b.recipeId):'Sin receta')} • qty: ${b.qty} • ${b.status}</small>
      </div>
      <div>
        <button data-id="${b.id}" class="edit icon-btn" title="Editar">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5z"/></svg>
        </button>
        <button data-id="${b.id}" class="advance icon-btn" title="${b.status==='active' ? 'Actualizar' : 'Reabrir'}">
          ${b.status==='active' ? '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="1 4 1 10 7 10"/><path d="M23 20v-6a9 9 0 0 0-9-9H8"/></svg>' : '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 10v6a2 2 0 0 1-2 2H7"/><polyline points="7 14 3 10 7 6"/></svg>'}
        </button>
        <button data-id="${b.id}" class="complete icon-btn" title="Completar">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>
        </button>
        <button data-id="${b.id}" class="delete icon-btn" title="Borrar">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2"/></svg>
        </button>
      </div>`;
      batchesList.appendChild(div);
    });

    batchesList.querySelectorAll('.edit').forEach(btn=>{
      btn.onclick = async ()=>{
        const id = btn.dataset.id;
        const all = await db.getAll('batches');
        const b = all.find(x=>x.id===id);
        if(!b) return;
        openEditModalForBatch(b);
      };
    });
    batchesList.querySelectorAll('.advance').forEach(btn=>{
      btn.onclick = async ()=>{
        const id = btn.dataset.id;
        const all = await db.getAll('batches');
        const b = all.find(x=>x.id===id);
        if(!b) return;
        b.history = b.history || [];
        b.history.push({when:nowISO(), ev:'update', note:'estado avanzado'});
        b.updated = nowISO();
        await db.put('batches', {...b, status: b.status === 'active' ? 'in_progress' : 'active'});
        renderBatches(); renderMetrics();
      };
    });
    batchesList.querySelectorAll('.complete').forEach(btn=>{
      btn.onclick = async ()=>{
        const id = btn.dataset.id;
        const all = await db.getAll('batches');
        const b = all.find(x=>x.id===id);
        if(!b) return;
        b.status = 'completed';
        b.history = b.history || [];
        b.history.push({when:nowISO(), ev:'completed'});
        b.completedAt = nowISO();
        await db.put('batches', b);
        renderBatches(); renderMetrics();
      };
    });
    batchesList.querySelectorAll('.delete').forEach(btn=>{
      btn.onclick = async ()=>{
        if(!(await showConfirm('Borrar lote?'))) return;
        await db.del('batches', btn.dataset.id);
        renderBatches(); renderMetrics();
      };
    });

    renderMetrics();
  }

  async function renderMetrics(){
    const batches = await db.getAll('batches');
    const total = batches.length;
    const active = batches.filter(b=>b.status==='active' || b.status==='in_progress').length;
    const complete = batches.filter(b=>b.status==='completed').length;
    document.getElementById('m-total').textContent = total;
    document.getElementById('m-active').textContent = active;
    document.getElementById('m-complete').textContent = complete;
  }

  exportCsv.onclick = async ()=>{
    const batches = await db.getAll('batches');
    const recipes = await db.getAll('recipes');
    const rows = batches.map(b=>{
      const r = recipes.find(x=>x.id===b.recipeId);
      return {
        id:b.id, ref:b.ref, recipe: r? r.name : b.recipeId || '',
        qty:b.qty, hours: b.hours || 0, status:b.status, created:b.created, completedAt:b.completedAt||'', history: JSON.stringify(b.history||[])
      };
    });
    const csv = toCSV(rows);
    downloadBlob(csv, 'lotes.csv', 'text/csv;charset=utf-8;');
  };

  exportXlsx.onclick = async ()=>{
    const batches = await db.getAll('batches');
    const recipes = await db.getAll('recipes');
    const rows = batches.map(b=>{
      const r = recipes.find(x=>x.id===b.recipeId);
      return {
        id:b.id, ref:b.ref, recipe: r? r.name : b.recipeId || '',
        qty:b.qty, hours: b.hours || 0, status:b.status, created:b.created, completedAt:b.completedAt||'', history: JSON.stringify(b.history||[])
      };
    });
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Lotes');
    const wbout = XLSX.write(wb, {bookType:'xlsx', type:'array'});
    const blob = new Blob([wbout], {type:'application/octet-stream'});
    downloadBlob(blob, 'lotes.xlsx');
  };

  function toCSV(arr){
    if(!arr || !arr.length) return '';
    const keys = Object.keys(arr[0]);
    const esc = s => ('\"'+String(s||'').replace(/\"/g,'\"\"')+'\"');
    return keys.join(',') + '\n' + arr.map(r=>keys.map(k=>esc(r[k])).join(',')).join('\n');
  }
  function downloadBlob(content, filename='data.csv', mime='application/octet-stream'){
    const blob = (content instanceof Blob) ? content : new Blob([content], {type:mime});
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a'); a.href = url; a.download = filename; document.body.appendChild(a); a.click();
    a.remove(); URL.revokeObjectURL(url);
  }

  // initial load
  await loadRecipesToSelect();
  await loadCompaniesToSelectBoard();
  await renderBatches();
}

// Initialize
renderShell();

// Help modal logic
document.addEventListener('click', (e)=>{
  const helpBtn = document.getElementById('helpBtn');
  const helpModal = document.getElementById('helpModal');
  const close = document.getElementById('closeHelp');
  if(!helpBtn || !helpModal) return;
  if(e.target === helpBtn){
    helpModal.classList.remove('hidden');
    helpModal.setAttribute('aria-hidden','false');
  }
  if(e.target === close || e.target === helpModal){
    helpModal.classList.add('hidden');
    helpModal.setAttribute('aria-hidden','true');
  }
});