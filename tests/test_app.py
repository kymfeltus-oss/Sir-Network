import os, tempfile, sys
from pathlib import Path
os.environ['SIR_DB']=str(Path(tempfile.mkdtemp())/'test.sqlite3')
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from server import app,db,now,tokenhash
from fastapi.testclient import TestClient
O={'Origin':'http://testserver'}
def client():return TestClient(app,headers=O)
def register(c,n):
 r=c.post('/api/register',json={'email':n+'@example.com','handle':n,'name':n,'password':'correct-horse-1234'});assert r.status_code==201,r.text;return r.json()['id']
def channel(c,n):assert c.post('/api/channel',json={'name':n,'handle':n,'bio':'Editorial and culture','category':'Culture'}).status_code==200
def rec(c,k,t,extra={},visibility='public',state='published'):
 r=c.post('/api/records',json={'kind':k,'title':t,'body':'Text for '+t,'extra':extra,'visibility':visibility,'state':state});assert r.status_code==200,r.text;return r.json()['id']
def test_workflows():
 a,b,g=client(),client(),client();aid=register(a,'alpha');bid=register(b,'bravo');channel(a,'alpha');channel(b,'bravo')
 assert g.get('/api/me').status_code==401
 invalid=client();invalid.cookies.set('sir_session','invalid-session-token');assert invalid.get('/api/me').status_code==401
 expired=client();expired.cookies.set('sir_session','expired-session-token')
 with db() as c:c.execute('INSERT INTO sessions(token,user_id,expires) VALUES(?,?,?)',(tokenhash('expired-session-token'),aid,now()-1))
 assert expired.get('/api/me').status_code==401
 assert g.get('/api/health').json()=={'status':'ok'}
 assert g.post('/api/records',json={'kind':'post','title':'No'}).status_code==401
 assert a.post('/api/profile',json={'name':'Alpha','bio':'Hello','interests':'Fashion','alerts':True}).status_code==200
 me=a.get('/api/me');assert me.status_code==200;assert set(me.json())=={'user','channel','brand','onboarding_required','capabilities'};assert me.json()['user']['name']=='Alpha'
 cid=me.json()['channel']['id'];assert b.post(f'/api/follow/{cid}',json={}).json()['following']
 p=rec(a,'post','Real post');art=rec(a,'article','Real article');private=rec(a,'article','Private article',visibility='members');draft=rec(a,'article','Draft',state='draft')
 assert g.get(f'/api/records/{p}').status_code==200
 assert g.get(f'/api/records/{private}').status_code==404
 assert b.get(f'/api/records/{draft}').status_code==404
 assert a.get(f'/api/records/{private}').status_code==200
 assert b.put(f'/api/records/{p}',json={'kind':'post','title':'Hijack','body':'no'}).status_code==404
 assert b.post(f'/api/records/{p}/comments',json={'body':'Real reply'}).status_code==200
 assert a.get(f'/api/records/{p}/comments').json()[0]['body']=='Real reply'
 assert b.post(f'/api/records/{p}/action',json={'kind':'like'}).json()['active']
 assert b.post(f'/api/records/{p}/action',json={'kind':'save'}).json()['active']
 assert b.get('/api/records?scope=saved').json()[0]['id']==p
 assert p in [x['id'] for x in b.get('/api/records?scope=following').json()]
 e=rec(a,'event','Real event',{'schedule':'2027-01-15 18:00 CST','location':'Online'});assert b.post(f'/api/records/{e}/action',json={'kind':'rsvp'}).json()['active'];assert b.get('/api/dashboard').json()['rsvps'][0]['id']==e
 contact=rec(a,'contact','Contact A',{'email':'a@example.org','consent':True});rec(a,'contact','Private contact',{'email':'private@example.org','consent':False})
 assert b.get(f'/api/records/{contact}').status_code==404
 assert 'a@example.org' in a.get('/api/contacts/export').text
 assert 'private@example.org' not in a.get('/api/contacts/export').text
 assert 'a@example.org' not in b.get('/api/contacts/export').text
 proposal=rec(a,'collab','Proposal',{'target':bid,'split':60});assert b.post(f'/api/collab/{proposal}',json={'decision':'accepted'}).status_code==200
 assert a.get(f'/api/records/{proposal}').json()['extra']['decision']=='accepted'
 assert b.post(f'/api/collab/{proposal}',json={'decision':'declined'}).status_code==409
 assert b.post('/api/brand',json={'name':'Brand','description':'Culture'}).status_code==200
 campaign=rec(b,'campaign','Campaign',{'amount_cents':10000});assert g.get(f'/api/records/{campaign}').status_code==200
 assert b.get('/api/admin').status_code==403
 assert b.post(f'/api/records/{p}/report',json={'reason':'Review request'}).status_code==200
 with db() as c:c.execute('UPDATE users SET admin=1 WHERE id=?',(aid,))
 report=a.get('/api/admin').json()['reports'][0]['id'];assert a.post(f'/api/admin/report/{report}',json={'decision':'hide'}).status_code==200
 assert g.get(f'/api/records/{p}').status_code==404
 assert a.put(f'/api/records/{p}',json={'kind':'post','title':'Republish','body':'no'}).status_code==403
 assert b.get('/api/dashboard').json()['balance']==0
 assert not b.get('/api/me').json()['capabilities']['billing']
 assert b.post('/api/logout',json={}).status_code==200
 assert b.get('/api/me').status_code==401
 assert b.get('/api/dashboard').status_code==401
 assert b.post('/api/login',json={'email':'bravo@example.com','password':'correct-horse-1234'}).status_code==200
 assert b.post('/api/profile',headers={'Origin':'https://evil.example'},json={'name':'Bad'}).status_code==403
 assert b.post('/api/records',json={'kind':'post','title':'X','body':'x','extra':{'media':'javascript:alert(1)'}}).status_code==400
