'use client';

import { useEffect, useMemo, useState, type FormEvent } from 'react';
import styles from './SocietyExperience.module.css';

type Tier = 'visitor'|'socialite'|'premier'|'founder'|'admin';
type Post = {
  id:number;type:string;title:string;teaser:string;body?:string;minTierRank:number;oneTimePriceCents:number|null;
  isPinned:boolean;collectionId:number|null;collectionSlug:string;created:number;likesCount:number;commentsCount:number;
  likedByMe:boolean;savedByMe:boolean;unlocked:boolean;hasMedia:boolean;
  poll?:{options:{id:number;label:string;votes:number}[];myVote:number|null}|null;
  comments:{id:number;body:string;created:number;author:{name:string;handle:string;avatar:string;tier:string;tierRank:number}}[];
};
type State = {
  society:{id:number;name:string;description:string;ownerId:number};
  viewer:{signedIn:boolean;id:number|null;name:string;handle:string;avatar:string;tier:Tier;tierRank:number;realTier:Tier;realRank:number;viewAs:Tier|null;canViewAs:boolean;isCreator:boolean};
  membership:null|{tier:string;tierRank:number;status:string;billingInterval:string;currentPeriodEnd:number|null;rssToken:string};
  tiers:{id:number;title:string;description:string;amountCents:number;tierRank:number}[];
  posts:Post[];
  collections:{id:number;slug:string;title:string;description:string;minTierRank:number;oneTimePriceCents:number|null;postCount:number;unlocked:boolean}[];
  threads:{id:number;channelSlug:string;title:string;body:string;minTierRank:number;pinned:boolean;created:number;author:{name:string;handle:string;avatar:string};replies:{id:number;body:string;created:number;author:{name:string;handle:string;avatar:string}}[]}[];
  live:{isLive:boolean;minTierRank:number;allowed:boolean;requiredTier:string;viewerUrl:string;hubUrl:string;state:string};
  invoices:{id:string;amountPaidCents:number;currency:string;description:string;hostedInvoiceUrl:string;created:number}[];
  benefits:{id:number;member:{name:string;handle:string};tier:string;benefitLabel:string;status:string;dueAt:number|null;updated:number}[];
};

const RANK_NAME:Record<number,string>={0:'Public',1:'Socialite',2:'Premier Socialite',3:'Founding Socialite',99:'Admin'};
const TIER_KEYS:Tier[]=['visitor','socialite','premier','founder','admin'];

async function jsonFetch(url:string,init?:RequestInit){
  const res=await fetch(url,{credentials:'include',headers:{...(init?.body instanceof FormData?{}:{'Content-Type':'application/json'}),...(init?.headers||{})},...init});
  const data=await res.json().catch(()=>({detail:`Request failed (${res.status})`}));
  if(!res.ok) throw new Error(data.detail||data.error||`Request failed (${res.status})`);
  return data;
}

