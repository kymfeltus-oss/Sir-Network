'use client';

import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import styles from './SocietyExperience.module.css';

type Tier = 'visitor'|'free'|'socialite'|'premier'|'founder'|'admin';
type Post = {
  id:number;type:string;title:string;teaser:string;body?:string;minTierRank:number;membersOnly:boolean;oneTimePriceCents:number|null;
  isPinned:boolean;collectionId:number|null;collectionSlug:string;created:number;likesCount:number;commentsCount:number;
  likedByMe:boolean;savedByMe:boolean;unlocked:boolean;hasMedia:boolean;
  poll?:{options:{id:number;label:string;votes:number}[];myVote:number|null}|null;
  comments:{id:number;body:string;created:number;author:{name:string;handle:string;avatar:string;tier:string;tierRank:number}}[];
};
type TierInfo = {id:number;title:string;description:string;tierRank:number;benefits:string[];amountCents:number;annualCents:number|null;welcomeNote?:string;defaultWelcome?:string};
type Membership = {kind:'paid'|'free';tier:string;tierRank:number;status:string;billingInterval:string;currentPeriodEnd:number|null;cancelAtPeriodEnd:boolean;scheduledRank:number|null;scheduledAt:number|null;rssToken:string};
type Collection = {id:number;slug:string;title:string;description:string;minTierRank:number;oneTimePriceCents:number|null;postCount:number;unlocked:boolean};
type State = {
  society:{id:number;name:string;description:string;ownerId:number};
  viewer:{signedIn:boolean;id:number|null;name:string;handle:string;avatar:string;tier:Tier;tierRank:number;isMember:boolean;realTier:Tier;realRank:number;viewAs:Tier|null;canViewAs:boolean;isCreator:boolean;isOwner:boolean};
  membership:Membership|null;
  checkoutReady:boolean;
  tiers:TierInfo[];
  freeTier:TierInfo|null;
  posts:Post[];
  collections:Collection[];
  threads:{id:number;channelSlug:string;title:string;body:string;minTierRank:number;pinned:boolean;created:number;author:{name:string;handle:string;avatar:string};replies:{id:number;body:string;created:number;author:{name:string;handle:string;avatar:string}}[]}[];
  live:{isLive:boolean;minTierRank:number;allowed:boolean;requiredTier:string;viewerUrl:string;hubUrl:string;state:string};
  invoices:{id:string;amountPaidCents:number;currency:string;description:string;hostedInvoiceUrl:string;created:number}[];
  benefits:{id:number;member:{name:string;handle:string};tier:string;benefitLabel:string;status:string;dueAt:number|null;updated:number}[];
  memberBenefits:{rank:number;title:string;items:string[];included:boolean}[];
  perks:{id:number;tier:string;label:string;status:string;dueAt:number|null;updated:number}[];
};
type Message = {id:number;sender:number;recipient:number;body:string;created:number};
type Conversation = {peer:{id:number;name:string;handle:string;avatar:string;tierRank:number;active:boolean};unread:number;last:{body:string;created:number;fromMember:boolean}|null};
type Thread = {canSend:boolean;items:Message[];peerName:string};
type MemberRow = {id:number;name:string;handle:string;avatar:string;tierRank:number;kind:'paid'|'free'|'none';state:'active'|'cancelling'|'downgrading'|'declined'|'free'|'former';billingInterval:string;currentPeriodEnd:number|null;scheduledRank:number|null;scheduledAt:number|null;joined:number;lifetimeCents:number};
type Names = Record<number,string>;
type Act = (action:string,body?:Record<string,unknown>)=>Promise<void>;

const DEFAULT_NAMES:Names={0:'Public',1:'Socialite',2:'Premier Socialite',3:'Founding Socialite',99:'Creator'};
const TIER_KEYS:Tier[]=['visitor','free','socialite','premier','founder','admin'];
const TIER_BY_RANK=['visitor','socialite','premier','founder'] as const;
const SIGN_IN='/account?mode=login&returnTo=%2Fsociety';
const TABS:[string,string][]=[['home','Home'],['posts','Posts'],['collections','Collections'],['community','Community'],['live','Live'],['benefits','Benefits'],['messages','Messages'],['membership','Membership'],['notifications','Notifications']];
const ROOMS=[{rank:1,slug:'socialites'},{rank:2,slug:'premier'},{rank:3,slug:'founders'}];
const PERK_STATUS:Record<string,string>={pending:'Being prepared',in_progress:'In progress',shipped:'On its way',completed:'Delivered'};
const NOTICE_TEXT:Record<string,string>={society_post:'published a new Society post',society_live:'updated who can join Society Live',message:'sent you a message',follow:'followed you',like:'liked your post',comment:'commented on your post',reply:'replied to you',mention:'mentioned you'};

async function jsonFetch(url:string,init:RequestInit={}){
  // Callers' headers (View As) are added to, never in place of, the JSON content type the API requires.
  const headers={...(init.body&&!(init.body instanceof FormData)?{'Content-Type':'application/json'}:{}),...(init.headers as Record<string,string>|undefined)};
  const res=await fetch(url,{credentials:'include',...init,headers});
  const data=await res.json().catch(()=>({detail:`Request failed (${res.status})`}));
  if(!res.ok) throw new Error(data.detail||data.error||`Request failed (${res.status})`);
  return data;
}

