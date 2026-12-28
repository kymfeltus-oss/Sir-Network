'use client';

import PlatformLock, { type PlatformStatus } from '@/components/owner/PlatformLock';
import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Crown, Gem } from 'lucide-react';
import { SiteFooter, SiteHeader, SiteNav, type SiteBrandLogo, type SiteMenuItem } from '@/app/_sir/SiteShell';
import ReportDialog from '@/app/_sir/ReportDialog';
import { useSirSession } from '@/app/_sir/session';
import { useNativeAppShell } from '@/app/_sir/useNativeAppShell';
import { NATIVE_MEMBERSHIP_MESSAGE } from '@/lib/native-shell';
import styles from './SocietyExperience.module.css';

type Tier = 'visitor'|'free'|'socialite'|'premier'|'founder'|'admin';
type Post = {
  id:number;type:string;title:string;teaser:string;body?:string;minTierRank:number;membersOnly:boolean;oneTimePriceCents:number|null;
  isPinned:boolean;collectionId:number|null;collectionSlug:string;created:number;likesCount:number;commentsCount:number;
  likedByMe:boolean;savedByMe:boolean;unlocked:boolean;hasMedia:boolean;
  poll?:{options:{id:number;label:string;votes:number}[];myVote:number|null}|null;
  comments:{id:number;body:string;created:number;author:{id:number;name:string;handle:string;avatar:string;tier:string;tierRank:number}}[];
};
type TierInfo = {id:number;title:string;description:string;tierRank:number;benefits:string[];amountCents:number;annualCents:number|null;welcomeNote?:string;defaultWelcome?:string};
type Membership = {kind:'paid'|'free';tier:string;tierRank:number;status:string;billingInterval:string;currentPeriodEnd:number|null;cancelAtPeriodEnd:boolean;scheduledRank:number|null;scheduledAt:number|null;rssToken:string};
type Collection = {id:number;slug:string;title:string;description:string;minTierRank:number;oneTimePriceCents:number|null;postCount:number;unlocked:boolean};
type State = {
  society:{id:number;name:string;description:string;ownerId:number;bannerUrl:string|null;avatarUrl:string|null;links:string[];owner:{name:string;avatar:string}|null};
  viewer:{signedIn:boolean;id:number|null;name:string;handle:string;avatar:string;tier:Tier;tierRank:number;isMember:boolean;realTier:Tier;realRank:number;viewAs:Tier|null;canViewAs:boolean;isCreator:boolean;isOwner:boolean};
  membership:Membership|null;
  checkoutReady:boolean;
  /** Creator and staff only: each Stripe setting, whether it works and why not. Names and reasons, never values. */
  paymentsSetup?:PaymentsCheck[];
  tiers:TierInfo[];
  posts:Post[];
  collections:Collection[];
  threads:{id:number;channelSlug:string;title:string;body:string;minTierRank:number;pinned:boolean;created:number;author:{id:number;name:string;handle:string;avatar:string};replies:{id:number;body:string;created:number;author:{id:number;name:string;handle:string;avatar:string}}[]}[];
  live:{isLive:boolean;minTierRank:number;allowed:boolean;requiredTier:string;viewerUrl:string;hubUrl:string;state:string};
  invoices:{id:string;amountPaidCents:number;currency:string;description:string;hostedInvoiceUrl:string;created:number}[];
  benefits:{id:number;member:{name:string;handle:string};tier:string;benefitLabel:string;status:string;dueAt:number|null;updated:number}[];
  memberBenefits:{rank:number;title:string;items:string[];included:boolean}[];
  perks:{id:number;tier:string;label:string;status:string;dueAt:number|null;updated:number}[];
};
type PaymentsCheck = {kind:'key'|'webhook'|'price';setting:string;rank?:number;interval?:'monthly'|'annual';state:'ok'|'problem'|'optional';message:string};
type Message = {id:number;sender:number;recipient:number;body:string;created:number};
type Conversation = {peer:{id:number;name:string;handle:string;avatar:string;tierRank:number;active:boolean};unread:number;last:{body:string;created:number;fromMember:boolean}|null};
type Thread = {canSend:boolean;items:Message[];peerName:string};
type MemberRow = {id:number;name:string;handle:string;avatar:string;tierRank:number;kind:'paid'|'free'|'none';state:'active'|'cancelling'|'downgrading'|'declined'|'free'|'former';billingInterval:string;currentPeriodEnd:number|null;scheduledRank:number|null;scheduledAt:number|null;joined:number;lifetimeCents:number};
type Names = Record<number,string>;
type Act = (action:string,body?:Record<string,unknown>)=>Promise<void>;

const DEFAULT_NAMES:Names={0:'Public',1:'Socialite',2:'Premier Socialite',3:'Founding Socialite',99:'Creator'};
const TIER_KEYS:Tier[]=['visitor','socialite','premier','founder','admin'];
const TIER_BY_RANK=['visitor','socialite','premier','founder'] as const;
const SIGN_IN='/account?mode=login&returnTo=%2Fsociety';
const TABS:[string,string][]=[['home','Home'],['posts','Posts'],['collections','Collections'],['community','Community'],['live','Live'],['benefits','Benefits'],['messages','Messages'],['membership','Membership'],['notifications','Notifications']];
const PRIMARY_TABS:[string,string][]=[['home','Home'],['posts','Posts'],['collections','Collections'],['community','Community'],['messages','Contact Sir William']];
/** Sir William's branding, which the front page uses until the creator uploads another banner or profile photo. */
const DEFAULT_BANNER='/assets/sirsocietydesktop.webp';
const DEFAULT_AVATAR='/assets/society/sir-william-profile.webp';
const BRAND_LOGO:SiteBrandLogo={src:'/assets/sir-network-gold-crown-logo.webp',width:1536,height:1024};
const SOCIETY_MENU:SiteMenuItem[]=[
  {href:'/society?tab=live',label:'Live'},
  {href:'/society?tab=benefits',label:'Benefits'},
  {href:'/society?tab=membership',label:'Membership'},
  {href:'/society?tab=notifications',label:'Notifications'},
  {href:'/social?view=feed',label:'Feed'},
  {href:'/social?view=reels',label:'Reels'},
  {href:'/social?view=stories',label:'Stories'},
  {href:'/social?view=people',label:'People'}
];
const DEFAULT_BANNER_ALT='The SIR Society studio: a black velvet chair trimmed in gold in the Founder Lounge.';
const DEFAULT_AVATAR_ALT='Sir William G. McCray III';

/** For a row that scrolls sideways: whether there is more to scroll to at each edge, so the row can fade there and show it continues. */
function useOverflowEdges<T extends HTMLElement>(deps:unknown[]){
  const ref=useRef<T>(null);
  const [edges,setEdges]=useState({start:false,end:false});
  useEffect(()=>{
    const el=ref.current;if(!el)return;
    const check=()=>{const start=el.scrollLeft>2,end=el.scrollLeft+el.clientWidth<el.scrollWidth-2;setEdges(prev=>prev.start===start&&prev.end===end?prev:{start,end})};
    check();el.addEventListener('scroll',check,{passive:true});
    const watch=new ResizeObserver(check);watch.observe(el);
    return()=>{el.removeEventListener('scroll',check);watch.disconnect()};
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },deps);
  return [ref,edges] as const;
}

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
function audience(names:Names,rank:number,membersOnly=false){return membersOnly&&rank===0?'Members':names[rank]||'Public'}
function tierClass(rank:number){return rank===2?styles.premier:rank===3?styles.founder:''}

