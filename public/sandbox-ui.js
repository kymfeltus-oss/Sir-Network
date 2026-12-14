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

/* Society Live broadcast chat: real persisted messages, gated by the active broadcast entitlement. */
(function(){
  'use strict';
  var timer=null;
  function liveRoute(){return /^#live(?:\/|$)/i.test(location.hash||'')}
  function ensureChat(shell){
    var existing=shell.querySelector('[data-live-chat]');if(existing)return existing;
    var chat=document.createElement('aside');chat.className='mux-live-chat';chat.dataset.liveChat='1';chat.innerHTML='<div class="mux-live-chat-head"><div><span class="watch-kicker">SOCIETY LIVE / CHAT</span><h3>Live conversation</h3></div><span class="mux-live-chat-state" data-live-chat-state>CHECKING</span></div><div class="mux-live-chat-list" data-live-chat-list role="log" aria-live="polite"></div><form class="mux-live-chat-form" data-live-chat-form><input name="body" maxlength="500" minlength="1" required placeholder="Say something…" aria-label="Live chat message"><button type="submit" class="btn lime">Send</button></form><p class="mux-live-chat-note" data-live-chat-note></p></aside>';shell.append(chat);chat.querySelector('form').addEventListener('submit',async function(event){event.preventDefault();var input=event.currentTarget.elements.body,body=input.value.trim();if(!body)return;var id=chat.dataset.broadcastId;try{await api('live/chat','POST',{broadcast_id:Number(id),body:body});input.value='';await hydrateChat(shell)}catch(error){var note=chat.querySelector('[data-live-chat-note]');if(note)note.textContent=error.message||'Chat message could not be sent.'}});return chat
  }
  async function hydrateChat(shell){
    if(!shell.isConnected)return;var chat=ensureChat(shell),stateEl=chat.querySelector('[data-live-chat-state]'),list=chat.querySelector('[data-live-chat-list]'),form=chat.querySelector('[data-live-chat-form]'),note=chat.querySelector('[data-live-chat-note]');
    var broadcastId=shell.dataset.liveBroadcastId||'',authorized=shell.dataset.liveAuthorized==='1';
    chat.dataset.broadcastId=broadcastId;if(!authorized||!broadcastId){stateEl.textContent='MEMBERS ONLY';list.innerHTML='<p>Sign in or unlock live access to join the conversation.</p>';form.hidden=true;note.textContent='Live chat follows Society Live access.';return}
    try{var data=await api('live/chat?broadcast_id='+encodeURIComponent(broadcastId));stateEl.textContent=data.settings.enabled?(data.settings.read_only?'READ ONLY':'OPEN'):'DISABLED';form.hidden=!data.settings.enabled||data.settings.read_only;note.textContent=data.settings.read_only?'Chat is currently read-only.':data.settings.enabled?'':'Chat is disabled by an administrator.';list.innerHTML=data.messages.length?data.messages.map(function(message){return '<div class="mux-live-chat-message '+(message.pinned?'pinned':'')+'"><strong>'+String(message.name||'Member').replace(/[&<>"']/g,function(c){return({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]})+'</strong><span>'+String(message.body||'').replace(/[&<>"']/g,function(c){return({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]})+'</span></div>'}).join(''):'<p>No messages yet. Start the conversation.</p>'}catch(error){stateEl.textContent='UNAVAILABLE';list.innerHTML='<p>Live chat is unavailable right now.</p>'}
  }
  var mounted=null;
  function destroy(){if(timer){clearInterval(timer);timer=null}mounted=null}
  // The #main observer also fires for the chat markup hydrateChat() writes, so hydrate once per mounted
  // Live shell and let the interval be the only refresh (same lifecycle as the Discover spotlight). The stage
  // re-attaches the same shell after the app re-renders #main, so a briefly missing shell is not a new mount.
  function mount(){if(!liveRoute()){destroy();return}var shell=document.querySelector('#live.mux-live-shell');if(!shell||shell===mounted)return;destroy();mounted=shell;hydrateChat(shell);timer=setInterval(function(){if(!liveRoute()){destroy();return}if(shell.isConnected)hydrateChat(shell)},5000)}
  window.addEventListener('hashchange',function(){setTimeout(mount,0)});var main=document.getElementById('main');if(main)new MutationObserver(function(){setTimeout(mount,0)}).observe(main,{childList:true,subtree:true});setTimeout(mount,0);
})();

/* Discover invitation: live Mux stream with a random admin-library fallback. */
(function(){
  'use strict';
  let poll=null,hls=null;
  const style=document.createElement('style');
  style.textContent=`.launch-card-live .launch-live-screen{display:grid;gap:10px;min-width:0}.launch-live-topline,.launch-live-copy{display:flex;align-items:center;justify-content:space-between;gap:10px}.launch-live-topline{font-size:10px;letter-spacing:.12em;font-weight:900;color:#d8fa82}.launch-live-status{color:#ff4168}.launch-live-frame{position:relative;aspect-ratio:16/9;overflow:hidden;border:1px solid #ffffff45;border-radius:4px;background:#101014;box-shadow:0 24px 52px #0008,inset 0 0 44px #000b}.launch-live-frame video{display:block;width:100%;height:100%;object-fit:cover;background:#08080a}.launch-live-frame video[hidden],.launch-live-placeholder[hidden]{display:none}.launch-live-placeholder{position:absolute;inset:0;display:grid;place-items:center;padding:20px;text-align:center;background:radial-gradient(circle at 66% 40%,#ff41687a 0 2%,transparent 18%),radial-gradient(circle at 37% 58%,#d8fa8230 0 1%,transparent 20%),linear-gradient(135deg,#35232c 0%,#17171a 42%,#2a3030 100%);color:#f7f6f2}.launch-live-placeholder strong{display:block;font-size:clamp(24px,3vw,44px);letter-spacing:-.06em}.launch-live-placeholder span{display:block;margin-top:6px;color:#c6c6ca;font-size:12px}.launch-live-mode{position:absolute;left:12px;top:12px;z-index:2;padding:6px 8px;background:#151515e8;color:#fff;font-size:10px;font-weight:900;letter-spacing:.08em}.launch-live-mode.on-air{background:#d8fa82;color:#151515}.launch-live-copy{align-items:flex-start;color:#c6c6ca;font-size:12px}.launch-live-copy strong{color:#f7f6f2;font-size:15px;letter-spacing:-.025em}.launch-live-copy span{white-space:nowrap}@media(max-width:800px){.launch-card-live .launch-live-screen{margin-top:4px}.launch-live-frame{width:100%}.launch-live-copy{flex-wrap:wrap}.launch-live-copy span{white-space:normal}}`;
  document.head.appendChild(style);
  const discover=()=>/^#discover(?:\/|$)/i.test(location.hash||'');
  function markup(){
    const screen=document.createElement('aside');screen.className='launch-live-screen';screen.dataset.launchLive='1';
    screen.innerHTML='<div class="launch-live-topline"><span class="launch-live-status" data-launch-live-status>CHECKING LIVE STATUS</span><span>SIR. NETWORK</span></div><div class="launch-live-frame"><video data-launch-live-video controls muted autoplay loop playsinline preload="metadata" aria-label="SIR. NETWORK live or featured video" hidden></video><div class="launch-live-placeholder" data-launch-live-placeholder><div><strong>Live is happening here.</strong><span>Checking the live room…</span></div></div><span class="launch-live-mode" data-launch-live-mode>LIVE SCREEN</span></div><div class="launch-live-copy"><strong data-launch-live-title>Live video</strong><span data-launch-live-owner>SIR. NETWORK</span></div>';
    return screen;
  }
  function loadHls(){
    if(window.Hls)return Promise.resolve(window.Hls);
    return new Promise((resolve,reject)=>{const script=document.createElement('script');script.src='https://cdn.jsdelivr.net/npm/hls.js@1.5.17/dist/hls.min.js';script.async=true;script.onload=()=>resolve(window.Hls);script.onerror=()=>reject(new Error('HLS playback support could not be loaded.'));document.head.appendChild(script);});
  }
  function stopVideo(){if(hls){hls.destroy();hls=null}}
  async function play(screen,payload){
    const video=screen.querySelector('[data-launch-live-video]'),url=String(payload?.playback_url||'');if(!video)return;
    stopVideo();video.pause();video.removeAttribute('src');video.load();
    if(!url){video.hidden=true;return}
    video.poster=payload.poster_url||'';video.hidden=false;
    if(video.canPlayType('application/vnd.apple.mpegurl')){video.src=url;video.load();video.play().catch(()=>{});return}
    if(/\.m3u8(?:$|\?)/i.test(url)){
      try{const Hls=await loadHls();if(Hls?.isSupported()){hls=new Hls({enableWorker:true});hls.loadSource(url);hls.attachMedia(video);hls.on(Hls.Events.MANIFEST_PARSED,()=>video.play().catch(()=>{}));return}}catch(error){const copy=screen.querySelector('[data-launch-live-placeholder] span');if(copy)copy.textContent=error.message||'HLS playback is unavailable in this browser.';video.hidden=true;return}
    }
    video.src=url;video.load();video.play().catch(()=>{});
  }
  function text(screen,selector,value){const el=screen.querySelector(selector);if(el)el.textContent=String(value||'')}
  async function hydrate(screen){
    try{
      const payload=await api('live/spotlight');if(!screen.isConnected)return;
      const currentMode=screen.dataset.launchMode||'',currentId=screen.dataset.launchRecordId||'';
      if(payload.mode==='fallback'&&currentMode==='fallback'&&currentId&&String(payload.record_id)!==currentId)return;
      screen.dataset.launchMode=payload.mode;screen.dataset.launchRecordId=payload.record_id||'';
      const live=payload.mode==='live',fallback=payload.mode==='fallback';
      text(screen,'[data-launch-live-status]',live?'ON AIR':fallback?'PLAYING FROM LIBRARY':'STANDBY');
      text(screen,'[data-launch-live-mode]',live?'LIVE NOW':fallback?'ADMIN VIDEO LIBRARY':'LIVE SCREEN');
      text(screen,'[data-launch-live-title]',payload.title||'The live room is standing by.');
      text(screen,'[data-launch-live-owner]',fallback?(payload.owner_name||'Admin video library'):'SIR. NETWORK');
      screen.querySelector('[data-launch-live-mode]')?.classList.toggle('on-air',live);
      const placeholder=screen.querySelector('[data-launch-live-placeholder]');if(placeholder){placeholder.hidden=!!payload.playback_url;const copy=placeholder.querySelector('span');if(copy)copy.textContent=live?'The live broadcast is connecting…':fallback?'The featured video is loading…':'No admin video is available yet.';}
      await play(screen,payload);
    }catch(error){if(screen.isConnected){text(screen,'[data-launch-live-status]','STANDBY');const p=screen.querySelector('[data-launch-live-placeholder]');if(p)p.hidden=false;const copy=p?.querySelector('span');if(copy)copy.textContent=error.message||'Live video is unavailable right now.';}}
  }
  let mounted=null;
  function destroy(){if(poll){clearInterval(poll);poll=null}stopVideo();mounted=null}
  function mount(){
    if(!discover()){destroy();return}
    const card=document.querySelector('.launch-card');if(!card){destroy();return}
    let screen=card.querySelector('[data-launch-live]');
    // The #main observer also fires for the text hydrate() writes into this screen,
    // so hydrate once per mounted screen and let the interval be the only refresh.
    if(screen&&screen===mounted)return;
    if(!screen){screen=markup();card.classList.add('launch-card-live');card.append(screen)}
    if(poll){clearInterval(poll);poll=null}
    mounted=screen;hydrate(screen);
    poll=setInterval(()=>{if(!screen.isConnected||!discover()){destroy();return}hydrate(screen)},30000);
  }
  window.addEventListener('hashchange',()=>setTimeout(mount,0));
  const main=document.getElementById('main');if(main)new MutationObserver(()=>setTimeout(mount,0)).observe(main,{childList:true,subtree:true});
  setTimeout(mount,0);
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
  function showPlaceholder(shell,message){
    const p=shell.querySelector('[data-mux-placeholder]'),copy=shell.querySelector('[data-mux-copy]');if(copy)copy.textContent=message;if(p)p.hidden=false;
    const video=shell.querySelector('video');if(video)video.hidden=true;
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
      const state=await api('stream/status');if(!shell.isConnected)return;setStatus(shell,state);shell.dataset.liveActive=state.active?'1':'0';shell.dataset.liveAuthorized=state.authorized?'1':'0';shell.dataset.liveBroadcastId=state.broadcast_id?String(state.broadcast_id):'';if(!state.active)shell.classList.remove('mobile-frame-live');
      if(!state.authorized){shell.classList.remove('mobile-frame-live');showPlaceholder(shell,state.active?'Society Live is on air. Sign in or unlock the required Socialite tier to enter.':'Live access is reserved for the configured Socialite tier.');shell.querySelectorAll('[data-mux-enter]').forEach(enter=>enter.dataset.muxDestination=me?.user?'access':'login');return}
      const manifest=await api('stream/manifest');if(!shell.isConnected)return;await attachPlayback(shell,manifest);if(manifest.status!=='ON AIR')showPlaceholder(shell,'The Mux broadcast is configured and will appear here when it goes on air.');
    }catch(error){if(shell.isConnected){shell.dataset.liveAuthorized='0';shell.dataset.liveBroadcastId='';showPlaceholder(shell,error.message||'Society Live is unavailable right now.');}}
  }
  let current=null;
  function destroy(){if(poll){clearInterval(poll);poll=null}if(hls){hls.destroy();hls=null}current=null}
  function mount(){
    if(!currentLive()){destroy();return}const main=document.getElementById('main');if(!main||main.querySelector('#live.mux-live-shell'))return;
    // The app re-renders #main after the hashchange that created this shell. Re-attach the same shell rather than
    // hydrating a new one, so entering Live loads once and the 30 s poll stays the only refresh.
    if(current){main.prepend(current);return}
    destroy();const shell=stageMarkup();current=shell;main.prepend(shell);shell.addEventListener('click',event=>{const enter=event.target.closest('[data-mux-enter]');if(!enter)return;if(shell.dataset.liveActive==='1'){shell.classList.add('mobile-frame-live');shell.querySelector('[data-live-chat]')?.removeAttribute('hidden')}const gate=shell.querySelector('[data-mux-gate]');if(gate?.hidden){showGate(shell,'Live access is reserved for the configured Socialite tier.','Sign in or open Access to continue.');return}const destination=enter.dataset.muxDestination||'login';location.hash=destination==='access'?'access':'login';});hydrate(shell);poll=setInterval(()=>{if(!currentLive()){destroy();return}if(shell.isConnected)hydrate(shell)},30000);
  }
  window.addEventListener('hashchange',()=>setTimeout(mount,0));
  const main=document.getElementById('main');if(main)new MutationObserver(()=>setTimeout(mount,0)).observe(main,{childList:true});
  setTimeout(mount,0);
})();

/* Expose the persisted production cockpit from the existing network menu for administrators. */
(function(){
  'use strict';
  if(typeof networkMenu!=='function')return;
  var base=networkMenu;
  networkMenu=function(){
    var administrator=typeof me!=='undefined'&&me.user&&me.user.admin;
    return base()+(administrator?'<section class="sandbox-panel"><span class="micro">ADMIN / LIVE OPERATIONS</span><h2>Production Cockpit</h2><p>Control broadcast, camera preview, graphics, countdown and live chat.</p><a class="btn lime" href="#admin/production">Open Production Cockpit</a></section>':'');
  };
})();