function money(cents:number){return `$${(cents/100).toFixed(2)}`}
function price(cents:number){return cents%100===0?`$${cents/100}`:money(cents)}
function day(ts:number|null|undefined){return ts?new Date(ts*1000).toLocaleDateString(undefined,{month:'long',day:'numeric',year:'numeric'}):'the end of this billing period'}
function errorText(e:unknown,fallback:string){return e instanceof Error?e.message:fallback}
/** Level names follow what the creator calls each level in Creator Studio. */
function namesFor(state:State):Names{const names={...DEFAULT_NAMES};for(const t of state.tiers)names[t.tierRank]=t.title;return names}
function audience(names:Names,rank:number,membersOnly=false){return membersOnly&&rank===0?'Free members':names[rank]||'Public'}
function tierClass(rank:number){return rank===2?styles.premier:rank===3?styles.founder:''}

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
  const [threadForm,setThreadForm]=useState({minTierRank:1,title:'',body:''});
  const [billingInterval,setBillingInterval]=useState<'monthly'|'annual'>('monthly');
  const [creatorTab,setCreatorTab]=useState<CreatorTab>('publish');
  const [notice,setNotice]=useState('');
  const [loading,setLoading]=useState(true);
  const [dmBody,setDmBody]=useState('');
  const [inbox,setInbox]=useState<Conversation[]|null>(null);
  const [thread,setThread]=useState<Thread|null>(null);
  const [peerId,setPeerId]=useState<number|null>(null);
  const [notices,setNotices]=useState<{id:number;kind:string;created:number;actor?:{name:string}}[]>([]);

  const viewHeader: Record<string, string> =viewAs?{'x-society-view-as':viewAs}:{};
  async function load(nextView=viewAs){
    setLoading(true);
    try{
      const data:State=await jsonFetch(`/api/society/state${nextView?`?viewAs=${nextView}`:''}`,{headers:nextView?{'x-society-view-as':nextView}:{}});
      setState(data);
      if(data.membership?.kind==='paid'&&data.membership.billingInterval==='annual')setBillingInterval('annual');
    }
    catch(e){setNotice(errorText(e,'Society could not load.'));}
    finally{setLoading(false)}
  }
  useEffect(()=>{
    // Returning from Stripe, or a link straight to one tab (/society?tab=messages).
    const params=new URLSearchParams(location.search);
    const result=params.get('checkout')||params.get('unlock');
    if(result==='success')setNotice(params.get('unlock')?'Purchase received. It unlocks as soon as Stripe confirms the payment; refresh in a moment.':'Payment received. Your membership turns on as soon as Stripe confirms it; refresh in a moment.');
    else if(result==='cancelled')setNotice('Checkout cancelled. No charge was made.');
    const start=params.get('tab');
    if(start&&(TABS.some(([key])=>key===start)||start==='creator'))setTab(start);
    else if(params.get('checkout')||params.get('billing'))setTab('membership');
    if(params.toString())history.replaceState(null,'','/society');
    load(null);
  },[]);
  const [linkedTabLoaded,setLinkedTabLoaded]=useState(false);
  useEffect(()=>{
    // A tab opened from a link loads its messages or notifications once the Society state is in.
    if(!state||linkedTabLoaded)return;
    setLinkedTabLoaded(true);
    if(tab==='messages')openMessages();
    if(tab==='notifications')openNotifications();
  },[state]);

  async function mutate(path:string,body:unknown,method='POST'){
    try{await jsonFetch(`/api/society/${path}`,{method,headers:viewHeader,body:JSON.stringify(body)});await load();return true;}
    catch(e){setNotice(errorText(e,'Request failed.'));return false;}
  }
  async function checkout(payload:Record<string,unknown>){
    if(!state?.viewer.signedIn){location.href=SIGN_IN;return}
    try{const data=await jsonFetch('/api/society/checkout',{method:'POST',body:JSON.stringify(payload)});if(data.url)location.href=data.url;}
    catch(e){setNotice(errorText(e,'Checkout unavailable.'));}
  }
  /** Membership changes on the member's own account (never View As): join free, leave, change level, cancel, resume. */
  const act:Act=async(action,body={})=>{
    if(!state?.viewer.signedIn){location.href=SIGN_IN;return}
    const names=namesFor(state);
    try{
      const r=await jsonFetch(`/api/society/membership/${action}`,{method:'POST',body:JSON.stringify(body)});
      const rankOf=(tier:string)=>Math.max(0,TIER_BY_RANK.indexOf(tier as typeof TIER_BY_RANK[number]));
      const text:Record<string,string>={
        free:'You are a free member of SIR. Society. Your welcome note is in Messages.',
        leave:'You have left SIR. Society.',
        cancel:`Your membership is cancelled. You keep your access until ${day(r.until)}, then stay on as a free member. You will not be charged again.`,
        resume:'Your membership will renew as usual.',
        upgraded:`You are now ${names[rankOf(r.tier)]}${r.interval==='annual'?' on annual billing':''}. Stripe charged the prorated difference today.`,
        downgrading:`${names[rankOf(r.tier)]} starts on ${day(r.at)}. You keep ${names[rankOf(r.from)]} until then.`,
        kept:`You will stay ${names[rankOf(r.tier)]}. Nothing was charged.`
      };
      setNotice(text[action==='change'?r.status:action]||'Membership updated.');
      await load();
    }catch(e){setNotice(errorText(e,'That change did not go through.'))}
  };
  async function selectViewAs(tier:Tier){setViewAs(tier);setInbox(null);setThread(null);await load(tier)}
  function go(key:string){
    setTab(key);
    if(key==='messages')openMessages();
    if(key==='notifications')openNotifications();
    window.scrollTo({top:0});
  }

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
    setTab('messages');setThread(null);setPeerId(null);
    if(!state?.viewer.signedIn)return;
    try{
      const data=await jsonFetch('/api/society/messages',{headers:viewHeader});
      if(data.role==='owner'){setInbox(data.conversations||[])}
      else{setInbox([]);setThread({canSend:Boolean(data.canSend),items:data.items||[],peerName:'SIR. Society'})}
    }catch(e){setInbox([]);setNotice(errorText(e,'Messages could not load.'))}
  }
  async function openConversation(id:number){
    try{const data=await jsonFetch(`/api/society/messages/${id}`,{headers:viewHeader});setPeerId(id);setThread({canSend:Boolean(data.canSend),items:data.items||[],peerName:data.peer?.name||'Member'})}
    catch(e){setNotice(errorText(e,'Conversation could not load.'))}
  }
  async function sendMessage(e:FormEvent){
    e.preventDefault();
    const body=dmBody.trim();if(!body)return;
    try{
      await jsonFetch('/api/society/messages',{method:'POST',headers:viewHeader,body:JSON.stringify({body,recipientId:peerId??undefined})});
      setDmBody('');
      if(peerId)await openConversation(peerId);else await openMessages();
    }catch(err){setNotice(errorText(err,'Message could not be sent.'))}
  }
  async function openNotifications(){setTab('notifications');try{const data=await jsonFetch('/api/social/notices?limit=40');setNotices(data.items||[])}catch{setNotices([])}}
  async function startThread(e:FormEvent){
    e.preventDefault();
    const room=ROOMS.find(r=>r.rank===Number(threadForm.minTierRank))||ROOMS[0];
    if(await mutate('threads',{channelSlug:room.slug,minTierRank:room.rank,title:threadForm.title,body:threadForm.body}))setThreadForm({minTierRank:room.rank,title:'',body:''});
  }

  if(loading&&!state)return <main className={styles.loading}>Loading SIR. Society…</main>;
  if(!state)return <main className={styles.loading}>{notice||'Sir Society is unavailable.'}</main>;

  const names=namesFor(state);
  const roomLabel=(slug:string)=>{const room=ROOMS.find(r=>r.slug===slug);return room?`${names[room.rank]} room`:slug};
  const tier=state.viewer.tier;
  const rank=state.viewer.tierRank;
  const member=state.membership;
  const isFree=member?.kind==='free';
  const tabs=state.viewer.isCreator?[...TABS,['creator','Creator Studio'] as [string,string]]:TABS;
  const levelName=rank>=99?'creator':rank===0&&state.viewer.isMember?'free member':names[Math.min(rank,3)];
  const joinFree=()=>act('free');
  return <main className={styles.page}>
    {state.viewer.canViewAs&&<div className={styles.testbar}><strong>OWNER TEST ACCESS</strong>{TIER_KEYS.map(t=><button key={t} className={tier===t?styles.activeTest:''} onClick={()=>selectViewAs(t)}>{t==='admin'?'Admin / Creator':t==='free'?'Free member':t[0].toUpperCase()+t.slice(1)}</button>)}</div>}

    <header className={styles.topnav}>
      <a href="/" className={styles.brand} aria-label="SIR. NETWORK home"><img src="/assets/sir-network-gold-crown-logo.webp" width={1536} height={1024} alt="SIR. NETWORK"/></a>
      <nav aria-label="SIR. NETWORK">
        <a href="/">Discover</a><a href="/live">Live</a><a href="/social">Social</a><a href="/wallet">Wallet</a>
      </nav>
      <a className={styles.profile} href={state.viewer.signedIn?'/social/profile':SIGN_IN}>{state.viewer.avatar?<img src={state.viewer.avatar} alt=""/>:<span>{state.viewer.name?.[0]||'S'}</span>}<b>{state.viewer.signedIn?state.viewer.name:'Sign in'}</b></a>
    </header>
    <nav className={styles.tabbar} aria-label="SIR. Society">{tabs.map(([key,label])=><button key={key} aria-current={tab===key?'page':undefined} className={tab===key?styles.tabOn:''} onClick={()=>go(key)}>{label}</button>)}</nav>
    {notice&&<div className={styles.notice} role="status">{notice}<button onClick={()=>setNotice('')} aria-label="Dismiss">×</button></div>}

    {tab==='home'&&<>
      <section className={styles.hero}><div><p className={styles.kicker}>SIR. NETWORK / PRIVATE MEMBERSHIP</p><h1>WELCOME,<br/><em>SOCIALITES<span>.</span></em></h1><p className={styles.heroCopy}>Member-only posts, private conversations, collections, exclusive Live rooms, one-time unlocks, direct creator access and the closest seat inside SIR Network.</p><div className={styles.actions}><button onClick={()=>go('posts')}>ENTER SOCIETY</button><button className={styles.pink} onClick={()=>go('live')}>JOIN LIVE</button><button className={styles.outline} onClick={()=>go('membership')}>VIEW MEMBERSHIPS</button></div></div><div className={styles.seal}>SIR.<small>SOCIETY</small></div></section>
      <section className={styles.section}><div className={styles.sectionHead}><div><p className={styles.kicker}>Membership Levels</p><h2>Choose your Society access.</h2></div><p>Join free, or pick a level. Higher levels include everything below them.{state.viewer.canViewAs?' Owner test access previews each level without changing real billing.':''}</p></div>
        <div className={styles.tiers}>
          {state.freeTier&&<article><p>Free</p><h3>{state.freeTier.title}</h3><strong>$0</strong><span>{state.freeTier.description}</span>
            <button disabled={!state.viewer.canViewAs&&(isFree||member?.kind==='paid')} onClick={()=>state.viewer.canViewAs?selectViewAs('free'):state.viewer.signedIn?joinFree():location.assign(SIGN_IN)}>{state.viewer.canViewAs?'Preview free':isFree?'Your level':member?.kind==='paid'?'Included':state.viewer.signedIn?'Join for free':'Sign in to join free'}</button></article>}
          {state.tiers.map(t=><article key={t.id} className={tierClass(t.tierRank)}><p>Level {t.tierRank}</p><h3>{t.title}</h3><strong>{price(t.amountCents)}<small>/month</small></strong><span>{t.description}</span><button onClick={()=>state.viewer.canViewAs?selectViewAs(TIER_BY_RANK[t.tierRank] as Tier):go('membership')}>{state.viewer.canViewAs?'Preview level':member?.kind==='paid'&&member.tierRank===t.tierRank?'Your level':member?.kind==='paid'?'Change level':'Join'}</button></article>)}
        </div></section>
      <section className={styles.section}><div className={styles.quickGrid}><button onClick={()=>go('posts')}><b>{state.posts.length}</b><span>Society Posts</span></button><button onClick={()=>go('collections')}><b>{state.collections.length}</b><span>Collections</span></button><button onClick={()=>go('community')}><b>{state.threads.length}</b><span>Community Threads</span></button><button onClick={()=>go('messages')}><b>1:1</b><span>Message Creator</span></button></div></section>
    </>}

    {tab==='posts'&&<section className={styles.section}><div className={styles.sectionHead}><div><p className={styles.kicker}>Society Feed</p><h2>For your access.</h2></div></div><div className={styles.filters}>{['all','text','image','video','audio','poll','saved','pinned'].map(f=><button key={f} className={postFilter===f?styles.selected:''} onClick={()=>setPostFilter(f)}>{f}</button>)}<input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search posts…" aria-label="Search posts"/></div>{collectionId&&<button className={styles.back} onClick={()=>setCollectionId(null)}>← Back to all posts</button>}<div className={styles.feed}>{posts.length===0&&<p className={styles.empty}>{state.posts.length?'No posts match.':'No Society posts yet.'}</p>}{posts.map(p=>{const label=audience(names,p.minTierRank,p.membersOnly);const freeOnly=p.membersOnly&&p.minTierRank===0;return <article key={p.id} className={`${styles.post} ${p.isPinned?styles.pinned:''}`}><div className={styles.postHead}><div><b>SIR. Society</b><small>{new Date(p.created*1000).toLocaleDateString()} • {p.type.toUpperCase()}</small></div><span>{label}</span></div>{p.unlocked&&p.hasMedia&&(p.type==='video'?<video controls playsInline src={`/api/society/media/${p.id}${viewAs?`?viewAs=${viewAs}`:''}`}/>:p.type==='audio'?<audio controls src={`/api/society/media/${p.id}${viewAs?`?viewAs=${viewAs}`:''}`}/>:<img src={`/api/society/media/${p.id}${viewAs?`?viewAs=${viewAs}`:''}`} alt=""/>)}<div className={styles.postBody}><h3>{p.title}</h3><p>{p.unlocked?p.body:p.teaser||(freeOnly?'This post is for Society members. Joining is free.':`This post is for ${label} members and up.`)}</p>{p.poll&&<Poll post={p} onVote={optionId=>mutate(`posts/${p.id}/vote`,{optionId})}/>}</div>{p.unlocked?<><div className={styles.postActions}><button className={p.likedByMe?styles.on:''} onClick={()=>state.viewer.signedIn?mutate(`posts/${p.id}/like`,{}):location.assign(SIGN_IN)}>{p.likedByMe?'♥':'♡'} {p.likesCount}</button><button onClick={()=>setOpenComments(v=>({...v,[p.id]:!v[p.id]}))}>Comments {p.commentsCount}</button><button className={p.savedByMe?styles.on:''} onClick={()=>state.viewer.signedIn?mutate(`posts/${p.id}/save`,{}):location.assign(SIGN_IN)}>{p.savedByMe?'Saved':'Save'}</button>{state.viewer.isCreator&&<><button onClick={()=>mutate(`posts/${p.id}`,{isPinned:!p.isPinned},'PUT')}>{p.isPinned?'Unpin':'Pin'}</button><button onClick={()=>{if(confirm(`Delete “${p.title}”? This cannot be undone.`))mutate(`posts/${p.id}`,{},'DELETE')}}>Delete</button></>}</div>{openComments[p.id]&&<div className={styles.comments}>{p.comments.map(c=><div key={c.id}><b>{c.author.name}</b><span>{c.author.tierRank>=1&&names[c.author.tierRank]}</span><p>{c.body}</p></div>)}{state.viewer.signedIn?<form onSubmit={e=>{e.preventDefault();mutate(`posts/${p.id}/comments`,{body:commentDraft[p.id]||''});setCommentDraft(v=>({...v,[p.id]:''}))}}><input value={commentDraft[p.id]||''} onChange={e=>setCommentDraft(v=>({...v,[p.id]:e.target.value}))} placeholder="Write a comment…" aria-label="Write a comment"/><button>Post</button></form>:<a className={styles.inlineLink} href={SIGN_IN}>Sign in to comment</a>}</div>}</>
      :freeOnly?<div className={styles.lock}><div><b>For Society members.</b><span>Join for free to read it.</span></div><div><button onClick={()=>state.viewer.signedIn?joinFree():location.assign(SIGN_IN)}>{state.viewer.signedIn?'Join for free':'Sign in to join'}</button></div></div>
      :<div className={styles.lock}><div><b>{label} access required.</b><span>{p.oneTimePriceCents?'Join that level, or buy this post once.':'Join that level to open it.'}</span></div><div>{p.oneTimePriceCents&&<button onClick={()=>checkout({mode:'unlock',unlockType:'post',targetId:p.id})}>Buy {money(p.oneTimePriceCents)}</button>}<button onClick={()=>go('membership')}>View levels</button></div></div>}</article>})}</div></section>}

    {tab==='collections'&&<section className={styles.section}><div className={styles.sectionHead}><div><p className={styles.kicker}>Member Library</p><h2>Collections.</h2></div></div><div className={styles.collections}>{state.collections.length===0&&<p className={styles.empty}>No collections yet.</p>}{state.collections.map(c=><article key={c.id}><div><small>{names[c.minTierRank]}</small><h3>{c.title}</h3><p>{c.description}</p><span>{c.postCount} posts</span></div><div className={styles.actions}><button onClick={()=>{setCollectionId(c.id);go('posts')}}>Open Collection</button>{!c.unlocked&&c.oneTimePriceCents&&<button className={styles.outline} onClick={()=>checkout({mode:'unlock',unlockType:'collection',targetId:c.id})}>Buy {money(c.oneTimePriceCents)}</button>}</div></article>)}</div></section>}

    {tab==='community'&&<section className={styles.section}><div className={styles.sectionHead}><div><p className={styles.kicker}>Socialites / Community</p><h2>Society discussions.</h2></div></div>
      {rank>=1?<form className={styles.threadForm} onSubmit={startThread}><select value={threadForm.minTierRank} onChange={e=>setThreadForm({...threadForm,minTierRank:Number(e.target.value)})} aria-label="Room">{ROOMS.filter(r=>r.rank<=rank).map(r=><option key={r.rank} value={r.rank}>{roomLabel(r.slug)}</option>)}</select><input value={threadForm.title} onChange={e=>setThreadForm({...threadForm,title:e.target.value})} placeholder="Discussion title" aria-label="Discussion title" maxLength={180} required/><textarea value={threadForm.body} onChange={e=>setThreadForm({...threadForm,body:e.target.value})} placeholder="Start the conversation…" aria-label="Discussion" maxLength={8000} required/><button>Start discussion</button></form>
        :<div className={`${styles.lock} ${styles.lockCard}`}><div><b>Society rooms are for paid members.</b><span>Join as {names[1]} or higher to read and start discussions.</span></div><div><button onClick={()=>go('membership')}>View levels</button></div></div>}
      <div className={styles.threads}>{rank>=1&&state.threads.length===0&&<p className={styles.empty}>No discussions yet. Start the first one.</p>}{state.threads.map(t=><article key={t.id}><button className={styles.threadBtn} onClick={()=>setOpenThread(openThread===t.id?null:t.id)} aria-expanded={openThread===t.id}><div><small>{roomLabel(t.channelSlug)} • {t.author.name}</small><h3>{t.title}</h3><p>{t.body}</p></div><span>{t.replies.length} replies</span></button>{openThread===t.id&&<div className={styles.threadOpen}>{t.replies.map(r=><div key={r.id}><b>{r.author.name}</b><p>{r.body}</p></div>)}<form onSubmit={e=>{e.preventDefault();mutate(`threads/${t.id}/replies`,{body:replyDraft});setReplyDraft('')}}><input value={replyDraft} onChange={e=>setReplyDraft(e.target.value)} placeholder="Reply…" aria-label="Reply"/><button>Reply</button></form></div>}</article>)}</div></section>}

    {tab==='live'&&<section className={styles.section}><div className={styles.live}><p className={styles.kicker}>SIR. LIVE / SOCIETY</p><h2>{state.live.isLive?'Society Live is on.':'No Society stream is live.'}</h2><p>{state.live.isLive?(state.live.allowed?`Your ${levelName} access can enter now.`:`Requires ${names[state.live.minTierRank]} or higher.`):'Open the Live Hub for upcoming broadcasts and replays.'}</p><button className={styles.pink} onClick={async()=>{if(state.live.isLive&&!state.live.allowed){go('membership');return}try{const d=await jsonFetch('/api/society/live/access',{method:'POST',headers:viewHeader,body:'{}'});location.href=d.url}catch(e){setNotice(errorText(e,'Live access denied.'))}}}>{state.live.isLive&&state.live.allowed?'JOIN LIVE':state.live.isLive?'VIEW REQUIRED ACCESS':'OPEN LIVE HUB'}</button>{state.viewer.isCreator&&<div className={styles.creatorLive}><label>Minimum access<select value={state.live.minTierRank} onChange={e=>mutate('live',{minTierRank:Number(e.target.value)},'PUT')}>{[0,1,2,3].map(r=><option key={r} value={r}>{r===0?'Public':r===3?`${names[3]} only`:`${names[r]}+`}</option>)}</select></label></div>}</div></section>}

    {tab==='benefits'&&<section className={styles.section}><div className={styles.sectionHead}><div><p className={styles.kicker}>Member Benefits</p><h2>What your access includes.</h2></div><p>{rank>=99?'As the creator you see every level.':rank>=1?`You're ${names[rank]}. Higher levels include everything below them.`:isFree?'You are a free member. Join a paid level for member posts, rooms, Live and direct creator access.':'Join free, or pick a level for member posts, rooms, Live and direct creator access.'}</p></div>
      <div className={styles.benefits}>{state.memberBenefits.map(b=><article key={b.rank} className={`${tierClass(b.rank)} ${b.included?styles.included:''}`}><p>{b.included?'Included':'Not included yet'}</p><h3>{b.title}</h3><ul>{b.items.map(item=><li key={item}>{item}</li>)}</ul>{!b.included&&(b.rank===0?<button onClick={()=>state.viewer.signedIn?joinFree():location.assign(SIGN_IN)}>Join for free</button>:<button onClick={()=>go('membership')}>{rank>=1?'Upgrade':'Join'} to {b.title}</button>)}</article>)}</div>
      <div className={styles.perks}><h3>Your perks</h3>{state.perks.length?state.perks.map(p=><div key={p.id}><span>{p.label}</span><b>{PERK_STATUS[p.status]||p.status}</b>{p.dueAt&&p.status!=='completed'?<small>Expected by {new Date(p.dueAt*1000).toLocaleDateString()}</small>:<small/>}</div>):<p className={styles.empty}>{rank>=2&&rank<99?'Your welcome perk appears here as soon as it is being prepared.':`${names[2]} and ${names[3]} members receive a digital drop or welcome pack, tracked here.`}</p>}</div>
    </section>}

    {tab==='membership'&&<MembershipTab state={state} names={names} interval={billingInterval} setInterval={setBillingInterval} checkout={checkout} act={act}/>}

    {tab==='messages'&&<section className={styles.section}><div className={styles.sectionHead}><div><p className={styles.kicker}>Direct Messages</p><h2>{state.viewer.isOwner?(thread?`With ${thread.peerName}.`:'Member messages.'):'Message the creator.'}</h2></div>{state.viewer.isOwner&&thread&&<button className={styles.back} onClick={openMessages}>← All conversations</button>}</div>
      {!state.viewer.signedIn?<a className={styles.ctaLink} href={SIGN_IN}>Sign in to message the creator</a>
      :state.viewer.isOwner&&!thread?<div className={styles.inbox}>{inbox===null?<p className={styles.empty}>Loading…</p>:inbox.length?inbox.map(c=><button key={c.peer.id} onClick={()=>openConversation(c.peer.id)}><b>{c.peer.name}{c.unread>0&&<i>{c.unread} new</i>}</b><small>@{c.peer.handle} • {!c.peer.active?'Former member':c.peer.tierRank>=1?names[c.peer.tierRank]:'Free member'}</small><span>{c.last?`${c.last.fromMember?'':'You: '}${c.last.body}`:''}</span></button>):<p className={styles.empty}>No member messages yet. Members message you from their Messages tab, and creator updates and welcome notes you send appear here.</p>}</div>
      :thread===null?<p className={styles.empty}>Loading…</p>
      :<div className={styles.dm}><div>{thread.items.length===0&&<p className={styles.empty}>{thread.canSend?'No messages yet. Say hello.':'Creator updates appear here.'}</p>}{thread.items.map(m=><p key={m.id} className={m.sender===state.viewer.id?styles.mine:''}><b>{m.sender===state.viewer.id?'You':thread.peerName}</b>{m.body}</p>)}</div>{thread.canSend?<form onSubmit={sendMessage}><input value={dmBody} onChange={e=>setDmBody(e.target.value)} placeholder="Write a private message…" aria-label="Message" maxLength={4000}/><button>Send</button></form>:<div className={styles.lock}><div><b>Messaging the creator is a {names[1]} benefit.</b><span>Join any paid level to send private messages.</span></div><div><button onClick={()=>go('membership')}>View levels</button></div></div>}</div>}
    </section>}

    {tab==='notifications'&&<section className={styles.section}><div className={styles.sectionHead}><div><p className={styles.kicker}>Notifications</p><h2>Your updates.</h2></div></div>{!state.viewer.signedIn?<a className={styles.ctaLink} href={SIGN_IN}>Sign in to see notifications</a>:<div className={styles.notifications}>{notices.length===0&&<p className={styles.empty}>No notifications yet.</p>}{notices.map(n=><article key={n.id}><b>{n.actor?.name||'SIR. Society'}</b><p>{NOTICE_TEXT[n.kind]||n.kind.replace(/_/g,' ')}</p><small>{new Date(Number(n.created)*1000).toLocaleString()}</small></article>)}</div>}</section>}

    {tab==='creator'&&state.viewer.isCreator&&<CreatorStudio state={state} names={names} creatorTab={creatorTab} setCreatorTab={setCreatorTab} viewHeader={viewHeader} reload={()=>load()} setNotice={setNotice} onMessage={id=>{setTab('messages');openConversation(id);window.scrollTo({top:0})}}/>}
  </main>
}

