"""SIR Network web application. No seeded users, balances, or simulated transactions."""
import os, sqlite3, secrets, hashlib, hmac, time, json, re, csv, io, argparse, getpass, base64, logging, urllib.request, urllib.error, socket, ipaddress
from pathlib import Path
from contextlib import contextmanager, asynccontextmanager
from urllib.parse import urlparse, quote
from fastapi import FastAPI, Request, HTTPException, Response, UploadFile, File
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from starlette.concurrency import run_in_threadpool
from PIL import Image, ImageOps
ROOT=Path(__file__).resolve().parent
def load_local_env(path):
 if not path.exists():return
 for raw in path.read_text(encoding='utf-8').splitlines():
  line=raw.strip()
  if not line or line.startswith('#') or '=' not in line:continue
  key,value=line.split('=',1);key=key.strip();value=value.strip()
  if key and key not in os.environ:os.environ[key]=value.strip('"\'')
load_local_env(ROOT/'.env')
DB=Path(os.getenv('SIR_DB',str(ROOT/'data'/'sir.sqlite3')))
SECURE=os.getenv('SIR_SECURE_COOKIE','0')=='1'
ORIGIN=os.getenv('SIR_ORIGIN','').rstrip('/')
SANDBOX_MODE=os.getenv('SANDBOX_MODE','0').strip().lower() in ('1','true','yes','on')
@asynccontextmanager
async def lifespan(application):
 with db() as c:ensure_default_society(c)
 await start_social_scheduler()
 try:yield
 finally:await stop_social_scheduler()
app=FastAPI(title='SIR Network',docs_url=None,redoc_url=None,openapi_url=None,lifespan=lifespan)
DB.parent.mkdir(parents=True,exist_ok=True)
@contextmanager
def db():
 c=sqlite3.connect(DB,timeout=10);c.row_factory=sqlite3.Row;c.execute('PRAGMA foreign_keys=ON');c.execute('PRAGMA busy_timeout=10000')
 try:
  yield c;c.commit()
 except: c.rollback();raise
 finally:c.close()
SCHEMA='''
PRAGMA journal_mode=WAL;
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY,email TEXT UNIQUE NOT NULL,handle TEXT UNIQUE NOT NULL,name TEXT NOT NULL,password TEXT NOT NULL,created INTEGER NOT NULL,admin INTEGER DEFAULT 0,bio TEXT DEFAULT '',interests TEXT DEFAULT '',alerts INTEGER DEFAULT 0,website_url TEXT DEFAULT '',avatar_url TEXT DEFAULT '',interests_json TEXT NOT NULL DEFAULT '[]',onboarding_completed INTEGER NOT NULL DEFAULT 0,role TEXT NOT NULL DEFAULT 'member');
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY,user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS channels(id INTEGER PRIMARY KEY,owner INTEGER UNIQUE REFERENCES users(id),name TEXT NOT NULL,handle TEXT UNIQUE NOT NULL,bio TEXT NOT NULL,category TEXT NOT NULL,created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS follows(user_id INTEGER REFERENCES users(id),channel_id INTEGER REFERENCES channels(id),PRIMARY KEY(user_id,channel_id));
CREATE TABLE IF NOT EXISTS records(id INTEGER PRIMARY KEY,kind TEXT NOT NULL,owner INTEGER NOT NULL REFERENCES users(id),channel_id INTEGER REFERENCES channels(id),title TEXT NOT NULL,body TEXT NOT NULL,extra TEXT NOT NULL DEFAULT '{}',visibility TEXT NOT NULL DEFAULT 'public',state TEXT NOT NULL DEFAULT 'published',created INTEGER NOT NULL,updated INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS records_kind ON records(kind,state,created DESC);
CREATE TABLE IF NOT EXISTS comments(id INTEGER PRIMARY KEY,record_id INTEGER REFERENCES records(id),owner INTEGER REFERENCES users(id),body TEXT NOT NULL,created INTEGER NOT NULL,hidden INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS actions(user_id INTEGER REFERENCES users(id),record_id INTEGER REFERENCES records(id),kind TEXT,created INTEGER NOT NULL,PRIMARY KEY(user_id,record_id,kind));
CREATE TABLE IF NOT EXISTS reports(id INTEGER PRIMARY KEY,reporter INTEGER REFERENCES users(id),record_id INTEGER REFERENCES records(id),reason TEXT,created INTEGER,status TEXT DEFAULT 'open');
CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY,actor INTEGER,action TEXT,object_id INTEGER,created INTEGER);
CREATE TABLE IF NOT EXISTS entitlements(user_id INTEGER REFERENCES users(id),tier_id INTEGER REFERENCES records(id),expires INTEGER NOT NULL,PRIMARY KEY(user_id,tier_id));
CREATE TABLE IF NOT EXISTS ledger(id INTEGER PRIMARY KEY,user_id INTEGER REFERENCES users(id),amount INTEGER NOT NULL,reference TEXT UNIQUE NOT NULL,created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS blocks(user_id INTEGER REFERENCES users(id),blocked_id INTEGER REFERENCES users(id),PRIMARY KEY(user_id,blocked_id));
CREATE TABLE IF NOT EXISTS rate(key TEXT PRIMARY KEY,count INTEGER NOT NULL,reset INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS brands(owner INTEGER PRIMARY KEY REFERENCES users(id),name TEXT NOT NULL,description TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sandbox_billing(user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,customer_id TEXT UNIQUE NOT NULL,account_id TEXT,created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS creator_societies(id INTEGER PRIMARY KEY,owner INTEGER UNIQUE NOT NULL REFERENCES users(id) ON DELETE CASCADE,slug TEXT UNIQUE NOT NULL,name TEXT NOT NULL,description TEXT NOT NULL,payouts_enabled INTEGER NOT NULL DEFAULT 0,is_live INTEGER NOT NULL DEFAULT 0,created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS society_tiers(id INTEGER PRIMARY KEY,society_id INTEGER NOT NULL REFERENCES creator_societies(id) ON DELETE CASCADE,record_id INTEGER UNIQUE REFERENCES records(id) ON DELETE CASCADE,title TEXT NOT NULL,description TEXT NOT NULL,amount_cents INTEGER NOT NULL,tier_rank INTEGER NOT NULL DEFAULT 1,product_id TEXT UNIQUE NOT NULL,price_id TEXT UNIQUE NOT NULL,created INTEGER NOT NULL,UNIQUE(society_id,title));
CREATE TABLE IF NOT EXISTS socialite_memberships(id INTEGER PRIMARY KEY,user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,society_id INTEGER NOT NULL REFERENCES creator_societies(id) ON DELETE CASCADE,tier_id INTEGER NOT NULL REFERENCES society_tiers(id) ON DELETE CASCADE,status TEXT NOT NULL DEFAULT 'pending',customer_id TEXT NOT NULL,subscription_id TEXT UNIQUE NOT NULL,created INTEGER NOT NULL,UNIQUE(user_id,society_id));
CREATE TABLE IF NOT EXISTS society_live_events(id INTEGER PRIMARY KEY,society_id INTEGER NOT NULL REFERENCES creator_societies(id) ON DELETE CASCADE,title TEXT NOT NULL DEFAULT 'Society Live',min_tier_rank INTEGER NOT NULL DEFAULT 1,is_live_now INTEGER NOT NULL DEFAULT 0,mux_live_stream_id TEXT NOT NULL UNIQUE,mux_playback_id TEXT NOT NULL DEFAULT '',created INTEGER NOT NULL,updated INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS society_live_events_society_idx ON society_live_events(society_id,updated DESC);
CREATE TABLE IF NOT EXISTS broadcast_states(id INTEGER PRIMARY KEY,tenant_id INTEGER NOT NULL REFERENCES creator_societies(id) ON DELETE CASCADE,creator_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,event_key TEXT NOT NULL,title TEXT NOT NULL DEFAULT 'Creator Live',required_tier_rank INTEGER NOT NULL DEFAULT 1,publish_status TEXT NOT NULL DEFAULT 'offline' CHECK(publish_status IN ('offline','starting','publishing','ending')),playback_status TEXT NOT NULL DEFAULT 'off_air' CHECK(playback_status IN ('off_air','playback_starting','on_air')),active_source TEXT NOT NULL DEFAULT 'primary' CHECK(active_source IN ('primary','backup')),primary_hls_url TEXT NOT NULL DEFAULT '',backup_hls_url TEXT NOT NULL DEFAULT '',viewer_count INTEGER NOT NULL DEFAULT 0,hls_segment_health TEXT NOT NULL DEFAULT 'unknown',mic_status TEXT NOT NULL DEFAULT 'unknown',program_audio_status TEXT NOT NULL DEFAULT 'unknown',latency_mode TEXT NOT NULL DEFAULT 'standard',relay_enabled INTEGER NOT NULL DEFAULT 0,target TEXT NOT NULL DEFAULT 'primary',graphics_json TEXT NOT NULL DEFAULT '{}',audio_json TEXT NOT NULL DEFAULT '{}',countdown_enabled INTEGER NOT NULL DEFAULT 0,countdown_until INTEGER,countdown_label TEXT NOT NULL DEFAULT '',revision INTEGER NOT NULL DEFAULT 0,updated INTEGER NOT NULL,created INTEGER NOT NULL,UNIQUE(tenant_id,creator_id,event_key));
CREATE INDEX IF NOT EXISTS broadcast_states_tenant_idx ON broadcast_states(tenant_id,creator_id,updated DESC);
CREATE TABLE IF NOT EXISTS broadcast_sessions(id INTEGER PRIMARY KEY,broadcast_id INTEGER NOT NULL REFERENCES broadcast_states(id) ON DELETE CASCADE,creator_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,started INTEGER NOT NULL,ended INTEGER,analytics_closed INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS broadcast_sessions_active_idx ON broadcast_sessions(broadcast_id,ended);
CREATE TABLE IF NOT EXISTS sandbox_stripe_events(id INTEGER PRIMARY KEY,event_id TEXT UNIQUE NOT NULL,event_type TEXT NOT NULL,payload TEXT NOT NULL,created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS securafin_sync_map(entity TEXT NOT NULL,local_id INTEGER NOT NULL,remote_id TEXT NOT NULL,PRIMARY KEY(entity,local_id));
'''
with db() as c:
 c.executescript(SCHEMA)
 tables={row['name'] for row in c.execute("SELECT name FROM sqlite_master WHERE type='table'")}
 user_columns={row['name'] for row in c.execute('PRAGMA table_info(users)')}
 onboarding_added=False
 for name,definition in (('website_url',"TEXT DEFAULT ''"),('avatar_url',"TEXT DEFAULT ''"),('interests_json',"TEXT NOT NULL DEFAULT '[]'"),('onboarding_completed',"INTEGER NOT NULL DEFAULT 0"),('role',"TEXT NOT NULL DEFAULT 'member'")):
  if name not in user_columns:
   c.execute(f'ALTER TABLE users ADD COLUMN {name} {definition}')
   onboarding_added=onboarding_added or name=='onboarding_completed'
 if onboarding_added:c.execute('UPDATE users SET onboarding_completed=1 WHERE onboarding_completed=0')
 if 'follows' in tables:
  follow_columns={row['name'] for row in c.execute('PRAGMA table_info(follows)')}
  if 'channel_id' in follow_columns and 'follower_id' not in follow_columns:
   c.execute('ALTER TABLE follows RENAME TO channel_follows')
 if not c.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='channel_follows'").fetchone():
  c.execute('CREATE TABLE channel_follows(user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,channel_id INTEGER REFERENCES channels(id) ON DELETE CASCADE,PRIMARY KEY(user_id,channel_id))')
 if not c.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='follows'").fetchone():
  c.execute('CREATE TABLE follows(follower_id INTEGER REFERENCES users(id) ON DELETE CASCADE,following_id INTEGER REFERENCES users(id) ON DELETE CASCADE,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,PRIMARY KEY(follower_id,following_id))')
 c.execute('CREATE INDEX IF NOT EXISTS follows_following_idx ON follows(following_id)')
 c.execute('CREATE INDEX IF NOT EXISTS channel_follows_channel_idx ON channel_follows(channel_id,user_id)')
def now():return int(time.time())
def err(status,msg):raise HTTPException(status,msg)
def val(d,k,limit=250,required=True):
 v=d.get(k,'');
 if not isinstance(v,str):err(400,f'{k} must be text')
 v=v.strip()
 if (required and not v) or len(v)>limit:err(400,f'{k}: invalid length (max {limit})')
 return v
def num(d,k,minimum=0,maximum=100000000):
 v=d.get(k,0)
 if type(v)!=int or not minimum<=v<=maximum:err(400,f'Invalid {k}')
 return v
def hashpass(p,salt=None):
 salt=salt or secrets.token_hex(16);return salt+':'+hashlib.scrypt(p.encode(),salt=bytes.fromhex(salt),n=16384,r=8,p=1).hex()
def passwd(p,h):return hmac.compare_digest(hashpass(p,h.split(':')[0]),h)
def tokenhash(t):return hashlib.sha256(t.encode()).hexdigest()
def sandbox_only():
 if not SANDBOX_MODE:err(404,'Sandbox adapter unavailable.')
def sandbox_id(prefix,key):return prefix+'_sandbox_'+hashlib.sha256(str(key).encode()).hexdigest()[:24]
def mux_values():
 return {k:os.getenv(k,'').strip() for k in ('PRIMARY_HLS_PLAYBACK_URL','BACKUP_HLS_PLAYBACK_URL','MUX_RTMP_URL','MUX_STREAM_KEY','MUX_LIVE_STREAM_ID','MUX_PLAYBACK_ID','MUX_TOKEN_ID','MUX_TOKEN_SECRET','MUX_WEBHOOK_SECRET','SIR_APP_BASE_URL')}
def configured_live_event(c):
 values=mux_values();stream_id=values['MUX_LIVE_STREAM_ID']
 event=c.execute('SELECT * FROM society_live_events WHERE mux_live_stream_id=? ORDER BY updated DESC LIMIT 1',(stream_id,)).fetchone() if stream_id else c.execute('SELECT * FROM society_live_events ORDER BY updated DESC LIMIT 1').fetchone()
 if event or not stream_id:return event
 society=c.execute('SELECT * FROM creator_societies WHERE is_live=1 ORDER BY id DESC LIMIT 1').fetchone() or c.execute('SELECT * FROM creator_societies ORDER BY id DESC LIMIT 1').fetchone()
 if not society:return None
 timestamp=now();cur=c.execute('INSERT INTO society_live_events(society_id,title,min_tier_rank,is_live_now,mux_live_stream_id,mux_playback_id,created,updated) VALUES(?,?,?,?,?,?,?,?)',(society['id'],society['name']+' Live',1,0,stream_id,values['MUX_PLAYBACK_ID'],timestamp,timestamp))
 return c.execute('SELECT * FROM society_live_events WHERE id=?',(cur.lastrowid,)).fetchone()
def mux_api_state(stream_id):
 values=mux_values()
 if not stream_id or not values['MUX_TOKEN_ID'] or not values['MUX_TOKEN_SECRET']:return None
 request=urllib.request.Request('https://api.mux.com/video/v1/live-streams/'+quote(stream_id,safe=''))
 credentials=base64.b64encode((values['MUX_TOKEN_ID']+':'+values['MUX_TOKEN_SECRET']).encode()).decode()
 request.add_header('Authorization','Basic '+credentials);request.add_header('Accept','application/json')
 try:
  with urllib.request.urlopen(request,timeout=5) as response:
   payload=json.loads(response.read().decode('utf-8'))
  state=str(payload.get('data',{}).get('status','')).lower()
  return state if state in ('active','idle','disconnected','connected') else None
 except (OSError,ValueError,urllib.error.URLError):return None
def live_status(c):
 event=configured_live_event(c);values=mux_values();cockpit=c.execute("SELECT * FROM broadcast_states WHERE playback_status='on_air' ORDER BY updated DESC LIMIT 1").fetchone();local=bool(event and event['is_live_now']);mux_state=mux_api_state(event['mux_live_stream_id'] if event else values['MUX_LIVE_STREAM_ID'])
 active=mux_state=='active' if mux_state in ('active','idle','disconnected','connected') else (local or bool(cockpit and cockpit['playback_status']=='on_air'))
 if event and (mux_state in ('active','idle','disconnected','connected') or (not mux_state and cockpit)):c.execute('UPDATE society_live_events SET is_live_now=?,updated=? WHERE id=?',(int(active),now(),event['id']))
 return {'active':active,'status':'ON AIR' if active else 'STANDBY','state':'active' if active else 'idle','source':'mux' if mux_state else ('cockpit' if cockpit else 'sqlite'),'live_event_id':event['id'] if event else None,'broadcast_id':cockpit['id'] if cockpit else None,'society_id':event['society_id'] if event else (cockpit['tenant_id'] if cockpit else None),'required_tier':event['min_tier_rank'] if event else (cockpit['required_tier_rank'] if cockpit else 1),'title':event['title'] if event else (cockpit['title'] if cockpit else 'Society Live')}
def admin_library_video(c):
 admin_ids=[row['id'] for row in c.execute('SELECT id FROM users WHERE admin=1 ORDER BY id').fetchall()]
 if not admin_ids:return None
 marks=','.join('?' for _ in admin_ids)
 return c.execute("SELECT * FROM records WHERE owner IN ("+marks+") AND kind='live' AND state='published' AND visibility='public' AND json_extract(extra,'$.format') IN ('video','replay') AND trim(COALESCE(json_extract(extra,'$.source'),''))<>'' ORDER BY RANDOM() LIMIT 1",admin_ids).fetchone()
def live_spotlight(c,r):
 state=live_status(c);event=configured_live_event(c);values=mux_values()
 if state['active']:
  playback_id=values['MUX_PLAYBACK_ID'] or (event['mux_playback_id'] if event else '')
  playback_url=values['PRIMARY_HLS_PLAYBACK_URL'] or ('https://stream.mux.com/'+quote(playback_id,safe='')+'.m3u8' if playback_id else '')
  return {'mode':'live','active':True,'status':state['status'],'title':state['title'],'playback_url':playback_url,'record_id':None,'owner_name':'SIR. NETWORK'}
 video=admin_library_video(c)
 if video:
  record=publicrec(c,video,actor(c,r,False))
  if record:
   extra=record['extra']
   return {'mode':'fallback','active':False,'status':'STANDBY','title':record['title'],'playback_url':extra.get('source',''),'poster_url':extra.get('media',''),'record_id':record['id'],'owner_name':record['owner_name']}
 return {'mode':'standby','active':False,'status':'STANDBY','title':'The live room is standing by.','playback_url':'','poster_url':'','record_id':None,'owner_name':'SIR. NETWORK'}
def live_authorized(c,u,event):
 if not u:return False
 state=c.execute('SELECT id FROM broadcast_states WHERE tenant_id=? ORDER BY updated DESC LIMIT 1',(event['society_id'],)).fetchone() if event else c.execute('SELECT id FROM broadcast_states ORDER BY updated DESC LIMIT 1').fetchone()
 if state:return can_view_broadcast(c,u['id'],state['id'])
 if not event:return False
 if u['role']=='creator':return True
 row=c.execute("SELECT t.tier_rank FROM socialite_memberships m JOIN society_tiers t ON t.id=m.tier_id JOIN entitlements e ON e.user_id=m.user_id AND e.tier_id=t.record_id WHERE m.user_id=? AND m.society_id=? AND m.status='active' AND t.tier_rank>=? AND e.expires>? ORDER BY t.tier_rank DESC LIMIT 1",(u['id'],event['society_id'],event['min_tier_rank'],now())).fetchone()
 return bool(row)

DEFAULT_GRAPHICS={'lower_third':{'enabled':False,'title':'','subtitle':''},'slate':{'enabled':False,'label':'','detail':''},'ticker':{'enabled':False,'text':''}}
DEFAULT_AUDIO={'mic':'unknown','program':'unknown','latency':'standard','relay':False,'target':'primary'}

def can_view_broadcast(conn,user_id,broadcast_id):
 if not user_id or not broadcast_id:return False
 b=conn.execute('SELECT * FROM broadcast_states WHERE id=?',(broadcast_id,)).fetchone()
 if not b:return False
 u=conn.execute('SELECT id,role,admin FROM users WHERE id=?',(user_id,)).fetchone()
 if not u:return False
 if bool(u['admin']) or u['id']==b['creator_id']:return True
 row=conn.execute("""SELECT 1 FROM socialite_memberships m
 JOIN society_tiers t ON t.id=m.tier_id
 JOIN entitlements e ON e.user_id=m.user_id AND e.tier_id=t.record_id
 WHERE m.user_id=? AND m.society_id=? AND m.status='active'
   AND t.tier_rank>=? AND e.expires>? LIMIT 1""",(user_id,b['tenant_id'],b['required_tier_rank'],now())).fetchone()
 return bool(row)

def _broadcast_society(c,u):
 society=c.execute('SELECT * FROM creator_societies WHERE owner=?',(u['id'],)).fetchone()
 if society:return society
 slug=re.sub(r'[^a-z0-9]+','-',u['handle'].lower()).strip('-')[:60] or 'creator'
 if c.execute('SELECT 1 FROM creator_societies WHERE slug=?',(slug,)).fetchone():slug=f'{slug}-{u["id"]}'[:70]
 t=now();cur=c.execute('INSERT INTO creator_societies(owner,slug,name,description,created) VALUES(?,?,?,?,?)',(u['id'],slug,u['name']+' Society','Creator production society',t))
 return c.execute('SELECT * FROM creator_societies WHERE id=?',(cur.lastrowid,)).fetchone()

def _allowed_hls_hosts():
 raw=os.getenv('ALLOWED_HLS_HOSTS','stream.mux.com,stream.new.mux.com').strip()
 return {x.strip().lower().lstrip('*.') for x in raw.split(',') if x.strip()}

