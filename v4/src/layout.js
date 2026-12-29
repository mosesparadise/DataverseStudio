// Layout preferences are specific to this tab. Never retain trace data here.
const applyLayout = (() => {
  const phone = matchMedia('(max-width: 920px)');
  const shortScreen = matchMedia('(max-height: 800px)');
  const sizes = {};
  let metricsExpanded, focused = false, mobilePane = 'list', previousScroll = 0;
  let reflow, escapeFocus, observer;
  let openSelection = phone.matches && /[?&]correlation=/.test(location.hash);
  const clamp = (value,min,max) => Math.min(max,Math.max(value,min));
  const glyphs = {
    focus: 'M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5',
    restore: 'M4 9h5V4m11 5h-5V4M4 15h5v5m11-5h-5v5',
    fit: 'M4 5v14m16-14v14M7 12h10m-7-3-3 3 3 3m4-6 3 3-3 3'
  };
  function control(name,label,classes,glyph) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = classes; b.dataset.layout = name;
    b.title = label; b.setAttribute('aria-label',label);
    if (glyph) setGlyph(b,glyph);
    return b;
  }
  function setGlyph(button,key) {
    button.innerHTML = '<svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7"><path d="'+glyphs[key]+'"/></svg>';
  }
  // Splitters use the separator pattern. Pointer, arrows, Home/End and reset all
  // pass through the same constraint calculation, including after a window resize.
  function splitter(key,label,controlled) {
    const bar = document.createElement('div');
    const horizontal = key === 'graph';
    const coordinate = horizontal ? 'clientY' : 'clientX';
    bar.className = 'layout-divider adjust-'+key;
    bar.tabIndex = 0;
    bar.setAttribute('role','separator');
    bar.setAttribute('aria-label',label);
    bar.setAttribute('aria-controls',controlled);
    bar.setAttribute('aria-orientation',horizontal?'horizontal':'vertical');
    bar.title = label+' · Drag or press arrow keys. Double-click or press Enter to reset.';
    bar.setAttribute('aria-description',bar.title);
    let origin,initial;
    const value = () => Number(bar.getAttribute('aria-valuenow'));
    const adjust = next => {
      if (next == null) delete sizes[key];
      else sizes[key]=clamp(Math.round(next),+bar.getAttribute('aria-valuemin'),+bar.getAttribute('aria-valuemax'));
      reflow?.();
    };
    bar.onpointerdown = e => {
      if (e.button !== 0 || !e.isPrimary) return;
      e.preventDefault();
      origin=e[coordinate]; initial=value();
      bar.setPointerCapture(e.pointerId);
      bar.classList.add('is-dragging');
      bar.focus({preventScroll:true});
    };
    bar.onpointermove = e => {
      if (bar.hasPointerCapture(e.pointerId)) adjust(initial + e[coordinate] - origin);
    };
    bar.onlostpointercapture = () => bar.classList.remove('is-dragging');
    bar.ondblclick = () => adjust(null);
    bar.onkeydown = e => {
      const delta = e.shiftKey ? 40 : 10;
      const keys = horizontal ? ['ArrowUp','ArrowDown'] : ['ArrowLeft','ArrowRight'];
      if (keys.includes(e.key)) adjust(value() + (e.key === keys[0] ? -delta : delta));
      else if (e.key==='Home') adjust(-Infinity);
      else if (e.key==='End') adjust(Infinity);
      else if (e.key==='Enter') adjust(null);
      else return;
      e.preventDefault(); e.stopPropagation();
    };
    return bar;
  }
  function constrain(root,bar,key,min,max,auto) {
    max=Math.max(min,Math.floor(max));
    const v=clamp(Math.round(sizes[key] ?? auto),min,max);
    root.style.setProperty('--layout-'+key,v+'px');
    if(bar){
      bar.setAttribute('aria-valuemin',min);
      bar.setAttribute('aria-valuemax',max);
      bar.setAttribute('aria-valuenow',v);
      bar.setAttribute('aria-valuetext',v+' pixels');
    }
    return v;
  }
  window.addEventListener('resize',()=>reflow?.());
  document.addEventListener('keydown',e=>{
    if(!focused || document.body.classList.contains('modal-open')) return;
    const editing=e.target.matches('input,textarea,select,[contenteditable=true]');
    if(e.key==='Escape'&&!editing) escapeFocus?.(true);
    if(e.key==='/'&&!editing) escapeFocus?.(false);
  },true);
  document.addEventListener('click',e=>{
    const action=e.target.closest('[data-action]')?.dataset.action;
    if(phone.matches && (action==='select-group'||action==='open-group')) openSelection=true;
  },true);
  return function applyLayout(s) {
    observer?.disconnect(); reflow=null; escapeFocus=null;
    const host=document.getElementById('app');
    for(const table of host.querySelectorAll('.data-table:has(.plugin-link)')){
      const headers=table.querySelectorAll('th');
      for(const cell of table.querySelectorAll('td:not(:first-child,:last-child)')){
        cell.dataset.stat=headers[cell.cellIndex]?.textContent||'';
      }
    }
    const root=host.querySelector('.explorer-workspace');
    const graph=root?.querySelector('#graph-scroll');
    if (!graph) focused=false;
    host.classList.toggle('is-focusing',focused);
    if(!root){mobilePane='list';return;}
    const main=root.closest('main');
    main.classList.add('layout-explorer');
    const list=root.querySelector('.trace-list-panel'), panel=root.querySelector('.investigation-panel');
    list.id='layout-results'; panel.id='layout-investigation';
    const metrics=main.querySelector('.metrics-grid');
    const summary=control('metrics','Show metrics','btn secondary layout-metrics');
    if(metrics){
      metrics.id='layout-metrics';
      summary.setAttribute('aria-controls',metrics.id);
      summary.onclick=()=>{metricsExpanded=metrics.hidden;reflow();};
      main.querySelector('.heading-actions')?.prepend(summary);
    }
    const mobile=document.createElement('div');
    mobile.className='layout-panes segmented';mobile.setAttribute('role','group');
    mobile.setAttribute('aria-label','Trace workspace');
    const results=control('list','Show correlation groups',''), detail=control('detail','Show investigation','');
    results.textContent='Groups ('+s.filtered.length+')';detail.textContent='Investigation';
    results.setAttribute('aria-controls',list.id); detail.setAttribute('aria-controls',panel.id);
    detail.disabled=!graph;
    if(!graph)mobilePane='list';
    if(openSelection && graph && phone.matches) mobilePane='detail';
    results.onclick=()=>{mobilePane='list';reflow();};
    detail.onclick=()=>{mobilePane='detail';reflow();};
    mobile.append(results,detail);root.before(mobile);
    const listBar=splitter('list','Resize correlation list',list.id);
    list.after(listBar);
    const header=graph?.querySelector('.graph-table-header > div:first-child');
    const labelBar=splitter('label','Resize operation labels','graph-scroll');
    header?.append(labelBar);
    const inspector=panel.querySelector('.execution-inspector');
    const graphBar=splitter('graph','Resize timeline and inspector','graph-scroll');
    inspector?.before(graphBar);
    const focus=control('focus','Focus investigation','icon-btn layout-focus','focus');
    panel.querySelector('.investigation-actions')?.prepend(focus);
    const switchFocus=(enable,returnFocus=true)=>{
      if(enable)previousScroll=scrollY;
      focused=enable;
      host.classList.toggle('is-focusing',enable);
      if(enable)mobilePane='detail';
      reflow();
      window.scrollTo({top:enable?0:previousScroll,behavior:'instant'});
      if(returnFocus){
        focus.focus({preventScroll:true});focus.scrollIntoView({block:'nearest'});
      }
    };
    focus.onclick=()=>switchFocus(!focused);
    escapeFocus=restore=>switchFocus(false,restore);
    const tools=panel.querySelector('.graph-tools');
    if(tools && s.view==='waterfall'){
      const fit=control('fit','Zoom to fit','icon-btn','fit');
      fit.onclick=()=>{
        s.zoom=1;
        graph.querySelector('.waterfall-inner').style.setProperty('--zoom',1);
        tools.querySelector('span').textContent='1×';
        tools.querySelector('[data-action="zoom-in"]').disabled=false;
        tools.querySelector('[data-action="zoom-out"]').disabled=true;
        graph.scrollLeft=0;
        const announce=document.getElementById('live-region');
        if(announce)announce.textContent='Timeline fits available width.';
      };
      tools.querySelector('[data-action="zoom-in"]')?.after(fit);
    }
    panel.classList.toggle('layout-waterfall',s.view==='waterfall');
    reflow=()=>{
      const mobileDetail=mobilePane==='detail'&&!!graph;
      root.classList.toggle('layout-show-detail',mobileDetail);
      [results,detail].forEach((button,index)=>{
        const on=index===Number(mobileDetail);
        button.classList.toggle('active',on);
        button.setAttribute('aria-pressed',on);
      });
      if(metrics){
        const show=metricsExpanded ?? !(phone.matches || shortScreen.matches);
        metrics.hidden=!show;
        const caption=show?'Hide metrics':'Show metrics';
        summary.textContent=caption;summary.title=caption;
        summary.setAttribute('aria-label',caption);summary.setAttribute('aria-expanded',show);
      }
      const caption=focused?'Exit focus mode (Esc)':'Focus investigation';
      if(focus.title!==caption){
        focus.title=caption;focus.setAttribute('aria-label',caption);
        setGlyph(focus,focused?'restore':'focus');
      }
      focus.setAttribute('aria-pressed',focused);
      const width=root.clientWidth;
      constrain(root,listBar,'list',252,Math.min(490,width-548),clamp(width*.26,275,337));
      if(!graph||!graph.clientWidth)return;
      const w=graph.clientWidth;
      const labelMax=Math.min(530,w-(s.view==='waterfall'?248:303));
      const label=constrain(root,labelBar,'label',191,labelMax,clamp(w*.36,234,345));
      panel.classList.toggle('layout-condensed',w-label<298);
      // A shared vertical budget makes dragging the separator transfer real space.
      const budget=clamp(innerHeight-(focused?418:360),345,950);
      const content=graph.querySelector('.waterfall-inner')?.offsetHeight||380;
      const height=constrain(root,graphBar,'graph',158,budget-130,Math.min(budget*.59,focused?540:380,content+2));
      root.style.setProperty('--layout-inspector',budget-height+'px');
    };
    reflow();
    observer=new ResizeObserver(()=>reflow?.());observer.observe(root);
    if(graph)observer.observe(graph);
    if(openSelection && graph && phone.matches && !s.modal && !focused) {
      openSelection=false;
      requestAnimationFrame(()=>{
        if(!mobile.isConnected)return;
        detail.focus({preventScroll:true});
        mobile.scrollIntoView({block:'start',behavior:'instant'});
      });
    }
  };
})();
