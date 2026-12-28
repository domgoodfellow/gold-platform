import re
from urllib.parse import unquote
from app.connectors.synchronization import _rows, read_page
from app.providers.providers import UpstreamRefused
import pytest


def test_rows_require_stable_unique_keys_and_preserve_headers():
    assert _rows([['id','name'],['42','Alice'],['','']],0)==[{'external_id':'42','display_name':'42','metadata':{'headers':['id','name'],'values':['42','Alice']},'deleted':False}]
    with pytest.raises(UpstreamRefused,match='duplicate'):_rows([['id'],['42'],['42']],0)
    with pytest.raises(UpstreamRefused,match='stable key'):_rows([['id','name'],['','Alice']],0)
    with pytest.raises(UpstreamRefused,match='500'):_rows([['id']]+[[str(i)] for i in range(501)],0)


class Sheet:
    """A worksheet of `rows` rows in a grid of `grid`, answering like Google: windows only, and no empty rows at the end."""
    def __init__(self,rows,grid):self.rows=rows;self.grid=grid;self.asked=[]
    def _get(self,url,token,params=None):
        if '/values/' not in url:return {'sheets':[{'properties':{'title':'Other','gridProperties':{'rowCount':5}}},{'properties':{'title':"Bob's leads",'gridProperties':{'rowCount':self.grid}}}]}
        window=unquote(url.split('/values/')[1]);self.asked.append(window)
        start,end=(int(re.sub('[^0-9]','',cell)) for cell in window.split('!')[1].split(':'))
        return {'values':[['id','name'] if n==1 else [f'row-{n}',f'Business {n}'] for n in range(start,min(end,self.rows)+1)]}


def test_a_large_google_worksheet_is_read_whole_in_windows():
    sheet=Sheet(26_274,30_000)
    page=read_page(sheet,'token','google_sheet','file',{},{'range':"'Bob''s leads'!A1:Z",'key_column':0})
    assert len(page.records)==26_273 and page.records[-1]['external_id']=='row-26274'
    assert page.complete and page.snapshot
    assert sheet.asked[0]=="'Bob''s leads'!A1:Z5000" and sheet.asked[-1].endswith('A25001:Z30000')
    few=Sheet(26_274,30_000)
    assert len(read_page(few,'token','google_sheet','file',{},{'range':"Bob's leads!A1:Z101"}).records)==100
    with pytest.raises(UpstreamRefused,match='no worksheet'):read_page(sheet,'token','google_sheet','file',{},{'range':'Missing!A1:Z'})
    with pytest.raises(UpstreamRefused,match='Write the range'):read_page(sheet,'token','google_sheet','file',{},{'range':'everything'})
    with pytest.raises(UpstreamRefused,match='50,000'):read_page(Sheet(60_000,60_000),'token','google_sheet','file',{},{'range':"Bob's leads!A1:Z"})


def test_a_large_worksheet_is_saved_in_parts_and_only_the_last_marks_what_is_gone(monkeypatch):
    from app.connectors.synchronization import SyncPage
    from app.services.integrations import synchronization as sync
    calls=[];leases=iter(range(1,10))
    def rpc(_settings,name,payload):
        calls.append((name,payload))
        if name.startswith('claim'):return {'lease_id':next(leases),'connector_key':'google','connection_id':'c','resource_type':'google_sheet','external_id':'f','cursor':{},'parameters':{}}
    monkeypatch.setattr(sync.db,'_integration_rpc',rpc)
    monkeypatch.setattr(sync,'oauth_provider_for',lambda _k:object());monkeypatch.setattr(sync,'oauth_app_for',lambda _k:object())
    monkeypatch.setattr(sync.credentials,'held',lambda *_a:{'refresh_token':'r'});monkeypatch.setattr(sync.credentials,'usable_token',lambda *_a:('t',None))
    monkeypatch.setattr(sync,'read_page',lambda *_a:SyncPage([{'external_id':str(n)} for n in range(1200)],{},True,True))
    assert sync.synchronize(object(),'r')=={'started':True,'complete':True,'records':1200}
    commits=[p for n,p in calls if n.startswith('commit')]
    assert [(len(p['p_records']),p['p_complete'],p['p_lease_id']) for p in commits]==[(500,False,1),(500,False,2),(200,True,3)]


class Provider:
    def __init__(self,pages):self.pages=iter(pages);self.calls=[]
    def _get(self,url,token,params=None):self.calls.append((url,params));return next(self.pages)


def test_drive_initial_snapshot_captures_change_token_before_paging():
    provider=Provider([{'startPageToken':'start'},{'files':[{'id':'file','name':'A'}],'nextPageToken':'page2'}])
    page=read_page(provider,'token','google_drive_folder','folder',{}, {})
    assert page.snapshot and not page.complete
    assert page.cursor=={'phase':'initial','page':'page2','start_token':'start'}
    provider=Provider([{'files':[{'id':'file2','name':'B'}]}])
    finished=read_page(provider,'token','google_drive_folder','folder',page.cursor,{})
    assert finished.complete and finished.cursor=={'phase':'changes','page':'start'}
    assert provider.calls[0][1]['pageToken']=='page2'


def test_drive_tombstones_removals_and_moves_out_of_selected_folder():
    provider=Provider([{'newStartPageToken':'next','changes':[{'fileId':'deleted','removed':True},{'file':{'id':'moved','parents':['elsewhere']}}]}])
    page=read_page(provider,'token','google_drive_folder','selected',{'phase':'changes','page':'start'},{})
    assert all(record['deleted'] for record in page.records)
    assert page.complete and not page.snapshot


def test_graph_cursor_cannot_send_the_token_to_another_host():
    provider=Provider([])
    with pytest.raises(UpstreamRefused,match='invalid synchronization cursor'):
        read_page(provider,'token','microsoft_drive_folder','folder',{'url':'https://attacker.example/delta'},{})
    assert provider.calls==[]


def test_calendar_keeps_sync_token_while_paging_and_marks_cancelled_events():
    provider=Provider([{'nextPageToken':'second','items':[{'id':'event','status':'cancelled'}]}])
    page=read_page(provider,'token','google_calendar','cal',{'sync_token':'sync'},{})
    assert page.cursor=={'page':'second','sync_token':'sync'}
    assert page.records[0]['deleted'] and not page.snapshot


def test_graph_incremental_paging_never_becomes_a_full_snapshot():
    base='https://graph.microsoft.com/v1.0/me/drive/items/folder/delta'
    provider=Provider([{'value':[],'@odata.nextLink':base+'?page=2'},{'value':[],'@odata.deltaLink':base+'?delta=new'}])
    first=read_page(provider,'token','microsoft_drive_folder','folder',{'url':base+'?delta=old','initialized':True},{})
    last=read_page(provider,'token','microsoft_drive_folder','folder',first.cursor,{})
    assert not first.snapshot and not last.snapshot and last.complete