export default function SocietyExperience(){
  const [state,setState]=useState<State|null>(null);
  const [viewAs,setViewAs]=useState<Tier|null>(null);
  const [tab,setTab]=useState('home');
  const [postFilter,setPostFilter]=useState('all');
  const [query,setQuery]=useState('');
  const [collectionId,setCollectionId]=useState<number|null>(null);
  // The iOS and Android apps sell nothing (Apple 3.1.1): no prices, checkout or billing pages there.
  const native=useNativeAppShell();
  const [openComments,setOpenComments]=useState<Record<number,boolean>>({});
  const [commentDraft,setCommentDraft]=useState<Record<number,string>>({});
  const [openThread,setOpenThread]=useState<number|null>(null);
  const [replyDraft,setReplyDraft]=useState('');
  const [reporting,setReporting]=useState<{type:'society_comment'|'society_thread'|'society_reply'|'message';what:string;id:number}|null>(null);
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
  // The same header, tab bar and footer as the rest of SIR. NETWORK.
  const session=useSirSession();
  const pageRef=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    // The Society tabs stick just under the site header, whose height changes with the screen size.
    const page=pageRef.current, header=page?.querySelector('header');
    if(!page||!header)return;
    const measure=()=>page.style.setProperty('--site-header-h',`${Math.round(header.getBoundingClientRect().height)}px`);
    measure();
    const watch=new ResizeObserver(measure);watch.observe(header);
    return()=>watch.disconnect();
  },[Boolean(state)]);
  const [tabRowRef,tabEdges]=useOverflowEdges<HTMLDivElement>([Boolean(state),viewAs]);
  useEffect(()=>{
    // Keep the open tab in view in the sideways-scrolling tab row.
    const reduce=window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    tabRowRef.current?.querySelector('[aria-current="page"]')?.scrollIntoView({block:'nearest',inline:'nearest',behavior:reduce?'auto':'smooth'});
  },[tab,tabRowRef]);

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
  /** Society messages are direct messages, so they are reported the same way. */
  const sendReport=(reason:string)=>{
    const {type,id}=reporting!;
    return type==='message'?jsonFetch(`/api/social/messages/${id}/report`,{method:'POST',body:JSON.stringify({reason})}):jsonFetch('/api/report',{method:'POST',headers:viewHeader,body:JSON.stringify({type,id,reason})});
  };
  async function checkout(payload:Record<string,unknown>){
    if(native){setNotice(NATIVE_MEMBERSHIP_MESSAGE);return}
    if(!state?.viewer.signedIn){location.href=SIGN_IN;return}
    try{const data=await jsonFetch('/api/society/checkout',{method:'POST',body:JSON.stringify(payload)});if(data.url)location.href=data.url;}
    catch(e){setNotice(errorText(e,'Checkout unavailable.'));}
  }
  /** Membership changes on the member's own account (never View As): leave, change level, cancel, resume. */
  const act:Act=async(action,body={})=>{
    if(!state?.viewer.signedIn){location.href=SIGN_IN;return}
    const names=namesFor(state);
    try{
      const r=await jsonFetch(`/api/society/membership/${action}`,{method:'POST',body:JSON.stringify(body)});
      const rankOf=(tier:string)=>Math.max(0,TIER_BY_RANK.indexOf(tier as typeof TIER_BY_RANK[number]));
      const text:Record<string,string>={
        leave:'You have left SIR. Society.',
        cancel:`Your membership is cancelled. You keep your access until ${day(r.until)}, then it ends. You will not be charged again.`,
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

  const shell=(body:ReactNode)=><div className={styles.page} ref={pageRef}>
    <SiteHeader session={session} returnTo="/society" menuItems={SOCIETY_MENU} brandLogo={BRAND_LOGO} accountInMenu/>
    {body}
    <SiteNav active="society" session={session} returnTo="/society"/>
  </div>;
  if(loading&&!state)return shell(<main id="main" tabIndex={-1} className={styles.loading} aria-busy="true"><p role="status">Loading SIR. Society…</p></main>);
  if(!state)return shell(<main id="main" tabIndex={-1} className={styles.loading}><div className={styles.loadError}><p role="alert">{notice||'SIR. Society could not load.'}</p><button type="button" onClick={()=>{setNotice('');void load()}}>Try again</button></div></main>);

  const names=namesFor(state);
  const roomLabel=(slug:string)=>{const room=ROOMS.find(r=>r.slug===slug);return room?`${names[room.rank]} room`:slug};
  const tier=state.viewer.tier;
  const rank=state.viewer.tierRank;
  const member=state.membership;
  const tabs=state.viewer.isCreator?[...PRIMARY_TABS,['creator','Creator Studio'] as [string,string]]:PRIMARY_TABS;
  const levelName=rank>=99?'creator':names[Math.min(rank,3)];
  return shell(<>
    <main id="main" tabIndex={-1} className={styles.main}>
    {state.viewer.canViewAs&&<div className={styles.testbar} role="group" aria-label="Owner test access"><strong>OWNER TEST ACCESS</strong>{TIER_KEYS.map(t=><button key={t} className={tier===t?styles.activeTest:''} onClick={()=>selectViewAs(t)}>{t==='admin'?'Admin / Creator':t[0].toUpperCase()+t.slice(1)}</button>)}</div>}
    {notice&&<div className={styles.notice} role="status">{notice}<button onClick={()=>setNotice('')} aria-label="Dismiss">×</button></div>}

    {tab==='home'&&<SocietyHero state={state} names={names} go={go} setNotice={setNotice} onEditPage={()=>{setCreatorTab('page');go('creator')}}/>}
    <nav className={styles.tabbar} aria-label="SIR. Society"><div ref={tabRowRef} className={`${styles.tabRow} ${tabEdges.start?styles.fadeStart:''} ${tabEdges.end?styles.fadeEnd:''}`}>{tabs.map(([key,label])=><button key={key} aria-current={tab===key?'page':undefined} className={tab===key?styles.tabOn:''} onClick={()=>go(key)}>{label}</button>)}</div></nav>
    {tab==='home'&&<SocietyHome state={state} names={names} go={go} viewAs={viewAs} membership={<MembershipTab compact setNotice={setNotice} state={state} names={names} interval={billingInterval} setInterval={setBillingInterval} checkout={checkout} act={act}/>}/>}

    {tab==='posts'&&<section className={styles.section}><div className={styles.sectionHead}><h2>For your access.</h2></div><div className={styles.filters}>{['all','text','image','video','audio','poll','saved','pinned'].map(f=><button key={f} className={postFilter===f?styles.selected:''} onClick={()=>setPostFilter(f)}>{f}</button>)}<input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search posts…" aria-label="Search posts"/></div>{collectionId&&<button className={styles.back} onClick={()=>setCollectionId(null)}>← Back to all posts</button>}<div className={styles.feed}>{posts.length===0&&<p className={styles.empty}>{state.posts.length?'No posts match.':'No Society posts yet.'}</p>}{posts.map(p=>{const label=audience(names,p.minTierRank,p.membersOnly);const freeOnly=p.membersOnly&&p.minTierRank===0;return <article key={p.id} className={`${styles.post} ${p.isPinned?styles.pinned:''}`}><div className={styles.postHead}><div><b>SIR. Society</b><small>{new Date(p.created*1000).toLocaleDateString()} • {p.type.toUpperCase()}</small></div><span>{label}</span></div>{!p.unlocked&&p.hasMedia&&<LockedMedia post={p} label={freeOnly?'Society members':p.minTierRank===3?`${names[3]} only`:`${label}+`} upgrade={rank>=1} backdrop={state.society.bannerUrl||DEFAULT_BANNER} join={()=>go('membership')} buy={()=>checkout({mode:'unlock',unlockType:'post',targetId:p.id})}/>}{p.unlocked&&p.hasMedia&&(p.type==='video'?<video controls playsInline preload="metadata" aria-label={p.title} src={`/api/society/media/${p.id}${viewAs?`?viewAs=${viewAs}`:''}`}/>:p.type==='audio'?<audio controls preload="none" aria-label={p.title} src={`/api/society/media/${p.id}${viewAs?`?viewAs=${viewAs}`:''}`}/>:<img src={`/api/society/media/${p.id}${viewAs?`?viewAs=${viewAs}`:''}`} alt={p.title} loading="lazy" decoding="async"/>)}<div className={styles.postBody}><h3>{p.title}</h3><p>{p.unlocked?p.body:p.teaser||(freeOnly?'This post is for Society members.':`This post is for ${label} members and up.`)}</p>{p.poll&&<Poll post={p} onVote={optionId=>mutate(`posts/${p.id}/vote`,{optionId})}/>}</div>{p.unlocked?<><div className={styles.postActions}><button className={p.likedByMe?styles.on:''} onClick={()=>state.viewer.signedIn?mutate(`posts/${p.id}/like`,{}):location.assign(SIGN_IN)}>{p.likedByMe?'♥':'♡'} {p.likesCount}</button><button onClick={()=>setOpenComments(v=>({...v,[p.id]:!v[p.id]}))}>Comments {p.commentsCount}</button><button className={p.savedByMe?styles.on:''} onClick={()=>state.viewer.signedIn?mutate(`posts/${p.id}/save`,{}):location.assign(SIGN_IN)}>{p.savedByMe?'Saved':'Save'}</button>{state.viewer.isCreator&&<><button onClick={()=>mutate(`posts/${p.id}`,{isPinned:!p.isPinned},'PUT')}>{p.isPinned?'Unpin':'Pin'}</button><button onClick={()=>{if(confirm(`Delete “${p.title}”? This cannot be undone.`))mutate(`posts/${p.id}`,{},'DELETE')}}>Delete</button></>}</div>{openComments[p.id]&&<div className={styles.comments}>{p.comments.map(c=><div key={c.id}><b>{c.author.name}</b><span>{c.author.tierRank>=1&&names[c.author.tierRank]}</span><p>{c.body}</p>{state.viewer.signedIn&&c.author.id!==state.viewer.id&&<button type="button" className={styles.report} onClick={()=>setReporting({type:'society_comment',what:'comment',id:c.id})} aria-label={`Report comment from ${c.author.name}`}>Report</button>}</div>)}{state.viewer.signedIn?<form onSubmit={e=>{e.preventDefault();mutate(`posts/${p.id}/comments`,{body:commentDraft[p.id]||''});setCommentDraft(v=>({...v,[p.id]:''}))}}><input value={commentDraft[p.id]||''} onChange={e=>setCommentDraft(v=>({...v,[p.id]:e.target.value}))} placeholder="Write a comment…" aria-label="Write a comment"/><button>Post</button></form>:<a className={styles.inlineLink} href={SIGN_IN}>Sign in to comment</a>}</div>}</>
      :p.hasMedia?null
      :freeOnly?<div className={styles.lock}><div><b>For Society members.</b><span>{native?NATIVE_MEMBERSHIP_MESSAGE:'Join any level to read it.'}</span></div>{!native&&<div><button onClick={()=>go('membership')}>View levels</button></div>}</div>
      :<div className={styles.lock}><div><b>{label} access required.</b><span>{native?NATIVE_MEMBERSHIP_MESSAGE:p.oneTimePriceCents?'Join that level, or buy this post once.':'Join that level to open it.'}</span></div>{!native&&<div>{p.oneTimePriceCents&&<button onClick={()=>checkout({mode:'unlock',unlockType:'post',targetId:p.id})}>Buy {money(p.oneTimePriceCents)}</button>}<button onClick={()=>go('membership')}>View levels</button></div>}</div>}</article>})}</div></section>}

    {tab==='collections'&&<section className={styles.section}><div className={styles.sectionHead}><h2>Collections.</h2></div><div className={styles.collections}>{state.collections.length===0&&<p className={styles.empty}>No collections yet.</p>}{state.collections.map(c=><article key={c.id}><div><small>{names[c.minTierRank]}</small><h3>{c.title}</h3><p>{c.description}</p><span>{c.postCount} posts</span></div><div className={styles.actions}><button onClick={()=>{setCollectionId(c.id);go('posts')}}>Open Collection</button>{!native&&!c.unlocked&&c.oneTimePriceCents&&<button className={styles.outline} onClick={()=>checkout({mode:'unlock',unlockType:'collection',targetId:c.id})}>Buy {money(c.oneTimePriceCents)}</button>}</div></article>)}</div></section>}

    {tab==='community'&&<section className={styles.section}><div className={styles.sectionHead}><h2>Society discussions.</h2></div>
      {rank>=1?<form className={styles.threadForm} onSubmit={startThread}><select value={threadForm.minTierRank} onChange={e=>setThreadForm({...threadForm,minTierRank:Number(e.target.value)})} aria-label="Room">{ROOMS.filter(r=>r.rank<=rank).map(r=><option key={r.rank} value={r.rank}>{roomLabel(r.slug)}</option>)}</select><input value={threadForm.title} onChange={e=>setThreadForm({...threadForm,title:e.target.value})} placeholder="Discussion title" aria-label="Discussion title" maxLength={180} required/><textarea value={threadForm.body} onChange={e=>setThreadForm({...threadForm,body:e.target.value})} placeholder="Start the conversation…" aria-label="Discussion" maxLength={8000} required/><button>Start discussion</button></form>
        :<div className={`${styles.lock} ${styles.lockCard}`}><div><b>Society rooms are for paid members.</b><span>{native?NATIVE_MEMBERSHIP_MESSAGE:`Join as ${names[1]} or higher to read and start discussions.`}</span></div>{!native&&<div><button onClick={()=>go('membership')}>View levels</button></div>}</div>}
      <div className={styles.threads}>{rank>=1&&state.threads.length===0&&<p className={styles.empty}>No discussions yet. Start the first one.</p>}{state.threads.map(t=><article key={t.id}><button className={styles.threadBtn} onClick={()=>setOpenThread(openThread===t.id?null:t.id)} aria-expanded={openThread===t.id}><div><small>{roomLabel(t.channelSlug)} • {t.author.name}</small><h3>{t.title}</h3><p>{t.body}</p></div><span>{t.replies.length} replies</span></button>{openThread===t.id&&<div className={styles.threadOpen}>{state.viewer.signedIn&&t.author.id!==state.viewer.id&&<button type="button" className={styles.report} onClick={()=>setReporting({type:'society_thread',what:'discussion',id:t.id})} aria-label={`Report discussion from ${t.author.name}`}>Report discussion</button>}{t.replies.map(r=><div key={r.id}><b>{r.author.name}</b><p>{r.body}</p>{state.viewer.signedIn&&r.author.id!==state.viewer.id&&<button type="button" className={styles.report} onClick={()=>setReporting({type:'society_reply',what:'reply',id:r.id})} aria-label={`Report reply from ${r.author.name}`}>Report</button>}</div>)}<form onSubmit={e=>{e.preventDefault();mutate(`threads/${t.id}/replies`,{body:replyDraft});setReplyDraft('')}}><input value={replyDraft} onChange={e=>setReplyDraft(e.target.value)} placeholder="Reply…" aria-label="Reply"/><button>Reply</button></form></div>}</article>)}</div></section>}

    {tab==='live'&&<section className={styles.section}><div className={styles.live}><p className={styles.kicker}>SIR. LIVE / SOCIETY</p><h2>{state.live.isLive?'Society Live is on.':'No Society stream is live.'}</h2><p>{state.live.isLive?(state.live.allowed?`Your ${levelName} access can enter now.`:`Requires ${names[state.live.minTierRank]} or higher.${native?` ${NATIVE_MEMBERSHIP_MESSAGE}`:''}`):'Open the Live Hub for upcoming broadcasts and replays.'}</p>{!(native&&state.live.isLive&&!state.live.allowed)&&<button className={styles.pink} onClick={async()=>{if(state.live.isLive&&!state.live.allowed){go('membership');return}try{const d=await jsonFetch('/api/society/live/access',{method:'POST',headers:viewHeader,body:'{}'});location.href=d.url}catch(e){setNotice(errorText(e,'Live access denied.'))}}}>{state.live.isLive&&state.live.allowed?'JOIN LIVE':state.live.isLive?'VIEW REQUIRED ACCESS':'OPEN LIVE HUB'}</button>}{state.viewer.isCreator&&<div className={styles.creatorLive}><label>Minimum access<select value={state.live.minTierRank} onChange={e=>mutate('live',{minTierRank:Number(e.target.value)},'PUT')}>{[0,1,2,3].map(r=><option key={r} value={r}>{r===0?'Public':r===3?`${names[3]} only`:`${names[r]}+`}</option>)}</select></label></div>}</div></section>}

    {tab==='benefits'&&<section className={styles.section}><div className={styles.sectionHead}><h2>What your access includes.</h2><p>{rank>=99?'As the creator you see every level.':rank>=1?`You're ${names[rank]}. Higher levels include everything below them.`:native?NATIVE_MEMBERSHIP_MESSAGE:'Pick a level for member posts, rooms, Live and direct creator access.'}</p></div>
      <div className={styles.benefits}>{state.memberBenefits.map(b=><article key={b.rank} className={`${tierClass(b.rank)} ${b.included?styles.included:''}`}><p>{b.included?'Included':'Not included yet'}</p><h3>{b.title}</h3><ul>{b.items.map(item=><li key={item}>{item}</li>)}</ul>{!native&&!b.included&&<button onClick={()=>go('membership')}>{rank>=1?'Upgrade':'Join'} to {b.title}</button>}</article>)}</div>
      <div className={styles.perks}><h3>Your perks</h3>{state.perks.length?state.perks.map(p=><div key={p.id}><span>{p.label}</span><b>{PERK_STATUS[p.status]||p.status}</b>{p.dueAt&&p.status!=='completed'?<small>Expected by {new Date(p.dueAt*1000).toLocaleDateString()}</small>:<small/>}</div>):<p className={styles.empty}>{rank>=2&&rank<99?'Your welcome perk appears here as soon as it is being prepared.':`${names[2]} and ${names[3]} members receive a digital drop or welcome pack, tracked here.`}</p>}</div>
    </section>}

    {tab==='membership'&&<MembershipTab setNotice={setNotice} state={state} names={names} interval={billingInterval} setInterval={setBillingInterval} checkout={checkout} act={act}/>}

    {tab==='messages'&&<section className={styles.section}><div className={styles.sectionHead}><h2>{state.viewer.isOwner?(thread?`With ${thread.peerName}.`:'Member messages.'):'Message the creator.'}</h2>{state.viewer.isOwner&&thread&&<button className={styles.back} onClick={openMessages}>← All conversations</button>}</div>
      {!state.viewer.signedIn?<a className={styles.ctaLink} href={SIGN_IN}>Sign in to message the creator</a>
      :state.viewer.isOwner&&!thread?<div className={styles.inbox}>{inbox===null?<p className={styles.empty}>Loading…</p>:inbox.length?inbox.map(c=><button key={c.peer.id} onClick={()=>openConversation(c.peer.id)}><b>{c.peer.name}{c.unread>0&&<i>{c.unread} new</i>}</b><small>@{c.peer.handle} • {c.peer.active&&c.peer.tierRank>=1?names[c.peer.tierRank]:'Former member'}</small><span>{c.last?`${c.last.fromMember?'':'You: '}${c.last.body}`:''}</span></button>):<p className={styles.empty}>No member messages yet. Members message you from their Messages tab, and creator updates and welcome notes you send appear here.</p>}</div>
      :thread===null?<p className={styles.empty}>Loading…</p>
      :<div className={styles.dm}><div>{thread.items.length===0&&<p className={styles.empty}>{thread.canSend?'No messages yet. Say hello.':'Creator updates appear here.'}</p>}{thread.items.map(m=><p key={m.id} className={m.sender===state.viewer.id?styles.mine:''}><b>{m.sender===state.viewer.id?'You':thread.peerName}</b>{m.body}{m.sender!==state.viewer.id&&<button type="button" className={styles.report} onClick={()=>setReporting({type:'message',what:'message',id:m.id})} aria-label={`Report message from ${thread.peerName}`}>Report</button>}</p>)}</div>{thread.canSend?<form onSubmit={sendMessage}><input value={dmBody} onChange={e=>setDmBody(e.target.value)} placeholder="Write a private message…" aria-label="Message" maxLength={4000}/><button>Send</button></form>:<div className={styles.lock}><div><b>Messaging the creator is a {names[1]} benefit.</b><span>{native?NATIVE_MEMBERSHIP_MESSAGE:'Join any paid level to send private messages.'}</span></div>{!native&&<div><button onClick={()=>go('membership')}>View levels</button></div>}</div>}</div>}
    </section>}

    {tab==='notifications'&&<section className={styles.section}><div className={styles.sectionHead}><h2>Your updates.</h2></div>{!state.viewer.signedIn?<a className={styles.ctaLink} href={SIGN_IN}>Sign in to see notifications</a>:<div className={styles.notifications}>{notices.length===0&&<p className={styles.empty}>No notifications yet.</p>}{notices.map(n=><article key={n.id}><b>{n.actor?.name||'SIR. Society'}</b><p>{NOTICE_TEXT[n.kind]||n.kind.replace(/_/g,' ')}</p><small>{new Date(Number(n.created)*1000).toLocaleString()}</small></article>)}</div>}</section>}

    {tab==='creator'&&state.viewer.isCreator&&<CreatorStudio state={state} names={names} creatorTab={creatorTab} setCreatorTab={setCreatorTab} viewHeader={viewHeader} reload={()=>load()} setNotice={setNotice} onMessage={id=>{setTab('messages');openConversation(id);window.scrollTo({top:0})}}/>}
    <SiteFooter className={styles.footer}/>
    </main>
    {reporting&&<ReportDialog what={reporting.what} send={sendReport} onClose={()=>setReporting(null)}/>}
  </>);
}

