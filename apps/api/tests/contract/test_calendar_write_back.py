"""Google Calendar write-back (ADR-065), against a substituted network.

These prove what GildOps sends and how it reads Google's answers. They are not evidence that a real
Google account accepts the requests: that is the live acceptance run in docs/testing.md.
"""

import json
import time

import httpx
import pytest

from app.connectors import google
from app.connectors.google import GoogleWorkspace, calendar_body, calendar_event
from app.services.integrations import calendar as calendar_service
from app.services.integrations import synchronization


class Response:
    def __init__(self, status, payload=None):
        self.status_code = status
        self._payload = payload
        self.content = b"" if payload is None else json.dumps(payload).encode()

    def json(self):
        if self._payload is None:
            raise ValueError("no body")
        return self._payload


class Network:
    def __init__(self, answers):
        self.answers = list(answers)
        self.calls = []

    def request(self, method, url, headers=None, json=None, timeout=None):
        self.calls.append({"method": method, "url": url, "headers": headers or {}, "json": json})
        answer = self.answers.pop(0)
        if isinstance(answer, Exception):
            raise answer
        return answer


ITEM = {
    "event_id": "0b6f6c3e-1111-4222-8333-944455556666",
    "external_id": "0b6f6c3e111142228333944455556666",
    "calendar_id": "team@group.calendar.google.com",
    "title": "Site visit",
    "notes": "Bring the ladder",
    "all_day": False,
    "starts_at": "2026-12-14T15:00:00+00:00",
    "ends_at": "2026-12-14T16:00:00+00:00",
    "start_date": "2026-12-14",
    "end_date": "2026-12-14",
    "timezone": "America/Toronto",
    "etag": '"3181161784712000"',
}


def send(monkeypatch, answers, **item):
    network = Network(answers)
    monkeypatch.setattr(google.httpx, "request", network.request)
    return GoogleWorkspace().calendar_send("access", {**ITEM, **item}), network.calls


def test_the_sign_in_asks_to_change_calendar_events_and_still_lists_calendars():
    assert "https://www.googleapis.com/auth/calendar.events" in GoogleWorkspace.scopes
    assert "https://www.googleapis.com/auth/calendar.readonly" in GoogleWorkspace.scopes


def test_a_first_send_names_the_event_id_so_a_repeat_cannot_make_a_second_copy(monkeypatch):
    result, calls = send(monkeypatch, [Response(200, {"etag": '"1"', "updated": "2026-12-13T10:00:00Z"})], operation="insert", etag=None)
    assert result == {"outcome": "sent", "etag": '"1"', "updated": "2026-12-13T10:00:00Z"}
    assert calls[0]["method"] == "POST"
    assert calls[0]["url"].endswith("/calendars/team%40group.calendar.google.com/events")
    assert calls[0]["json"]["id"] == ITEM["external_id"]
    assert calls[0]["json"]["extendedProperties"] == {"private": {"gildopsEventId": ITEM["event_id"]}}
    assert "If-Match" not in calls[0]["headers"]


def test_an_insert_already_made_by_a_lost_attempt_is_made_to_match(monkeypatch):
    result, calls = send(monkeypatch, [Response(409, {"error": {"message": "The requested identifier already exists."}}),
                                       Response(200, {"etag": '"2"'})], operation="insert", etag=None)
    assert result["outcome"] == "sent"
    assert [call["method"] for call in calls] == ["POST", "PATCH"]
    assert calls[1]["url"].endswith(f"/events/{ITEM['external_id']}")
    assert calls[1]["json"]["status"] == "confirmed"


def test_a_change_carries_the_agreed_etag_and_a_newer_google_copy_is_not_overwritten(monkeypatch):
    result, calls = send(monkeypatch, [Response(412, {"error": {"message": "Precondition Failed"}})], operation="patch")
    assert result == {"outcome": "changed_in_google"}
    assert calls[0]["method"] == "PATCH"
    assert calls[0]["headers"]["If-Match"] == ITEM["etag"]


@pytest.mark.parametrize("status", [404, 410])
def test_a_copy_deleted_in_google_is_reported_missing(monkeypatch, status):
    result, _ = send(monkeypatch, [Response(status, {"error": {"message": "Not Found"}})], operation="patch")
    assert result == {"outcome": "missing_in_google"}


