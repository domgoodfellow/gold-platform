"""Google Workspace: one Google sign-in, reaching Calendar and Drive.

Read-only scopes, except Calendar events: GildOps publishes native events to a selected calendar
and changes events in a two-way calendar (ADR-065), so the sign-in asks for `calendar.events`. A
connection made before that holds only `calendar.readonly` and must reconnect before a calendar
can be set to Publish only or Two-way; the database refuses the setting until it has.
"""

from __future__ import annotations

from collections.abc import Mapping

import httpx

from app.connectors.base import Account, Capability, OAuthApp, OAuthProvider, bounded, limit, segment, text
from app.providers.providers import UpstreamRefused


class GoogleWorkspace(OAuthProvider):
    key = "google_workspace"
    authorize_endpoint = "https://accounts.google.com/o/oauth2/v2/auth"
    token_endpoint = "https://oauth2.googleapis.com/token"
    scopes = (
        "openid",
        "email",
        "https://www.googleapis.com/auth/calendar.readonly",
        "https://www.googleapis.com/auth/calendar.events",
        "https://www.googleapis.com/auth/drive.readonly",
        "https://www.googleapis.com/auth/spreadsheets.readonly",
        "https://www.googleapis.com/auth/gmail.readonly",
        "https://www.googleapis.com/auth/contacts.readonly",
    )
    # Offline access is what yields a refresh token; consent is what makes Google return one again on a reconnect.
    authorize_extra = {"access_type": "offline", "prompt": "consent", "include_granted_scopes": "true"}

    capabilities = (
        Capability("calendar.events.list", "Upcoming events on one calendar", "list_events", "field", properties={"calendar_id": text("Calendar id; defaults to the primary calendar."), "time_min": text("Only events after this RFC 3339 time."), "limit": limit()}, resource_type="google_calendar", resource_param="calendar_id"),
        Capability("drive.files.list", "Files in Drive, optionally matching a name", "list_files", "library", properties={"name_contains": text("Only files whose name contains this."), "limit": limit()}),
        Capability("sheets.values.get", "Cell values from one range of a spreadsheet", "sheet_values", "library", properties={"spreadsheet_id": text("The spreadsheet."), "range": text("A1 range, e.g. A1:D50.")}, required=("spreadsheet_id",), resource_type="google_sheet", resource_param="spreadsheet_id"),
    )

    def list_events(self, access_token: str, params) -> dict:
        calendar = segment(params.get("calendar_id") or "primary", "calendar_id")
        query = {"maxResults": str(bounded(params, "limit", 25, 100)), "singleEvents": "true", "orderBy": "startTime"}
        if params.get("time_min"):
            query["timeMin"] = str(params["time_min"])
        found = self._get(f"https://www.googleapis.com/calendar/v3/calendars/{calendar}/events", access_token, query)
        return {
            "events": [
                {"id": e.get("id"), "title": e.get("summary"), "start": e.get("start"), "end": e.get("end"), "status": e.get("status")}
                for e in found.get("items", [])
            ]
        }

    def list_files(self, access_token: str, params) -> dict:
        name = str(params.get("name_contains") or "").replace("\\", "\\\\").replace("'", "\\'")
        query = {
            "pageSize": str(bounded(params, "limit", 25, 100)),
            "fields": "files(id,name,mimeType,modifiedTime)",
            "q": "trashed=false" + (f" and name contains '{name}'" if name else ""),
        }
        found = self._get("https://www.googleapis.com/drive/v3/files", access_token, query)
        return {"files": found.get("files", [])}

    def sheet_values(self, access_token: str, params) -> dict:
        sheet = segment(params.get("spreadsheet_id"), "spreadsheet_id")
        cell_range = segment(params.get("range") or "A1:Z100", "range")
        found = self._get(f"https://sheets.googleapis.com/v4/spreadsheets/{sheet}/values/{cell_range}", access_token)
        return {"range": found.get("range"), "values": found.get("values", [])[:500]}

    def account(self, access_token: str) -> Account:
        me = self._get("https://openidconnect.googleapis.com/v1/userinfo", access_token)
        return Account(label=str(me.get("email") or me.get("name") or "Google account"))

    def revoke(self, app: OAuthApp, *, token: str) -> None:
        try:
            httpx.post("https://oauth2.googleapis.com/revoke", data={"token": token}, timeout=10.0)
        except httpx.HTTPError as failure:
            raise UpstreamRefused(f"google_workspace could not be reached: {type(failure).__name__}") from failure

    def resources(self, access_token: str) -> list[dict]:
        found: list[dict] = []
        def pages(url, params, collection):
            result=[]
            for _ in range(20):
                page=self._get(url,access_token,params)
                result.extend(page.get(collection,[]))
                if not page.get('nextPageToken'):return result
                params={**params,'pageToken':page['nextPageToken']}
            raise UpstreamRefused('Resource discovery exceeds the supported page limit. No selections were replaced.')
        for item in pages('https://www.googleapis.com/calendar/v3/users/me/calendarList',{'maxResults':'100'},'items'):
            # The account's access decides whether GildOps may ever change events here (owner/writer).
            found.append({'resource_type':'google_calendar','external_id':item['id'],
                'display_name':item.get('summary') or item['id'],'metadata':{'primary':bool(item.get('primary')),
                'access_role':item.get('accessRole'),'time_zone':item.get('timeZone')}})
        found.append({'resource_type':'google_drive_folder','external_id':'root','display_name':'My Drive','metadata':{}})
        # My Drive keeps the external id 'root' that saved selections already use; its real id is
        # only needed to recognise the items that sit directly in it.
        root_id=self._get('https://www.googleapis.com/drive/v3/files/root',access_token,{'fields':'id'}).get('id')
        files=pages('https://www.googleapis.com/drive/v3/files',{
            'q':"(mimeType='application/vnd.google-apps.spreadsheet' or mimeType='application/vnd.google-apps.folder') and trashed=false",
            'pageSize':'100','fields':'nextPageToken,files(id,name,mimeType,webViewLink,parents)'},'files')
        for item in files:
            # The folder it sits in, so two folders with one name can be told apart. Absent for an
            # item shared from a folder this account cannot see.
            parent=(item.get('parents') or [None])[0]
            found.append({'resource_type':'google_sheet' if item.get('mimeType')=='application/vnd.google-apps.spreadsheet' else 'google_drive_folder',
                'external_id':item['id'],'display_name':item.get('name') or item['id'],'metadata':{'web_url':item.get('webViewLink'),
                **({'parent_id':'root' if parent==root_id else parent} if parent else {})}})
        return found

    # --- Calendar write-back (ADR-065) ------------------------------------------------------

    def calendar_send(self, access_token: str, item: Mapping) -> dict:
        """Send one native event's state to its Google copy. Never raises for a vendor answer.

        Returns `{"outcome": sent | changed_in_google | missing_in_google | retry | failed, ...}`.
        An insert names the event id itself, so a retried insert finds the copy it already made
        instead of making a second; every later change carries the last etag GildOps agreed with,
        so a copy changed in Google since then is never silently overwritten.
        """
        base = f"https://www.googleapis.com/calendar/v3/calendars/{segment(item['calendar_id'], 'calendar_id')}/events"
        event = f"{base}/{segment(item['external_id'], 'external_id')}"
        operation = item["operation"]
        if operation == "delete":
            status, payload = self._calendar_call("DELETE", event, access_token, etag=item.get("etag"))
            if status in (200, 204):
                return {"outcome": "sent"}
            return _classified(status, payload)
        body = calendar_body(item)
        if operation == "insert":
            status, payload = self._calendar_call("POST", base, access_token, body={**body, "id": item["external_id"]})
            if status == 409:
                # Already made by an earlier attempt whose answer was lost: make it match, as GildOps' own.
                status, payload = self._calendar_call("PATCH", event, access_token, body={**body, "status": "confirmed"})
        else:
            status, payload = self._calendar_call("PATCH", event, access_token, body=body, etag=item.get("etag"))
        if status == 200:
            return {"outcome": "sent", "etag": payload.get("etag"), "updated": payload.get("updated")}
        return _classified(status, payload)

    def _calendar_call(self, method: str, url: str, access_token: str, *, body: dict | None = None, etag: str | None = None):
        headers = {"Authorization": f"Bearer {access_token}"}
        if etag:
            headers["If-Match"] = etag
        try:
            response = httpx.request(method, url, headers=headers, json=body, timeout=15.0)
        except httpx.HTTPError as failure:
            return 0, {"error": {"message": f"Google Calendar could not be reached: {type(failure).__name__}"}}
        try:
            payload = response.json() if response.content else {}
        except ValueError:
            payload = {}
        return response.status_code, payload if isinstance(payload, dict) else {}