function Poll({post,onVote}:{post:Post;onVote:(id:number)=>void}){
  const total=post.poll?.options.reduce((n,o)=>n+o.votes,0)||0;return <div className={styles.poll}>{post.poll?.options.map(o=>{const pct=total?Math.round(o.votes/total*100):0;return <button key={o.id} disabled={post.poll?.myVote!=null} className={post.poll?.myVote===o.id?styles.voted:''} onClick={()=>onVote(o.id)}><i style={{width:`${post.poll?.myVote!=null?pct:0}%`}}/><span>{o.label}</span>{post.poll?.myVote!=null&&<b>{pct}%</b>}</button>})}</div>
}

/**
 * Joining, changing level and cancelling, as on Patreon. Upgrades start now with a prorated charge; downgrades start on
 * the next billing date; a cancelled membership keeps its access to the end of the paid period, then ends.
 */
/** Each level's mark: a crown, a diamond and a laurel. */
function TierIcon({rank}:{rank:number}){
  if(rank<=1)return <Crown fill="currentColor" aria-hidden="true"/>;
  if(rank===2)return <Gem aria-hidden="true"/>;
  // Five leaves up each side of an open stem; the right half mirrors the left.
  const half=<><path d="M11 21.500C5.500 19.800 2.800 15.500 3.400 9" fill="none" stroke="currentColor" strokeWidth="1"/><path d="M4 8.800C2.600 6.600 3 4 5 2.200c1.300 2.400.9 4.900-1 6.600Z"/><path d="M3.500 12.200C1.300 11 .3 8.900.7 6.300c2.300 1.100 3.300 3.200 2.800 5.900Z"/><path d="M3.900 11.800c.3-2.500 1.800-4.100 4.200-4.500-.1 2.500-1.600 4.200-4.200 4.500Z"/><path d="M4.500 16C2 15.600.4 14 .1 11.400c2.500.4 4.200 2 4.400 4.600Z"/><path d="M4.900 15.300c.9-2.300 2.700-3.500 5.100-3.200-.7 2.400-2.500 3.600-5.100 3.200Z"/><path d="M7 19.200c-2.500.5-4.500-.4-5.700-2.600 2.500-.5 4.500.4 5.700 2.600Z"/><path d="M7.200 18.300c1.400-1.900 3.300-2.500 5.400-1.500-1.300 1.900-3.300 2.500-5.400 1.500Z"/></>;
  return <svg viewBox="0 0 28 24" fill="currentColor" aria-hidden="true">{half}<g transform="matrix(-1 0 0 1 28 0)">{half}</g></svg>;
}