def _public_hls_url(raw):
 value=str(raw or '').strip()
 if not value:return '', 'HLS URL is not configured.'
 parsed=urlparse(value);host=(parsed.hostname or '').lower().rstrip('.')
 if parsed.scheme not in ('http','https') or not host:return '', 'HLS URL must use http or https.'
 if parsed.username or parsed.password:return '', 'HLS credentials are not allowed in HLS URLs.'
 if host in ('localhost','localhost.localdomain') or host.startswith('127.') or host=='::1':return '', 'Private or loopback HLS hosts are not allowed.'
 if not (parsed.path.lower().endswith('.m3u8') or parsed.path.lower().endswith('/')):return '', 'HLS URL must point to a manifest.'
 hosts=_allowed_hls_hosts()
 if not any(host==allowed or host.endswith('.'+allowed) for allowed in hosts):return '', 'HLS host is not allowlisted.'
 try:direct=ipaddress.ip_address(host);addresses={direct}
 except ValueError:
  try:addresses={ipaddress.ip_address(item[4][0]) for item in socket.getaddrinfo(host,None,type=socket.SOCK_STREAM)}
  except OSError:return '', 'HLS host could not be resolved.'
 if not addresses or any(address.is_private or address.is_loopback or address.is_link_local or address.is_reserved or address.is_multicast or address.is_unspecified for address in addresses):return '', 'HLS host resolves to a private or reserved address.'
 return value, ''

class _NoRedirect(urllib.request.HTTPRedirectHandler):
 def redirect_request(self,req,fp,code,msg,headers,newurl):return None

def probe_hls(url):
 safe,reason=_public_hls_url(url)
 if not safe:return {'configured':bool(url),'reachable':False,'segments':False,'healthy':False,'detail':reason}
 request=urllib.request.Request(safe,headers={'Accept':'application/vnd.apple.mpegurl,application/x-mpegURL,text/plain','User-Agent':'SIR-Network-Cockpit/1.0'})
 try:
  opener=urllib.request.build_opener(_NoRedirect)
  with opener.open(request,timeout=4) as response:
   if getattr(response,'status',200)!=200:return {'configured':True,'reachable':False,'segments':False,'healthy':False,'detail':f'HLS returned HTTP {response.status}.'}
   body=response.read(256000).decode('utf-8','replace')
  lines=[line.strip() for line in body.splitlines() if line.strip()];segments=sum(1 for line in lines if line.startswith('#EXTINF:') or line.startswith('#EXT-X-PART:'))
  return {'configured':True,'reachable':True,'segments':segments>0,'healthy':segments>0,'segments_seen':segments,'detail':'Live segments detected.' if segments else 'Manifest reachable; no live segments detected.'}
 except (OSError,ValueError,urllib.error.URLError) as exc:return {'configured':True,'reachable':False,'segments':False,'healthy':False,'detail':str(exc)[:180] or 'HLS probe failed.'}

def _stream_targets():
 values=mux_values();primary=values['PRIMARY_HLS_PLAYBACK_URL']
 if not primary and values['MUX_PLAYBACK_ID']:primary='https://stream.mux.com/'+quote(values['MUX_PLAYBACK_ID'],safe='')+'.m3u8'
 return {'primary':primary.strip(),'backup':os.getenv('BACKUP_HLS_PLAYBACK_URL','').strip()}

def _json_object(value,default):
 try:parsed=json.loads(value or '{}')
 except (TypeError,ValueError):parsed={}
 return parsed if isinstance(parsed,dict) else dict(default)

def ensure_broadcast_state(c,u,event_key='default'):
 society=_broadcast_society(c,u);key=re.sub(r'[^a-zA-Z0-9_.-]','-',str(event_key or 'default'))[:80] or 'default'
 state=c.execute('SELECT * FROM broadcast_states WHERE tenant_id=? AND creator_id=? AND event_key=?',(society['id'],u['id'],key)).fetchone()
 if state:return state
 targets=_stream_targets();t=now();graphics=json.dumps(DEFAULT_GRAPHICS,separators=(',',':'));audio=json.dumps(DEFAULT_AUDIO,separators=(',',':'))
 cur=c.execute("""INSERT INTO broadcast_states(tenant_id,creator_id,event_key,title,required_tier_rank,primary_hls_url,backup_hls_url,graphics_json,audio_json,updated,created)
 VALUES(?,?,?,?,?,?,?,?,?,?,?)""",(society['id'],u['id'],key,society['name']+' Live',1,targets['primary'],targets['backup'],graphics,audio,t,t))
 return c.execute('SELECT * FROM broadcast_states WHERE id=?',(cur.lastrowid,)).fetchone()

def _owner_broadcast(c,u,event_key='default'):
 if not u or (u['role']!='creator' and not u['admin']):err(403,'Production access required.')
 return ensure_broadcast_state(c,u,event_key)

def _broadcast_payload(c,state):
 graphics=_json_object(state['graphics_json'],DEFAULT_GRAPHICS);audio=_json_object(state['audio_json'],DEFAULT_AUDIO);until=state['countdown_until'];remaining=max(0,int(until-now())) if state['countdown_enabled'] and until else 0
 if state['countdown_enabled'] and until and remaining<=0:
  c.execute('UPDATE broadcast_states SET countdown_enabled=0,countdown_until=NULL,revision=revision+1,updated=? WHERE id=?',(now(),state['id']));state=c.execute('SELECT * FROM broadcast_states WHERE id=?',(state['id'],)).fetchone();remaining=0
 return {'broadcast_id':state['id'],'tenant_id':state['tenant_id'],'creator_id':state['creator_id'],'event_key':state['event_key'],'title':state['title'],'publish_status':state['publish_status'],'playback_status':state['playback_status'],'active_source':state['active_source'],'viewer_count':state['viewer_count'],'hls_segment_health':state['hls_segment_health'],'primary_hls_url':state['primary_hls_url'],'backup_hls_url':state['backup_hls_url'],'mic_status':state['mic_status'],'program_audio_status':state['program_audio_status'],'latency_mode':state['latency_mode'],'relay_enabled':bool(state['relay_enabled']),'target':state['target'],'graphics':graphics,'audio':audio,'countdown':{'enabled':bool(state['countdown_enabled']),'until':state['countdown_until'],'remaining_seconds':remaining,'label':state['countdown_label']},'revision':state['revision'],'updated':state['updated']}

def _bump_broadcast(c,broadcast_id,**updates):
 allowed={'publish_status','playback_status','active_source','hls_segment_health','viewer_count','mic_status','program_audio_status','latency_mode','relay_enabled','target','graphics_json','audio_json','countdown_enabled','countdown_until','countdown_label','updated'};values={k:v for k,v in updates.items() if k in allowed};values['updated']=now();parts=[];args=[]
 for key,value in values.items():parts.append(f'{key}=?');args.append(value)
 parts.append('revision=revision+1');args.append(broadcast_id);c.execute('UPDATE broadcast_states SET '+','.join(parts)+' WHERE id=?',args)
 return c.execute('SELECT * FROM broadcast_states WHERE id=?',(broadcast_id,)).fetchone()
def ensure_sandbox_customer(c,u):
 if not SANDBOX_MODE:return None
 row=c.execute('SELECT * FROM sandbox_billing WHERE user_id=?',(u['id'],)).fetchone()
 if row:return row
 cid=sandbox_id('cus',u['id']);c.execute('INSERT INTO sandbox_billing(user_id,customer_id,created) VALUES(?,?,?)',(u['id'],cid,now()));return c.execute('SELECT * FROM sandbox_billing WHERE user_id=?',(u['id'],)).fetchone()
def ensure_creator_channel(c,u):
 old=channel(c,u)
 if old:return old
 base=re.sub(r'[^a-z0-9_]','_',u['handle'].lower())[:22].strip('_') or 'creator'
 handle=(base+'_society')[:30]
 if c.execute('SELECT 1 FROM channels WHERE handle=?',(handle,)).fetchone():handle=(base[:20]+'_soc_'+str(u['id']))[:30]
 c.execute('INSERT INTO channels(owner,name,handle,bio,category,created) VALUES(?,?,?,?,?,?)',(u['id'],u['name']+' Society',handle,'Sandbox Society channel','Culture',now()))
 return channel(c,u)
def ensure_default_society(c):
 owner=c.execute('SELECT * FROM users ORDER BY admin DESC,id LIMIT 1').fetchone()
 if not owner:return None
 society=c.execute('SELECT * FROM creator_societies WHERE slug=?',( 'sir-society',)).fetchone()
 if not society:society=c.execute('SELECT * FROM creator_societies ORDER BY id LIMIT 1').fetchone()
 if not society:
  t=now();sid=c.execute('INSERT INTO creator_societies(owner,slug,name,description,created) VALUES(?,?,?,?,?)',(owner['id'],'sir-society','SIR Society','The default SIR. NETWORK membership society.',t)).lastrowid;society=c.execute('SELECT * FROM creator_societies WHERE id=?',(sid,)).fetchone()
 ch=ensure_creator_channel(c,owner)
 defaults=(('Socialite','Entry access to Society Live and member programming.',999,1),('Socialite+','Expanded access to premium Society programming.',2499,2),('VIP','Priority access to the full SIR Society experience.',4999,3))
 for title,description,amount,rank in defaults:
  existing=c.execute('SELECT * FROM society_tiers WHERE society_id=? AND title=?',(society['id'],title)).fetchone()
  if existing:
   c.execute("UPDATE records SET state='published',visibility='members',updated=? WHERE id=?",(now(),existing['record_id']))
   continue
  t=now();product=sandbox_id('prod','default:'+str(society['id'])+':'+title);price=sandbox_id('price','default:'+str(society['id'])+':'+title);extra=json.dumps({'amount_cents':amount,'currency':'USD','sandbox_product_id':product,'sandbox_price_id':price,'sandbox_society_id':society['id']})
  rid=c.execute('INSERT INTO records(kind,owner,channel_id,title,body,extra,visibility,state,created,updated) VALUES(?,?,?,?,?,?,?,?,?,?)',( 'tier',owner['id'],ch['id'],title,description,extra,'members','published',t,t)).lastrowid
  c.execute('INSERT INTO society_tiers(society_id,record_id,title,description,amount_cents,tier_rank,product_id,price_id,created) VALUES(?,?,?,?,?,?,?,?,?)',(society['id'],rid,title,description,amount,rank,product,price,t))
 return society
def actor(c,r,required=True):
 t=r.cookies.get('sir_session','');u=None
 if t:u=c.execute('SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND s.expires>?',(tokenhash(t),now())).fetchone()
 if required and not u:err(401,'Sign in to continue.')
 return u
def userout(u):
 if not u:return None
 return {k:u[k] for k in ('id','handle','name','email','admin','bio','interests','alerts','website_url','avatar_url','interests_json','onboarding_completed','role')}
def channel(c,u):return c.execute('SELECT * FROM channels WHERE owner=?',(u['id'],)).fetchone() if u else None
def audit(c,u,act,obj=None):c.execute('INSERT INTO audit(actor,action,object_id,created) VALUES(?,?,?,?)',(u['id'],act,obj,now()))
SECURAFIN_LOG=logging.getLogger('sir.securafin')
def securafin_config():
 base=str(os.getenv('SECURAFIN_BASE_URL','')).strip().rstrip('/');project=str(os.getenv('SECURAFIN_PROJECT_ID','')).strip();key=str(os.getenv('SECURAFIN_API_KEY','')).strip()
 if not base or not project or not key:return None
 try:
  parsed=urlparse(base)
  if parsed.scheme not in ('http','https') or not parsed.netloc:return None
 except ValueError:return None
 return base,project,key
def securafin_request(path,method='GET',body=None):
 config=securafin_config()
 if not config:return None
 base,project,key=config;payload=json.dumps(body).encode() if body is not None else None;request=urllib.request.Request(base+path,data=payload,method=method,headers={'Accept':'application/json','Content-Type':'application/json','X-Feltus-Key':key})
 try:
  with urllib.request.urlopen(request,timeout=4) as response:
   raw=response.read().decode('utf-8');return {'status':response.status,'data':json.loads(raw) if raw else {}}
 except urllib.error.HTTPError as error:
  return {'status':error.code,'data':None}
 except (OSError,ValueError,urllib.error.URLError):
  return None
def securafin_sync_entity(c,entity,model,local_id,payload):
 if not securafin_config():return None
 mapped=c.execute('SELECT remote_id FROM securafin_sync_map WHERE entity=? AND local_id=?',(entity,local_id)).fetchone();remote_id=mapped['remote_id'] if mapped else None
 if remote_id:
  result=securafin_request(f'/api/projects/{securafin_config()[1]}/data/{model}?id={quote(remote_id,safe="")}', 'PATCH', payload)
  if result and result['status']==200:return remote_id
  if result and result['status']!=404:return None
 result=securafin_request(f'/api/projects/{securafin_config()[1]}/data/{model}', 'POST', payload)
 response_data=(result or {}).get('data') if result and result.get('status')==201 else None
 if isinstance(response_data,dict) and 'data' in response_data:response_data=response_data['data']
 response_row=response_data[0] if isinstance(response_data,list) and response_data else response_data if isinstance(response_data,dict) else {}
 remote=response_row.get('id') if isinstance(response_row,dict) else None
 if not remote:return None
 c.execute('INSERT INTO securafin_sync_map(entity,local_id,remote_id) VALUES(?,?,?) ON CONFLICT(entity,local_id) DO UPDATE SET remote_id=excluded.remote_id',(entity,local_id,remote));return remote
def securafin_sync_user(c,user):
 return securafin_sync_entity(c,'user','profiles',user['id'],{'display_name':user['name'],'avatar_url':user['avatar_url'] or None,'bio':user['bio'] or None,'website':user['website_url'] or None})
def securafin_sync_society(c,society_id):
 society=c.execute('SELECT * FROM creator_societies WHERE id=?',(society_id,)).fetchone()
 if not society:return None
 owner=c.execute('SELECT * FROM users WHERE id=?',(society['owner'],)).fetchone();owner_id=securafin_sync_user(c,owner) if owner else None
 return securafin_sync_entity(c,'society','creator_societies',society_id,{'name':society['name'],'slug':society['slug'],'description':society['description'],'owner_profile_id':owner_id})
def securafin_sync_tier(c,tier_id):
 tier=c.execute('SELECT * FROM society_tiers WHERE id=?',(tier_id,)).fetchone()
 if not tier:return None
 society_id=securafin_sync_society(c,tier['society_id']);slug=re.sub(r'[^a-z0-9]+','-',tier['title'].lower()).strip('-') or 'tier'
 return securafin_sync_entity(c,'tier','society_tiers',tier_id,{'society_id':society_id,'name':tier['title'],'slug':slug,'price':tier['amount_cents']/100,'benefits':{'description':tier['description'],'product_id':tier['product_id'],'price_id':tier['price_id']},'is_active':True})
def securafin_sync_membership(c,membership_id):
 membership=c.execute('SELECT * FROM socialite_memberships WHERE id=?',(membership_id,)).fetchone()
 if not membership:return None
 profile_id=securafin_sync_user(c,c.execute('SELECT * FROM users WHERE id=?',(membership['user_id'],)).fetchone());society_id=securafin_sync_society(c,membership['society_id']);tier_id=securafin_sync_tier(c,membership['tier_id'])
 joined=time.strftime('%Y-%m-%dT%H:%M:%SZ',time.gmtime(membership['created']))
 return securafin_sync_entity(c,'membership','socialite_memberships',membership_id,{'profile_id':profile_id,'society_id':society_id,'tier_id':tier_id,'status':membership['status'],'joined_at':joined})
def securafin_sync_post(c,record_id):
 record=c.execute('SELECT * FROM records WHERE id=? AND kind=\'post\'',(record_id,)).fetchone()
 if not record:return None
 profile_id=securafin_sync_user(c,c.execute('SELECT * FROM users WHERE id=?',(record['owner'],)).fetchone());society=c.execute('SELECT id FROM creator_societies WHERE owner=? ORDER BY id LIMIT 1',(record['owner'],)).fetchone();society_id=securafin_sync_society(c,society['id']) if society else None;details=c.execute('SELECT * FROM social_details WHERE record_id=?',(record_id,)).fetchone();media={'url':details['media'],'source':details['source'],'format':details['format']} if details else None
 published=time.strftime('%Y-%m-%dT%H:%M:%SZ',time.gmtime(record['created'])) if record['state']=='published' else None
 return securafin_sync_entity(c,'post','social_posts',record_id,{'author_profile_id':profile_id,'society_id':society_id,'body':record['body'],'media':media,'visibility':record['visibility'],'published_at':published})
def securafin_sync_local(entity,local_id):
 if not securafin_config():return
 try:
  with db() as c:
   if entity=='user':securafin_sync_user(c,c.execute('SELECT * FROM users WHERE id=?',(local_id,)).fetchone())
   elif entity=='society':securafin_sync_society(c,local_id)
   elif entity=='tier':securafin_sync_tier(c,local_id)
   elif entity=='membership':securafin_sync_membership(c,local_id)
   elif entity=='post':securafin_sync_post(c,local_id)
 except Exception as error:
  SECURAFIN_LOG.warning('SecuraFin sync skipped for %s %s: %s',entity,local_id,type(error).__name__)
def rate(c,key,limit,seconds):
 t=now();r=c.execute('SELECT * FROM rate WHERE key=?',(key,)).fetchone()
 if r and r['reset']>t:
  if r['count']>=limit:err(429,'Too many requests. Try again later.')
  c.execute('UPDATE rate SET count=count+1 WHERE key=?',(key,))
 else:c.execute('INSERT OR REPLACE INTO rate VALUES(?,?,?)',(key,1,t+seconds))
def session(c,u,res):
 raw=secrets.token_urlsafe(40);c.execute('INSERT INTO sessions VALUES(?,?,?)',(tokenhash(raw),u['id'],now()+86400*7));res.set_cookie('sir_session',raw,httponly=True,samesite='strict',secure=SECURE,max_age=604800,path='/');return res
@app.middleware('http')
async def security(r,call_next):
 if r.method not in ('GET','HEAD','OPTIONS'):
  mux_webhook=r.method=='POST' and r.url.path=='/api/webhooks/mux'
  if not mux_webhook:
   origin=r.headers.get('origin');expected=ORIGIN or str(r.base_url).rstrip('/')
   if origin!=expected:return JSONResponse({'detail':'Origin not allowed'},403)
   content_type=r.headers.get('content-type','')
   avatar_upload=r.method=='POST' and r.url.path=='/api/users/me/avatar'
   if avatar_upload:
    if not content_type.startswith('multipart/form-data'):return JSONResponse({'detail':'Multipart image upload required'},415)
   elif not content_type.startswith('application/json'):return JSONResponse({'detail':'JSON required'},415)
   try:
    limit=2500000 if avatar_upload else 1000000
    if int(r.headers.get('content-length','0'))>limit:return JSONResponse({'detail':'Request too large'},413)
   except ValueError:return JSONResponse({'detail':'Invalid request'},400)
  elif int(r.headers.get('content-length','0'))>1000000:return JSONResponse({'detail':'Request too large'},413)
 res=await call_next(r);res.headers['X-Content-Type-Options']='nosniff';res.headers['Referrer-Policy']='strict-origin-when-cross-origin';res.headers['X-Frame-Options']='DENY';res.headers['Content-Security-Policy']="default-src 'self'; script-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; media-src 'self' https: blob:; connect-src 'self' https://stream.mux.com https://*.mux.com; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'self'";res.headers['Cache-Control']='no-store' if r.url.path.startswith('/api/') else 'no-cache'
 if SECURE:res.headers['Strict-Transport-Security']='max-age=31536000'
 return res
@app.get('/api/me')
def me(r:Request):
 with db() as c:
  u=actor(c,r,False);ch=channel(c,u);b=c.execute('SELECT * FROM brands WHERE owner=?',(u['id'],)).fetchone() if u else None
  return {'user':userout(u),'channel':dict(ch) if ch else None,'brand':dict(b) if b else None,'onboarding_required':bool(u and not u['onboarding_completed']),'capabilities':{'billing':False,'payouts':False,'email_verification':False,'managed_live_ingest':False,'production_cockpit':bool(u and (u['role']=='creator' or u['admin'])),'external_social':False,'push':False,'sandbox_mode':SANDBOX_MODE,'sandbox_billing':SANDBOX_MODE}}
@app.get('/api/stream/status')
def stream_status(r:Request):
 with db() as c:
  u=actor(c,r,False);payload=live_status(c);event=configured_live_event(c);payload['authorized']=live_authorized(c,u,event);return payload
@app.get('/api/live/spotlight')
def live_spotlight_endpoint(r:Request):
 with db() as c:return live_spotlight(c,r)
@app.get('/api/stream/manifest')
def stream_manifest(r:Request):
 with db() as c:
  u=actor(c,r,False);event=configured_live_event(c);required=event['min_tier_rank'] if event else 1
  if not live_authorized(c,u,event):return JSONResponse({'authorized':False,'required_tier':required},status_code=403)
  values=mux_values();playback_id=values['MUX_PLAYBACK_ID'] or (event['mux_playback_id'] if event else '')
  playback_url=values['PRIMARY_HLS_PLAYBACK_URL'] or ('https://stream.mux.com/'+quote(playback_id,safe='')+'.m3u8' if playback_id else '')
  if not playback_url:return JSONResponse({'authorized':True,'status':'STANDBY','error':'Mux playback is not configured.'},status_code=503)
  state=live_status(c);return {'authorized':True,'playback_url':playback_url,'playback_id':playback_id,'status':state['status'],'active':state['active'],'live_event_id':event['id']}
def _cockpit_preflight(c,state):
 primary=probe_hls(state['primary_hls_url'])
 backup=probe_hls(state['backup_hls_url']) if state['backup_hls_url'] else {'configured':False,'reachable':False,'segments':False,'healthy':False,'detail':'Backup feed is not configured.'}
 values=mux_values();ingest={'provider':'mux','configured':bool(values['MUX_RTMP_URL'] and values['MUX_STREAM_KEY']),'credentials_server_side':bool(values['MUX_STREAM_KEY'])};schedule_ok=True;schedule_detail='No schedule restriction.'
 if state['countdown_enabled'] and state['countdown_until']:
  schedule_ok=state['countdown_until']>now();schedule_detail='Countdown is active.' if schedule_ok else 'Countdown has expired.'
 healthy=bool(primary['healthy'] or backup['healthy'])
 return {'broadcast_id':state['id'],'primary':primary,'backup':backup,'ingest':ingest,'schedule':{'valid':schedule_ok,'detail':schedule_detail},'healthy':healthy,'blocked':not (healthy and schedule_ok),'checked_at':now()}