def test_cancelling_deletes_the_copy_with_the_etag(monkeypatch):
    result, calls = send(monkeypatch, [Response(204)], operation="delete")
    assert result == {"outcome": "sent"}
    assert calls[0]["method"] == "DELETE" and calls[0]["headers"]["If-Match"] == ITEM["etag"]


@pytest.mark.parametrize("answer", [Response(429, {"error": {"message": "Rate"}}), Response(503, {}),
                                    Response(403, {"error": {"message": "Rate Limit Exceeded", "errors": [{"reason": "rateLimitExceeded"}]}}),
                                    httpx.ConnectError("down")])
def test_an_unavailable_or_busy_provider_is_retried(monkeypatch, answer):
    result, _ = send(monkeypatch, [answer], operation="patch")
    assert result["outcome"] == "retry"


def test_missing_permission_and_an_expired_sign_in_are_failures_that_name_the_fix(monkeypatch):
    result, _ = send(monkeypatch, [Response(403, {"error": {"message": "Request had insufficient authentication scopes.",
                                                            "errors": [{"reason": "insufficientPermissions"}]}})], operation="patch")
    assert result["outcome"] == "failed" and "Reconnect" in result["error"]
    result, _ = send(monkeypatch, [Response(401, {"error": {"message": "Invalid Credentials"}})], operation="patch")
    assert result["outcome"] == "failed" and "Reconnect" in result["error"]


def test_all_day_and_timed_events_clear_the_other_form():
    all_day = calendar_body({**ITEM, "all_day": True, "start_date": "2026-12-14", "end_date": "2026-12-15"})
    assert all_day["start"] == {"date": "2026-12-14", "dateTime": None, "timeZone": None}
    assert all_day["end"]["date"] == "2026-12-15"
    timed = calendar_body(ITEM)
    assert timed["start"] == {"dateTime": ITEM["starts_at"], "timeZone": "America/Toronto", "date": None}
    assert calendar_body({**ITEM, "notes": None})["description"] == ""


def test_google_events_are_read_in_gildops_terms():
    timed = calendar_event({"id": "abc12", "status": "confirmed", "summary": "Call", "etag": '"9"', "updated": "2026-12-13T10:00:00Z",
                            "start": {"dateTime": "2026-12-14T10:00:00-05:00"}, "end": {"dateTime": "2026-12-14T11:00:00-05:00"},
                            "extendedProperties": {"private": {"gildopsEventId": ITEM["event_id"]}}})
    assert timed["starts_at"] == "2026-12-14T10:00:00-05:00" and not timed["all_day"] and not timed["recurring"]
    assert timed["gildops_event_id"] == ITEM["event_id"] and timed["etag"] == '"9"'
    all_day = calendar_event({"id": "abc13", "start": {"date": "2026-12-14"}, "end": {"date": "2026-12-15"}})
    assert all_day["all_day"] and all_day["start_date"] == "2026-12-14" and all_day["end_date"] == "2026-12-15"
    assert calendar_event({"id": "abc14", "status": "cancelled"})["deleted"]
    assert calendar_event({"id": "abc15", "recurrence": ["RRULE:FREQ=WEEKLY"]})["recurring"]
    assert calendar_event({"id": "abc15_20261214", "recurringEventId": "abc15"})["recurring"]


def test_discovery_records_each_calendars_access_and_time_zone(monkeypatch):
    provider = GoogleWorkspace()
    pages = {
        "calendarList": {"items": [{"id": "team@group", "summary": "Team", "accessRole": "writer", "timeZone": "America/Toronto"},
                                   {"id": "holidays", "summary": "Holidays", "accessRole": "reader"}]},
        "files": {"files": []},
    }
    monkeypatch.setattr(provider, "_get", lambda url, token, params=None: pages["calendarList" if "calendarList" in url else "files"])
    calendars = [r for r in provider.resources("token") if r["resource_type"] == "google_calendar"]
    assert calendars[0]["metadata"] == {"primary": False, "access_role": "writer", "time_zone": "America/Toronto"}
    assert calendars[1]["metadata"]["access_role"] == "reader"