/** `compact` is the front page's version: the levels alone, for people who have not joined one. */
function MembershipTab({state,names,interval:chosenInterval,setInterval,checkout,act,setNotice,compact=false}:{compact?:boolean;setNotice:(v:string)=>void;state:State;names:Names;interval:'monthly'|'annual';setInterval:(v:'monthly'|'annual')=>void;checkout:(p:Record<string,unknown>)=>void;act:Act}){
  const native=useNativeAppShell();
  const m=state.membership;
  const paid=m?.kind==='paid'?m:null;
  const signedIn=state.viewer.signedIn;
  const anyAnnual=state.tiers.some(t=>t.annualCents!=null);
  // With no annual Stripe prices the Society is monthly-only: no Monthly/Annual toggle, and every price and button is monthly.
  const interval=anyAnnual?chosenInterval:'monthly';
  const savings=Math.max(0,...state.tiers.map(t=>t.annualCents&&t.amountCents?Math.round((1-t.annualCents/(t.amountCents*12))*100):0));
  const amountFor=(t:TierInfo,iv:string)=>native?null:iv==='annual'?t.annualCents:t.amountCents;
  const current=paid?state.tiers.find(t=>t.tierRank===paid.tierRank):undefined;
  const scheduled=paid?.scheduledRank!=null?state.tiers.find(t=>t.tierRank===paid.scheduledRank):undefined;
  const end=day(paid?.currentPeriodEnd);
  const portal=()=>checkout({mode:'portal'});
  async function copyRss(){
    if(!paid)return;
    try{await navigator.clipboard.writeText(`${location.origin}/api/society/rss/${paid.rssToken}`);setNotice('Private RSS link copied.')}
    catch{setNotice('Your browser blocked copying. Select the link and copy it yourself.')}
  }

  function statusLine(){
    if(!paid||!current)return '';
    const per=paid.billingInterval==='annual'?'year':'month';
    if(paid.status==='past_due'&&native)return `Your last payment was declined. You keep your access meanwhile. ${NATIVE_MEMBERSHIP_MESSAGE}`;
    if(paid.status==='past_due')return 'Your last payment was declined. Stripe is retrying it, and you keep your access meanwhile. Update your payment method so your membership continues.';
    if(paid.cancelAtPeriodEnd)return `Cancelled. You keep ${current.title} until ${end}, then it ends. You will not be charged again.`;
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
    if(!signedIn)return {label:'Join',hint:'',run:()=>location.assign(SIGN_IN)};
    if(!state.checkoutReady)return {label:'Opening soon',hint:''};
    if(cost==null)return {label:'Monthly only',hint:`${t.title} has no annual price yet.`};
    return {label:'Join',hint:'',run:()=>checkout({mode:'subscription',tier:TIER_BY_RANK[t.tierRank],interval})};
  }

  return <section className={compact?undefined:styles.section}>
    <div className={styles.sectionHead}><h2>{native?(paid?'Your membership':'Membership levels'):compact?'Choose your membership':paid?'Your membership':'Join SIR. Society'}</h2>
      {native&&<p>{NATIVE_MEMBERSHIP_MESSAGE}</p>}
      {!native&&anyAnnual&&<div className={styles.billingToggle}><button className={interval==='monthly'?styles.selected:''} onClick={()=>setInterval('monthly')}>Monthly</button><button className={interval==='annual'?styles.selected:''} onClick={()=>setInterval('annual')}>Annual{savings>0?` • save ${savings}%`:''}</button></div>}
    </div>

    {!native&&!compact&&!state.checkoutReady&&<div className={`${styles.billingPanel} ${styles.warn}`}><p>{state.viewer.isCreator?'Paid checkout is closed: the Stripe key or the monthly Stripe price IDs are not set up for this site yet. Creator Studio → Payments setup shows what to fix.':'Memberships are opening soon.'}</p></div>}

    {paid&&current&&<div className={styles.billingPanel}>
      <p className={styles.kicker}>{paid.billingInterval==='annual'?'Annual':'Monthly'} membership</p>
      <h3>{current.title}</h3>
      <p className={`${styles.statusLine} ${paid.status==='past_due'?styles.warnText:''}`}>{statusLine()}</p>
      <div className={styles.actions}>
        {!native&&paid.status==='past_due'&&<button onClick={portal}>Update payment method</button>}
        {paid.cancelAtPeriodEnd
          ?!native&&<button onClick={()=>act('resume')}>Keep my membership</button>
          :<button className={styles.outline} onClick={()=>{if(confirm(`Cancel your ${current.title} membership? You keep your access until ${end}, then it ends. You will not be charged again.`))act('cancel')}}>Cancel membership</button>}
        {!native&&<button className={styles.outline} onClick={portal}>Payment method & receipts</button>}
      </div>
      {paid.rssToken&&<div className={styles.spaced}><small>Private audio RSS for podcast apps</small><code>{`${location.origin}/api/society/rss/${paid.rssToken}`}</code><button type="button" className={styles.copyRss} onClick={copyRss}>Copy RSS link</button></div>}
    </div>}

    {paid&&<h3 className={styles.gridTitle}>{native?'Membership levels':'Change your level'}</h3>}
    <div className={`${styles.tiers} ${native?styles.levelsOnly:''}`}>
      {state.tiers.map(t=>{
        const cost=amountFor(t,interval);
        const choice=paid?change(t):join(t);
        return <article key={t.id}>
          <span className={styles.tierIcon}><TierIcon rank={t.tierRank}/></span>
          <div className={styles.tierText}>
            <h3>{compact?t.title.replace(/ Socialite$/,''):t.title}</h3>
            <p>{interval==='annual'&&cost!=null?`Billed ${money(cost)} once a year. `:''}{t.description}</p>
            {!native&&choice.hint&&<small>{choice.hint}</small>}
          </div>
          {!native&&<><strong className={styles.tierPrice}>{cost==null?'—':price(interval==='annual'?Math.round(cost/12):cost)}<small> / mo</small></strong>
          <button disabled={!choice.run} onClick={choice.run} aria-label={`${choice.label}: ${t.title}`}>{choice.label}</button></>}
        </article>;
      })}
    </div>

    {!native&&!compact&&signedIn&&<div className={styles.invoiceTable}><h3>Payments</h3>{state.invoices.length===0&&<p className={styles.empty}>No payments yet.</p>}{state.invoices.map(i=><div key={i.id}><span>{new Date(i.created*1000).toLocaleDateString()} • {i.description}</span><b>{money(i.amountPaidCents)}</b>{i.hostedInvoiceUrl?<a href={i.hostedInvoiceUrl}>Receipt</a>:<span/>}</div>)}</div>}
  </section>;
}