@app.get('/api/owner/broadcast')
def owner_broadcast(r:Request,event_key:str='default'):
 with db() as c:
  u=actor(c,r);state=_owner_broadcast(c,u,event_key);return _broadcast_payload(c,state)

@app.post('/api/owner/broadcast/preflight')
def owner_broadcast_preflight(d:dict,r:Request):
 with db() as c:
  u=actor(c,r);state=_owner_broadcast(c,u,d.get('event_key','default'));return _cockpit_preflight(c,state)

@app.get('/api/owner/stream-check')
def owner_stream_check(r:Request,event_key:str='default'):
 with db() as c:
  u=actor(c,r);state=_owner_broadcast(c,u,event_key);return _cockpit_preflight(c,state)

@app.post('/api/owner/broadcast/go-live')
def owner_broadcast_go_live(d:dict,r:Request):
 with db() as c:
  u=actor(c,r);state=_owner_broadcast(c,u,d.get('event_key','default'));preflight=_cockpit_preflight(c,state)
  if preflight['blocked']:return JSONResponse({'detail':'Preflight must pass before going live.','preflight':preflight},status_code=409)
  source='primary' if preflight['primary']['healthy'] else 'backup';target=state['primary_hls_url'] if source=='primary' else state['backup_hls_url']
  state=_bump_broadcast(c,state['id'],publish_status='starting',playback_status='playback_starting',active_source=source,target=source,hls_segment_health='connecting');final_probe=probe_hls(target)
  if final_probe['healthy']:
   state=_bump_broadcast(c,state['id'],publish_status='publishing',playback_status='on_air',hls_segment_health='healthy');c.execute('UPDATE creator_societies SET is_live=1 WHERE id=?',(state['tenant_id'],));c.execute('UPDATE society_live_events SET is_live_now=1,updated=? WHERE society_id=?',(now(),state['tenant_id']))
   if not c.execute('SELECT 1 FROM broadcast_sessions WHERE broadcast_id=? AND ended IS NULL',(state['id'],)).fetchone():c.execute('INSERT INTO broadcast_sessions(broadcast_id,creator_id,started) VALUES(?,?,?)',(state['id'],u['id'],now()))
  else:state=_bump_broadcast(c,state['id'],publish_status='publishing',playback_status='playback_starting',hls_segment_health='waiting')
  audit(c,u,'broadcast.go_live',state['id']);return {'ok':True,'state':_broadcast_payload(c,state),'preflight':preflight,'probe':final_probe}

@app.post('/api/owner/broadcast/end')
def owner_broadcast_end(d:dict,r:Request):
 with db() as c:
  u=actor(c,r);state=_owner_broadcast(c,u,d.get('event_key','default'));_bump_broadcast(c,state['id'],publish_status='ending',playback_status='off_air',hls_segment_health='stopped');c.execute('UPDATE broadcast_sessions SET ended=?,analytics_closed=1 WHERE broadcast_id=? AND ended IS NULL',(now(),state['id']));c.execute('UPDATE creator_societies SET is_live=0 WHERE id=?',(state['tenant_id'],));c.execute('UPDATE society_live_events SET is_live_now=0,updated=? WHERE society_id=?',(now(),state['tenant_id']));state=_bump_broadcast(c,state['id'],publish_status='offline',playback_status='off_air',hls_segment_health='offline',active_source='primary',target='primary');audit(c,u,'broadcast.end',state['id']);return {'ok':True,'state':_broadcast_payload(c,state)}

@app.post('/api/owner/broadcast/switch-feed')
def owner_broadcast_switch_feed(d:dict,r:Request):
 with db() as c:
  u=actor(c,r);state=_owner_broadcast(c,u,d.get('event_key','default'));source=d.get('source','')
  if source not in ('primary','backup'):err(400,'Feed must be primary or backup.')
  if state['publish_status'] not in ('publishing','starting'):err(409,'Broadcast is not publishing.')
  url=state['primary_hls_url'] if source=='primary' else state['backup_hls_url'];probe=probe_hls(url)
  if not probe['healthy']:return JSONResponse({'detail':'The selected feed has no live segments.','probe':probe},status_code=409)
  state=_bump_broadcast(c,state['id'],active_source=source,target=source,hls_segment_health='healthy');audit(c,u,'broadcast.switch_feed.'+source,state['id']);return {'ok':True,'state':_broadcast_payload(c,state),'probe':probe}

@app.patch('/api/owner/broadcast/production')
def owner_broadcast_production(d:dict,r:Request):
 with db() as c:
  u=actor(c,r);state=_owner_broadcast(c,u,d.get('event_key','default'));latency=d.get('latency_mode',state['latency_mode']);relay=d.get('relay_enabled',bool(state['relay_enabled']));target=d.get('target',state['target'])
  if latency not in ('standard','low','ultra_low'):err(400,'Invalid latency mode.')
  if type(relay) is not bool or target not in ('primary','backup'):err(400,'Invalid production state.')
  audio=_json_object(state['audio_json'],DEFAULT_AUDIO);audio.update({'latency':latency,'relay':relay,'target':target});state=_bump_broadcast(c,state['id'],latency_mode=latency,relay_enabled=int(relay),target=target,audio_json=json.dumps(audio,separators=(',',':')));return {'ok':True,'state':_broadcast_payload(c,state)}

@app.patch('/api/owner/broadcast/audio')
def owner_broadcast_audio(d:dict,r:Request):
 with db() as c:
  u=actor(c,r);state=_owner_broadcast(c,u,d.get('event_key','default'));mic=d.get('mic_status',state['mic_status']);program=d.get('program_audio_status',state['program_audio_status'])
  if mic not in ('unknown','muted','ready','live') or program not in ('unknown','muted','ready','live'):err(400,'Invalid audio status.')
  audio=_json_object(state['audio_json'],DEFAULT_AUDIO);audio.update({'mic':mic,'program':program});state=_bump_broadcast(c,state['id'],mic_status=mic,program_audio_status=program,audio_json=json.dumps(audio,separators=(',',':')));return {'ok':True,'state':_broadcast_payload(c,state)}

@app.patch('/api/owner/broadcast/countdown')
def owner_broadcast_countdown(d:dict,r:Request):
 with db() as c:
  u=actor(c,r);state=_owner_broadcast(c,u,d.get('event_key','default'));enabled=d.get('enabled',False)
  if type(enabled) is not bool:err(400,'Invalid countdown enabled flag.')
  if not enabled:state=_bump_broadcast(c,state['id'],countdown_enabled=0,countdown_until=None,countdown_label='')
  else:
   duration=d.get('duration_seconds',0)
   if type(duration) is not int or not 1<=duration<=86400:err(400,'Countdown duration must be between 1 and 86400 seconds.')
   label=str(d.get('label','Going live soon')).strip()[:120] or 'Going live soon';state=_bump_broadcast(c,state['id'],countdown_enabled=1,countdown_until=now()+duration,countdown_label=label)
  return {'ok':True,'state':_broadcast_payload(c,state)}

def _apply_graphics(c,state,incoming):
 current=_json_object(state['graphics_json'],DEFAULT_GRAPHICS)
 if not isinstance(incoming,dict):err(400,'Graphics state must be an object.')
 for key in ('lower_third','slate','ticker'):
  if key not in incoming:continue
  item=incoming[key]
  if not isinstance(item,dict):err(400,'Each graphic must be an object.')
  merged=dict(current.get(key,{}))
  for field in ('enabled','title','subtitle','label','detail','text'):
   if field in item:
    if field=='enabled':
     if type(item[field]) is not bool:err(400,'Graphic enabled must be boolean.')
     merged[field]=item[field]
    else:merged[field]=str(item[field])[:240]
  current[key]=merged
 return _bump_broadcast(c,state['id'],graphics_json=json.dumps(current,separators=(',',':')))

@app.patch('/api/owner/broadcast/graphics')
def owner_broadcast_graphics(d:dict,r:Request):
 with db() as c:
  u=actor(c,r);state=_owner_broadcast(c,u,d.get('event_key','default'));state=_apply_graphics(c,state,d.get('graphics',d));return {'ok':True,'state':_broadcast_payload(c,state)}

@app.get('/api/owner/audio/mix-state')
def owner_audio_mix_state(r:Request,event_key:str='default'):
 with db() as c:
  u=actor(c,r);state=_owner_broadcast(c,u,event_key);return {'mic':state['mic_status'],'program':state['program_audio_status'],'latency':state['latency_mode'],'relay':bool(state['relay_enabled']),'target':state['target'],'revision':state['revision']}

@app.get('/api/overlay/state')
def overlay_state(r:Request,broadcast_id:int=0,event_key:str='default'):
 with db() as c:
  state=c.execute('SELECT * FROM broadcast_states WHERE id=?',(broadcast_id,)).fetchone() if broadcast_id else c.execute('SELECT * FROM broadcast_states WHERE event_key=? ORDER BY updated DESC LIMIT 1',(event_key,)).fetchone()
  if not state:return {'broadcast_id':None,'graphics':DEFAULT_GRAPHICS,'countdown':{'enabled':False,'remaining_seconds':0,'label':''},'revision':0}
  payload=_broadcast_payload(c,state);return {'broadcast_id':payload['broadcast_id'],'graphics':payload['graphics'],'countdown':payload['countdown'],'playback_status':payload['playback_status'],'revision':payload['revision']}

@app.put('/api/overlay/state')
@app.patch('/api/overlay/state')
def overlay_state_update(d:dict,r:Request):
 with db() as c:
  u=actor(c,r);state=_owner_broadcast(c,u,d.get('event_key','default'));state=_apply_graphics(c,state,d.get('graphics',d));return {'ok':True,'state':_broadcast_payload(c,state)}

@app.get('/api/realtime/broadcast')
def realtime_broadcast(r:Request,broadcast_id:int=0,event_key:str='default'):
 with db() as c:
  u=actor(c,r,False)
  if broadcast_id:state=c.execute('SELECT * FROM broadcast_states WHERE id=?',(broadcast_id,)).fetchone()
  elif u and u['role']=='creator':state=_owner_broadcast(c,u,event_key)
  else:state=c.execute('SELECT * FROM broadcast_states WHERE event_key=? ORDER BY updated DESC LIMIT 1',(event_key,)).fetchone()
  if not state:err(404,'Broadcast unavailable.')
  selected=state['id']
 def events():
  last=-1;started=time.time()
  while time.time()-started<20:
   with db() as c:
    current=c.execute('SELECT * FROM broadcast_states WHERE id=?',(selected,)).fetchone()
    if not current:return
    payload=_broadcast_payload(c,current)
   if payload['revision']!=last:
    last=payload['revision'];yield 'event: broadcast\ndata:'+json.dumps(payload,separators=(',',':'))+'\n\n'
   else:yield ': keep-alive\n\n'
   time.sleep(1)
 return StreamingResponse(events(),media_type='text/event-stream',headers={'Cache-Control':'no-cache','Connection':'keep-alive','X-Accel-Buffering':'no'})
@app.post('/api/webhooks/mux')
async def mux_webhook(r:Request):
 values=mux_values();secret=values['MUX_WEBHOOK_SECRET'];body=await r.body()
 if not secret:return JSONResponse({'ok':False,'detail':'Mux webhook verification is not configured.'},status_code=503)
 signature=r.headers.get('mux-signature','');parts=dict(item.split('=',1) for item in signature.split(',') if '=' in item);timestamp=parts.get('t','');provided=parts.get('v1','')
 try:timestamp_value=float(timestamp)
 except (TypeError,ValueError):return JSONResponse({'ok':False,'detail':'Invalid Mux webhook signature.'},status_code=401)
 if not provided or abs(time.time()-timestamp_value)>300:return JSONResponse({'ok':False,'detail':'Invalid Mux webhook signature.'},status_code=401)
 expected=hmac.new(secret.encode(),(timestamp+'.').encode()+body,hashlib.sha256).hexdigest()
 if not hmac.compare_digest(expected,provided):return JSONResponse({'ok':False,'detail':'Invalid Mux webhook signature.'},status_code=401)
 try:payload=json.loads(body.decode('utf-8'))
 except (UnicodeDecodeError,json.JSONDecodeError):return JSONResponse({'ok':False,'detail':'Invalid webhook JSON.'},status_code=400)
 event_type=str(payload.get('type',''));stream_id=str(payload.get('data',{}).get('id','') or payload.get('id',''));active=event_type=='video.live_stream.active'
 if event_type not in ('video.live_stream.active','video.live_stream.idle') or not stream_id:return {'ok':True,'ignored':True}
 with db() as c:
  event=c.execute('SELECT * FROM society_live_events WHERE mux_live_stream_id=?',(stream_id,)).fetchone()
  if not event:return JSONResponse({'ok':False,'detail':'Live event unavailable.'},status_code=404)
  c.execute('UPDATE society_live_events SET is_live_now=?,updated=? WHERE id=?',(int(active),now(),event['id']))
  state=c.execute('SELECT * FROM broadcast_states WHERE tenant_id=? ORDER BY updated DESC LIMIT 1',(event['society_id'],)).fetchone()
  if state:state=_bump_broadcast(c,state['id'],publish_status='publishing' if active else 'offline',playback_status='on_air' if active else 'off_air',hls_segment_health='webhook_active' if active else 'offline')
  return {'ok':True,'active':active,'live_event_id':event['id'],'broadcast_id':state['id'] if state else None}
@app.post('/api/register')
def register(d:dict,r:Request):
 email=val(d,'email',254).lower();handle=val(d,'handle',30).lower();name=val(d,'name',80);p=val(d,'password',128)
 if not re.fullmatch(r'[^\s@]+@[^\s@]+\.[^\s@]+',email) or not re.fullmatch(r'[a-z0-9_]{3,30}',handle) or len(p)<12:err(400,'Valid email, handle (3–30 letters/numbers/underscore) and 12-character password required.')
 try:
  with db() as c:
   rate(c,'register:'+r.client.host,10,3600);cur=c.execute('INSERT INTO users(email,handle,name,password,created) VALUES(?,?,?,?,?)',(email,handle,name,hashpass(p),now()));u=c.execute('SELECT * FROM users WHERE id=?',(cur.lastrowid,)).fetchone();ensure_sandbox_customer(c,u);response=session(c,u,JSONResponse(userout(u),201));user_id=u['id']
  securafin_sync_local('user',user_id);return response
 except sqlite3.IntegrityError:err(409,'Email or username already registered.')

@app.get('/api/auth/check-username')
def check_username(username:str=''):
 handle=username.strip().lower()
 available=bool(re.fullmatch(r'[a-z0-9_]{3,30}',handle))
 if available:
  with db() as c:available=not bool(c.execute('SELECT 1 FROM users WHERE handle=?',(handle,)).fetchone())
 return {'available':available}

@app.post('/api/users/me/avatar')
async def upload_onboarding_avatar(r:Request,file:UploadFile=File(...)):
 with db() as c:u=actor(c,r)
 content=await file.read(2_500_001)
 if len(content)>2_500_000:err(413,'Avatar must be 2.5 MB or smaller.')
 declared=(file.content_type or '').lower()
 if declared and declared not in ('image/png','image/jpeg','image/jpg','image/webp','image/x-png','application/octet-stream'):err(415,'Avatar must be PNG, JPG, or WEBP.')
 try:
  source=Image.open(io.BytesIO(content));source.verify();image_format=source.format;image=ImageOps.exif_transpose(Image.open(io.BytesIO(content)))
 except Exception:err(400,'The uploaded avatar is not a valid image.')
 if image.width<1 or image.height<1 or image.width>4096 or image.height>4096:err(400,'Avatar dimensions are not supported.')
 ext={'PNG':'png','JPEG':'jpg','WEBP':'webp'}.get(image_format)
 if not ext:err(415,'Avatar must be PNG, JPG, or WEBP.')
 avatar_dir=ROOT/'public'/'assets'/'avatars';avatar_dir.mkdir(parents=True,exist_ok=True)
 filename=f"user-{u['id']}-{secrets.token_hex(12)}.{ext}";path=avatar_dir/filename
 try:
  if ext=='jpg':image.convert('RGB').save(path,format='JPEG',quality=88,optimize=True)
  elif ext=='webp':image.save(path,format='WEBP',quality=88,method=6)
  else:image.save(path,format='PNG',optimize=True)
 except Exception:err(500,'Avatar could not be saved.')
 public_url='/assets/avatars/'+filename
 with db() as c:
  u=actor(c,r);c.execute('UPDATE users SET avatar_url=? WHERE id=?',(public_url,u['id']));audit(c,u,'onboarding.avatar',u['id'])
 return {'avatar_url':public_url}

@app.patch('/api/users/me/onboarding')
def update_onboarding(d:dict,r:Request):
 display_name=val(d,'display_name',80,False);bio=val(d,'bio',150,False);website=val(d,'website_url',500,False);interests=d.get('interests',[]);role=d.get('role','member');complete=d.get('complete',False)
 if not isinstance(interests,list) or len(interests)>20 or any(not isinstance(x,str) or not x.strip() or len(x.strip())>50 for x in interests):err(400,'Interests must be a list of up to 20 labels.')
 if not isinstance(complete,bool):err(400,'complete must be boolean.')
 if role not in ('member','creator'):err(400,'Choose a valid account role.')
 website=checkurl(website) if website else ''
 cleaned=[]
 for item in interests:
  label=item.strip()
  if label not in cleaned:cleaned.append(label)
 with db() as c:
  u=actor(c,r);current_name=display_name or u['name'];c.execute('UPDATE users SET name=?,bio=?,website_url=?,interests=?,interests_json=?,role=?,onboarding_completed=? WHERE id=?',(current_name,bio,website,', '.join(cleaned),json.dumps(cleaned),role,1 if complete else 0,u['id']));audit(c,u,'onboarding.complete' if complete else 'onboarding.save',u['id']);fresh=c.execute('SELECT * FROM users WHERE id=?',(u['id'],)).fetchone();result={'user':userout(fresh),'onboarding_completed':bool(fresh['onboarding_completed'])};user_id=u['id']
 securafin_sync_local('user',user_id);return result

@app.get('/api/users/suggested')
def suggested_users(r:Request,limit:int=20):
 if not 1<=limit<=50:err(400,'Invalid suggestion limit.')
 with db() as c:
  u=actor(c,r);uid=u['id'];rows=c.execute('''SELECT u.*,EXISTS(SELECT 1 FROM follows f WHERE f.follower_id=? AND f.following_id=u.id) AS following,EXISTS(SELECT 1 FROM channels ch WHERE ch.owner=u.id) AS creator,((SELECT COUNT(*) FROM follows f WHERE f.following_id=u.id)+(SELECT COUNT(*) FROM channel_follows cf JOIN channels ch ON ch.id=cf.channel_id WHERE ch.owner=u.id)) AS followers FROM users u WHERE u.id<>? AND NOT EXISTS(SELECT 1 FROM blocks b WHERE (b.user_id=? AND b.blocked_id=u.id) OR (b.blocked_id=? AND b.user_id=u.id)) ORDER BY creator DESC,u.id DESC LIMIT ?''',(uid,uid,uid,uid,limit)).fetchall()
  return [{'id':x['id'],'name':x['name'],'handle':x['handle'],'avatar_url':x['avatar_url'] or '','bio':x['bio'] or '','role':x['role'],'creator':bool(x['creator']),'followers':x['followers'],'following':bool(x['following'])} for x in rows]

@app.post('/api/users/{user_id}/follow')
def onboarding_follow(user_id:int,d:dict,r:Request):
 active=d.get('active') if isinstance(d,dict) else None
 with db() as c:
  u=actor(c,r);target=c.execute('SELECT * FROM users WHERE id=?',(user_id,)).fetchone()
  if not target or user_id==u['id']:err(404,'Account unavailable.')
  if mutually_blocked(c,u['id'],user_id):err(404,'Account unavailable.')
  exists=bool(c.execute('SELECT 1 FROM follows WHERE follower_id=? AND following_id=?',(u['id'],user_id)).fetchone())
  desired=(not exists) if active is None else active
  if type(desired) is not bool:err(400,'active must be boolean.')
  if desired:
   c.execute('INSERT OR IGNORE INTO follows(follower_id,following_id) VALUES(?,?)',(u['id'],user_id));ch=c.execute('SELECT id FROM channels WHERE owner=?',(user_id,)).fetchone()
   if ch:c.execute('INSERT OR IGNORE INTO channel_follows VALUES(?,?)',(u['id'],ch['id']))
   notice(c,user_id,u['id'],'follow',user_id)
  else:
   c.execute('DELETE FROM follows WHERE follower_id=? AND following_id=?',(u['id'],user_id));ch=c.execute('SELECT id FROM channels WHERE owner=?',(user_id,)).fetchone()
   if ch:c.execute('DELETE FROM channel_follows WHERE user_id=? AND channel_id=?',(u['id'],ch['id']))
  return {'following':desired}

@app.post('/api/login')
def login(d:dict,r:Request):
 email=val(d,'email',254).lower();p=val(d,'password',128)
 with db() as c:rate(c,'login:'+r.client.host,15,900)
 with db() as c:
  u=c.execute('SELECT * FROM users WHERE email=?',(email,)).fetchone();valid=passwd(p,u['password']) if u else passwd(p,'00'*16+':'+ '0'*128)
  if not u or not valid:err(401,'Invalid credentials.')
  return session(c,u,JSONResponse(userout(u)))