function Poll({post,onVote}:{post:Post;onVote:(id:number)=>void}){
  const total=post.poll?.options.reduce((n,o)=>n+o.votes,0)||0;return <div className={styles.poll}>{post.poll?.options.map(o=>{const pct=total?Math.round(o.votes/total*100):0;return <button key={o.id} disabled={post.poll?.myVote!=null} className={post.poll?.myVote===o.id?styles.voted:''} onClick={()=>onVote(o.id)}><i style={{width:`${post.poll?.myVote!=null?pct:0}%`}}/><span>{o.label}</span>{post.poll?.myVote!=null&&<b>{pct}%</b>}</button>})}</div>
}

/**
 * Joining, changing level and cancelling, as on Patreon. Upgrades start now with a prorated charge; downgrades start on
 * the next billing date; a cancelled membership keeps its access to the end of the paid period, then stays free.
 */
function MembershipTab({state,names,interval,setInterval,checkout,act}:{state:State;names:Names;interval:'monthly'|'annual';setInterval:(v:'monthly'|'annual')=>void;checkout:(p:Record<string,unknown>)=>void;act:Act}){
  const m=state.membership;
  const paid=m?.kind==='paid'?m:null;
  const signedIn=state.viewer.signedIn;
  const anyAnnual=state.tiers.some(t=>t.annualCents!=null);
  const savings=Math.max(0,...state.tiers.map(t=>t.annualCents&&t.amountCents?Math.round((1-t.annualCents/(t.amountCents*12))*100):0));
  const amountFor=(t:TierInfo,iv:string)=>iv==='annual'?t.annualCents:t.amountCents;
  const current=paid?state.tiers.find(t=>t.tierRank===paid.tierRank):undefined;
  const scheduled=paid?.scheduledRank!=null?state.tiers.find(t=>t.tierRank===paid.scheduledRank):undefined;
  const end=day(paid?.currentPeriodEnd);
  const portal=()=>checkout({mode:'portal'});

  function statusLine(){
    if(!paid||!current)return '';
    const per=paid.billingInterval==='annual'?'year':'month';
    if(paid.status==='past_due')return 'Your last payment was declined. Stripe is retrying it, and you keep your access meanwhile. Update your payment method so your membership continues.';
    if(paid.cancelAtPeriodEnd)return `Cancelled. You keep ${current.title} until ${end}, then stay on as a free member. You will not be charged again.`;
    if(scheduled){const next=amountFor(scheduled,paid.billingInterval);return `Changes to ${scheduled.title} on ${day(paid.scheduledAt)}${next!=null?`, then ${money(next)} a ${per}`:''}. You keep ${current.title} until then.`}
    const now=amountFor(current,paid.billingInterval);
    return paid.currentPeriodEnd?`Renews on ${end}${now!=null?` for ${money(now)}`:''}.`:'Active.';
  }

  /** What a level's button does for a paying member. */
  function change(t:TierInfo):{label:string;hint:string;run?:()=>void}{
    if(!paid)return {label:'',hint:''};
    const key=TIER_BY_RANK[t.tierRank];
    const same=t.tierRank===paid.tierRank&&interval===paid.billingInterval;
    const cost=amountFor(t,interval);
    const per=interval==='annual'?'year':'month';
    if(paid.cancelAtPeriodEnd)return {label:same?'Your level':'Keep your membership first',hint:''};
    if(paid.status==='past_due')return {label:same?'Your level':'Update payment first',hint:''};
    if(same)return paid.scheduledRank!=null
      ?{label:'Keep this level',hint:`Cancels the move to ${names[paid.scheduledRank]}. Nothing is charged.`,run:()=>act('change',{tier:key,interval})}
      :{label:'Your level',hint:''};
    if(cost==null)return {label:'Not available',hint:`${t.title} has no ${interval} price yet.`};
    const up=t.tierRank>paid.tierRank||(t.tierRank===paid.tierRank&&paid.billingInterval==='monthly'&&interval==='annual');
    if(up){
      if(paid.billingInterval==='annual'&&interval==='monthly')return {label:'Annual only',hint:'Annual memberships stay annual until they renew.'};
      const yearly=paid.billingInterval==='monthly'&&interval==='annual';
      const hint=yearly?'Starts now as a new yearly membership. The unused part of this month is credited.':'Starts now. Stripe charges the prorated difference for the rest of this billing period today.';
      return {label:t.tierRank===paid.tierRank?'Switch to annual':'Upgrade',hint,run:()=>{if(confirm(`${t.tierRank===paid.tierRank?'Switch':'Upgrade'} to ${t.title} at ${money(cost)} a ${per}? ${hint}`))act('change',{tier:key,interval})}};
    }
    if(paid.billingInterval==='annual')return {label:'Not available mid-year',hint:'Annual memberships can move to a lower level when they renew.'};
    if(interval!=='monthly')return {label:'Monthly only',hint:'Choose monthly billing to move to a lower level.'};
    if(paid.scheduledRank===t.tierRank)return {label:`Starts ${day(paid.scheduledAt)}`,hint:`You keep ${names[paid.tierRank]} until then.`};
    const hint=`Starts on ${end}. You keep ${names[paid.tierRank]} until then, and pay ${money(cost)} a month from that date.`;
    return {label:'Downgrade',hint,run:()=>{if(confirm(`Move to ${t.title}? ${hint}`))act('change',{tier:key,interval:'monthly'})}};
  }

  function join(t:TierInfo):{label:string;hint:string;run?:()=>void}{
    const cost=amountFor(t,interval);
    if(!signedIn)return {label:'Sign in to join',hint:'',run:()=>location.assign(SIGN_IN)};
    if(!state.checkoutReady)return {label:'Opening soon',hint:''};
    if(cost==null)return {label:'Monthly only',hint:`${t.title} has no annual price yet.`};
    return {label:`Join ${t.title}`,hint:'',run:()=>checkout({mode:'subscription',tier:TIER_BY_RANK[t.tierRank],interval})};
  }

  return <section className={styles.section}>
    <div className={styles.sectionHead}><div><p className={styles.kicker}>Membership & Billing</p><h2>{paid?'Your membership.':'Join SIR. Society.'}</h2></div>
      {anyAnnual&&<div className={styles.billingToggle}><button className={interval==='monthly'?styles.selected:''} onClick={()=>setInterval('monthly')}>Monthly</button><button className={interval==='annual'?styles.selected:''} onClick={()=>setInterval('annual')}>Annual{savings>0?` • save ${savings}%`:''}</button></div>}
    </div>

    {!state.checkoutReady&&<div className={`${styles.billingPanel} ${styles.warn}`}><p>{state.viewer.isCreator?'Paid checkout is closed: the Stripe key or the monthly Stripe price IDs are not set up for this site yet. Free membership works now.':'Paid memberships are opening soon. You can join for free now.'}</p></div>}

    {paid&&current&&<div className={styles.billingPanel}>
      <p className={styles.kicker}>{paid.billingInterval==='annual'?'Annual':'Monthly'} membership</p>
      <h3>{current.title}</h3>
      <p className={`${styles.statusLine} ${paid.status==='past_due'?styles.warnText:''}`}>{statusLine()}</p>
      <div className={styles.actions}>
        {paid.status==='past_due'&&<button onClick={portal}>Update payment method</button>}
        {paid.cancelAtPeriodEnd
          ?<button onClick={()=>act('resume')}>Keep my membership</button>
          :<button className={styles.outline} onClick={()=>{if(confirm(`Cancel your ${current.title} membership? You keep your access until ${end}, then stay on as a free member. You will not be charged again.`))act('cancel')}}>Cancel membership</button>}
        <button className={styles.outline} onClick={portal}>Payment method & receipts</button>
      </div>
      {paid.rssToken&&<div className={styles.spaced}><small>Private audio RSS for podcast apps</small><code>{`${location.origin}/api/society/rss/${paid.rssToken}`}</code></div>}
    </div>}

    {m?.kind==='free'&&<div className={styles.billingPanel}><p className={styles.kicker}>Free membership</p><h3>You are a free member.</h3><p className={styles.statusLine}>You get free-member posts, new-post alerts and creator updates. Join a paid level below for everything else.</p><div className={styles.actions}><button className={styles.outline} onClick={()=>{if(confirm('Leave SIR. Society? You will stop getting free-member posts and updates.'))act('leave')}}>Leave Society</button></div></div>}

    <h3 className={styles.gridTitle}>{paid?'Change your level':'Choose a level'}</h3>
    <div className={styles.tiers}>
      {!m&&state.freeTier&&<article><p>Free</p><h3>{state.freeTier.title}</h3><strong>$0</strong><span>{state.freeTier.description}</span><button onClick={()=>signedIn?act('free'):location.assign(SIGN_IN)}>{signedIn?'Join for free':'Sign in to join free'}</button></article>}
      {state.tiers.map(t=>{
        const cost=amountFor(t,interval);
        const choice=paid?change(t):join(t);
        return <article key={t.id} className={tierClass(t.tierRank)}>
          <p>{paid&&t.tierRank===paid.tierRank?'Your level':`Level ${t.tierRank}`}</p>
          <h3>{t.title}</h3>
          <strong>{cost==null?'—':price(interval==='annual'?Math.round(cost/12):cost)}<small>/month</small></strong>
          <span>{interval==='annual'&&cost!=null?`Billed ${money(cost)} once a year. `:''}{t.description}</span>
          {choice.hint&&<small className={styles.cardHint}>{choice.hint}</small>}
          <button disabled={!choice.run} onClick={choice.run}>{choice.label}</button>
        </article>;
      })}
    </div>

    {signedIn&&<div className={styles.invoiceTable}><h3>Payments</h3>{state.invoices.length===0&&<p className={styles.empty}>No payments yet.</p>}{state.invoices.map(i=><div key={i.id}><span>{new Date(i.created*1000).toLocaleDateString()} • {i.description}</span><b>{money(i.amountPaidCents)}</b>{i.hostedInvoiceUrl?<a href={i.hostedInvoiceUrl}>Receipt</a>:<span/>}</div>)}</div>}
  </section>;
}