type CreatorTab='page'|'publish'|'posts'|'members'|'tiers'|'collections'|'benefits'|'messages'|'live';
const CREATOR_TABS:[CreatorTab,string][]=[['page','Front page'],['publish','Publish'],['posts','Posts'],['members','Members'],['tiers','Levels'],['collections','Collections'],['benefits','Perks'],['messages','Creator updates'],['live','Live']];
const MAX_UPLOAD=4*1024*1024;
const COMPRESS_OVER=3.5*1024*1024;
const MAX_IMAGE_EDGE=1920;

/** Shrinks a large photo to a JPEG that fits the upload limit. A GIF is left alone (a canvas would keep only its first
    frame), and so is a picture this browser cannot read; the size check after this still applies to both. */
async function shrinkImage(file:File):Promise<File>{
  if(!file.type.startsWith('image/')||file.type==='image/gif'||file.size<=COMPRESS_OVER)return file;
  try{
    const bitmap=await createImageBitmap(file); // Applies the phone's rotation.
    const scale=Math.min(1,MAX_IMAGE_EDGE/Math.max(bitmap.width,bitmap.height));
    const canvas=document.createElement('canvas');
    canvas.width=Math.max(1,Math.round(bitmap.width*scale));canvas.height=Math.max(1,Math.round(bitmap.height*scale));
    const ctx=canvas.getContext('2d');
    if(!ctx){bitmap.close();return file}
    ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height); // JPEG has no transparency.
    ctx.imageSmoothingQuality='high';ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);bitmap.close();
    const blob=await new Promise<Blob|null>(done=>canvas.toBlob(done,'image/jpeg',.9));
    return blob&&blob.size<file.size?new File([blob],`${file.name.replace(/\.[^.]+$/,'')||'photo'}.jpg`,{type:'image/jpeg'}):file;
  }catch{return file}
}