@app.post('/api/society/create')
def society_create(d:dict,r:Request):
 sandbox_only();name=val(d,'name',120);description=val(d,'description',1000,False);raw_slug=val(d,'slug',80,False)
 slug=re.sub(r'[^a-z0-9]+','-',(raw_slug or name).lower()).strip('-')[:70] or 'society'
 with db() as c:
  u=actor(c,r);existing=c.execute('SELECT * FROM creator_societies WHERE owner=?',(u['id'],)).fetchone()
  if existing:return {'id':existing['id'],'slug':existing['slug'],'name':existing['name'],'payouts_enabled':bool(existing['payouts_enabled']),'is_live':bool(existing['is_live']),'existing':True}
  if c.execute('SELECT 1 FROM creator_societies WHERE slug=?',(slug,)).fetchone():err(409,'Society slug is already in use.')
  ensure_sandbox_customer(c,u);ensure_creator_channel(c,u);t=now();sid=c.execute('INSERT INTO creator_societies(owner,slug,name,description,created) VALUES(?,?,?,?,?)',(u['id'],slug,name,description,t)).lastrowid;c.execute('UPDATE sandbox_billing SET account_id=? WHERE user_id=?',(sandbox_id('acct',sid),u['id']));audit(c,u,'sandbox.society.create',sid);result={'id':sid,'slug':slug,'name':name,'payouts_enabled':False,'is_live':False,'existing':False}
 securafin_sync_local('society',sid);return result
@app.post('/api/society/{sid}/payout-setup')
def society_payout_setup(sid:int,r:Request):
 sandbox_only()
 with db() as c:
  u=actor(c,r);s=c.execute('SELECT * FROM creator_societies WHERE id=? AND owner=?',(sid,u['id'])).fetchone()
  if not s:err(404,'Society unavailable.')
  ensure_sandbox_customer(c,u);c.execute('UPDATE creator_societies SET payouts_enabled=1,is_live=1 WHERE id=?',(sid,));c.execute('UPDATE sandbox_billing SET account_id=? WHERE user_id=?',(sandbox_id('acct',sid),u['id']));audit(c,u,'sandbox.society.payout_setup',sid);return {'society_id':sid,'payouts_enabled':True,'is_live':True,'account_id':sandbox_id('acct',sid)}
@app.post('/api/society/tiers')
def society_tier_create(d:dict,r:Request):
 sandbox_only();sid=num(d,'society_id',1);title=val(d,'title',120);description=val(d,'description',1000,False);amount=num(d,'amount_cents',1,100000000);rank=d.get('tier_rank',1)
 if type(rank) is not int or not 1<=rank<=1000:err(400,'Invalid tier_rank')
 with db() as c:
  u=actor(c,r);s=c.execute('SELECT * FROM creator_societies WHERE id=? AND owner=?',(sid,u['id'])).fetchone()
  if not s:err(404,'Society unavailable.')
  ch=ensure_creator_channel(c,u);t=now();product=sandbox_id('prod',str(sid)+':'+title);price=sandbox_id('price',str(sid)+':'+title);cur=c.execute('INSERT INTO records(kind,owner,channel_id,title,body,extra,visibility,state,created,updated) VALUES(?,?,?,?,?,?,?,?,?,?)',( 'tier',u['id'],ch['id'],title,description,json.dumps({'amount_cents':amount,'currency':'USD','sandbox_product_id':product,'sandbox_price_id':price}),'members','published',t,t));rid=cur.lastrowid;tid=c.execute('INSERT INTO society_tiers(society_id,record_id,title,description,amount_cents,tier_rank,product_id,price_id,created) VALUES(?,?,?,?,?,?,?,?,?)',(sid,rid,title,description,amount,rank,product,price,t)).lastrowid;audit(c,u,'sandbox.society.tier.create',tid);result={'id':tid,'record_id':rid,'product_id':product,'price_id':price,'title':title,'amount_cents':amount}
 securafin_sync_local('tier',tid);return result
@app.post('/api/socialite/register')
def socialite_register(d:dict,r:Request):
 sandbox_only();sid=num(d,'society_id',1);tid=num(d,'tier_id',1)
 with db() as c:
  u=actor(c,r);tier=c.execute('SELECT * FROM society_tiers WHERE id=? AND society_id=?',(tid,sid)).fetchone();s=c.execute('SELECT * FROM creator_societies WHERE id=?',(sid,)).fetchone()
  if not tier or not s:err(404,'Society tier unavailable.')
  if s['owner']==u['id']:err(400,'Creator cannot join their own Society.')
  ensure_sandbox_customer(c,u);m=c.execute('SELECT * FROM socialite_memberships WHERE user_id=? AND society_id=?',(u['id'],sid)).fetchone()
  if m:return {'id':m['id'],'status':m['status'],'subscription_id':m['subscription_id'],'existing':True}
  sub=sandbox_id('sub',str(u['id'])+':'+str(sid));mid=c.execute('INSERT INTO socialite_memberships(user_id,society_id,tier_id,status,customer_id,subscription_id,created) VALUES(?,?,?,?,?,?,?)',(u['id'],sid,tid,'pending',sandbox_id('cus',u['id']),sub,now())).lastrowid;audit(c,u,'sandbox.socialite.register',mid);result={'id':mid,'status':'pending','subscription_id':sub,'existing':False}
 securafin_sync_local('membership',mid);return result
@app.post('/api/sandbox/membership/grant')
def sandbox_membership_grant(d:dict,r:Request):
 sandbox_only();rid=num(d,'record_id',1)
 with db() as c:
  u=actor(c,r);tier=c.execute('SELECT t.*,s.owner,s.name society_name FROM society_tiers t JOIN creator_societies s ON s.id=t.society_id JOIN records r ON r.id=t.record_id WHERE t.record_id=? AND r.kind=\'tier\' AND r.state=\'published\'',(rid,)).fetchone()
  if not tier:err(404,'Membership tier unavailable.')
  customer=ensure_sandbox_customer(c,u);membership=c.execute('SELECT * FROM socialite_memberships WHERE user_id=? AND society_id=?',(u['id'],tier['society_id'])).fetchone();sub=membership['subscription_id'] if membership else sandbox_id('sub','grant:'+str(u['id'])+':'+str(tier['society_id']))
  if membership:c.execute("UPDATE socialite_memberships SET tier_id=?,status='active',customer_id=? WHERE id=?",(tier['id'],customer['customer_id'],membership['id']));mid=membership['id']
  else:mid=c.execute('INSERT INTO socialite_memberships(user_id,society_id,tier_id,status,customer_id,subscription_id,created) VALUES(?,?,?,?,?,?,?)',(u['id'],tier['society_id'],tier['id'],'active',customer['customer_id'],sub,now())).lastrowid
  c.execute('INSERT INTO entitlements(user_id,tier_id,expires) VALUES(?,?,?) ON CONFLICT(user_id,tier_id) DO UPDATE SET expires=excluded.expires',(u['id'],rid,now()+365*86400));audit(c,u,'sandbox.socialite.quick_grant',mid);result={'ok':True,'membership_id':mid,'society_id':tier['society_id'],'tier_id':tier['id'],'record_id':rid,'status':'active','authorized':True,'quick_grant':True}
 securafin_sync_local('membership',mid);return result
@app.post('/api/sandbox/stripe/simulate-event')
def sandbox_stripe_event(d:dict,r:Request):
 sandbox_only();event_type=val(d,'event_type',80);mid=num(d,'membership_id',1);event_id=val(d,'event_id',120,False) or sandbox_id('evt',event_type+':'+str(mid))
 if event_type not in ('checkout.session.completed','customer.subscription.deleted'):err(400,'Unsupported sandbox event.')
 with db() as c:
  u=actor(c,r);m=c.execute('SELECT m.*,s.owner,t.record_id FROM socialite_memberships m JOIN creator_societies s ON s.id=m.society_id JOIN society_tiers t ON t.id=m.tier_id WHERE m.id=?',(mid,)).fetchone()
  if not m or u['id'] not in (m['user_id'],m['owner']):err(404,'Membership unavailable.')
  duplicate=bool(c.execute('SELECT 1 FROM sandbox_stripe_events WHERE event_id=?',(event_id,)).fetchone())
  if not duplicate:
   c.execute('INSERT INTO sandbox_stripe_events(event_id,event_type,payload,created) VALUES(?,?,?,?)',(event_id,event_type,json.dumps({'membership_id':mid}),now()))
   if event_type=='checkout.session.completed':
    c.execute("UPDATE socialite_memberships SET status='active' WHERE id=?",(mid,));c.execute('INSERT INTO entitlements(user_id,tier_id,expires) VALUES(?,?,?) ON CONFLICT(user_id,tier_id) DO UPDATE SET expires=excluded.expires',(m['user_id'],m['record_id'],now()+365*86400))
   else:
    c.execute("UPDATE socialite_memberships SET status='cancelled' WHERE id=?",(mid,));c.execute('DELETE FROM entitlements WHERE user_id=? AND tier_id=?',(m['user_id'],m['record_id']))
  result={'ok':True,'event_id':event_id,'event_type':event_type,'membership_id':mid,'status':c.execute('SELECT status FROM socialite_memberships WHERE id=?',(mid,)).fetchone()[0],'duplicate':duplicate};securafin_sync_membership(c,mid);return result
@app.get('/api/sandbox/billing')
def sandbox_billing(r:Request):
 sandbox_only()
 with db() as c:
  u=actor(c,r);ensure_sandbox_customer(c,u);return {'provider':'stripe-test' if os.getenv('STRIPE_SECRET_KEY','').startswith('sk_test_') else 'local','customer':dict(c.execute('SELECT * FROM sandbox_billing WHERE user_id=?',(u['id'],)).fetchone()),'societies':[dict(x) for x in c.execute('SELECT id,name,slug,payouts_enabled,is_live FROM creator_societies WHERE owner=? ORDER BY id DESC',(u['id'],))],'memberships':[dict(x) for x in c.execute('SELECT m.id,m.status,m.subscription_id,m.society_id,s.name society_name,t.title,t.amount_cents FROM socialite_memberships m JOIN creator_societies s ON s.id=m.society_id JOIN society_tiers t ON t.id=m.tier_id WHERE m.user_id=? ORDER BY m.id DESC',(u['id'],))]}
@app.get('/api/society/{sid}/payout')
def sandbox_payout(sid:int,r:Request):
 sandbox_only()
 with db() as c:
  u=actor(c,r);s=c.execute('SELECT * FROM creator_societies WHERE id=? AND owner=?',(sid,u['id'])).fetchone()
  if not s:err(404,'Society unavailable.')
  b=ensure_sandbox_customer(c,u);return {'society_id':sid,'payouts_enabled':bool(s['payouts_enabled']),'is_live':bool(s['is_live']),'account_id':b['account_id'] or sandbox_id('acct',sid),'provider':'local'}
@app.post('/api/logout')
def logout(r:Request):
 with db() as c:c.execute('DELETE FROM sessions WHERE token=?',(tokenhash(r.cookies.get('sir_session','')),))
 res=JSONResponse({'ok':True});res.delete_cookie('sir_session',path='/');return res
@app.post('/api/profile')
def profile(d:dict,r:Request):
 with db() as c:
  u=actor(c,r);c.execute('UPDATE users SET name=?,bio=?,interests=?,alerts=? WHERE id=?',(val(d,'name',80),val(d,'bio',500,False),val(d,'interests',300,False),int(d.get('alerts') is True),u['id']));return {'ok':True}
@app.post('/api/channel')
def makechannel(d:dict,r:Request):
 h=val(d,'handle',30).lower()
 if not re.fullmatch(r'[a-z0-9_]{3,30}',h):err(400,'Invalid channel handle.')
 try:
  with db() as c:
   u=actor(c,r);old=channel(c,u);name=val(d,'name',100);bio=val(d,'bio',1000);cat=val(d,'category',60)
   if old:c.execute('UPDATE channels SET name=?,handle=?,bio=?,category=? WHERE owner=?',(name,h,bio,cat,u['id']))
   else:c.execute('INSERT INTO channels(owner,name,handle,bio,category,created) VALUES(?,?,?,?,?,?)',(u['id'],name,h,bio,cat,now()))
   audit(c,u,'channel.save');return {'ok':True}
 except sqlite3.IntegrityError:err(409,'Channel handle is already in use.')
@app.get('/api/channels')
def channels(r:Request,q:str=''):
 with db() as c:
  u=actor(c,r,False);uid=u['id'] if u else 0;return [dict(x) for x in c.execute('SELECT ch.*, (SELECT COUNT(*) FROM channel_follows WHERE channel_id=ch.id) followers, EXISTS(SELECT 1 FROM channel_follows WHERE user_id=? AND channel_id=ch.id) following FROM channels ch WHERE (ch.name LIKE ? OR ch.handle LIKE ? OR ch.category LIKE ?) AND NOT EXISTS(SELECT 1 FROM blocks WHERE (user_id=? AND blocked_id=ch.owner) OR (blocked_id=? AND user_id=ch.owner)) ORDER BY created DESC LIMIT 100',(uid,*(['%'+q[:100]+'%']*3),uid,uid))]
@app.post('/api/follow/{cid}')
def follow(cid:int,r:Request,d:dict=None):
 with db() as c:
  u=actor(c,r);ch=c.execute('SELECT * FROM channels WHERE id=?',(cid,)).fetchone()
  if not ch:err(404,'Channel not found.')
  if ch['owner']==u['id']:err(400,'Cannot follow your own channel.')
  if c.execute('SELECT 1 FROM blocks WHERE (user_id=? AND blocked_id=?) OR (user_id=? AND blocked_id=?)',(u['id'],ch['owner'],ch['owner'],u['id'])).fetchone():err(404,'Creator unavailable.')
  rate(c,'follow:'+str(u['id']),90,60)
  if d and 'active' in d:
   if type(d['active']) is not bool:err(400,'active must be boolean.')
   if d['active']:
    if c.execute('INSERT OR IGNORE INTO channel_follows VALUES(?,?)',(u['id'],cid)).rowcount:notice(c,ch['owner'],u['id'],'follow',cid)
   else:c.execute('DELETE FROM channel_follows WHERE user_id=? AND channel_id=?',(u['id'],cid))
   return {'following':d['active']}
  if c.execute('DELETE FROM channel_follows WHERE user_id=? AND channel_id=?',(u['id'],cid)).rowcount:return {'following':False}
  c.execute('INSERT INTO channel_follows VALUES(?,?)',(u['id'],cid));notice(c,ch['owner'],u['id'],'follow',cid);return {'following':True}
PUBLIC={'post','article','live','event','tier','product','giving','campaign'}
CREATOR={'article','live','event','tier','product','giving','contact','collab'}
KINDS=PUBLIC|{'contact','collab'}
def access(c,x,u,include_draft=False):
 if not x or x['state']=='archived':return False
 if c.execute('SELECT 1 FROM social_details WHERE record_id=? AND expires>0 AND expires<=?',(x['id'],now())).fetchone():return False
 uid=u['id'] if u else 0
 if u and c.execute('SELECT 1 FROM social_details d JOIN social_circles sc ON sc.id=d.circle_id JOIN blocks b ON (b.user_id=? AND b.blocked_id=sc.owner) OR (b.blocked_id=? AND b.user_id=sc.owner) WHERE d.record_id=?',(uid,uid,x['id'])).fetchone():return False
 if x['owner']==uid:return True
 if x['kind']=='collab':return uid==json.loads(x['extra']).get('target')
 if x['kind'] not in PUBLIC or x['state']!='published':return False
 if x['kind']=='tier':return True
 if u and c.execute('SELECT 1 FROM blocks WHERE (user_id=? AND blocked_id=?) OR (user_id=? AND blocked_id=?)',(uid,x['owner'],x['owner'],uid)).fetchone():return False
 if x['visibility']=='members':return bool(u and c.execute('SELECT 1 FROM entitlements e JOIN records t ON t.id=e.tier_id WHERE e.user_id=? AND e.expires>? AND t.channel_id=? AND t.kind=\'tier\' AND t.state=\'published\'',(uid,now(),x['channel_id'])).fetchone())
 return True
def publicrec(c,x,u):
 if not access(c,x,u):return None
 a=dict(x);a['extra']=json.loads(a['extra']);a['owner_name']=c.execute('SELECT name FROM users WHERE id=?',(x['owner'],)).fetchone()[0];a['likes']=c.execute("SELECT COUNT(*) FROM actions WHERE record_id=? AND kind='like'",(x['id'],)).fetchone()[0]
 if x['kind']=='tier':
  tier=c.execute('SELECT t.society_id,t.id,s.name AS society_name FROM society_tiers t JOIN creator_societies s ON s.id=t.society_id WHERE t.record_id=?',(x['id'],)).fetchone()
  if tier:a['society_id']=tier['society_id'];a['tier_id']=tier['id'];a['society_name']=tier['society_name']
 return a
def getrec(c,rid):return c.execute('SELECT * FROM records WHERE id=?',(rid,)).fetchone()
def checkurl(s):
 if s and (urlparse(s).scheme!='https' or not urlparse(s).hostname):err(400,'Use an HTTPS URL.')
 return s
@app.get('/api/records')
def records(r:Request,kind:str='',scope:str='public',q:str='',channel_id:int=0,offset:int=0):
 if kind and kind not in KINDS:err(400,'Unknown content type.')
 with db() as c:
  u=actor(c,r,scope in ('mine','saved','following','inbox'));uid=u['id'] if u else 0;cl=[];p=[]
  if kind:cl.append('kind=?');p.append(kind)
  if channel_id:cl.append('channel_id=?');p.append(channel_id)
  if q:cl.append('(title LIKE ? OR body LIKE ?)');p.extend(['%'+q[:100]+'%']*2)
  if scope=='mine':cl.append('owner=?');p.append(uid)
  elif scope=='inbox':cl.append("kind='collab' AND json_extract(extra,'$.target')=?");p.append(uid)
  else:
   cl.append("kind IN ('post','article','live','event','tier','product','giving','campaign') AND state='published' AND NOT EXISTS(SELECT 1 FROM social_details WHERE record_id=records.id AND format='story')")
   if scope=='following':cl.append('(channel_id IN (SELECT channel_id FROM channel_follows WHERE user_id=?) OR owner IN (SELECT following_id FROM follows WHERE follower_id=?))');p.extend([uid,uid])
   if scope=='saved':cl.append("id IN (SELECT record_id FROM actions WHERE user_id=? AND kind='save')");p.append(uid)
  rows=c.execute('SELECT * FROM records WHERE '+(' AND '.join(cl) or '1=1')+' ORDER BY created DESC,id DESC LIMIT 100 OFFSET ?',(*p,max(0,offset))).fetchall();return [a for x in rows if (a:=publicrec(c,x,u)) is not None]
@app.get('/api/catalog')
def catalog(r:Request, view:str='all', q:str='', before:int=0, limit:int=24):
 if view not in ('all','watch','join','upcoming','replays','videos','following','saved'):err(400,'Unknown catalog view.')
 limit=max(1,min(48,limit))
 with db() as c:
  u=actor(c,r,view in ('following','saved'));uid=u['id'] if u else 0
  cl=["kind='live'","state='published'"];params=[]
  fmt="COALESCE(json_extract(extra,'$.format'),'broadcast')"
  source="COALESCE(json_extract(extra,'$.source'),'')"
  if view=='watch':cl.append(source+"<>''")
  if view=='join':cl.extend([fmt+"='broadcast'",source+"<>''"])
  if view=='upcoming':cl.extend([fmt+"='broadcast'",source+"=''","COALESCE(json_extract(extra,'$.schedule'),'')<>''"])
  if view=='replays':cl.append(fmt+"='replay'")
  if view=='videos':cl.append(fmt+"='video'")
  if view=='following':cl.append('(channel_id IN (SELECT channel_id FROM channel_follows WHERE user_id=?) OR owner IN (SELECT following_id FROM follows WHERE follower_id=?))');params.extend([uid,uid])
  if view=='saved':cl.append("id IN (SELECT record_id FROM actions WHERE user_id=? AND kind='save')");params.append(uid)
  if before>0:cl.append('id<?');params.append(before)
  if q.strip():cl.append('(title LIKE ? OR body LIKE ?)');params.extend(['%'+q.strip()[:100]+'%']*2)
  items=[]
  for x in c.execute('SELECT * FROM records WHERE '+' AND '.join(cl)+' ORDER BY id DESC',params):
   a=publicrec(c,x,u)
   if a is not None:items.append(a)
   if len(items)>limit:break
  return {'items':items[:limit],'next':items[limit-1]['id'] if len(items)>limit else None}
@app.get('/api/memberships')
def memberships(r:Request):
 with db() as c:
  u=actor(c,r);return [dict(x) for x in c.execute("SELECT t.id,t.title,t.state,t.extra,e.expires,ch.name AS channel_name FROM entitlements e JOIN records t ON t.id=e.tier_id LEFT JOIN channels ch ON ch.id=t.channel_id WHERE e.user_id=? AND t.kind='tier' ORDER BY e.expires DESC",(u['id'],))]
@app.get('/api/records/{rid}')
def record(rid:int,r:Request):
 with db() as c:
  u=actor(c,r,False);x=publicrec(c,getrec(c,rid),u) if getrec(c,rid) else None
  if not x:err(404,'Content unavailable or restricted.')
  return x