export default function SocietyExperience(){
  const [state,setState]=useState<State|null>(null);
  const [viewAs,setViewAs]=useState<Tier|null>(null);
  const [tab,setTab]=useState('home');
  const [postFilter,setPostFilter]=useState('all');
  const [query,setQuery]=useState('');
  const [collectionId,setCollectionId]=useState<number|null>(null);
  const [openComments,setOpenComments]=useState<Record<number,boolean>>({});
  const [commentDraft,setCommentDraft]=useState<Record<number,string>>({});
  const [openThread,setOpenThread]=useState<number|null>(null);
  const [replyDraft,setReplyDraft]=useState('');
  const [billingInterval,setBillingInterval]=useState<'monthly'|'annual'>('monthly');
  const [creatorTab,setCreatorTab]=useState<'publish'|'posts'|'benefits'|'messages'|'live'>('publish');
  const [notice,setNotice]=useState('');
  const [loading,setLoading]=useState(true);
  const [dmBody,setDmBody]=useState('');
  const [creatorThread,setCreatorThread]=useState<any[]>([]);
  const [notices,setNotices]=useState<any[]>([]);

  const viewHeader: Record<string, string> =viewAs?{'x-society-view-as':viewAs}:{};
  async function load(nextView=viewAs){
    setLoading(true);
    try{const data=await jsonFetch(`/api/society/state${nextView?`?viewAs=${nextView}`:''}`,{headers:nextView?{'x-society-view-as':nextView}:{}});setState(data);setNotice('');}
    catch(e){setNotice(e instanceof Error?e.message:'Society could not load.');}
    finally{setLoading(false)}
  }
  useEffect(()=>{load(null)},[]);

  async function mutate(path:string,body:unknown,method='POST'){
    try{await jsonFetch(`/api/society/${path}`,{method,headers:viewHeader,body:JSON.stringify(body)});await load();}
    catch(e){setNotice(e instanceof Error?e.message:'Request failed.');}
  }
  async function checkout(payload:Record<string,unknown>){
    try{const data=await jsonFetch('/api/society/checkout',{method:'POST',body:JSON.stringify(payload)});if(data.url)location.href=data.url;}
    catch(e){setNotice(e instanceof Error?e.message:'Checkout unavailable.');}
  }
  async function selectViewAs(tier:Tier){setViewAs(tier);await load(tier)}

  const posts=useMemo(()=>{
    if(!state)return[];
    return state.posts.filter(p=>{
      if(collectionId&&p.collectionId!==collectionId)return false;
      if(postFilter==='saved'&&!p.savedByMe)return false;
      if(postFilter==='pinned'&&!p.isPinned)return false;
      if(!['all','saved','pinned'].includes(postFilter)&&p.type!==postFilter)return false;
      const q=query.trim().toLowerCase();return !q||p.title.toLowerCase().includes(q)||p.teaser.toLowerCase().includes(q);
    });
  },[state,postFilter,query,collectionId]);

  async function openMessages(){
    setTab('messages'); if(!state?.viewer.signedIn)return;
    try{const data=await jsonFetch(`/api/social/messages/${state.society.ownerId}`);setCreatorThread(data.items||data.messages||[])}catch{setCreatorThread([])}
  }
  async function sendMessage(e:FormEvent){e.preventDefault();if(!state?.viewer.signedIn){location.href='/login?next=/society';return}if(!dmBody.trim())return;await jsonFetch(`/api/social/messages/${state.society.ownerId}`,{method:'POST',body:JSON.stringify({body:dmBody.trim()})});setDmBody('');openMessages()}
  async function openNotifications(){setTab('notifications');try{const data=await jsonFetch('/api/social/notices?limit=40');setNotices(data.items||[])}catch{setNotices([])}}

  if(loading&&!state)return <main className={styles.loading}>Loading SIR. Society…</main>;
  if(!state)return <main className={styles.loading}>{notice||'Sir Society is unavailable.'}</main>;

  const tier=state.viewer.tier;
  const annual=.85;
  return <main className={styles.page}>
    {state.viewer.canViewAs&&<div className={styles.testbar}><strong>OWNER TEST ACCESS</strong>{TIER_KEYS.map(t=><button key={t} className={tier===t?styles.activeTest:''} onClick={()=>selectViewAs(t)}>{t==='admin'?'Admin / Creator':t[0].toUpperCase()+t.slice(1)}</button>)}</div>}
    {notice&&<div className={styles.notice}>{notice}<button onClick={()=>setNotice('')}>×</button></div>}

    <header className={styles.topnav}>
      <a href="/" className={styles.brand}>SIR<span>.</span><small>NETWORK</small></a>
      <nav>
        <button onClick={()=>setTab('home')}>Society</button><a href="/">Discover</a><a href="/live/hub">Live</a><a href="/social">Social</a><button onClick={openMessages}>Messages</button><button onClick={openNotifications}>Notifications</button><a href="/wallet">Wallet</a>
      </nav>
      <a className={styles.profile} href={state.viewer.signedIn?'/social/profile':'/login?next=/society'}>{state.viewer.avatar?<img src={state.viewer.avatar} alt=""/>:<span>{state.viewer.name?.[0]||'S'}</span>}<b>{state.viewer.signedIn?state.viewer.name:'Sign in'}</b></a>
    </header>

    {tab==='home'&&<>
      <section className={styles.hero}><div><p className={styles.kicker}>SIR. NETWORK / PRIVATE MEMBERSHIP</p><h1>WELCOME,<br/><em>SOCIALITES<span>.</span></em></h1><p className={styles.heroCopy}>Member-only posts, private conversations, collections, exclusive Live rooms, one-time unlocks, direct creator access and the closest seat inside SIR Network.</p><div className={styles.actions}><button onClick={()=>setTab('posts')}>ENTER SOCIETY</button><button className={styles.pink} onClick={()=>setTab('live')}>JOIN LIVE</button><button className={styles.outline} onClick={()=>setTab('membership')}>VIEW MEMBERSHIPS</button></div></div><div className={styles.seal}>SIR.<small>SOCIETY</small></div></section>
      <section className={styles.section}><div className={styles.sectionHead}><div><p className={styles.kicker}>Membership Levels</p><h2>Choose your Society access.</h2></div><p>Higher levels inherit everything below them. Owner test mode lets you preview every experience without changing real billing.</p></div><div className={styles.tiers}>{state.tiers.map(t=><article key={t.id} className={t.tierRank===2?styles.premier:t.tierRank===3?styles.founder:''}><p>{RANK_NAME[t.tierRank]}</p><h3>{t.title}</h3><strong>${(t.amountCents/100).toFixed(0)}<small>/month</small></strong><span>{t.description}</span><button onClick={()=>state.viewer.canViewAs?selectViewAs((['visitor','socialite','premier','founder'][t.tierRank]||'visitor') as Tier):checkout({mode:'subscription',tier:(['visitor','socialite','premier','founder'][t.tierRank]),interval:billingInterval})}>{state.viewer.canViewAs?'Preview tier':'Join'}</button></article>)}</div></section>
      <section className={styles.section}><div className={styles.quickGrid}><button onClick={()=>setTab('posts')}><b>{state.posts.length}</b><span>Society Posts</span></button><button onClick={()=>setTab('collections')}><b>{state.collections.length}</b><span>Collections</span></button><button onClick={()=>setTab('community')}><b>{state.threads.length}</b><span>Community Threads</span></button><button onClick={openMessages}><b>1:1</b><span>Message Creator</span></button></div></section>
    </>}

    {tab==='posts'&&<section className={styles.section}><div className={styles.sectionHead}><div><p className={styles.kicker}>Society Feed</p><h2>For your access.</h2></div></div><div className={styles.filters}>{['all','text','video','audio','poll','saved','pinned'].map(f=><button key={f} className={postFilter===f?styles.selected:''} onClick={()=>setPostFilter(f)}>{f}</button>)}<input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search posts…"/></div>{collectionId&&<button className={styles.back} onClick={()=>setCollectionId(null)}>← Back to all posts</button>}<div className={styles.feed}>{posts.map(p=><article key={p.id} className={`${styles.post} ${p.isPinned?styles.pinned:''}`}><div className={styles.postHead}><div><b>SIR. Society</b><small>{new Date(p.created*1000).toLocaleDateString()} • {p.type.toUpperCase()}</small></div><span>{RANK_NAME[p.minTierRank]||'Public'}</span></div>{p.unlocked&&p.hasMedia&&(p.type==='video'?<video controls playsInline src={`/api/society/media/${p.id}${viewAs?`?viewAs=${viewAs}`:''}`}/>:p.type==='audio'?<audio controls src={`/api/society/media/${p.id}${viewAs?`?viewAs=${viewAs}`:''}`}/>:<img src={`/api/society/media/${p.id}${viewAs?`?viewAs=${viewAs}`:''}`} alt=""/>)}<div className={styles.postBody}><h3>{p.title}</h3><p>{p.unlocked?p.body:p.teaser||'This content is reserved for Socialites at the required level.'}</p>{p.poll&&<Poll post={p} onVote={optionId=>mutate(`posts/${p.id}/vote`,{optionId})}/>}</div>{p.unlocked?<><div className={styles.postActions}><button className={p.likedByMe?styles.on:''} onClick={()=>mutate(`posts/${p.id}/like`,{})}>{p.likedByMe?'♥':'♡'} {p.likesCount}</button><button onClick={()=>setOpenComments(v=>({...v,[p.id]:!v[p.id]}))}>Comments {p.commentsCount}</button><button className={p.savedByMe?styles.on:''} onClick={()=>mutate(`posts/${p.id}/save`,{})}>{p.savedByMe?'Saved':'Save'}</button>{state.viewer.isCreator&&<><button onClick={()=>mutate(`posts/${p.id}`,{isPinned:!p.isPinned},'PUT')}>{p.isPinned?'Unpin':'Pin'}</button><button onClick={()=>mutate(`posts/${p.id}`,{},'DELETE')}>Delete</button></>}</div>{openComments[p.id]&&<div className={styles.comments}>{p.comments.map(c=><div key={c.id}><b>{c.author.name}</b><span>{c.author.tier!=='visitor'&&RANK_NAME[c.author.tierRank]}</span><p>{c.body}</p></div>)}<form onSubmit={e=>{e.preventDefault();mutate(`posts/${p.id}/comments`,{body:commentDraft[p.id]||''});setCommentDraft(v=>({...v,[p.id]:''}))}}><input value={commentDraft[p.id]||''} onChange={e=>setCommentDraft(v=>({...v,[p.id]:e.target.value}))} placeholder="Write a comment…"/><button>Post</button></form></div>}</>:<div className={styles.lock}><div><b>{RANK_NAME[p.minTierRank]} access required.</b><span>Upgrade or purchase this post once.</span></div><div>{p.oneTimePriceCents&&<button onClick={()=>checkout({mode:'unlock',unlockType:'post',targetId:p.id})}>Buy ${(p.oneTimePriceCents/100).toFixed(2)}</button>}<button onClick={()=>setTab('membership')}>View tiers</button></div></div>}</article>)}</div></section>}

    {tab==='collections'&&<section className={styles.section}><div className={styles.sectionHead}><div><p className={styles.kicker}>Member Library</p><h2>Collections.</h2></div></div><div className={styles.collections}>{state.collections.map(c=><article key={c.id}><div><small>{RANK_NAME[c.minTierRank]}</small><h3>{c.title}</h3><p>{c.description}</p><span>{c.postCount} posts</span></div><div className={styles.actions}><button onClick={()=>{setCollectionId(c.id);setTab('posts')}}>Open Collection</button>{!c.unlocked&&c.oneTimePriceCents&&<button className={styles.outline} onClick={()=>checkout({mode:'unlock',unlockType:'collection',targetId:c.id})}>Buy ${(c.oneTimePriceCents/100).toFixed(2)}</button>}</div></article>)}</div></section>}

    {tab==='community'&&<section className={styles.section}><div className={styles.sectionHead}><div><p className={styles.kicker}>Socialites / Community</p><h2>Society discussions.</h2></div></div><div className={styles.threads}>{state.threads.map(t=><article key={t.id}><button className={styles.threadBtn} onClick={()=>setOpenThread(openThread===t.id?null:t.id)}><div><small>{t.channelSlug} • {RANK_NAME[t.minTierRank]}</small><h3>{t.title}</h3><p>{t.body}</p></div><span>{t.replies.length} replies</span></button>{openThread===t.id&&<div className={styles.threadOpen}>{t.replies.map(r=><div key={r.id}><b>{r.author.name}</b><p>{r.body}</p></div>)}<form onSubmit={e=>{e.preventDefault();mutate(`threads/${t.id}/replies`,{body:replyDraft});setReplyDraft('')}}><input value={replyDraft} onChange={e=>setReplyDraft(e.target.value)} placeholder="Reply…"/><button>Reply</button></form></div>}</article>)}</div></section>}

    {tab==='live'&&<section className={styles.section}><div className={styles.live}><p className={styles.kicker}>SIR. LIVE / SOCIETY</p><h2>{state.live.isLive?'Society Live is on.':'No Society stream is live.'}</h2><p>{state.live.isLive?(state.live.allowed?`Your ${RANK_NAME[state.viewer.tierRank]} access can enter now.`:`Requires ${RANK_NAME[state.live.minTierRank]} or higher.`):'Open the Live Hub for upcoming broadcasts and replays.'}</p><button className={styles.pink} onClick={async()=>{try{const d=await jsonFetch('/api/society/live/access',{method:'POST',headers:viewHeader,body:'{}'});location.href=d.url}catch(e){setNotice(e instanceof Error?e.message:'Live access denied.')}}}>{state.live.isLive&&state.live.allowed?'JOIN LIVE':state.live.isLive?'VIEW REQUIRED ACCESS':'OPEN LIVE HUB'}</button>{state.viewer.isCreator&&<div className={styles.creatorLive}><label>Minimum access<select defaultValue={state.live.minTierRank} onChange={e=>mutate('live',{minTierRank:Number(e.target.value)},'PUT')}><option value="0">Public</option><option value="1">Socialite+</option><option value="2">Premier+</option><option value="3">Founder only</option></select></label></div>}</div></section>}

    {tab==='membership'&&<section className={styles.section}><div className={styles.sectionHead}><div><p className={styles.kicker}>Membership & Billing</p><h2>Manage your Society access.</h2></div><div className={styles.billingToggle}><button className={billingInterval==='monthly'?styles.selected:''} onClick={()=>setBillingInterval('monthly')}>Monthly</button><button className={billingInterval==='annual'?styles.selected:''} onClick={()=>setBillingInterval('annual')}>Annual • save 15%</button></div></div><div className={styles.tiers}>{state.tiers.map(t=>{const base=t.amountCents/100,display=billingInterval==='annual'?base*annual:base;const key=(['visitor','socialite','premier','founder'][t.tierRank]||'visitor');return <article key={t.id}><p>{RANK_NAME[t.tierRank]}</p><h3>{t.title}</h3><strong>${display.toFixed(2)}<small>/mo</small></strong><span>{billingInterval==='annual'?`Billed $${(base*12*annual).toFixed(2)} annually`:t.description}</span><button onClick={()=>checkout({mode:'subscription',tier:key,interval:billingInterval})}>Continue to Stripe Test Checkout</button></article>})}</div>{state.membership&&<div className={styles.billingPanel}><h3>Current membership</h3><p>{state.membership.tier} • {state.membership.status} • {state.membership.billingInterval}</p><button onClick={()=>checkout({mode:'portal'})}>Manage Billing in Stripe</button>{state.membership.rssToken&&<div><small>Private audio RSS</small><code>{`${location.origin}/api/society/rss/${state.membership.rssToken}`}</code></div>}</div>}<div className={styles.invoiceTable}><h3>Invoices</h3>{state.invoices.map(i=><div key={i.id}><span>{new Date(i.created*1000).toLocaleDateString()} • {i.description}</span><b>${(i.amountPaidCents/100).toFixed(2)}</b>{i.hostedInvoiceUrl&&<a href={i.hostedInvoiceUrl}>View</a>}</div>)}</div></section>}

    {tab==='messages'&&<section className={styles.section}><div className={styles.sectionHead}><div><p className={styles.kicker}>Direct Messages</p><h2>Message the creator.</h2></div></div>{state.viewer.signedIn?<div className={styles.dm}><div>{creatorThread.map((m:any)=><p key={m.id||`${m.created}-${m.body}`} className={Number(m.sender)===state.viewer.id?styles.mine:''}><b>{Number(m.sender)===state.viewer.id?'You':'SIR. Society'}</b>{m.body}</p>)}</div><form onSubmit={sendMessage}><input value={dmBody} onChange={e=>setDmBody(e.target.value)} placeholder="Write a private message…"/><button>Send</button></form></div>:<a className={styles.ctaLink} href="/login?next=/society">Sign in to message the creator</a>}</section>}

    {tab==='notifications'&&<section className={styles.section}><div className={styles.sectionHead}><div><p className={styles.kicker}>Notifications</p><h2>Society updates.</h2></div></div><div className={styles.notifications}>{notices.map((n:any)=><article key={n.id}><b>{n.actor?.name||'SIR. Society'}</b><p>{n.kind||'Society update'}</p><small>{new Date(Number(n.created)*1000).toLocaleString()}</small></article>)}</div></section>}

    {tab==='creator'&&state.viewer.isCreator&&<CreatorStudio state={state} creatorTab={creatorTab} setCreatorTab={setCreatorTab} viewHeader={viewHeader} reload={()=>load()} setNotice={setNotice}/>} 
  </main>
}

function Poll({post,onVote}:{post:Post;onVote:(id:number)=>void}){
  const total=post.poll?.options.reduce((n,o)=>n+o.votes,0)||0;return <div className={styles.poll}>{post.poll?.options.map(o=>{const pct=total?Math.round(o.votes/total*100):0;return <button key={o.id} disabled={post.poll?.myVote!=null} className={post.poll?.myVote===o.id?styles.voted:''} onClick={()=>onVote(o.id)}><i style={{width:`${post.poll?.myVote!=null?pct:0}%`}}/><span>{o.label}</span>{post.poll?.myVote!=null&&<b>{pct}%</b>}</button>})}</div>
}

function CreatorStudio({state,creatorTab,setCreatorTab,viewHeader,reload,setNotice}:{state:State;creatorTab:string;setCreatorTab:(v:any)=>void;viewHeader:Record<string,string>;reload:()=>void;setNotice:(v:string)=>void}){
  const [form,setForm]=useState({title:'',type:'text',teaser:'',body:'',minTierRank:1,collectionId:'',oneTimePrice:'',pollOptions:'Option 1\nOption 2',scheduledFor:''});
  const [file,setFile]=useState<File|null>(null);const [mass,setMass]=useState({audience:'all',body:''});
  async function request(path:string,body:any,method='POST'){const r=await jsonFetch(`/api/society/${path}`,{method,headers:{'Content-Type':'application/json',...viewHeader},body:JSON.stringify(body)});reload();return r}
  async function publish(e:FormEvent){e.preventDefault();try{let mediaId:null|string=null;if(file){const fd=new FormData();fd.append('file',file);const media=await jsonFetch('/api/society/media',{method:'POST',headers:viewHeader,body:fd});mediaId=media.id}await request('posts',{...form,minTierRank:Number(form.minTierRank),collectionId:form.collectionId?Number(form.collectionId):null,oneTimePriceCents:form.oneTimePrice?Math.round(Number(form.oneTimePrice)*100):null,pollOptions:form.type==='poll'?form.pollOptions.split('\n').filter(Boolean):[],scheduledFor:form.scheduledFor?Math.floor(new Date(form.scheduledFor).getTime()/1000):undefined,mediaId});setNotice('Society post published.');setForm({...form,title:'',teaser:'',body:'',oneTimePrice:''});setFile(null)}catch(e){setNotice(e instanceof Error?e.message:'Publish failed.')}}
  return <section className={styles.section}><div className={styles.sectionHead}><div><p className={styles.kicker}>Creator Studio</p><h2>Run SIR. Society.</h2></div></div><div className={styles.creatorTabs}>{['publish','posts','benefits','messages','live'].map(t=><button key={t} className={creatorTab===t?styles.selected:''} onClick={()=>setCreatorTab(t as any)}>{t}</button>)}</div>{creatorTab==='publish'&&<form className={styles.creatorForm} onSubmit={publish}><input placeholder="Post title" value={form.title} onChange={e=>setForm({...form,title:e.target.value})} required/><select value={form.type} onChange={e=>setForm({...form,type:e.target.value})}><option>text</option><option>image</option><option>video</option><option>audio</option><option>poll</option></select><select value={form.minTierRank} onChange={e=>setForm({...form,minTierRank:Number(e.target.value)})}><option value="0">Public</option><option value="1">Socialite+</option><option value="2">Premier+</option><option value="3">Founder only</option></select><select value={form.collectionId} onChange={e=>setForm({...form,collectionId:e.target.value})}><option value="">No collection</option>{state.collections.map(c=><option key={c.id} value={c.id}>{c.title}</option>)}</select><input placeholder="Public teaser" value={form.teaser} onChange={e=>setForm({...form,teaser:e.target.value})}/><textarea placeholder="Members-only content" value={form.body} onChange={e=>setForm({...form,body:e.target.value})} required/>{form.type==='poll'&&<textarea value={form.pollOptions} onChange={e=>setForm({...form,pollOptions:e.target.value})}/>}<input type="file" accept="image/*,video/*,audio/*" onChange={e=>setFile(e.target.files?.[0]||null)}/><input type="number" min="1" step=".01" placeholder="One-time unlock price (optional)" value={form.oneTimePrice} onChange={e=>setForm({...form,oneTimePrice:e.target.value})}/><input type="datetime-local" value={form.scheduledFor} onChange={e=>setForm({...form,scheduledFor:e.target.value})}/><button>Publish to Society</button></form>}{creatorTab==='posts'&&<div className={styles.manage}>{state.posts.map(p=><div key={p.id}><span>{p.isPinned?'📌 ':''}{p.title}</span><div><button onClick={()=>request(`posts/${p.id}`,{isPinned:!p.isPinned},'PUT')}>{p.isPinned?'Unpin':'Pin'}</button><button onClick={()=>request(`posts/${p.id}`,{},'DELETE')}>Delete</button></div></div>)}</div>}{creatorTab==='benefits'&&<div className={styles.manage}>{state.benefits.map(b=><div key={b.id}><span>{b.member.name} • {b.benefitLabel} • {b.status}</span><button onClick={()=>request(`benefits/${b.id}/advance`,{})}>Advance</button></div>)}</div>}{creatorTab==='messages'&&<div className={styles.mass}><select value={mass.audience} onChange={e=>setMass({...mass,audience:e.target.value})}><option value="all">All Socialites</option><option value="socialite">Socialite only</option><option value="premier">Premier+</option><option value="founder">Founders</option></select><textarea value={mass.body} onChange={e=>setMass({...mass,body:e.target.value})} placeholder="Message members…"/><button onClick={async()=>{await request('messages/mass',mass);setMass({...mass,body:''});setNotice('Mass message sent.')}}>Send Message</button></div>}{creatorTab==='live'&&<div className={styles.liveAdmin}><p>Current required tier: {RANK_NAME[state.live.minTierRank]}</p>{[0,1,2,3].map(r=><button key={r} onClick={()=>request('live',{minTierRank:r},'PUT')}>{RANK_NAME[r]}</button>)}</div>}</section>
}