type CreatorTab='publish'|'posts'|'members'|'tiers'|'collections'|'benefits'|'messages'|'live';
const CREATOR_TABS:[CreatorTab,string][]=[['publish','Publish'],['posts','Posts'],['members','Members'],['tiers','Levels'],['collections','Collections'],['benefits','Perks'],['messages','Creator updates'],['live','Live']];
const MAX_UPLOAD=4*1024*1024;

function CreatorStudio({state,names,creatorTab,setCreatorTab,viewHeader,reload,setNotice,onMessage}:{state:State;names:Names;creatorTab:CreatorTab;setCreatorTab:(v:CreatorTab)=>void;viewHeader:Record<string,string>;reload:()=>void;setNotice:(v:string)=>void;onMessage:(id:number)=>void}){
  const [form,setForm]=useState({title:'',type:'text',teaser:'',body:'',audience:'1',collectionId:'',oneTimePrice:'',pollOptions:'Option 1\nOption 2',scheduledFor:''});
  const [file,setFile]=useState<File|null>(null);const [mass,setMass]=useState({audience:'all',body:''});
  const [collection,setCollection]=useState({title:'',description:'',minTierRank:1,oneTimePrice:''});
  const [editing,setEditing]=useState<number|null>(null);
  async function request(path:string,body:unknown,method='POST'){const r=await jsonFetch(`/api/society/${path}`,{method,headers:viewHeader,body:JSON.stringify(body)});reload();return r}
  async function attempt(work:()=>Promise<void>,fallback:string){try{await work()}catch(e){setNotice(errorText(e,fallback))}}
  async function publish(e:FormEvent){e.preventDefault();await attempt(async()=>{
    // Vercel accepts request bodies up to 4.5 MB, so larger files would fail on the way in.
    if(file&&file.size>MAX_UPLOAD){setNotice('Media must be 4 MB or smaller.');return}
    let mediaId:null|string=null;
    if(file){const fd=new FormData();fd.append('file',file);const media=await jsonFetch('/api/society/media',{method:'POST',headers:viewHeader,body:fd});mediaId=media.id}
    const {audience:who,...post}=form;
    await request('posts',{...post,minTierRank:['public','free'].includes(who)?0:Number(who),membersOnly:who==='free',collectionId:form.collectionId?Number(form.collectionId):null,oneTimePriceCents:form.oneTimePrice?Math.round(Number(form.oneTimePrice)*100):null,pollOptions:form.type==='poll'?form.pollOptions.split('\n').filter(Boolean):[],scheduledFor:form.scheduledFor?Math.floor(new Date(form.scheduledFor).getTime()/1000):undefined,mediaId});
    setNotice(form.scheduledFor&&new Date(form.scheduledFor).getTime()>Date.now()?`Post scheduled for ${new Date(form.scheduledFor).toLocaleString()}. Members are notified when it goes up.`:'Society post published.');setForm({...form,title:'',teaser:'',body:'',oneTimePrice:'',scheduledFor:''});setFile(null);
  },'Publish failed.')}
  async function createCollection(e:FormEvent){e.preventDefault();await attempt(async()=>{
    await request('collections',{title:collection.title,description:collection.description,minTierRank:Number(collection.minTierRank),oneTimePriceCents:collection.oneTimePrice?Math.round(Number(collection.oneTimePrice)*100):null});
    setNotice(`Collection “${collection.title}” created.`);setCollection({title:'',description:'',minTierRank:collection.minTierRank,oneTimePrice:''});
  },'Collection could not be created.')}
  async function sendMass(){await attempt(async()=>{
    const result=await request('messages/mass',mass);setMass({...mass,body:''});
    setNotice(result.sent?`Creator update sent to ${result.sent} member${result.sent===1?'':'s'}.`:'No members in that audience yet.');
  },'Message could not be sent.')}
  const levelOptions=<>{[0,1,2,3].map(r=><option key={r} value={r}>{r===0?'Public':r===3?`${names[3]} only`:`${names[r]}+`}</option>)}</>;
  return <section className={styles.section}><div className={styles.sectionHead}><div><p className={styles.kicker}>Creator Studio</p><h2>Run SIR. Society.</h2></div></div><div className={styles.creatorTabs}>{CREATOR_TABS.map(([t,label])=><button key={t} className={creatorTab===t?styles.selected:''} onClick={()=>setCreatorTab(t)}>{label}</button>)}</div>
    {creatorTab==='publish'&&<form className={styles.creatorForm} onSubmit={publish}><input placeholder="Post title" aria-label="Post title" value={form.title} onChange={e=>setForm({...form,title:e.target.value})} required/><select aria-label="Post type" value={form.type} onChange={e=>setForm({...form,type:e.target.value})}><option>text</option><option>image</option><option>video</option><option>audio</option><option>poll</option></select><select aria-label="Who can open it" value={form.audience} onChange={e=>setForm({...form,audience:e.target.value})}><option value="public">Public (everyone)</option><option value="free">Free members (and paid)</option>{[1,2,3].map(r=><option key={r} value={r}>{r===3?`${names[3]} only`:`${names[r]}+`}</option>)}</select><select aria-label="Collection" value={form.collectionId} onChange={e=>setForm({...form,collectionId:e.target.value})}><option value="">No collection</option>{state.collections.map(c=><option key={c.id} value={c.id}>{c.title}</option>)}</select><input placeholder="Public teaser" aria-label="Public teaser" value={form.teaser} onChange={e=>setForm({...form,teaser:e.target.value})}/><textarea placeholder="Members-only content" aria-label="Members-only content" value={form.body} onChange={e=>setForm({...form,body:e.target.value})} required/>{form.type==='poll'&&<textarea aria-label="Poll options, one per line" value={form.pollOptions} onChange={e=>setForm({...form,pollOptions:e.target.value})}/>}<input type="file" aria-label="Media (4 MB or smaller)" accept="image/*,video/*,audio/*" onChange={e=>setFile(e.target.files?.[0]||null)}/><input type="number" min="1" step=".01" placeholder="One-time unlock price (optional)" aria-label="One-time unlock price" value={form.oneTimePrice} onChange={e=>setForm({...form,oneTimePrice:e.target.value})}/><input type="datetime-local" aria-label="Schedule for later (optional)" value={form.scheduledFor} onChange={e=>setForm({...form,scheduledFor:e.target.value})}/><button>{form.scheduledFor?'Schedule post':'Publish to Society'}</button></form>}
    {creatorTab==='posts'&&<div className={styles.manage}>{state.posts.length===0&&<p className={styles.empty}>No posts yet.</p>}{state.posts.map(p=><div key={p.id}><span>{p.isPinned?'Pinned • ':''}{p.title} • {audience(names,p.minTierRank,p.membersOnly)}</span><div><button onClick={()=>attempt(()=>request(`posts/${p.id}`,{isPinned:!p.isPinned},'PUT'),'Update failed.')}>{p.isPinned?'Unpin':'Pin'}</button><button onClick={()=>{if(confirm(`Delete “${p.title}”? This cannot be undone.`))attempt(()=>request(`posts/${p.id}`,{},'DELETE'),'Delete failed.')}}>Delete</button></div></div>)}</div>}
    {creatorTab==='members'&&<MembersPanel state={state} names={names} onMessage={onMessage} setNotice={setNotice}/>}
    {creatorTab==='tiers'&&<div className={styles.tierEditors}><p className={styles.hint}>Names, descriptions, benefits and welcome notes show on the Society right away. Each level’s welcome note is sent from your account when someone joins it or moves up to it. Prices come from Stripe.</p>{[state.freeTier,...state.tiers].filter((t):t is TierInfo=>Boolean(t)).map(t=><TierEditor key={t.id} tier={t} save={body=>attempt(async()=>{await request(`tiers/${t.id}`,body,'PUT');setNotice(`${body.title} saved.`)},'Level could not be saved.')}/>)}</div>}
    {creatorTab==='collections'&&<><form className={styles.creatorForm} onSubmit={createCollection}><input placeholder="Collection title" aria-label="Collection title" value={collection.title} onChange={e=>setCollection({...collection,title:e.target.value})} maxLength={120} required/><select aria-label="Who can open it" value={collection.minTierRank} onChange={e=>setCollection({...collection,minTierRank:Number(e.target.value)})}>{levelOptions}</select><input placeholder="Description" aria-label="Description" value={collection.description} onChange={e=>setCollection({...collection,description:e.target.value})} maxLength={500} required/><input type="number" min="1" step=".01" placeholder="One-time unlock price (optional)" aria-label="One-time unlock price" value={collection.oneTimePrice} onChange={e=>setCollection({...collection,oneTimePrice:e.target.value})}/><button>Create collection</button></form>
      <div className={`${styles.manage} ${styles.spaced}`}>{state.collections.length===0&&<p className={styles.empty}>No collections yet.</p>}{state.collections.map(c=>editing===c.id
        ?<CollectionEditor key={c.id} collection={c} levelOptions={levelOptions} cancel={()=>setEditing(null)} save={body=>attempt(async()=>{await request(`collections/${c.id}`,body,'PUT');setEditing(null);setNotice(`Collection “${body.title}” saved.`)},'Collection could not be saved.')}/>
        :<div key={c.id}><span>{c.title} • {names[c.minTierRank]} • {c.postCount} posts{c.oneTimePriceCents?` • ${money(c.oneTimePriceCents)} to unlock`:''}</span><div><button onClick={()=>setEditing(c.id)}>Edit</button><button onClick={()=>{if(confirm(`Delete the “${c.title}” collection? Its posts stay in the feed.`))attempt(async()=>{await request(`collections/${c.id}`,{},'DELETE');setNotice(`Collection “${c.title}” deleted.`)},'Collection could not be deleted.')}}>Delete</button></div></div>)}</div></>}
    {creatorTab==='benefits'&&<div className={styles.manage}>{state.benefits.length===0&&<p className={styles.empty}>No member perks to fulfil yet. {names[2]} and {names[3]} sign-ups add them here.</p>}{state.benefits.map(b=><div key={b.id}><span>{b.member.name} • {b.benefitLabel} • {PERK_STATUS[b.status]||b.status}</span>{b.status!=='completed'&&<button onClick={()=>attempt(()=>request(`benefits/${b.id}/advance`,{}),'Update failed.')}>Advance</button>}</div>)}</div>}
    {creatorTab==='messages'&&<div className={styles.mass}><p className={styles.hint}>A creator update goes to every member in the audience, from your account. One-to-one conversations are in the Messages tab.</p><select aria-label="Audience" value={mass.audience} onChange={e=>setMass({...mass,audience:e.target.value})}><option value="all">All members (free and paid)</option><option value="paid">All paid members</option><option value="free">Free members</option><option value="socialite">{names[1]} only</option><option value="premier">{names[2]}+</option><option value="founder">{names[3]}</option></select><textarea aria-label="Update" value={mass.body} onChange={e=>setMass({...mass,body:e.target.value})} placeholder="Message members…"/><button onClick={sendMass}>Send update</button></div>}
    {creatorTab==='live'&&<div className={styles.liveAdmin}><p>Who can enter Society Live: {state.live.minTierRank===0?'Public':names[state.live.minTierRank]}</p>{[0,1,2,3].map(r=><button key={r} className={state.live.minTierRank===r?styles.selectedFill:''} onClick={()=>attempt(()=>request('live',{minTierRank:r},'PUT'),'Update failed.')}>{r===0?'Public':names[r]}</button>)}</div>}
  </section>
}