@app.post('/api/records')
def create(d:dict,r:Request):return save_record(d,r)
@app.put('/api/records/{rid}')
def update(rid:int,d:dict,r:Request):return save_record(d,r,rid)
def save_record(d,r,rid=None):
 kind=val(d,'kind',20)
 if kind not in KINDS:err(400,'Unknown content type.')
 title=val(d,'title',160);body=val(d,'body',20000,False);vis=val(d,'visibility',12,False) or 'public';state=val(d,'state',12,False) or 'published';e=d.get('extra',{})
 if not isinstance(e,dict) or vis not in ('public','members') or state not in ('draft','published','ended'):err(400,'Invalid content settings.')
 if vis=='members' and kind not in ('post','article','live'):err(400,'This content cannot be member-only.')
 if state=='ended' and kind!='live':err(400,'Only live sessions can end.')
 clean={}
 if kind in ('post','article'):clean={'media':checkurl(val(e,'media',1000,False))}
 if kind=='live':
  fmt=val(e,'format',20,False) or 'broadcast'
  if fmt not in ('broadcast','replay','video'):err(400,'Invalid video format.')
  clean={'source':checkurl(val(e,'source',1000,False)),'schedule':val(e,'schedule',80,False),'media':checkurl(val(e,'media',1000,False)),'format':fmt}
  if state=='published' and fmt in ('replay','video') and not clean['source']:err(400,'A playback URL is required for a published recording.')
 if kind=='event':clean={'schedule':val(e,'schedule',80),'location':val(e,'location',250)}
 if kind in ('tier','product','giving','campaign'):clean={'amount_cents':num(e,'amount_cents',1),'currency':'USD'}
 if kind=='product':clean['media']=checkurl(val(e,'media',1000,False))
 if kind=='contact':clean={'email':val(e,'email',254),'consent':e.get('consent') is True}
 if kind=='collab':clean={'target':num(e,'target',1),'split':num(e,'split',0,100),'decision':'pending'}
 with db() as c:
  u=actor(c,r);ch=channel(c,u);rate(c,'write:'+str(u['id']),120,60)
  if kind in CREATOR and not ch:err(403,'Create a channel first.')
  if kind=='campaign' and not c.execute('SELECT 1 FROM brands WHERE owner=?',(u['id'],)).fetchone():err(403,'Register a brand first.')
  if vis=='members' and not ch:err(403,'Creator channel required.')
  if kind=='contact':vis='public';state='draft'
  if kind=='collab':
   if rid:err(400,'Collaboration proposals cannot be edited; submit a new proposal.')
   if clean['target']==u['id'] or not c.execute('SELECT 1 FROM channels WHERE owner=?',(clean['target'],)).fetchone():err(400,'Select another creator.')
  if rid:
   x=getrec(c,rid)
   if not x or x['owner']!=u['id'] or x['kind']!=kind:err(404,'Record not found.')
   if x['state'] in ('hidden','archived'):err(403,'Removed or moderated content cannot be republished.')
   sd=c.execute('SELECT * FROM social_details WHERE record_id=?',(rid,)).fetchone()
   if sd:
    if sd['expires'] and sd['expires']<=now():err(400,'Expired stories cannot be republished.')
    if sd['format']=='story' and (vis!='public' or state!='published'):err(400,'Stories remain public until expiry.')
    if sd['circle_id'] and vis!='public':err(400,'Public circle posts must remain public.')
    if sd['format'] in ('photo','story'):clean['media']=sd['media']
   c.execute('UPDATE records SET title=?,body=?,extra=?,visibility=?,state=?,updated=? WHERE id=?',(title,body,json.dumps(clean),vis,state,now(),rid))
  else:rid=c.execute('INSERT INTO records(kind,owner,channel_id,title,body,extra,visibility,state,created,updated) VALUES(?,?,?,?,?,?,?,?,?,?)',(kind,u['id'],ch['id'] if ch else None,title,body,json.dumps(clean),vis,state,now(),now())).lastrowid
  
  if state=='published':c.execute("UPDATE social_schedule SET status='cancelled',reason='Published manually',updated=? WHERE record_id=? AND status='pending'",(now(),rid))
  audit(c,u,kind+'.save',rid);return {'id':rid}
@app.post('/api/records/{rid}/action')
def action(rid:int,d:dict,r:Request):
 k=val(d,'kind',20)
 if k not in ('like','save','rsvp','repost'):err(400,'Unknown action.')
 with db() as c:
  u=actor(c,r);x=getrec(c,rid)
  if not access(c,x,u) or x['kind'] not in PUBLIC or x['state']!='published':err(404,'Content unavailable.')
  if k=='rsvp' and x['kind']!='event':err(400,'Not an event.')
  if k=='rsvp' and json.loads(x['extra']).get('amount_cents'):err(409,'Paid event checkout is not configured.')
  rate(c,'action:'+str(u['id']),120,60)
  if 'active' in d:
   if type(d['active']) is not bool:err(400,'active must be boolean.')
   if d['active']:
    if c.execute('INSERT OR IGNORE INTO actions VALUES(?,?,?,?)',(u['id'],rid,k,now())).rowcount and k in ('like','repost'):notice(c,x['owner'],u['id'],k,rid)
   else:c.execute('DELETE FROM actions WHERE user_id=? AND record_id=? AND kind=?',(u['id'],rid,k))
   return {'active':d['active']}
  if c.execute('DELETE FROM actions WHERE user_id=? AND record_id=? AND kind=?',(u['id'],rid,k)).rowcount:return {'active':False}
  c.execute('INSERT INTO actions VALUES(?,?,?,?)',(u['id'],rid,k,now()));
  if k in ('like','repost'):notice(c,x['owner'],u['id'],k,rid)
  return {'active':True}
@app.get('/api/records/{rid}/comments')
def comments(rid:int,r:Request):
 with db() as c:
  u=actor(c,r,False);uid=u['id'] if u else 0
  if not access(c,getrec(c,rid),u):err(404,'Content unavailable.')
  return [dict(x) for x in c.execute('SELECT m.id,m.body,m.created,m.owner,u.name FROM comments m JOIN users u ON u.id=m.owner WHERE m.record_id=? AND m.hidden=0 AND NOT EXISTS(SELECT 1 FROM blocks WHERE (user_id=? AND blocked_id=m.owner) OR (blocked_id=? AND user_id=m.owner)) ORDER BY m.id DESC LIMIT 100',(rid,uid,uid))][::-1]
@app.post('/api/records/{rid}/comments')
def comment(rid:int,d:dict,r:Request):
 body=val(d,'body',1000)
 with db() as c:
  u=actor(c,r);x=getrec(c,rid)
  if not access(c,x,u) or x['kind'] not in ('post','article','live') or x['state']!='published':err(404,'Conversation unavailable.')
  rate(c,'chat:'+str(u['id']),30,60);c.execute('INSERT INTO comments(record_id,owner,body,created) VALUES(?,?,?,?)',(rid,u['id'],body,now()));notice(c,x['owner'],u['id'],'comment',rid);return {'ok':True}
@app.post('/api/records/{rid}/report')
def report(rid:int,d:dict,r:Request):
 with db() as c:
  u=actor(c,r)
  if not access(c,getrec(c,rid),u):err(404,'Content unavailable.')
  rate(c,'report:'+str(u['id']),20,3600);c.execute('INSERT INTO reports(reporter,record_id,reason,created) VALUES(?,?,?,?)',(u['id'],rid,val(d,'reason',500),now()));return {'ok':True}
@app.post('/api/block/{uid}')
def block(uid:int,r:Request):
 with db() as c:
  u=actor(c,r)
  if uid==u['id'] or not c.execute('SELECT 1 FROM users WHERE id=?',(uid,)).fetchone():err(400,'Invalid account.')
  if c.execute('DELETE FROM blocks WHERE user_id=? AND blocked_id=?',(u['id'],uid)).rowcount:return {'blocked':False}
  c.execute('INSERT INTO blocks VALUES(?,?)',(u['id'],uid));c.execute('DELETE FROM channel_follows WHERE (user_id=? AND channel_id IN (SELECT id FROM channels WHERE owner=?)) OR (user_id=? AND channel_id IN (SELECT id FROM channels WHERE owner=?))',(u['id'],uid,uid,u['id']));c.execute('DELETE FROM follows WHERE (follower_id=? AND following_id=?) OR (follower_id=? AND following_id=?)',(u['id'],uid,uid,u['id']));return {'blocked':True}
@app.post('/api/brand')
def brand(d:dict,r:Request):
 with db() as c:
  u=actor(c,r);c.execute('INSERT INTO brands VALUES(?,?,?) ON CONFLICT(owner) DO UPDATE SET name=excluded.name,description=excluded.description',(u['id'],val(d,'name',100),val(d,'description',1000)));return {'ok':True}
@app.post('/api/collab/{rid}')
def collab(rid:int,d:dict,r:Request):
 decision=val(d,'decision',12)
 if decision not in ('accepted','declined'):err(400,'Invalid decision.')
 with db() as c:
  u=actor(c,r);x=getrec(c,rid)
  if not x or x['kind']!='collab':err(404,'Not found.')
  e=json.loads(x['extra'])
  if e['target']!=u['id']:err(403,'Not the recipient.')
  if e['decision']!='pending':err(409,'Already decided.')
  e['decision']=decision;c.execute('UPDATE records SET extra=?,updated=? WHERE id=?',(json.dumps(e),now(),rid));audit(c,u,'collab.'+decision,rid);return {'ok':True}
@app.get('/api/dashboard')
def dashboard(r:Request):
 with db() as c:
  u=actor(c,r);uid=u['id'];ch=channel(c,u);counts={k:v for k,v in c.execute('SELECT kind,COUNT(*) FROM records WHERE owner=? GROUP BY kind',(uid,))};balance=c.execute('SELECT COALESCE(SUM(amount),0) FROM ledger WHERE user_id=?',(uid,)).fetchone()[0];return {'counts':counts,'followers':c.execute('SELECT COUNT(*) FROM channel_follows WHERE channel_id=?',(ch['id'] if ch else 0,)).fetchone()[0],'following':c.execute('SELECT COUNT(*) FROM channel_follows WHERE user_id=?',(uid,)).fetchone()[0]+c.execute('SELECT COUNT(*) FROM follows WHERE follower_id=?',(uid,)).fetchone()[0],'likes':c.execute("SELECT COUNT(*) FROM actions a JOIN records r ON r.id=a.record_id WHERE r.owner=? AND a.kind='like'",(uid,)).fetchone()[0],'balance':balance,'launch_rsvp':bool(c.execute('SELECT 1 FROM launch_rsvps WHERE user_id=?',(uid,)).fetchone()),'ledger':[dict(x) for x in c.execute('SELECT amount,reference,created FROM ledger WHERE user_id=? ORDER BY id DESC LIMIT 100',(uid,))],'rsvps':[dict(x) for x in c.execute("SELECT r.id,r.title FROM records r JOIN actions a ON a.record_id=r.id WHERE a.user_id=? AND a.kind='rsvp' AND r.state='published' AND NOT EXISTS(SELECT 1 FROM blocks b WHERE (b.user_id=a.user_id AND b.blocked_id=r.owner) OR (b.blocked_id=a.user_id AND b.user_id=r.owner))",(uid,))]}
@app.get('/api/contacts/export')
def export(r:Request):
 with db() as c:
  u=actor(c,r);f=io.StringIO();w=csv.writer(f);w.writerow(['name','email','notes']);
  def safe(s):return "'"+s if s.startswith(('=','+','-','@','\t','\r')) else s
  for x in c.execute("SELECT * FROM records WHERE owner=? AND kind='contact'",(u['id'],)):
   e=json.loads(x['extra']);
   if e.get('consent'):w.writerow([safe(x['title']),safe(e['email']),safe(x['body'])])
  return Response(f.getvalue(),media_type='text/csv',headers={'Content-Disposition':'attachment; filename=contacts.csv'})
@app.get('/api/admin')
def admin(r:Request):
 with db() as c:
  u=actor(c,r)
  if not u['admin']:err(403,'Administrator access required.')
  return {'users':c.execute('SELECT COUNT(*) FROM users').fetchone()[0],'channels':c.execute('SELECT COUNT(*) FROM channels').fetchone()[0],'reports':[dict(x) for x in c.execute('SELECT p.*,r.title FROM reports p JOIN records r ON r.id=p.record_id ORDER BY p.id DESC LIMIT 100')],'audit':[dict(x) for x in c.execute('SELECT * FROM audit ORDER BY id DESC LIMIT 100')]}
@app.post('/api/admin/report/{rid}')
def moderate(rid:int,d:dict,r:Request):
 with db() as c:
  u=actor(c,r)
  if not u['admin']:err(403,'Administrator access required.')
  x=c.execute('SELECT * FROM reports WHERE id=?',(rid,)).fetchone();decision=val(d,'decision',20)
  if not x or decision not in ('dismiss','hide'):err(400,'Invalid moderation action.')
  if decision=='hide':c.execute("UPDATE records SET state='hidden' WHERE id=?",(x['record_id'],))
  c.execute('UPDATE reports SET status=? WHERE id=?',(decision,rid));audit(c,u,'moderation.'+decision,x['record_id']);return {'ok':True}
# V4 / Social Strip: additive schema, no seeded content.
with db() as c:
 c.executescript('''
 CREATE TABLE IF NOT EXISTS social_circles(id INTEGER PRIMARY KEY,owner INTEGER NOT NULL REFERENCES users(id),name TEXT NOT NULL,description TEXT NOT NULL,created INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS social_circle_members(circle_id INTEGER REFERENCES social_circles(id),user_id INTEGER REFERENCES users(id),created INTEGER NOT NULL,PRIMARY KEY(circle_id,user_id));
 CREATE TABLE IF NOT EXISTS social_details(record_id INTEGER PRIMARY KEY REFERENCES records(id),format TEXT NOT NULL DEFAULT 'text',media TEXT NOT NULL DEFAULT '',source TEXT NOT NULL DEFAULT '',options TEXT NOT NULL DEFAULT '[]',expires INTEGER NOT NULL DEFAULT 0,circle_id INTEGER REFERENCES social_circles(id));
 CREATE TABLE IF NOT EXISTS social_votes(record_id INTEGER REFERENCES social_details(record_id),user_id INTEGER REFERENCES users(id),choice INTEGER NOT NULL,created INTEGER NOT NULL,PRIMARY KEY(record_id,user_id));
 CREATE INDEX IF NOT EXISTS social_details_format ON social_details(format,expires);
 CREATE INDEX IF NOT EXISTS social_votes_record ON social_votes(record_id,choice);
 ''')
def social_out(c,x,u):
 a=publicrec(c,x,u)
 if a is None:return None
 uid=u['id'] if u else 0
 sd=c.execute('SELECT * FROM social_details WHERE record_id=?',(x['id'],)).fetchone()
 a['social']=dict(sd) if sd else {'format':'photo' if a['extra'].get('media') else 'text','media':a['extra'].get('media',''),'source':'','options':'[]','expires':0,'circle_id':None}
 a['social']['options']=json.loads(a['social']['options'])
 a['social']['votes']=[0]*len(a['social']['options'])
 for v in c.execute('SELECT choice,COUNT(*) AS n FROM social_votes WHERE record_id=? GROUP BY choice',(x['id'],)):
  if 0<=v['choice']<len(a['social']['votes']):a['social']['votes'][v['choice']]=v['n']
 v=c.execute('SELECT choice FROM social_votes WHERE record_id=? AND user_id=?',(x['id'],uid)).fetchone();a['social']['my_vote']=v['choice'] if v else None
 a['my_actions']=[v[0] for v in c.execute('SELECT kind FROM actions WHERE user_id=? AND record_id=?',(uid,x['id']))]
 a['comments']=c.execute('SELECT COUNT(*) FROM comments WHERE record_id=? AND hidden=0 AND NOT EXISTS(SELECT 1 FROM blocks WHERE (user_id=? AND blocked_id=comments.owner) OR (blocked_id=? AND user_id=comments.owner))',(x['id'],uid,uid)).fetchone()[0]
 a['reposts']=c.execute("SELECT COUNT(*) FROM actions WHERE kind='repost' AND record_id=?",(x['id'],)).fetchone()[0]
 return a
@app.get('/api/social/feed')
def social_feed(r:Request,view:str='all',q:str='',before:int=0,limit:int=18,circle:int=0):
 if view not in ('all','following','trending','shorts','tea','stories','saved','mine','reposts','circle'):err(400,'Unknown social view.')
 if before<0 or not 1<=limit<=30 or len(q)>100:err(400,'Invalid social search or pagination.')
 with db() as c:
  u=actor(c,r,view in ('following','saved','mine','reposts'));uid=u['id'] if u else 0
  cl=["r.kind IN ('post','article','live')","r.state='published'","(s.expires IS NULL OR s.expires=0 OR s.expires>?)"];p=[now()]
  if view=='mine':cl[1]="r.state IN ('draft','published')";cl.append('r.owner=?');p.append(uid)
  if view=='stories':cl.append("s.format='story'")
  else:cl.append("COALESCE(s.format,'text')<>'story'")
  if view=='shorts':cl.append("(s.format='video' OR (r.kind='live' AND json_extract(r.extra,'$.format')='video' AND COALESCE(json_extract(r.extra,'$.source'),'')<>''))")
  elif view=='tea':cl.append("r.kind='article'")
  elif view not in ('saved','mine','following','trending','reposts'):cl.append("r.kind IN ('post','article')")
  if view=='following':cl.append("(r.owner IN (SELECT ch.owner FROM channel_follows f JOIN channels ch ON ch.id=f.channel_id WHERE f.user_id=?) OR r.owner IN (SELECT following_id FROM follows WHERE follower_id=?) OR EXISTS(SELECT 1 FROM actions a JOIN channels ch ON ch.owner=a.user_id JOIN channel_follows f ON f.channel_id=ch.id WHERE a.record_id=r.id AND a.kind='repost' AND f.user_id=?))");p.extend([uid,uid,uid])
  if view in ('saved','reposts'):cl.append('r.id IN (SELECT record_id FROM actions WHERE user_id=? AND kind=?)');p.extend([uid,'save' if view=='saved' else 'repost'])
  if view=='circle':
   circle_visible(c,u,circle);cl.append('s.circle_id=?');p.append(circle)
  if q.strip():cl.append('(instr(lower(r.title),lower(?))>0 OR instr(lower(r.body),lower(?))>0)');p.extend([q.strip()]*2)
  if before>0 and view!='trending':cl.append('r.id<?');p.append(before)
  order="(SELECT COUNT(*) FROM actions a WHERE a.record_id=r.id AND a.kind IN ('like','repost'))+(SELECT COUNT(*) FROM comments m WHERE m.record_id=r.id AND m.hidden=0) DESC,r.id DESC" if view=='trending' else 'r.id DESC'
  if view=='trending':cl.append('r.created>?');p.append(now()-7*86400)
  cl.append('NOT EXISTS(SELECT 1 FROM blocks b WHERE (b.user_id=? AND b.blocked_id=r.owner) OR (b.blocked_id=? AND b.user_id=r.owner))');p.extend([uid,uid])
  cl.append('NOT EXISTS(SELECT 1 FROM social_circles sc JOIN blocks b ON (b.user_id=? AND b.blocked_id=sc.owner) OR (b.blocked_id=? AND b.user_id=sc.owner) WHERE sc.id=s.circle_id)');p.extend([uid,uid])
  cl.append("(r.visibility='public' OR r.owner=? OR EXISTS(SELECT 1 FROM entitlements e JOIN records t ON t.id=e.tier_id WHERE e.user_id=? AND e.expires>? AND t.channel_id=r.channel_id AND t.kind='tier' AND t.state='published'))");p.extend([uid,uid,now()])
  items=[]
  for x in c.execute('SELECT r.* FROM records r LEFT JOIN social_details s ON s.record_id=r.id WHERE '+' AND '.join(cl)+' ORDER BY '+order,p):
   a=social_out(c,x,u)
   if a is not None:items.append(a)
   if len(items)>limit:break
  return {'items':items[:limit],'next':items[limit-1]['id'] if len(items)>limit and view!='trending' else None}
@app.get('/api/social/topics')
def social_topics(r:Request):
 with db() as c:
  u=actor(c,r,False);counts={}
  for x in c.execute("SELECT r.* FROM records r LEFT JOIN social_details s ON s.record_id=r.id WHERE r.kind IN ('post','article','live') AND r.state='published' AND r.visibility='public' AND r.created>? AND COALESCE(s.format,'text')<>'story' ORDER BY r.id DESC LIMIT 500",(now()-7*86400,)):
   if not access(c,x,u):continue
   for tag in set(re.findall(r'(?<!\w)#[\w]{2,40}',x['title']+' '+x['body'])):counts[tag.lower()]=counts.get(tag.lower(),0)+1
  return [{'tag':k,'posts':v} for k,v in sorted(counts.items(),key=lambda z:(-z[1],z[0]))[:20]]
@app.post('/api/social/posts')
def social_post(d:dict,r:Request):
 fmt=val(d,'format',20,False) or 'text';title=val(d,'title',160);body=val(d,'body',10000,False);media=social_media_value(val(d,'media',1000,False));source=checkurl(val(d,'source',1000,False));vis=val(d,'visibility',12,False) or 'public';state=val(d,'state',12,False) or 'published';cid=num(d,'circle_id',0);options=d.get('options',[])
 if fmt not in ('text','photo','video','audio','poll','story') or vis not in ('public','members') or state not in ('draft','published'):err(400,'Invalid social content settings.')
 if fmt in ('photo','video','audio','story') and not media:err(400,'A direct HTTPS media URL is required.')
 if fmt=='story' and (vis!='public' or state!='published'):err(400,'Stories are public and publish immediately.')
 if fmt=='poll':
  if not isinstance(options,list) or not 2<=len(options)<=4 or any(not isinstance(x,str) or not x.strip() or len(x)>100 for x in options):err(400,'Provide 2–4 poll choices (max 100 characters).')
  options=[x.strip() for x in options]
  if len(set(options))!=len(options):err(400,'Poll choices must be distinct.')
 else:options=[]
 with db() as c:
  u=actor(c,r);ch=channel(c,u);uid=u['id'];rate(c,'social:'+str(uid),30,60)
  validate_social_media(c,u,media,fmt)
  if vis=='members' and not ch:err(403,'Creator channel required.')
  if cid:circle_visible(c,u,cid)
  if cid and (fmt=='story' or vis!='public' or not c.execute('SELECT 1 FROM social_circle_members WHERE circle_id=? AND user_id=?',(cid,uid)).fetchone()):err(403,'Join the public circle before posting.')
  t=now();rid=c.execute('INSERT INTO records(kind,owner,channel_id,title,body,extra,visibility,state,created,updated) VALUES(?,?,?,?,?,?,?,?,?,?)',('post',uid,ch['id'] if ch else None,title,body,json.dumps({'media':media if fmt in ('photo','story') else ''}),vis,state,t,t)).lastrowid
  c.execute('INSERT INTO social_details(record_id,format,media,source,options,expires,circle_id) VALUES(?,?,?,?,?,?,?)',(rid,fmt,media,source,json.dumps(options),t+86400 if fmt=='story' else 0,cid or None));audit(c,u,'social.publish',rid);result={'id':rid};securafin_sync_post(c,rid);return result
