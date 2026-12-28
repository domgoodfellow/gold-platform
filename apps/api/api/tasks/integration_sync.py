import json
import os
import secrets
from http.server import BaseHTTPRequestHandler
from app.core.config import load_integration_settings
from app.core import db, heartbeat
from app.services.integrations.synchronization import synchronize
from app.services.integrations.calendar import push as push_calendar


class handler(BaseHTTPRequestHandler):
    def do_GET(self):
        secret=os.environ.get('CRON_SECRET')
        if not secret or not secrets.compare_digest(self.headers.get('authorization',''),f'Bearer {secret}'):
            self.send_response(401);self.end_headers();return
        settings=load_integration_settings()
        if settings is None:self.send_response(503);self.end_headers();return
        done=heartbeat.recorded(settings,heartbeat.INTEGRATION_SYNC,lambda:self._work(settings))
        raw=json.dumps({'processed':done['processed'],'calendar':done['calendar']}).encode()
        self.send_response(200);self.send_header('content-type','application/json');self.send_header('content-length',str(len(raw)))
        self.end_headers();self.wfile.write(raw)

    def _work(self,settings):
        rows=db._integration_rpc(settings,'due_integration_resource_syncs',{})
        failed=0
        for row in rows:
            try:synchronize(settings,row['resource_id'])
            except Exception:failed+=1
        # Then what GildOps changed in calendars that publish or are two-way (ADR-065).
        try:pushed=push_calendar(settings,limit=50)
        except Exception:pushed={'error':'Calendar changes could not be sent.'}
        return {'processed':len(rows),'failed':failed,'calendar':pushed}