const MEMBER_FILTERS:[string,string][]=[['current','Current'],['paid','Paid'],['free','Free'],['cancelling','Cancelling'],['downgrading','Downgrading'],['declined','Payment declined'],['former','Former']];

/** Patreon's audience page: who belongs, at what level, their billing state and what they have paid. */
function MembersPanel({state,names,onMessage,setNotice}:{state:State;names:Names;onMessage:(id:number)=>void;setNotice:(v:string)=>void}){
  const [items,setItems]=useState<MemberRow[]|null>(null);
  const [filter,setFilter]=useState('current');
  useEffect(()=>{jsonFetch('/api/society/members').then(d=>setItems(d.items||[])).catch(e=>{setItems([]);setNotice(errorText(e,'Members could not load.'))})},[]);
  if(!items)return <p className={styles.empty}>Loading members…</p>;
  const shown=items.filter(m=>filter==='current'?m.kind!=='none':filter==='paid'?m.kind==='paid':m.state===filter);
  const paidMembers=items.filter(m=>m.kind==='paid');
  const monthly=paidMembers.reduce((sum,m)=>{const t=state.tiers.find(x=>x.tierRank===m.tierRank);if(!t)return sum;return sum+(m.billingInterval==='annual'&&t.annualCents!=null?Math.round(t.annualCents/12):t.amountCents)},0);
  const level=(m:MemberRow)=>m.kind==='paid'?`${names[m.tierRank]}${m.billingInterval==='annual'?' (annual)':''}`:m.kind==='free'?'Free':'—';
  const status=(m:MemberRow)=>({active:m.currentPeriodEnd?`Renews ${day(m.currentPeriodEnd)}`:'Active',cancelling:`Ends ${day(m.currentPeriodEnd)}`,downgrading:`To ${m.scheduledRank!=null?names[m.scheduledRank]:''} on ${day(m.scheduledAt)}`,declined:'Payment declined, retrying',free:'Free member',former:'Former member'}[m.state]);
  function exportCsv(){
    // A leading = + - @ would run as a formula in a spreadsheet; prefix it so names stay text.
    const cell=(v:string)=>{const safe=/^[=+\-@]/.test(v)?`'${v}`:v;return /[",\n]/.test(safe)?`"${safe.replace(/"/g,'""')}"`:safe};
    const rows=[['Name','Handle','Level','Status','Joined','Lifetime paid (USD)'],...shown.map(m=>[m.name,`@${m.handle}`,level(m),status(m),new Date(m.joined*1000).toISOString().slice(0,10),(m.lifetimeCents/100).toFixed(2)])];
    const url=URL.createObjectURL(new Blob([rows.map(r=>r.map(cell).join(',')).join('\n')],{type:'text/csv'}));
    const a=document.createElement('a');a.href=url;a.download=`sir-society-members-${new Date().toISOString().slice(0,10)}.csv`;a.click();URL.revokeObjectURL(url);
  }
  return <div>
    <div className={styles.memberStats}><div><b>{paidMembers.length}</b><span>Paid members</span></div><div><b>{items.filter(m=>m.kind==='free').length}</b><span>Free members</span></div><div><b>{money(monthly)}</b><span>Monthly membership income</span></div></div>
    <div className={styles.filters}>{MEMBER_FILTERS.map(([key,label])=><button key={key} className={filter===key?styles.selected:''} onClick={()=>setFilter(key)}>{label}</button>)}<button onClick={exportCsv} disabled={!shown.length}>Export CSV</button></div>
    <div className={styles.memberTable}>{shown.length===0&&<p className={styles.empty}>No members here yet.</p>}{shown.map(m=><div key={m.id}><span><b>{m.name}</b><small>@{m.handle}</small></span><span>{level(m)}</span><span className={m.state==='declined'?styles.warnText:''}>{status(m)}</span><span><small>Joined {new Date(m.joined*1000).toLocaleDateString()}</small><small>{money(m.lifetimeCents)} paid</small></span>{m.kind!=='none'?<button onClick={()=>onMessage(m.id)}>Message</button>:<span/>}</div>)}</div>
  </div>;
}

function TierEditor({tier,save}:{tier:TierInfo;save:(body:{title:string;description:string;benefits:string[];welcomeNote:string})=>void}){
  const [title,setTitle]=useState(tier.title);
  const [description,setDescription]=useState(tier.description);
  const [benefits,setBenefits]=useState(tier.benefits.join('\n'));
  const [welcome,setWelcome]=useState(tier.welcomeNote||'');
  return <form className={styles.tierEditor} onSubmit={e=>{e.preventDefault();save({title,description,benefits:benefits.split('\n').map(b=>b.trim()).filter(Boolean),welcomeNote:welcome})}}>
    <h3>{tier.tierRank===0?'Free level':`Level ${tier.tierRank}`}<small>{tier.tierRank===0?'Free to join':`${money(tier.amountCents)} a month${tier.annualCents!=null?` or ${money(tier.annualCents)} a year`:''}, set in Stripe`}</small></h3>
    <label>Name<input value={title} onChange={e=>setTitle(e.target.value)} maxLength={60} required/></label>
    <label>Description<textarea value={description} onChange={e=>setDescription(e.target.value)} maxLength={500}/></label>
    <label>Benefits, one per line<textarea value={benefits} onChange={e=>setBenefits(e.target.value)}/></label>
    <label>Welcome note<textarea value={welcome} onChange={e=>setWelcome(e.target.value)} maxLength={2000} placeholder={tier.defaultWelcome}/></label>
    <button>Save level</button>
  </form>;
}

function CollectionEditor({collection,levelOptions,save,cancel}:{collection:Collection;levelOptions:ReactNode;save:(body:{title:string;description:string;minTierRank:number;oneTimePriceCents:number|null})=>void;cancel:()=>void}){
  const [title,setTitle]=useState(collection.title);
  const [description,setDescription]=useState(collection.description);
  const [rank,setRank]=useState(collection.minTierRank);
  const [cost,setCost]=useState(collection.oneTimePriceCents?(collection.oneTimePriceCents/100).toFixed(2):'');
  return <form className={styles.creatorForm} onSubmit={e=>{e.preventDefault();save({title,description,minTierRank:rank,oneTimePriceCents:cost?Math.round(Number(cost)*100):null})}}>
    <input aria-label="Collection title" value={title} onChange={e=>setTitle(e.target.value)} maxLength={120} required/>
    <select aria-label="Who can open it" value={rank} onChange={e=>setRank(Number(e.target.value))}>{levelOptions}</select>
    <input aria-label="Description" value={description} onChange={e=>setDescription(e.target.value)} maxLength={500} required/>
    <input type="number" min="1" step=".01" placeholder="One-time unlock price (optional)" aria-label="One-time unlock price" value={cost} onChange={e=>setCost(e.target.value)}/>
    <button>Save collection</button><button type="button" className={styles.outline} onClick={cancel}>Cancel</button>
  </form>;
}