@app.get('/api/social/posts/{rid}')
def social_detail(rid:int,r:Request):
 with db() as c:
  u=actor(c,r,False);x=getrec(c,rid);a=social_out(c,x,u) if x and x['kind'] in ('post','article','live') else None
  if not a:err(404,'Content unavailable.')
  return a
@app.post('/api/social/posts/{rid}/vote')
def social_vote(rid:int,d:dict,r:Request):
 choice=num(d,'choice',0,3)
 with db() as c:
  u=actor(c,r);x=getrec(c,rid);s=c.execute('SELECT * FROM social_details WHERE record_id=?',(rid,)).fetchone()
  if not x or x['state']!='published' or not access(c,x,u) or not s or s['format']!='poll':err(404,'Poll unavailable.')
  if choice>=len(json.loads(s['options'])):err(400,'Invalid choice.')
  c.execute('INSERT INTO social_votes VALUES(?,?,?,?) ON CONFLICT(record_id,user_id) DO UPDATE SET choice=excluded.choice,created=excluded.created',(rid,u['id'],choice,now()));return {'ok':True}
@app.get('/api/social/circles')
def social_circles(r:Request):
 with db() as c:
  u=actor(c,r,False);uid=u['id'] if u else 0
  return [dict(x) for x in c.execute('SELECT s.*, (SELECT COUNT(*) FROM social_circle_members WHERE circle_id=s.id) AS members, EXISTS(SELECT 1 FROM social_circle_members WHERE circle_id=s.id AND user_id=?) AS joined FROM social_circles s WHERE NOT EXISTS(SELECT 1 FROM blocks WHERE (user_id=? AND blocked_id=s.owner) OR (blocked_id=? AND user_id=s.owner)) ORDER BY s.id DESC LIMIT 100',(uid,uid,uid))]
@app.post('/api/social/circles')
def social_circle_create(d:dict,r:Request):
 name=val(d,'name',80);description=val(d,'description',500)
 with db() as c:
  u=actor(c,r);rate(c,'circle:'+str(u['id']),5,86400);cid=c.execute('INSERT INTO social_circles(owner,name,description,created) VALUES(?,?,?,?)',(u['id'],name,description,now())).lastrowid;c.execute('INSERT INTO social_circle_members VALUES(?,?,?)',(cid,u['id'],now()));audit(c,u,'circle.create',cid);return {'id':cid}
@app.post('/api/social/circles/{cid}/join')
def social_circle_join(cid:int,r:Request,d:dict=None):
 with db() as c:
  u=actor(c,r);s=c.execute('SELECT * FROM social_circles WHERE id=?',(cid,)).fetchone();uid=u['id']
  if not s or c.execute('SELECT 1 FROM blocks WHERE (user_id=? AND blocked_id=?) OR (blocked_id=? AND user_id=?)',(uid,s['owner'],uid,s['owner'])).fetchone():err(404,'Circle unavailable.')
  if d is not None and 'active' in d:
   if type(d['active']) is not bool:err(400,'active must be boolean.')
   if d['active']:c.execute('INSERT OR IGNORE INTO social_circle_members VALUES(?,?,?)',(cid,uid,now()))
   else:c.execute('DELETE FROM social_circle_members WHERE circle_id=? AND user_id=?',(cid,uid))
   return {'joined':d['active']}
  if c.execute('DELETE FROM social_circle_members WHERE circle_id=? AND user_id=?',(cid,uid)).rowcount:return {'joined':False}
  c.execute('INSERT INTO social_circle_members VALUES(?,?,?)',(cid,uid,now()));return {'joined':True}
@app.get('/api/social/analytics')
def social_analytics(r:Request):
 with db() as c:
  u=actor(c,r);uid=u['id'];ch=channel(c,u)
  n=c.execute("SELECT COUNT(*) FROM records WHERE owner=? AND kind='post' AND state='published' AND NOT EXISTS(SELECT 1 FROM social_details WHERE record_id=records.id AND expires>0 AND expires<=?)",(uid,now())).fetchone()[0]
  counts={k:v for k,v in c.execute("SELECT a.kind,COUNT(*) FROM actions a JOIN records r ON r.id=a.record_id WHERE r.owner=? AND r.kind='post' AND r.state='published' GROUP BY a.kind",(uid,))}
  comments=c.execute("SELECT COUNT(*) FROM comments m JOIN records r ON r.id=m.record_id WHERE r.owner=? AND r.kind='post' AND r.state='published' AND m.hidden=0",(uid,)).fetchone()[0]
  return {'posts':n,'likes':counts.get('like',0),'reposts':counts.get('repost',0),'saves':counts.get('save',0),'comments':comments,'followers':c.execute('SELECT COUNT(*) FROM channel_follows WHERE channel_id=?',(ch['id'] if ch else 0,)).fetchone()[0]+c.execute('SELECT COUNT(*) FROM follows WHERE following_id=?',(uid,)).fetchone()[0]}

# V5 Discovery: explicit public visibility, bounded keyset pagination, official founder binding.
DISCOVERY_KINDS=('post','article','live','event','tier','product','giving','campaign')
with db() as c:
 c.executescript('''
 CREATE INDEX IF NOT EXISTS discovery_record_kind_id ON records(kind,state,id DESC);
 CREATE INDEX IF NOT EXISTS discovery_channel_id ON records(channel_id,state,id DESC);
 CREATE INDEX IF NOT EXISTS discovery_follow_channel ON channel_follows(channel_id,user_id);
 CREATE INDEX IF NOT EXISTS discovery_follow_user ON follows(follower_id,following_id);
 CREATE INDEX IF NOT EXISTS discovery_entitlement_user_expiry ON entitlements(user_id,expires,tier_id);
 CREATE INDEX IF NOT EXISTS discovery_actions_user_kind ON actions(user_id,kind,record_id);
 ''')

def visible_records(c,u,kinds=DISCOVERY_KINDS,scope='public',q='',before=0,limit=24,cid=0):
 uid=u['id'] if u else 0
 if scope not in ('public','following','saved'):err(400,'Invalid scope.')
 if scope!='public' and not u:err(401,'Sign in to continue.')
 if before<0 or not 1<=limit<=48:err(400,'Invalid pagination.')
 if len(q)>100:err(400,'Search must be 100 characters or fewer.')
 cl=["r.kind IN ("+','.join('?' for _ in kinds)+")","r.state='published'", "NOT EXISTS(SELECT 1 FROM social_details s WHERE s.record_id=r.id AND s.format='story')", "NOT EXISTS(SELECT 1 FROM blocks b WHERE (b.user_id=? AND b.blocked_id=r.owner) OR (b.blocked_id=? AND b.user_id=r.owner))", "(r.visibility='public' OR r.owner=? OR EXISTS(SELECT 1 FROM entitlements e JOIN records t ON t.id=e.tier_id WHERE e.user_id=? AND e.expires>? AND t.channel_id=r.channel_id AND t.kind='tier' AND t.state='published'))"]
 p=[*kinds,uid,uid,uid,uid,now()]
 cl.append('NOT EXISTS(SELECT 1 FROM social_details sd JOIN social_circles sc ON sc.id=sd.circle_id JOIN blocks b ON (b.user_id=? AND b.blocked_id=sc.owner) OR (b.blocked_id=? AND b.user_id=sc.owner) WHERE sd.record_id=r.id)');p.extend([uid,uid])
 if scope=='following':cl.append('(EXISTS(SELECT 1 FROM channel_follows f JOIN channels fc ON fc.id=f.channel_id WHERE f.user_id=? AND fc.owner=r.owner) OR EXISTS(SELECT 1 FROM follows f WHERE f.follower_id=? AND f.following_id=r.owner))');p.extend([uid,uid])
 if scope=='saved':cl.append("EXISTS(SELECT 1 FROM actions a WHERE a.user_id=? AND a.record_id=r.id AND a.kind='save')");p.append(uid)
 if cid:cl.append('EXISTS(SELECT 1 FROM channels fc WHERE fc.id=? AND fc.owner=r.owner)');p.append(cid)
 if before:cl.append('r.id<?');p.append(before)
 if q.strip():cl.append('(instr(lower(r.title),lower(?))>0 OR instr(lower(r.body),lower(?))>0 OR instr(lower(u.name),lower(?))>0)');p.extend([q.strip()]*3)
 rows=c.execute("SELECT r.*,u.name AS owner_name,(SELECT COUNT(*) FROM actions a WHERE a.record_id=r.id AND a.kind='like') AS likes FROM records r JOIN users u ON u.id=r.owner WHERE "+' AND '.join(cl)+' ORDER BY r.id DESC LIMIT ?',(*p,limit+1)).fetchall()
 items=[]
 for row in rows[:limit]:
  a=dict(row);a['extra']=json.loads(a['extra']);items.append(a)
 return {'items':items,'next':items[-1]['id'] if len(rows)>limit else None}

def visible_channels(c,u,q='',before=0,limit=24,scope='public',cid=0):
 uid=u['id'] if u else 0
 if scope not in ('public','following'):err(400,'Invalid scope.')
 if scope=='following' and not u:err(401,'Sign in to continue.')
 if len(q)>100 or before<0 or not 1<=limit<=48:err(400,'Invalid search or pagination.')
 cl=['NOT EXISTS(SELECT 1 FROM blocks b WHERE (b.user_id=? AND b.blocked_id=ch.owner) OR (b.blocked_id=? AND b.user_id=ch.owner))'];p=[uid,uid]
 if scope=='following':cl.append('(EXISTS(SELECT 1 FROM channel_follows f WHERE f.user_id=? AND f.channel_id=ch.id) OR EXISTS(SELECT 1 FROM follows f WHERE f.follower_id=? AND f.following_id=ch.owner))');p.extend([uid,uid])
 if q.strip():cl.append('(instr(lower(ch.name),lower(?))>0 OR instr(lower(ch.handle),lower(?))>0 OR instr(lower(ch.category),lower(?))>0)');p.extend([q.strip()]*3)
 if before:cl.append('ch.id<?');p.append(before)
 if cid:cl.append('ch.id=?');p.append(cid)
 rows=c.execute('SELECT ch.*, ((SELECT COUNT(*) FROM channel_follows f WHERE f.channel_id=ch.id)+(SELECT COUNT(*) FROM follows f WHERE f.following_id=ch.owner)) AS followers, (EXISTS(SELECT 1 FROM channel_follows f WHERE f.user_id=? AND f.channel_id=ch.id) OR EXISTS(SELECT 1 FROM follows f WHERE f.follower_id=? AND f.following_id=ch.owner)) AS following FROM channels ch WHERE '+' AND '.join(cl)+' ORDER BY ch.id DESC LIMIT ?',(uid,uid,*p,limit+1)).fetchall()
 items=[dict(x) for x in rows[:limit]];return {'items':items,'next':items[-1]['id'] if len(rows)>limit else None}

@app.get('/api/discovery')
def discovery(r:Request,scope:str='public'):
 with db() as c:
  u=actor(c,r,scope=='following')
  # Each rail gets its own query; high-volume posts cannot starve videos/events.
  return {'broadcasts':visible_records(c,u,('live',),scope,limit=9)['items'],'stories':visible_records(c,u,('article','post'),scope,limit=9)['items'],'events':visible_records(c,u,('event',),scope,limit=9)['items'],'latest':visible_records(c,u,('live','article','post','event'),scope,limit=8)['items'],'channels':visible_channels(c,u,scope=scope,limit=8)['items']}

@app.get('/api/discovery/content')
def discovery_content(r:Request,kind:str='',scope:str='public',q:str='',before:int=0,limit:int=24,channel_id:int=0):
 if kind and kind not in DISCOVERY_KINDS:err(400,'Unknown content type.')
 if channel_id<0:err(400,'Invalid channel.')
 with db() as c:return visible_records(c,actor(c,r,scope!='public'),(kind,) if kind else DISCOVERY_KINDS,scope,q,before,limit,channel_id)

@app.get('/api/discovery/creators')
def discovery_creators(r:Request,q:str='',before:int=0,limit:int=24,scope:str='public'):
 with db() as c:return visible_channels(c,actor(c,r,scope=='following'),q,before,limit,scope)

@app.get('/api/discovery/channel/{cid}')
def discovery_channel(cid:int,r:Request):
 with db() as c:
  rows=visible_channels(c,actor(c,r,False),cid=cid,limit=1)['items'] if cid>0 else []
  if not rows:err(404,'Creator unavailable.')
  return rows[0]

@app.get('/api/discovery/founder')
def discovery_founder(r:Request):
 # Owner configures a verified account ID locally. Never match a self-claimed name.
 with db() as c:
  raw=founder_setting(c);u=actor(c,r,False);rows=visible_channels(c,u,cid=int(raw),limit=1)['items'] if raw.isdecimal() and 0<int(raw)<2**63 else []
  return {'channel':rows[0] if rows else None}

@app.get('/api/discovery/blocks')
def discovery_blocks(r:Request):
 with db() as c:
  u=actor(c,r);return [dict(x) for x in c.execute('SELECT u.id,u.name,u.handle FROM blocks b JOIN users u ON u.id=b.blocked_id WHERE b.user_id=? ORDER BY u.id',(u['id'],))]
@app.post('/api/discovery/unblock/{uid}')
def discovery_unblock(uid:int,r:Request):
 with db() as c:
  u=actor(c,r);c.execute('DELETE FROM blocks WHERE user_id=? AND blocked_id=?',(u['id'],uid));return {'blocked':False}

@app.get('/api/discovery/record/{rid}/state')
def discovery_record_state(rid:int,r:Request):
 with db() as c:
  u=actor(c,r,False);x=getrec(c,rid)
  if not access(c,x,u):err(404,'Content unavailable.')
  return {'actions':[a[0] for a in c.execute('SELECT kind FROM actions WHERE user_id=? AND record_id=?',(u['id'] if u else 0,rid))],'rsvp_available':x['kind']=='event' and not json.loads(x['extra']).get('amount_cents') and x['state']=='published'}



# V6 / Launch announcement and Social lifecycle. Additive database changes only.
with db() as c:
 c.executescript("""
 CREATE TABLE IF NOT EXISTS message_preferences(user_id INTEGER PRIMARY KEY REFERENCES users(id),mode TEXT NOT NULL DEFAULT 'off');
 CREATE TABLE IF NOT EXISTS direct_messages(id INTEGER PRIMARY KEY,sender INTEGER NOT NULL REFERENCES users(id),recipient INTEGER NOT NULL REFERENCES users(id),body TEXT NOT NULL,created INTEGER NOT NULL,read_at INTEGER,removed INTEGER NOT NULL DEFAULT 0);
 CREATE INDEX IF NOT EXISTS v6_message_sender ON direct_messages(sender,recipient,id DESC);
 CREATE INDEX IF NOT EXISTS v6_message_recipient ON direct_messages(recipient,sender,id DESC);
 CREATE TABLE IF NOT EXISTS message_reports(id INTEGER PRIMARY KEY,message_id INTEGER NOT NULL REFERENCES direct_messages(id),reporter INTEGER NOT NULL REFERENCES users(id),reason TEXT NOT NULL,created INTEGER NOT NULL,status TEXT NOT NULL DEFAULT 'open',UNIQUE(message_id,reporter));
 CREATE TABLE IF NOT EXISTS social_notices(id INTEGER PRIMARY KEY,recipient INTEGER NOT NULL REFERENCES users(id),actor INTEGER NOT NULL REFERENCES users(id),kind TEXT NOT NULL,object_id INTEGER NOT NULL,created INTEGER NOT NULL,read_at INTEGER);
 CREATE TABLE IF NOT EXISTS social_story_views(story_id INTEGER NOT NULL REFERENCES records(id) ON DELETE CASCADE,user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,created INTEGER NOT NULL,PRIMARY KEY(story_id,user_id));
 CREATE TABLE IF NOT EXISTS social_highlights(id INTEGER PRIMARY KEY,owner INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,title TEXT NOT NULL,created INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS social_highlight_items(highlight_id INTEGER NOT NULL REFERENCES social_highlights(id) ON DELETE CASCADE,story_id INTEGER NOT NULL REFERENCES records(id) ON DELETE CASCADE,position INTEGER NOT NULL,PRIMARY KEY(highlight_id,story_id));
 CREATE INDEX IF NOT EXISTS social_highlights_owner ON social_highlights(owner,created DESC);
 CREATE INDEX IF NOT EXISTS v6_notice_recipient ON social_notices(recipient,id DESC);
 CREATE TABLE IF NOT EXISTS network_settings(key TEXT PRIMARY KEY,value TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS launch_rsvps(user_id INTEGER PRIMARY KEY REFERENCES users(id),created INTEGER NOT NULL);
 CREATE INDEX IF NOT EXISTS v6_social_circle_record ON social_details(circle_id,record_id DESC);
 CREATE INDEX IF NOT EXISTS v6_comments_record ON comments(record_id,hidden,id DESC);
 CREATE INDEX IF NOT EXISTS v6_action_record ON actions(record_id,kind,user_id);
 CREATE INDEX IF NOT EXISTS v6_blocks_reverse ON blocks(blocked_id,user_id);
 """)
LAUNCH={'title':'SIR. NETWORK — Culture in Motion','date':'2026-12-13','founder':'Sir William G. McCray III','time':None,'location':'SIR. NETWORK / Online','description':'The planned launch of SIR. NETWORK, an independent space for culture, conversations, creators and entertainment. Programming and broadcast details will be announced.','editorial':'Welcome to Culture in Motion. Sir William introduces a new home for independent voices, live conversations, fashion, commentary and community. More about Sir and his programming will be added as the launch approaches.','bio':'Sir William G. McCray III is the founding personality of SIR. NETWORK. His full biography and official channel details are coming soon.'}
@app.get('/api/launch')
def launch_info(r:Request):
 with db() as c:
  u=actor(c,r,False);return {**launch_settings(c),'rsvp':bool(u and c.execute('SELECT 1 FROM launch_rsvps WHERE user_id=?',(u['id'],)).fetchone())}
@app.post('/api/launch/rsvp')
def launch_rsvp(d:dict,r:Request):
 if type(d.get('active')) is not bool:err(400,'active must be boolean.')
 with db() as c:
  u=actor(c,r);rate(c,'launch-rsvp:'+str(u['id']),30,60)
  if d['active']:c.execute('INSERT OR IGNORE INTO launch_rsvps VALUES(?,?)',(u['id'],now()))
  else:c.execute('DELETE FROM launch_rsvps WHERE user_id=?',(u['id'],))
  audit(c,u,'launch.rsvp' if d['active'] else 'launch.cancel');return {'active':d['active']}


def founder_setting(c):
 raw=os.getenv('SIR_FOUNDER_CHANNEL_ID','')
 if raw:return raw
 row=c.execute("SELECT value FROM network_settings WHERE key='founder_channel'").fetchone();return row[0] if row else ''
def launch_settings(c):
 row=c.execute("SELECT value FROM network_settings WHERE key='launch_copy'").fetchone();return {**LAUNCH,**(json.loads(row[0]) if row else {})}
def admin_actor(c,r):
 u=actor(c,r)
 if not u['admin']:err(403,'Network administrator required.')
 return u
@app.get('/api/admin/launch')
def launch_admin(r:Request):
 with db() as c:
  admin_actor(c,r);raw=founder_setting(c);ch=c.execute('SELECT id,name,handle FROM channels WHERE id=?',(int(raw),)).fetchone() if raw.isdecimal() and 0<int(raw)<2**63 else None
  return {'copy':launch_settings(c),'founder':dict(ch) if ch else None,'environment_managed':bool(os.getenv('SIR_FOUNDER_CHANNEL_ID','')),'rsvps':c.execute('SELECT COUNT(*) FROM launch_rsvps').fetchone()[0]}
@app.put('/api/admin/launch')
def launch_admin_update(d:dict,r:Request):
 clean={k:val(d,k,n,required) for k,n,required in [('description',1500,True),('editorial',4000,True),('bio',4000,True),('time',120,False),('location',250,True)]}
 with db() as c:
  u=admin_actor(c,r);c.execute("INSERT INTO network_settings VALUES('launch_copy',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",(json.dumps(clean),));audit(c,u,'launch.edit');return {'ok':True}
@app.put('/api/admin/founder')
def founder_admin_update(d:dict,r:Request):
 cid=num(d,'channel_id',0,2**63-1)
 with db() as c:
  u=admin_actor(c,r)
  if os.getenv('SIR_FOUNDER_CHANNEL_ID',''):err(409,'Founder assignment is controlled by the server environment.')
  if cid and not c.execute('SELECT 1 FROM channels WHERE id=?',(cid,)).fetchone():err(404,'Creator channel not found.')
  c.execute("INSERT INTO network_settings VALUES('founder_channel',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",(str(cid),));audit(c,u,'founder.assign',cid or None);return {'ok':True}

def circle_visible(c,u,cid):
 uid=u['id'] if u else 0
 x=c.execute('SELECT s.*, (SELECT COUNT(*) FROM social_circle_members WHERE circle_id=s.id) AS members, EXISTS(SELECT 1 FROM social_circle_members WHERE circle_id=s.id AND user_id=?) AS joined FROM social_circles s WHERE s.id=? AND NOT EXISTS(SELECT 1 FROM blocks WHERE (user_id=? AND blocked_id=s.owner) OR (blocked_id=? AND user_id=s.owner))',(uid,cid,uid,uid)).fetchone()
 if not x:err(404,'Circle unavailable.')
 return dict(x)