def _classified(status: int, payload: dict) -> dict:
    error = payload.get("error")
    words = str((error.get("message") if isinstance(error, dict) else error) or f"status {status}")[:250]
    reasons = {e.get("reason") for e in (error.get("errors") or [])} if isinstance(error, dict) else set()
    if status == 412:
        return {"outcome": "changed_in_google"}
    if status in (404, 410):
        return {"outcome": "missing_in_google"}
    if status == 0 or status == 429 or status >= 500 or reasons & {"rateLimitExceeded", "userRateLimitExceeded", "quotaExceeded"}:
        return {"outcome": "retry", "error": words}
    if status == 401:
        return {"outcome": "failed", "error": "Google refused the sign-in. Reconnect this account."}
    if status == 403 and (reasons & {"insufficientPermissions", "forbidden", "requiredAccessLevel"} or "insufficient" in words.lower()):
        return {"outcome": "failed", "error": "Google did not allow the change. Reconnect this account and check its access to the calendar."}
    return {"outcome": "failed", "error": f"Google refused the change: {words}"}


def calendar_body(item: Mapping) -> dict:
    """GildOps' fields in Google's terms. All-day events are dates in the business's time zone."""
    body: dict = {
        "summary": item["title"],
        "description": item.get("notes") or "",
        "extendedProperties": {"private": {"gildopsEventId": str(item["event_id"])}},
    }
    if item.get("all_day"):
        body["start"] = {"date": str(item["start_date"]), "dateTime": None, "timeZone": None}
        body["end"] = {"date": str(item["end_date"]), "dateTime": None, "timeZone": None}
    else:
        body["start"] = {"dateTime": str(item["starts_at"]), "timeZone": item.get("timezone"), "date": None}
        body["end"] = {"dateTime": str(item["ends_at"]), "timeZone": item.get("timezone"), "date": None}
    return body


def calendar_event(item: Mapping) -> dict:
    """One Google event in GildOps' terms, for reconciliation. Recurring series are marked, not expanded."""
    start, end = item.get("start") or {}, item.get("end") or {}
    private = (item.get("extendedProperties") or {}).get("private") or {}
    return {
        "external_id": str(item["id"]),
        "deleted": item.get("status") == "cancelled",
        "title": item.get("summary"),
        "notes": item.get("description"),
        "all_day": "date" in start,
        "start_date": start.get("date"),
        "end_date": end.get("date"),
        "starts_at": start.get("dateTime"),
        "ends_at": end.get("dateTime"),
        "etag": item.get("etag"),
        "updated": item.get("updated"),
        "recurring": bool(item.get("recurrence") or item.get("recurringEventId")),
        "gildops_event_id": private.get("gildopsEventId"),
    }
