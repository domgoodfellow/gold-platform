"""The import worker's own half: it stops when nothing waits, when its time is up, and never without the secret.

What a batch does is Postgres's, proved by apps/web/tests/integration/database/import-queue.test.ts.
"""
import api.tasks.imports as imports


def steps(monkeypatch, answers):
    asked = []

    def rpc(_settings, function, payload):
        asked.append((function, payload))
        return answers.pop(0) if answers else None

    monkeypatch.setattr(imports.db, "_integration_rpc", rpc)
    return asked


def test_applies_batches_until_nothing_waits(monkeypatch):
    asked = steps(monkeypatch, [{"done": False}, {"done": True}, {"done": True}])
    assert imports.advance(object()) == {"batches": 3, "finished": 2}
    assert asked == [("advance_import_queue", {})] * 4


def test_stops_when_its_time_is_up_and_leaves_the_rest_for_the_next_minute(monkeypatch):
    steps(monkeypatch, [{"done": False}] * 100)
    now = iter(range(0, 1000, 10))
    assert imports.advance(object(), budget_seconds=30, clock=lambda: next(now)) == {"batches": 2, "finished": 0}