@app.get('/api/social/circles/page')
def circle_page(r:Request,q:str='',before:int=0,limit:int=24):
 if len(q)>100 or before<0 or not 1<=limit<=48:err(400,'Invalid search or pagination.')
 with db() as c:
  u=actor(c,r,False);uid=u['id'] if u else 0
  rows=c.execute('SELECT id FROM social_circles s WHERE (?=0 OR id<?) AND (instr(lower(name),lower(?))>0 OR instr(lower(description),lower(?))>0) AND NOT EXISTS(SELECT 1 FROM blocks WHERE (user_id=? AND blocked_id=s.owner) OR (blocked_id=? AND user_id=s.owner)) ORDER BY id DESC LIMIT ?',(before,before,q,q,uid,uid,limit+1)).fetchall() if q else c.execute('SELECT id FROM social_circles s WHERE (?=0 OR id<?) AND NOT EXISTS(SELECT 1 FROM blocks WHERE (user_id=? AND blocked_id=s.owner) OR (blocked_id=? AND user_id=s.owner)) ORDER BY id DESC LIMIT ?',(before,before,uid,uid,limit+1)).fetchall()
  items=[circle_visible(c,u,x['id']) for x in rows[:limit]];return {'items':items,'next':items[-1]['id'] if len(rows)>limit else None}
@app.get('/api/social/circles/{cid}')
def circle_detail(cid:int,r:Request):
 with db() as c:return circle_visible(c,actor(c,r,False),cid)
@app.put('/api/social/circles/{cid}')
def circle_update(cid:int,d:dict,r:Request):
 name=val(d,'name',80);description=val(d,'description',500)
 with db() as c:
  u=actor(c,r);x=circle_visible(c,u,cid)
  if x['owner']!=u['id']:err(403,'Circle owner required.')
  c.execute('UPDATE social_circles SET name=?,description=? WHERE id=?',(name,description,cid));audit(c,u,'circle.edit',cid);return {'id':cid}

@app.put('/api/social/posts/{rid}')
def social_edit(rid:int,d:dict,r:Request):
 title=val(d,'title',160);body=val(d,'body',10000,False);media=social_media_value(val(d,'media',1000,False));source=checkurl(val(d,'source',1000,False));vis=val(d,'visibility',12);state=val(d,'state',12)
 if vis not in ('public','members') or state not in ('draft','published'):err(400,'Invalid audience or status.')
 with db() as c:
  u=actor(c,r);c.execute('BEGIN IMMEDIATE');x=getrec(c,rid);sd=c.execute('SELECT * FROM social_details WHERE record_id=?',(rid,)).fetchone()
  if not x or x['kind']!='post' or x['owner']!=u['id'] or not sd:err(404,'Post unavailable.')
  if x['state'] not in ('draft','published') or not access(c,x,u):err(403,'Post cannot be edited.')
  if vis=='members' and not channel(c,u):err(403,'Creator channel required.')
  if sd['circle_id']:
   circle_visible(c,u,sd['circle_id'])
   if vis!='public' or not c.execute('SELECT 1 FROM social_circle_members WHERE circle_id=? AND user_id=?',(sd['circle_id'],u['id'])).fetchone():err(403,'Join the public circle to edit this post.')
  fmt=sd['format'];validate_social_media(c,u,media,fmt)
  if fmt=='story' and (vis!='public' or state!='published'):err(400,'Stories remain public until expiry.')
  if fmt in ('photo','video','audio','story') and not media:err(400,'A direct HTTPS media URL is required.')
  # Poll options and format stay immutable after creation, preserving existing votes.
  ch=channel(c,u);extra=json.loads(x['extra']);extra['media']=media if fmt in ('photo','story') else ''
  c.execute('UPDATE records SET title=?,body=?,extra=?,visibility=?,state=?,updated=?,channel_id=? WHERE id=?',(title,body,json.dumps(extra),vis,state,now(),ch['id'] if ch else x['channel_id'],rid));c.execute('UPDATE social_details SET media=?,source=? WHERE record_id=?',(media,source,rid));
  if state=='published':c.execute("UPDATE social_schedule SET status='cancelled',reason='Published manually',updated=? WHERE record_id=? AND status='pending'",(now(),rid))
  audit(c,u,'social.edit',rid);securafin_sync_post(c,rid);return {'id':rid}
@app.post('/api/social/posts/{rid}/archive')
def social_archive(rid:int,r:Request):
 with db() as c:
  u=actor(c,r);x=getrec(c,rid)
  if not x or x['owner']!=u['id'] or x['kind']!='post':err(404,'Post unavailable.')
  if x['state']=='hidden':err(403,'Moderated content is retained for review.')
  c.execute("UPDATE records SET state='archived',updated=? WHERE id=?",(now(),rid));c.execute("UPDATE social_schedule SET status='cancelled',reason='Post removed',updated=? WHERE record_id=? AND status='pending'",(now(),rid));audit(c,u,'social.archive',rid);return {'archived':True}
@app.put('/api/social/comments/{mid}')
def social_comment_edit(mid:int,d:dict,r:Request):
 body=val(d,'body',1000)
 with db() as c:
  u=actor(c,r);m=c.execute('SELECT * FROM comments WHERE id=? AND owner=? AND hidden=0',(mid,u['id'])).fetchone()
  if not m or not access(c,getrec(c,m['record_id']),u):err(404,'Comment unavailable.')
  c.execute('UPDATE comments SET body=? WHERE id=?',(body,mid));audit(c,u,'comment.edit',mid);return {'ok':True}
@app.post('/api/social/comments/{mid}/remove')
def social_comment_remove(mid:int,r:Request):
 with db() as c:
  u=actor(c,r);m=c.execute('SELECT * FROM comments WHERE id=? AND owner=?',(mid,u['id'])).fetchone()
  if not m:err(404,'Comment unavailable.')
  c.execute('UPDATE comments SET hidden=1 WHERE id=?',(mid,));audit(c,u,'comment.remove',mid);return {'ok':True}
@app.post('/api/discovery/block/{uid}')
def block_explicit(uid:int,d:dict,r:Request):
 if type(d.get('active')) is not bool:err(400,'active must be boolean.')
 with db() as c:
  u=actor(c,r)
  if uid==u['id'] or not c.execute('SELECT 1 FROM users WHERE id=?',(uid,)).fetchone():err(400,'Invalid account.')
  if d['active']:
   c.execute('INSERT OR IGNORE INTO blocks VALUES(?,?)',(u['id'],uid));c.execute('DELETE FROM channel_follows WHERE (user_id=? AND channel_id IN (SELECT id FROM channels WHERE owner=?)) OR (user_id=? AND channel_id IN (SELECT id FROM channels WHERE owner=?))',(u['id'],uid,uid,u['id']));c.execute('DELETE FROM follows WHERE (follower_id=? AND following_id=?) OR (follower_id=? AND following_id=?)',(u['id'],uid,uid,u['id']))
  else:c.execute('DELETE FROM blocks WHERE user_id=? AND blocked_id=?',(u['id'],uid))
  return {'blocked':d['active']}


def mutually_blocked(c,a,b):
 return bool(c.execute('SELECT 1 FROM blocks WHERE (user_id=? AND blocked_id=?) OR (user_id=? AND blocked_id=?)',(a,b,b,a)).fetchone())
def notice(c,recipient,actor_id,kind,obj):
 if recipient==actor_id or mutually_blocked(c,recipient,actor_id):return
 if not c.execute('SELECT 1 FROM users WHERE id=? AND alerts=1',(recipient,)).fetchone():return
 c.execute('INSERT INTO social_notices(recipient,actor,kind,object_id,created) VALUES(?,?,?,?,?)',(recipient,actor_id,kind,obj,now()))
@app.get('/api/social/notices')
def notices(r:Request,before:int=0,limit:int=30):
 if before<0 or not 1<=limit<=50:err(400,'Invalid pagination.')
 with db() as c:
  u=actor(c,r);uid=u['id'];items=[]
  for n in c.execute('SELECT n.*,u.name actor_name,u.handle actor_handle FROM social_notices n JOIN users u ON u.id=n.actor WHERE n.recipient=? AND (?=0 OR n.id<?) AND NOT EXISTS(SELECT 1 FROM blocks WHERE (user_id=? AND blocked_id=n.actor) OR (blocked_id=? AND user_id=n.actor)) ORDER BY n.id DESC',(uid,before,before,uid,uid)):
   if n['kind']!='follow' and n['kind']!='message' and not access(c,getrec(c,n['object_id']),u):continue
   if n['kind']=='message' and not c.execute('SELECT 1 FROM direct_messages WHERE id=? AND recipient=? AND removed=0',(n['object_id'],uid)).fetchone():continue
   items.append(dict(n))
   if len(items)>limit:break
  return {'items':items[:limit],'next':items[limit-1]['id'] if len(items)>limit else None,'enabled':bool(u['alerts'])}
@app.post('/api/social/notices/read')
def notices_read(d:dict,r:Request):
 with db() as c:
  u=actor(c,r);c.execute('UPDATE social_notices SET read_at=? WHERE recipient=? AND read_at IS NULL',(now(),u['id']));return {'ok':True}
@app.get('/api/social/summary')
def social_summary(r:Request):
 with db() as c:
  u=actor(c,r);uid=u['id']
  messages=c.execute('SELECT COUNT(*) FROM direct_messages WHERE recipient=? AND read_at IS NULL AND removed=0',(uid,)).fetchone()[0]
  notifications=c.execute('SELECT COUNT(*) FROM social_notices WHERE recipient=? AND read_at IS NULL',(uid,)).fetchone()[0]
  return {'messages':messages,'notifications':notifications,'follow_requests':0}

def social_account_payload(c,target,viewer):
 ch=c.execute('SELECT * FROM channels WHERE owner=?',(target['id'],)).fetchone()
 channel_id=ch['id'] if ch else None
 blocked=bool(viewer and c.execute('SELECT 1 FROM blocks WHERE (user_id=? AND blocked_id=?) OR (user_id=? AND blocked_id=?)',(viewer['id'],target['id'],target['id'],viewer['id'])).fetchone())
 following=bool(viewer and (c.execute('SELECT 1 FROM follows WHERE follower_id=? AND following_id=?',(viewer['id'],target['id'])).fetchone() or (channel_id and c.execute('SELECT 1 FROM channel_follows WHERE user_id=? AND channel_id=?',(viewer['id'],channel_id)).fetchone())))
 posts=c.execute("SELECT COUNT(*) FROM records r LEFT JOIN social_details s ON s.record_id=r.id WHERE r.owner=? AND r.state='published' AND r.kind IN ('post','article','live') AND COALESCE(s.format,'text')<>'story'",(target['id'],)).fetchone()[0]
 followers=c.execute('SELECT COUNT(*) FROM (SELECT follower_id AS id FROM follows WHERE following_id=? UNION SELECT user_id AS id FROM channel_follows f JOIN channels ch ON ch.id=f.channel_id WHERE ch.owner=?)',(target['id'],target['id'])).fetchone()[0]
 following_count=c.execute('SELECT COUNT(*) FROM (SELECT following_id AS id FROM follows WHERE follower_id=? UNION SELECT ch.owner AS id FROM channel_follows f JOIN channels ch ON ch.id=f.channel_id WHERE f.user_id=?)',(target['id'],target['id'])).fetchone()[0]
 return {'id':target['id'],'handle':target['handle'],'name':target['name'],'avatar':target['avatar_url'] or '','bio':target['bio'] or '', 'website':target['website_url'] or '','location':'','category':'','note':'','official':False,'private':False,'posts':posts,'followers':followers,'following_count':following_count,'following':following,'follow_request_pending':False,'can_view':not blocked,'is_me':bool(viewer and viewer['id']==target['id']),'channel_id':channel_id}

@app.get('/api/social/accounts')
def social_accounts(r:Request,q:str='',before:int=0,limit:int=30):
 if before<0 or not 1<=limit<=50 or len(q)>100:err(400,'Invalid account search.')
 with db() as c:
  viewer=actor(c,r,False);uid=viewer['id'] if viewer else 0
  rows=c.execute('SELECT * FROM users WHERE id<>? AND (?=0 OR id<?) AND (instr(lower(handle),lower(?))>0 OR instr(lower(name),lower(?))>0) AND NOT EXISTS(SELECT 1 FROM blocks b WHERE (b.user_id=? AND b.blocked_id=users.id) OR (b.blocked_id=? AND b.user_id=users.id)) ORDER BY id DESC LIMIT ?',(uid,before,before,q,q,uid,uid,limit+1)).fetchall()
  items=[social_account_payload(c,dict(x),viewer) for x in rows[:limit]]
  return {'items':items,'next':items[-1]['id'] if len(rows)>limit else None}

@app.get('/api/social/accounts/{uid}/following')
def social_account_following(uid:int,r:Request):
 with db() as c:
  viewer=actor(c,r,False);target=c.execute('SELECT * FROM users WHERE id=?',(uid,)).fetchone()
  if not target:err(404,'Account unavailable.')
  rows=c.execute('SELECT DISTINCT u.* FROM (SELECT following_id AS id FROM follows WHERE follower_id=? UNION SELECT ch.owner AS id FROM channel_follows f JOIN channels ch ON ch.id=f.channel_id WHERE f.user_id=?) ids JOIN users u ON u.id=ids.id WHERE NOT EXISTS(SELECT 1 FROM blocks b WHERE (b.user_id=? AND b.blocked_id=u.id) OR (b.blocked_id=? AND b.user_id=u.id)) ORDER BY u.handle',(uid,uid,uid,uid)).fetchall()
  return {'items':[social_account_payload(c,dict(x),viewer) for x in rows],'next':None}

@app.get('/api/social/accounts/{uid}/followers')
def social_account_followers(uid:int,r:Request):
 with db() as c:
  viewer=actor(c,r,False);target=c.execute('SELECT * FROM users WHERE id=?',(uid,)).fetchone();ch=c.execute('SELECT id FROM channels WHERE owner=?',(uid,)).fetchone()
  if not target or not ch:err(404,'Account unavailable.')
  rows=c.execute('SELECT DISTINCT u.* FROM (SELECT follower_id AS id FROM follows WHERE following_id=? UNION SELECT f.user_id AS id FROM channel_follows f WHERE f.channel_id=?) ids JOIN users u ON u.id=ids.id WHERE NOT EXISTS(SELECT 1 FROM blocks b WHERE (b.user_id=? AND b.blocked_id=u.id) OR (b.blocked_id=? AND b.user_id=u.id)) ORDER BY u.handle',(uid,ch['id'],viewer['id'] if viewer else 0,viewer['id'] if viewer else 0)).fetchall()
  return {'items':[social_account_payload(c,dict(x),viewer) for x in rows],'next':None}

@app.get('/api/social/accounts/{handle}')
def social_account(handle:str,r:Request):
 with db() as c:
  viewer=actor(c,r,False);target=c.execute('SELECT * FROM users WHERE lower(handle)=lower(?)',(handle,)).fetchone()
  if not target:err(404,'Account unavailable.')
  return social_account_payload(c,dict(target),viewer)

@app.get('/api/social/accounts/{handle}/posts')
def social_account_posts(handle:str,r:Request,before:int=0,limit:int=18):
 if before<0 or not 1<=limit<=30:err(400,'Invalid pagination.')
 with db() as c:
  viewer=actor(c,r,False);target=c.execute('SELECT * FROM users WHERE lower(handle)=lower(?)',(handle,)).fetchone()
  if not target:err(404,'Account unavailable.')
  rows=c.execute("SELECT r.* FROM records r LEFT JOIN social_details s ON s.record_id=r.id WHERE r.owner=? AND r.state='published' AND r.kind IN ('post','article','live') AND COALESCE(s.format,'text')<>'story' AND (?=0 OR r.id<?) ORDER BY r.id DESC LIMIT ?",(target['id'],before,before,limit+1)).fetchall()
  items=[social_out(c,x,viewer) for x in rows if access(c,x,viewer)]
  return {'items':items[:limit],'next':items[limit-1]['id'] if len(items)>limit else None}

@app.get('/api/social/accounts/{uid}/highlights')
def social_account_highlights(uid:int,r:Request):
 with db() as c:
  viewer=actor(c,r,False);target=c.execute('SELECT id FROM users WHERE id=?',(uid,)).fetchone()
  if not target:err(404,'Account unavailable.')
  rows=c.execute('SELECT h.id,h.title,h.created,(SELECT sd.media FROM social_highlight_items hi JOIN social_details sd ON sd.record_id=hi.story_id WHERE hi.highlight_id=h.id ORDER BY hi.position LIMIT 1) cover FROM social_highlights h WHERE h.owner=? ORDER BY h.id DESC',(uid,)).fetchall()
  return {'items':[{'id':x['id'],'title':x['title'],'created':x['created'],'cover':x['cover'] or ''} for x in rows],'next':None}

@app.get('/api/social/stories/archive')
def social_stories_archive(r:Request):
 with db() as c:
  u=actor(c,r);rows=c.execute("SELECT r.* FROM records r JOIN social_details sd ON sd.record_id=r.id AND sd.format='story' WHERE r.owner=? ORDER BY r.id DESC LIMIT 100",(u['id'],)).fetchall();items=[]
  for x in rows:
   item=social_out(c,x,u);item['social']['viewer_count']=c.execute('SELECT COUNT(*) FROM social_story_views WHERE story_id=?',(x['id'],)).fetchone()[0];items.append(item)
  return {'items':items,'next':None}

@app.post('/api/social/stories/{rid}/view')
def social_story_view(rid:int,r:Request):
 with db() as c:
  u=actor(c,r);x=getrec(c,rid);sd=c.execute("SELECT * FROM social_details WHERE record_id=? AND format='story'",(rid,)).fetchone()
  if not x or not sd or not access(c,x,u):err(404,'Story unavailable.')
  c.execute('INSERT OR IGNORE INTO social_story_views(story_id,user_id,created) VALUES(?,?,?)',(rid,u['id'],now()));return {'viewed':True}

@app.post('/api/social/stories/{rid}/reply')
def social_story_reply(rid:int,d:dict,r:Request):
 body=val(d,'body',1000,False);reaction=d.get('reaction','')
 if not isinstance(reaction,str) or len(reaction)>20:err(400,'Invalid reaction.')
 text=' '.join(x for x in (reaction.strip(),body) if x)
 if not text:err(400,'Reply or reaction required.')
 with db() as c:
  u=actor(c,r);x=getrec(c,rid);sd=c.execute("SELECT * FROM social_details WHERE record_id=? AND format='story'",(rid,)).fetchone()
  if not x or not sd or not access(c,x,u):err(404,'Story unavailable.')
  mid=c.execute('INSERT INTO comments(record_id,owner,body,created) VALUES(?,?,?,?)',(rid,u['id'],text,now())).lastrowid
  notice(c,x['owner'],u['id'],'comment',rid);audit(c,u,'story.reply',mid);return {'id':mid}

@app.post('/api/social/highlights')
def social_highlight_create(d:dict,r:Request):
 title=val(d,'title',120);story_ids=d.get('story_ids',[])
 if not isinstance(story_ids,list) or not 1<=len(story_ids)<=30 or any(type(x) is not int or x<1 for x in story_ids):err(400,'Choose one to thirty Stories.')
 with db() as c:
  u=actor(c,r);valid=[]
  for sid in dict.fromkeys(story_ids):
   x=c.execute('SELECT r.* FROM records r JOIN social_details sd ON sd.record_id=r.id AND sd.format=\'story\' WHERE r.id=? AND r.owner=?',(sid,u['id'])).fetchone()
   if not x:err(404,'Story unavailable.')
   valid.append(sid)
  hid=c.execute('INSERT INTO social_highlights(owner,title,created) VALUES(?,?,?)',(u['id'],title,now())).lastrowid
  c.executemany('INSERT INTO social_highlight_items(highlight_id,story_id,position) VALUES(?,?,?)',[(hid,sid,i) for i,sid in enumerate(valid)])
  audit(c,u,'highlight.create',hid);return {'id':hid,'title':title}

@app.get('/api/social/highlights/{hid}')
def social_highlight_detail(hid:int,r:Request):
 with db() as c:
  u=actor(c,r,False);h=c.execute('SELECT * FROM social_highlights WHERE id=?',(hid,)).fetchone()
  if not h:err(404,'Highlight unavailable.')
  items=[]
  for x in c.execute('SELECT r.* FROM social_highlight_items hi JOIN records r ON r.id=hi.story_id WHERE hi.highlight_id=? ORDER BY hi.position',(hid,)):
   if not access(c,x,u):continue
   item=social_out(c,x,u);item['media']=item['social']['media'];items.append(item)
  if not items:err(404,'Highlight unavailable.')
  return {'id':h['id'],'title':h['title'],'items':items}

@app.delete('/api/social/highlights/{hid}')
def social_highlight_delete(hid:int,r:Request):
 with db() as c:
  u=actor(c,r);h=c.execute('SELECT * FROM social_highlights WHERE id=? AND owner=?',(hid,u['id'])).fetchone()
  if not h:err(404,'Highlight unavailable.')
  c.execute('DELETE FROM social_highlights WHERE id=?',(hid,));audit(c,u,'highlight.delete',hid);return {'ok':True}

@app.get('/api/social/profile')
def social_profile(r:Request):
 with db() as c:
  u=actor(c,r);return social_account_payload(c,dict(u),u)

@app.put('/api/social/profile')
def social_profile_update(d:dict,r:Request):
 with db() as c:
  u=actor(c,r);name=val(d,'name',80);bio=val(d,'bio',500,False);c.execute('UPDATE users SET name=?,bio=? WHERE id=?',(name,bio,u['id']));return social_account_payload(c,dict(c.execute('SELECT * FROM users WHERE id=?',(u['id'],)).fetchone()),u)