function CreatorStudio({state,names,creatorTab,setCreatorTab,viewHeader,reload,setNotice,onMessage}:{state:State;names:Names;creatorTab:CreatorTab;setCreatorTab:(v:CreatorTab)=>void;viewHeader:Record<string,string>;reload:()=>void;setNotice:(v:string)=>void;onMessage:(id:number)=>void}){
  const [form,setForm]=useState({title:'',type:'text',teaser:'',body:'',audience:'1',collectionId:'',oneTimePrice:'',pollOptions:'Option 1\nOption 2',scheduledFor:''});
  const [file,setFile]=useState<File|null>(null);const [mass,setMass]=useState({audience:'socialite',body:''});
  const [collection,setCollection]=useState({title:'',description:'',minTierRank:1,oneTimePrice:''});
  const [editing,setEditing]=useState<number|null>(null);
  async function request(path:string,body:unknown,method='POST'){const r=await jsonFetch(`/api/society/${path}`,{method,headers:viewHeader,body:JSON.stringify(body)});reload();return r}
  async function attempt(work:()=>Promise<void>,fallback:string){try{await work()}catch(e){setNotice(errorText(e,fallback))}}
  async function publish(e:FormEvent){e.preventDefault();await attempt(async()=>{
    // Vercel accepts request bodies up to 4.5 MB, so large photos are shrunk first and other larger files are refused.
    const upload=file?await shrinkImage(file):null;
    if(upload&&upload.size>MAX_UPLOAD){setNotice('Media must be 4 MB or smaller.');return}
    let mediaId:null|string=null;
    if(upload){const fd=new FormData();fd.append('file',upload);const media=await jsonFetch('/api/society/media',{method:'POST',headers:viewHeader,body:fd});mediaId=media.id}
    const {audience:who,...post}=form;
    await request('posts',{...post,minTierRank:who==='public'?0:Number(who),collectionId:form.collectionId?Number(form.collectionId):null,oneTimePriceCents:form.oneTimePrice?Math.round(Number(form.oneTimePrice)*100):null,pollOptions:form.type==='poll'?form.pollOptions.split('\n').filter(Boolean):[],scheduledFor:form.scheduledFor?Math.floor(new Date(form.scheduledFor).getTime()/1000):undefined,mediaId});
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
  const levelOptions=<>{[0,1,2,3].map(r=><option key={r} value={r}>{r===0?'Public (everyone)':r===3?`${names[3]} only`:`${names[r]}+`}</option>)}</>;
  return <section className={styles.section}><div className={styles.sectionHead}><h2>Run SIR. Society.</h2></div>
    {state.paymentsSetup&&<PaymentsSetup checks={state.paymentsSetup} ready={state.checkoutReady} names={names}/>}
    <div className={styles.creatorTabs}>{CREATOR_TABS.map(([t,label])=><button key={t} className={creatorTab===t?styles.selected:''} onClick={()=>setCreatorTab(t)}>{label}</button>)}</div>
    {creatorTab==='page'&&<PageEditor society={state.society} viewHeader={viewHeader} save={async body=>{await request('page',body,'PUT')}} setNotice={setNotice}/>}
    {creatorTab==='publish'&&<form className={styles.creatorForm} onSubmit={publish}><input placeholder="Post title" aria-label="Post title" value={form.title} onChange={e=>setForm({...form,title:e.target.value})} required/><select aria-label="Post type" value={form.type} onChange={e=>setForm({...form,type:e.target.value})}><option>text</option><option>image</option><option>video</option><option>audio</option><option>poll</option></select><select aria-label="Who can open it" value={form.audience} onChange={e=>setForm({...form,audience:e.target.value})}><option value="public">Public (everyone)</option>{[1,2,3].map(r=><option key={r} value={r}>{r===3?`${names[3]} only`:`${names[r]}+`}</option>)}</select><select aria-label="Collection" value={form.collectionId} onChange={e=>setForm({...form,collectionId:e.target.value})}><option value="">No collection</option>{state.collections.map(c=><option key={c.id} value={c.id}>{c.title}</option>)}</select><input placeholder="Public teaser" aria-label="Public teaser" value={form.teaser} onChange={e=>setForm({...form,teaser:e.target.value})}/><textarea placeholder="Members-only content" aria-label="Members-only content" value={form.body} onChange={e=>setForm({...form,body:e.target.value})} required/>{form.type==='poll'&&<textarea aria-label="Poll options, one per line" value={form.pollOptions} onChange={e=>setForm({...form,pollOptions:e.target.value})}/>}<input type="file" aria-label="Media (large photos are resized; other files up to 4 MB)" accept="image/*,video/*,audio/*" onChange={e=>setFile(e.target.files?.[0]||null)}/><input type="number" min="1" step=".01" placeholder="One-time unlock price (optional)" aria-label="One-time unlock price" value={form.oneTimePrice} onChange={e=>setForm({...form,oneTimePrice:e.target.value})}/><input type="datetime-local" aria-label="Schedule for later (optional)" value={form.scheduledFor} onChange={e=>setForm({...form,scheduledFor:e.target.value})}/><button>{form.scheduledFor?'Schedule post':'Publish to Society'}</button></form>}
    {creatorTab==='posts'&&<div className={styles.manage}>{state.posts.length===0&&<p className={styles.empty}>No posts yet.</p>}{state.posts.map(p=><div key={p.id}><span>{p.isPinned?'Pinned • ':''}{p.title} • {audience(names,p.minTierRank,p.membersOnly)}</span><div><button onClick={()=>attempt(()=>request(`posts/${p.id}`,{isPinned:!p.isPinned},'PUT'),'Update failed.')}>{p.isPinned?'Unpin':'Pin'}</button><button onClick={()=>{if(confirm(`Delete “${p.title}”? This cannot be undone.`))attempt(()=>request(`posts/${p.id}`,{},'DELETE'),'Delete failed.')}}>Delete</button></div></div>)}</div>}
    {creatorTab==='members'&&<MembersPanel state={state} names={names} onMessage={onMessage} setNotice={setNotice}/>}
    {creatorTab==='tiers'&&<div className={styles.tierEditors}><p className={styles.hint}>Names, descriptions, benefits and welcome notes show on the Society right away. Each level’s welcome note is sent from your account when someone joins it or moves up to it. Prices come from Stripe.</p>{state.tiers.map(t=><TierEditor key={t.id} tier={t} save={body=>attempt(async()=>{await request(`tiers/${t.id}`,body,'PUT');setNotice(`${body.title} saved.`)},'Level could not be saved.')}/>)}</div>}
    {creatorTab==='collections'&&<><form className={styles.creatorForm} onSubmit={createCollection}><input placeholder="Collection title" aria-label="Collection title" value={collection.title} onChange={e=>setCollection({...collection,title:e.target.value})} maxLength={120} required/><select aria-label="Who can open it" value={collection.minTierRank} onChange={e=>setCollection({...collection,minTierRank:Number(e.target.value)})}>{levelOptions}</select><input placeholder="Description" aria-label="Description" value={collection.description} onChange={e=>setCollection({...collection,description:e.target.value})} maxLength={500} required/><input type="number" min="1" step=".01" placeholder="One-time unlock price (optional)" aria-label="One-time unlock price" value={collection.oneTimePrice} onChange={e=>setCollection({...collection,oneTimePrice:e.target.value})}/><button>Create collection</button></form>
      <div className={`${styles.manage} ${styles.spaced}`}>{state.collections.length===0&&<p className={styles.empty}>No collections yet.</p>}{state.collections.map(c=>editing===c.id
        ?<CollectionEditor key={c.id} collection={c} levelOptions={levelOptions} cancel={()=>setEditing(null)} save={body=>attempt(async()=>{await request(`collections/${c.id}`,body,'PUT');setEditing(null);setNotice(`Collection “${body.title}” saved.`)},'Collection could not be saved.')}/>
        :<div key={c.id}><span>{c.title} • {names[c.minTierRank]} • {c.postCount} posts{c.oneTimePriceCents?` • ${money(c.oneTimePriceCents)} to unlock`:''}</span><div><button onClick={()=>setEditing(c.id)}>Edit</button><button onClick={()=>{if(confirm(`Delete the “${c.title}” collection? Its posts stay in the feed.`))attempt(async()=>{await request(`collections/${c.id}`,{},'DELETE');setNotice(`Collection “${c.title}” deleted.`)},'Collection could not be deleted.')}}>Delete</button></div></div>)}</div></>}
    {creatorTab==='benefits'&&<div className={styles.manage}>{state.benefits.length===0&&<p className={styles.empty}>No member perks to fulfil yet. {names[2]} and {names[3]} sign-ups add them here.</p>}{state.benefits.map(b=><div key={b.id}><span>{b.member.name} • {b.benefitLabel} • {PERK_STATUS[b.status]||b.status}</span>{b.status!=='completed'&&<button onClick={()=>attempt(()=>request(`benefits/${b.id}/advance`,{}),'Update failed.')}>Advance</button>}</div>)}</div>}
    {creatorTab==='messages'&&<div className={styles.mass}><p className={styles.hint}>A creator update goes to every paid member in the audience, from your account. To reach everyone, publish a Public post. One-to-one conversations are in the Messages tab.</p><select aria-label="Audience" value={mass.audience} onChange={e=>setMass({...mass,audience:e.target.value})}><option value="socialite">{names[1]}+ (all members)</option><option value="premier">{names[2]}+</option><option value="founder">{names[3]} only</option></select><textarea aria-label="Update" value={mass.body} onChange={e=>setMass({...mass,body:e.target.value})} placeholder="Message members…"/><button onClick={sendMass}>Send update</button></div>}
    {creatorTab==='live'&&<div className={styles.liveAdmin}><p>Who can enter Society Live: {state.live.minTierRank===0?'Public':names[state.live.minTierRank]}</p>{[0,1,2,3].map(r=><button key={r} className={state.live.minTierRank===r?styles.selectedFill:''} onClick={()=>attempt(()=>request('live',{minTierRank:r},'PUT'),'Update failed.')}>{r===0?'Public':names[r]}</button>)}</div>}
  </section>
}

const SETUP_STATE:Record<PaymentsCheck['state'],string>={ok:'Works',problem:'Needs a fix',optional:'Optional'};

/** Creator Studio's payments check: each Stripe setting, whether it works, and what to fix. Setting names and reasons only, never values. */
function PaymentsSetup({checks,ready,names}:{checks:PaymentsCheck[];ready:boolean;names:Names}){
  const problems=checks.filter(c=>c.state==='problem').length;
  const label=(c:PaymentsCheck)=>c.kind==='key'?'Stripe secret key':c.kind==='webhook'?'Webhook signing secret':c.rank?`${names[c.rank]} ${c.interval==='annual'?'annual':'monthly'} price`:'Annual prices';
  return <details className={`${styles.setup} ${problems?styles.warn:''}`} open={problems>0}>
    <summary>Payments setup<small>{ready?'Checkout is open.':'Checkout is closed.'} {problems?`${problems} setting${problems===1?' needs':'s need'} a fix.`:'Every setting works.'}</small></summary>
    <ul>{checks.map(c=><li key={c.setting}>
      <span><b>{label(c)}</b><code>{c.setting}</code></span>
      <span><strong className={c.state==='ok'?styles.setupOk:c.state==='problem'?styles.setupProblem:styles.setupOptional}>{SETUP_STATE[c.state]}</strong>{c.message}</span>
    </li>)}</ul>
    <small className={styles.setupNote}>These settings are in Vercel → Settings → Environment Variables. After changing one, redeploy so the site uses it.</small>
  </details>;
}

const MEMBER_FILTERS:[string,string][]=[['current','Current'],['paid','Paid'],['cancelling','Cancelling'],['downgrading','Downgrading'],['declined','Payment declined'],['former','Former']];

type MemberName = {id:number;name:string;kind:'paid'|'free';tierRank:number};

/** The creator and staff see names and levels. The server sends billing details to the Platform Administrator alone. */
function MembersPanel(props:{state:State;names:Names;onMessage:(id:number)=>void;setNotice:(v:string)=>void}){
  const {names,onMessage,setNotice}=props;
  const [data,setData]=useState<{platform:PlatformStatus;items:unknown[]}|null>(null);
  useEffect(()=>{jsonFetch('/api/society/members').then(d=>setData({platform:d.platform,items:d.items||[]})).catch(e=>{setData({platform:'none',items:[]});setNotice(errorText(e,'Members could not load.'))})},[]);
  if(!data)return <p className={styles.empty}>Loading members…</p>;
  if(data.platform==='verified')return <MemberBilling {...props} items={data.items as MemberRow[]}/>;
  const items=data.items as MemberName[];
  return <div>
    <PlatformLock className={styles.hint} status={data.platform} what="Billing details and the export" next="/society"/>
    <div className={styles.memberStats}><div><b>{items.length}</b><span>Members</span></div></div>
    <div className={styles.memberTable}>{items.length===0&&<p className={styles.empty}>No members here yet.</p>}{items.map(m=><div key={m.id}><span><b>{m.name}</b></span><span>{m.kind==='paid'?names[m.tierRank]:'Free'}</span><button onClick={()=>onMessage(m.id)}>Message</button></div>)}</div>
  </div>;
}

/** Patreon's audience page: who belongs, at what level, their billing state and what they have paid. */
function MemberBilling({items,state,names,onMessage,setNotice}:{items:MemberRow[];state:State;names:Names;onMessage:(id:number)=>void;setNotice:(v:string)=>void}){
  const [filter,setFilter]=useState('current');
  const inFilter=(list:MemberRow[])=>list.filter(m=>filter==='current'?m.kind!=='none':filter==='paid'?m.kind==='paid':m.state===filter);
  const shown=inFilter(items);
  const paidMembers=items.filter(m=>m.kind==='paid');
  const monthly=paidMembers.reduce((sum,m)=>{const t=state.tiers.find(x=>x.tierRank===m.tierRank);if(!t)return sum;return sum+(m.billingInterval==='annual'&&t.annualCents!=null?Math.round(t.annualCents/12):t.amountCents)},0);
  const level=(m:MemberRow)=>m.kind==='paid'?`${names[m.tierRank]}${m.billingInterval==='annual'?' (annual)':''}`:m.kind==='free'?'Free':'—';
  const status=(m:MemberRow)=>({active:m.currentPeriodEnd?`Renews ${day(m.currentPeriodEnd)}`:'Active',cancelling:`Ends ${day(m.currentPeriodEnd)}`,downgrading:`To ${m.scheduledRank!=null?names[m.scheduledRank]:''} on ${day(m.scheduledAt)}`,declined:'Payment declined, retrying',free:'Free member',former:'Former member'}[m.state]);
  async function exportCsv(){
    // The server hands over the rows for a file, and logs it.
    let rowsOut:MemberRow[];
    try{rowsOut=inFilter((await jsonFetch('/api/platform/exports',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({kind:'society_members'})})).items)}catch(e){setNotice(errorText(e,'The export did not work.'));return}
    // A leading = + - @ would run as a formula in a spreadsheet; prefix it so names stay text.
    const cell=(v:string)=>{const safe=/^[=+\-@]/.test(v)?`'${v}`:v;return /[",\n]/.test(safe)?`"${safe.replace(/"/g,'""')}"`:safe};
    const rows=[['Name','Handle','Level','Status','Joined','Lifetime paid (USD)'],...rowsOut.map(m=>[m.name,`@${m.handle}`,level(m),status(m),new Date(m.joined*1000).toISOString().slice(0,10),(m.lifetimeCents/100).toFixed(2)])];
    const url=URL.createObjectURL(new Blob([rows.map(r=>r.map(cell).join(',')).join('\n')],{type:'text/csv'}));
    const a=document.createElement('a');a.href=url;a.download=`sir-society-members-${new Date().toISOString().slice(0,10)}.csv`;a.click();URL.revokeObjectURL(url);
  }
  return <div>
    <div className={styles.memberStats}><div><b>{paidMembers.length}</b><span>Paid members</span></div><div><b>{money(monthly)}</b><span>Monthly membership income</span></div></div>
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
    <h3>{`Level ${tier.tierRank}`}<small>{`${money(tier.amountCents)} a month${tier.annualCents!=null?` or ${money(tier.annualCents)} a year`:''}, set in Stripe`}</small></h3>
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

const LINK_NAMES:[RegExp,string][]=[[/(^|\.)(youtube\.com|youtu\.be)$/,'YouTube'],[/(^|\.)instagram\.com$/,'Instagram'],[/(^|\.)(x|twitter)\.com$/,'X'],[/(^|\.)tiktok\.com$/,'TikTok'],[/(^|\.)facebook\.com$/,'Facebook'],[/(^|\.)threads\.(net|com)$/,'Threads'],[/(^|\.)spotify\.com$/,'Spotify'],[/(^|\.)linkedin\.com$/,'LinkedIn'],[/(^|\.)twitch\.tv$/,'Twitch'],[/(^|\.)sirwilliamnetwork\.live$/,'SIR. NETWORK']];
function linkLabel(url:string){try{const host=new URL(url).hostname.replace(/^www\./,'');return LINK_NAMES.find(([pattern])=>pattern.test(host))?.[1]||host}catch{return url}}
const TYPE_LABEL:Record<string,string>={text:'Post',image:'Photo',video:'Video',audio:'Audio',poll:'Poll'};
const TYPE_GLYPH:Record<string,string>={text:'✦',image:'◧',video:'▶',audio:'♪',poll:'▤'};
function shortDate(ts:number){return new Date(ts*1000).toLocaleDateString(undefined,{month:'short',day:'numeric',year:'numeric'})}
function LockIcon(){return <svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true"><path fill="currentColor" d="M7 10V7a5 5 0 0 1 10 0v3h1a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1h1Zm2 0h6V7a3 3 0 0 0-6 0v3Z"/></svg>}
function ShareIcon(){return <svg viewBox="0 0 24 24" width="19" height="19" aria-hidden="true"><path fill="currentColor" d="M18 2a4 4 0 1 1-3.1 6.53l-5.98 3a4.05 4.05 0 0 1 0 .94l5.98 3A4 4 0 1 1 14 18c0-.16 0-.32.03-.47l-5.98-3a4 4 0 1 1 0-5.06l5.98-3A4 4 0 0 1 18 2Z"/></svg>}

/** Stands in for a locked post's photo, video or audio. The backdrop is the Society's own banner, blurred: the real file is
    never sent to someone who cannot open the post. */
function LockedMedia({post,label,upgrade,backdrop,join,buy}:{post:Post;label:string;upgrade:boolean;backdrop:string;join:()=>void;buy:()=>void}){
  const native=useNativeAppShell();
  return <div className={styles.lockedMediaPreview}>
    <span className={styles.lockedBackdrop} aria-hidden="true"><img src={backdrop} alt="" loading="lazy" decoding="async"/></span>
    <div className={styles.lockedBadge}><span aria-hidden="true"><LockIcon/></span><b>{label}</b><small>{TYPE_LABEL[post.type]||'Post'} · Locked</small></div>
    {!native&&<div className={styles.lockedActions}>{post.oneTimePriceCents&&<button type="button" className={styles.lockedBuy} onClick={buy}>Unlock for {money(post.oneTimePriceCents)}</button>}<button type="button" className={styles.pillLight} onClick={join}>{upgrade?'Upgrade':'Join'}</button></div>}
  </div>;
}

const isVisual=(post:Post)=>post.type==='image'||post.type==='video';

/** The art shown for a post: its photo or video when the viewer can open it, otherwise a tile for its kind. */
function PostMedia({post,mediaUrl,large=false}:{post:Post;mediaUrl:(p:Post)=>string;large?:boolean}){
  if(post.unlocked&&post.hasMedia&&post.type==='image')return <img className={styles.mediaFill} src={mediaUrl(post)} alt="" loading="lazy"/>;
  if(large&&post.unlocked&&post.hasMedia&&post.type==='video')return <video className={styles.mediaFill} controls playsInline preload="metadata" src={mediaUrl(post)}/>;
  // Written posts show their opening words (the public teaser) rather than an empty picture.
  if(!isVisual(post)&&post.type!=='audio'&&post.teaser)return <span className={`${styles.mediaArt} ${styles.mediaText} ${post.unlocked?'':styles.mediaLocked}`} aria-hidden="true"><span className={styles.quote}>{post.teaser}</span></span>;
  return <span className={`${styles.mediaArt} ${post.unlocked?'':styles.mediaLocked}`} aria-hidden="true"><span>{TYPE_GLYPH[post.type]||'✦'}</span></span>;
}

/** SIR. Society's front page: banner, profile, the way in, and the latest posts. Everything else is one tab away. */
/** The page shows what the viewer's level sees; Admin / Creator in the owner test bar is the creator's own view. */
function viewerIs(viewer:State['viewer']){
  const creatorView=viewer.isCreator&&(!viewer.viewAs||viewer.viewAs==='admin');
  return {creatorView,paid:!creatorView&&viewer.isMember&&viewer.tierRank>=1};
}

function SocietyHero({state,names,go,setNotice,onEditPage}:{state:State;names:Names;go:(key:string)=>void;setNotice:(v:string)=>void;onEditPage:()=>void}){
  const [fullText,setFullText]=useState(false);
  // "Read more" shows only when the two-line description is actually cut off at this screen width.
  const descriptionRef=useRef<HTMLParagraphElement>(null);
  const [descriptionCut,setDescriptionCut]=useState(false);
  useEffect(()=>{
    const el=descriptionRef.current;if(!el)return;
    const check=()=>setDescriptionCut(el.scrollHeight>el.clientHeight+1);
    check();const watch=new ResizeObserver(check);watch.observe(el);return()=>watch.disconnect();
  },[state.society.description]);
  const [allLinks,setAllLinks]=useState(false);
  const {society,viewer,live}=state;
  // With the Society's own name or profile photo empty, the page shows the creator's SIR. Social name and photo, and
  // Sir William's photo when there is none (or it fails to load).
  const [ownerAvatarFailed,setOwnerAvatarFailed]=useState(false);
  const ownerName=society.owner?.name.trim()||'';
  const displayName=society.name.trim()||ownerName||'SIR. Society';
  const ownerAvatar=!society.avatarUrl&&!ownerAvatarFailed?society.owner?.avatar||'':'';
  const avatarSrc=society.avatarUrl||ownerAvatar||DEFAULT_AVATAR;
  const avatarAlt=society.avatarUrl?`${displayName} profile photo`:ownerAvatar?`${ownerName||displayName} profile photo`:DEFAULT_AVATAR_ALT;
  const links=society.links.map(url=>({url,label:linkLabel(url)}));
  const shownLinks=allLinks?links:links.slice(0,3);
  const {creatorView,paid}=viewerIs(viewer);
  const primary=creatorView?{label:'Edit page',run:onEditPage}:paid?{label:'Your membership',run:()=>go('membership')}:null; // Visitors have the levels, each with its own Join, right below.
  async function share(){
    const url=`${location.origin}/society`;
    try{
      if(navigator.share){await navigator.share({title:displayName,url});return}
      await navigator.clipboard.writeText(url);setNotice('Link to the Society copied.');
    }catch{/* The share sheet was closed. */}
  }
  return <section className={styles.creatorPage} aria-labelledby="society-name">
      <div className={`${styles.banner} ${society.bannerUrl?'':styles.bannerDefault}`}>
        <img className={styles.bannerImage} src={society.bannerUrl||DEFAULT_BANNER} width={1920} height={1080} alt={society.bannerUrl?`${displayName} banner`:DEFAULT_BANNER_ALT} fetchPriority="high"/>
      </div>
      <div className={styles.profileInner}>
        <div className={`${styles.avatar} ${live.isLive?styles.avatarLive:''}`}><img src={avatarSrc} width={148} height={148} alt={avatarAlt} onError={ownerAvatar?()=>setOwnerAvatarFailed(true):undefined}/>{live.isLive&&<span>LIVE</span>}</div>
        <div className={styles.identity}>
          <h1 id="society-name">{displayName}</h1>
          <p className={styles.founderBadge}><strong>Sir William</strong><span><Crown fill="currentColor" aria-hidden="true"/>Founder</span></p>
          {paid&&<p className={styles.memberChip}>You’re a {names[Math.min(viewer.tierRank,3)]}</p>}
          {society.description&&<p ref={descriptionRef} className={fullText?styles.descriptionOpen:styles.description}>{society.description}</p>}
          {(descriptionCut||fullText)&&<button type="button" className={styles.textButton} onClick={()=>setFullText(v=>!v)}>{fullText?'Show less':'Read more'}</button>}
        </div>
        <div className={styles.profileActions}>
          <button type="button" className={styles.roundButton} onClick={share} aria-label="Share SIR. Society"><ShareIcon/></button>
          {creatorView&&<button type="button" className={styles.pillDark} onClick={()=>go('membership')}>Membership options</button>}
          {primary&&<button type="button" className={styles.pillLight} onClick={primary.run}>{primary.label}</button>}
        </div>
        {links.length>0&&<div className={styles.socialLinks}>{shownLinks.map(l=><a key={l.url} href={l.url} target="_blank" rel="noopener noreferrer">{l.label}</a>)}{!allLinks&&links.length>3&&<button type="button" onClick={()=>setAllLinks(true)} aria-label={`Show ${links.length-3} more links`}>+{links.length-3}</button>}</div>}
      </div>
    </section>;
}

function SocietyHome({state,names,go,viewAs,membership}:{state:State;names:Names;go:(key:string)=>void;viewAs:Tier|null;membership:ReactNode}){
  const {live,viewer}=state;
  const {creatorView,paid}=viewerIs(viewer);
  const featured=state.posts.find(p=>p.isPinned)??state.posts[0]??null;
  const recent=state.posts.filter(p=>p.id!==featured?.id).slice(0,3);
  const mediaUrl=(p:Post)=>`/api/society/media/${p.id}${viewAs?`?viewAs=${viewAs}`:''}`;
  const unlock=()=>go('membership');
  const native=useNativeAppShell();
  return <div className={styles.homeBody}>
      {live.isLive&&<section className={styles.liveNow} aria-label="Society Live"><div><span className={styles.liveTag}>LIVE NOW</span><h2>Society Live is on.</h2><p>{live.allowed?'Come into the room.':`For ${names[Math.min(live.minTierRank,3)]} members and up.`}</p></div><button type="button" className={styles.pillLight} onClick={()=>go('live')}>{live.allowed?'Join Live':native?'See details':'See how to join'}</button></section>}
      {!paid&&!creatorView&&membership}
      <section aria-labelledby="society-featured">
        <h2 id="society-featured" className={styles.homeTitle}>{featured?.isPinned?'Featured':'Latest'}</h2>
        {featured?<FeaturedPost post={featured} names={names} mediaUrl={mediaUrl} open={()=>go('posts')} unlock={unlock}/>
          :<p className={styles.empty}>Nothing has been posted yet. {creatorView?'Publish the first post from Creator Studio.':native?'':'Join a level to hear when the first post goes up.'}</p>}
      </section>
      {recent.length>0&&<section aria-labelledby="society-recent"><div className={styles.homeHead}><h2 id="society-recent" className={styles.homeTitle}>Recent posts</h2><button type="button" className={styles.textButton} onClick={()=>go('posts')}>See all {state.posts.length} posts</button></div>
        <div className={styles.tileGrid}>{recent.map(p=><PostTile key={p.id} post={p} names={names} mediaUrl={mediaUrl} open={()=>go('posts')}/>)}</div></section>}
    </div>;
}

function FeaturedPost({post,names,mediaUrl,open,unlock}:{post:Post;names:Names;mediaUrl:(p:Post)=>string;open:()=>void;unlock:()=>void}){
  const label=audience(names,post.minTierRank,post.membersOnly);
  const freeOnly=post.membersOnly&&post.minTierRank===0;
  const isPublic=post.minTierRank===0&&!post.membersOnly;
  const native=useNativeAppShell();
  const text=post.unlocked?(post.body||post.teaser):(post.teaser||(freeOnly?'For Society members.':`For ${label} members and up.`));
  // Photos and videos get the big picture panel; written posts, polls and audio read across the whole card.
  return <article className={`${styles.featured} ${isVisual(post)?'':styles.featuredSolo}`}>
    {isVisual(post)&&<div className={styles.featuredMedia}><PostMedia post={post} mediaUrl={mediaUrl} large/></div>}
    <div className={styles.featuredText}>
      <p className={styles.postMeta}>{TYPE_LABEL[post.type]||'Post'} · {shortDate(post.created)}</p>
      <h3>{post.title}</h3>
      <p className={styles.excerpt}>{text}</p>
      {post.unlocked&&post.hasMedia&&post.type==='audio'&&<audio controls preload="none" src={mediaUrl(post)}/>}
      <div className={styles.featuredFoot}>
        <span className={`${styles.access} ${post.unlocked?'':styles.accessLocked}`}>{post.unlocked?(isPublic?'Public':label):<><LockIcon/>{label}</>}</span>
        {post.unlocked?<button type="button" className={styles.pillDark} onClick={open}>Open post</button>:!native&&<button type="button" className={styles.pillLight} onClick={unlock}>{freeOnly?'Join to unlock':`Unlock with ${label}`}</button>}
      </div>
      {post.unlocked&&<p className={styles.postStats}>{post.likesCount} {post.likesCount===1?'like':'likes'} · {post.commentsCount} {post.commentsCount===1?'comment':'comments'}</p>}
    </div>
  </article>;
}

function PostTile({post,names,mediaUrl,open}:{post:Post;names:Names;mediaUrl:(p:Post)=>string;open:()=>void}){
  const label=audience(names,post.minTierRank,post.membersOnly);
  return <button type="button" className={styles.tile} onClick={open}>
    <span className={styles.tileMedia}><PostMedia post={post} mediaUrl={mediaUrl}/>{!post.unlocked&&<span className={styles.tileLock}><LockIcon/>{label}</span>}</span>
    <span className={styles.postMeta}>{TYPE_LABEL[post.type]||'Post'} · {shortDate(post.created)}</span>
    <strong>{post.title}</strong>
  </button>;
}

/** Creator Studio: the front page everyone sees first (name, description, social links, banner and profile photo). */
function PageEditor({society,viewHeader,save,setNotice}:{society:State['society'];viewHeader:Record<string,string>;save:(body:Record<string,unknown>)=>Promise<void>;setNotice:(v:string)=>void}){
  const [name,setName]=useState(society.name);
  const [description,setDescription]=useState(society.description);
  const [links,setLinks]=useState(society.links.join('\n'));
  const [busy,setBusy]=useState('');
  async function run(key:string,work:()=>Promise<void>,done:string,fallback:string){
    setBusy(key);
    try{await work();setNotice(done)}catch(e){setNotice(errorText(e,fallback))}finally{setBusy('')}
  }
  function upload(which:'banner'|'avatar',file:File|undefined){
    if(!file)return;
    if(!file.type.startsWith('image/')){setNotice('Choose an image file (JPG, PNG or WebP).');return}
    if(file.size>MAX_UPLOAD){setNotice('Images must be 4 MB or smaller.');return}
    void run(which,async()=>{
      const fd=new FormData();fd.append('file',file);
      const media=await jsonFetch('/api/society/media',{method:'POST',headers:viewHeader,body:fd});
      await save({[which==='banner'?'bannerMediaId':'avatarMediaId']:media.id});
    },which==='banner'?'Banner updated.':'Profile photo updated.','The image could not be uploaded.');
  }
  function submit(e:FormEvent){
    e.preventDefault();
    void run('text',()=>save({name,description,links:links.split('\n').map(l=>l.trim()).filter(Boolean)}),'Front page saved.','The front page could not be saved.');
  }
  return <div className={styles.pageEditor}>
    <p className={styles.hint}>This is what everyone sees first. Images can be up to 4 MB; a wide banner (about 1800 × 600) works best.</p>
    <div className={styles.imageEditors}>
      <div><span className={styles.fieldLabel}>Banner</span><img className={styles.bannerPreview} src={society.bannerUrl||DEFAULT_BANNER} alt="Current banner"/>
        <div className={styles.inlineButtons}><label className={styles.fileButton}>{busy==='banner'?'Uploading…':'Upload banner'}<input type="file" accept="image/*" disabled={Boolean(busy)} onChange={e=>{upload('banner',e.target.files?.[0]);e.target.value=''}}/></label>
          {society.bannerUrl&&<button type="button" disabled={Boolean(busy)} onClick={()=>void run('banner',()=>save({bannerMediaId:null}),'Banner set back to the default.','The banner could not be changed.')}>Use default banner</button>}</div></div>
      <div><span className={styles.fieldLabel}>Profile photo</span><img className={styles.avatarPreview} src={society.avatarUrl||society.owner?.avatar||DEFAULT_AVATAR} alt="Current profile photo"/>
        <div className={styles.inlineButtons}><label className={styles.fileButton}>{busy==='avatar'?'Uploading…':'Upload photo'}<input type="file" accept="image/*" disabled={Boolean(busy)} onChange={e=>{upload('avatar',e.target.files?.[0]);e.target.value=''}}/></label>
          {society.avatarUrl&&<button type="button" disabled={Boolean(busy)} onClick={()=>void run('avatar',()=>save({avatarMediaId:null}),'Profile photo set back to the default.','The photo could not be changed.')}>Use default photo</button>}</div></div>
    </div>
    <form className={styles.pageForm} onSubmit={submit}>
      <label><span className={styles.fieldLabel}>Page name</span><input value={name} maxLength={60} required onChange={e=>setName(e.target.value)}/></label>
      <label><span className={styles.fieldLabel}>Description</span><textarea value={description} maxLength={1000} rows={4} onChange={e=>setDescription(e.target.value)}/></label>
      <label><span className={styles.fieldLabel}>Social links (one per line, up to 6)</span><textarea value={links} rows={6} placeholder={'https://youtube.com/@…\nhttps://instagram.com/…'} onChange={e=>setLinks(e.target.value)}/></label>
      <button disabled={busy==='text'}>{busy==='text'?'Saving…':'Save front page'}</button>
    </form>
  </div>;
}