class Database:
    def __init__(self, claims):
        self.claims = claims
        self.calls = []

    def rpc(self, settings, function, payload):
        self.calls.append((function, payload))
        if function == "claim_calendar_pushes":
            return self.claims
        if function == "reconcile_calendar_inbound":
            return {"mode": "two_way", "imported": len(payload["p_events"])}
        if function == "claim_integration_resource_sync":
            return {"lease_id": "lease", "connector_key": "google_workspace", "connection_id": "conn", "resource_type": "google_calendar",
                    "external_id": "team@group", "cursor": {}, "parameters": {}}
        return None


def test_push_completes_every_claim_with_its_own_lease_and_the_hash_it_sent(monkeypatch):
    claims = [{**ITEM, "lease_id": f"lease-{n}", "hash": f"hash-{n}", "operation": "patch", "connector_key": "google_workspace",
               "connection_id": "conn"} for n in range(2)]
    database = Database(claims)
    monkeypatch.setattr(calendar_service.db, "_integration_rpc", database.rpc)
    monkeypatch.setattr(calendar_service, "oauth_app_for", lambda key: object())
    monkeypatch.setattr(calendar_service.credentials, "held", lambda s, c: {"access_token": "access", "refresh_token": "refresh",
                                                                            "expires_at": int(time.time()) + 3600})
    network = Network([Response(200, {"etag": '"a"'}), Response(412, {})])
    monkeypatch.setattr(google.httpx, "request", network.request)
    assert calendar_service.push(object()) == {"claimed": 2, "sent": 1, "changed_in_google": 1}
    completes = [payload for name, payload in database.calls if name == "complete_calendar_push"]
    assert [(c["p_lease_id"], c["p_outcome"], c["p_pushed_hash"], c["p_etag"]) for c in completes] == [
        ("lease-0", "sent", "hash-0", '"a"'), ("lease-1", "changed_in_google", "hash-1", None)]


def test_a_failed_renewal_is_retried_and_never_carries_a_token_in_its_words(monkeypatch):
    database = Database([{**ITEM, "lease_id": "l", "hash": "h", "operation": "patch", "connector_key": "google_workspace", "connection_id": "conn"}])
    monkeypatch.setattr(calendar_service.db, "_integration_rpc", database.rpc)
    monkeypatch.setattr(calendar_service, "oauth_app_for", lambda key: object())
    monkeypatch.setattr(calendar_service.credentials, "held", lambda s, c: {"access_token": "old-access", "refresh_token": "secret-refresh", "expires_at": 0})

    def refuse(*args, **kwargs):
        raise calendar_service.UpstreamRefused("refused secret-refresh")

    monkeypatch.setattr(calendar_service.credentials, "usable_token", refuse)
    calendar_service.push(object())
    complete = [payload for name, payload in database.calls if name == "complete_calendar_push"][0]
    assert complete["p_outcome"] == "retry" and "secret-refresh" not in complete["p_error"]


def test_a_calendar_page_is_reconciled_under_its_lease_before_it_is_committed(monkeypatch):
    database = Database([])
    monkeypatch.setattr(synchronization.db, "_integration_rpc", database.rpc)
    monkeypatch.setattr(calendar_service.db, "_integration_rpc", database.rpc)
    monkeypatch.setattr(synchronization, "oauth_provider_for", lambda key: GoogleWorkspace())
    monkeypatch.setattr(synchronization, "oauth_app_for", lambda key: object())
    monkeypatch.setattr(synchronization.credentials, "held", lambda s, c: {"access_token": "a", "refresh_token": "r", "expires_at": int(time.time()) + 3600})
    monkeypatch.setattr(GoogleWorkspace, "_get", lambda self, url, token, params=None: {
        "items": [{"id": "abc12", "summary": "Call", "start": {"dateTime": "2026-12-14T10:00:00Z"}, "end": {"dateTime": "2026-12-14T11:00:00Z"}},
                  {"id": "gone1", "status": "cancelled"}],
        "nextSyncToken": "next"})
    result = synchronization.synchronize(object(), "resource")
    names = [name for name, _ in database.calls]
    assert names.index("reconcile_calendar_inbound") < names.index("commit_integration_resource_sync")
    reconcile = dict(database.calls)["reconcile_calendar_inbound"]
    assert reconcile["p_lease_id"] == "lease"
    assert [(e["external_id"], e["deleted"]) for e in reconcile["p_events"]] == [("abc12", False), ("gone1", True)]
    assert result["calendar"] == {"mode": "two_way", "imported": 2}
