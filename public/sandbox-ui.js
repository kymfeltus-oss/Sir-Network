/* Local sandbox-only Society and billing controls. */
(function(){
  'use strict';
  const lateStyles=document.createElement('style');
  lateStyles.textContent='button,a{min-height:44px}.btn.small{min-height:44px}.nav a{min-width:44px}body.social-district .nav a{min-height:44px;min-width:44px}body.social-district .soc-actions button,body.social-district .soc-actions a{min-height:44px}body.social-district .sf-top-action{min-height:44px;min-width:44px}body.social-district .sf-nav-collapse{min-height:44px}body.social-district .sf-caption h3 a,body.social-district .sf-card-head a{display:inline-flex;align-items:center;min-height:44px}input,select,textarea{font-size:16px}';
  document.head.appendChild(lateStyles);
  const text=value=>String(value??'');
  const escLocal=value=>text(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const value=(form,name)=>new FormData(form).get(name)||'';
  const field=(name,label,type='text',placeholder='')=>`<label>${label}<input name="${name}" type="${type}" placeholder="${placeholder}" required></label>`;
  const status=(message,state='info')=>`<div class="sandbox-status" data-sandbox-status data-state="${state}" role="${state==='error'?'alert':'status'}">${escLocal(message)}</div>`;
  const panel=(title,copy,form)=>`<section class="sandbox-panel"><h2>${title}</h2><p>${copy}</p>${form}</section>`;
  function decorateEmptyStates(root){
    (root||document).querySelectorAll('.soc-empty,.sf-grid,.stack').forEach(container=>{
      if(container.querySelector('.sandbox-empty-action,a.btn,button'))return;
      const text=container.textContent||'';
      if(!/No |Nothing|empty|starts here|yet\./i.test(text))return;
      const action=document.createElement('a');action.className='btn lime small sandbox-empty-action';action.href='#social/compose';action.textContent='Create a post';container.appendChild(action);
    });
  }
  window.sandboxSocietyPage=async function(){
    if(typeof me==='undefined'||!me.user)return `<div class="sandbox-shell"><section class="sandbox-panel"><span class="micro">LOCAL SANDBOX</span><h1>Sandbox commerce<span class="dot">.</span></h1><p>Sign in to test Society launch, payout setup, membership activation, gated content, and local billing state.</p>${link('login','Sign in','btn lime')}${link('register','Create account','btn out')}</section></div>`;
    let billing=null;
    try{billing=await api('sandbox/billing')}catch(e){return `<div class="sandbox-shell"><section class="sandbox-panel"><span class="micro">LOCAL SANDBOX</span><h1>Sandbox commerce<span class="dot">.</span></h1><p class="error">${escLocal(e.message)}</p>${link('discover','Return to discovery','btn out')}</section></div>`;}
    const memberships=billing.memberships?.length?billing.memberships.map(x=>`<div class="sandbox-empty"><strong>${escLocal(x.society_name)} / ${escLocal(x.title)}</strong><span>${escLocal(x.status)} · ${escLocal(x.subscription_id)}</span><button type="button" class="btn out" data-sandbox-billing="1">Manage Membership</button><span data-sandbox-view="membership-${x.id}">State not checked.</span></div>`).join(''):`<div class="sandbox-empty"><span>No Socialite memberships yet.</span><a class="btn lime" href="#sandbox/society">Register a Socialite</a></div>`;
    const societies=billing.societies?.length?billing.societies.map(x=>`<div class="sandbox-empty"><strong>${escLocal(x.name)}</strong><span>${x.payouts_enabled?'Payouts enabled':'Payout setup incomplete'} · ${x.is_live?'Live in sandbox':'Draft'}</span><button type="button" class="btn out" data-sandbox-payout="${x.id}">Payout Status</button><span data-sandbox-view="payout-${x.id}">State not checked.</span></div>`).join(''):`<div class="sandbox-empty"><span>No Society exists yet.</span><a class="btn lime" href="#sandbox/society">Launch a SIR Society</a></div>`;
    return `<div class="sandbox-shell"><div><span class="micro">LOCAL SANDBOX / NO LIVE STRIPE</span><h1>Sandbox commerce<span class="dot">.</span></h1><p class="muted">Provider: ${escLocal(billing.provider)} · Customer: ${escLocal(billing.customer.customer_id)}</p></div><div class="sandbox-grid">${panel('Launch a SIR Society','Create a persisted creator Society and local deterministic account.',`<form class="sandbox-form" data-sandbox-form="society-create">${field('name','Society name','text','Culture Society')}${field('slug','Slug','text','culture-society')}${field('description','Description','text','A local sandbox Society.')}${status('Ready')}<button class="btn lime" type="submit">Launch a SIR Society</button></form>`)}${panel('Payout setup','Complete local payout onboarding without a live provider.',`<form class="sandbox-form" data-sandbox-form="payout-setup">${field('society_id','Society ID','number','1')}${status('Ready')}<button class="btn lime" type="submit">Complete Sandbox Payout Setup</button></form>`)}${panel('Membership tier','Create a persisted Society tier with deterministic product and price IDs.',`<form class="sandbox-form" data-sandbox-form="tier-create">${field('society_id','Society ID','number','1')}${field('title','Tier title','text','Socialite')}${field('description','Tier description','text','Members-only access.')}${field('amount_cents','Price in cents','number','1000')}${status('Ready')}<button class="btn lime" type="submit">Create Membership Tier</button></form>`)}${panel('Socialite registration','Register the current account for a persisted tier before simulating checkout.',`<form class="sandbox-form" data-sandbox-form="socialite-register">${field('society_id','Society ID','number','1')}${field('tier_id','Tier ID','number','1')}${status('Ready')}<button class="btn lime" type="submit">Register as Socialite</button></form>`)}${panel('Sandbox checkout / webhook','Activate or cancel a membership through the local Stripe-compatible event adapter.',`<form class="sandbox-form" data-sandbox-form="stripe-event">${field('membership_id','Membership ID','number','1')}<label>Event<select name="event_type"><option value="checkout.session.completed">Checkout completed</option><option value="customer.subscription.deleted">Subscription cancelled</option></select></label>${status('Ready')}<button class="btn lime" type="submit">Simulate Sandbox Checkout / Webhook</button></form>`)}</div><section class="sandbox-panel"><h2>Memberships</h2><div class="sandbox-grid">${memberships}</div></section><section class="sandbox-panel"><h2>Payout status</h2><p>Read the persisted sandbox account state without changing it.</p><div class="sandbox-grid">${societies}</div></section></div>`;
  };
  if(typeof networkMenu==='function'){
    const baseNetworkMenu=networkMenu;
    networkMenu=function(){return baseNetworkMenu()+ (me.capabilities?.sandbox_mode?`<section class="sandbox-panel"><span class="micro">LOCAL ONLY</span><h2>Sandbox commerce</h2><p>Run persisted Society and Socialite acceptance flows without a live provider.</p>${link('sandbox/society','Open sandbox commerce','btn lime')}</section>`:'');};
  }
  document.addEventListener('submit',async event=>{
    const form=event.target.closest('[data-sandbox-form]');if(!form)return;event.preventDefault();
    const button=form.querySelector('button[type=submit]'),statusEl=form.querySelector('[data-sandbox-status]'),original=button?.textContent;
    if(button){button.disabled=true;button.textContent='Processing…';}if(statusEl){statusEl.dataset.state='info';statusEl.textContent='Saving to the sandbox SQLite database…';}
    try{
      const kind=form.dataset.sandboxForm;let result;
      if(kind==='society-create')result=await api('society/create','POST',{name:value(form,'name'),slug:value(form,'slug'),description:value(form,'description')});
      else if(kind==='payout-setup')result=await api('society/'+Number(value(form,'society_id'))+'/payout-setup','POST',{});
      else if(kind==='tier-create')result=await api('society/tiers','POST',{society_id:Number(value(form,'society_id')),title:value(form,'title'),description:value(form,'description'),amount_cents:Number(value(form,'amount_cents'))});
      else if(kind==='socialite-register')result=await api('socialite/register','POST',{society_id:Number(value(form,'society_id')),tier_id:Number(value(form,'tier_id'))});
      else if(kind==='stripe-event')result=await api('sandbox/stripe/simulate-event','POST',{membership_id:Number(value(form,'membership_id')),event_type:value(form,'event_type')});
      else throw Error('Unknown sandbox action.');
      if(statusEl){statusEl.dataset.state='success';statusEl.textContent='Saved: '+JSON.stringify(result);}
      if(kind==='tier-create')form.insertAdjacentHTML('beforeend',`<div class="sandbox-empty"><strong>Tier card: ${escLocal(result.title)}</strong><span>${escLocal(result.amount_cents)} cents · ${escLocal(result.product_id)} · ${escLocal(result.price_id)}</span></div>`);
      if(kind==='stripe-event')form.insertAdjacentHTML('beforeend',`<div class="sandbox-empty"><strong>Membership status: ${escLocal(result.status)}</strong><span>Event ${escLocal(result.event_type)} persisted.</span></div>`);
      if(typeof toast==='function')toast('Sandbox state saved.');
    }catch(error){if(statusEl){statusEl.dataset.state='error';statusEl.textContent=error.message||'Sandbox request failed.';}if(typeof toast==='function')toast(error.message||'Sandbox request failed.');}
    finally{if(button){button.disabled=false;button.textContent=original;}}
  });
  document.addEventListener('click',async event=>{
    const button=event.target.closest('[data-sandbox-billing],[data-sandbox-payout]');
    if(!button)return;
    event.preventDefault();
    const original=button.textContent,view=button.parentElement?.querySelector('[data-sandbox-view]');
    button.disabled=true;button.textContent='Loading…';if(view)view.textContent='Loading persisted state…';
    try{
      const result=button.dataset.sandboxPayout?await api('society/'+Number(button.dataset.sandboxPayout)+'/payout'):await api('sandbox/billing');
      if(view)view.textContent=JSON.stringify(result);
      if(typeof toast==='function')toast('Sandbox state loaded.');
    }catch(error){if(view)view.textContent='Error: '+(error.message||'Sandbox request failed.');if(typeof toast==='function')toast(error.message||'Sandbox request failed.');}
    finally{button.disabled=false;button.textContent=original;}
  });
  document.addEventListener('DOMContentLoaded',()=>decorateEmptyStates(document));
  window.addEventListener('hashchange',()=>window.setTimeout(()=>decorateEmptyStates(document),0));
  new MutationObserver(records=>records.forEach(record=>record.addedNodes.forEach(node=>{if(node.nodeType===1)decorateEmptyStates(node);}))).observe(document.getElementById('main')||document.body,{childList:true,subtree:true});
})();

/* Society Live: server-gated Mux playback for the existing live district. */
(function(){
  'use strict';
  let hls=null,poll=null,scriptPromise=null;
  const style=document.createElement('style');
  style.textContent=`#live.mux-live-shell{margin:0 0 24px}.mux-live-header{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:10px}.mux-live-header h2{margin:0;letter-spacing:-.05em}.mux-live-status{display:inline-flex;align-items:center;min-height:32px;padding:5px 10px;border:1px solid #555;border-radius:999px;font-size:11px;font-weight:800;letter-spacing:.08em}.mux-live-status.on-air{background:#e9ff9d;color:#111;border-color:#e9ff9d}.mux-live-status.standby{color:#ddd}.live-stage{position:relative;width:100%;aspect-ratio:16/9;overflow:hidden;background:#090909;border:1px solid #3c3c42;display:grid;place-items:center}.live-stage video{display:block;width:100%;height:100%;object-fit:contain;background:#000}.mux-live-placeholder{position:absolute;inset:0;display:grid;place-items:center;padding:20px;text-align:center;background:radial-gradient(circle at 50% 35%,#333 0,#111 58%,#080808 100%);color:#f7f6f2}.mux-live-placeholder[hidden],.mux-live-gate[hidden]{display:none}.mux-live-placeholder>div,.mux-live-gate>div{max-width:560px}.mux-live-placeholder h3,.mux-live-gate h3{margin:0 0 8px;font-size:clamp(24px,4vw,48px);letter-spacing:-.06em}.mux-live-placeholder p,.mux-live-gate p{margin:0 0 14px;color:#c6c6ca}.mux-live-gate{position:absolute;inset:0;display:grid;place-items:center;padding:20px;text-align:center;background:rgba(14,14,16,.76);backdrop-filter:blur(14px);color:#fff}.mux-live-actions{display:flex;justify-content:center;flex-wrap:wrap;gap:8px}.mux-live-actions a,.mux-live-actions button{min-width:44px;min-height:44px}.mux-live-note{margin-top:8px;font-size:12px;color:#aaa}@media(max-width:700px){.mux-live-header{align-items:flex-start;flex-direction:column}.live-stage{min-height:0}.mux-live-placeholder,.mux-live-gate{padding:14px}.mux-live-placeholder h3,.mux-live-gate h3{font-size:30px}}@media(prefers-reduced-motion:reduce){.mux-live-shell *{scroll-behavior:auto!important;transition:none!important}}`;
  document.head.appendChild(style);
  const currentLive=()=>/^#live(?:\/|$)/i.test(location.hash||'');
  const escText=value=>String(value??'');
  function stageMarkup(){
    const shell=document.createElement('section');shell.id='live';shell.className='mux-live-shell';shell.setAttribute('aria-label','Society Live');
    shell.innerHTML='<div class="mux-live-header"><div><span class="watch-kicker">SIR. NETWORK / SOCIETY LIVE</span><h2>Society Live<span class="dot">.</span></h2></div><span class="mux-live-status standby" data-mux-status aria-live="polite">STANDBY — SAT / 8:00 PM</span></div><div class="live-stage"><video controls playsinline preload="none" aria-label="Society Live broadcast" hidden></video><div class="mux-live-placeholder" data-mux-placeholder><div><h3>Society Live is standing by.</h3><p data-mux-copy>Live status is checking securely.</p><div class="mux-live-actions"><button type="button" class="btn lime" data-mux-enter>Enter when live</button></div></div></div><div class="mux-live-gate" data-mux-gate hidden><div><h3>Members-only live access.</h3><p data-mux-gate-copy>Enter when live to watch the broadcast inside SIR. NETWORK.</p><div class="mux-live-actions"><button type="button" class="btn lime" data-mux-enter>Enter when live</button><a class="btn out" href="#access">View access</a></div><p class="mux-live-note" data-mux-gate-note></p></div></div></div>';
    return shell;
  }
  function setStatus(shell,state){
    const pill=shell.querySelector('[data-mux-status]');if(!pill)return;
    const active=!!state?.active;pill.textContent=active?'ON AIR':'STANDBY — SAT / 8:00 PM';pill.classList.toggle('on-air',active);pill.classList.toggle('standby',!active);
  }
  function showPlaceholder(shell,message,keepVideo=false){
    const p=shell.querySelector('[data-mux-placeholder]'),copy=shell.querySelector('[data-mux-copy]');if(copy)copy.textContent=message;if(p)p.hidden=false;
    const video=shell.querySelector('video');if(video)video.hidden=!keepVideo;
  }
  function showGate(shell,copy,note){
    const gate=shell.querySelector('[data-mux-gate]');if(!gate)return;gate.hidden=false;const text=gate.querySelector('[data-mux-gate-copy]');const noteEl=gate.querySelector('[data-mux-gate-note]');if(text)text.textContent=copy;if(noteEl)noteEl.textContent=note||'';const p=shell.querySelector('[data-mux-placeholder]');if(p)p.hidden=true;
  }
  function hideGate(shell){const gate=shell.querySelector('[data-mux-gate]');if(gate)gate.hidden=true;}
  function loadHlsScript(){
    if(window.Hls)return Promise.resolve(window.Hls);if(scriptPromise)return scriptPromise;
    scriptPromise=new Promise((resolve,reject)=>{const script=document.createElement('script');script.src='https://cdn.jsdelivr.net/npm/hls.js@1.5.17/dist/hls.min.js';script.async=true;script.onload=()=>resolve(window.Hls);script.onerror=()=>reject(new Error('HLS playback support could not be loaded.'));document.head.appendChild(script);});
    return scriptPromise;
  }
  async function attachPlayback(shell,manifest){
    const video=shell.querySelector('video');if(!video||!manifest?.playback_url)return;
    if(hls){hls.destroy();hls=null}video.hidden=false;hideGate(shell);const placeholder=shell.querySelector('[data-mux-placeholder]');if(placeholder)placeholder.hidden=true;
    const url=manifest.playback_url;
    if(video.canPlayType('application/vnd.apple.mpegurl')){video.src=url;return}
    try{const Hls=await loadHlsScript();if(Hls?.isSupported()){hls=new Hls({enableWorker:true});hls.loadSource(url);hls.attachMedia(video);return}showPlaceholder(shell,'This browser does not support HLS playback.');}catch(error){showPlaceholder(shell,error.message||'HLS playback is unavailable in this browser.');}
  }
  async function hydrate(shell){
    try{
      const state=await api('stream/status');if(!shell.isConnected)return;setStatus(shell,state);
      if(!state.authorized){showPlaceholder(shell,state.active?'Society Live is on air. Sign in or unlock the required Socialite tier to enter.':'Live access is reserved for the configured Socialite tier.');shell.querySelectorAll('[data-mux-enter]').forEach(enter=>enter.dataset.muxDestination=me?.user?'access':'login');return}
      const manifest=await api('stream/manifest');if(!shell.isConnected)return;await attachPlayback(shell,manifest);if(manifest.status!=='ON AIR')showPlaceholder(shell,'Your Socialite access is active. The Mux broadcast will appear here when it goes on air.',true);
    }catch(error){if(shell.isConnected)showPlaceholder(shell,error.message||'Society Live is unavailable right now.');}
  }
  function destroy(){if(poll){clearInterval(poll);poll=null}if(hls){hls.destroy();hls=null}}
  function mount(){
    if(!currentLive()){destroy();return}const main=document.getElementById('main');if(!main||main.querySelector('#live.mux-live-shell'))return;destroy();const shell=stageMarkup();main.prepend(shell);shell.addEventListener('click',event=>{const enter=event.target.closest('[data-mux-enter]');if(!enter)return;const gate=shell.querySelector('[data-mux-gate]');if(gate?.hidden){showGate(shell,'Live access is reserved for the configured Socialite tier.','Sign in or open Access to continue.');return}const destination=enter.dataset.muxDestination||'login';location.hash=destination==='access'?'access':'login';});hydrate(shell);poll=setInterval(()=>{if(!shell.isConnected||!currentLive()){destroy();return}hydrate(shell)},30000);
  }
  window.addEventListener('hashchange',()=>setTimeout(mount,0));
  const main=document.getElementById('main');if(main)new MutationObserver(()=>setTimeout(mount,0)).observe(main,{childList:true});
  setTimeout(mount,0);
})();
