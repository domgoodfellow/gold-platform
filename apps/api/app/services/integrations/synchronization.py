from __future__ import annotations
from app.connectors import oauth_provider_for, oauth_app_for
from app.connectors.synchronization import read_page
from app.connectors.base import SourceCursorExpired
from app.core import db
from app.errors import ValidationError
from app.providers.providers import UpstreamRefused
from app.services.integrations import credentials
from app.services.integrations import calendar as calendar_service


# Records sent to the database in one call; it stops any one call after a few seconds.
COMMIT_RECORDS=500


def synchronize(settings,resource_id):
    job=db._integration_rpc(settings,'claim_integration_resource_sync',{'p_resource_id':resource_id})
    if not job:return {'started':False,'message':'Synchronization is disabled or already running.'}
    try:
        provider,app=oauth_provider_for(job['connector_key']),oauth_app_for(job['connector_key'])
        if provider is None or app is None:raise ValidationError('The OAuth application is not configured.')
        held=credentials.held(settings,job['connection_id'])
        if not held:raise ValidationError('Reconnect this account.')
        token,_=credentials.usable_token(settings,provider,app,job['connection_id'],held)
        restarted=False
        try:page=read_page(provider,token,job['resource_type'],job['external_id'],job['cursor'],job['parameters'])
        except SourceCursorExpired:
            page=read_page(provider,token,job['resource_type'],job['external_id'],{},job['parameters'])
            restarted=True
        calendar={}
        if job['resource_type'] in calendar_service.CALENDAR_TYPES and page.records:
            # Applied under the same lease, before the page is committed; repeating it changes nothing.
            try:calendar=calendar_service.reconcile(settings,resource_id,job['lease_id'],page.records)
            except RuntimeError as failure:raise ValidationError('Calendar changes could not be applied. They will be read again.') from failure
        records=page.records
        # A large worksheet is saved in parts. Only the last marks what has gone from the source, so a run
        # that ends early removes nothing and the next one starts again.
        while len(records)>COMMIT_RECORDS:
            db._integration_rpc(settings,'commit_integration_resource_sync',{'p_resource_id':resource_id,'p_lease_id':job['lease_id'],
                'p_records':records[:COMMIT_RECORDS],'p_cursor':job['cursor'],'p_complete':False,'p_snapshot':page.snapshot,'p_error':None,'p_restart':restarted})
            records,restarted=records[COMMIT_RECORDS:],False
            held_lease=db._integration_rpc(settings,'claim_integration_resource_sync',{'p_resource_id':resource_id})
            if not held_lease:return {'started':True,'complete':False,'records':len(page.records)-len(records)}
            job=held_lease
        db._integration_rpc(settings,'commit_integration_resource_sync',{'p_resource_id':resource_id,'p_lease_id':job['lease_id'],
            'p_records':records,'p_cursor':page.cursor,'p_complete':page.complete,'p_snapshot':page.snapshot,'p_error':None,'p_restart':restarted})
        return {'started':True,'complete':page.complete,'records':len(page.records),**({'calendar':calendar} if calendar else {})}
    except (UpstreamRefused,ValidationError) as error:
        message=str(error)[:300]
        for secret in [locals().get('token'),(locals().get('held') or {}).get('refresh_token')]:
            if secret:message=message.replace(secret,'[redacted]')
        db._integration_rpc(settings,'commit_integration_resource_sync',{'p_resource_id':resource_id,'p_lease_id':job['lease_id'],
            'p_records':[],'p_cursor':job['cursor'],'p_complete':False,'p_snapshot':False,'p_error':message})
        return {'started':True,'complete':False,'error':message}


def operate(settings,caller,arguments):
    from app.services.integrations.operations import _rest,_require_manage
    resource_id=str(arguments.get('resource_id') or '')
    rows=_rest(settings,caller,'GET','integration_resources',params={'id':f'eq.{resource_id}','select':'id,organization_id'}).json()
    if not rows:raise ValidationError('No such resource.')
    _require_manage(settings,caller,rows[0]['organization_id'])
    if arguments.get('configure'):
        _rest(settings,caller,'POST','rpc/configure_integration_resource_sync',json={'p_resource_id':resource_id,
            'p_enabled':arguments.get('enabled') is True,'p_parameters':arguments.get('parameters') or {}})
    return synchronize(settings,resource_id)


def push_calendar(settings,caller,arguments):
    """Send one event a person just saved, without waiting for the next scheduled run.

    The person's own session must be able to read the event; what is sent is only what the
    database already marked as due, so this cannot send anything a person could not have saved.
    """
    from app.services.integrations.operations import _rest
    event_id=str(arguments.get('event_id') or '')
    rows=_rest(settings,caller,'GET','calendar_events',params={'id':f'eq.{event_id}','select':'id'}).json()
    if not rows:raise ValidationError('No such event.')
    return calendar_service.push(settings,event_id=event_id,limit=1)