@app.post('/api/social/accounts/{uid}/follow')
def social_account_follow(uid:int,d:dict,r:Request):
 if type(d.get('active')) is not bool:err(400,'active must be boolean.')
 with db() as c:
  u=actor(c,r);target=c.execute('SELECT * FROM users WHERE id=?',(uid,)).fetchone();ch=c.execute('SELECT * FROM channels WHERE owner=?',(uid,)).fetchone()
  if not target or not ch or uid==u['id']:err(404,'Account unavailable.')
  if c.execute('SELECT 1 FROM blocks WHERE (user_id=? AND blocked_id=?) OR (user_id=? AND blocked_id=?)',(u['id'],uid,uid,u['id'])).fetchone():err(404,'Account unavailable.')
  if d['active']:
   created=c.execute('INSERT OR IGNORE INTO follows(follower_id,following_id) VALUES(?,?)',(u['id'],uid)).rowcount
   if ch:c.execute('INSERT OR IGNORE INTO channel_follows VALUES(?,?)',(u['id'],ch['id']))
   if created:notice(c,uid,u['id'],'follow',uid)
  else:
   c.execute('DELETE FROM follows WHERE follower_id=? AND following_id=?',(u['id'],uid))
   if ch:c.execute('DELETE FROM channel_follows WHERE user_id=? AND channel_id=?',(u['id'],ch['id']))
  return {'following':d['active'],'requested':False}

@app.get('/api/social/follow-requests')
def social_follow_requests(r:Request):
 with db() as c:
  actor(c,r);return {'items':[],'next':None}

def message_mode(c,uid):
 row=c.execute('SELECT mode FROM message_preferences WHERE user_id=?',(uid,)).fetchone();return row[0] if row else 'off'
def can_message(c,a,b):
 if a==b or mutually_blocked(c,a,b):return False
 mode=message_mode(c,b)
 if mode=='all':return True
 if mode=='following':return bool(c.execute('SELECT 1 FROM follows WHERE follower_id=? AND following_id=?',(b,a)).fetchone() or c.execute('SELECT 1 FROM channel_follows f JOIN channels ch ON ch.id=f.channel_id WHERE f.user_id=? AND ch.owner=?',(b,a)).fetchone())
 return False
@app.get('/api/social/messages/preferences')
def dm_prefs(r:Request):
 with db() as c:return {'mode':message_mode(c,actor(c,r)['id'])}
@app.put('/api/social/messages/preferences')
def dm_pref_update(d:dict,r:Request):
 mode=val(d,'mode',20)
 if mode not in ('off','following','all'):err(400,'Invalid message permission.')
 with db() as c:
  u=actor(c,r);c.execute('INSERT INTO message_preferences VALUES(?,?) ON CONFLICT(user_id) DO UPDATE SET mode=excluded.mode',(u['id'],mode));return {'mode':mode}
@app.get('/api/social/messages/people')
def dm_people(r:Request,q:str=''):
 if not q.strip() or len(q)>100:return []
 with db() as c:
  u=actor(c,r);uid=u['id'];rows=c.execute('SELECT id,name,handle FROM users WHERE id<>? AND (instr(lower(handle),lower(?))>0 OR instr(lower(name),lower(?))>0) AND NOT EXISTS(SELECT 1 FROM blocks WHERE (user_id=? AND blocked_id=users.id) OR (blocked_id=? AND user_id=users.id)) ORDER BY handle',(uid,q,q,uid,uid));out=[]
  for x in rows:
   if can_message(c,uid,x['id']) or c.execute('SELECT 1 FROM direct_messages WHERE (sender=? AND recipient=?) OR (sender=? AND recipient=?)',(uid,x['id'],x['id'],uid)).fetchone():out.append(dict(x))
   if len(out)>=30:break
  return out
@app.get('/api/social/messages')
def dm_inbox(r:Request,before:int=0,limit:int=30):
 if before<0 or not 1<=limit<=50:err(400,'Invalid pagination.')
 with db() as c:
  u=actor(c,r);uid=u['id'];rows=c.execute("""WITH peers AS (SELECT CASE WHEN sender=? THEN recipient ELSE sender END peer,MAX(id) last_id FROM direct_messages WHERE (sender=? OR recipient=?) AND removed=0 GROUP BY peer) SELECT u.id,u.name,u.handle,p.last_id,m.body,m.kind,m.media,m.shared_record_id,m.created,m.sender,m.read_at FROM peers p JOIN users u ON u.id=p.peer JOIN direct_messages m ON m.id=p.last_id WHERE (?=0 OR p.last_id<?) AND NOT EXISTS(SELECT 1 FROM blocks WHERE (user_id=? AND blocked_id=p.peer) OR (blocked_id=? AND user_id=p.peer)) ORDER BY p.last_id DESC LIMIT ?""",(uid,uid,uid,before,before,uid,uid,limit+1)).fetchall();items=[dict(x) for x in rows[:limit]];return {'items':items,'next':items[-1]['last_id'] if len(rows)>limit else None}
@app.get('/api/social/messages/{peer}')
def dm_thread(peer:int,r:Request,before:int=0,limit:int=40):
 if before<0 or not 1<=limit<=60:err(400,'Invalid pagination.')
 with db() as c:
  u=actor(c,r);uid=u['id'];p=c.execute('SELECT id,name,handle FROM users WHERE id=?',(peer,)).fetchone()
  if not p or uid==peer or mutually_blocked(c,uid,peer):err(404,'Conversation unavailable.')
  if not can_message(c,uid,peer) and not c.execute('SELECT 1 FROM direct_messages WHERE (sender=? AND recipient=?) OR (sender=? AND recipient=?)',(uid,peer,peer,uid)).fetchone() and not c.execute('SELECT 1 FROM channels WHERE owner=?',(peer,)).fetchone():err(404,'Conversation unavailable.')
  rows=c.execute('SELECT id,sender,recipient,body,kind,media,shared_record_id,created,read_at FROM direct_messages WHERE removed=0 AND ((sender=? AND recipient=?) OR (sender=? AND recipient=?)) AND (?=0 OR id<?) ORDER BY id DESC LIMIT ?',(uid,peer,peer,uid,before,before,limit+1)).fetchall();items=[]
  for row in rows[:limit]:
   item=dict(row);ref=item.get('shared_record_id')
   if ref and not access(c,getrec(c,ref),u):item['shared_record_id']=None;item['body']='Shared content is no longer available.';item['kind']='text'
   items.append(item)
  return {'peer':dict(p),'items':items,'next':items[-1]['id'] if len(rows)>limit else None,'can_send':can_message(c,uid,peer)}
@app.post('/api/social/messages/{peer}')
def dm_send(peer:int,d:dict,r:Request):
 body=d.get('body','')
 if not isinstance(body,str) or len(body)>2000:err(400,'body: invalid length (max 2000)')
 kind=d.get('kind','text')
 if kind not in ('text','media','share'):err(400,'Invalid message type.')
 media=d.get('media','') or ''
 if not isinstance(media,str) or len(media)>1000:err(400,'Invalid media.')
 shared=d.get('shared_record_id')
 if kind=='share':
  if type(shared) is not int or shared<1:err(400,'A shared post is required.')
 elif shared is not None:err(400,'Invalid shared post.')
 with db() as c:
  u=actor(c,r);uid=u['id']
  if not c.execute('SELECT 1 FROM users WHERE id=?',(peer,)).fetchone() or not can_message(c,uid,peer):err(403,'Recipient does not accept messages from this account.')
  if kind=='share':
   shared_row=getrec(c,shared)
   if not shared_row or shared_row['state']!='published' or not access(c,shared_row,u):err(403,'This post cannot be shared.')
  rate(c,'dm:'+str(uid),30,60);mid=c.execute('INSERT INTO direct_messages(sender,recipient,body,kind,media,shared_record_id,created) VALUES(?,?,?,?,?,?,?)',(uid,peer,body,kind,media,shared if kind=='share' else None,now())).lastrowid;notice(c,peer,uid,'message',mid);return {'id':mid,'kind':kind,'shared_record_id':shared if kind=='share' else None}
@app.post('/api/social/messages/{peer}/read')
def dm_read(peer:int,r:Request):
 with db() as c:
  u=actor(c,r);uid=u['id']
  if mutually_blocked(c,uid,peer):err(404,'Conversation unavailable.')
  c.execute('UPDATE direct_messages SET read_at=? WHERE sender=? AND recipient=? AND read_at IS NULL',(now(),peer,uid));return {'ok':True}
@app.post('/api/social/messages/item/{mid}/remove')
def dm_remove(mid:int,r:Request):
 with db() as c:
  u=actor(c,r)
  if not c.execute('UPDATE direct_messages SET removed=1 WHERE id=? AND sender=? AND removed=0',(mid,u['id'])).rowcount:err(404,'Message unavailable.')
  audit(c,u,'message.remove',mid);return {'ok':True}
@app.post('/api/social/messages/item/{mid}/report')
def dm_report(mid:int,d:dict,r:Request):
 reason=val(d,'reason',500)
 with db() as c:
  u=actor(c,r);m=c.execute('SELECT * FROM direct_messages WHERE id=? AND recipient=?',(mid,u['id'])).fetchone()
  if not m:err(404,'Message unavailable.')
  rate(c,'dmreport:'+str(u['id']),20,3600);c.execute('INSERT OR IGNORE INTO message_reports(message_id,reporter,reason,created) VALUES(?,?,?,?)',(mid,u['id'],reason,now()));return {'ok':True}
@app.get('/api/admin/message-reports')
def dm_reports(r:Request):
 with db() as c:
  admin_actor(c,r);return [dict(x) for x in c.execute('SELECT q.id,q.reason,q.status,q.created,m.body,m.sender,m.recipient FROM message_reports q JOIN direct_messages m ON m.id=q.message_id ORDER BY q.id DESC LIMIT 100')]
@app.post('/api/admin/message-reports/{rid}')
def dm_moderate(rid:int,d:dict,r:Request):
 decision=val(d,'decision',20)
 if decision not in ('hide','dismiss'):err(400,'Invalid decision.')
 with db() as c:
  u=admin_actor(c,r);q=c.execute("SELECT * FROM message_reports WHERE id=? AND status='open'",(rid,)).fetchone()
  if not q:err(404,'Open report unavailable.')
  if decision=='hide':c.execute('UPDATE direct_messages SET removed=1 WHERE id=?',(q['message_id'],))
  c.execute('UPDATE message_reports SET status=? WHERE id=?',(decision,rid));audit(c,u,'message.moderation.'+decision,rid);return {'ok':True}

# V7 native photo vault and durable local publishing calendar.
import asyncio, base64, binascii, logging, warnings
from PIL import Image, ImageOps, UnidentifiedImageError
with db() as c:
 c.executescript('''
 CREATE TABLE IF NOT EXISTS social_media(id TEXT PRIMARY KEY,owner INTEGER NOT NULL REFERENCES users(id),name TEXT NOT NULL,content BLOB NOT NULL,created INTEGER NOT NULL);
 CREATE INDEX IF NOT EXISTS social_media_owner ON social_media(owner,created);
 CREATE TABLE IF NOT EXISTS social_schedule(record_id INTEGER PRIMARY KEY REFERENCES records(id),owner INTEGER NOT NULL REFERENCES users(id),due INTEGER NOT NULL,status TEXT NOT NULL DEFAULT 'pending',reason TEXT NOT NULL DEFAULT '',updated INTEGER NOT NULL);
 CREATE INDEX IF NOT EXISTS social_schedule_due ON social_schedule(status,due);
 CREATE INDEX IF NOT EXISTS social_comments_page ON comments(record_id,hidden,id);
 ''')
 dmcols={x['name'] for x in c.execute('PRAGMA table_info(direct_messages)')}
 if 'kind' not in dmcols:c.execute("ALTER TABLE direct_messages ADD COLUMN kind TEXT NOT NULL DEFAULT 'text'")
 if 'media' not in dmcols:c.execute("ALTER TABLE direct_messages ADD COLUMN media TEXT NOT NULL DEFAULT ''")
 if 'shared_record_id' not in dmcols:c.execute('ALTER TABLE direct_messages ADD COLUMN shared_record_id INTEGER REFERENCES records(id)')
MEDIA_PATH=re.compile(r'/api/social/media/([a-f0-9]{32})\Z')
def social_media_value(s):
 return s if MEDIA_PATH.fullmatch(s) else checkurl(s)
def validate_social_media(c,u,s,fmt):
 m=MEDIA_PATH.fullmatch(s)
 if m and (fmt not in ('photo','story') or not c.execute('SELECT 1 FROM social_media WHERE id=? AND owner=?',(m[1],u['id'])).fetchone()):err(400,'Select an image from your own media vault.')
 if fmt in ('photo','story','video','audio') and not s:err(400,'Choose media or enter a direct HTTPS URL.')
@app.post('/api/social/media')
def upload_social_media(d:dict,r:Request):
 name=val(d,'name',120);encoded=val(d,'data',870000)
 with db() as c:
  u=actor(c,r);rate(c,'media:'+str(u['id']),15,60)
  try:
   raw=base64.b64decode(encoded,validate=True)
   if len(raw)>650000:err(413,'Image exceeds 650 KB. Resize it first.')
   with warnings.catch_warnings():
    warnings.simplefilter('error',Image.DecompressionBombWarning)
    with Image.open(io.BytesIO(raw)) as im:
     if im.format not in ('JPEG','PNG','WEBP') or im.width*im.height>16000000 or getattr(im,'n_frames',1)!=1:err(400,'Choose a single JPEG, PNG or WebP photo up to 16 megapixels.')
     im=ImageOps.exif_transpose(im).convert('RGB');im.thumbnail((1600,1600));buf=io.BytesIO();im.save(buf,format='JPEG',quality=88,optimize=True);data=buf.getvalue()
  except (ValueError,OSError,binascii.Error,Image.DecompressionBombError,Image.DecompressionBombWarning):err(400,'Invalid or unsafe image.')
  c.execute('BEGIN IMMEDIATE') if not c.in_transaction else None
  used=c.execute('SELECT COALESCE(SUM(length(content)),0) FROM social_media WHERE owner=?',(u['id'],)).fetchone()[0]
  if used+len(data)>25000000:err(413,'Your 25 MB local media quota is full.')
  mid=secrets.token_hex(16);c.execute('INSERT INTO social_media VALUES(?,?,?,?,?)',(mid,u['id'],name,data,now()));audit(c,u,'social.media.upload');return {'id':mid,'url':'/api/social/media/'+mid}
@app.get('/api/social/media')
def list_social_media(r:Request,before:int=0):
 with db() as c:
  u=actor(c,r);rows=c.execute('SELECT id,name,created,length(content) AS bytes,rowid AS cursor FROM social_media WHERE owner=? AND (?=0 OR rowid<?) ORDER BY rowid DESC LIMIT 31',(u['id'],before,before)).fetchall();return {'items':[dict(x) for x in rows[:30]],'next':rows[29]['cursor'] if len(rows)>30 else None}
@app.get('/api/social/media/{mid}')
def read_social_media(mid:str,r:Request):
 with db() as c:
  u=actor(c,r,False);x=c.execute('SELECT * FROM social_media WHERE id=?',(mid,)).fetchone()
  if not x:err(404,'Image unavailable.')
  path='/api/social/media/'+mid
  if not (u and u['id']==x['owner']):
   if not any(access(c,rec,u) and rec['state']=='published' for rec in c.execute('SELECT r.* FROM records r JOIN social_details s ON s.record_id=r.id WHERE s.media=? AND r.owner=?',(path,x['owner']))):err(404,'Image unavailable.')
  return Response(x['content'],media_type='image/jpeg',headers={'Cache-Control':'no-store','Content-Disposition':'inline; filename="photo.jpg"'})
@app.delete('/api/social/media/{mid}')
def remove_social_media(mid:str,r:Request):
 with db() as c:
  u=actor(c,r);c.execute('BEGIN IMMEDIATE');x=c.execute('SELECT * FROM social_media WHERE id=? AND owner=?',(mid,u['id'])).fetchone()
  if not x:err(404,'Image unavailable.')
  if c.execute('SELECT 1 FROM social_details WHERE media=?',('/api/social/media/'+mid,)).fetchone():err(409,'Image is attached to a retained post. Replace the image before deleting it.')
  c.execute('DELETE FROM social_media WHERE id=?',(mid,));audit(c,u,'social.media.remove');return {'ok':True}
@app.get('/api/social/comments/{rid}/page')
def social_comment_page(rid:int,r:Request,before:int=0,limit:int=30):
 if before<0 or not 1<=limit<=50:err(400,'Invalid pagination.')
 with db() as c:
  u=actor(c,r,False);uid=u['id'] if u else 0;x=getrec(c,rid)
  if not access(c,x,u):err(404,'Conversation unavailable.')
  if x['state']!='published':return {'items':[],'next':None}
  rows=c.execute('SELECT m.id,m.body,m.created,m.owner,u.name FROM comments m JOIN users u ON u.id=m.owner WHERE m.record_id=? AND m.hidden=0 AND (?=0 OR m.id<?) AND NOT EXISTS(SELECT 1 FROM blocks WHERE (user_id=? AND blocked_id=m.owner) OR (blocked_id=? AND user_id=m.owner)) ORDER BY m.id DESC LIMIT ?',(rid,before,before,uid,uid,limit+1)).fetchall();return {'items':[dict(x) for x in rows[:limit]][::-1],'next':rows[limit-1]['id'] if len(rows)>limit else None}
@app.get('/api/social/schedule')
def calendar_list(r:Request,before:int=0):
 with db() as c:
  u=actor(c,r);rows=c.execute('SELECT s.*,r.title,r.state FROM social_schedule s JOIN records r ON r.id=s.record_id WHERE s.owner=? AND (?=0 OR s.record_id<?) ORDER BY s.record_id DESC LIMIT 31',(u['id'],before,before)).fetchall();return {'items':[dict(x) for x in rows[:30]],'next':rows[29]['record_id'] if len(rows)>30 else None}
@app.put('/api/social/schedule/{rid}')
def schedule_post(rid:int,d:dict,r:Request):
 due=num(d,'due',now()+60,now()+366*86400)
 with db() as c:
  u=actor(c,r);c.execute('BEGIN IMMEDIATE');x=getrec(c,rid);sd=c.execute('SELECT * FROM social_details WHERE record_id=?',(rid,)).fetchone()
  if not x or x['owner']!=u['id'] or not sd:err(404,'Draft unavailable.')
  if x['state']!='draft' or sd['format']=='story' or not access(c,x,u):err(409,'Only an eligible unpublished social draft can be scheduled.')
  validate_social_media(c,u,sd['media'],sd['format']);c.execute("INSERT INTO social_schedule VALUES(?,?,?,'pending','',?) ON CONFLICT(record_id) DO UPDATE SET due=excluded.due,status='pending',reason='',updated=excluded.updated",(rid,u['id'],due,now()));audit(c,u,'social.schedule',rid);return {'due':due}
@app.post('/api/social/schedule/{rid}/cancel')
def cancel_schedule(rid:int,r:Request):
 with db() as c:
  u=actor(c,r);n=c.execute("UPDATE social_schedule SET status='cancelled',reason='Cancelled by owner',updated=? WHERE record_id=? AND owner=? AND status='pending'",(now(),rid,u['id'])).rowcount
  if not n:err(409,'Pending schedule unavailable.')
  audit(c,u,'social.schedule.cancel',rid);return {'ok':True}
def publish_due():
 with db() as c:
  c.execute('BEGIN IMMEDIATE');t=now()
  for s in c.execute("SELECT * FROM social_schedule WHERE status='pending' AND due<=? ORDER BY due LIMIT 100",(t,)).fetchall():
   rid=s['record_id'];x=getrec(c,rid);sd=c.execute('SELECT * FROM social_details WHERE record_id=?',(rid,)).fetchone();u=c.execute('SELECT * FROM users WHERE id=?',(s['owner'],)).fetchone();reason=''
   if not x or not sd or not u or x['owner']!=s['owner'] or x['state']!='draft':reason='Draft no longer available'
   elif sd['circle_id'] and (not c.execute('SELECT 1 FROM social_circle_members WHERE circle_id=? AND user_id=?',(sd['circle_id'],u['id'])).fetchone() or not access(c,x,u)):reason='Circle access changed'
   elif x['visibility']=='members' and not channel(c,u):reason='Creator channel required'
   else:
    try:validate_social_media(c,u,sd['media'],sd['format'])
    except HTTPException as e:reason=str(e.detail)
   if reason:c.execute("UPDATE social_schedule SET status='failed',reason=?,updated=? WHERE record_id=?",(reason,t,rid));continue
   c.execute("UPDATE records SET state='published',created=?,updated=? WHERE id=? AND state='draft'",(t,t,rid));c.execute("UPDATE social_schedule SET status='published',updated=? WHERE record_id=?",(t,rid));audit(c,u,'social.schedule.publish',rid)
async def schedule_loop():
 while True:
  try:await run_in_threadpool(publish_due)
  except Exception:logging.getLogger('sir.schedule').exception('Scheduled publication failed')
  await asyncio.sleep(5)
async def start_social_scheduler():app.state.social_scheduler=asyncio.create_task(schedule_loop())
async def stop_social_scheduler():
 task=getattr(app.state,'social_scheduler',None)
 if task:
  task.cancel()
  try:await task
  except asyncio.CancelledError:pass

@app.get('/api/health')
def health():
 with db() as c:c.execute('SELECT 1').fetchone()
 return {'status':'ok'}
@app.get('/')
def index():return FileResponse(ROOT/'public'/'index.html')
@app.get('/favicon.ico')
def favicon():return FileResponse(ROOT/'public'/'favicon.svg',media_type='image/svg+xml')
app.mount('/assets',StaticFiles(directory=ROOT/'public'/'assets'),name='assets')
app.mount('/static',StaticFiles(directory=ROOT/'public'),name='static')
if __name__=='__main__':
 parser=argparse.ArgumentParser();parser.add_argument('--grant-admin',metavar='EMAIL');args=parser.parse_args()
 if args.grant_admin:
  with db() as c:
   u=c.execute('SELECT * FROM users WHERE email=?',(args.grant_admin.lower(),)).fetchone()
   if not u:raise SystemExit('Register the user first.')
   c.execute("UPDATE users SET admin=1,role='admin' WHERE id=?",(u['id'],));audit(c,u,'admin.granted',u['id']);print('Admin role granted locally.')
 else:
  import uvicorn;uvicorn.run(app,host='127.0.0.1',port=int(os.getenv('PORT','8080')))
